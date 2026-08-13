'use strict';
/* ============================================================
   SIBA v13 — app.js
   Sistema Integral de Bonificaciones Agrícolas
   Capa de datos unificada (misma arquitectura que Ferretería Pro v9):
     • APK (Capacitor): SQLite nativo (@capacitor-community/sqlite) — documento-store sobre tabla kv
     • PWA / Web:        IndexedDB (base "siba_db", store "kv")
   Offline-first: toda la lógica corre localmente; respaldo/restauración JSON.
   Estructura de BD fiel a SIBA v13: usuarios, supervisores, trabajadores,
   bonificaciones, auditoria, config (+ trabajadores_bonificados generado en vivo).
   v10: + Importación de supervisores y trabajadores desde CSV / Excel,
        plantillas descargables y auditoría de importaciones.
   v11: + Importación de bonificaciones (CSV/Excel) + validación de DNI duplicado.
   v12: + Vista Usuarios (CRUD completo solo admin) con vinculación a
        supervisor/trabajador, protección de último admin y confirmación modal.
   v13: + Sincronización en la nube: backend Google Apps Script (Code.gs),
        SyncManager con cola de pendientes offline, last-write-wins por
        updatedAt, tombstones para eliminados, estado de sincronización en
        la cabecera y sección "Sincronización en la nube" en Configuración.
   v17: + Quitar trabajador de una bonificación desde "Trabajadores
        bonificados" (Admin/Supervisor): confirmación, recálculo del total,
        anulación del bono si queda sin trabajadores y marca de
        sincronización (updatedAt) para propagar el cambio a la nube.
   v22: + Corrección importación de supervisores (APK/WebView): inputs de
        archivo reposicionados fuera de display:none, `accept` simplificado a
        extensiones (evita bloqueo del selector en Android) y refresco de la
        lista de supervisores tras importar.
   v23: + CRUD de Supervisores y Trabajadores desde la lista: botones
        "Añadir nuevo" y "Quitar" (editar/eliminar con confirmación), con
        control de permisos (Admin/Supervisor editan; Consultor solo lectura).
   ============================================================ */

/* ---------------- Utilidades ---------------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const hoy = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); };
const horaAhora = () => { const d = new Date(); return String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0') + ':' + String(d.getSeconds()).padStart(2,'0'); };
const nowISO = () => new Date().toISOString();
const fechaLarga = (iso) => { try { return new Date(iso).toLocaleString('es-PE', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' }); } catch { return iso; } };
const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
let MONEDA = 'S/ ';
const fmt = (v) => MONEDA + num(v).toFixed(2);
const diaSemana = (d) => ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'][new Date(d).getDay()];
const hashPass = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return 'h' + h.toString(36); };

function toast(msg, type) {
  const t = $('toast');
  t.textContent = msg; t.className = type || '';
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(t._tm);
  t._tm = setTimeout(() => t.classList.remove('show'), 2600);
}
function confirmar(msg) { return window.confirm(msg); }

/* ============================================================
   SyncManager — Sincronización en la nube (SIBA v13)
   ------------------------------------------------------------
   • Backend: Google Apps Script (Code.gs) — URL configurable por el admin.
   • Subida: envía todos los registros locales con _updatedAt (ISO) y
     _deleted (tombstone) al backend; el servidor hace merge last-write-wins.
   • Descarga: recibe el estado completo del servidor y lo aplica en local
     (el registro con _updatedAt más reciente gana; los _deleted se marcan
     como INACTIVO / se retiran de las colecciones activas).
   • Offline: si no hay conexión o no hay URL configurada, los cambios se
     quedan en la base local y se sincronizan en el próximo intento
     (botón "Sincronizar ahora" o al iniciar sesión).
   • Estado: última sincronización, pendientes (cambios desde la última
     sync) y chip de conexión en la cabecera.
   ============================================================ */
