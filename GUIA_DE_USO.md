# GUÍA DE USO — SIBA v23 (Bonificaciones Agrícolas)

Manual práctico por rol para usar el sistema SIBA desde el teléfono (APK o PWA), incluyendo la **sincronización en la nube** para compartir datos entre todos los equipos móviles, el **sistema de roles y permisos** (Administrador / Supervisor / Consultor / Trabajador), la **alta/baja manual de supervisores y trabajadores (Añadir nuevo / Quitar)**, la **exportación de bonificaciones a Excel o CSV** (Historial), la opción de **quitar un trabajador de una bonificación** y el nuevo **filtro por rango de fechas** en Historial y Trabajadores bonificados.

> ✅ **Fix aplicado en v16 (mantenido en v23)**: se corrigió el error CORS al subir datos (`pushData`) cambiando `Content-Type` de `application/json` a `text/plain` en `app.js`. El backend Code.gs no requiere cambios.
>
> 🆕 **Novedad v23 — Añadir nuevo y Quitar en Supervisores y Trabajadores**: en **Gestión → Supervisores** y **Gestión → Trabajadores** ahora hay un botón **➕ Añadir nuevo** que abre un formulario, y en cada fila botones de **✏️ editar** y **🗑️ quitar** (con confirmación). Solo **Admin y Supervisor** pueden añadir/quitar; **Consultor** ve las listas en modo lectura.
>
> 🆕 **Novedad v22 — corrección de importación de supervisores**: el flujo **Gestión → Supervisores → Importar** (y también trabajadores y bonificaciones) se corrigió para el APK/WebView Android: los inputs de archivo ya no usan `display:none` (posicionados fuera de pantalla), el `accept` se simplificó a extensiones (`.csv,.xlsx,.xls`) para que el selector de archivos de Android se abra correctamente, y al importar supervisores la lista se refresca al instante.
>
> 🌱 **Novedad v21 (mantenida en v22)**: se retomó la **v17** como base (con su data demo original completa) y se le agregó el **filtro por rango de fechas** (píldoras **Todo / Hoy / Ayer / 7 días / Mes** + campos **Desde → Hasta**) en **Historial** (sección 4) y **Trabajadores bonificados** (sección 5). La exportación a Excel/CSV de la sección Bonificados (introducida en v19) **no** está incluida en esta versión; el Historial conserva su exportación original.

---

## 1. Iniciar sesión

En la pantalla de inicio ingresa tu **usuario** y **contraseña**:

| Rol | Usuario | Contraseña |
|---|---|---|
| Administrador | `admin` | `admin123` |
| Supervisor | `jperez` | `123456` |
| Consultor | `ccastro` | `123456` |
| Trabajador (consulta) | `mruiz` | `123456` |

La app recuerda la sesión hasta que presiones el botón ⏻ (salir). El **rol** de cada usuario define qué ve y qué puede hacer (ver sección 1b).

---

## 1b. Roles y permisos (v23)

| Rol | Menús visibles | Puede hacer | No puede |
|---|---|---|---|
| **Administrador** | Todos (Inicio, Nueva, Historial, Bonificados, Reportes, **Usuarios**, **Gestión**) | Todo: CRUD de usuarios, configuración, sincronización, exportar, importar, **quitar trabajador de bonificación** | — |
| **Supervisor** | Inicio, Nueva, Historial, Bonificados, Reportes | Registrar bonos **solo para su equipo**; ver **únicamente** sus trabajadores y sus bonificaciones (dashboard, historial, reportes y bonificados filtrados); **quitar trabajador de su equipo de una bonificación** | Ver Usuarios ni Gestión; no ve ni toca datos de otros supervisores |
| **Consultor** | Inicio, Historial, Bonificados, Reportes, Gestión (solo Supervisores/Trabajadores) | Consultar **todos** los datos (dashboard, historial, reportes, tablas) y **exportar** | Crear/editar/eliminar usuarios, ver Auditoría/Configuración/Datos, registrar bonos, **quitar trabajador de bonificación** |
| **Trabajador** | Inicio, Historial, Bonificados, Reportes | Consultar datos | Registrar, usuarios, gestión, **quitar trabajador de bonificación** |

El menú lateral se ajusta automáticamente al iniciar sesión; si se intenta abrir una vista sin permiso se muestra *"No tienes permiso para esta sección"*.

---

## 2. Inicio (Dashboard)

