import { afterEach, describe, expect, it } from 'vitest';
import { introspectSchema } from '../../src/database/schema';
import type { SqlJsDriver } from '../../src/database/SqlJsDriver';
import { openDriver } from './helpers';

describe('introspectSchema', () => {
  let driver: SqlJsDriver | undefined;

  afterEach(() => {
    driver?.close();
    driver = undefined;
  });

  it('lista tablas y vistas, excluyendo objetos internos de SQLite', async () => {
    driver = await openDriver((db) => {
      db.run(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          email TEXT UNIQUE,
          age INTEGER DEFAULT 18
        );
        INSERT INTO users (name, email) VALUES ('Ana', 'ana@example.com');
        CREATE VIEW adult_users AS SELECT id, name FROM users WHERE age >= 18;
      `);
    });

    const objects = introspectSchema(driver);

    expect(objects.map((object) => `${object.kind}:${object.name}`)).toEqual([
      'table:users',
      'view:adult_users',
    ]);

    const users = objects[0];
    expect(users.columns).toEqual([
      {
        name: 'id',
        type: 'INTEGER',
        notNull: false,
        defaultValue: null,
        primaryKey: true,
        primaryKeyOrder: 1,
        generated: false,
      },
      {
        name: 'name',
        type: 'TEXT',
        notNull: true,
        defaultValue: null,
        primaryKey: false,
        primaryKeyOrder: 0,
        generated: false,
      },
      {
        name: 'email',
        type: 'TEXT',
        notNull: false,
        defaultValue: null,
        primaryKey: false,
        primaryKeyOrder: 0,
        generated: false,
      },
      {
        name: 'age',
        type: 'INTEGER',
        notNull: false,
        defaultValue: '18',
        primaryKey: false,
        primaryKeyOrder: 0,
        generated: false,
      },
    ]);
    expect(users.sql).toContain('CREATE TABLE users');
    expect(users.withoutRowid).toBe(false);
    expect(users.isVirtual).toBe(false);

    const view = objects[1];
    expect(view.kind).toBe('view');
    expect(view.columns.map((column) => column.name)).toEqual(['id', 'name']);
    expect(view.sql).toContain('CREATE VIEW adult_users');
  });

  it('detecta claves compuestas, WITHOUT ROWID, STRICT y columnas generadas', async () => {
    driver = await openDriver((db) => {
      db.run(`
        CREATE TABLE "order details" (
          order_id INTEGER NOT NULL,
          line_no INTEGER NOT NULL,
          note TEXT,
          PRIMARY KEY (order_id, line_no)
        ) WITHOUT ROWID;

        CREATE TABLE metrics (
          id INTEGER PRIMARY KEY,
          value REAL,
          doubled REAL GENERATED ALWAYS AS (value * 2) STORED
        ) STRICT;

        CREATE TABLE plain (a INTEGER, b TEXT, PRIMARY KEY (b, a));
      `);
    });

    const objects = introspectSchema(driver);
    const details = objects.find((object) => object.name === 'order details');
    const metrics = objects.find((object) => object.name === 'metrics');
    const plain = objects.find((object) => object.name === 'plain');

    expect(details?.withoutRowid).toBe(true);
    expect(details?.columns.map((column) => [column.name, column.primaryKey, column.primaryKeyOrder])).toEqual([
      ['order_id', true, 1],
      ['line_no', true, 2],
      ['note', false, 0],
    ]);

    expect(metrics?.strict).toBe(true);
    expect(metrics?.withoutRowid).toBe(false);
    expect(metrics?.columns.map((column) => column.name)).toEqual(['id', 'value', 'doubled']);
    expect(metrics?.columns.map((column) => [column.name, column.generated])).toEqual([
      ['id', false],
      ['value', false],
      ['doubled', true],
    ]);
    expect(details?.isVirtual).toBe(false);

    expect(plain?.withoutRowid).toBe(false);
    expect(plain?.columns.map((column) => [column.name, column.primaryKeyOrder])).toEqual([
      ['a', 2],
      ['b', 1],
    ]);
  });

  it('soporta nombres con comillas dobles y espacios', async () => {
    driver = await openDriver((db) => {
      db.run(`
        CREATE TABLE "weird""name" (
          id INTEGER PRIMARY KEY,
          "col name" TEXT
        );
        CREATE TABLE "select" ("from" TEXT);
      `);
    });

    const objects = introspectSchema(driver);
    expect(objects.map((object) => object.name)).toEqual(['select', 'weird"name']);
    expect(objects[1].columns.map((column) => column.name)).toEqual(['id', 'col name']);
    expect(objects[0].columns.map((column) => column.name)).toEqual(['from']);
  });

  it('devuelve una lista vacía para una base de datos sin tablas', async () => {
    driver = await openDriver(() => {
      // Intencionadamente vacía.
    });
    expect(introspectSchema(driver)).toEqual([]);
  });
});