const SYNC = (() => {
  const K_META = 'sync_meta'; // { url, token, ultimaSync, deviceId }
  let meta = { url: '', token: '', ultimaSync: null, deviceId: null, pendientes: 0 };

  function deviceId() {
    if (!meta.deviceId) {
      try {
        let d = localStorage.getItem('siba_device_id');
        if (!d) { d = 'dev_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem('siba_device_id', d); }
        meta.deviceId = d;
      } catch (e) { meta.deviceId = 'dev_' + Date.now().toString(36); }
    }
    return meta.deviceId;
  }

  async function loadMeta() {
    try { const m = await DB.get(K_META); if (m) meta = Object.assign(meta, m); } catch (e) {}
    return meta;
  }
  async function saveMeta() { try { await DB.set(K_META, meta); } catch (e) {} }

  function configurado() { return !!(meta.url && /^https:\/\//.test(meta.url)); }

  async function probarConexion() {
    if (!configurado()) return { ok: false, error: 'No hay URL de backend configurada' };
    try {
      const r = await fetch(meta.url + (meta.url.includes('?') ? '&' : '?') + 'action=login&token=' + encodeURIComponent(meta.token || ''));
      const j = await r.json();
      return j.ok ? { ok: true, serverTime: j.serverTime } : { ok: false, error: j.error || 'Respuesta no válida del servidor' };
    } catch (e) { return { ok: false, error: 'Sin conexión al servidor: ' + e.message }; }
  }

  function snapshots() {
    return {
      usuarios: state.usuarios, supervisores: state.supervisores, trabajadores: state.trabajadores,
      bonificaciones: state.bonificaciones, auditoria: state.auditoria, config: state.config ? [state.config] : []
    };
  }

  /** Prepara los registros para enviar: añade _id, _updatedAt, _deleted. */
  function prepararRegistros(tabla, arr) {
    return arr.map((r) => {
      const copia = Object.assign({}, r);
      copia._id = String(r.id || r.codigo || r.usuario || (tabla === 'config' ? 'config' : uid()));
      copia._updatedAt = r.updatedAt || new Date().toISOString();
      copia._deleted = (r.estado === 'INACTIVO' || r._deleted) ? 1 : 0;
      return copia;
    });
  }

  /** Aplica los datos del servidor en local (last-write-wins por updatedAt). */
  async function aplicarRemoto(data) {
    let cambios = 0;
    const merge = (lista, remotos, makeId, comp) => {
      const porId = {};
      remotos.forEach((r) => { porId[r._id] = r; });
      const locales = lista.slice();
      const mapLocal = {};
      locales.forEach((r) => { mapLocal[makeId(r)] = r; });
      remotos.forEach((r) => {
        const lid = makeId(mapLocal[r._id] || {});
        const local = mapLocal[r._id];
        if (!local) { // no existe local: añadir (si no es tombstone)
          if (!r._deleted) { lista.push(comp(r)); cambios++; }
        } else {
          const lUp = local.updatedAt || '';
          if (r._updatedAt > lUp) {
            if (r._deleted) {
              const ix = lista.findIndex((x) => makeId(x) === r._id);
              if (ix >= 0) { lista[ix] = Object.assign(lista[ix], { estado: 'INACTIVO' }); cambios++; }
            } else {
              const ix = lista.findIndex((x) => makeId(x) === r._id);
              const nuevo = comp(r);
              if (ix >= 0) lista[ix] = nuevo; else lista.push(nuevo);
              cambios++;
            }
          }
        }
      });
      return lista;
    };

    if (Array.isArray(data.usuarios)) merge(state.usuarios, data.usuarios, (u) => u.id, (r) => Object.assign({}, r, { id: r._id, updatedAt: r._updatedAt, estado: r._deleted ? 'INACTIVO' : (r.estado || 'ACTIVO') }));
    if (Array.isArray(data.supervisores)) merge(state.supervisores, data.supervisores, (s) => s.id || s.codigo, (r) => Object.assign({}, r, { id: r._id, updatedAt: r._updatedAt, estado: r._deleted ? 'INACTIVO' : (r.estado || 'ACTIVO') }));
    if (Array.isArray(data.trabajadores)) merge(state.trabajadores, data.trabajadores, (t) => t.id || t.codigo, (r) => Object.assign({}, r, { id: r._id, updatedAt: r._updatedAt, estado: r._deleted ? 'INACTIVO' : (r.estado || 'ACTIVO') }));
    if (Array.isArray(data.bonificaciones)) merge(state.bonificaciones, data.bonificaciones, (b) => b.id, (r) => Object.assign({}, r, { id: r._id, updatedAt: r._updatedAt, estado: r._deleted ? 'INACTIVO' : (r.estado || 'ACTIVO') }));
    if (Array.isArray(data.auditoria)) merge(state.auditoria, data.auditoria, (a) => a.id, (r) => Object.assign({}, r, { id: r._id, updatedAt: r._updatedAt }));
    if (Array.isArray(data.config) && data.config.length) {
      const r = data.config[0];
      const lUp = (state.config && state.config.updatedAt) || '';
      if (r._updatedAt >= lUp) { state.config = Object.assign({}, r, { id: undefined, updatedAt: r._updatedAt }); cambios++; }
    }
    return cambios;
  }

  /** Sincroniza: descarga el estado del servidor y sube los cambios locales. */
  async function sincronizar() {
    const url = meta.url;
    if (!url) return { ok: false, error: 'no-config' };

    // 1) Primera sincronización: descargar primero para no pisar datos del servidor
    if (!meta.ultimaSync) {
      try {
        const r0 = await fetch(url + (url.includes('?') ? '&' : '?') + 'action=getData&token=' + encodeURIComponent(meta.token || ''));
        const j0 = await r0.json();
        if (j0.ok && j0.data) await aplicarRemoto(j0.data);
      } catch (e) { /* sin conexión: continuar con subida */ }
    }

    // 2) Subir cambios locales
    const payload = { device: deviceId(), changes: {} };
    const snaps = snapshots();
    Object.keys(snaps).forEach((t) => { payload.changes[t] = prepararRegistros(t, snaps[t] || []); });
    try {
      const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'action=pushData&token=' + encodeURIComponent(meta.token || ''), {
        method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(payload)
      });
      const j = await r.json();
      if (!j.ok) return { ok: false, error: j.error || 'Respuesta no válida del servidor' };
      const cambios = await aplicarRemoto(j.data || {});
      meta.ultimaSync = j.serverTime || new Date().toISOString();
      // Garantizar que ultimaSync >= todos los updatedAt locales (pendientes = 0 tras sync)
      const allUp = [];
      Object.values(snapshots()).forEach((arr) => (arr || []).forEach((r) => { if (r.updatedAt) allUp.push(String(r.updatedAt)); }));
      if (allUp.length) { const maxUp = allUp.slice().sort().pop(); if (maxUp > meta.ultimaSync) meta.ultimaSync = maxUp; }
      meta.pendientes = 0;
      await saveMeta();
      await saveAll();
      return { ok: true, cambios, aceptados: j.aceptados || 0, conflictos: (j.conflictos || []).length, serverTime: j.serverTime };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  /** Devuelve el número de cambios pendientes (registros desde la última sync). */
  function pendientes() {
    if (!meta.ultimaSync) return null; // nunca sincronizado
    let n = 0;
    Object.values(snapshots()).forEach((arr) => {
      (arr || []).forEach((r) => { if (!r.updatedAt || r.updatedAt > meta.ultimaSync) n++; });
    });
    return n;
  }

  async function setConfig(url, token) {
    meta.url = (url || '').trim();
    meta.token = (token || '').trim();
    await saveMeta();
  }

  return {
    get meta() { return meta; },
    get configurado() { return configurado(); },
    loadMeta, saveMeta, deviceId, probarConexion, sincronizar, pendientes, setConfig
  };
})();

/* ---------------- Capa de Base de Datos ---------------- */
const DB = (() => {
  let mode = 'indexeddb';   // 'sqlite' | 'indexeddb'
  let conn = null;          // conexión SQLite (Capacitor)
  let idb = null;           // IndexedDB handle
  const DBNAME = 'siba_db';

  function sqlitePlugin() {
    return window.CapacitorSQLite || (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorSQLite) || null;
  }
  function hasSQLite() {
    return !!(sqlitePlugin() && window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  }

  /* ---- IndexedDB ---- */
  function idbOpen() {
    return new Promise((res, rej) => {
      const rq = indexedDB.open(DBNAME, 1);
      rq.onupgradeneeded = () => { const db = rq.result; if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' }); };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
  }
  function idbGet(key) { return new Promise((res, rej) => { const tx = idb.transaction('kv', 'readonly'); const rq = tx.objectStore('kv').get(key); rq.onsuccess = () => res(rq.result ? rq.result.value : undefined); rq.onerror = () => rej(rq.error); }); }
  function idbSet(key, value) { return new Promise((res, rej) => { const tx = idb.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ key, value }); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }
  function idbClear() { return new Promise((res, rej) => { const tx = idb.transaction('kv', 'readwrite'); tx.objectStore('kv').clear(); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }

  /* ---- SQLite (Capacitor) ---- */
  async function sqlOpen() {
    const plugin = sqlitePlugin();
    conn = await plugin.createConnection({ database: DBNAME, version: 1, encrypted: false, mode: 'no-encryption' });
    await conn.open();
    await conn.execute('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);');
  }
  async function sqlGet(key) {
    const r = await conn.query('SELECT value FROM kv WHERE key = ?', [key]);
    return r.values && r.values.length ? JSON.parse(r.values[0].value) : undefined;
  }
  async function sqlSet(key, value) {
    const v = JSON.stringify(value);
    await conn.execute('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', [key, v]);
  }
  async function sqlClear() { await conn.execute('DELETE FROM kv;'); }

  return {
    get mode() { return mode; },
    async init() {
      if (hasSQLite()) { try { await sqlOpen(); mode = 'sqlite'; } catch (e) { console.warn('SQLite no disponible, usando IndexedDB', e); mode = 'indexeddb'; idb = await idbOpen(); } }
      else { mode = 'indexeddb'; idb = await idbOpen(); }
      return mode;
    },
    async get(key) { return mode === 'sqlite' ? sqlGet(key) : idbGet(key); },
    async set(key, value) { return mode === 'sqlite' ? sqlSet(key, value) : idbSet(key, value); },
    async clear() { return mode === 'sqlite' ? sqlClear() : idbClear(); }
  };
})();

/* ---------------- Estado y colecciones ---------------- */
const K = { usuarios:'usuarios', supervisores:'supervisores', trabajadores:'trabajadores', bonificaciones:'bonificaciones', auditoria:'auditoria', config:'config' };
const state = {
  usuarios: [], supervisores: [], trabajadores: [], bonificaciones: [], auditoria: [], config: null,
  sesion: null, view: 'dashboard', periodo: 'hoy', gestTab: 'supervisores',
  bonoEdit: null, trabajadorEdit: null, supervisorEdit: null, usuarioEdit: null, histTipo: '', histSearch: '', histDesde: '', histHasta: '', bonifDesde: '', bonifHasta: '', histLimit: 50
};

const ROLES = {
  'Administrador': { label: 'Administrador', vistas: ['dashboard','nueva','historial','bonificados','reportes','usuarios','gestion'] },
  'Supervisor':    { label: 'Supervisor',    vistas: ['dashboard','nueva','historial','bonificados','reportes'] },
  'Consultor':     { label: 'Consultor',     vistas: ['dashboard','historial','bonificados','reportes','gestion'] },
  'Consulta':      { label: 'Trabajador',    vistas: ['dashboard','historial','bonificados','reportes'] }
};
const VIEW_TITLES = { dashboard:'Inicio', nueva:'Nueva bonificación', historial:'Historial', bonificados:'Bonificados', reportes:'Reportes', usuarios:'Usuarios', gestion:'Gestión' };
const TIPOS_DEFECTO = ['Riego','Cosecha','Aplicación','Responsabilidad','Movilidad','Poda','Empaque'];

/* ---------------- Seed: datos demo fieles a SIBA v13 ---------------- */
const SEED = () => {
  const hoyS = hoy();
  const diaAtras = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); };
  const usuarios = [
    { id:'U001', usuario:'admin', nombre:'Administrador General', correo:'admin@siba.local', rol:'Administrador', estado:'ACTIVO', pass: hashPass('admin123') },
    { id:'U002', usuario:'jperez', nombre:'Juan Pérez', correo:'jperez@siba.local', rol:'Supervisor', estado:'ACTIVO', pass: hashPass('123456'), usuarioSupervisor:'María Gutiérrez' },
    { id:'U003', usuario:'mruiz', nombre:'María Ruiz', correo:'mruiz@siba.local', rol:'Consulta', estado:'ACTIVO', pass: hashPass('123456') },
    { id:'U004', usuario:'ccastro', nombre:'Carlos Castro', correo:'ccastro@siba.local', rol:'Consultor', estado:'ACTIVO', pass: hashPass('123456') }
  ];
  const supervisores = [
    { id:'SUP001', codigo:'SUP001', nombre:'Carlos Ramírez', area:'Producción', estado:'ACTIVO' },
    { id:'SUP002', codigo:'SUP002', nombre:'María Gutiérrez', area:'Riego', estado:'ACTIVO' },
    { id:'SUP003', codigo:'SUP003', nombre:'Jorge Salas', area:'Cosecha', estado:'ACTIVO' },
    { id:'SUP004', codigo:'SUP004', nombre:'Rosa Mendoza', area:'Empaque', estado:'ACTIVO' }
  ];
  const trabajadores = [
    { id:'TRAB001', codigo:'TRAB001', dni:'71234567', apellidos:'Huamán Torres', nombres:'Pedro', supervisor:'Carlos Ramírez', estado:'ACTIVO' },
    { id:'TRAB002', codigo:'TRAB002', dni:'72345678', apellidos:'Quispe Rojas', nombres:'Ana', supervisor:'Carlos Ramírez', estado:'ACTIVO' },
    { id:'TRAB003', codigo:'TRAB003', dni:'73456789', apellidos:'Castro Flores', nombres:'Luis', supervisor:'Carlos Ramírez', estado:'ACTIVO' },
    { id:'TRAB004', codigo:'TRAB004', dni:'74567890', apellidos:'Rojas Paredes', nombres:'José', supervisor:'María Gutiérrez', estado:'ACTIVO' },
    { id:'TRAB005', codigo:'TRAB005', dni:'75678901', apellidos:'Vargas Luna', nombres:'Carmen', supervisor:'María Gutiérrez', estado:'ACTIVO' },
    { id:'TRAB006', codigo:'TRAB006', dni:'76789012', apellidos:'Chávez Medina', nombres:'Lucía', supervisor:'María Gutiérrez', estado:'ACTIVO' },
    { id:'TRAB007', codigo:'TRAB007', dni:'77890123', apellidos:'Torres Salazar', nombres:'Miguel', supervisor:'Jorge Salas', estado:'ACTIVO' },
    { id:'TRAB008', codigo:'TRAB008', dni:'78901234', apellidos:'Ramos Ortiz', nombres:'Sofía', supervisor:'Jorge Salas', estado:'ACTIVO' },
    { id:'TRAB009', codigo:'TRAB009', dni:'79012345', apellidos:'Díaz Castillo', nombres:'Andrés', supervisor:'Rosa Mendoza', estado:'ACTIVO' }
  ];
  const B = (id, n, sup, tipo, cant, total, trabIds, usuario, hora, fecha) => ({ id, fecha, supervisor: sup, tipo, cantidad: cant, total: String(total), trabajadores: trabIds, usuario, hora, estado:'ACTIVO' });
  const bonificaciones = [
    B('B0001', 15, 'Carlos Ramírez', 'Aplicación', 3, '240.00', ['TRAB001','TRAB002','TRAB003'], 'admin', '08:30:00', diaAtras(15)),
    B('B0002', 14, 'María Gutiérrez', 'Riego', 2, '140.00', ['TRAB004','TRAB005'], 'jperez', '09:15:00', diaAtras(14)),
    B('B0003', 13, 'Jorge Salas', 'Cosecha', 2, '200.00', ['TRAB007','TRAB008'], 'admin', '10:00:00', diaAtras(13)),
    B('B0004', 12, 'Rosa Mendoza', 'Empaque', 1, '60.00', ['TRAB009'], 'admin', '11:20:00', diaAtras(12)),
    B('B0005', 10, 'Carlos Ramírez', 'Responsabilidad', 3, '210.00', ['TRAB001','TRAB002','TRAB003'], 'admin', '08:45:00', diaAtras(10)),
    B('B0006', 9, 'María Gutiérrez', 'Movilidad', 2, '100.00', ['TRAB004','TRAB005'], 'jperez', '09:40:00', diaAtras(9)),
    B('B0007', 8, 'Jorge Salas', 'Poda', 2, '180.00', ['TRAB007','TRAB008'], 'admin', '10:30:00', diaAtras(8)),
    B('B0008', 7, 'Rosa Mendoza', 'Responsabilidad', 1, '70.00', ['TRAB009'], 'admin', '11:10:00', diaAtras(7)),
    B('B0009', 6, 'Carlos Ramírez', 'Cosecha', 3, '300.00', ['TRAB001','TRAB002','TRAB003'], 'admin', '08:50:00', diaAtras(6)),
    B('B0010', 5, 'María Gutiérrez', 'Empaque', 2, '120.00', ['TRAB004','TRAB005'], 'admin', '09:55:00', diaAtras(5)),
    B('B0011', 4, 'Jorge Salas', 'Aplicación', 2, '160.00', ['TRAB007','TRAB008'], 'admin', '10:20:00', diaAtras(4)),
    B('B0012', 3, 'Rosa Mendoza', 'Riego', 1, '70.00', ['TRAB009'], 'admin', '11:30:00', diaAtras(3)),
    B('B0013', 2, 'Carlos Ramírez', 'Movilidad', 3, '150.00', ['TRAB001','TRAB002','TRAB003'], 'admin', '08:35:00', diaAtras(2)),
    B('B0014', 1, 'María Gutiérrez', 'Poda', 2, '180.00', ['TRAB004','TRAB005'], 'admin', '09:25:00', diaAtras(1)),
    B('B0015', 0, 'Jorge Salas', 'Movilidad', 2, '90.00', ['TRAB007','TRAB008'], 'admin', '08:10:00', hoyS),
    B('B0016', 0, 'Rosa Mendoza', 'Cosecha', 1, '100.00', ['TRAB009'], 'admin', '09:05:00', hoyS),
    B('B0017', 20, 'Carlos Ramírez', 'Empaque', 3, '180.00', ['TRAB001','TRAB002','TRAB003'], 'admin', '08:15:00', diaAtras(20)),
    B('B0018', 21, 'María Gutiérrez', 'Aplicación', 2, '160.00', ['TRAB004','TRAB005'], 'admin', '09:35:00', diaAtras(21)),
    B('B0019', 22, 'Jorge Salas', 'Riego', 2, '140.00', ['TRAB007','TRAB008'], 'admin', '10:10:00', diaAtras(22)),
    B('B0020', 23, 'Rosa Mendoza', 'Poda', 1, '90.00', ['TRAB009'], 'admin', '11:40:00', diaAtras(23)),
    B('B0021', 24, 'Carlos Ramírez', 'Cosecha', 3, '300.00', ['TRAB001','TRAB002','TRAB003'], 'admin', '08:25:00', diaAtras(24)),
    B('B0022', 25, 'María Gutiérrez', 'Responsabilidad', 2, '140.00', ['TRAB004','TRAB005'], 'admin', '09:45:00', diaAtras(25)),
    B('B0023', 26, 'Jorge Salas', 'Empaque', 2, '120.00', ['TRAB007','TRAB008'], 'admin', '10:05:00', diaAtras(26))
  ];
  const auditoria = [
    { id:'A001', usuario:'admin', accion:'CREAR BONIFICACION', fecha: diaAtras(1), hora:'09:13:00', detalle:'B0001 · Carlos Ramírez · Aplicación · 3 trabajadores · S/ 240' },
    { id:'A002', usuario:'jperez', accion:'CREAR BONIFICACION', fecha: diaAtras(1), hora:'10:02:00', detalle:'B0002 · María Gutiérrez · Riego · 2 trabajadores · S/ 140' },
    { id:'A003', usuario:'admin', accion:'CREAR BONIFICACION', fecha: hoyS, hora:'08:12:00', detalle:'B0015 · Jorge Salas · Movilidad · 2 trabajadores · S/ 90' },
    { id:'A004', usuario:'admin', accion:'CREAR BONIFICACION', fecha: hoyS, hora:'09:06:00', detalle:'B0016 · Rosa Mendoza · Cosecha · 1 trabajadores · S/ 100' },
    { id:'A005', usuario:'admin', accion:'CREAR TRABAJADOR', fecha: diaAtras(5), hora:'15:00:00', detalle:'TRAB009 · Andrés Díaz Castillo · Supervisor: Rosa Mendoza' },
    { id:'A006', usuario:'admin', accion:'CREAR USUARIO', fecha: diaAtras(6), hora:'16:20:00', detalle:'mruiz · María Ruiz · Rol: Consulta' },
    { id:'A007', usuario:'admin', accion:'CREAR BONIFICACION', fecha: diaAtras(9), hora:'09:40:00', detalle:'B0006 · María Gutiérrez · Movilidad · 2 trabajadores · S/ 100' },
    { id:'A008', usuario:'admin', accion:'CREAR BONIFICACION', fecha: diaAtras(10), hora:'08:45:00', detalle:'B0005 · Carlos Ramírez · Responsabilidad · 3 trabajadores · S/ 210' }
  ];
  const config = { version:'siba-v9', backend:'local-sqlite-indexeddb', nombre:'SIBA — Bonificaciones Agrícolas', moneda:'S/ ', empresa:'Agrícola El Sol', tipos: TIPOS_DEFECTO.join(', ') };
  return { usuarios, supervisores, trabajadores, bonificaciones, auditoria, config };
};

/* ---------------- Persistencia ---------------- */
async function saveAll() {
  await Promise.all([
    DB.set(K.usuarios, state.usuarios),
    DB.set(K.supervisores, state.supervisores),
    DB.set(K.trabajadores, state.trabajadores),
    DB.set(K.bonificaciones, state.bonificaciones),
    DB.set(K.auditoria, state.auditoria),
    DB.set(K.config, state.config)
  ]);
}
async function loadState() {
  const [usu, sup, tra, bon, aud, cfg] = await Promise.all([
    DB.get(K.usuarios), DB.get(K.supervisores), DB.get(K.trabajadores),
    DB.get(K.bonificaciones), DB.get(K.auditoria), DB.get(K.config)
  ]);
  if (Array.isArray(usu)) state.usuarios = usu;
  if (Array.isArray(sup)) state.supervisores = sup;
  if (Array.isArray(tra)) state.trabajadores = tra;
  if (Array.isArray(bon)) state.bonificaciones = bon;
  if (Array.isArray(aud)) state.auditoria = aud;
  if (cfg) state.config = cfg;
  MONEDA = (state.config && state.config.moneda) ? state.config.moneda : 'S/ ';
}
async function seedIfEmpty() {
  if (!state.usuarios.length) {
    const s = SEED();
    state.usuarios = s.usuarios; state.supervisores = s.supervisores; state.trabajadores = s.trabajadores;
    state.bonificaciones = s.bonificaciones; state.auditoria = s.auditoria; state.config = s.config;
    await saveAll();
    return true;
  }
  return false;
}

/* ---------------- Autenticación y permisos ---------------- */
function sesionGuardar() { try { sessionStorage.setItem('siba_sesion', JSON.stringify({ id: state.sesion.id, usuario: state.sesion.usuario, nombre: state.sesion.nombre, rol: state.sesion.rol, usuarioSupervisor: state.sesion.usuarioSupervisor })); } catch (e) {} }
function sesionLeer() { try { const s = sessionStorage.getItem('siba_sesion'); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
function hasPerm(vista) { return !state.sesion || ROLES[state.sesion.rol].vistas.includes(vista); }

function login() {
  const u = $('loginUser').value.trim().toLowerCase();
  const p = $('loginPass').value;
  const user = state.usuarios.find((x) => x.usuario.toLowerCase() === u && x.pass === hashPass(p) && x.estado !== 'INACTIVO');
  const err = $('loginErr');
  if (!user) { err.textContent = 'Usuario o contraseña incorrectos'; err.classList.remove('hidden'); return; }
  err.classList.add('hidden');
  state.sesion = { id: user.id, usuario: user.usuario, nombre: user.nombre, rol: user.rol, usuarioSupervisor: user.usuarioSupervisor || null };
  sesionGuardar();
  entrarApp();
}
function logout() {
  state.sesion = null;
  try { sessionStorage.removeItem('siba_sesion'); } catch (e) {}
  $('app').classList.remove('show');
  $('loginScreen').classList.remove('hidden');
  $('loginPass').value = '';
  renderLoginHint();
}

/* ---------------- Navegación ---------------- */
function navFiltrada() {
  document.querySelectorAll('.nav-item').forEach((b) => {
    const roleAttr = b.dataset.role;
    if (roleAttr) {
      const roles = roleAttr.split(',');
      b.style.display = state.sesion && roles.includes(state.sesion.rol) ? 'flex' : 'none';
    } else b.style.display = 'flex';
  });
}
function showView(v) {
  if (!hasPerm(v)) { toast('No tienes permiso para esta sección', 'err'); v = 'dashboard'; }
  state.view = v;
  document.querySelectorAll('.view').forEach((el) => el.classList.remove('active'));
  $('view-' + v).classList.add('active');
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $('viewTitle').textContent = VIEW_TITLES[v];
  renderVista(v);
  $('appMain').scrollTop = 0;
}
function renderVista(v) {
  if (v === 'dashboard') renderDashboard();
  else if (v === 'nueva') renderNueva();
  else if (v === 'historial') renderHistorial();
  else if (v === 'bonificados') renderBonificados();
  else if (v === 'reportes') renderReportes();
  else if (v === 'usuarios') renderUsuariosVista();
  else if (v === 'gestion') { ajustarGestTabsPorRol(); switchGestTab(state.gestTab); renderDBInfo(); }
}

/* ---------------- Helpers ---------------- */
function renderLoginHint() {
  const u = state.usuarios.filter((x) => x.estado !== 'INACTIVO');
  const hasAdmin = u.some((x) => x.rol === 'Administrador');
  $('loginUser').value = hasAdmin ? 'admin' : (u[0] ? u[0].usuario : '');
  $('loginPass').value = '';
}
function entrarApp() {
  $('loginScreen').classList.add('hidden');
  $('app').classList.add('show');
  $('userName').textContent = state.sesion.nombre;
  $('userRole').textContent = ROLES[state.sesion.rol].label;
  navFiltrada();
  showView('dashboard');
  renderSyncUI();
  // Sincronización automática al entrar (si hay URL configurada)
  if (SYNC.configurado) {
    setTimeout(() => { syncAhora(); }, 800);
  }
}
function trabajadorNombre(id) {
  const t = state.trabajadores.find((x) => x.id === id);
  return t ? (t.nombres + ' ' + t.apellidos) : id;
}
function nombreCorto(nombreCompleto) {
  // "Carlos Ramírez" -> "C. Ramírez"
  const partes = String(nombreCompleto || '').trim().split(/\s+/);
  if (partes.length < 2) return nombreCompleto || '—';
  return partes[0].charAt(0) + '. ' + partes[partes.length - 1];
}
function tipoChip(tipo) {
  const colores = ['chip-pri','chip-green','chip-amber','chip-gray'];
  let h = 0; for (let i = 0; i < String(tipo).length; i++) h = (h * 31 + tipo.charCodeAt(i)) >>> 0;
  return '<span class="chip ' + colores[h % colores.length] + '">' + esc(tipo) + '</span>';
}
function tiposDisponibles() {
  const cfg = state.config || {};
  const lista = (cfg.tipos || '').split(',').map((s) => s.trim()).filter(Boolean);
  return lista.length ? lista : TIPOS_DEFECTO;
}
/* Auditoría */
async function registrarAuditoria(accion, detalle) {
  const n = state.auditoria.reduce((m, a) => Math.max(m, parseInt((a.id || 'A0').slice(1), 10) || 0), 0) + 1;
  state.auditoria.push({ id: 'A' + String(n).padStart(3, '0'), usuario: state.sesion ? state.sesion.usuario : 'sistema', accion, fecha: hoy(), hora: horaAhora(), detalle });
  await saveAll();
}

/* ---------------- Dashboard ---------------- */
function bonosActivos() { return state.bonificaciones.filter((b) => b.estado !== 'INACTIVO'); }
/* Visibilidad por rol: el Supervisor solo ve los bonos de su equipo */
function esRolSupervisor() { return state.sesion && state.sesion.rol === 'Supervisor' && state.sesion.usuarioSupervisor; }
function equipoIdsSupervisor() {
  const sup = state.sesion ? state.sesion.usuarioSupervisor : null;
  if (!sup) return null;
  return new Set(state.trabajadores.filter((t) => t.estado !== 'INACTIVO' && t.supervisor === sup).map((t) => t.id));
}
function bonosVisibles() {
  let lista = bonosActivos();
  const ids = equipoIdsSupervisor();
  if (ids) lista = lista.filter((b) => (b.trabajadores || []).some((id) => ids.has(id)));
  return lista;
}
function trabajadoresVisibles() {
  const ids = equipoIdsSupervisor();
  return state.trabajadores.filter((t) => t.estado !== 'INACTIVO' && (!ids || ids.has(t.id)));
}
function renderDashboard() {
  const bonos = bonosVisibles();
  const hoyS = hoy();
  const hoyLista = bonos.filter((b) => b.fecha === hoyS);
  const montoHoy = hoyLista.reduce((s, b) => s + num(b.total), 0);
  const trabajadoresActivos = trabajadoresVisibles();
  const bonificados = bonos.reduce((s, b) => s + (Array.isArray(b.trabajadores) ? b.trabajadores.length : 0), 0);

  $('kpiBonos').textContent = bonos.length;
  $('kpiBonosHoy').textContent = hoyLista.length + (hoyLista.length === 1 ? ' hoy' : ' hoy');
  $('kpiMonto').textContent = fmt(bonos.reduce((s, b) => s + num(b.total), 0));
  $('kpiMontoHoy').textContent = fmt(montoHoy) + ' hoy';
  $('kpiTrabajadores').textContent = trabajadoresActivos.length;
  $('kpiBonificados').textContent = bonificados;

  // Semana
  const dias = [];
  for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); dias.push(d); }
  const chart = $('chartSemana');
  const montosSemana = dias.map((d) => {
    const ds = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
    return bonos.filter((b) => b.fecha === ds).reduce((s, b) => s + num(b.total), 0);
  });
  const max = Math.max(1, ...montosSemana);
  $('semanaTotal').textContent = fmt(montosSemana.reduce((s, t) => s + t, 0));
  if (montosSemana.every((t) => t === 0)) {
    chart.innerHTML = '<div class="empty-state" style="padding:26px"><div class="e-ico" style="font-size:30px">📊</div><p>Sin bonificaciones esta semana.</p></div>';
  } else {
    chart.innerHTML = dias.map((d, i) => {
      const ds = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
      const v = montosSemana[i];
      const pct = Math.max(3, Math.round((v / max) * 100));
      return '<div class="bar-col ' + (v === 0 ? 'zero' : '') + '"><div class="bar-fill" style="height:' + pct + '%"></div>' +
        (v > 0 ? '<div class="bar-val">' + fmt(v).replace(MONEDA, '') + '</div>' : '') +
        '<div class="bar-lab">' + diaSemana(ds) + '</div></div>';
    }).join('');
  }

  // Resumen por tipo
  const porTipo = {};
  bonos.forEach((b) => { porTipo[b.tipo] = porTipo[b.tipo] || { cant: 0, total: 0 }; porTipo[b.tipo].cant++; porTipo[b.tipo].total += num(b.total); });
  const tiposArr = Object.entries(porTipo).sort((a, b) => b[1].total - a[1].total);
  $('tipoSub').textContent = tiposArr.length + ' tipo(s)';
  $('resumenTipos').innerHTML = tiposArr.length ? tiposArr.map(([t, d]) =>
    '<div class="list-row"><div class="avatar ' + (['','g','a'][0]) + '">' + esc(t.charAt(0).toUpperCase()) + '</div>' +
    '<div class="row-main"><div class="row-title">' + esc(t) + '</div><div class="row-sub">' + d.cant + (d.cant === 1 ? ' bonificación' : ' bonificaciones') + '</div></div>' +
    '<div class="row-right"><div class="row-price small">' + fmt(d.total) + '</div></div></div>'
  ).join('') : '<div class="empty-state"><div class="e-ico">🏷️</div><p>Aún no hay bonificaciones registradas.</p></div>';

  // Últimas bonificaciones
  const ultimos = [...bonos].sort((a, b) => (b.fecha + (b.hora || '')).localeCompare(a.fecha + (a.hora || ''))).slice(0, 6);
  $('ultimosBonos').innerHTML = ultimos.length ? ultimos.map((b) =>
    '<div class="list-row"><div class="avatar g">🎁</div>' +
    '<div class="row-main"><div class="row-title">' + esc(b.tipo) + ' · ' + esc(nombreCorto(b.supervisor)) + '</div>' +
    '<div class="row-sub">' + b.fecha + ' · ' + (Array.isArray(b.trabajadores) ? b.trabajadores.length : 0) + ' trabajadores · ' + esc(b.usuario) + '</div></div>' +
    '<div class="row-right"><div class="row-price small">' + fmt(b.total) + '</div></div></div>'
  ).join('') : '<div class="empty-state"><div class="e-ico">🎁</div><p>Sin bonificaciones registradas.</p></div>';
}

/* ---------------- Nueva bonificación ---------------- */
function supervisorRestringido() {
  return state.sesion && state.sesion.rol === 'Supervisor' && state.sesion.usuarioSupervisor;
}
function renderNueva() {
  // Supervisor
  const sel = $('nbSupervisor');
  const prev = sel.value;
  const sups = state.supervisores.filter((s) => s.estado !== 'INACTIVO');
  sel.innerHTML = sups.map((s) => '<option value="' + esc(s.nombre) + '">' + esc(s.nombre) + ' — ' + esc(s.area) + '</option>').join('');
  const restringido = supervisorRestringido();
  $('lblSupervisor').textContent = 'Supervisor *' + (restringido ? ' (solo tu equipo)' : '');
  $('nbSupHint').textContent = restringido ? 'Como supervisor, solo puedes registrar bonificaciones para tu equipo: ' + esc(restringido) + '.' : 'Selecciona el supervisor responsable del equipo beneficiado.';
  sel.disabled = !!restringido;
  if (restringido) {
    const opt = sups.find((s) => s.nombre === restringido);
    if (opt) sel.value = opt.nombre;
    else { sel.innerHTML = '<option value="' + esc(restringido) + '">' + esc(restringido) + '</option>'; sel.value = restringido; }
  } else if (prev && sups.some((s) => s.nombre === prev)) sel.value = prev;

  // Tipos
  const selT = $('nbTipo');
  const prevT = selT.value;
  selT.innerHTML = tiposDisponibles().map((t) => '<option value="' + esc(t) + '">' + esc(t) + '</option>').join('');
  if (prevT && tiposDisponibles().includes(prevT)) selT.value = prevT;

  // Trabajadores: solo los del supervisor elegido
  cargarWorkers();
  actualizarResumenBono();
}
function equipoDeSupervisor(supNombre) {
  return state.trabajadores.filter((t) => t.estado !== 'INACTIVO' && t.supervisor === supNombre);
}
function cargarWorkers() {
  const sup = $('nbSupervisor').value;
  const q = $('nbSearch').value.trim().toLowerCase();
  const lista = equipoDeSupervisor(sup).filter((t) => (t.nombres + ' ' + t.apellidos + ' ' + (t.codigo || '') + ' ' + (t.dni || '')).toLowerCase().includes(q));
  const selIds = new Set((state._bonoSel || []));
  const cont = $('nbWorkers');
  if (!lista.length) {
    cont.innerHTML = '<div class="empty-state" style="padding:22px"><div class="e-ico" style="font-size:28px">👥</div><p>' +
      (q ? 'Sin resultados para «' + esc(q) + '»' : 'No hay trabajadores en el equipo de ' + esc(sup)) + '</p></div>';
  } else {
    cont.innerHTML = lista.map((t) => {
      const sel = selIds.has(t.id);
      return '<label class="worker-opt' + (sel ? ' sel' : '') + '">' +
        '<input type="checkbox" ' + (sel ? 'checked' : '') + ' onchange="toggleWorkerSel(\'' + t.id + '\', this.checked)">' +
        '<div class="w-name">' + esc(t.nombres + ' ' + t.apellidos) + '</div>' +
        '<div class="w-code">' + esc(t.codigo || '') + (t.dni ? ' · DNI ' + esc(t.dni) : '') + '</div></label>';
    }).join('');
  }
  actualizarResumenBono();
}
function toggleWorkerSel(id, on) {
  if (!state._bonoSel) state._bonoSel = [];
  if (on) { if (!state._bonoSel.includes(id)) state._bonoSel.push(id); }
  else state._bonoSel = state._bonoSel.filter((x) => x !== id);
  actualizarResumenBono();
  const cb = document.querySelector('#nbWorkers input[value]');
  // marcar estilo
  const labels = document.querySelectorAll('.worker-opt');
  labels.forEach((l) => {
    const inp = l.querySelector('input');
    if (inp && inp.value === undefined) return;
  });
  cargarWorkersVisual();
}
function cargarWorkersVisual() {
  const selIds = new Set((state._bonoSel || []));
  document.querySelectorAll('.worker-opt').forEach((l) => {
    const inp = l.querySelector('input');
    l.classList.toggle('sel', inp.checked);
  });
  actualizarResumenBono();
}
function selectAllToggle(on) {
  const sup = $('nbSupervisor').value;
  const lista = equipoDeSupervisor(sup).filter((t) => {
    const q = $('nbSearch').value.trim().toLowerCase();
    return !q || (t.nombres + ' ' + t.apellidos + ' ' + (t.codigo || '') + ' ' + (t.dni || '')).toLowerCase().includes(q);
  });
  if (!state._bonoSel) state._bonoSel = [];
  if (on) lista.forEach((t) => { if (!state._bonoSel.includes(t.id)) state._bonoSel.push(t.id); });
  else state._bonoSel = state._bonoSel.filter((id) => !lista.some((t) => t.id === id));
  const cont = $('nbWorkers');
  cont.querySelectorAll('input[type=checkbox]').forEach((cb) => { cb.checked = on; });
  cargarWorkersVisual();
}
function limpiarSeleccion() {
  state._bonoSel = [];
  $('nbSelectAll').checked = false;
  cargarWorkersVisual();
}
function actualizarResumenBono() {
  const n = (state._bonoSel || []).length;
  const monto = num($('nbMonto') ? $('nbMonto').value : 50);
  $('nbCountSel').textContent = n + (n === 1 ? ' trabajador' : ' trabajadores');
  $('nbTotal').textContent = fmt(n * monto);
  $('btnCrearBono').disabled = n === 0;
}
async function crearBono() {
  const sup = $('nbSupervisor').value;
  const tipo = $('nbTipo').value;
  const monto = num($('nbMonto').value);
  const sel = state._bonoSel || [];
  if (!sup) { toast('Selecciona un supervisor', 'err'); return; }
  if (!tipo) { toast('Selecciona el tipo de bonificación', 'err'); return; }
  if (monto <= 0) { toast('El monto debe ser mayor a 0', 'err'); return; }
  if (!sel.length) { toast('Selecciona al menos un trabajador', 'err'); return; }

  // SEGURIDAD: un supervisor SOLO puede bonificar a su propio equipo
  const restringido = supervisorRestringido();
  if (restringido && sup !== restringido) {
    toast('Solo puede crear bonificaciones para su propio equipo', 'err');
    return;
  }
  // Validar que TODOS los seleccionados pertenecen al supervisor elegido
  const equipo = new Set(equipoDeSupervisor(sup).map((t) => t.id));
  const ajenos = sel.filter((id) => !equipo.has(id));
  if (ajenos.length) { toast('Hay trabajadores que no pertenecen al equipo de ' + esc(sup), 'err'); return; }

  const n = state.bonificaciones.reduce((m, b) => Math.max(m, parseInt((b.id || 'B0').slice(1), 10) || 0), 0) + 1;
  const bono = {
    id: 'B' + String(n).padStart(4, '0'),
    fecha: hoy(), hora: horaAhora(),
    supervisor: sup, tipo,
    cantidad: sel.length,
    total: (monto * sel.length).toFixed(2),
    trabajadores: [...sel],
    usuario: state.sesion.usuario,
    estado: 'ACTIVO'
  };
  state.bonificaciones.push(bono);
  await registrarAuditoria('CREAR BONIFICACION', bono.id + ' · ' + sup + ' · ' + tipo + ' · ' + sel.length + ' trabajadores · ' + fmt(num(bono.total)));
  state._bonoSel = [];
  $('nbSelectAll').checked = false;
  $('nbSearch').value = '';
  toast('Bonificación ' + bono.id + ' registrada', 'ok');
  renderNueva();
  renderDashboard();
  renderHistorial();
  openBono(bono.id);
}
function openBono(id) {
  const b = state.bonificaciones.find((x) => x.id === id);
  if (!b) return;
  const trabajadores = (b.trabajadores || []).map(trabajadorNombre).join('</div><div class="row-sub">');
  $('bonoDetail').innerHTML =
    '<div class="bono-detail-head"><div><div class="bd-id">' + esc(b.id) + '</div>' +
    '<div style="font-size:11.5px;color:var(--pri-dark)">' + esc(b.fecha) + ' ' + esc(b.hora || '') + ' · ' + esc(b.usuario) + '</div></div>' +
    '<div class="bd-total">' + fmt(b.total) + '</div></div>' +
    '<div class="form-grid" style="margin-bottom:12px">' +
      '<div class="field"><label>Tipo</label><div>' + tipoChip(b.tipo) + '</div></div>' +
      '<div class="field"><label>Supervisor</label><div style="font-weight:700">' + esc(b.supervisor) + '</div></div>' +
      '<div class="field"><label>Trabajadores</label><div style="font-weight:800">' + (b.trabajadores || []).length + '</div></div>' +
      '<div class="field"><label>Total</label><div style="font-weight:800;color:var(--pri-dark)">' + fmt(b.total) + '</div></div>' +
    '</div>' +
    '<div class="field"><label>Trabajadores beneficiados</label>' +
    '<div style="border:1px solid var(--line);border-radius:10px;padding:8px 12px;max-height:220px;overflow-y:auto">' +
    (trabajadores ? trabajadores.split('</div><div class="row-sub">').map((t) => '<div class="list-row" style="padding:7px 0"><div class="avatar g" style="width:32px;height:32px;font-size:12px">👤</div><div class="row-main"><div class="row-title" style="font-size:13px">' + esc(t) + '</div></div></div>').join('') : '—') +
    '</div></div>';
  openModal('modalBonoBack', true);
}

/* ---------------- Filtro por rango de fechas ---------------- */
function fmtFechaISO(d) { return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); }
function rangoPreset(p) {
  const fin = new Date(); fin.setHours(23,59,59,999);
  const ini = new Date(fin);
  if (p === 'hoy') ini.setHours(0,0,0,0);
  else if (p === 'ayer') { ini.setDate(ini.getDate()-1); ini.setHours(0,0,0,0); fin.setDate(fin.getDate()-1); fin.setHours(23,59,59,999); }
  else if (p === '7d') { ini.setDate(ini.getDate()-6); ini.setHours(0,0,0,0); }
  else if (p === 'mes') { ini.setDate(1); ini.setHours(0,0,0,0); }
  return { desde: fmtFechaISO(ini), hasta: fmtFechaISO(fin) };
}
function enRango(fecha, desde, hasta) {
  if (!desde && !hasta) return true;
  if (desde && fecha < desde) return false;
  if (hasta && fecha > hasta) return false;
  return true;
}
function aplicarPresetRango(rg, p) {
  const r = rangoPreset(p);
  state[rg + 'Desde'] = r.desde;
  state[rg + 'Hasta'] = r.hasta;
  const d = $(rg + 'Desde'), h = $(rg + 'Hasta');
  if (d) d.value = r.desde;
  if (h) h.value = r.hasta;
  document.querySelectorAll('.date-filter .period-tab').forEach((b) => b.classList.toggle('active', b.dataset.rg === rg && b.dataset.rf === p));
  if (rg === 'hist') renderHistorial(); else renderBonificados();
}
function rangoInputsChanged(rg) {
  const d = $(rg + 'Desde'), h = $(rg + 'Hasta');
  state[rg + 'Desde'] = d ? d.value : '';
  state[rg + 'Hasta'] = h ? h.value : '';
  document.querySelectorAll('.date-filter .period-tab').forEach((b) => b.classList.toggle('active', false));
  if (rg === 'hist') renderHistorial(); else renderBonificados();
}
function limpiarRango(rg) {
  state[rg + 'Desde'] = ''; state[rg + 'Hasta'] = '';
  const d = $(rg + 'Desde'), h = $(rg + 'Hasta');
  if (d) d.value = ''; if (h) h.value = '';
  document.querySelectorAll('.date-filter .period-tab').forEach((b) => b.classList.toggle('active', b.dataset.rg === rg && b.dataset.rf === 'todo'));
  if (rg === 'hist') renderHistorial(); else renderBonificados();
}
function sincronizarRangoUI(rg) {
  const d = $(rg + 'Desde'), h = $(rg + 'Hasta');
  if (d && d.value !== state[rg + 'Desde']) d.value = state[rg + 'Desde'];
  if (h && h.value !== state[rg + 'Hasta']) h.value = state[rg + 'Hasta'];
  const manual = !!(state[rg + 'Desde'] || state[rg + 'Hasta']);
  document.querySelectorAll('.date-filter .period-tab').forEach((b) => {
    if (b.dataset.rg !== rg) return;
    if (!manual) b.classList.toggle('active', b.dataset.rf === 'todo');
    else b.classList.toggle('active', false);
  });
}

/* ---------------- Historial ---------------- */
function historialFiltrada() {
  const tipoF = state.histTipo;
  const q = state.histSearch.toLowerCase();
  let lista = bonosVisibles();
  if (tipoF) lista = lista.filter((b) => b.tipo === tipoF);
  if (state.histDesde || state.histHasta) lista = lista.filter((b) => enRango(b.fecha, state.histDesde, state.histHasta));
  if (q) lista = lista.filter((b) => (b.trabajadores || []).some((id) => trabajadorNombre(id).toLowerCase().includes(q)) || String(b.supervisor).toLowerCase().includes(q) || String(b.tipo).toLowerCase().includes(q) || String(b.id).toLowerCase().includes(q));
  return [...lista].sort((a, b) => (b.fecha + (b.hora || '')).localeCompare(a.fecha + (a.hora || '')));
}
function renderHistorial() {
  const tipoF = state.histTipo;
  const q = state.histSearch.toLowerCase();
  const sel = $('histTipoFilter');
  const prevT = sel.value;
  sel.innerHTML = '<option value="">Todos los tipos</option>' + tiposDisponibles().map((t) => '<option value="' + esc(t) + '">' + esc(t) + '</option>').join('');
  if (tipoF && tiposDisponibles().includes(tipoF)) sel.value = tipoF; else if (prevT) sel.value = prevT;
  $('histSearch').value = state.histSearch;
  sincronizarRangoUI('hist');

  const lista = historialFiltrada();

  $('histCount').textContent = lista.length + (lista.length === 1 ? ' resultado' : ' resultados');
  const cont = $('histTable');
  if (!lista.length) {
    cont.innerHTML = '<div class="empty-state"><div class="e-ico">📋</div><p>No hay bonificaciones que coincidan con los filtros.</p></div>';
    return;
  }
  cont.innerHTML = '<div class="table-wrap"><table class="tbl"><thead><tr>' +
    '<th>ID</th><th>Fecha</th><th>Supervisor</th><th>Tipo</th><th class="num">Trab.</th><th class="num">Total</th><th>Registró</th><th></th>' +
    '</tr></thead><tbody>' +
    lista.map((b) => '<tr>' +
      '<td style="font-weight:800">' + esc(b.id) + '</td>' +
      '<td>' + esc(b.fecha) + '<div style="font-size:10.5px;color:var(--muted)">' + esc(b.hora || '') + '</div></td>' +
      '<td>' + esc(nombreCorto(b.supervisor)) + '</td>' +
      '<td>' + tipoChip(b.tipo) + '</td>' +
      '<td class="num">' + (b.trabajadores || []).length + '</td>' +
      '<td class="num" style="font-weight:800">' + fmt(b.total) + '</td>' +
      '<td style="font-size:11.5px">' + esc(b.usuario) + '</td>' +
      '<td><button class="btn btn-ghost btn-sm" onclick="openBono(\'' + b.id + '\')">👁</button></td>' +
    '</tr>').join('') + '</tbody></table></div>';
}
function limpiarHistorial() {
  state.histTipo = ''; state.histSearch = ''; state.histDesde = ''; state.histHasta = '';
  renderHistorial();
}

/* ---------------- Trabajadores bonificados ---------------- */
function bonificadosFlat() {
  const filas = [];
  bonosVisibles().forEach((b) => {
    (b.trabajadores || []).forEach((tid) => {
      const t = state.trabajadores.find((x) => x.id === tid);
      filas.push({ bonoId: b.id, fecha: b.fecha, hora: b.hora, tipo: b.tipo, supervisor: b.supervisor, trabajadorId: tid, trabajador: t ? (t.nombres + ' ' + t.apellidos) : tid, codigo: t ? t.codigo : '', dni: t ? t.dni : '', total: num(b.total), usuario: b.usuario });
    });
  });
  return filas.sort((a, b) => (b.fecha + (b.hora || '')).localeCompare(a.fecha + (a.hora || '')));
}
function renderBonificados() {
  const q = $('bonifSearch').value.trim().toLowerCase();
  let filas = bonificadosFlat();
  if (state.bonifDesde || state.bonifHasta) filas = filas.filter((f) => enRango(f.fecha, state.bonifDesde, state.bonifHasta));
  if (q) filas = filas.filter((f) => (f.trabajador + ' ' + f.codigo + ' ' + f.dni + ' ' + f.bonoId + ' ' + f.supervisor + ' ' + f.tipo).toLowerCase().includes(q));
  sincronizarRangoUI('bonif');
  const cont = $('bonifTable');
  if (!filas.length) {
    cont.innerHTML = '<div class="empty-state"><div class="e-ico">👥</div><p>No hay trabajadores bonificados' + (q ? ' que coincidan con «' + esc(q) + '»' : '') + '.</p></div>';
    return;
  }
  const puede = puedeQuitarBonificado();
  cont.innerHTML = '<div class="table-wrap"><table class="tbl"><thead><tr>' +
    '<th>Trabajador</th><th>Código</th><th>Bono</th><th>Fecha</th><th>Supervisor</th><th>Tipo</th><th class="num">Monto</th>' +
    (puede ? '<th></th>' : '') +
    '</tr></thead><tbody>' +
    filas.map((f) => '<tr>' +
      '<td style="font-weight:700">' + esc(f.trabajador) + '<div style="font-size:10.5px;color:var(--muted)">DNI ' + esc(f.dni || '—') + '</div></td>' +
      '<td style="font-size:11.5px">' + esc(f.codigo) + '</td>' +
      '<td style="font-weight:800">' + esc(f.bonoId) + '</td>' +
      '<td>' + esc(f.fecha) + '</td>' +
      '<td>' + esc(nombreCorto(f.supervisor)) + '</td>' +
      '<td>' + tipoChip(f.tipo) + '</td>' +
      '<td class="num" style="font-weight:800">' + fmt(f.total / (state.bonificaciones.find((b) => b.id === f.bonoId)?.trabajadores?.length || 1)) + '</td>' +
      (puede ? '<td style="text-align:right"><button class="btn btn-ghost btn-sm" style="color:var(--red)" onclick="quitarTrabajadorDeBono(\'' + f.bonoId + '\',\'' + f.trabajadorId + '\')" title="Quitar a este trabajador de la bonificación">✕ Quitar</button></td>' : '') +
    '</tr>').join('') + '</tbody></table></div>';
}

/* ---------------- Reportes ---------------- */
function rangoPeriodo(p) {
  const fin = new Date(); fin.setHours(23, 59, 59, 999);
  const ini = new Date(fin);
  if (p === 'hoy') ini.setHours(0, 0, 0, 0);
  else if (p === 'ayer') { ini.setDate(ini.getDate() - 1); ini.setHours(0, 0, 0, 0); fin.setDate(fin.getDate() - 1); fin.setHours(23, 59, 59, 999); }
  else if (p === 'semana') { ini.setDate(ini.getDate() - 6); ini.setHours(0, 0, 0, 0); }
  else if (p === 'mes') { ini.setDate(1); ini.setHours(0, 0, 0, 0); }
  return { ini, fin };
}
function bonosPeriodo(p) {
  const { ini, fin } = rangoPeriodo(p);
  return bonosVisibles().filter((b) => { const t = new Date(b.fecha + 'T' + (b.hora || '00:00:00')); return t >= ini && t <= fin; });
}
function renderReportes() {
  document.querySelectorAll('.period-tab').forEach((b) => b.classList.toggle('active', b.dataset.p === state.periodo));
  const bs = bonosPeriodo(state.periodo);
  const monto = bs.reduce((s, b) => s + num(b.total), 0);
  const entregas = bs.reduce((s, b) => s + (Array.isArray(b.trabajadores) ? b.trabajadores.length : 0), 0);
  $('repBonos').textContent = bs.length;
  $('repMonto').textContent = fmt(monto);
  $('repPromedio').textContent = bs.length ? fmt(monto / bs.length) : fmt(0);
  $('repEntregas').textContent = entregas;

  // Por día
  const porDia = {};
  bs.forEach((b) => { porDia[b.fecha] = porDia[b.fecha] || { cant: 0, total: 0, entregas: 0 }; porDia[b.fecha].cant++; porDia[b.fecha].total += num(b.total); porDia[b.fecha].entregas += (b.trabajadores || []).length; });
  const dias = Object.keys(porDia).sort().reverse();
  $('repTablaDia').innerHTML = dias.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Fecha</th><th>Día</th><th class="num">Bonificaciones</th><th class="num">Entregas</th><th class="num">Total</th></tr></thead><tbody>' +
    dias.map((d) => '<tr><td>' + d + '</td><td>' + diaSemana(d) + '</td><td class="num">' + porDia[d].cant + '</td><td class="num">' + porDia[d].entregas + '</td><td class="num" style="font-weight:800">' + fmt(porDia[d].total) + '</td></tr>').join('') +
    '</tbody></table></div>' : '<div class="empty-state"><div class="e-ico">📈</div><p>Sin bonificaciones en este período.</p></div>';

  // Por tipo
  const porTipo = {};
  bs.forEach((b) => { porTipo[b.tipo] = porTipo[b.tipo] || { cant: 0, total: 0, entregas: 0 }; porTipo[b.tipo].cant++; porTipo[b.tipo].total += num(b.total); porTipo[b.tipo].entregas += (b.trabajadores || []).length; });
  const tiposArr = Object.entries(porTipo).sort((a, b) => b[1].total - a[1].total);
  $('repPorTipo').innerHTML = tiposArr.length ? tiposArr.map(([t, d], i) =>
    '<div class="list-row"><div class="avatar ' + (['','g','a'][i % 3] || '') + '">' + esc(t.charAt(0).toUpperCase()) + '</div>' +
    '<div class="row-main"><div class="row-title">' + esc(t) + '</div><div class="row-sub">' + d.cant + (d.cant === 1 ? ' bonificación' : ' bonificaciones') + ' · ' + d.entregas + ' entregas</div></div>' +
    '<div class="row-right"><div class="row-price small">' + fmt(d.total) + '</div></div></div>'
  ).join('') : '<div class="empty-state"><div class="e-ico">🏷️</div><p>Sin datos en este período.</p></div>';
}
function exportCSV() {
  const bs = bonosPeriodo(state.periodo);
  if (!bs.length) { toast('No hay bonificaciones para exportar', 'err'); return; }
  const rows = [['ID', 'Fecha', 'Hora', 'Supervisor', 'Tipo', 'Cantidad', 'Total', 'Trabajadores', 'Registró']];
  bs.forEach((b) => rows.push([b.id, b.fecha, b.hora || '', b.supervisor, b.tipo, (b.trabajadores || []).length, num(b.total).toFixed(2), (b.trabajadores || []).map(trabajadorNombre).join(' | '), b.usuario || '']));
  const csv = rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
  descargarArchivo('bonificaciones_' + state.periodo + '_' + hoy() + '.csv', csv, 'text/csv;charset=utf-8');
  toast('CSV descargado');
}
/* ---------------- Exportar bonificaciones (Excel / CSV) ---------------- */
function exportarBonificaciones() {
  const lista = historialFiltrada();
  if (!lista.length) { toast('No hay bonificaciones para exportar', 'err'); return; }
  const rows = [['ID', 'Fecha', 'Hora', 'Supervisor', 'Tipo', 'Trabajador', 'DNI', 'Código', 'Monto', 'Estado', 'Observaciones', 'Equipo/Dispositivo', 'Registró']];
  lista.forEach((b) => {
    const trabIds = (b.trabajadores || []).length ? b.trabajadores : [null];
    trabIds.forEach((tid, i) => {
      const t = tid ? state.trabajadores.find((x) => x.id === tid) : null;
      const montoPorTrab = num(b.total) / Math.max(1, (b.trabajadores || []).length);
      rows.push([
        b.id, b.fecha, b.hora || '', b.supervisor || '', b.tipo || '',
        t ? (t.nombres + ' ' + t.apellidos) : (tid || '—'),
        t ? (t.dni || '') : '', t ? (t.codigo || '') : '',
        montoPorTrab.toFixed(2), b.estado || 'ACTIVO', b.obs || '',
        b.equipo || b.dispositivo || b.device || '', b.usuario || ''
      ]);
    });
  });
  const formato = $('exportFormato') ? $('exportFormato').value : 'xlsx';
  const nombreBase = 'bonificaciones_' + hoy() + '_' + new Date().toTimeString().slice(0, 8).replace(/:/g, '');
  if (formato === 'csv') {
    const csv = rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
    descargarArchivo(nombreBase + '.csv', csv, 'text/csv;charset=utf-8');
    toast('CSV de bonificaciones descargado (' + lista.length + ' bonos)');
  } else {
    try {
      if (typeof XLSX === 'undefined') throw new Error('Librería XLSX no disponible');
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{wch:8},{wch:11},{wch:9},{wch:22},{wch:14},{wch:26},{wch:10},{wch:9},{wch:10},{wch:9},{wch:20},{wch:16},{wch:10}];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Bonificaciones');
      const bin = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([bin], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const enWebView = esCapacitor();
      const crearAncla = (href) => { const a = document.createElement('a'); a.href = href; a.download = nombreBase + '.xlsx'; a.target = '_blank'; a.rel = 'noopener'; a.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none'; document.body.appendChild(a); return a; };
      if (enWebView) {
        const fr = new FileReader();
        fr.onload = () => { const a = crearAncla(fr.result); a.click(); setTimeout(() => a.remove(), 1000); };
        fr.readAsDataURL(blob);
      } else {
        const url = URL.createObjectURL(blob);
        const a = crearAncla(url);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
      }
      toast('Excel de bonificaciones descargado (' + lista.length + ' bonos)');
    } catch (e) {
      console.error('[SIBA] Error al exportar Excel:', e);
      toast('No se pudo generar el Excel: ' + e.message, 'err');
    }
  }
}
/* Descarga de archivos robusta: PWA (blob URL) y APK/WebView Capacitor (data URI + ancla) */
function esCapacitor() {
  return typeof window !== 'undefined' && !!window.Capacitor && (window.Capacitor.isNativePlatform ? window.Capacitor.isNativePlatform() : /capacitor/i.test(navigator.userAgent || ''));
}
function descargarArchivo(nombre, contenido, mime) {
  const tipo = mime || 'application/octet-stream';
  const contenidoConBom = '\uFEFF' + contenido; // BOM UTF-8 para Excel y acentos
  const enWebView = esCapacitor();
  const crearAncla = (href) => {
    const a = document.createElement('a');
    a.href = href;
    a.download = nombre;
    a.target = '_blank';
    a.rel = 'noopener';
    a.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(a);
    return a;
  };
  try {
    if (enWebView) {
      // APK (WebView Capacitor): data URI — la más compatible con descargas programáticas
      const a = crearAncla('data:' + tipo + ';charset=utf-8,' + encodeURIComponent(contenidoConBom));
      a.click();
      setTimeout(() => a.remove(), 1000);
    } else {
      // PWA / navegador: blob URL (descarga nativa con nombre de archivo)
      const blob = new Blob([contenidoConBom], { type: tipo });
      const url = URL.createObjectURL(blob);
      const a = crearAncla(url);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
    }
    return true;
  } catch (e) {
    // Fallback universal: data URI
    try {
      const a = crearAncla('data:' + tipo + ';charset=utf-8,' + encodeURIComponent(contenidoConBom));
      a.click();
      setTimeout(() => a.remove(), 1000);
      return true;
    } catch (e2) {
      console.error('[SIBA] No se pudo descargar el archivo:', e2);
      toast('No se pudo descargar el archivo en este dispositivo', 'err');
      return false;
    }
  }
}

/* ================ Importación CSV / Excel ================ */
/* Parser CSV RFC 4180: maneja comillas, saltos de línea y separadores ; o , */
function parseCSV(texto) {
  const filas = [];
  let fila = [], campo = '', enComillas = false;
  const src = String(texto).replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (enComillas) {
      if (c === '"') {
        if (src[i + 1] === '"') { campo += '"'; i++; }
        else enComillas = false;
      } else campo += c;
    } else if (c === '"') {
      enComillas = true;
    } else if (c === ',' || c === ';') {
      fila.push(campo); campo = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      fila.push(campo); campo = '';
      if (fila.some((x) => String(x).trim() !== '')) filas.push(fila);
      fila = [];
    } else campo += c;
  }
  fila.push(campo);
  if (fila.some((x) => String(x).trim() !== '')) filas.push(fila);
  return filas;
}

/* Lee un archivo CSV o Excel (xlsx/xls) y devuelve un array de filas (array de arrays) */
function leerArchivoTabular(file) {
  return new Promise((resolve, reject) => {
    const nombre = String(file.name || '').toLowerCase();
    if (nombre.endsWith('.csv')) {
      const lector = new FileReader();
      lector.onload = () => {
        try { resolve(parseCSV(lector.result)); }
        catch (e) { reject(new Error('No se pudo leer el CSV: ' + e.message)); }
      };
      lector.onerror = () => reject(new Error('No se pudo leer el archivo CSV'));
      lector.readAsText(file, 'UTF-8');
    } else if (nombre.endsWith('.xlsx') || nombre.endsWith('.xls')) {
      if (typeof XLSX === 'undefined') { reject(new Error('El lector de Excel no está disponible en este dispositivo. Usa un archivo CSV.')); return; }
      const lector = new FileReader();
      lector.onload = () => {
        try {
          const wb = XLSX.read(new Uint8Array(lector.result), { type: 'array' });
          const hoja = wb.Sheets[wb.SheetNames[0]];
          const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, raw: true, defval: '' });
          resolve(filas.filter((f) => Array.isArray(f) && f.some((x) => String(x == null ? '' : x).trim() !== '')));
        } catch (e) { reject(new Error('No se pudo parsear el Excel: ' + e.message)); }
      };
      lector.onerror = () => reject(new Error('No se pudo leer el archivo Excel'));
      lector.readAsArrayBuffer(file);
    } else {
      reject(new Error('Formato no soportado. Usa CSV o Excel (.xlsx).'));
    }
  });
}

function normalizaTexto(v) { return String(v == null ? '' : v).trim(); }
function normalizaCodigo(v) { return String(v == null ? '' : v).trim().toUpperCase(); }

/* Plantillas descargables */
function descargarPlantillaSupervisores() {
  const csv = 'codigo,nombre,area\nSUP010,Ana Torres,Producción\nSUP011,Luís Vega,Riego\n';
  descargarArchivo('plantilla_supervisores.csv', csv, 'text/csv;charset=utf-8');
  toast('Plantilla de supervisores descargada');
}
function descargarPlantillaTrabajadores() {
  const csv = 'codigo,dni,apellidos,nombres,supervisor\nTRAB010,70123456,Huamán Torres,Pedro,Carlos Ramírez\nTRAB011,71234567,Quispe Rojas,Ana,María Gutiérrez\n';
  descargarArchivo('plantilla_trabajadores.csv', csv, 'text/csv;charset=utf-8');
  toast('Plantilla de trabajadores descargada');
}
function descargarPlantillaBonificaciones() {
  const hoyS = hoy();
  const csv = 'fecha,tipo,supervisor,trabajador,monto\n' + hoyS + ',Riego,Carlos Ramírez,TRAB001,50\n' + hoyS + ',Riego,Carlos Ramírez,TRAB002,50\nCosecha,Carlos Ramírez,TRAB003,40\n';
  descargarArchivo('plantilla_bonificaciones.csv', csv, 'text/csv;charset=utf-8');
  toast('Plantilla de bonificaciones descargada');
}

/* Importar Supervisores: código, nombre, área (área opcional) */
async function importarSupervisores(file) {
  try {
    const filas = await leerArchivoTabular(file);
    if (filas.length < 2) { toast('El archivo no tiene datos para importar', 'err'); return; }
    const header = filas[0].map((h) => normalizaTexto(h).toLowerCase());
    const idxCod = header.indexOf('codigo') >= 0 ? header.indexOf('codigo') : 0;
    const idxNom = header.indexOf('nombre') >= 0 ? header.indexOf('nombre') : 1;
    const idxArea = header.indexOf('area');
    const importados = [], omitidos = [];
    let supsNuevos = [];
    for (let i = 1; i < filas.length; i++) {
      const f = filas[i];
      const codigo = normalizaCodigo(f[idxCod]);
      const nombre = normalizaTexto(f[idxNom]);
      const area = idxArea >= 0 ? normalizaTexto(f[idxArea]) : '';
      if (!codigo || !nombre) { omitidos.push({ fila: i + 1, motivo: 'Falta código o nombre' }); continue; }
      const dupCod = state.supervisores.some((s) => normalizaCodigo(s.codigo) === codigo) || supsNuevos.some((s) => normalizaCodigo(s.codigo) === codigo);
      const dupNom = state.supervisores.some((s) => normalizaTexto(s.nombre).toLowerCase() === nombre.toLowerCase()) || supsNuevos.some((s) => normalizaTexto(s.nombre).toLowerCase() === nombre.toLowerCase());
      if (dupCod) { omitidos.push({ fila: i + 1, motivo: 'Código ya existe: ' + codigo }); continue; }
      if (dupNom) { omitidos.push({ fila: i + 1, motivo: 'Supervisor con ese nombre ya existe: ' + nombre }); continue; }
      const n = state.supervisores.reduce((m, s) => Math.max(m, parseInt((s.id || 'SUP000').slice(3), 10) || 0), 0) + 1;
      supsNuevos.push({ id: 'SUP' + String(n).padStart(3, '0'), codigo, nombre, area, estado: 'ACTIVO' });
      importados.push({ fila: i + 1, codigo, nombre });
    }
    if (!importados.length) { toast('No se importó ningún supervisor', 'err'); return; }
    state.supervisores = state.supervisores.concat(supsNuevos);
    await registrarAuditoria('IMPORTAR SUPERVISORES', importados.length + ' supervisores importados · ' + omitidos.length + ' omitidos · Archivo: ' + file.name);
    await saveAll();
    mostrarResumenImport('Supervisores', importados, omitidos, 'supervisor');
    renderSupervisores();
    renderTrabajadores();
    renderDashboard();
  } catch (e) {
    toast('Error al importar supervisores: ' + e.message, 'err');
  }
}

/* Importar Trabajadores: código, dni, apellidos, nombres, supervisor (supervisor por nombre) */
async function importarTrabajadores(file) {
  try {
    const filas = await leerArchivoTabular(file);
    if (filas.length < 2) { toast('El archivo no tiene datos para importar', 'err'); return; }
    const header = filas[0].map((h) => normalizaTexto(h).toLowerCase());
    const idxCod = header.indexOf('codigo') >= 0 ? header.indexOf('codigo') : 0;
    const idxDni = header.indexOf('dni') >= 0 ? header.indexOf('dni') : 1;
    const idxApe = header.indexOf('apellidos') >= 0 ? header.indexOf('apellidos') : 2;
    const idxNom = header.indexOf('nombres') >= 0 ? header.indexOf('nombres') : 3;
    const idxSup = header.indexOf('supervisor') >= 0 ? header.indexOf('supervisor') : 4;
    const importados = [], omitidos = [];
    const nuevosTrab = [], supervisoresCreados = [];
    const supNombres = new Set(state.supervisores.map((s) => normalizaTexto(s.nombre).toLowerCase()));
    for (let i = 1; i < filas.length; i++) {
      const f = filas[i];
      const codigo = normalizaCodigo(f[idxCod]);
      const dni = normalizaTexto(f[idxDni]);
      const apellidos = normalizaTexto(f[idxApe]);
      const nombres = normalizaTexto(f[idxNom]);
      const supervisor = normalizaTexto(f[idxSup]);
      if (!codigo || !apellidos || !nombres) { omitidos.push({ fila: i + 1, motivo: 'Falta código, apellidos o nombres' }); continue; }
      if (dni && !/^\d{8}$/.test(dni)) { omitidos.push({ fila: i + 1, motivo: 'DNI inválido (debe tener 8 dígitos): ' + dni }); continue; }
      if (state.trabajadores.some((t) => normalizaCodigo(t.codigo) === codigo) || nuevosTrab.some((t) => normalizaCodigo(t.codigo) === codigo)) {
        omitidos.push({ fila: i + 1, motivo: 'Código ya existe: ' + codigo }); continue;
      }
      if (dni && (state.trabajadores.some((t) => t.dni === dni) || nuevosTrab.some((t) => t.dni === dni))) {
        omitidos.push({ fila: i + 1, motivo: 'DNI ya registrado: ' + dni }); continue;
      }
      // Supervisor: si no existe, se crea automáticamente (área 'Sin área')
      let supNombre = '';
      if (supervisor) {
        const existente = state.supervisores.find((s) => normalizaTexto(s.nombre).toLowerCase() === supervisor.toLowerCase()) || supervisoresCreados.find((s) => normalizaTexto(s.nombre).toLowerCase() === supervisor.toLowerCase());
        if (existente) supNombre = existente.nombre;
        else {
          const n = state.supervisores.reduce((m, s) => Math.max(m, parseInt((s.id || 'SUP000').slice(3), 10) || 0), 0) + supervisoresCreados.length + 1;
          const ns = { id: 'SUP' + String(n).padStart(3, '0'), codigo: 'SUP' + String(n).padStart(3, '0'), nombre: supervisor, area: 'Sin área', estado: 'ACTIVO' };
          supervisoresCreados.push(ns);
          supNombre = ns.nombre;
        }
      }
      const n = state.trabajadores.reduce((m, t) => Math.max(m, parseInt((t.id || 'TRAB000').slice(4), 10) || 0), 0) + nuevosTrab.length + 1;
      nuevosTrab.push({ id: 'TRAB' + String(n).padStart(3, '0'), codigo, dni, apellidos, nombres, supervisor: supNombre, estado: 'ACTIVO' });
      importados.push({ fila: i + 1, codigo, dni, nombres, apellidos });
    }
    if (!importados.length) { toast('No se importó ningún trabajador', 'err'); return; }
    if (supervisoresCreados.length) state.supervisores = state.supervisores.concat(supervisoresCreados);
    state.trabajadores = state.trabajadores.concat(nuevosTrab);
    const detalle = importados.length + ' trabajadores importados · ' + omitidos.length + ' omitidos · ' +
      (supervisoresCreados.length ? supervisoresCreados.length + ' supervisores creados automáticamente (' + supervisoresCreados.map((s) => s.nombre).join(', ') + ')' : 'sin supervisores nuevos') + ' · Archivo: ' + file.name;
    await registrarAuditoria('IMPORTAR TRABAJADORES', detalle);
    await saveAll();
    mostrarResumenImport('Trabajadores', importados, omitidos, 'trabajador', supervisoresCreados);
    renderTrabajadores();
    renderDashboard();
  } catch (e) {
    toast('Error al importar trabajadores: ' + e.message, 'err');
  }
}

/* Importar Bonificaciones: fecha, tipo, supervisor, trabajador, monto
   - Una fila = un trabajador bonificado. Las filas con la misma (fecha, tipo, supervisor, monto)
     se agrupan en UN bono (estructura bonificaciones.trabajadores = array de ids).
   - Supervisor inexistente -> se crea automáticamente (área 'Sin área').
   - Trabajador inexistente (por código o nombre) -> se crea automáticamente con DNI vacío.
   - Tipo inexistente -> se añade automáticamente a la configuración de tipos. */
function normalizaFechaImport(v) {
  const t = normalizaTexto(v);
  if (!t) return '';
  // dd/mm/yyyy o dd-mm-yyyy -> yyyy-mm-dd
  let m = t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (m) return m[3] + '-' + String(parseInt(m[2], 10)).padStart(2, '0') + '-' + String(parseInt(m[1], 10)).padStart(2, '0');
  // yyyy-mm-dd
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(t)) {
    const p = t.split('-');
    return p[0] + '-' + String(parseInt(p[1], 10)).padStart(2, '0') + '-' + String(parseInt(p[2], 10)).padStart(2, '0');
  }
  return '';
}
async function importarBonificaciones(file) {
  try {
    const filas = await leerArchivoTabular(file);
    if (filas.length < 2) { toast('El archivo no tiene datos para importar', 'err'); return; }
    const header = filas[0].map((h) => normalizaTexto(h).toLowerCase());
    const idxFecha = header.indexOf('fecha') >= 0 ? header.indexOf('fecha') : 0;
    const idxTipo = header.indexOf('tipo') >= 0 ? header.indexOf('tipo') : 1;
    const idxSup = header.indexOf('supervisor') >= 0 ? header.indexOf('supervisor') : 2;
    const idxTrab = header.indexOf('trabajador') >= 0 ? header.indexOf('trabajador') : 3;
    const idxMonto = header.indexOf('monto') >= 0 ? header.indexOf('monto') : 4;
    const omitidos = [];
    const grupos = {};   // clave -> { fecha, tipo, supervisor, monto, trabajadores: [{id, nombre}], filas: [] }
    const orden = [];
    const supervisoresCreados = [], trabajadoresCreados = [], tiposNuevos = [];
    const tiposSet = new Set(tiposDisponibles().map((t) => t.toLowerCase()));
    const supNombres = new Set(state.supervisores.map((s) => normalizaTexto(s.nombre).toLowerCase()));
    const trabByCod = new Map(state.trabajadores.map((t) => [normalizaCodigo(t.codigo), t]));
    const trabByNom = new Map(state.trabajadores.map((t) => [normalizaTexto(t.nombres + ' ' + t.apellidos).toLowerCase(), t]));

    for (let i = 1; i < filas.length; i++) {
      const f = filas[i];
      const fecha = normalizaFechaImport(f[idxFecha]) || hoy();
      const tipo = normalizaTexto(f[idxTipo]);
      const supervisor = normalizaTexto(f[idxSup]);
      const trabajadorRef = normalizaTexto(f[idxTrab]);
      const monto = num(f[idxMonto]);
      if (!tipo) { omitidos.push({ fila: i + 1, motivo: 'Falta el tipo de bonificación' }); continue; }
      if (!supervisor) { omitidos.push({ fila: i + 1, motivo: 'Falta el supervisor' }); continue; }
      if (!trabajadorRef) { omitidos.push({ fila: i + 1, motivo: 'Falta el trabajador' }); continue; }
      if (!(monto > 0) || !isFinite(monto)) { omitidos.push({ fila: i + 1, motivo: 'Monto inválido (debe ser un número mayor a 0): ' + String(f[idxMonto]).trim() }); continue; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) { omitidos.push({ fila: i + 1, motivo: 'Fecha inválida (usa AAAA-MM-DD o DD/MM/AAAA): ' + String(f[idxFecha]).trim() }); continue; }

      // Tipo: si no existe en config, se añade automáticamente
      if (!tiposSet.has(tipo.toLowerCase())) {
        tiposSet.add(tipo.toLowerCase());
        if (!tiposNuevos.includes(tipo)) tiposNuevos.push(tipo);
      }
      // Supervisor: si no existe, se crea automáticamente
      let supNombre = '';
      const supEx = state.supervisores.find((s) => normalizaTexto(s.nombre).toLowerCase() === supervisor.toLowerCase()) ||
        supervisoresCreados.find((s) => normalizaTexto(s.nombre).toLowerCase() === supervisor.toLowerCase());
      if (supEx) supNombre = supEx.nombre;
      else {
        const n = state.supervisores.reduce((m, s) => Math.max(m, parseInt((s.id || 'SUP000').slice(3), 10) || 0), 0) + supervisoresCreados.length + 1;
        const ns = { id: 'SUP' + String(n).padStart(3, '0'), codigo: 'SUP' + String(n).padStart(3, '0'), nombre: supervisor, area: 'Sin área', estado: 'ACTIVO' };
        supervisoresCreados.push(ns);
        supNombre = ns.nombre;
      }
      // Trabajador: por código o por nombre; si no existe, se crea automáticamente
      let trab = trabByCod.get(normalizaCodigo(trabajadorRef)) || trabByNom.get(trabajadorRef.toLowerCase()) || null;
      if (!trab) {
        const creado = trabajadoresCreados.find((t) => normalizaCodigo(t.codigo) === normalizaCodigo(trabajadorRef) ||
          normalizaTexto(t.nombres + ' ' + t.apellidos).toLowerCase() === trabajadorRef.toLowerCase());
        if (creado) trab = creado;
        else {
          const n = state.trabajadores.reduce((m, t) => Math.max(m, parseInt((t.id || 'TRAB000').slice(4), 10) || 0), 0) + trabajadoresCreados.length + 1;
          const esCodigo = /^[A-Z0-9]{3,}$/i.test(trabajadorRef);
          const nt = { id: 'TRAB' + String(n).padStart(3, '0'), codigo: esCodigo ? trabajadorRef.toUpperCase() : 'TRAB' + String(n).padStart(3, '0'), dni: '', apellidos: esCodigo ? '(Importado)' : trabajadorRef, nombres: esCodigo ? trabajadorRef.toUpperCase() : '(Importado)', supervisor: supNombre, estado: 'ACTIVO' };
          trabajadoresCreados.push(nt);
          trab = nt;
          trabByCod.set(normalizaCodigo(nt.codigo), nt);
          trabByNom.set(normalizaTexto(nt.nombres + ' ' + nt.apellidos).toLowerCase(), nt);
        }
      }
      // Agrupar por (fecha, tipo, supervisor, monto)
      const clave = fecha + '|' + tipo + '|' + supNombre + '|' + monto.toFixed(2);
      if (!grupos[clave]) {
        grupos[clave] = { fecha, tipo, supervisor: supNombre, monto, trabajadores: [], filas: [] };
        orden.push(clave);
      }
      const g = grupos[clave];
      if (g.trabajadores.some((t) => t.id === trab.id)) { omitidos.push({ fila: i + 1, motivo: 'Trabajador repetido en el mismo bono: ' + trabajadorRef }); continue; }
      g.trabajadores.push({ id: trab.id, nombre: trab.nombres + ' ' + trab.apellidos });
      g.filas.push(i + 1);
    }
    if (!orden.length) { toast('No se importó ninguna bonificación', 'err'); return; }

    // Crear bonos agrupados
    const bonosNuevos = [];
    for (const clave of orden) {
      const g = grupos[clave];
      const n = state.bonificaciones.reduce((m, b) => Math.max(m, parseInt((b.id || 'B0').slice(1), 10) || 0), 0) + bonosNuevos.length + 1;
      const bono = {
        id: 'B' + String(n).padStart(4, '0'),
        fecha: g.fecha, hora: horaAhora(),
        supervisor: g.supervisor, tipo: g.tipo,
        cantidad: g.trabajadores.length,
        total: (g.monto * g.trabajadores.length).toFixed(2),
        trabajadores: g.trabajadores.map((t) => t.id),
        usuario: state.sesion ? state.sesion.usuario : 'sistema',
        estado: 'ACTIVO', origen: 'importacion'
      };
      bonosNuevos.push(bono);
    }
    if (supervisoresCreados.length) state.supervisores = state.supervisores.concat(supervisoresCreados);
    if (trabajadoresCreados.length) state.trabajadores = state.trabajadores.concat(trabajadoresCreados);
    if (tiposNuevos.length) {
      const cfg = state.config || {};
      const actuales = (cfg.tipos || '').split(',').map((s) => s.trim()).filter(Boolean);
      cfg.tipos = actuales.concat(tiposNuevos.filter((t) => !actuales.some((a) => a.toLowerCase() === t.toLowerCase()))).join(', ');
      state.config = cfg;
    }
    state.bonificaciones = state.bonificaciones.concat(bonosNuevos);
    const nTrabImport = bonosNuevos.reduce((s, b) => s + b.trabajadores.length, 0);
    const detalle = bonosNuevos.length + ' bonificaciones importadas (' + nTrabImport + ' trabajadores) · ' + omitidos.length + ' filas omitidas · ' +
      (supervisoresCreados.length ? supervisoresCreados.length + ' supervisores creados (' + supervisoresCreados.map((s) => s.nombre).join(', ') + ') · ' : '') +
      (trabajadoresCreados.length ? trabajadoresCreados.length + ' trabajadores creados (' + trabajadoresCreados.map((t) => t.codigo).join(', ') + ') · ' : '') +
      (tiposNuevos.length ? tiposNuevos.length + ' tipos nuevos (' + tiposNuevos.join(', ') + ') · ' : '') +
      'Archivo: ' + file.name;
    await registrarAuditoria('IMPORTAR BONIFICACIONES', detalle);
    await saveAll();
    mostrarResumenImport('Bonificaciones', bonosNuevos.map((b) => ({ codigo: b.id, nombre: b.tipo + ' · ' + b.supervisor + ' · ' + b.cantidad + ' trab. · ' + fmt(num(b.total)) })), omitidos, 'bonificación', supervisoresCreados, trabajadoresCreados.length + tiposNuevos.length);
    renderHistorial();
    renderDashboard();
  } catch (e) {
    toast('Error al importar bonificaciones: ' + e.message, 'err');
  }
}

/* Modal de resumen de importación */
function mostrarResumenImport(tipo, importados, omitidos, sustantivo, supsCreados, extras) {
  const cont = $('impResumen');
  const supsHTML = (supsCreados && supsCreados.length) ? '<div class="imp-note ok">🆕 Se crearon automáticamente ' + supsCreados.length + ' supervisor(es): <b>' + supsCreados.map((s) => esc(s.nombre)).join(', ') + '</b></div>' : '';
  const extrasHTML = (extras && extras > 0) ? '<div class="imp-note ok">🆕 Además se crearon automáticamente <b>' + extras + '</b> registro(s) relacionados (trabajadores y/o tipos de bonificación)</div>' : '';
  cont.innerHTML =
    '<div class="imp-kpis">' +
      '<div class="imp-kpi ok"><b>' + importados.length + '</b><span>importados</span></div>' +
      '<div class="imp-kpi warn"><b>' + omitidos.length + '</b><span>omitidos</span></div>' +
    '</div>' + supsHTML +
    (extras && extras > 0 ? extrasHTML : '') +
    (omitidos.length ? '<div class="imp-title">Motivos de omisión</div><div class="imp-omits">' + omitidos.map((o) => '<div class="imp-omit">Fila ' + o.fila + ' — ' + esc(o.motivo) + '</div>').join('') + '</div>' : '') +
    (importados.length ? '<div class="imp-title">Registros importados</div><div class="imp-imports">' + importados.map((r) => '<div class="imp-item">' + esc(r.codigo) + ' — ' + esc(r.nombres ? (r.nombres + ' ' + r.apellidos) : r.nombre) + '</div>').join('') + '</div>' : '');
  $('impTitulo').textContent = 'Resultado de importación — ' + tipo;
  openModal('modalImportBack', true);
}

/* --- Trabajadores CRUD --- */
function renderTrabajadores() {
  const q = $('trabSearch').value.trim().toLowerCase();
  const supF = $('trabSupFilter').value;
  const sel = $('trabSupFilter');
  const prev = sel.value;
  const puede = puedeGestionarPersonas();
  sel.innerHTML = '<option value="">Todos</option>' + state.supervisores.filter((s) => s.estado !== 'INACTIVO' && (!esRolSupervisor() || s.nombre === state.sesion.usuarioSupervisor)).map((s) => '<option value="' + esc(s.nombre) + '">' + esc(s.nombre) + '</option>').join('');
  if (prev && state.supervisores.some((s) => s.nombre === prev)) sel.value = prev;
  let lista = esRolSupervisor() ? equipoDeSupervisor(state.sesion.usuarioSupervisor) : state.trabajadores;
  if (supF) lista = lista.filter((t) => t.supervisor === supF);
  if (q) lista = lista.filter((t) => (t.nombres + ' ' + t.apellidos + ' ' + (t.codigo || '') + ' ' + (t.dni || '')).toLowerCase().includes(q));
  // Gate de permisos: botones de acción solo para Admin/Supervisor
  const nuevoBtn = $('btnNuevoTrabajador');
  if (nuevoBtn) nuevoBtn.style.display = puede ? '' : 'none';
  const imp = $('btnImportTrab'), plt = $('btnPlantillaTrab');
  if (imp) imp.style.display = puede ? '' : 'none';
  if (plt) plt.style.display = puede ? '' : 'none';
  $('trabList').innerHTML = lista.length ? lista.map((t) => {
    const chip = t.estado === 'INACTIVO' ? '<span class="chip chip-gray">Inactivo</span>' : '<span class="chip chip-green">Activo</span>';
    const acciones = puede
      ? '<div style="display:flex;gap:5px">' +
          '<button class="btn btn-ghost btn-sm" onclick="openTrabajador(\'' + t.id + '\')">✏️</button>' +
          '<button class="btn btn-ghost btn-sm" onclick="eliminarTrabajador(\'' + t.id + '\')" style="color:var(--red)">🗑️</button>' +
        '</div>'
      : '';
    return '<div class="list-row">' +
      '<div class="avatar ' + (t.estado === 'INACTIVO' ? 'r' : '') + '">' + esc((t.nombres || 'T').charAt(0).toUpperCase()) + '</div>' +
      '<div class="row-main"><div class="row-title">' + esc(t.nombres + ' ' + t.apellidos) + ' <span style="font-weight:600;color:var(--muted)">' + esc(t.codigo || '') + '</span></div>' +
      '<div class="row-sub">' + esc(t.supervisor || 'Sin supervisor') + ' · DNI ' + esc(t.dni || '—') + ' · ' + chip + '</div></div>' +
      acciones +
      '</div>';
  }).join('') : '<div class="empty-state"><div class="e-ico">👥</div><p>No hay trabajadores' + (q ? ' que coincidan con «' + esc(q) + '»' : '') + '.</p></div>';
}
function openTrabajador(id) {
  const t = id ? state.trabajadores.find((x) => x.id === id) : null;
  state.trabajadorEdit = t || null;
  $('mtTitle').textContent = t ? 'Editar trabajador' : 'Nuevo trabajador';
  $('mtCodigo').value = t ? (t.codigo || '') : '';
  $('mtDni').value = t ? (t.dni || '') : '';
  $('mtApellidos').value = t ? t.apellidos : '';
  $('mtNombres').value = t ? t.nombres : '';
  $('mtEstado').value = t ? (t.estado || 'ACTIVO') : 'ACTIVO';
  const sel = $('mtSupervisor');
  sel.innerHTML = '<option value="">Sin supervisor</option>' + state.supervisores.filter((s) => s.estado !== 'INACTIVO').map((s) => '<option value="' + esc(s.nombre) + '">' + esc(s.nombre) + '</option>').join('');
  sel.value = t ? (t.supervisor || '') : '';
  openModal('modalTrabajadorBack');
}
async function guardarTrabajador() {
  const codigo = $('mtCodigo').value.trim();
  const dni = $('mtDni').value.trim();
  const apellidos = $('mtApellidos').value.trim();
  const nombres = $('mtNombres').value.trim();
  const supervisor = $('mtSupervisor').value;
  if (!codigo || !apellidos || !nombres) { toast('Código, apellidos y nombres son obligatorios', 'err'); return; }
  if (dni && !/^\d{8}$/.test(dni)) { toast('El DNI debe tener 8 dígitos', 'err'); return; }
  const dup = state.trabajadores.find((t) => t.codigo.toLowerCase() === codigo.toLowerCase() && (!state.trabajadorEdit || t.id !== state.trabajadorEdit.id));
  if (dup) { toast('Ya existe un trabajador con ese código', 'err'); return; }
  if (dni) {
    const dupDni = state.trabajadores.find((t) => t.dni === dni && (!state.trabajadorEdit || t.id !== state.trabajadorEdit.id));
    if (dupDni) { toast('El DNI ' + dni + ' ya está registrado en ' + dupDni.nombres + ' ' + dupDni.apellidos + ' (' + dupDni.codigo + ')', 'err'); return; }
  }
  if (state.trabajadorEdit) {
    Object.assign(state.trabajadorEdit, { codigo, dni, apellidos, nombres, supervisor, estado: $('mtEstado').value });
    toast('Trabajador actualizado');
  } else {
    const n = state.trabajadores.reduce((m, t) => Math.max(m, parseInt((t.id || 'TRAB0').slice(4), 10) || 0), 0) + 1;
    const t = { id: 'TRAB' + String(n).padStart(3, '0'), codigo, dni, apellidos, nombres, supervisor, estado: $('mtEstado').value };
    state.trabajadores.push(t);
    toast('Trabajador creado');
  }
  await registrarAuditoria(state.trabajadorEdit ? 'EDITAR TRABAJADOR' : 'CREAR TRABAJADOR', codigo + ' · ' + nombres + ' ' + apellidos + ' · Supervisor: ' + (supervisor || '—'));
  closeModal('modalTrabajadorBack');
  renderTrabajadores();
  renderDashboard();
}
async function eliminarTrabajador(id) {
  const t = state.trabajadores.find((x) => x.id === id);
  if (!t) return;
  if (!confirmar('¿Eliminar al trabajador «' + t.nombres + ' ' + t.apellidos + '»? Los bonos históricos se conservan.')) return;
  t.estado = 'INACTIVO';
  await registrarAuditoria('ELIMINAR TRABAJADOR', t.codigo + ' · ' + t.nombres + ' ' + t.apellidos);
  await saveAll();
  toast('Trabajador eliminado');
  renderTrabajadores();
  renderDashboard();
}

/* --- Quitar un trabajador de una bonificación (v17) --- */
function puedeQuitarBonificado() {
  return state.sesion && (state.sesion.rol === 'Administrador' || state.sesion.rol === 'Supervisor');
}
async function quitarTrabajadorDeBono(bonoId, trabajadorId) {
  const b = state.bonificaciones.find((x) => x.id === bonoId);
  if (!b) return;
  const t = state.trabajadores.find((x) => x.id === trabajadorId);
  const nombre = t ? (t.nombres + ' ' + t.apellidos) : trabajadorId;
  if (!confirmar('¿Quitar a «' + nombre + '» de la bonificación ' + bonoId + '?\n\nEl trabajador dejará de aparecer en la lista de bonificados y el total se recalculará.')) return;
  const antes = (b.trabajadores || []).length;
  b.trabajadores = (b.trabajadores || []).filter((id) => id !== trabajadorId);
  if (b.trabajadores.length === antes) { toast('El trabajador ya no estaba en la bonificación', 'err'); return; }
  // Recalcular cantidad y total (monto por trabajador)
  if (b.trabajadores.length === 0) {
    b.estado = 'INACTIVO'; // sin trabajadores → la bonificación queda anulada
    b.cantidad = 0; b.total = '0.00';
  } else {
    const montoPorTrab = antes > 0 ? num(b.total) / antes : 0;
    b.cantidad = b.trabajadores.length;
    b.total = (montoPorTrab * b.trabajadores.length).toFixed(2);
  }
  b.updatedAt = new Date().toISOString(); // marca para sincronización
  await registrarAuditoria('QUITAR TRABAJADOR DE BONO', bonoId + ' · ' + nombre + (b.estado === 'INACTIVO' ? ' · bono anulado (sin trabajadores)' : ' · total recalculado ' + fmt(num(b.total))));
  await saveAll();
  toast(b.estado === 'INACTIVO' ? 'Bonificación ' + bonoId + ' anulada (sin trabajadores)' : 'Trabajador quitado de ' + bonoId);
  renderBonificados();
  renderHistorial();
  renderDashboard();
}


/* --- Auditoría --- */
function renderAuditoria() {
  const q = $('audSearch').value.trim().toLowerCase();
  let lista = [...state.auditoria].sort((a, b) => (b.fecha + (b.hora || '')).localeCompare(a.fecha + (a.hora || '')));
  if (q) lista = lista.filter((a) => (a.usuario + ' ' + a.accion + ' ' + a.detalle).toLowerCase().includes(q));
  const cont = $('audTable');
  if (!lista.length) {
    cont.innerHTML = '<div class="empty-state"><div class="e-ico">📋</div><p>Sin registros de auditoría.</p></div>';
    return;
  }
  cont.innerHTML = '<div class="table-wrap"><table class="tbl"><thead><tr><th>ID</th><th>Fecha</th><th>Hora</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead><tbody>' +
    lista.map((a) => '<tr><td style="font-weight:700">' + esc(a.id) + '</td><td>' + esc(a.fecha) + '</td><td style="font-size:11.5px">' + esc(a.hora || '') + '</td>' +
      '<td>' + esc(a.usuario) + '</td><td>' + (String(a.accion).startsWith('CREAR') ? '<span class="chip chip-pri">' + esc(a.accion) + '</span>' : String(a.accion).startsWith('EDITAR') ? '<span class="chip chip-amber">' + esc(a.accion) + '</span>' : '<span class="chip chip-red">' + esc(a.accion) + '</span>') + '</td>' +
      '<td style="font-size:12px;white-space:normal;min-width:220px">' + esc(a.detalle) + '</td></tr>').join('') + '</tbody></table></div>';
}
function exportAuditoria() {
  if (!state.auditoria.length) { toast('No hay registros para exportar', 'err'); return; }
  const rows = [['ID', 'Fecha', 'Hora', 'Usuario', 'Acción', 'Detalle']];
  [...state.auditoria].sort((a, b) => (b.fecha + (b.hora || '')).localeCompare(a.fecha + (a.hora || ''))).forEach((a) => rows.push([a.id, a.fecha, a.hora || '', a.usuario, a.accion, a.detalle]));
  const csv = rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
  descargarArchivo('auditoria_' + hoy() + '.csv', csv, 'text/csv;charset=utf-8');
  toast('CSV de auditoría descargado');
}

/* --- Configuración --- */
function cargarConfigForm() {
  const c = state.config || {};
  $('cfgNombre').value = c.nombre || 'SIBA — Bonificaciones Agrícolas';
  $('cfgMoneda').value = c.moneda || 'S/ ';
  $('cfgEmpresa').value = c.empresa || '';
  $('cfgTipos').value = (c.tipos || TIPOS_DEFECTO.join(', '));
  cargarSyncForm();
  renderSyncUI();
}
async function guardarConfig() {
  state.config = {
    version: 'siba-v13', backend: 'cloud-sync',
    nombre: $('cfgNombre').value.trim() || 'SIBA',
    moneda: $('cfgMoneda').value,
    empresa: $('cfgEmpresa').value.trim(),
    tipos: $('cfgTipos').value.split(',').map((s) => s.trim()).filter(Boolean).join(', ') || TIPOS_DEFECTO.join(', ')
  };
  MONEDA = state.config.moneda;
  await registrarAuditoria('EDITAR CONFIGURACION', 'Configuración del sistema actualizada');
  await saveAll();
  toast('Configuración guardada');
  renderDBInfo();
  if (state.view === 'nueva') renderNueva();
}
function renderDBInfo() {
  const c = state.config || {};
  $('dbInfo').innerHTML = '🗄 Base de datos: <b>' + (DB.mode === 'sqlite' ? 'SQLite nativa (APK)' : 'IndexedDB (PWA)') + '</b> · ' +
    state.bonificaciones.length + ' bonificaciones · ' + state.trabajadores.length + ' trabajadores · ' + state.auditoria.length + ' auditorías · ' +
    '<b>' + esc(c.empresa || '') + '</b>' + ' · ☁ Sincronización: <b>' + (SYNC.configurado ? 'configurada' : 'no configurada') + '</b>';
}

/* --- Usuarios (admin) --- */
function renderUsuariosVista() {
  if (!hasPerm('usuarios')) { toast('No tienes permiso para esta sección', 'err'); showView('dashboard'); return; }
  const q = ($('userSearch').value || '').trim().toLowerCase();
  let lista = state.usuarios.slice();
  if (q) lista = lista.filter((u) => (u.usuario + ' ' + u.nombre + ' ' + u.rol).toLowerCase().includes(q));
  const cont = $('usuariosViewList');
  $('userCount').textContent = lista.length + (lista.length === 1 ? ' usuario' : ' usuarios');
  if (!lista.length) {
    cont.innerHTML = '<div class="empty-state"><div class="e-ico">👥</div><p>No hay usuarios' + (q ? ' que coincidan con «' + esc(q) + '»' : '') + '.</p></div>';
    return;
  }
  cont.innerHTML = lista.map((u) => {
    const chip = u.rol === 'Administrador' ? '<span class="chip chip-pri">Admin</span>' : u.rol === 'Supervisor' ? '<span class="chip chip-amber">Supervisor</span>' : u.rol === 'Consultor' ? '<span class="chip chip-blue">Consultor</span>' : '<span class="chip chip-gray">Trabajador</span>';
    const est = u.estado === 'INACTIVO' ? '<span class="chip chip-gray">Inactivo</span>' : '<span class="chip chip-green">Activo</span>';
    const vinculo = u.rol === 'Supervisor' && u.usuarioSupervisor ? ' · Equipo: ' + esc(u.usuarioSupervisor) : (u.usuarioTrabajador ? ' · Trabajador: ' + esc(u.usuarioTrabajador) : '');
    const esYo = u.id === state.sesion.id;
    return '<div class="list-row">' +
      '<div class="avatar ' + (u.rol === 'Administrador' ? '' : u.rol === 'Supervisor' ? 'a' : 'g') + '">' + esc((u.nombre || 'U').charAt(0).toUpperCase()) + '</div>' +
      '<div class="row-main"><div class="row-title">' + esc(u.nombre) + ' <span style="font-weight:600;color:var(--muted)">@' + esc(u.usuario) + '</span>' + (esYo ? ' <span class="chip chip-pri">Tú</span>' : '') + '</div>' +
      '<div class="row-sub">' + chip + ' ' + est + vinculo + '</div></div>' +
      '<div style="display:flex;gap:5px">' +
        '<button class="btn btn-ghost btn-sm" onclick="openUsuario(\'' + u.id + '\')" title="Editar">✏️</button>' +
        (esYo ? '' : '<button class="btn btn-ghost btn-sm" onclick="pedirEliminarUsuario(\'' + u.id + '\')" style="color:var(--red)" title="Eliminar">🗑️</button>') +
      '</div></div>';
  }).join('');
}
function renderUsuariosModal() {
  $('usuariosList').innerHTML = state.usuarios.map((u) => {
    const chip = u.rol === 'Administrador' ? '<span class="chip chip-pri">Admin</span>' : u.rol === 'Supervisor' ? '<span class="chip chip-amber">Supervisor</span>' : u.rol === 'Consultor' ? '<span class="chip chip-blue">Consultor</span>' : '<span class="chip chip-gray">Trabajador</span>';
    return '<div class="list-row">' +
      '<div class="avatar ' + (u.rol === 'Administrador' ? '' : u.rol === 'Supervisor' ? 'a' : 'g') + '">' + esc(u.nombre.charAt(0).toUpperCase()) + '</div>' +
      '<div class="row-main"><div class="row-title">' + esc(u.nombre) + ' <span style="font-weight:600;color:var(--muted)">@' + esc(u.usuario) + '</span></div><div class="row-sub">' + chip + (u.usuarioSupervisor ? ' · Equipo: ' + esc(u.usuarioSupervisor) : '') + '</div></div>' +
      '<div style="display:flex;gap:5px">' +
        '<button class="btn btn-ghost btn-sm" onclick="openUsuario(\'' + u.id + '\')">✏️</button>' +
        (u.id !== state.sesion.id ? '<button class="btn btn-ghost btn-sm" onclick="pedirEliminarUsuario(\'' + u.id + '\')" style="color:var(--red)">🗑️</button>' : '') +
      '</div></div>';
  }).join('') || '<div class="empty-state"><p>Sin usuarios.</p></div>';
  $('usuariosList').insertAdjacentHTML('beforeend', '<button class="btn btn-pri btn-block" id="btnNuevoUsuario2" style="margin-top:8px">+ Nuevo usuario</button>');
  $('btnNuevoUsuario2').addEventListener('click', () => openUsuario(null));
}
function openUsuario(id) {
  const u = id ? state.usuarios.find((x) => x.id === id) : null;
  state.usuarioEdit = u || null;
  $('muTitle').textContent = u ? 'Editar usuario' : 'Nuevo usuario';
  $('muNombre').value = u ? u.nombre : '';
  $('muUsuario').value = u ? u.usuario : '';
  $('muPass').value = '';
  $('muRol').value = u ? u.rol : 'Supervisor';
  $('muEstado').value = u ? (u.estado || 'ACTIVO') : 'ACTIVO';
  // Select de supervisores
  const sel = $('muSupervisor');
  sel.innerHTML = '<option value="">— Sin supervisor —</option>' + state.supervisores.filter((s) => s.estado !== 'INACTIVO').map((s) => '<option value="' + esc(s.nombre) + '">' + esc(s.nombre) + '</option>').join('');
  sel.value = u ? (u.usuarioSupervisor || '') : '';
  // Select de trabajadores
  const selT = $('muTrabajador');
  selT.innerHTML = '<option value="">— Sin trabajador —</option>' + state.trabajadores.filter((t) => t.estado !== 'INACTIVO').map((t) => '<option value="' + esc(t.id) + '">' + esc(t.nombres + ' ' + t.apellidos) + ' (' + esc(t.codigo || '') + ')</option>').join('');
  selT.value = u ? (u.usuarioTrabajador || '') : '';
  toggleUsuarioVinculos($('muRol').value);
  openModal('modalUsuarioBack');
}
function toggleUsuarioVinculos(rol) {
  $('muSupField').classList.toggle('hidden', rol !== 'Supervisor');
  $('muTrabField').classList.toggle('hidden', rol !== 'Consulta');
}
async function guardarUsuario() {
  const nombre = $('muNombre').value.trim();
  const usuario = $('muUsuario').value.trim().toLowerCase();
  const pass = $('muPass').value;
  const rol = $('muRol').value;
  const estado = $('muEstado').value;
  const usuarioSupervisor = rol === 'Supervisor' ? $('muSupervisor').value : '';
  const usuarioTrabajador = rol === 'Consulta' ? $('muTrabajador').value : '';
  const rolesValidos = ['Administrador', 'Supervisor', 'Consultor', 'Consulta'];
  if (!nombre || !usuario) { toast('Nombre y usuario son obligatorios', 'err'); return; }
  if (!/^[a-z0-9._-]+$/.test(usuario)) { toast('El usuario solo puede contener letras, números, puntos, guiones y guion bajo', 'err'); return; }
  if (!rolesValidos.includes(rol)) { toast('Rol inválido', 'err'); return; }
  const dup = state.usuarios.find((u) => u.usuario === usuario && (!state.usuarioEdit || u.id !== state.usuarioEdit.id));
  if (dup) { toast('Ese nombre de usuario ya existe', 'err'); return; }
  if (pass && pass.length < 4) { toast('La contraseña debe tener al menos 4 caracteres', 'err'); return; }
  if (!state.usuarioEdit && !pass) { toast('La contraseña es obligatoria (mínimo 4 caracteres)', 'err'); return; }
  if (rol === 'Supervisor' && !usuarioSupervisor) { toast('Para rol Supervisor debes asociar un supervisor', 'err'); return; }
  if (state.usuarioEdit) {
    Object.assign(state.usuarioEdit, { nombre, usuario, rol, estado, usuarioSupervisor, usuarioTrabajador });
    if (pass) state.usuarioEdit.pass = hashPass(pass);
    toast('Usuario actualizado');
  } else {
    const n = state.usuarios.reduce((m, u) => Math.max(m, parseInt((u.id || 'U0').slice(1), 10) || 0), 0) + 1;
    state.usuarios.push({ id: 'U' + String(n).padStart(3, '0'), nombre, usuario, correo: usuario + '@siba.local', rol, estado, pass: hashPass(pass), usuarioSupervisor, usuarioTrabajador });
    toast('Usuario creado');
  }
  await registrarAuditoria(state.usuarioEdit ? 'EDITAR USUARIO' : 'CREAR USUARIO', usuario + ' · ' + nombre + ' · Rol: ' + rol + (estado === 'INACTIVO' ? ' · Inactivo' : ''));
  await saveAll();
  closeModal('modalUsuarioBack');
  if (state.view === 'usuarios') renderUsuariosVista();
  renderUsuariosModal();
}
function pedirEliminarUsuario(id) {
  const u = state.usuarios.find((x) => x.id === id);
  if (!u) return;
  if (u.id === state.sesion.id) { toast('No puedes eliminar tu propio usuario', 'err'); return; }
  const admins = state.usuarios.filter((x) => x.rol === 'Administrador' && x.estado !== 'INACTIVO');
  if (u.rol === 'Administrador' && admins.length <= 1) { toast('Debe existir al menos un administrador activo', 'err'); return; }
  state.usuarioAEliminar = u;
  $('confirmUsuarioMsg').innerHTML = '¿Estás seguro de eliminar al usuario <b>' + esc(u.nombre) + '</b> (@' + esc(u.usuario) + ')?<br><br>El usuario quedará <b>inactivo</b> y no podrá iniciar sesión. Esta acción se registra en auditoría.';
  openModal('modalConfirmUsuarioBack', true);
}
async function eliminarUsuario(id) {
  const u = state.usuarios.find((x) => x.id === id);
  if (!u) return;
  const admins = state.usuarios.filter((x) => x.rol === 'Administrador' && x.estado !== 'INACTIVO');
  if (u.rol === 'Administrador' && admins.length <= 1) { toast('Debe existir al menos un administrador activo', 'err'); return; }
  u.estado = 'INACTIVO';
  await registrarAuditoria('ELIMINAR USUARIO', u.usuario + ' · ' + u.nombre);
  await saveAll();
  toast('Usuario eliminado');
  if (state.view === 'usuarios') renderUsuariosVista();
  renderUsuariosModal();
}

/* --- Mi equipo (supervisor) --- */
function openMiEquipo() {
  const sup = state.sesion.usuarioSupervisor;
  const lista = sup ? equipoDeSupervisor(sup) : [];
  $('equipoList').innerHTML = sup
    ? (lista.length ? lista.map((t) =>
        '<div class="list-row"><div class="avatar g">' + esc((t.nombres || 'T').charAt(0).toUpperCase()) + '</div>' +
        '<div class="row-main"><div class="row-title">' + esc(t.nombres + ' ' + t.apellidos) + '</div>' +
        '<div class="row-sub">' + esc(t.codigo || '') + ' · DNI ' + esc(t.dni || '—') + '</div></div></div>'
      ).join('') : '<div class="empty-state"><p>Tu equipo no tiene trabajadores.</p></div>')
    : '<div class="empty-state"><p>No tienes un equipo asociado.</p></div>';
  openModal('modalEquipoBack', true);
}

/* ---------------- Backup / Sync ---------------- */
function exportBackup() {
  const backup = {
    app: 'siba', version: 9, fecha: nowISO(),
    data: {
      usuarios: state.usuarios, supervisores: state.supervisores, trabajadores: state.trabajadores,
      bonificaciones: state.bonificaciones, auditoria: state.auditoria, config: state.config
    }
  };
  descargarArchivo('siba_backup_' + hoy() + '.json', JSON.stringify(backup, null, 2), 'application/json');
  toast('Respaldo exportado');
}
async function importBackup(file) {
  try {
    const txt = await file.text();
    const b = JSON.parse(txt);
    const d = b.data || b;
    if (!Array.isArray(d.usuarios) || !Array.isArray(d.bonificaciones)) throw new Error('Estructura inválida');
    state.usuarios = d.usuarios; state.supervisores = Array.isArray(d.supervisores) ? d.supervisores : [];
    state.trabajadores = Array.isArray(d.trabajadores) ? d.trabajadores : [];
    state.bonificaciones = d.bonificaciones; state.auditoria = Array.isArray(d.auditoria) ? d.auditoria : [];
    state.config = d.config || SEED().config;
    MONEDA = state.config.moneda || 'S/ ';
    await saveAll();
    toast('Respaldo importado correctamente');
    renderDBInfo();
    renderLoginHint();
    if (state.sesion) renderVista(state.view);
  } catch (e) {
    toast('Archivo de respaldo inválido: ' + e.message, 'err');
  }
}
async function resetDemo() {
  if (!confirmar('¿Restablecer TODOS los datos y cargar los datos demo de SIBA v13?\nEsta acción no se puede deshacer.')) return;
  const s = SEED();
  state.usuarios = s.usuarios; state.supervisores = s.supervisores; state.trabajadores = s.trabajadores;
  state.bonificaciones = s.bonificaciones; state.auditoria = s.auditoria; state.config = s.config;
  state._bonoSel = [];
  MONEDA = s.config.moneda;
  await saveAll();
  toast('Datos demo de SIBA v13 cargados');
  renderLoginHint();
  if (state.sesion) renderVista(state.view);
}
async function syncAhora() {
  const banner = $('syncBanner');
  banner.classList.remove('hidden');
  banner.className = 'sync-banner';
  banner.textContent = '🔄 Sincronizando con la nube…';
  if (!SYNC.configurado) {
    banner.textContent = '⚠ No hay URL de backend configurada. Guardando en ' + (DB.mode === 'sqlite' ? 'SQLite' : 'IndexedDB') + '…';
    banner.className = 'sync-banner';
    await saveAll();
    setTimeout(() => banner.classList.add('hidden'), 3500);
    renderSyncUI();
    return;
  }
  const res = await SYNC.sincronizar();
  if (res.ok) {
    banner.classList.add('ok');
    banner.textContent = '✓ Sincronizado · ' + state.bonificaciones.length + ' bonificaciones · ' + res.aceptados + ' registros enviados · ' + (res.conflictos || 0) + ' conflictos resueltos';
    await registrarAuditoria('SINCRONIZAR', 'Sincronización manual con la nube · ' + res.aceptados + ' registros enviados');
  } else {
    banner.classList.add('err');
    banner.textContent = res.error === 'no-config'
      ? '⚠ No hay URL de backend configurada (Gestión → Configuración → Sincronización)'
      : '✗ Error de sincronización: ' + res.error;
  }
  await saveAll();
  renderSyncUI();
  if (state.sesion) renderVista(state.view);
  setTimeout(() => banner.classList.add('hidden'), 4000);
}

/* ---------------- Indicador de conexión en tiempo real (online/offline) ---------------- */
function actualizarNetChip() {
  const chip = $('netChip');
  if (!chip) return;
  const online = navigator.onLine;
  const txt = $('netChipTxt');
  chip.className = 'net-chip ' + (online ? 'on' : 'off');
  chip.title = online ? 'Conectado a internet' : 'Sin conexión a internet';
  if (txt) txt.textContent = online ? 'En línea' : 'Sin conexión';
}
function initNetIndicator() {
  actualizarNetChip();
  window.addEventListener('online', actualizarNetChip);
  window.addEventListener('offline', actualizarNetChip);
}

/* ---------------- UI de sincronización en la nube ---------------- */
function renderSyncUI() {
  const c = $('syncStatus');
  if (!c) return;
  const m = SYNC.meta;
  const ultima = m.ultimaSync ? fechaLarga(m.ultimaSync) : 'Nunca';
  const pend = m.ultimaSync ? SYNC.pendientes() : null;
  const chip = $('syncChip');
  if (chip) {
    chip.className = 'sync-chip ' + (SYNC.configurado ? 'ok' : 'off');
    chip.textContent = SYNC.configurado ? '☁ ' + (pend === null ? 'No sincronizado' : (pend > 0 ? pend + ' pendiente(s)' : 'Al día')) : '☁ Sin configurar';
    chip.title = 'Última sincronización: ' + ultima;
  }
  c.innerHTML =
    '<div class="sync-card">' +
      '<div class="sync-head"><span class="sync-ico">' + (SYNC.configurado ? '☁️' : '🌐') + '</span>' +
      '<div><div class="sync-title">Sincronización en la nube</div>' +
      '<div class="sync-sub">' + (SYNC.configurado ? 'Conectado al backend central' : 'No configurada') + '</div></div></div>' +
      '<div class="sync-stats">' +
        '<div class="sync-stat"><span>Última sincronización</span><b id="syncUltima">' + ultima + '</b></div>' +
        '<div class="sync-stat"><span>Cambios pendientes</span><b id="syncPend">' + (pend === null ? '—' : pend) + '</b></div>' +
        '<div class="sync-stat"><span>Dispositivo</span><b id="syncDev">' + esc(SYNC.deviceId().slice(0, 14)) + '</b></div>' +
      '</div>' +
      '<div class="form-actions" style="justify-content:flex-start;gap:8px;flex-wrap:wrap">' +
        '<button class="btn btn-pri btn-sm" id="btnSyncNow2">🔄 Sincronizar ahora</button>' +
        '<button class="btn btn-outline btn-sm" id="btnProbarSync">🔌 Probar conexión</button>' +
      '</div>' +
      '<div id="syncResult" class="hidden" style="margin-top:8px;font-size:12.5px;font-weight:600;padding:8px 10px;border-radius:10px;background:var(--green-bg);color:var(--green)"></div>' +
    '</div>';
  const b1 = $('btnSyncNow2'); if (b1) b1.addEventListener('click', syncAhora);
  const b2 = $('btnProbarSync'); if (b2) b2.addEventListener('click', async () => {
    const r = $('syncResult');
    r.classList.remove('hidden');
    const pr = await SYNC.probarConexion();
    r.style.background = pr.ok ? 'var(--green-bg)' : 'var(--red-bg)';
    r.style.color = pr.ok ? 'var(--green)' : 'var(--red)';
    r.textContent = pr.ok ? '✓ Conexión exitosa · hora del servidor: ' + pr.serverTime : '✗ ' + pr.error;
  });
}

function cargarSyncForm() {
  $('syncUrl').value = SYNC.meta.url || '';
  $('syncToken').value = SYNC.meta.token || '';
}
async function guardarSyncConfig() {
  const url = $('syncUrl').value.trim();
  const token = $('syncToken').value.trim();
  if (url && !/^https:\/\/script\.google\.com\/macros\/s\//.test(url)) {
    toast('La URL debe ser una implementación de Apps Script (https://script.google.com/macros/s/…/exec)', 'err');
    return;
  }
  await SYNC.setConfig(url, token);
  await registrarAuditoria('EDITAR CONFIGURACION', 'Configuración de sincronización en la nube actualizada' + (url ? ' · ' + url.slice(0, 60) + '…' : ''));
  await saveAll();
  toast('Configuración de sincronización guardada');
  renderSyncUI();
}

/* ---------------- Modales ---------------- */
function openModal(id, center) {
  const b = $(id);
  b.classList.remove('hidden');
  if (center) b.classList.add('center');
}
function closeModal(id) { $(id).classList.add('hidden'); }

/* ---------------- Eventos ---------------- */
function bindEvents() {
  $('btnLogin').addEventListener('click', login);
  $('loginPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
  $('loginUser').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('loginPass').focus(); });
  $('btnLogout').addEventListener('click', logout);
  $('btnSync').addEventListener('click', syncAhora);
  document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));
  document.querySelectorAll('.modal-back').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); }));

  // Nueva bonificación
  $('nbSupervisor').addEventListener('change', () => { state._bonoSel = []; $('nbSelectAll').checked = false; $('nbSearch').value = ''; cargarWorkers(); });
  $('nbSearch').addEventListener('input', () => { cargarWorkers(); });
  $('nbMonto').addEventListener('input', actualizarResumenBono);
  $('nbSelectAll').addEventListener('change', (e) => selectAllToggle(e.target.checked));
  $('btnClearSel').addEventListener('click', limpiarSeleccion);
  $('btnCrearBono').addEventListener('click', crearBono);

  // Historial
  $('histTipoFilter').addEventListener('change', (e) => { state.histTipo = e.target.value; renderHistorial(); });
  $('histSearch').addEventListener('input', (e) => { state.histSearch = e.target.value; renderHistorial(); });
  $('btnLimpiarHist').addEventListener('click', limpiarHistorial);
  $('histDesde').addEventListener('change', rangoInputsChanged.bind(null, 'hist'));
  $('histHasta').addEventListener('change', rangoInputsChanged.bind(null, 'hist'));
  $('btnLimpiarRangoHist').addEventListener('click', limpiarRango.bind(null, 'hist'));

  // Bonificados
  $('bonifSearch').addEventListener('input', renderBonificados);
  $('bonifDesde').addEventListener('change', rangoInputsChanged.bind(null, 'bonif'));
  $('bonifHasta').addEventListener('change', rangoInputsChanged.bind(null, 'bonif'));
  $('btnLimpiarRangoBonif').addEventListener('click', limpiarRango.bind(null, 'bonif'));
  document.querySelectorAll('#histDateFilter .period-tab, #bonifDateFilter .period-tab').forEach((b) => b.addEventListener('click', () => aplicarPresetRango(b.dataset.rg, b.dataset.rf)));

  // Reportes
  document.querySelectorAll('.period-tab').forEach((b) => b.addEventListener('click', () => { state.periodo = b.dataset.p; renderReportes(); }));
  $('btnExportCSV').addEventListener('click', exportCSV);

  // Gestión
  document.querySelectorAll('.gest-tab').forEach((b) => b.addEventListener('click', () => switchGestTab(b.dataset.t)));
  $('supSearch').addEventListener('input', renderSupervisores);
  $('trabSearch').addEventListener('input', renderTrabajadores);
  $('trabSupFilter').addEventListener('change', renderTrabajadores);
  $('btnNuevoTrabajador').addEventListener('click', () => openTrabajador(null));
  $('btnGuardarTrabajador').addEventListener('click', guardarTrabajador);
  $('btnNuevoSupervisor').addEventListener('click', () => openSupervisor(null));
  $('btnGuardarSupervisor').addEventListener('click', guardarSupervisor);
  $('btnGuardarConfig').addEventListener('click', guardarConfig);
  $('btnGuardarSync').addEventListener('click', guardarSyncConfig);
  $('btnExportBackup').addEventListener('click', exportBackup);
  $('btnImportBackup').addEventListener('click', () => $('fileBackup').click());
  $('fileBackup').addEventListener('change', (e) => { if (e.target.files[0]) { importBackup(e.target.files[0]); e.target.value = ''; } });
  $('btnResetDemo').addEventListener('click', resetDemo);
  $('btnExportAud').addEventListener('click', exportAuditoria);
  $('audSearch').addEventListener('input', renderAuditoria);
  // Importación CSV/Excel
  $('btnImportSup').addEventListener('click', () => $('fileImportSup').click());
  $('fileImportSup').addEventListener('change', (e) => { if (e.target.files[0]) { importarSupervisores(e.target.files[0]); e.target.value = ''; } });
  $('btnPlantillaSup').addEventListener('click', descargarPlantillaSupervisores);
  $('btnImportTrab').addEventListener('click', () => $('fileImportTrab').click());
  $('fileImportTrab').addEventListener('change', (e) => { if (e.target.files[0]) { importarTrabajadores(e.target.files[0]); e.target.value = ''; } });
  $('btnPlantillaTrab').addEventListener('click', descargarPlantillaTrabajadores);
  // Importación de bonificaciones
  $('btnImportBono').addEventListener('click', () => $('fileImportBono').click());
  $('fileImportBono').addEventListener('change', (e) => { if (e.target.files[0]) { importarBonificaciones(e.target.files[0]); e.target.value = ''; } });
  $('btnPlantillaBono').addEventListener('click', descargarPlantillaBonificaciones);
  $('btnExportarBonos').addEventListener('click', exportarBonificaciones);
  $('muRol').addEventListener('change', () => toggleUsuarioVinculos($('muRol').value));
  $('btnGuardarUsuario').addEventListener('click', guardarUsuario);
  $('btnConfirmEliminarUsuario').addEventListener('click', () => {
    const id = state.usuarioAEliminar ? state.usuarioAEliminar.id : null;
    closeModal('modalConfirmUsuarioBack');
    if (id) eliminarUsuario(id);
  });
  $('btnNuevoUsuario').addEventListener('click', () => openUsuario(null));
  $('userSearch').addEventListener('input', () => renderUsuariosVista());
  $('muRol').addEventListener('change', () => toggleUsuarioVinculos($('muRol').value));

  // Funciones globales para onclick inline
  window.toggleWorkerSel = toggleWorkerSel;
  window.openBono = openBono;
  window.openTrabajador = openTrabajador;
  window.eliminarTrabajador = eliminarTrabajador;
  window.openSupervisor = openSupervisor;
  window.eliminarSupervisor = eliminarSupervisor;
  window.openUsuario = openUsuario;
  window.pedirEliminarUsuario = pedirEliminarUsuario;
  window.eliminarUsuario = eliminarUsuario;
  window.openMiEquipo = openMiEquipo;
  window.abrirUsuarios = () => { renderUsuariosModal(); openModal('modalUsuariosBack', true); };
}