Tarjetas con el resumen del período activo: bonificaciones del mes, monto total, trabajadores y entregas. Al tocar una tarjeta navegas a la sección correspondiente.

---

## 3. Registrar una bonificación (Administrador y Supervisor)

1. Ve a **Nueva bonificación**.
2. Elige **fecha**, **tipo de bono**, **supervisor** (el Supervisor solo ve el suyo, bloqueado) y el **monto unitario**.
3. Selecciona los **trabajadores** beneficiados (buscador incluido).
4. Revisa el **resumen** (trabajadores y total) y toca **Crear bono**.
5. Queda registrado en el historial y en **Auditoría** (`CREAR BONIFICACIÓN`).

---

## 4. Historial de bonificaciones

La lista muestra **todas** las bonificaciones que tu rol puede ver (el Supervisor solo ve las de su equipo). Arriba tienes los filtros y tres acciones:

- **📄 Plantilla** — descarga la plantilla CSV para importar.
- **⬆️ Importar** — importa bonos desde CSV/Excel (ver abajo).
- **⬇️ Exportar** — descarga las bonificaciones visibles (respeta filtros y rol) en **Excel (.xlsx)** o **CSV** según el selector junto al botón. Columnas: `ID, Fecha, Hora, Supervisor, Tipo, Trabajador, DNI, Código, Monto, Estado, Observaciones, Equipo/Dispositivo, Registró`. Una fila por trabajador beneficiado (el monto se prorratea).

### 📅 Filtro por rango de fechas (nuevo en v21, mantenido en v22)

Debajo de la barra de filtros hay un bloque con:

- **Píldoras rápidas**: `Todo · Hoy · Ayer · 7 días · Mes` — toca una para filtrar al instante (la activa se resalta).
- **Campos Desde → Hasta**: dos selectores de fecha para un rango exacto. Puedes usar solo *desde*, solo *hasta*, o ambos.
- Botón **✕** (a la derecha) para quitar el filtro de fechas y volver a "Todo".

El rango se **combina** con el filtro de tipo y el buscador. Ejemplos:

- *"Hoy"* → solo los bonos de hoy.
- *Desde 2026-08-01 hasta 2026-08-15* → solo los bonos de ese rango.
- *"7 días"* + tipo *"Riego"* → bonos de Riego de la última semana.

Además: filtra por **tipo** con el selector desplegable, busca por **trabajador/supervisor/tipo/ID** en el campo de búsqueda, y toca **✕** (barra de filtros) para limpiar todo. El contador muestra cuántos resultados hay. Toca el botón 👁 de una fila para ver el detalle completo.

### ⬆️ Importar bonificaciones (desde Historial)

Debajo del buscador hay dos botones:

- **📄 Plantilla**: descarga `plantilla_bonificaciones.csv` con el formato `fecha,tipo,supervisor,trabajador,monto`.
- **⬆️ Importar**: abre el selector de archivo. Acepta **CSV o Excel (.xlsx/.xls)**.

**Formato de la plantilla** (una fila = un trabajador bonificado):

```csv
fecha,tipo,supervisor,trabajador,monto
2026-08-05,Riego,Carlos Ramírez,TRAB001,50
2026-08-05,Riego,Carlos Ramírez,TRAB002,50
```

- **fecha**: `AAAA-MM-DD` (también acepta `DD/MM/AAAA`). Si se omite, se usa la fecha de hoy.
- **tipo**: cualquier tipo; si no existe en la configuración, **se añade automáticamente**.
- **supervisor**: nombre del supervisor; si **no existe, se crea automáticamente** con área "Sin área".
- **trabajador**: puede ser el **código** (ej. `TRAB001`) o el **nombre completo**; si **no existe, se crea automáticamente**.
- **monto**: número mayor a 0 (monto por trabajador).

**Agrupación:** las filas con la misma `fecha + tipo + supervisor + monto` se agrupan en **un solo bono** con varios trabajadores. Ej.: dos filas de Riego/50 para TRAB001 y TRAB002 → un bono B0024 con 2 trabajadores y total S/ 100.

**Validaciones:**
| Caso | Resultado |
|---|---|
| Supervisor no existe | Se crea automáticamente (área "Sin área") |
| Trabajador no existe (código o nombre) | Se crea automáticamente con DNI vacío |
| Tipo no existe en configuración | Se añade automáticamente a los tipos |
| Monto no numérico o ≤ 0 | Fila omitida — *"Monto inválido"* |
| Falta tipo / supervisor / trabajador | Fila omitida con motivo |
| Fecha con formato inválido | Fila omitida — *"Fecha inválida"* |
| Trabajador repetido en el mismo bono | Fila omitida — *"Trabajador repetido"* |

