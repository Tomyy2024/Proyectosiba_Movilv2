# SIBA v23 — Sistema Integral de Bonificaciones Agrícolas

Aplicativo móvil completo para la gestión de **bonificaciones agrícolas** por equipo de trabajo: registro de bonificaciones, control de trabajadores beneficiados, reportes por período y tipo, auditoría de acciones, **alta/baja manual de supervisores y trabajadores (Añadir nuevo / Quitar)**, **importación de supervisores, trabajadores y bonificaciones desde CSV/Excel**, **gestión completa de usuarios (CRUD solo admin)**, **sincronización en la nube**, **sistema de roles y permisos (Admin / Supervisor / Consultor / Trabajador)**, **exportación de bonificaciones a Excel/CSV** (Historial), **quitar un trabajador de una bonificación** y **filtro por rango de fechas** en Historial y Trabajadores bonificados. Desarrollado con **Capacitor (APK Android) + PWA instalable (iOS/Android)**, 100% en español y con **base de datos local offline-first** (SQLite nativa en el APK, IndexedDB en la PWA).

> ✅ **Fix aplicado en v16 (mantenido en v23)**: se corrigió el error CORS al subir datos (`pushData`) cambiando `Content-Type` de `application/json` a `text/plain` en `app.js`. El backend Code.gs no requiere cambios.
>
> 🆕 **Novedad v23 — Añadir nuevo y Quitar en Supervisores y Trabajadores**: se agregó un **modal de alta/edición de supervisor** (código, nombre, área, estado) con botones de **✏️ editar** y **🗑️ quitar** (con confirmación) en cada fila de la lista de Supervisores; en Trabajadores se alinearon los botones a **➕ Añadir nuevo** y se conservan los botones de editar/eliminar con confirmación. Todo respeta los roles: **Admin y Supervisor** pueden añadir/quitar; **Consultor** solo ve las listas en modo lectura (sin botones de acción).
>
> 🆕 **Novedad v22 — corrección de importación de supervisores**: se corrigió el flujo de **importar supervisores** que fallaba en el APK/WebView Android. Los inputs de archivo (`fileImportSup`, `fileImportTrab`, `fileImportBono`, `fileBackup`) dejaron de usar `display:none` (que podía bloquear el selector de archivos en el WebView de Capacitor) y ahora usan posicionamiento fuera de pantalla; el atributo `accept` se simplificó a extensiones (`.csv,.xlsx,.xls`) para evitar que el file chooser de Android se bloqueara con MIME types mixtos; y tras importar se llama a `renderSupervisores()` para que la lista se refresque inmediatamente.
>
> 🆕 **Novedad v21 (mantenida en v22)**: se retomó la **v17** como base (data demo original completa: supervisores, trabajadores, bonificaciones del historial, auditoría, usuarios y tipos de bono) y se le incorporó el **filtro por rango de fechas** (píldoras **Todo / Hoy / Ayer / 7 días / Mes** + campos **Desde → Hasta**) en **Historial** y **Trabajadores bonificados**, con el mismo estilo y comportamiento de la v20. La exportación a Excel/CSV de **Bonificados** (v19) **no** se incluyó en esta versión; el Historial conserva su exportación original (v15).

Sigue la misma arquitectura de **Ferretería Pro v9**: una capa de datos unificada con la misma API, de modo que el mismo código corre en el APK (SQLite real) y en la web (IndexedDB).

---

## 📦 Entregables

| Entregable | Ubicación |
|---|---|
| **APK Android (debug)** | `webpages/siba_v23/apk/app-debug.apk` |
| **PWA instalable** | `webpages/siba_v23/index.html` |
| **Código fuente web** | `webpages/siba_v23/` (`index.html`, `app.js`, `vendor/xlsx.full.min.js`, `manifest.json`, `sw.js`, `icons/`) |
| **Backend central (Apps Script)** | `documents/siba-v23/backend/Code.gs` |
| **Proyecto Capacitor** | `siba-apk/` (www + android) |
| **Documentación** | `documents/siba-v23/README.md` y `documents/siba-v23/GUIA_DE_USO.md` |

