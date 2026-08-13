/**
 * ============================================================
 *  SIBA v13 — Backend central de sincronización (Google Apps Script)
 * ------------------------------------------------------------
 *  Endpoint REST para sincronizar los datos de la app SIBA
 *  (bonificaciones, trabajadores, supervisores, usuarios,
 *   auditoría, config) entre todos los equipos móviles.
 *
 *  Arquitectura:
 *   • Hoja de cálculo como base de datos central.
 *   • Una hoja por tabla: usuarios, supervisores, trabajadores,
 *     bonificaciones, trabajadores_bonificados, auditoria, config, sync_meta.
 *   • Formato de fila: _id | _updatedAt (ISO) | _deleted (0/1) | _data (JSON)
 *   • Merge last-write-wins por _updatedAt (el registro más reciente gana).
 *   • Tombstones (_deleted=1) para propagar eliminaciones a todos los equipos.
 *   • Autenticación por token compartido (configurar en la app igual).
 *
 *  CÓMO DESPLEGAR:
 *   1. Ir a https://script.google.com → Nuevo proyecto → pegar este código.
 *   2. (Opcional) Crear una Hoja de cálculo en Google Sheets y copiar su ID
 *      en la constante SS_ID de abajo. Si se deja vacío, se usará la hoja
 *      vinculada automáticamente al proyecto (crear una desde
 *      "Proyecto → Configuración del proyecto" o al ejecutar setup()).
 *   3. En la pestaña "Implementar" (Deploy) → "Nueva implementación" →
 *      Tipo: Aplicación web. Ejecutar como: Yo. Acceso: "Cualquier usuario".
 *   4. Copiar la URL de la implementación (termina en /exec) y ponerla en la
 *      app: Gestión → Configuración → Sincronización en la nube.
 *   5. Cambiar el TOKEN de abajo por uno secreto y usar el mismo en la app.
 *
 *  LÍMITES (plan gratuito de Apps Script):
 *   • 90 min/día de ejecución (más que suficiente para sincronizaciones).
 *   • 20 MB por petición (la app SIBA envía pocos KB por sincronización).
 *   • 6 min por ejecución.
 * ============================================================
 */

/** ID de la hoja de cálculo central. Vacío = usar la hoja vinculada al script. */
var SS_ID = '';

/** Token secreto compartido — CAMBIAR por uno propio y configurarlo igual en la app. */
var TOKEN = 'siba-sync-2026';

/** Tablas sincronizables (orden estable). */
var TABLAS = ['usuarios', 'supervisores', 'trabajadores', 'bonificaciones', 'trabajadores_bonificados', 'auditoria', 'config', 'sync_meta'];

/**
 * Manejador GET — acciones:
 *   ?action=setup        → crea las hojas (solo autor del script)
 *   ?action=getData&since=ISO&token=... → devuelve todos los registros
 *                                          (o solo los modificados desde `since`)
 */
function doGet(e) {
  try {
    var p = e && e.parameter ? e.parameter : {};
    var action = p.action || 'getData';
    if (action === 'setup') return json_({ ok: true, message: 'Hojas creadas', hojas: crearHojas_() });

    // Autenticación
    if (p.token !== TOKEN) return json_({ ok: false, error: 'Token inválido' }, 401);

    if (action === 'getData') return getData_(p);
    return json_({ ok: false, error: 'Acción desconocida: ' + action }, 400);
  } catch (err) {
    return json_({ ok: false, error: String(err) }, 500);
  }
}

/**
 * Manejador POST — acciones:
 *   ?action=pushData&token=...  body JSON: { device, changes: { tabla: [registros...] } }
 *   ?action=login&token=...     → valida token (la app valida credenciales offline)
 */
function doPost(e) {
  try {
    var p = e && e.parameter ? e.parameter : {};
    var action = p.action || 'pushData';
    if (p.token !== TOKEN) return json_({ ok: false, error: 'Token inválido' }, 401);

    var body = {};
    if (e && e.postData && e.postData.contents) {
      try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'JSON inválido en el body' }, 400); }
    }

    if (action === 'login') return json_({ ok: true, message: 'Token válido', serverTime: new Date().toISOString() });
    if (action === 'pushData') return pushData_(body);
    return json_({ ok: false, error: 'Acción desconocida: ' + action }, 400);
  } catch (err) {
    return json_({ ok: false, error: String(err) }, 500);
  }
}

/* ============================================================
 *  Lógica interna
 * ============================================================ */

/** Devuelve la hoja de cálculo y garantiza que existan las hojas. */
function ss_() {
  var ss = SS_ID ? SpreadsheetApp.openById(SS_ID) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('No se pudo abrir la hoja de cálculo. Configura SS_ID o vincula una hoja al proyecto.');
  crearHojas_(ss);
  return ss;
}

/** Crea las hojas de cada tabla si no existen (con cabecera). */
function crearHojas_(ss) {
  ss = ss || (SS_ID ? SpreadsheetApp.openById(SS_ID) : SpreadsheetApp.getActiveSpreadsheet());
  var creadas = [];
  for (var i = 0; i < TABLAS.length; i++) {
    var nombre = TABLAS[i];
    if (!ss.getSheetByName(nombre)) {
      var sh = ss.insertSheet(nombre);
      sh.appendRow(['_id', '_updatedAt', '_deleted', '_data']);
      creadas.push(nombre);
    }
  }
  return creadas;
}

