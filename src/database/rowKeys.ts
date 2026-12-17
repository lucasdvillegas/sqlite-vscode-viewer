import type { KeyValue } from '../protocol';
import type { SqlValue } from './types';

export function toKeyValue(value: SqlValue): KeyValue {
  if (value instanceof Uint8Array) {
    return { type: 'blob', base64: Buffer.from(value).toString('base64') };
  }
  return value;
}

export function fromKeyValue(value: KeyValue): SqlValue {
  if (value !== null && typeof value === 'object') {
    return new Uint8Array(Buffer.from(value.base64, 'base64'));
  }
  return value;
}