/* ---------------- Init ---------------- */
async function init() {
  try {
    const mode = await DB.init();
    await loadState();
    await seedIfEmpty();
    await SYNC.loadMeta();
    MONEDA = (state.config && state.config.moneda) || 'S/ ';
    bindEvents();
    const s = sesionLeer();
    const user = s && state.usuarios.find((u) => u.id === s.id && u.estado !== 'INACTIVO');
    if (user) {
      state.sesion = { id: user.id, usuario: user.usuario, nombre: user.nombre, rol: user.rol, usuarioSupervisor: user.usuarioSupervisor || null };
      sesionGuardar();
    }
    if (state.sesion) { $('loginScreen').classList.add('hidden'); entrarApp(); }
    else { $('loginScreen').classList.remove('hidden'); renderLoginHint(); }
    renderSyncUI();
    initNetIndicator();
    console.log('[SIBA] DB mode:', mode, '· Sync:', SYNC.configurado ? 'configurada' : 'no configurada');
  } catch (e) {
    console.error(e);
    $('loginScreen').classList.remove('hidden');
    $('loginErr').textContent = 'Error inicializando la base de datos: ' + e.message;
    $('loginErr').classList.remove('hidden');
  } finally {
    setTimeout(() => $('splash').classList.add('off'), 350);
  }
}
document.addEventListener('DOMContentLoaded', init);

