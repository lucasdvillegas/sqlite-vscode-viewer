import { afterEach, describe, expect, it } from 'vitest';
import { assertSqliteHeader, SqlJsDriver } from '../../src/database/SqlJsDriver';
import { createDatabase, openDriver, WASM_DIR } from './helpers';

describe('assertSqliteHeader', () => {
  it('acepta un archivo vacío y uno con cabecera SQLite válida', async () => {
    expect(() => assertSqliteHeader(new Uint8Array())).not.toThrow();
    const bytes = await createDatabase(() => {
      // Base válida aunque no tenga tablas.
    });
    expect(() => assertSqliteHeader(bytes)).not.toThrow();
  });

  it('rechaza archivos demasiado cortos o con cabecera inválida', () => {
    expect(() => assertSqliteHeader(new TextEncoder().encode('SQLite'))).toThrow(
      /no es una base de datos SQLite válida/i,
    );
    expect(() => assertSqliteHeader(new TextEncoder().encode('esto no es sqlite, es texto'))).toThrow(
      /no es una base de datos SQLite válida/i,
    );
    const wrongHeader = new TextEncoder().encode('SQLite format 4\0resto');
    expect(() => assertSqliteHeader(wrongHeader)).toThrow(/no es una base de datos SQLite válida/i);
  });
});

