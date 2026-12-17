import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { introspectSchema } from '../../src/database/schema';
import type { SqlJsDriver } from '../../src/database/SqlJsDriver';
import { normalizePageSize, readTablePage } from '../../src/database/tablePage';
import { BLOB_PREVIEW_BYTES, MAX_TEXT_PREVIEW, serializeCell } from '../../src/database/values';
import { openDriver } from './helpers';

describe('serializeCell', () => {
  it('serializa null, números, texto y BLOB a un formato JSON seguro', () => {
    expect(serializeCell(null)).toEqual({ kind: 'null' });
    expect(serializeCell(42)).toEqual({ kind: 'number', display: '42' });
    expect(serializeCell(3.14)).toEqual({ kind: 'number', display: '3.14' });
    expect(serializeCell('hola')).toEqual({ kind: 'text', value: 'hola', truncated: false });
    expect(serializeCell('')).toEqual({ kind: 'text', value: '', truncated: false });

    const longText = 'a'.repeat(MAX_TEXT_PREVIEW + 50);
    expect(serializeCell(longText)).toEqual({
      kind: 'text',
      value: 'a'.repeat(MAX_TEXT_PREVIEW),
      truncated: true,
    });

    const blob = Uint8Array.from([0, 1, 15, 16, 255]);
    expect(serializeCell(blob)).toEqual({
      kind: 'blob',
      size: 5,
      preview: '00010f10ff',
    });

    const longBlob = Uint8Array.from({ length: 64 }, (_, index) => index);
    const serialized = serializeCell(longBlob);
    expect(serialized).toMatchObject({ kind: 'blob', size: 64 });
    if (serialized.kind === 'blob') {
      expect(serialized.preview).toHaveLength(BLOB_PREVIEW_BYTES * 2);
    }
  });
});

describe('normalizePageSize', () => {
  it('limita el tamaño de página al rango permitido', () => {
    expect(normalizePageSize(100)).toBe(100);
    expect(normalizePageSize(1)).toBe(10);
    expect(normalizePageSize(5000)).toBe(500);
    expect(normalizePageSize(Number.NaN)).toBe(100);
    expect(normalizePageSize(55.9)).toBe(55);
  });
});