---

## 🔑 Accesos de demostración

| Rol | Usuario | Contraseña | Permisos |
|---|---|---|---|
| **Administrador** | `admin` | `admin123` | Acceso total: bonificaciones, trabajadores, auditoría, configuración, usuarios, **sincronización** |
| **Supervisor** | `jperez` | `123456` | Crea bonificaciones **solo para su equipo** (María Gutiérrez) y solo ve su personal y sus bonos |
| **Consultor** | `ccastro` | `123456` | Consulta global y exportación; **sin** usuarios ni configuración |
| **Trabajador** | `mruiz` | `123456` | Solo consulta: dashboard, historial, bonificados, reportes |

> ⚠️ **Seguridad por rol:** un supervisor SOLO puede registrar bonificaciones para los trabajadores de su propio equipo. El formulario bloquea el selector de supervisor y valida cada trabajador seleccionado con el mensaje *"Solo puede crear bonificaciones para su propio equipo"*.

## 🎭 Roles y permisos (v23)

- **Administrador**: acceso total (todas las vistas, usuarios, configuración, sincronización, importar/exportar).
- **Supervisor**: solo su usuario y su equipo — el dashboard, historial, bonificados y reportes se **filtran** a los bonos de los trabajadores a su cargo (`equipoDeSupervisor`); no ve Usuarios ni Gestión; el formulario de nueva bonificación bloquea el supervisor.
- **Consultor**: consulta global (dashboard, historial, bonificados, reportes) + **exportar**; ve Gestión solo con las pestañas Supervisores/Trabajadores; **no** ve Usuarios ni Auditoría/Configuración/Datos.
- **Trabajador**: solo consulta (sin Nueva ni Gestión).

El rol se guarda en el campo `rol` de cada usuario (valores: `Administrador`, `Supervisor`, `Consultor`, `Consulta`) y **se sincroniza con el backend**: la hoja `usuarios` persiste el `_data` completo (incluye `rol` y `usuarioSupervisor`), y al descargar los datos remotos la app respeta el rol actualizado al iniciar sesión.

## 📅 Filtro por rango de fechas (nuevo en v21, mantenido en v22)

En **Historial** y en **Trabajadores bonificados** hay un filtro por rango de fechas con:

- **Píldoras rápidas**: `Todo · Hoy · Ayer · 7 días · Mes` (la activa se resalta).
- **Campos manuales Desde → Hasta**: dos selectores de fecha para un rango exacto (se puede usar solo desde, solo hasta, o ambos).
- Botón **✕** para quitar el filtro de fechas y volver a "Todo".

Se combina con los filtros existentes: en Historial con el tipo de bono y el buscador; en Bonificados con el buscador. La píldora "Todo" queda activa por defecto (sin filtro). El estado del rango se conserva mientras se navega entre vistas.

## ⬇️ Exportar bonificaciones (v15) y quitar trabajador bonificado (v17)

En **Historial**, el botón **⬇️ Exportar** (con selector de formato junto a él) descarga las bonificaciones visibles —respeta filtros de tipo/búsqueda/fechas y el rol del usuario— en **Excel (.xlsx)** o **CSV**. Columnas: `ID, Fecha, Hora, Supervisor, Tipo, Trabajador, DNI, Código, Monto, Estado, Observaciones, Equipo/Dispositivo, Registró` (una fila por trabajador, monto prorrateado). Usa el método de descarga compatible con Capacitor (data URI en APK, blob en PWA, con fallback universal).

En **Trabajadores bonificados** (v17), los roles **Administrador** y **Supervisor** pueden **quitar a un trabajador** de una bonificación con el botón **✕ Quitar** de cada fila (con confirmación). El total se recalcula automáticamente; si la bonificación queda sin trabajadores se **anula** (estado INACTIVO) y el cambio se **marca para sincronización** (`updatedAt`) para propagarse a la hoja central.