describe('SqlJsDriver', () => {
  let driver: SqlJsDriver | undefined;

  afterEach(() => {
    driver?.close();
    driver = undefined;
  });

  it('abre una base vacía y expone la versión de SQLite', async () => {
    driver = await SqlJsDriver.open(new Uint8Array(), WASM_DIR);
    expect(driver.sqliteVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(driver.exec('SELECT name FROM sqlite_master')).toEqual([
      { columns: ['name'], values: [] },
    ]);
  });

  it('lanza un error claro al abrir bytes que no son SQLite', async () => {
    await expect(SqlJsDriver.open(new Uint8Array([1, 2, 3, 4]), WASM_DIR)).rejects.toThrow(
      /no es una base de datos SQLite válida/i,
    );
  });

  it('ejecuta select con parámetros y devuelve las columnas aunque no haya filas', async () => {
    driver = await openDriver((db) => {
      db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, score REAL);');
      db.run("INSERT INTO t (name, score) VALUES ('Ana', 9.5), ('Luis', 7);");
    });

    expect(driver.select('SELECT id, name FROM t WHERE id = ?', [2])).toEqual({
      columns: ['id', 'name'],
      values: [[2, 'Luis']],
    });
    expect(driver.select('SELECT id, name FROM t WHERE id = ?', [99])).toEqual({
      columns: ['id', 'name'],
      values: [],
    });
    expect(driver.exec('SELECT name FROM t ORDER BY id; SELECT score FROM t ORDER BY id')).toEqual([
      { columns: ['name'], values: [['Ana'], ['Luis']] },
      { columns: ['score'], values: [[9.5], [7]] },
    ]);
  });

  it('abre la conexión en modo query_only y bloquea escrituras', async () => {
    driver = await openDriver((db) => {
      db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT);');
      db.run("INSERT INTO t (name) VALUES ('Ana');");
    });

    expect(() => driver?.exec("INSERT INTO t (name) VALUES ('Mallory')")).toThrow();
    expect(() => driver?.exec("UPDATE t SET name = 'otro'")).toThrow();
    expect(() => driver?.exec('DELETE FROM t')).toThrow();
    expect(driver.exec('SELECT COUNT(*) FROM t')[0].values[0][0]).toBe(1);
  });

  it('writeTransaction aplica cambios, devuelve filas modificadas y vuelve a query_only', async () => {
    driver = await openDriver((db) => {
      db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, score REAL);');
      db.run("INSERT INTO t (name, score) VALUES ('Ana', 9.5), ('Luis', 7);");
    });

    const changed = driver.writeTransaction((tx) => {
      const inserted = tx.run('INSERT INTO t (name, score) VALUES (?, ?)', ['Marta', 8]);
      const updated = tx.run('UPDATE t SET score = ? WHERE name = ?', [10, 'Ana']);
      const untouched = tx.run('DELETE FROM t WHERE name = ?', ['Nadie']);
      return { inserted, updated, untouched };
    });

    expect(changed).toEqual({ inserted: 1, updated: 1, untouched: 0 });
    expect(driver.exec('SELECT id, name, score FROM t ORDER BY id')[0].values).toEqual([
      [1, 'Ana', 10],
      [2, 'Luis', 7],
      [3, 'Marta', 8],
    ]);

    // Al salir de la transacción la conexión vuelve a ser de solo lectura.
    expect(() => driver?.exec("INSERT INTO t (name) VALUES ('Mallory')")).toThrow(/readonly/i);
    expect(() => driver?.writeTransaction((tx) => tx.run('DELETE FROM t'))).not.toThrow();
  });

  it('writeTransaction revierte todo si una sentencia falla y respeta claves foráneas', async () => {
    driver = await openDriver((db) => {
      db.run('CREATE TABLE parent (id INTEGER PRIMARY KEY, name TEXT);');
      db.run('CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES parent(id));');
      db.run("INSERT INTO parent (id, name) VALUES (1, 'uno');");
      db.run('INSERT INTO child (id, parent_id) VALUES (10, 1);');
    });

    expect(() =>
      driver?.writeTransaction((tx) => {
        tx.run('INSERT INTO parent (id, name) VALUES (2, ?)', ['dos']);
        tx.run('INSERT INTO child (id, parent_id) VALUES (20, ?)', [999]);
      }),
    ).toThrow(/FOREIGN KEY constraint failed/i);

    // La primera inserción también se revirtió.
    expect(driver.exec('SELECT id FROM parent ORDER BY id')[0].values).toEqual([[1]]);
    expect(driver.exec('SELECT id FROM child ORDER BY id')[0].values).toEqual([[10]]);

    // Eliminar un padre referenciado falla y revierte.
    expect(() =>
      driver?.writeTransaction((tx) => {
        tx.run('DELETE FROM parent WHERE id = 1');
      }),
    ).toThrow(/FOREIGN KEY constraint failed/i);
    expect(driver.exec('SELECT COUNT(*) FROM parent')[0].values[0][0]).toBe(1);

    // query_only sigue activo tras los errores.
    expect(() => driver?.exec('DELETE FROM parent')).toThrow(/readonly/i);
  });

  it('no muta los bytes de entrada aunque se pase un Buffer de Node', async () => {
    const bytes = await createDatabase((db) => {
      db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT);');
      db.run("INSERT INTO t (name) VALUES ('original');");
    });
    const input = Buffer.from(bytes);
    const before = Buffer.from(input);

    const first = await SqlJsDriver.open(input, WASM_DIR);
    first.writeTransaction((tx) => {
      tx.run("UPDATE t SET name = 'modificado' WHERE id = 1");
    });
    first.exportBytes();
    first.close();

    // El búfer de entrada debe seguir intacto: es la base de los snapshots de deshacer.
    expect(Buffer.compare(input, before)).toBe(0);

    const reopened = await SqlJsDriver.open(input, WASM_DIR);
    try {
      expect(reopened.exec('SELECT name FROM t')[0].values).toEqual([['original']]);
    } finally {
      reopened.close();
    }
  });

  it('exportBytes devuelve un archivo SQLite válido y conserva los PRAGMA de la conexión', async () => {
    driver = await openDriver((db) => {
      db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT);');
    });
    driver.writeTransaction((tx) => {
      tx.run('INSERT INTO t (name) VALUES (?)', ['Ana']);
    });

    const bytes = driver.exportBytes();
    expect(new TextDecoder().decode(bytes.subarray(0, 15))).toBe('SQLite format 3');

    // Tras exportar, la conexión original sigue bloqueando escrituras.
    expect(() => driver?.exec("INSERT INTO t (name) VALUES ('Mallory')")).toThrow(/readonly/i);

    const reopened = await SqlJsDriver.open(bytes, WASM_DIR);
    try {
      expect(reopened.exec('SELECT id, name FROM t')[0].values).toEqual([[1, 'Ana']]);
      expect(() => reopened.exec("DELETE FROM t")).toThrow(/readonly/i);
    } finally {
      reopened.close();
    }
  });
});
