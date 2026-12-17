import type { CellValue } from '../protocol';
import type { SqlValue } from './types';

export const MAX_TEXT_PREVIEW = 2000;
export const BLOB_PREVIEW_BYTES = 16;

export function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

export function serializeCell(value: SqlValue): CellValue {
  if (value === null) {
    return { kind: 'null' };
  }

  if (typeof value === 'number') {
    return { kind: 'number', display: String(value) };
  }

  if (typeof value === 'string') {
    const truncated = value.length > MAX_TEXT_PREVIEW;
    return {
      kind: 'text',
      value: truncated ? value.slice(0, MAX_TEXT_PREVIEW) : value,
      truncated,
    };
  }

  // sql.js devuelve los BLOB como Uint8Array.
  const preview = value.subarray(0, BLOB_PREVIEW_BYTES);
  return {
    kind: 'blob',
    size: value.byteLength,
    preview: toHex(preview),
  };
}

export function serializeRows(values: SqlValue[][]): CellValue[][] {
  return values.map((row) => row.map(serializeCell));
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
