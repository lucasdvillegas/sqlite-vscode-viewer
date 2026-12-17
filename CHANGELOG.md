# Changelog

## 0.1.0

Edición de datos y gestión de cambios:

- Edición de celdas en línea con doble clic (`Enter` guarda, `Esc` cancela, botón `NULL` / `Alt+N`).
- Formulario **Insertar fila** con modos *Por defecto*, *Valor* y *NULL*; respeta `DEFAULT`, `AUTOINCREMENT`, columnas generadas y `STRICT`.
- Eliminación de filas individual o múltiple con selección por casillas, confirmación y transacción atómica.
- Identidad de fila por `rowid` oculto o clave primaria (compuesta y `WITHOUT ROWID`), con soporte de claves `BLOB`.
- Guardado explícito con `Ctrl+S` o botón **Guardar**; indicador de cambios sin guardar en VS Code y en la interfaz.
- **Descartar** cambios, **Recargar** desde disco con confirmación si hay cambios sin guardar y botón **Reintentar** en errores.
- **Deshacer / Rehacer** con la pila nativa de VS Code (`Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y` y botones).
- Claves foráneas activas (`PRAGMA foreign_keys = ON`) y mensajes en español para `UNIQUE`, `NOT NULL`, `CHECK`, `FOREIGN KEY` y `STRICT`.
- Modo solo lectura automático en workspaces no confiables, archivos de solo lectura y bases con `-wal` pendiente.
- Backup para hot exit (`backupCustomDocument`).
- Driver con transacciones de escritura, exportación de snapshots y protección frente a mutaciones del búfer de entrada de `sql.js`.
- 63 pruebas unitarias.

## 0.0.1

Primera versión del MVP (solo lectura):

- Editor personalizado para archivos `.sqlite`, `.sqlite3`, `.db` y `.db3`.
- Exploración de tablas y vistas con paginación y orden por columna.
- Vista de estructura con columnas, claves, valores por defecto y SQL de creación.
- Consola SQL de solo lectura con `Ctrl+Enter`.
- Recarga del archivo desde disco y avisos por WAL, archivo vacío o archivo grande.
- Vista de error dentro del editor para archivos que no son SQLite válidos, con opción de reintentar.
- Base de datos de ejemplo, icono y tests unitarios.
