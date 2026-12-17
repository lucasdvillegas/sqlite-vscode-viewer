import { describe, expect, it } from 'vitest';
import { parseWebviewMessage } from '../../src/editor/parseWebviewMessage';
import { MAX_PAGE_SIZE, MIN_PAGE_SIZE } from '../../src/protocol';

describe('parseWebviewMessage', () => {
  it('acepta mensajes sin carga útil', () => {
    for (const type of ['ready', 'refresh', 'save', 'revert', 'undo', 'redo'] as const) {
      expect(parseWebviewMessage({ type })).toEqual({ type });
    }
  });

  it('acepta loadTable válido con y sin orden', () => {
    expect(
      parseWebviewMessage({
        type: 'loadTable',
        requestId: 3,
        objectName: 'users',
        page: 0,
        pageSize: 100,
        sort: null,
      }),
    ).toEqual({
      type: 'loadTable',
      requestId: 3,
      objectName: 'users',
      page: 0,
      pageSize: 100,
      sort: null,
    });

    expect(
      parseWebviewMessage({
        type: 'loadTable',
        requestId: 4,
        objectName: 'order details',
        page: 2,
        pageSize: 50,
        sort: { column: 'total', direction: 'desc' },
        extra: 'se ignora',
      }),
    ).toEqual({
      type: 'loadTable',
      requestId: 4,
      objectName: 'order details',
      page: 2,
      pageSize: 50,
      sort: { column: 'total', direction: 'desc' },
    });
  });

  it('rechaza loadTable con campos inválidos', () => {
    const valid = {
      type: 'loadTable',
      requestId: 1,
      objectName: 'users',
      page: 0,
      pageSize: 100,
      sort: null,
    };

    expect(parseWebviewMessage({ ...valid, requestId: -1 })).toBeNull();
    expect(parseWebviewMessage({ ...valid, requestId: 1.5 })).toBeNull();
    expect(parseWebviewMessage({ ...valid, requestId: '1' })).toBeNull();
    expect(parseWebviewMessage({ ...valid, objectName: '' })).toBeNull();
    expect(parseWebviewMessage({ ...valid, objectName: 12 })).toBeNull();
    expect(parseWebviewMessage({ ...valid, page: -1 })).toBeNull();
    expect(parseWebviewMessage({ ...valid, page: 1.2 })).toBeNull();
    expect(parseWebviewMessage({ ...valid, pageSize: MIN_PAGE_SIZE - 1 })).toBeNull();
    expect(parseWebviewMessage({ ...valid, pageSize: MAX_PAGE_SIZE + 1 })).toBeNull();
    expect(parseWebviewMessage({ ...valid, pageSize: 100.5 })).toBeNull();
    expect(parseWebviewMessage({ ...valid, sort: { column: 'id', direction: 'up' } })).toBeNull();
    expect(parseWebviewMessage({ ...valid, sort: { column: '', direction: 'asc' } })).toBeNull();
    expect(parseWebviewMessage({ ...valid, sort: 'id' })).toBeNull();
    expect(parseWebviewMessage({ ...valid, sort: undefined })).toEqual({ ...valid, sort: null });
    expect(parseWebviewMessage({ ...valid, sort: { column: 'id', direction: 'asc' } })).not.toBeNull();
  });

  it('acepta runSql válido y rechaza tipos incorrectos', () => {
    expect(parseWebviewMessage({ type: 'runSql', requestId: 0, sql: 'SELECT 1' })).toEqual({
      type: 'runSql',
      requestId: 0,
      sql: 'SELECT 1',
    });
    expect(parseWebviewMessage({ type: 'runSql', requestId: 1, sql: '' })).toEqual({
      type: 'runSql',
      requestId: 1,
      sql: '',
    });
    expect(parseWebviewMessage({ type: 'runSql', requestId: -2, sql: 'SELECT 1' })).toBeNull();
    expect(parseWebviewMessage({ type: 'runSql', requestId: 1, sql: 123 })).toBeNull();
    // La longitud se valida en el Host para devolver un error legible.
    expect(
      parseWebviewMessage({ type: 'runSql', requestId: 1, sql: 'x'.repeat(250_000) }),
    ).toEqual({ type: 'runSql', requestId: 1, sql: 'x'.repeat(250_000) });
  });

  it('acepta updateCell con rowid o clave primaria, incluidos BLOB en base64', () => {
    expect(
      parseWebviewMessage({
        type: 'updateCell',
        requestId: 7,
        objectName: 'users',
        column: 'name',
        rowKey: { kind: 'rowid', value: 5 },
        value: 'Ana',
      }),
    ).toEqual({
      type: 'updateCell',
      requestId: 7,
      objectName: 'users',
      column: 'name',
      rowKey: { kind: 'rowid', value: 5 },
      value: 'Ana',
    });

    expect(
      parseWebviewMessage({
        type: 'updateCell',
        requestId: 8,
        objectName: 'product_tags',
        column: 'tag',
        rowKey: { kind: 'primaryKey', values: [3, 'oferta'] },
        value: null,
      }),
    ).toEqual({
      type: 'updateCell',
      requestId: 8,
      objectName: 'product_tags',
      column: 'tag',
      rowKey: { kind: 'primaryKey', values: [3, 'oferta'] },
      value: null,
    });

    expect(
      parseWebviewMessage({
        type: 'updateCell',
        requestId: 9,
        objectName: 'blobs',
        column: 'v',
        rowKey: { kind: 'primaryKey', values: [{ type: 'blob', base64: 'AAEC/w==' }, ''] },
        value: '',
      }),
    ).not.toBeNull();
  });

  it('rechaza updateCell con claves, valores o campos inválidos', () => {
    const valid = {
      type: 'updateCell',
      requestId: 1,
      objectName: 'users',
      column: 'name',
      rowKey: { kind: 'rowid', value: 1 },
      value: 'x',
    };

    expect(parseWebviewMessage({ ...valid, requestId: -1 })).toBeNull();
    expect(parseWebviewMessage({ ...valid, objectName: '' })).toBeNull();
    expect(parseWebviewMessage({ ...valid, column: '' })).toBeNull();
    expect(parseWebviewMessage({ ...valid, value: 42 })).toBeNull();
    expect(parseWebviewMessage({ ...valid, value: undefined })).toBeNull();
    expect(parseWebviewMessage({ ...valid, rowKey: null })).toBeNull();
    expect(parseWebviewMessage({ ...valid, rowKey: { kind: 'rowid', value: 1.5 } })).toBeNull();
    expect(parseWebviewMessage({ ...valid, rowKey: { kind: 'rowid', value: '1' } })).toBeNull();
    expect(parseWebviewMessage({ ...valid, rowKey: { kind: 'primaryKey', values: [] } })).toBeNull();
    expect(parseWebviewMessage({ ...valid, rowKey: { kind: 'primaryKey', values: [Number.NaN] } })).toBeNull();
    expect(parseWebviewMessage({ ...valid, rowKey: { kind: 'primaryKey', values: [{ type: 'blob', base64: 'no-es-base64!' }] } })).toBeNull();
    expect(parseWebviewMessage({ ...valid, rowKey: { kind: 'primaryKey', values: [{ type: 'blob' }] } })).toBeNull();
    expect(parseWebviewMessage({ ...valid, rowKey: { kind: 'other', value: 1 } })).toBeNull();
  });

  it('acepta insertRow y deleteRows válidos', () => {
    expect(
      parseWebviewMessage({
        type: 'insertRow',
        requestId: 2,
        objectName: 'products',
        values: [
          { column: 'name', value: 'Teclado' },
          { column: 'price', value: null },
        ],
        extra: true,
      }),
    ).toEqual({
      type: 'insertRow',
      requestId: 2,
      objectName: 'products',
      values: [
        { column: 'name', value: 'Teclado' },
        { column: 'price', value: null },
      ],
    });

    expect(
      parseWebviewMessage({ type: 'insertRow', requestId: 3, objectName: 't', values: [] }),
    ).toEqual({ type: 'insertRow', requestId: 3, objectName: 't', values: [] });

    expect(
      parseWebviewMessage({
        type: 'deleteRows',
        requestId: 4,
        objectName: 'users',
        rowKeys: [
          { kind: 'rowid', value: 1 },
          { kind: 'rowid', value: 2 },
        ],
      }),
    ).toEqual({
      type: 'deleteRows',
      requestId: 4,
      objectName: 'users',
      rowKeys: [
        { kind: 'rowid', value: 1 },
        { kind: 'rowid', value: 2 },
      ],
    });
  });

  it('rechaza insertRow y deleteRows con campos inválidos', () => {
    const validInsert = {
      type: 'insertRow',
      requestId: 1,
      objectName: 'products',
      values: [{ column: 'name', value: 'x' }],
    };
    expect(parseWebviewMessage({ ...validInsert, requestId: -1 })).toBeNull();
    expect(parseWebviewMessage({ ...validInsert, objectName: '' })).toBeNull();
    expect(parseWebviewMessage({ ...validInsert, values: 'x' })).toBeNull();
    expect(parseWebviewMessage({ ...validInsert, values: [{ column: '', value: 'x' }] })).toBeNull();
    expect(parseWebviewMessage({ ...validInsert, values: [{ column: 'name', value: 12 }] })).toBeNull();
    expect(parseWebviewMessage({ ...validInsert, values: [{ column: 'name' }] })).toBeNull();

    const validDelete = {
      type: 'deleteRows',
      requestId: 1,
      objectName: 'users',
      rowKeys: [{ kind: 'rowid', value: 1 }],
    };
    expect(parseWebviewMessage({ ...validDelete, requestId: 1.5 })).toBeNull();
    expect(parseWebviewMessage({ ...validDelete, rowKeys: 'x' })).toBeNull();
    expect(parseWebviewMessage({ ...validDelete, rowKeys: [{ kind: 'rowid' }] })).toBeNull();
    expect(parseWebviewMessage({ ...validDelete, rowKeys: [null] })).toBeNull();
    expect(parseWebviewMessage({ ...validDelete, rowKeys: [] })).toEqual({ ...validDelete, rowKeys: [] });
  });

  it('rechaza mensajes con forma inválida o tipo desconocido', () => {
    expect(parseWebviewMessage(null)).toBeNull();
    expect(parseWebviewMessage('ready')).toBeNull();
    expect(parseWebviewMessage([])).toBeNull();
    expect(parseWebviewMessage({})).toBeNull();
    expect(parseWebviewMessage({ type: 'dropDatabase' })).toBeNull();
    expect(parseWebviewMessage({ type: 42 })).toBeNull();
  });
});
