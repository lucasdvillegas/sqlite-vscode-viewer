import path from 'node:path';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import { SqlJsDriver } from '../../src/database/SqlJsDriver';

export const WASM_DIR = path.resolve('node_modules', 'sql.js', 'dist');

let sqlJsPromise: Promise<SqlJsStatic> | undefined;

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs({
      locateFile: (file: string) => path.join(WASM_DIR, file),
    });
  }
  return sqlJsPromise;
}

/** Crea una base SQLite en memoria y devuelve sus bytes, lista para abrir con el driver. */
export async function createDatabase(build: (db: Database) => void): Promise<Uint8Array> {
  const SQL = await getSqlJs();
  const db = new SQL.Database();
  try {
    build(db);
    return db.export();
  } finally {
    db.close();
  }
}

export async function openDriver(build: (db: Database) => void): Promise<SqlJsDriver> {
  const bytes = await createDatabase(build);
  return SqlJsDriver.open(bytes, WASM_DIR);
}
