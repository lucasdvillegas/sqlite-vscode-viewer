import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deleteRows, insertRow, translateSqliteError, updateCell } from '../../src/database/mutations';
import { introspectSchema } from '../../src/database/schema';
import { runReadOnlyQuery } from '../../src/database/sqlQuery';
import type { SqlJsDriver } from '../../src/database/SqlJsDriver';
import { readTablePage } from '../../src/database/tablePage';
import type { DatabaseObjectInfo, RowKey } from '../../src/protocol';
import { openDriver } from './helpers';

const PAGE_OPTIONS = { page: 0, pageSize: 50, sort: null };

describe('mutaciones de filas', () => {
  let driver: SqlJsDriver;
  let objects: DatabaseObjectInfo[];

  beforeEach(async () => {
    driver = await openDriver((db) => {
      db.run(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          age INTEGER CHECK (age IS NULL OR age >= 0),
          active INTEGER NOT NULL DEFAULT 1
        );
        INSERT INTO users (name, email, age) VALUES
          ('Ana', 'ana@example.com', 30),
          ('Luis', 'luis@example.com', 25),
          ('Marta', 'marta@example.com', NULL);

        CREATE TABLE orders (
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          note TEXT
        );
        INSERT INTO orders (id, user_id, note) VALUES (1, 1, 'pedido de Ana'), (2, 2, NULL);

        CREATE TABLE order_tags (
          order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          tag TEXT NOT NULL,
          weight REAL DEFAULT 1,
          PRIMARY KEY (order_id, tag)
        ) WITHOUT ROWID;
        INSERT INTO order_tags (order_id, tag) VALUES (1, 'a'), (1, 'b'), (2, 'a');

        CREATE TABLE blobs (
          key BLOB PRIMARY KEY,
          value TEXT
        ) WITHOUT ROWID;
        INSERT INTO blobs (key, value) VALUES (X'0001FF', 'binario'), (X'4142', 'texto');

        CREATE TABLE restricted_children (
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id)
        );
        INSERT INTO restricted_children (id, user_id) VALUES (100, 3);

        CREATE TABLE strict_items (
          id INTEGER PRIMARY KEY,
          qty INTEGER NOT NULL
        ) STRICT;
        INSERT INTO strict_items (qty) VALUES (5);

        CREATE TABLE generated_items (
          id INTEGER PRIMARY KEY,
          a INTEGER,
          b INTEGER GENERATED ALWAYS AS (a * 2) STORED
        );
        INSERT INTO generated_items (a) VALUES (5);

        CREATE TABLE odd (
          rowid TEXT,
          name TEXT
        );
        INSERT INTO odd (rowid, name) VALUES ('falso', 'Uno'), ('otro', 'Dos');

        CREATE TABLE defaults_only (
          id INTEGER PRIMARY KEY,
          created TEXT DEFAULT 'hoy'
        );

        CREATE VIEW user_names AS SELECT id, name FROM users;
      `);
    });
    objects = introspectSchema(driver);
  });

  afterEach(() => {
    driver?.close();
  });

  describe('updateCell', () => {
    it('actualiza texto, números y NULL en una tabla con rowid', () => {
      expect(
        updateCell(driver, objects, false, {
          objectName: 'users',
          column: 'name',
          rowKey: { kind: 'rowid', value: 1 },
          value: 'Ana María',
        }),
      ).toEqual({ affectedRows: 1 });

      expect(
        updateCell(driver, objects, false, {
          objectName: 'users',
          column: 'age',
          rowKey: { kind: 'rowid', value: 1 },
          value: '31',
        }),
      ).toEqual({ affectedRows: 1 });

      expect(
        updateCell(driver, objects, false, {
          objectName: 'users',
          column: 'age',
          rowKey: { kind: 'rowid', value: 2 },
          value: null,
        }),
      ).toEqual({ affectedRows: 1 });

      expect(
        updateCell(driver, objects, false, {
          objectName: 'users',
          column: 'name',
          rowKey: { kind: 'rowid', value: 2 },
          value: '',
        }),
      ).toEqual({ affectedRows: 1 });

      const page = readTablePage(driver, objects, { objectName: 'users', ...PAGE_OPTIONS });
      expect(page.rows[0].slice(0, 5)).toEqual([
        { kind: 'number', display: '1' },
        { kind: 'text', value: 'Ana María', truncated: false },
        { kind: 'text', value: 'ana@example.com', truncated: false },
        { kind: 'number', display: '31' }, // afinidad INTEGER aplicada por SQLite
        { kind: 'number', display: '1' },
      ]);
      expect(page.rows[1].slice(1, 4)).toEqual([
        { kind: 'text', value: '', truncated: false },
        { kind: 'text', value: 'luis@example.com', truncated: false },
        { kind: 'null' },
      ]);
    });

    it('actualiza tablas WITHOUT ROWID con clave compuesta y clave BLOB', () => {
      expect(
        updateCell(driver, objects, false, {
          objectName: 'order_tags',
          column: 'weight',
          rowKey: { kind: 'primaryKey', values: [1, 'a'] },
          value: '2.5',
        }),
      ).toEqual({ affectedRows: 1 });

      // Cambiar una columna de la clave primaria cambia la identidad de la fila.
      expect(
        updateCell(driver, objects, false, {
          objectName: 'order_tags',
          column: 'tag',
          rowKey: { kind: 'primaryKey', values: [2, 'a'] },
          value: 'z',
        }),
      ).toEqual({ affectedRows: 1 });

      // Las claves BLOB viajan como base64.
      expect(
        updateCell(driver, objects, false, {
          objectName: 'blobs',
          column: 'value',
          rowKey: { kind: 'primaryKey', values: [{ type: 'blob', base64: 'AAH/' }] },
          value: 'actualizado',
        }),
      ).toEqual({ affectedRows: 1 });

      const tags = readTablePage(driver, objects, {
        objectName: 'order_tags',
        ...PAGE_OPTIONS,
        sort: { column: 'tag', direction: 'asc' },
      });
      expect(tags.rows.map((row) => [row[1], row[2]])).toEqual([
        [{ kind: 'text', value: 'a', truncated: false }, { kind: 'number', display: '2.5' }],
        [{ kind: 'text', value: 'b', truncated: false }, { kind: 'number', display: '1' }],
        [{ kind: 'text', value: 'z', truncated: false }, { kind: 'number', display: '1' }],
      ]);
      expect(tags.rowKeys[2]).toEqual({ kind: 'primaryKey', values: [2, 'z'] });

      const blobs = readTablePage(driver, objects, { objectName: 'blobs', ...PAGE_OPTIONS });
      expect(blobs.rows[0][1]).toEqual({ kind: 'text', value: 'actualizado', truncated: false });
      expect(blobs.rows[1][1]).toEqual({ kind: 'text', value: 'texto', truncated: false });
    });

    it('usa el alias oculto de rowid cuando existe una columna llamada rowid', () => {
      expect(
        updateCell(driver, objects, false, {
          objectName: 'odd',
          column: 'name',
          rowKey: { kind: 'rowid', value: 2 },
          value: 'Dos actualizado',
        }),
      ).toEqual({ affectedRows: 1 });

      const page = readTablePage(driver, objects, { objectName: 'odd', ...PAGE_OPTIONS });
      expect(page.rows).toEqual([
        [
          { kind: 'text', value: 'falso', truncated: false },
          { kind: 'text', value: 'Uno', truncated: false },
        ],
        [
          { kind: 'text', value: 'otro', truncated: false },
          { kind: 'text', value: 'Dos actualizado', truncated: false },
        ],
      ]);
    });

    it('rechaza tablas no editables, columnas generadas y claves inválidas', () => {
      const base = {
        objectName: 'users',
        column: 'name',
        rowKey: { kind: 'rowid', value: 1 } as RowKey,
        value: 'x',
      };

      expect(() => updateCell(driver, objects, true, base)).toThrow(/solo lectura/);
      expect(() =>
        updateCell(driver, objects, false, { ...base, objectName: 'user_names' }),
      ).toThrow(/vista/);
      expect(() =>
        updateCell(driver, objects, false, { objectName: 'no_existe', column: 'x', rowKey: base.rowKey, value: 'x' }),
      ).toThrow(/No existe/);
      expect(() => updateCell(driver, objects, false, { ...base, column: 'no_existe' })).toThrow(
        /no existe en "users"/,
      );
      expect(() =>
        updateCell(driver, objects, false, {
          objectName: 'generated_items',
          column: 'b',
          rowKey: { kind: 'rowid', value: 1 },
          value: '10',
        }),
      ).toThrow(/generada/);
      expect(() =>
        updateCell(driver, objects, false, { ...base, rowKey: { kind: 'primaryKey', values: [1] } }),
      ).toThrow(/clave de fila no es válida/);
      expect(() =>
        updateCell(driver, objects, false, {
          objectName: 'order_tags',
          column: 'weight',
          rowKey: { kind: 'rowid', value: 1 },
          value: '1',
        }),
      ).toThrow(/clave de fila no es válida/);
      expect(() =>
        updateCell(driver, objects, false, {
          objectName: 'order_tags',
          column: 'weight',
          rowKey: { kind: 'primaryKey', values: [1] },
          value: '1',
        }),
      ).toThrow(/clave de fila no es válida/);
    });

    it('falla sin modificar nada si la fila ya no existe', () => {
      expect(() =>
        updateCell(driver, objects, false, {
          objectName: 'users',
          column: 'name',
          rowKey: { kind: 'rowid', value: 999 },
          value: 'Fantasma',
        }),
      ).toThrow(/ya no existe/);

      const page = readTablePage(driver, objects, { objectName: 'users', ...PAGE_OPTIONS });
      expect(page.rows).toHaveLength(3);
      expect(page.rows[0][1]).toEqual({ kind: 'text', value: 'Ana', truncated: false });
    });

    it('traduce errores de restricciones UNIQUE, NOT NULL, CHECK, STRICT y FOREIGN KEY', () => {
      expect(() =>
        updateCell(driver, objects, false, {
          objectName: 'users',
          column: 'email',
          rowKey: { kind: 'rowid', value: 1 },
          value: 'luis@example.com',
        }),
      ).toThrow(/UNIQUE/);

      expect(() =>
        updateCell(driver, objects, false, {
          objectName: 'users',
          column: 'name',
          rowKey: { kind: 'rowid', value: 1 },
          value: null,
        }),
      ).toThrow(/no admite NULL/);

      expect(() =>
        updateCell(driver, objects, false, {
          objectName: 'users',
          column: 'age',
          rowKey: { kind: 'rowid', value: 1 },
          value: '-3',
        }),
      ).toThrow(/CHECK/);

      expect(() =>
        updateCell(driver, objects, false, {
          objectName: 'strict_items',
          column: 'qty',
          rowKey: { kind: 'rowid', value: 1 },
          value: 'no-es-numero',
        }),
      ).toThrow(/STRICT/);

      expect(() =>
        updateCell(driver, objects, false, {
          objectName: 'orders',
          column: 'user_id',
          rowKey: { kind: 'rowid', value: 1 },
          value: '999',
        }),
      ).toThrow(/clave foránea/);

      // Ninguna de las actualizaciones fallidas debe haberse aplicado.
      const users = readTablePage(driver, objects, { objectName: 'users', ...PAGE_OPTIONS });
      expect(users.rows.map((row) => row[2])).toEqual([
        { kind: 'text', value: 'ana@example.com', truncated: false },
        { kind: 'text', value: 'luis@example.com', truncated: false },
        { kind: 'text', value: 'marta@example.com', truncated: false },
      ]);
    });
  });

  describe('insertRow', () => {
    it('inserta usando valores por defecto, autoincremento y convierte afinidades', () => {
      expect(
        insertRow(driver, objects, false, {
          objectName: 'users',
          values: [
            { column: 'name', value: 'Nuevo' },
            { column: 'email', value: 'nuevo@example.com' },
          ],
        }),
      ).toEqual({ affectedRows: 1 });

      expect(
        insertRow(driver, objects, false, {
          objectName: 'users',
          values: [
            { column: 'name', value: '' },
            { column: 'email', value: 'vacio@example.com' },
            { column: 'age', value: '0' },
            { column: 'active', value: '0' },
          ],
        }),
      ).toEqual({ affectedRows: 1 });

      const page = readTablePage(driver, objects, { objectName: 'users', ...PAGE_OPTIONS });
      expect(page.totalRows).toBe(5);
      expect(page.rows[3].slice(0, 5)).toEqual([
        { kind: 'number', display: '4' },
        { kind: 'text', value: 'Nuevo', truncated: false },
        { kind: 'text', value: 'nuevo@example.com', truncated: false },
        { kind: 'null' },
        { kind: 'number', display: '1' },
      ]);
      expect(page.rows[4].slice(0, 5)).toEqual([
        { kind: 'number', display: '5' },
        { kind: 'text', value: '', truncated: false },
        { kind: 'text', value: 'vacio@example.com', truncated: false },
        { kind: 'number', display: '0' },
        { kind: 'number', display: '0' },
      ]);
      expect(page.rowKeys[4]).toEqual({ kind: 'rowid', value: 5 });
    });

    it('inserta con DEFAULT VALUES cuando no se envía ninguna columna', () => {
      expect(insertRow(driver, objects, false, { objectName: 'defaults_only', values: [] })).toEqual({
        affectedRows: 1,
      });
      const page = readTablePage(driver, objects, { objectName: 'defaults_only', ...PAGE_OPTIONS });
      expect(page.rows).toEqual([
        [
          { kind: 'number', display: '1' },
          { kind: 'text', value: 'hoy', truncated: false },
        ],
      ]);
    });

    it('inserta en tablas WITHOUT ROWID y acepta NULL explícito', () => {
      expect(
        insertRow(driver, objects, false, {
          objectName: 'order_tags',
          values: [
            { column: 'order_id', value: '2' },
            { column: 'tag', value: 'nuevo' },
            { column: 'weight', value: null },
          ],
        }),
      ).toEqual({ affectedRows: 1 });

      const page = readTablePage(driver, objects, {
        objectName: 'order_tags',
        ...PAGE_OPTIONS,
        sort: { column: 'tag', direction: 'asc' },
      });
      expect(page.totalRows).toBe(4);
      // Orden por tag: a (pedido 1), a (pedido 2), b (pedido 1), nuevo (pedido 2)
      expect(page.rows[3][1]).toEqual({ kind: 'text', value: 'nuevo', truncated: false });
      expect(page.rows[3][2]).toEqual({ kind: 'null' });
    });

    it('rechaza columnas generadas, repetidas, inexistentes y tablas no editables', () => {
      expect(() =>
        insertRow(driver, objects, false, {
          objectName: 'generated_items',
          values: [
            { column: 'a', value: '3' },
            { column: 'b', value: '6' },
          ],
        }),
      ).toThrow(/generada/);

      expect(() =>
        insertRow(driver, objects, false, {
          objectName: 'users',
          values: [
            { column: 'name', value: 'A' },
            { column: 'name', value: 'B' },
          ],
        }),
      ).toThrow(/repetida/);

      expect(() =>
        insertRow(driver, objects, false, {
          objectName: 'users',
          values: [{ column: 'no_existe', value: 'x' }],
        }),
      ).toThrow(/no existe en "users"/);

      expect(() => insertRow(driver, objects, true, { objectName: 'users', values: [] })).toThrow(
        /solo lectura/,
      );
      expect(() =>
        insertRow(driver, objects, false, { objectName: 'user_names', values: [] }),
      ).toThrow(/vista/);
    });

    it('traduce errores de restricciones al insertar', () => {
      expect(() =>
        insertRow(driver, objects, false, {
          objectName: 'users',
          values: [{ column: 'email', value: 'sin-nombre@example.com' }],
        }),
      ).toThrow(/no admite NULL/);

      expect(() =>
        insertRow(driver, objects, false, {
          objectName: 'users',
          values: [
            { column: 'name', value: 'Duplicado' },
            { column: 'email', value: 'ana@example.com' },
          ],
        }),
      ).toThrow(/UNIQUE/);

      expect(() =>
        insertRow(driver, objects, false, {
          objectName: 'order_tags',
          values: [
            { column: 'order_id', value: '999' },
            { column: 'tag', value: 'huerfano' },
          ],
        }),
      ).toThrow(/clave foránea/);

      expect(() =>
        insertRow(driver, objects, false, {
          objectName: 'strict_items',
          values: [{ column: 'qty', value: 'abc' }],
        }),
      ).toThrow(/STRICT/);

      const users = readTablePage(driver, objects, { objectName: 'users', ...PAGE_OPTIONS });
      expect(users.totalRows).toBe(3);
    });
  });

  describe('deleteRows', () => {
    it('elimina una o varias filas por rowid y respeta ON DELETE CASCADE', () => {
      expect(
        deleteRows(driver, objects, false, {
          objectName: 'users',
          rowKeys: [{ kind: 'rowid', value: 1 }],
        }),
      ).toEqual({ affectedRows: 1 });

      // Ana (1) desaparece; su pedido 1 y los tags del pedido 1 se eliminan en cascada.
      expect(readTablePage(driver, objects, { objectName: 'users', ...PAGE_OPTIONS }).rows.map((r) => r[0])).toEqual([
        { kind: 'number', display: '2' },
        { kind: 'number', display: '3' },
      ]);
      expect(readTablePage(driver, objects, { objectName: 'orders', ...PAGE_OPTIONS }).rows.map((r) => r[0])).toEqual([
        { kind: 'number', display: '2' },
      ]);
      const remainingTags = readTablePage(driver, objects, { objectName: 'order_tags', ...PAGE_OPTIONS });
      expect(remainingTags.rowKeys).toEqual([{ kind: 'primaryKey', values: [2, 'a'] }]);

      // La fila restringida (hija del usuario 3) se elimina primero para poder borrar al usuario 3.
      expect(
        deleteRows(driver, objects, false, {
          objectName: 'restricted_children',
          rowKeys: [{ kind: 'rowid', value: 100 }],
        }),
      ).toEqual({ affectedRows: 1 });

      // Eliminar varias filas por sus claves.
      expect(
        deleteRows(driver, objects, false, {
          objectName: 'users',
          rowKeys: [
            { kind: 'rowid', value: 2 },
            { kind: 'rowid', value: 3 },
          ],
        }),
      ).toEqual({ affectedRows: 2 });
      expect(readTablePage(driver, objects, { objectName: 'users', ...PAGE_OPTIONS }).totalRows).toBe(0);
    });

    it('revierte toda la operación si una clave no existe o una restricción falla', () => {
      // La segunda clave no existe: no se elimina ni la primera.
      expect(() =>
        deleteRows(driver, objects, false, {
          objectName: 'users',
          rowKeys: [
            { kind: 'rowid', value: 1 },
            { kind: 'rowid', value: 999 },
          ],
        }),
      ).toThrow(/ya no existe/);
      expect(readTablePage(driver, objects, { objectName: 'users', ...PAGE_OPTIONS }).totalRows).toBe(3);
      expect(readTablePage(driver, objects, { objectName: 'orders', ...PAGE_OPTIONS }).totalRows).toBe(2);

      // El usuario 3 tiene una fila hija sin ON DELETE CASCADE: falla y revierte también la del usuario 2.
      expect(() =>
        deleteRows(driver, objects, false, {
          objectName: 'users',
          rowKeys: [
            { kind: 'rowid', value: 2 },
            { kind: 'rowid', value: 3 },
          ],
        }),
      ).toThrow(/clave foránea/);
      expect(readTablePage(driver, objects, { objectName: 'users', ...PAGE_OPTIONS }).totalRows).toBe(3);
      expect(readTablePage(driver, objects, { objectName: 'orders', ...PAGE_OPTIONS }).totalRows).toBe(2);
    });

    it('elimina por clave compuesta, clave BLOB y alias de rowid', () => {
      expect(
        deleteRows(driver, objects, false, {
          objectName: 'order_tags',
          rowKeys: [
            { kind: 'primaryKey', values: [1, 'a'] },
            { kind: 'primaryKey', values: [2, 'a'] },
          ],
        }),
      ).toEqual({ affectedRows: 2 });
      const tags = readTablePage(driver, objects, { objectName: 'order_tags', ...PAGE_OPTIONS });
      expect(tags.rowKeys).toEqual([{ kind: 'primaryKey', values: [1, 'b'] }]);

      expect(
        deleteRows(driver, objects, false, {
          objectName: 'blobs',
          rowKeys: [{ kind: 'primaryKey', values: [{ type: 'blob', base64: 'QUI=' }] }],
        }),
      ).toEqual({ affectedRows: 1 });
      const blobs = readTablePage(driver, objects, { objectName: 'blobs', ...PAGE_OPTIONS });
      expect(blobs.rowKeys).toEqual([
        { kind: 'primaryKey', values: [{ type: 'blob', base64: 'AAH/' }] },
      ]);

      // La columna llamada "rowid" no se usa como identidad; se elimina la fila real 2.
      expect(
        deleteRows(driver, objects, false, {
          objectName: 'odd',
          rowKeys: [{ kind: 'rowid', value: 2 }],
        }),
      ).toEqual({ affectedRows: 1 });
      const odd = readTablePage(driver, objects, { objectName: 'odd', ...PAGE_OPTIONS });
      expect(odd.rows).toEqual([
        [
          { kind: 'text', value: 'falso', truncated: false },
          { kind: 'text', value: 'Uno', truncated: false },
        ],
      ]);
    });

    it('rechaza listas vacías, demasiadas claves y tablas no editables', () => {
      expect(() => deleteRows(driver, objects, false, { objectName: 'users', rowKeys: [] })).toThrow(
        /al menos una fila/,
      );
      expect(() =>
        deleteRows(driver, objects, false, {
          objectName: 'users',
          rowKeys: Array.from({ length: 1001 }, (_, index) => ({ kind: 'rowid' as const, value: index + 1 })),
        }),
      ).toThrow(/Demasiadas filas/);
      expect(() =>
        deleteRows(driver, objects, true, {
          objectName: 'users',
          rowKeys: [{ kind: 'rowid', value: 1 }],
        }),
      ).toThrow(/solo lectura/);
      expect(() =>
        deleteRows(driver, objects, false, {
          objectName: 'user_names',
          rowKeys: [{ kind: 'rowid', value: 1 }],
        }),
      ).toThrow(/vista/);
    });

    it('deja la consola SQL en solo lectura después de las mutaciones', () => {
      updateCell(driver, objects, false, {
        objectName: 'users',
        column: 'name',
        rowKey: { kind: 'rowid', value: 1 },
        value: 'Cambiada',
      });

      // La consola ve los cambios en memoria...
      const select = runReadOnlyQuery(driver, 'SELECT name FROM users WHERE id = 1');
      expect(select.rows).toEqual([[{ kind: 'text', value: 'Cambiada', truncated: false }]]);

      // ...pero sigue sin poder escribir ni desactivar query_only.
      expect(() => runReadOnlyQuery(driver, "UPDATE users SET name = 'Otro'")).toThrow(/solo lectura/);
      expect(() => runReadOnlyQuery(driver, 'PRAGMA query_only = OFF; DELETE FROM users;')).toThrow(
        /solo lectura/,
      );
    });
  });

  describe('translateSqliteError', () => {
    it('conserva los mensajes desconocidos', () => {
      expect(translateSqliteError(new Error('near "FROM": syntax error')).message).toBe(
        'near "FROM": syntax error',
      );
    });
  });
});