---

## ☁️ Sincronización en la nube (v13/14)

La app ahora puede **compartir todos los datos (bonificaciones, trabajadores, supervisores, usuarios, auditoría, configuración) entre todos los equipos móviles** a través de un backend central gratuito basado en **Google Apps Script + Google Sheets**.

### Arquitectura

```
[APK Android] ─┐                         ┌─ Google Apps Script (Code.gs)
               │  HTTPS (REST)           │   doGet / doPost:
[PWA móvil 1] ─┼─────────────────────────►│   • action=login     → valida token
               │                         │   • action=getData   → descarga datos
[PWA móvil 2] ─┘                         │   • action=pushData  → sube cambios (merge)
                                         └─ Google Sheets (base central)
                                                 8 hojas (1 por tabla) + sync_meta
```

- **Offline-first:** toda la lógica corre localmente (SQLite/IndexedDB). Si no hay conexión, los cambios se guardan en el dispositivo y se sincronizan en el próximo intento.
- **Resolución de conflictos:** *last-write-wins* por `_updatedAt` (timestamp ISO). El registro más reciente gana, tanto en el servidor como en cada dispositivo.
- **Eliminaciones:** se propagan con *tombstones* (`_deleted=1`) para que borrar un registro en un equipo se refleje en todos.
- **Autenticación:** token compartido (mismo valor en el backend y en la app). Las credenciales de usuario se validan localmente (offline), el token protege el acceso al backend.
- **Estado visible:** chip en la cabecera (`☁ Al día`, `☁ N pendiente(s)`, `☁ Sin configurar`), última sincronización, dispositivo y botón **Sincronizar ahora**.

### 🚀 Desplegar el backend (una sola vez)

1. **Crear el proyecto**: ir a https://script.google.com → **Nuevo proyecto** → pegar todo el contenido de `documents/siba-v23/backend/Code.gs`.
2. **Vincular una hoja de cálculo** (recomendado): en el editor, *Proyecto → Configuración del proyecto* → activar *"Mostrar el archivo appsscript.json"* o simplemente crear una **Hoja de cálculo de Google** y pegar su ID en la constante `SS_ID` del código (línea ~48). Si se deja vacío, Apps Script usa la hoja vinculada automáticamente al proyecto.
3. **Cambiar el token**: editar la constante `TOKEN` (por defecto `siba-sync-2026`) por un valor secreto propio.
4. **Ejecutar `setup`**: en la consola del editor ejecutar la función `setup` (o abrir la URL `?action=setup` después de publicar) para crear las 8 hojas. *(Alternativa: las hojas se crean automáticamente en la primera petición.)*
5. **Publicar como aplicación web**: botón **Implementar (Deploy) → Nueva implementación → Aplicación web**:
   - *Ejecutar como*: **Yo**.
   - *Acceso*: **Cualquier usuario** (o "Cualquier usuario con una cuenta de Google" si prefieres restringirlo).
   - Copiar la **URL de la implementación** (termina en `/exec`).
6. **Configurar la app**: en cada dispositivo, entrar como **admin** → **Gestión → Configuración → Sincronización en la nube** → pegar la URL del backend y el token → **Guardar configuración de sync** → **Sincronizar ahora**.

> ℹ️ **Límites del plan gratuito de Apps Script**: 90 min/día de ejecución (más que suficiente), 20 MB por petición y 6 min por ejecución. Una sincronización de SIBA envía unos pocos KB.

### 📡 Cómo funciona la sincronización en la app