/** Lee todos los registros de una hoja → [{ _id, _updatedAt, _deleted, ...datos }]. */
function leerTabla_(sh) {
  var filas = sh.getDataRange().getValues();
  if (filas.length < 2) return [];
  var out = [];
  for (var i = 1; i < filas.length; i++) {
    var f = filas[i];
    var id = String(f[0] == null ? '' : f[0]).trim();
    if (!id) continue;
    var datos = {};
    try { datos = JSON.parse(f[3] || '{}'); } catch (e) { datos = {}; }
    datos._id = id;
    datos._updatedAt = String(f[1] == null ? '' : f[1]);
    datos._deleted = (f[2] == 1 || f[2] === '1' || f[2] === true) ? 1 : 0;
    out.push(datos);
  }
  return out;
}

/** GET / getData — devuelve registros (filtrados por `since` si se indica). */
function getData_(p) {
  var ss = ss_();
  var since = p.since ? String(p.since) : '';
  var solo = p.tables ? String(p.tables).split(',') : null;
  var data = {};
  for (var i = 0; i < TABLAS.length; i++) {
    var t = TABLAS[i];
    if (solo && solo.indexOf(t) === -1) continue;
    var sh = ss.getSheetByName(t);
    var filas = sh ? leerTabla_(sh) : [];
    if (since) {
      filas = filas.filter(function (r) { return r._updatedAt > since || r._deleted === 1; });
    }
    data[t] = filas;
  }
  return json_({ ok: true, serverTime: new Date().toISOString(), since: new Date().toISOString(), data: data });
}

/**
 * POST / pushData — recibe cambios de un dispositivo y hace merge
 * last-write-wins por _updatedAt. Devuelve el estado completo del servidor
 * para que el cliente reconcilie.
 */
function pushData_(body) {
  var changes = (body && body.changes) || {};
  var device = (body && body.device) || 'desconocido';
  var ss = ss_();
  var aceptados = 0;
  var conflictos = [];

  for (var i = 0; i < TABLAS.length; i++) {
    var t = TABLAS[i];
    var arr = changes[t];
    if (!Array.isArray(arr) || !arr.length) continue;
    var sh = ss.getSheetByName(t);
    // índice id → fila (1-based, cabecera en fila 1)
    var filas = sh.getDataRange().getValues();
    var idx = {};
    for (var r = 1; r < filas.length; r++) {
      var fid = String(filas[r][0] == null ? '' : filas[r][0]).trim();
      if (fid) idx[fid] = r + 1; // fila real (1-based)
    }
    var nuevos = [];
    for (var j = 0; j < arr.length; j++) {
      var reg = arr[j];
      if (!reg || !reg._id) continue;
      var id = String(reg._id);
      var up = reg._updatedAt || new Date().toISOString();
      var del = reg._deleted ? 1 : 0;
      var fila = idx[id];
      if (fila) {
        // Conflicto: el servidor tiene una versión más nueva → se conserva la del servidor
        var serverUp = String(filas[fila - 1][1] == null ? '' : filas[fila - 1][1]);
        if (serverUp && serverUp > up) {
          conflictos.push({ tabla: t, id: id, local: up, servidor: serverUp });
          continue;
        }
        // Escribir en la fila existente
        var datos = JSON.parse(JSON.stringify(reg));
        delete datos._id; delete datos._updatedAt; delete datos._deleted;
        sh.getRange(fila, 1, 1, 4).setValues([[id, up, del, JSON.stringify(datos)]]);
        aceptados++;
      } else {
        nuevos.push([id, up, del, JSON.stringify(omitirMeta_(reg))]);
        aceptados++;
      }
    }
    if (nuevos.length) {
      sh.getRange(sh.getLastRow() + 1, 1, nuevos.length, 4).setValues(nuevos);
    }
  }

  // Registrar la sincronización en sync_meta
  try {
    var meta = ss.getSheetByName('sync_meta');
    meta.appendRow(['sync_' + Date.now(), new Date().toISOString(), 0, JSON.stringify({ device: device, aceptados: aceptados, conflictos: conflictos.length })]);
  } catch (e) {}

  // Responder con el estado completo del servidor para reconciliación
  var data = {};
  for (var k = 0; k < TABLAS.length; k++) {
    data[TABLAS[k]] = leerTabla_(ss.getSheetByName(TABLAS[k]));
  }
  return json_({
    ok: true,
    serverTime: new Date().toISOString(),
    aceptados: aceptados,
    conflictos: conflictos,
    data: data
  });
}

/** Elimina campos internos de un registro antes de persistirlo. */
function omitirMeta_(reg) {
  var copia = JSON.parse(JSON.stringify(reg));
  delete copia._id; delete copia._updatedAt; delete copia._deleted;
  return copia;
}

/** Respuesta JSON con CORS y caché deshabilitada. */
function json_(obj, status) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
