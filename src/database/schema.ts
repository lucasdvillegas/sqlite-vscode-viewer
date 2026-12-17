import type { ColumnInfo, DatabaseObjectInfo, ObjectKind } from '../protocol';
import { quoteIdentifier } from './sql';
import type { DatabaseDriver } from './types';

interface TableListInfo {
  withoutRowid: boolean;
  strict: boolean;
}

const VIRTUAL_TABLE_PATTERN = /^\s*CREATE\s+VIRTUAL\s+TABLE\b/i;

function readTableList(driver: DatabaseDriver): Map<string, TableListInfo> {
  const info = new Map<string, TableListInfo>();
  try {
    const result = driver.select('PRAGMA table_list');
    // Columnas: schema, name, type, ncol, wr, strict
    for (const row of result.values) {
      if (row[0] === 'main' && typeof row[1] === 'string') {
        info.set(row[1], {
          withoutRowid: row[4] === 1,
          strict: row[5] === 1,
        });
      }
    }
  } catch {
    // Versiones antiguas de SQLite no tienen table_list; se usa el SQL como respaldo.
  }
  return info;
}

function readColumns(driver: DatabaseDriver, objectName: string): ColumnInfo[] {
  // table_xinfo incluye columnas generadas; se excluyen las columnas ocultas (hidden = 1).
  const result = driver.select(`PRAGMA table_xinfo(${quoteIdentifier(objectName)})`);
  // Columnas: cid, name, type, notnull, dflt_value, pk, hidden
  const columns: ColumnInfo[] = [];
  for (const row of result.values) {
    const hidden = typeof row[6] === 'number' ? row[6] : 0;
    if (hidden === 1) {
      continue;
    }
    const primaryKeyOrder = typeof row[5] === 'number' ? row[5] : 0;
    columns.push({
      name: String(row[1]),
      type: row[2] === null ? '' : String(row[2]),
      notNull: row[3] === 1,
      defaultValue: row[4] === null ? null : String(row[4]),
      primaryKey: primaryKeyOrder > 0,
      primaryKeyOrder,
      generated: hidden === 2 || hidden === 3,
    });
  }
  return columns;
}

/**
 * Lee tablas y vistas del esquema principal, junto con sus columnas.
 * Excluye las tablas internas de SQLite (sqlite_sequence, etc.).
 */
export function introspectSchema(driver: DatabaseDriver): DatabaseObjectInfo[] {
  const tableList = readTableList(driver);
  const objectsResult = driver.select(`
    SELECT name, type, sql
    FROM sqlite_master
    WHERE type IN ('table', 'view')
      AND name NOT LIKE 'sqlite_%'
    ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name COLLATE NOCASE
  `);

  const objects: DatabaseObjectInfo[] = [];
  for (const row of objectsResult.values) {
    const name = String(row[0]);
    const kind: ObjectKind = row[1] === 'view' ? 'view' : 'table';
    const sql = row[2] === null ? null : String(row[2]);
    const listInfo = tableList.get(name);
    const isVirtual = kind === 'table' && VIRTUAL_TABLE_PATTERN.test(sql ?? '');

    const withoutRowid =
      kind === 'table' &&
      !isVirtual &&
      (listInfo ? listInfo.withoutRowid : /\bWITHOUT\s+ROWID\b/i.test(sql ?? ''));
    const strict =
      kind === 'table' &&
      !isVirtual &&
      (listInfo ? listInfo.strict : /\bSTRICT\b/i.test(sql ?? ''));

    objects.push({
      name,
      kind,
      columns: readColumns(driver, name),
      withoutRowid,
      strict,
      isVirtual,
      sql,
    });
  }
  return objects;
}