Al finalizar se muestra el **resumen modal** (importados / omitidos con fila y motivo / supervisores y registros creados) y la acción queda en **Auditoría** como `IMPORTAR BONIFICACIONES`.

---

## 5. Trabajadores bonificados

Lista plana de cada **entrega individual**: trabajador, código, bono, fecha, supervisor, tipo y monto unitario. Útil para verificar quién recibió qué.

### 📅 Filtro por rango de fechas (nuevo en v21, mantenido en v22)

Igual que en Historial: píldoras **Todo / Hoy / Ayer / 7 días / Mes** y campos **Desde → Hasta** arriba de la barra de búsqueda. Se combina con el buscador de trabajador/bono/supervisor.

### Quitar un trabajador de una bonificación (v17 — Administrador y Supervisor)

1. En **Bonificados**, localiza la fila del trabajador que quieres quitar.
2. Toca el botón **✕ Quitar** (rojo, al final de la fila). *Consultor y Trabajador no ven este botón.*
3. Confirma en la ventana de confirmación: *"¿Quitar a «nombre» de la bonificación BXXXX?"*.
4. Al confirmar:
   - El trabajador **desaparece** de la lista de bonificados.
   - El **total del bono se recalcula** automáticamente (monto unitario × trabajadores restantes).
   - Si era el **último trabajador**, la bonificación se **anula** (estado INACTIVO) y ya no aparece en Historial activo.
   - El cambio queda **marcado para sincronización** (`updatedAt`) y se registra en **Auditoría** como `QUITAR TRABAJADOR DE BONO`.
5. Toca **Sincronizar ahora** (sección 9) para propagar el cambio a la hoja central; al sincronizar en otros equipos, el trabajador también desaparece de sus listas.

> 💡 Los **bonos históricos no se borran**: solo se retira al trabajador de esa bonificación. Si el bono queda sin trabajadores se anula, pero el registro permanece en la base (INACTIVO) y se sincroniza como tal.

---

## 6. Reportes

Pestañas de período (Hoy / Ayer / 7 días / Mes) con KPIs (bonificaciones, monto total, promedio por bono, entregas) y la tabla de **bonificaciones por día** con botón **⬇ CSV**.

---

## 7. Gestión (solo Administrador)

### 👷 Supervisores
Lista de supervisores con **➕ Añadir nuevo** (modal para código, nombre, área y estado) y, en cada fila, botones **✏️ editar** y **🗑️ quitar** (con confirmación). Al quitar, el supervisor pasa a estado inactivo y sus trabajadores activos quedan "Sin supervisor". También permite **⬆️ Importar** desde CSV/Excel.

### 👥 Trabajadores
Lista de trabajadores con **➕ Añadir nuevo** (modal para código, DNI, apellidos, nombres, supervisor y estado) y, en cada fila, botones **✏️ editar** y **🗑️ quitar** (con confirmación). Al quitar, el trabajador pasa a inactivo y se conservan sus bonos históricos. También permite **⬆️ Importar** desde CSV/Excel con validación de duplicados.

> 🔐 **Permisos**: los botones **Añadir nuevo**, **✏️** y **🗑️** (e Importar) solo aparecen para **Administrador** y **Supervisor**. El **Consultor** entra a Gesti n y ve Supervisores/Trabajadores **en modo lectura** (sin botones de acción).

### 📋 Auditoría
Registro de todas las acciones con usuario, fecha, hora y detalle.

### ⚙️ Configuración
Moneda, empresa, tipos de bonificación, **sincronización en la nube** (URL + token) y respaldo.

### 💾 Datos
Exportar respaldo JSON, importar respaldo y **Restablecer datos de demostración** (borra todo y recarga el seed demo de SIBA v13).

---

## 7b. Importación de supervisores y trabajadores

> 🐛 **Corrección v22**: en el APK/WebView Android, el selector de archivos podía no abrirse al pulsar **Importar** porque los inputs de archivo usaban `display:none` y un `accept` con MIME types mixtos. En v22 los inputs se reposicionan fuera de pantalla y el `accept` es solo de extensiones (`.csv,.xlsx,.xls`), por lo que el selector se abre correctamente en Android (y sigue igual en navegador). Además, tras importar supervisores la lista se actualiza de inmediato.