1. **Al iniciar sesión**, si hay URL configurada, la app sincroniza automáticamente (descarga primero la primera vez para no pisar datos existentes del servidor, luego sube sus cambios).
2. El **botón 🔄** de la cabecera fuerza una sincronización manual en cualquier momento (sin necesidad de entrar a Configuración).
3. En **Configuración → Sincronización en la nube** el admin puede: editar URL/token, **probar conexión**, ver **última sincronización / pendientes / dispositivo** y sincronizar.
4. Sin conexión: la app sigue funcionando normalmente; el chip muestra el estado y los cambios se suben en la próxima sincronización.

### 🔄 Tablas sincronizadas

| Hoja | Contenido | Clave |
|---|---|---|
| `usuarios` | Usuarios del sistema (rol, estado, hash) | `id` |
| `supervisores` | Supervisores (código, nombre, área) | `id` |
| `trabajadores` | Trabajadores (código, DNI, nombres, supervisor) | `id` |
| `bonificaciones` | Bonos (fecha, tipo, supervisor, monto, trabajadores[]) | `id` |
| `trabajadores_bonificados` | Vista plana (generada en vivo) | `id` |
| `auditoria` | Registro de acciones | `id` |
| `config` | Configuración del sistema | `config` |
| `sync_meta` | Bitácora de sincronizaciones por dispositivo | — |

Formato de fila en cada hoja: `_id | _updatedAt (ISO) | _deleted (0/1) | _data (JSON)`.

---

## 🗄️ Base de datos local

**Estructura (fiel a SIBA v13):**

| Colección | Descripción |
|---|---|
| `usuarios` | Login, rol (Administrador / Supervisor / Consulta), estado, hash de contraseña |
| `supervisores` | Código, nombre, área |
| `trabajadores` | Código, DNI, apellidos, nombres, supervisor asignado, estado |
| `bonificaciones` | Fecha, hora, supervisor, tipo, cantidad, total, `trabajadores[]`, usuario registrante |
| `auditoria` | Registro de acciones (crear/editar/eliminar/importar) con usuario, fecha, hora y detalle |
| `config` | Moneda, empresa, tipos de bonificación, versión |

**Motor (offline-first):**
- **APK Android:** SQLite nativa vía `@capacitor-community/sqlite` (documento-store sobre tabla `kv`), con librerías SQLCipher embebidas para las 4 arquitecturas (arm64-v8a, armeabi-v7a, x86, x86_64).
- **PWA / iOS:** IndexedDB (misma API unificada, mismo código).
- **Backups:** exportar/importar respaldo JSON desde *Gestión → Datos*.
- **Sincronización:** backend central (ver sección anterior) + respaldo manual.

**Datos demo sembrados al primer arranque (SIBA v13):** 4 usuarios, 4 supervisores, 9 trabajadores, 23 bonificaciones, 8 auditorías y configuración inicial.

---

## 👥 Gestión de usuarios (v12)

Nueva vista **Usuarios** (solo rol **Administrador**, en el menú lateral junto a Gestión):

- **Listar** usuarios con rol (Administrador/Supervisor/Trabajador), nombre de usuario, nombre completo y estado (Activo/Inactivo), con buscador y contador de resultados.
- **Crear usuario** — formulario con: nombre de usuario, contraseña, nombre completo, rol y vínculo opcional a un supervisor (rol Supervisor) o trabajador (rol Trabajador) existente.
- **Editar usuario** — modificar nombre completo, rol, contraseña (opcional) y estado.
- **Eliminar usuario** — con **confirmación modal** (no `window.confirm`); el usuario pasa a estado **Inactivo**.
- **Protecciones**: no se puede eliminar el propio usuario en sesión ni al último administrador activo.
- **Validaciones**: nombre de usuario único (solo minúsculas, números, `. _ -`), contraseña mínima de 4 caracteres, rol válido.
- Cada crear/editar/eliminar queda registrado en **Auditoría** (`CREAR USUARIO`, `EDITAR USUARIO`, `ELIMINAR USUARIO`).
- Funciona igual en APK y PWA (misma capa de datos unificada).

---

