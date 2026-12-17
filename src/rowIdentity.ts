import type { DatabaseInfo, DatabaseObjectInfo } from './protocol';

/**
 * Cómo se identifica una fila para actualizarla o eliminarla.
 * - `rowid`: tabla normal con rowid oculto accesible mediante un alias que no choca con columnas.
 * - `primaryKey`: tabla WITHOUT ROWID (la PK es obligatoria y no admite NULL).
 */
export type RowIdentity =
  | { kind: 'rowid'; alias: string }
  | { kind: 'primaryKey'; columns: string[] };

const ROWID_ALIASES = ['_rowid_', 'rowid', 'oid'] as const;

export function getPrimaryKeyColumns(object: DatabaseObjectInfo): string[] {
  return object.columns
    .filter((column) => column.primaryKey)
    .sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder)
    .map((column) => column.name);
}

/**
 * Devuelve la identidad de fila de una tabla, o null si no se puede editar
 * (vistas, tablas virtuales, o tablas con los tres alias de rowid ocupados).
 */
export function getRowIdentity(object: DatabaseObjectInfo): RowIdentity | null {
  if (object.kind !== 'table' || object.isVirtual) {
    return null;
  }

  if (object.withoutRowid) {
    const columns = getPrimaryKeyColumns(object);
    return columns.length > 0 ? { kind: 'primaryKey', columns } : null;
  }

  const columnNames = new Set(object.columns.map((column) => column.name.toLowerCase()));
  const alias = ROWID_ALIASES.find((candidate) => !columnNames.has(candidate));
  return alias ? { kind: 'rowid', alias } : null;
}

export function isObjectEditable(database: DatabaseInfo, object: DatabaseObjectInfo): boolean {
  return !database.readOnly && getRowIdentity(object) !== null;
}