### Formatos de archivo

- **Supervisores** (Gestión → Supervisores → Importar): `codigo,nombre,area`
- **Trabajadores** (Gestión → Trabajadores → Importar): `codigo,dni,apellidos,nombres,supervisor`

### Plantillas (descargables desde Gestión e Historial)

Cada sección con importación tiene su botón **📄 Plantilla** para descargar el CSV modelo.

### Reglas de validación

- Supervisores: código y nombre únicos (duplicados se omiten).
- Trabajadores: código y DNI únicos (8 dígitos); si el supervisor no existe se crea automáticamente.

### Al finalizar

Se muestra el resumen (importados / omitidos / creados) y queda en **Auditoría**.

---

## 8. Gestión de usuarios (solo Administrador)

### Ver usuarios
Lista con rol, usuario, nombre completo y estado (Activo/Inactivo), buscador y contador.

### Crear usuario
Formulario: usuario, contraseña (mín. 4), nombre completo, rol y vínculo opcional a supervisor/trabajador.

### Editar usuario
Modificar nombre, rol, contraseña (opcional) y estado.

### Eliminar usuario
Con confirmación modal; el usuario pasa a **Inactivo**. No se puede eliminar el propio usuario en sesión ni al último admin activo.

---

## 9. Sincronización en la nube (v13)

### 9.1 Configurar el backend (una sola vez, por el administrador)

1. Abre https://script.google.com → **Nuevo proyecto** → pega el contenido de `documents/siba-v23/backend/Code.gs`.
2. (Opcional) Vincula una hoja de cálculo o define `SS_ID` en el código.
3. Cambia el `TOKEN` (default `siba-sync-2026`) por uno secreto.
4. Ejecuta `setup` (o `?action=setup` tras publicar) para crear las 8 hojas.
5. **Implementar → Nueva implementación → Aplicación web**: *Ejecutar como*: **Yo**; *Acceso*: **Cualquier usuario**. Copia la URL `/exec`.

### 9.2 Configurar la app (en cada dispositivo)

Como **admin** → **Gestión → Configuración → Sincronización en la nube** → pega URL y token → **Guardar** → **Sincronizar ahora**.

### 9.3 Usar la sincronización en el día a día

El botón **🔄** de la cabecera fuerza una sincronización manual. Al iniciar sesión también sincroniza automáticamente si hay URL configurada.

### 9.4 Indicador de conexión en tiempo real (v14)

Chip en la cabecera: `☁ Al día`, `☁ N pendiente(s)` o `☁ Sin configurar`.

### 9.5 Descarga de plantillas (v14)

Las plantillas CSV se descargan desde Historial y Gestión (funcionan offline, precacheadas por el Service Worker).

### 9.6 Resolución de conflictos

*Last-write-wins* por `_updatedAt`: el registro con timestamp más reciente gana. Las eliminaciones se propagan con *tombstones* (`_deleted=1`).

---

## 10. Sincronización manual y backup

- **Sincronización manual**: botón 🔄 en la cabecera o *Configuración → Sincronización en la nube → Sincronizar ahora*.
- **Backup**: *Gestión → Datos → Exportar respaldo* (JSON). Para restaurar: *Importar respaldo*.
- **Restablecer datos de demostración**: *Gestión → Datos* (borra todo y recarga el seed demo).

---

## 11. Solución de problemas

| Problema | Solución |
|---|---|
| **Error CORS al sincronizar** | Ya corregido en v16 y mantenido en v23: la app usa `Content-Type: text/plain` en el fetch de subida. Si aún aparece, verifica que la URL del backend termina en `/exec` y que el token coincide. |
| La sincronización no sube cambios | Revisa conexión, URL y token en *Configuración → Sincronización en la nube* → **Probar conexión**. |
| Un supervisor no ve sus bonos | El supervisor solo ve los bonos de su equipo (`equipoDeSupervisor`). Verifica que sus trabajadores tengan asignado ese supervisor. |
| No aparece el botón ✕ Quitar | Solo lo ven **Administrador** y **Supervisor**. Si eres Consultor/Trabajador es normal. |
| El filtro de fechas no muestra nada | Verifica el rango Desde ≤ Hasta y que existan bonos en ese período (usa la píldora **Todo** para comprobarlo). |