// Registrar Service Worker (PWA offline) — solo en contexto seguro
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      console.log('[SIBA] SW registrado, alcance:', reg.scope);
    }).catch((e) => console.warn('[SIBA] SW no disponible:', e.message));
  });
}

function switchGestTab(t) {
  state.gestTab = t;
  document.querySelectorAll('.gest-tab').forEach((b) => b.classList.toggle('active', b.dataset.t === t));
  document.querySelectorAll('.gest-pane').forEach((p) => p.classList.toggle('active', p.id === 'pane-' + t));
  if (t === 'supervisores') renderSupervisores();
  else if (t === 'trabajadores') renderTrabajadores();
  else if (t === 'auditoria') renderAuditoria();
  else if (t === 'config') cargarConfigForm();
  else if (t === 'datos') renderDBInfo();
}
/* Los roles no-admin solo ven Supervisores/Trabajadores en Gestión (sin Auditoría/Config/Datos) */
function ajustarGestTabsPorRol() {
  const soloConsulta = state.sesion && (state.sesion.rol === 'Consultor' || state.sesion.rol === 'Consulta');
  document.querySelectorAll('.gest-tab').forEach((b) => {
    const oculto = soloConsulta && ['auditoria', 'config', 'datos'].includes(b.dataset.t);
    b.style.display = oculto ? 'none' : '';
  });
  if (soloConsulta && ['auditoria', 'config', 'datos'].includes(state.gestTab)) state.gestTab = 'supervisores';
}

