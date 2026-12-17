import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MIN_PAGE_SIZE,
  type DatabaseObjectInfo,
  type RowKey,
  type SortSpec,
  type TablePageData,
} from '../protocol';
import { getRowIdentity } from '../rowIdentity';
import { toKeyValue } from './rowKeys';
import { quoteIdentifier } from './sql';
import type { DatabaseDriver } from './types';
import { serializeRows } from './values';

export interface TablePageRequest {
  objectName: string;
  page: number;
  pageSize: number;
  sort: SortSpec | null;
}

const ROW_KEY_ALIAS = '__sqlite_studio_rowid__';

export function normalizePageSize(pageSize: number): number {
  if (!Number.isFinite(pageSize)) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(MAX_PAGE_SIZE, Math.max(MIN_PAGE_SIZE, Math.trunc(pageSize)));
}

function toCount(value: unknown): number {
  const count = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0;
}

/**
 * Lee una página de una tabla o vista.
 * Los nombres de objeto y columna se validan contra el esquema antes de construir el SQL.
 *
 * Para tablas editables se incluye además la clave de cada fila (rowKeys):
 * - tablas con rowid: se selecciona el alias oculto de rowid como primera columna,
 *   que luego se separa de las columnas visibles;
 * - tablas WITHOUT ROWID: se usan los valores de las columnas de la clave primaria.
 */
export function readTablePage(
  driver: DatabaseDriver,
  objects: DatabaseObjectInfo[],
  request: TablePageRequest,
): TablePageData {
  const object = objects.find((candidate) => candidate.name === request.objectName);
  if (!object) {
    throw new Error(`No existe la tabla o vista "${request.objectName}".`);
  }

  const pageSize = normalizePageSize(request.pageSize);

  let sort: SortSpec | null = null;
  if (request.sort) {
    const column = object.columns.find((candidate) => candidate.name === request.sort?.column);
    if (!column) {
      throw new Error(`La columna "${request.sort.column}" no existe en "${object.name}".`);
    }
    sort = {
      column: column.name,
      direction: request.sort.direction === 'desc' ? 'desc' : 'asc',
    };
  }

  const startedAt = performance.now();
  const quotedName = quoteIdentifier(object.name);

  const countResult = driver.select(`SELECT COUNT(*) AS total FROM ${quotedName}`);
  const totalRows = toCount(countResult.values[0]?.[0]);
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));

  const requestedPage = Number.isFinite(request.page) ? Math.max(0, Math.trunc(request.page)) : 0;
  const page = Math.min(requestedPage, totalPages - 1);
  const offset = page * pageSize;

  let orderBy = '';
  if (sort) {
    orderBy = ` ORDER BY ${quoteIdentifier(sort.column)} ${sort.direction === 'asc' ? 'ASC' : 'DESC'}`;
  }

  const identity = getRowIdentity(object);

  if (identity?.kind === 'rowid') {
    // El alias de rowid se selecciona primero y se separa de las columnas visibles.
    const result = driver.select(
      `SELECT ${identity.alias} AS ${quoteIdentifier(ROW_KEY_ALIAS)}, * FROM ${quotedName}${orderBy} LIMIT ? OFFSET ?`,
      [pageSize, offset],
    );
    const columns = result.columns.slice(1);
    const rowKeys: (RowKey | null)[] = [];
    const values = result.values.map((row) => {
      const [rawRowId, ...data] = row;
      rowKeys.push({
        kind: 'rowid',
        value: typeof rawRowId === 'number' ? rawRowId : Number(rawRowId ?? 0),
      });
      return data;
    });
    const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
    return {
      objectName: object.name,
      columns,
      rows: serializeRows(values),
      rowKeys,
      rowCount: values.length,
      truncated: false,
      durationMs,
      page,
      pageSize,
      totalRows,
      totalPages,
      sort,
    };
  }

  const result = driver.select(`SELECT * FROM ${quotedName}${orderBy} LIMIT ? OFFSET ?`, [
    pageSize,
    offset,
  ]);

  let rowKeys: (RowKey | null)[];
  if (identity?.kind === 'primaryKey') {
    const keyIndexes = identity.columns.map((columnName) =>
      result.columns.findIndex((column) => column === columnName),
    );
    if (keyIndexes.every((index) => index >= 0)) {
      rowKeys = result.values.map((row) => ({
        kind: 'primaryKey',
        values: keyIndexes.map((columnIndex) => toKeyValue(row[columnIndex])),
      }));
    } else {
      rowKeys = result.values.map(() => null);
    }
  } else {
    rowKeys = result.values.map(() => null);
  }

  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;

  return {
    objectName: object.name,
    columns: result.columns,
    rows: serializeRows(result.values),
    rowKeys,
    rowCount: result.values.length,
    truncated: false,
    durationMs,
    page,
    pageSize,
    totalRows,
    totalPages,
    sort,
  };
}
