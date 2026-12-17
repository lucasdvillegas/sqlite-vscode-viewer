import { describe, expect, it } from 'vitest';
import type { ColumnInfo, DatabaseInfo, DatabaseObjectInfo } from '../../src/protocol';
import { getRowIdentity, isObjectEditable } from '../../src/rowIdentity';

function column(name: string, overrides: Partial<ColumnInfo> = {}): ColumnInfo {
  return {
    name,
    type: 'TEXT',
    notNull: false,
    defaultValue: null,
    primaryKey: false,
    primaryKeyOrder: 0,
    generated: false,
    ...overrides,
  };
}

function object(overrides: Partial<DatabaseObjectInfo> = {}): DatabaseObjectInfo {
  return {
    name: 't',
    kind: 'table',
    columns: [column('id')],
    withoutRowid: false,
    strict: false,
    isVirtual: false,
    sql: null,
    ...overrides,
  };
}

function database(readOnly: boolean): DatabaseInfo {
  return {
    fileName: 'demo.sqlite',
    uri: 'file:///demo.sqlite',
    sizeBytes: 1,
    sqliteVersion: '3.0.0',
    readOnly,
    objects: [],
    warnings: [],
  };
}

describe('getRowIdentity', () => {
  it('usa el alias de rowid que no colisiona con columnas normales', () => {
    expect(getRowIdentity(object({ columns: [column('id'), column('name')] }))).toEqual({
      kind: 'rowid',
      alias: '_rowid_',
    });
    expect(getRowIdentity(object({ columns: [column('_rowid_'), column('name')] }))).toEqual({
      kind: 'rowid',
      alias: 'rowid',
    });
    expect(
      getRowIdentity(object({ columns: [column('_rowid_'), column('rowid'), column('name')] })),
    ).toEqual({ kind: 'rowid', alias: 'oid' });
    // Nombres en mayúsculas también cuentan como colisión.
    expect(getRowIdentity(object({ columns: [column('OID'), column('name')] }))).toEqual({
      kind: 'rowid',
      alias: '_rowid_',
    });
    expect(
      getRowIdentity(
        object({ columns: [column('rowid'), column('_rowid_'), column('oid')] }),
      ),
    ).toBeNull();
  });

  it('usa las columnas de la clave primaria en tablas WITHOUT ROWID', () => {
    const identity = getRowIdentity(
      object({
        withoutRowid: true,
        columns: [
          column('a', { primaryKey: true, primaryKeyOrder: 2 }),
          column('b'),
          column('c', { primaryKey: true, primaryKeyOrder: 1 }),
        ],
      }),
    );
    expect(identity).toEqual({ kind: 'primaryKey', columns: ['c', 'a'] });
  });

  it('no permite editar vistas, tablas virtuales ni WITHOUT ROWID sin clave primaria', () => {
    expect(getRowIdentity(object({ kind: 'view' }))).toBeNull();
    expect(getRowIdentity(object({ isVirtual: true }))).toBeNull();
    expect(getRowIdentity(object({ withoutRowid: true, columns: [column('a')] }))).toBeNull();
  });
});

describe('isObjectEditable', () => {
  it('requiere base editable y una identidad de fila válida', () => {
    expect(isObjectEditable(database(false), object())).toBe(true);
    expect(isObjectEditable(database(true), object())).toBe(false);
    expect(isObjectEditable(database(false), object({ kind: 'view' }))).toBe(false);
    expect(isObjectEditable(database(false), object({ isVirtual: true }))).toBe(false);
  });
});
