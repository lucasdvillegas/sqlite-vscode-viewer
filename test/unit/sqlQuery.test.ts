import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runReadOnlyQuery } from '../../src/database/sqlQuery';
import type { SqlJsDriver } from '../../src/database/SqlJsDriver';
import { MAX_SQL_LENGTH, MAX_SQL_ROWS } from '../../src/protocol';
import { openDriver } from './helpers';

describe('runReadOnlyQuery', () => {
  let driver: SqlJsDriver;

  beforeEach(async () => {
    driver = await openDriver((db) => {
      db.run('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, score REAL);');
      db.run("INSERT INTO users (name, score) VALUES ('Ana', 9.5), ('Luis', 7), ('Marta', NULL);");
    });
  });

  afterEach(() => {
    driver.close();
  });

  it('ejecuta SELECT y devuelve columnas, filas serializadas y duración', () => {
    const result = runReadOnlyQuery(driver, 'SELECT id, name, score FROM users ORDER BY id');
    expect(result.columns).toEqual(['id', 'name', 'score']);
    expect(result.rows).toEqual([
      [
        { kind: 'number', display: '1' },
        { kind: 'text', value: 'Ana', truncated: false },
        { kind: 'number', display: '9.5' },
      ],
      [
        { kind: 'number', display: '2' },
        { kind: 'text', value: 'Luis', truncated: false },
        { kind: 'number', display: '7' },
      ],
      [
        { kind: 'number', display: '3' },
        { kind: 'text', value: 'Marta', truncated: false },
        { kind: 'null' },
      ],
    ]);
    expect(result.rowCount).toBe(3);
    expect(result.truncated).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('rechaza consultas vacías o demasiado largas', () => {
    expect(() => runReadOnlyQuery(driver, '   \n\t ')).toThrow(/Escribe una consulta SQL/);
    const tooLong = `SELECT ${'1'.repeat(MAX_SQL_LENGTH)}`;
    expect(() => runReadOnlyQuery(driver, tooLong)).toThrow(/demasiado larga/);
  });

  it('bloquea INSERT, UPDATE, DELETE, DROP y CREATE', () => {
    const statements = [
      "INSERT INTO users (name) VALUES ('Mallory')",
      "UPDATE users SET name = 'otro'",
      'DELETE FROM users',
      'DROP TABLE users',
      'CREATE TABLE hacked (id INTEGER)',
    ];

    for (const sql of statements) {
      expect(() => runReadOnlyQuery(driver, sql), sql).toThrow(/solo lectura/);
    }

    const result = runReadOnlyQuery(driver, 'SELECT COUNT(*) AS total FROM users');
    expect(result.rows).toEqual([[{ kind: 'number', display: '3' }]]);
  });

  it('impide desactivar query_only mediante PRAGMA', () => {
    expect(() =>
      runReadOnlyQuery(driver, 'PRAGMA query_only = OFF; DELETE FROM users;'),
    ).toThrow(/solo lectura/);
    expect(() => runReadOnlyQuery(driver, 'pRaGmA   QuErY_OnLy = oFf')).toThrow(/solo lectura/);

    const result = runReadOnlyQuery(driver, 'SELECT COUNT(*) AS total FROM users');
    expect(result.rows).toEqual([[{ kind: 'number', display: '3' }]]);
  });

  it('trunca resultados grandes y conserva el total de filas', () => {
    const manyRows = `
      WITH RECURSIVE numbers(n) AS (
        SELECT 1
        UNION ALL
        SELECT n + 1 FROM numbers WHERE n < 600
      )
      SELECT n FROM numbers;
    `;

    const result = runReadOnlyQuery(driver, manyRows);
    expect(result.rows).toHaveLength(MAX_SQL_ROWS);
    expect(result.rowCount).toBe(600);
    expect(result.truncated).toBe(true);
    expect(result.rows[0]).toEqual([{ kind: 'number', display: '1' }]);
    expect(result.rows[MAX_SQL_ROWS - 1]).toEqual([
      { kind: 'number', display: String(MAX_SQL_ROWS) },
    ]);

    const small = runReadOnlyQuery(driver, manyRows, 5);
    expect(small.rows).toHaveLength(5);
    expect(small.rowCount).toBe(600);
    expect(small.truncated).toBe(true);

    const notTruncated = runReadOnlyQuery(driver, 'SELECT id FROM users', 5);
    expect(notTruncated.rows).toHaveLength(3);
    expect(notTruncated.truncated).toBe(false);
  });

  it('usa el resultado de la última sentencia cuando hay varias', () => {
    const result = runReadOnlyQuery(driver, 'SELECT 1 AS a; SELECT 2 AS b;');
    expect(result.columns).toEqual(['b']);
    expect(result.rows).toEqual([[{ kind: 'number', display: '2' }]]);
  });

  it('conserva las columnas cuando un SELECT no devuelve filas', () => {
    const result = runReadOnlyQuery(driver, 'SELECT id, name FROM users WHERE 1 = 0;');
    expect(result.columns).toEqual(['id', 'name']);
    expect(result.rows).toEqual([]);
    expect(result.rowCount).toBe(0);
    expect(result.truncated).toBe(false);
  });

  it('devuelve un resultado vacío para sentencias sin result set', () => {
    const result = runReadOnlyQuery(driver, 'BEGIN;');
    expect(result.columns).toEqual([]);
    expect(result.rows).toEqual([]);
    expect(result.rowCount).toBe(0);
    expect(result.truncated).toBe(false);
    driver.exec('ROLLBACK;');
  });
});