## ⬆️ Importación de supervisores, trabajadores y bonificaciones (v11, corregida en v22)

- **Supervisores** (Gestión → Supervisores): CSV/Excel `codigo,nombre,area`. Valida duplicados por código y nombre.
- **Trabajadores** (Gestión → Trabajadores): CSV/Excel `codigo,dni,apellidos,nombres,supervisor`. Valida duplicados por código y DNI (8 dígitos). Si el supervisor no existe, **se crea automáticamente** (área "Sin área").
- **Bonificaciones** (Historial → Importar): CSV/Excel `fecha,tipo,supervisor,trabajador,monto`. Una fila = un trabajador bonificado; las filas con misma `fecha+tipo+supervisor+monto` se agrupan en un bono. Si el supervisor o trabajador no existe, **se crea automáticamente**; si el tipo no está en configuración, **se añade**.
- **Plantillas descargables** para los tres formatos.
- Cada importación muestra un **resumen modal** (importados / omitidos / motivos por fila / elementos creados) y queda registrada en **Auditoría** como `IMPORTAR SUPERVISORES` / `IMPORTAR TRABAJADORES` / `IMPORTAR BONIFICACIONES`.
- **Validación de duplicados en el formulario manual de trabajadores**: al crear/editar, si el código o el DNI ya pertenece a otro trabajador, se bloquea el guardado con un mensaje claro en español.

> El parseo de Excel usa **SheetJS** (`vendor/xlsx.full.min.js`, asset local precacheado por el Service Worker, por lo que funciona offline en la PWA y dentro del APK).
>
> 🐛 **Corrección v22**: en el APK/WebView Android, los inputs de archivo usaban `class="hidden"` (`display:none`), lo que en algunos WebView de Capacitor impedía abrir el selector de archivos al hacer `.click()` programático; además el `accept` mezclaba MIME types y extensiones, que el file chooser de Android podía rechazar. Se cambió a una clase `.file-hidden` (posicionamiento fuera de pantalla, sin `display:none`) y `accept=".csv,.xlsx,.xls"` (solo extensiones). También se añadió `renderSupervisores()` tras importar para refrescar la lista en el momento.

---

## 📱 Instalación

### APK Android
1. Descarga `app-debug.apk`.
2. En el teléfono, habilita *"Instalar apps de orígenes desconocidos"* (Ajustes → Seguridad).
3. Toca el archivo y confirma la instalación.

### PWA (iOS y Android)
1. Abre el enlace de la PWA en **Safari** (iOS) o **Chrome** (Android).
2. Toca el botón *Compartir* → **"Añadir a pantalla de inicio"** (iOS) o el menú ⋮ → **"Instalar aplicación"** (Android).
3. Se crea el icono de la app; abre desde la pantalla de inicio (funciona sin conexión gracias al Service Worker).

---

## 🔧 Compilar el APK desde el código fuente

```bash
# Requisitos: Node 20+, JDK 21 (Temurin), Android SDK (platform 35, build-tools 35)
cd siba-apk
npm install                 # @capacitor/core, @capacitor/android, @capacitor-community/sqlite
npx cap sync android        # copia www/ a la plataforma Android
export JAVA_HOME=/opt/jdk-21.0.12+8
export ANDROID_HOME=/opt/android-sdk
cd android && ./gradlew assembleDebug
# APK de salida: android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 🏗️ Arquitectura

```
index.html   → Shell de la app (login, 7 vistas, modales) — estilo Ferretería Pro v9
app.js       → Lógica completa: capa de datos unificada DB, seed v13, roles,
               validación por equipo, CRUD, importación CSV/Excel, reportes CSV,
               auditoría, backup, gestión de usuarios, SyncManager (nube),
               filtro por rango de fechas (Historial y Bonificados)
vendor/xlsx.full.min.js → SheetJS (parseo de Excel, offline)
manifest.json + sw.js + icons/ → PWA instalable y offline
```
