import {
  MAX_PAGE_SIZE,
  MIN_PAGE_SIZE,
  type InsertColumnValue,
  type KeyValue,
  type RowKey,
  type SortSpec,
  type WebviewToHostMessage,
} from '../protocol';

type UnknownRecord = Record<string, unknown>;

const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const MAX_KEY_BLOB_BASE64_LENGTH = 16 * 1024 * 1024;
const MAX_KEYS_PER_MESSAGE = 5000;
const MAX_COLUMNS_PER_INSERT = 10_000;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRequestId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function parseSort(value: unknown): SortSpec | null | undefined {
  if (value === null || value === undefined) {
    return null;
  }
  if (!isRecord(value)) {
    return undefined;
  }
  const { column, direction } = value;
  if (typeof column !== 'string' || column.length === 0) {
    return undefined;
  }
  if (direction !== 'asc' && direction !== 'desc') {
    return undefined;
  }
  return { column, direction };
}

/** Devuelve undefined si el valor no es un string ni null válidos. */
function parseCellInput(value: unknown): string | null | undefined {
  if (value === null || typeof value === 'string') {
    return value;
  }
  return undefined;
}

function parseKeyValue(value: unknown): KeyValue | undefined {
  if (value === null || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (
    isRecord(value) &&
    value.type === 'blob' &&
    typeof value.base64 === 'string' &&
    value.base64.length <= MAX_KEY_BLOB_BASE64_LENGTH &&
    BASE64_PATTERN.test(value.base64)
  ) {
    return { type: 'blob', base64: value.base64 };
  }
  return undefined;
}

function parseRowKey(value: unknown): RowKey | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  if (value.kind === 'rowid') {
    if (typeof value.value !== 'number' || !Number.isSafeInteger(value.value)) {
      return undefined;
    }
    return { kind: 'rowid', value: value.value };
  }

  if (value.kind === 'primaryKey') {
    if (!Array.isArray(value.values) || value.values.length === 0 || value.values.length > MAX_COLUMNS_PER_INSERT) {
      return undefined;
    }
    const values: KeyValue[] = [];
    for (const item of value.values) {
      const parsed = parseKeyValue(item);
      if (parsed === undefined) {
        return undefined;
      }
      values.push(parsed);
    }
    return { kind: 'primaryKey', values };
  }

  return undefined;
}

/**
 * Valida los mensajes que llegan desde la Webview.
 * Devuelve null si el mensaje no tiene la forma esperada.
 */
export function parseWebviewMessage(raw: unknown): WebviewToHostMessage | null {
  if (!isRecord(raw) || typeof raw.type !== 'string') {
    return null;
  }

  switch (raw.type) {
    case 'ready':
    case 'refresh':
    case 'save':
    case 'revert':
    case 'undo':
    case 'redo':
      return { type: raw.type };

    case 'loadTable': {
      const { requestId, objectName, page, pageSize } = raw;
      if (!isRequestId(requestId)) {
        return null;
      }
      if (!isNonEmptyString(objectName)) {
        return null;
      }
      if (typeof page !== 'number' || !Number.isInteger(page) || page < 0) {
        return null;
      }
      if (
        typeof pageSize !== 'number' ||
        !Number.isInteger(pageSize) ||
        pageSize < MIN_PAGE_SIZE ||
        pageSize > MAX_PAGE_SIZE
      ) {
        return null;
      }
      const sort = parseSort(raw.sort);
      if (sort === undefined) {
        return null;
      }
      return { type: 'loadTable', requestId, objectName, page, pageSize, sort };
    }

    case 'runSql': {
      const { requestId, sql } = raw;
      if (!isRequestId(requestId)) {
        return null;
      }
      if (typeof sql !== 'string') {
        return null;
      }
      // La longitud máxima se valida en el Host (runReadOnlyQuery) para poder
      // devolver un error legible en lugar de descartar el mensaje en silencio.
      return { type: 'runSql', requestId, sql };
    }

    case 'updateCell': {
      const { requestId, objectName, column, rowKey, value } = raw;
      if (!isRequestId(requestId) || !isNonEmptyString(objectName) || !isNonEmptyString(column)) {
        return null;
      }
      const parsedKey = parseRowKey(rowKey);
      const parsedValue = parseCellInput(value);
      if (parsedKey === undefined || parsedValue === undefined) {
        return null;
      }
      return {
        type: 'updateCell',
        requestId,
        objectName,
        column,
        rowKey: parsedKey,
        value: parsedValue,
      };
    }

    case 'insertRow': {
      const { requestId, objectName, values } = raw;
      if (!isRequestId(requestId) || !isNonEmptyString(objectName)) {
        return null;
      }
      if (!Array.isArray(values) || values.length > MAX_COLUMNS_PER_INSERT) {
        return null;
      }
      const parsedValues: InsertColumnValue[] = [];
      for (const item of values) {
        if (!isRecord(item) || !isNonEmptyString(item.column)) {
          return null;
        }
        const parsedValue = parseCellInput(item.value);
        if (parsedValue === undefined) {
          return null;
        }
        parsedValues.push({ column: item.column, value: parsedValue });
      }
      return { type: 'insertRow', requestId, objectName, values: parsedValues };
    }

    case 'deleteRows': {
      const { requestId, objectName, rowKeys } = raw;
      if (!isRequestId(requestId) || !isNonEmptyString(objectName)) {
        return null;
      }
      if (!Array.isArray(rowKeys) || rowKeys.length > MAX_KEYS_PER_MESSAGE) {
        return null;
      }
      const parsedKeys: RowKey[] = [];
      for (const item of rowKeys) {
        const parsed = parseRowKey(item);
        if (parsed === undefined) {
          return null;
        }
        parsedKeys.push(parsed);
      }
      return { type: 'deleteRows', requestId, objectName, rowKeys: parsedKeys };
    }

    default:
      return null;
  }
}