/* --- Supervisores (lista + CRUD + importación) --- */
function puedeGestionarPersonas() {
  return state.sesion && (state.sesion.rol === 'Administrador' || state.sesion.rol === 'Supervisor');
}
function renderSupervisores() {
  const q = $('supSearch').value.trim().toLowerCase();
  const puede = puedeGestionarPersonas();
  let lista = state.supervisores.filter((s) => s.estado !== 'INACTIVO');
  if (q) lista = lista.filter((s) => (s.nombre + ' ' + (s.codigo || '') + ' ' + (s.area || '')).toLowerCase().includes(q));
  const cont = $('supList');
  // Botón "Añadir nuevo" e "Importar" solo para Admin/Supervisor (Consultor = solo lectura)
  const barra = $('supBarra');
  if (barra) {
    const imp = barra.querySelector('#btnImportSup');
    const plt = barra.querySelector('#btnPlantillaSup');
    if (imp) imp.style.display = puede ? '' : 'none';
    if (plt) plt.style.display = puede ? '' : 'none';
  }
  const nuevoBtn = $('btnNuevoSupervisor');
  if (nuevoBtn) nuevoBtn.style.display = puede ? '' : 'none';
  if (!lista.length) {
    cont.innerHTML = '<div class="empty-state"><div class="e-ico">👷</div><p>No hay supervisores' + (q ? ' que coincidan con «' + esc(q) + '»' : '') + '.</p></div>';
    return;
  }
  cont.innerHTML = lista.map((s) => {
    const nTrab = state.trabajadores.filter((t) => t.supervisor === s.nombre && t.estado !== 'INACTIVO').length;
    const acciones = puede
      ? '<div style="display:flex;gap:5px">' +
          '<button class="btn btn-ghost btn-sm" onclick="openSupervisor(\'' + s.id + '\')">✏️</button>' +
          '<button class="btn btn-ghost btn-sm" onclick="eliminarSupervisor(\'' + s.id + '\')" style="color:var(--red)">🗑️</button>' +
        '</div>'
      : '';
    return '<div class="list-row">' +
      '<div class="avatar a">' + esc((s.nombre || 'S').charAt(0).toUpperCase()) + '</div>' +
      '<div class="row-main"><div class="row-title">' + esc(s.nombre) + ' <span style="font-weight:600;color:var(--muted)">' + esc(s.codigo || '') + '</span></div>' +
      '<div class="row-sub">' + esc(s.area || 'Sin área') + ' · ' + nTrab + (nTrab === 1 ? ' trabajador' : ' trabajadores') + '</div></div>' +
      acciones +
      '</div>';
  }).join('');
}
function openSupervisor(id) {
  const s = id ? state.supervisores.find((x) => x.id === id) : null;
  state.supervisorEdit = s || null;
  $('msTitle').textContent = s ? 'Editar supervisor' : 'Nuevo supervisor';
  $('msCodigo').value = s ? (s.codigo || '') : '';
  $('msNombre').value = s ? s.nombre : '';
  $('msArea').value = s ? (s.area || '') : '';
  $('msEstado').value = s ? (s.estado || 'ACTIVO') : 'ACTIVO';
  openModal('modalSupervisorBack');
}
async function guardarSupervisor() {
  const codigo = $('msCodigo').value.trim().toUpperCase();
  const nombre = $('msNombre').value.trim();
  const area = $('msArea').value.trim();
  if (!codigo || !nombre) { toast('Código y nombre son obligatorios', 'err'); return; }
  const dupCod = state.supervisores.find((s) => normalizaCodigo(s.codigo) === codigo && (!state.supervisorEdit || s.id !== state.supervisorEdit.id));
  if (dupCod) { toast('Ya existe un supervisor con ese código', 'err'); return; }
  const dupNom = state.supervisores.find((s) => normalizaTexto(s.nombre).toLowerCase() === nombre.toLowerCase() && (!state.supervisorEdit || s.id !== state.supervisorEdit.id));
  if (dupNom) { toast('Ya existe un supervisor con ese nombre', 'err'); return; }
  if (state.supervisorEdit) {
    Object.assign(state.supervisorEdit, { codigo, nombre, area, estado: $('msEstado').value });
    toast('Supervisor actualizado');
  } else {
    const n = state.supervisores.reduce((m, s) => Math.max(m, parseInt((s.id || 'SUP0').slice(3), 10) || 0), 0) + 1;
    state.supervisores.push({ id: 'SUP' + String(n).padStart(3, '0'), codigo, nombre, area, estado: $('msEstado').value });
    toast('Supervisor creado');
  }
  await registrarAuditoria(state.supervisorEdit ? 'EDITAR SUPERVISOR' : 'CREAR SUPERVISOR', codigo + ' · ' + nombre + (area ? ' · ' + area : ''));
  await saveAll();
  closeModal('modalSupervisorBack');
  renderSupervisores();
  renderTrabajadores();
  renderDashboard();
}
async function eliminarSupervisor(id) {
  const s = state.supervisores.find((x) => x.id === id);
  if (!s) return;
  const nTrab = state.trabajadores.filter((t) => t.supervisor === s.nombre && t.estado !== 'INACTIVO').length;
  const aviso = nTrab > 0 ? '\n\nTiene ' + nTrab + ' trabajador(es) activos asignados; quedarán «Sin supervisor».' : '';
  if (!confirmar('¿Eliminar al supervisor «' + s.nombre + '»?' + aviso)) return;
  s.estado = 'INACTIVO';
  await registrarAuditoria('ELIMINAR SUPERVISOR', s.codigo + ' · ' + s.nombre);
  await saveAll();
  toast('Supervisor eliminado');
  renderSupervisores();
  renderTrabajadores();
  renderDashboard();
}