describe('readTablePage', () => {
  let driver: SqlJsDriver;

  beforeEach(async () => {
    driver = await openDriver((db) => {
      db.run(`
        CREATE TABLE items (
          id INTEGER PRIMARY KEY,
          name TEXT,
          price REAL,
          payload BLOB
        );
        CREATE TABLE notes (
          id INTEGER PRIMARY KEY,
          text TEXT,
          empty TEXT,
          missing TEXT
        );
        CREATE VIEW item_names AS SELECT id, name FROM items;
      `);

      const insertItem = db.prepare('INSERT INTO items (name, price, payload) VALUES (?, ?, ?)');
      for (let index = 1; index <= 25; index += 1) {
        const payload = index === 1 ? null : Uint8Array.from([index, 0, 255]);
        insertItem.run([`Item ${index}`, index * 1.5, payload]);
      }
      insertItem.free();

      db.run('INSERT INTO notes (text, empty, missing) VALUES (?, ?, ?)', [
        'x'.repeat(2500),
        '',
        null,
      ]);
    });
  });

  afterEach(() => {
    driver?.close();
  });

  it('devuelve la primera página con totales correctos', () => {
    const objects = introspectSchema(driver);
    const page = readTablePage(driver, objects, {
      objectName: 'items',
      page: 0,
      pageSize: 10,
      sort: null,
    });

    expect(page.columns).toEqual(['id', 'name', 'price', 'payload']);
    expect(page.rows).toHaveLength(10);
    expect(page.rowCount).toBe(10);
    expect(page.totalRows).toBe(25);
    expect(page.totalPages).toBe(3);
    expect(page.page).toBe(0);
    expect(page.pageSize).toBe(10);
    expect(page.truncated).toBe(false);
    expect(page.rows[0]).toEqual([
      { kind: 'number', display: '1' },
      { kind: 'text', value: 'Item 1', truncated: false },
      { kind: 'number', display: '1.5' },
      { kind: 'null' },
    ]);
    expect(page.rows[1][3]).toEqual({ kind: 'blob', size: 3, preview: '0200ff' });
    expect(page.rowKeys).toEqual(
      Array.from({ length: 10 }, (_, index) => ({ kind: 'rowid', value: index + 1 })),
    );
  });

  it('devuelve la última página incompleta y limita páginas fuera de rango', () => {
    const objects = introspectSchema(driver);

    const lastPage = readTablePage(driver, objects, {
      objectName: 'items',
      page: 2,
      pageSize: 10,
      sort: null,
    });
    expect(lastPage.page).toBe(2);
    expect(lastPage.rows).toHaveLength(5);
    expect(lastPage.rows[0][0]).toEqual({ kind: 'number', display: '21' });

    const clampedHigh = readTablePage(driver, objects, {
      objectName: 'items',
      page: 99,
      pageSize: 10,
      sort: null,
    });
    expect(clampedHigh.page).toBe(2);
    expect(clampedHigh.rows).toHaveLength(5);

    const clampedLow = readTablePage(driver, objects, {
      objectName: 'items',
      page: -4,
      pageSize: 10,
      sort: null,
    });
    expect(clampedLow.page).toBe(0);
    expect(clampedLow.rows[0][0]).toEqual({ kind: 'number', display: '1' });
  });

  it('normaliza el tamaño de página y calcula totalPages', () => {
    const objects = introspectSchema(driver);

    const tiny = readTablePage(driver, objects, {
      objectName: 'items',
      page: 0,
      pageSize: 3,
      sort: null,
    });
    expect(tiny.pageSize).toBe(10);
    expect(tiny.rows).toHaveLength(10);

    const huge = readTablePage(driver, objects, {
      objectName: 'items',
      page: 0,
      pageSize: 10_000,
      sort: null,
    });
    expect(huge.pageSize).toBe(500);
    expect(huge.rows).toHaveLength(25);
    expect(huge.totalPages).toBe(1);
  });

  it('ordena por columnas válidas en ambos sentidos', () => {
    const objects = introspectSchema(driver);

    const byNameAsc = readTablePage(driver, objects, {
      objectName: 'items',
      page: 0,
      pageSize: 10,
      sort: { column: 'name', direction: 'asc' },
    });
    // Orden lexicográfico: Item 1, Item 10, Item 11, …
    expect(byNameAsc.rows.map((row) => row[0])).toEqual([
      { kind: 'number', display: '1' },
      { kind: 'number', display: '10' },
      { kind: 'number', display: '11' },
      { kind: 'number', display: '12' },
      { kind: 'number', display: '13' },
      { kind: 'number', display: '14' },
      { kind: 'number', display: '15' },
      { kind: 'number', display: '16' },
      { kind: 'number', display: '17' },
      { kind: 'number', display: '18' },
    ]);
    expect(byNameAsc.sort).toEqual({ column: 'name', direction: 'asc' });

    const byIdDesc = readTablePage(driver, objects, {
      objectName: 'items',
      page: 0,
      pageSize: 10,
      sort: { column: 'id', direction: 'desc' },
    });
    expect(byIdDesc.rows[0][0]).toEqual({ kind: 'number', display: '25' });
    expect(byIdDesc.rows[9][0]).toEqual({ kind: 'number', display: '16' });
  });

  it('funciona con vistas y con nombres que necesitan comillas', async () => {
    const objects = introspectSchema(driver);
    const viewPage = readTablePage(driver, objects, {
      objectName: 'item_names',
      page: 0,
      pageSize: 50,
      sort: { column: 'id', direction: 'desc' },
    });
    expect(viewPage.columns).toEqual(['id', 'name']);
    expect(viewPage.rows).toHaveLength(25);
    expect(viewPage.rows[0][0]).toEqual({ kind: 'number', display: '25' });
    expect(viewPage.rowKeys).toEqual(Array.from({ length: 25 }, () => null));
    driver.close();

    driver = await openDriver((db) => {
      db.run('CREATE TABLE "order details" (id INTEGER PRIMARY KEY, "unit price" REAL);');
      db.run('INSERT INTO "order details" ("unit price") VALUES (12.5);');
    });
    const quotedObjects = introspectSchema(driver);
    const quotedPage = readTablePage(driver, quotedObjects, {
      objectName: 'order details',
      page: 0,
      pageSize: 50,
      sort: { column: 'unit price', direction: 'asc' },
    });
    expect(quotedPage.rows).toEqual([[{ kind: 'number', display: '1' }, { kind: 'number', display: '12.5' }]]);
  });

  it('serializa textos largos, cadenas vacías y nulos', () => {
    const objects = introspectSchema(driver);
    const notes = readTablePage(driver, objects, {
      objectName: 'notes',
      page: 0,
      pageSize: 50,
      sort: null,
    });
    expect(notes.totalRows).toBe(1);
    const [row] = notes.rows;
    expect(row[1]).toEqual({
      kind: 'text',
      value: 'x'.repeat(MAX_TEXT_PREVIEW),
      truncated: true,
    });
    expect(row[2]).toEqual({ kind: 'text', value: '', truncated: false });
    expect(row[3]).toEqual({ kind: 'null' });
  });

  it('rechaza tablas y columnas de orden inexistentes', () => {
    const objects = introspectSchema(driver);
    expect(() =>
      readTablePage(driver, objects, {
        objectName: 'no_existe',
        page: 0,
        pageSize: 50,
        sort: null,
      }),
    ).toThrow(/No existe la tabla o vista/);

    expect(() =>
      readTablePage(driver, objects, {
        objectName: 'items',
        page: 0,
        pageSize: 50,
        sort: { column: 'no_existe', direction: 'asc' },
      }),
    ).toThrow(/no existe en "items"/);
  });

  it('genera rowKeys de clave primaria para tablas WITHOUT ROWID, incluidos BLOB', async () => {
    driver.close();
    driver = await openDriver((db) => {
      db.run(`
        CREATE TABLE tags (
          product_id INTEGER NOT NULL,
          tag TEXT NOT NULL,
          weight REAL DEFAULT 1,
          PRIMARY KEY (product_id, tag)
        ) WITHOUT ROWID;
        INSERT INTO tags (product_id, tag) VALUES (1, 'a'), (1, 'b'), (2, 'a');
        CREATE TABLE blobs (
          key BLOB PRIMARY KEY,
          note TEXT
        ) WITHOUT ROWID;
      `);
      db.run('INSERT INTO blobs (key, note) VALUES (?, ?)', [Uint8Array.from([0, 1, 255]), 'binario']);
      db.run("INSERT INTO blobs (key, note) VALUES (X'4142', 'texto')");
    });

    const objects = introspectSchema(driver);
    const tags = readTablePage(driver, objects, {
      objectName: 'tags',
      page: 0,
      pageSize: 50,
      sort: { column: 'tag', direction: 'asc' },
    });
    expect(tags.columns).toEqual(['product_id', 'tag', 'weight']);
    expect(tags.rows.map((row) => [row[0], row[1]])).toEqual([
      [{ kind: 'number', display: '1' }, { kind: 'text', value: 'a', truncated: false }],
      [{ kind: 'number', display: '2' }, { kind: 'text', value: 'a', truncated: false }],
      [{ kind: 'number', display: '1' }, { kind: 'text', value: 'b', truncated: false }],
    ]);
    expect(tags.rowKeys).toEqual([
      { kind: 'primaryKey', values: [1, 'a'] },
      { kind: 'primaryKey', values: [2, 'a'] },
      { kind: 'primaryKey', values: [1, 'b'] },
    ]);

    const blobs = readTablePage(driver, objects, {
      objectName: 'blobs',
      page: 0,
      pageSize: 50,
      sort: null,
    });
    expect(blobs.rowKeys).toEqual([
      { kind: 'primaryKey', values: [{ type: 'blob', base64: 'AAH/' }] },
      { kind: 'primaryKey', values: [{ type: 'blob', base64: 'QUI=' }] },
    ]);
  });

  it('elige un alias de rowid que no colisione con columnas de la tabla', async () => {
    driver.close();
    driver = await openDriver((db) => {
      db.run('CREATE TABLE odd (rowid TEXT, name TEXT);');
      db.run("INSERT INTO odd (rowid, name) VALUES ('falso', 'Ana'), ('otro', 'Luis');");
    });
    const objects = introspectSchema(driver);
    const page = readTablePage(driver, objects, {
      objectName: 'odd',
      page: 0,
      pageSize: 50,
      sort: null,
    });
    // La columna llamada "rowid" sigue siendo una columna normal; la identidad usa _rowid_.
    expect(page.columns).toEqual(['rowid', 'name']);
    expect(page.rows[0][0]).toEqual({ kind: 'text', value: 'falso', truncated: false });
    expect(page.rowKeys).toEqual([
      { kind: 'rowid', value: 1 },
      { kind: 'rowid', value: 2 },
    ]);
  });
});
