/**
 * Tipos y constantes compartidos entre el Extension Host y la Webview.
 * Este archivo no debe importar Node ni la API de VS Code.
 */

export const VIEW_TYPE = 'sqliteStudio.editor';

export const MIN_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 500;
export const DEFAULT_PAGE_SIZE = 100;
export const PAGE_SIZE_OPTIONS = [50, 100, 250, 500] as const;
export const MAX_SQL_ROWS = 500;
export const MAX_SQL_LENGTH = 200_000;
export const MAX_CELL_VALUE_LENGTH = 1_000_000;

export type ObjectKind = 'table' | 'view';

export interface ColumnInfo {
  name: string;
  type: string;
  notNull: boolean;
  defaultValue: string | null;
  primaryKey: boolean;
  /** Posición dentro de la clave primaria (1, 2, …) o 0 si no forma parte de ella. */
  primaryKeyOrder: number;
  /** Columnas generadas (GENERATED ALWAYS AS): no se pueden insertar ni editar directamente. */
  generated: boolean;
}

export interface DatabaseObjectInfo {
  name: string;
  kind: ObjectKind;
  columns: ColumnInfo[];
  withoutRowid: boolean;
  strict: boolean;
  /** Tablas virtuales (FTS, etc.): se muestran pero no se editan desde esta versión. */
  isVirtual: boolean;
  sql: string | null;
}

export interface DatabaseInfo {
  fileName: string;
  uri: string;
  sizeBytes: number;
  sqliteVersion: string;
  readOnly: boolean;
  objects: DatabaseObjectInfo[];
  warnings: string[];
}

/**
 * Valor de celda ya serializado para viajar por postMessage.
 * No se envían Uint8Array ni BigInt sin transformar.
 */
export type CellValue =
  | { kind: 'null' }
  | { kind: 'number'; display: string }
  | { kind: 'text'; value: string; truncated: boolean }
  | { kind: 'blob'; size: number; preview: string };

/** Valor crudo de una clave, serializado para JSON (los BLOB van en base64). */
export type KeyValue = null | number | string | { type: 'blob'; base64: string };

/**
 * Identidad opaca de una fila: la Webview la recibe al leer una página y la
 * devuelve tal cual en las mutaciones. El Host decide cómo interpretarla según
 * el esquema real de la tabla (rowid oculto o columnas de la clave primaria).
 */
export type RowKey =
  | { kind: 'rowid'; value: number }
  | { kind: 'primaryKey'; values: KeyValue[] };

export interface SortSpec {
  column: string;
  direction: 'asc' | 'desc';
}

export interface ResultSetData {
  columns: string[];
  rows: CellValue[][];
  /** Filas devueltas por SQLite; puede ser mayor que rows.length si truncated=true. */
  rowCount: number;
  truncated: boolean;
  durationMs: number;
}

export interface TablePageData extends ResultSetData {
  objectName: string;
  page: number;
  pageSize: number;
  totalRows: number;
  totalPages: number;
  sort: SortSpec | null;
  /** Clave de cada fila en el mismo orden que rows; null si la fila no es identificable. */
  rowKeys: (RowKey | null)[];
}

export type EditorTab = 'data' | 'structure' | 'sql';

export type MutationAction = 'updateCell' | 'insertRow' | 'deleteRows';

export interface InsertColumnValue {
  column: string;
  /** Texto para columnas con afinidad; null inserta SQL NULL. Las columnas omitidas usan su valor por defecto. */
  value: string | null;
}

export type StateChangeReason = 'undo' | 'redo' | 'save' | 'revert' | 'saveAs';

export type WebviewToHostMessage =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'save' }
  | { type: 'revert' }
  | { type: 'undo' }
  | { type: 'redo' }
  | {
      type: 'loadTable';
      requestId: number;
      objectName: string;
      page: number;
      pageSize: number;
      sort: SortSpec | null;
    }
  | { type: 'runSql'; requestId: number; sql: string }
  | {
      type: 'updateCell';
      requestId: number;
      objectName: string;
      column: string;
      rowKey: RowKey;
      value: string | null;
    }
  | {
      type: 'insertRow';
      requestId: number;
      objectName: string;
      values: InsertColumnValue[];
    }
  | {
      type: 'deleteRows';
      requestId: number;
      objectName: string;
      rowKeys: RowKey[];
    };

export type HostToWebviewMessage =
  | { type: 'init'; reason: 'open' | 'refresh'; database: DatabaseInfo; dirty: boolean }
  | { type: 'openError'; fileName: string; uri: string; message: string }
  | { type: 'tableData'; requestId: number; data?: TablePageData; error?: string }
  | { type: 'sqlResult'; requestId: number; data?: ResultSetData; error?: string }
  | {
      type: 'mutationResult';
      requestId: number;
      action: MutationAction;
      data?: { affectedRows: number };
      error?: string;
      dirty: boolean;
    }
  | { type: 'stateChanged'; reason: StateChangeReason; database: DatabaseInfo; dirty: boolean }
  | { type: 'globalError'; message: string };
