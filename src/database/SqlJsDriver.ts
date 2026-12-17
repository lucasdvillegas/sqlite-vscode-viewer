import path from 'node:path';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import { errorMessage } from './values';
import type { DatabaseDriver, RawResultSet, SqlValue, WriteTransaction } from './types';

const SQLITE_HEADER = 'SQLite format 3\0';

/**
 * Valida la cabecera de un archivo SQLite.
 * Un archivo de 0 bytes es válido para SQLite (base de datos vacía).
 */
export function assertSqliteHeader(bytes: Uint8Array): void {
  if (bytes.byteLength === 0) {
    return;
  }
  if (bytes.byteLength < SQLITE_HEADER.length) {
    throw new Error('El archivo no es una base de datos SQLite válida.');
  }
  for (let index = 0; index < SQLITE_HEADER.length; index += 1) {
    if (bytes[index] !== SQLITE_HEADER.charCodeAt(index)) {
      throw new Error('El archivo no es una base de datos SQLite válida.');
    }
  }
}

const sqlJsCache = new Map<string, Promise<SqlJsStatic>>();

function loadSqlJs(wasmDir: string): Promise<SqlJsStatic> {
  let pending = sqlJsCache.get(wasmDir);
  if (!pending) {
    pending = initSqlJs({
      locateFile: (file: string) => path.join(wasmDir, file),
    }).catch((error: unknown) => {
      sqlJsCache.delete(wasmDir);
      throw new Error(`No se pudo cargar el motor SQLite (sql.js): ${errorMessage(error)}`);
    });
    sqlJsCache.set(wasmDir, pending);
  }
  return pending;
}

/**
 * Implementación de DatabaseDriver basada en sql.js (SQLite en WebAssembly).
 * La base se carga completa en memoria.
 *
 * La conexión se abre en modo query_only (solo lectura). Las mutaciones se
 * ejecutan exclusivamente dentro de writeTransaction(), que desactiva
 * query_only durante la transacción y lo vuelve a activar al terminar.
 */
export class SqlJsDriver implements DatabaseDriver {
  private constructor(
    private readonly db: Database,
    public readonly sqliteVersion: string,
  ) {}

  static async open(bytes: Uint8Array, wasmDir: string): Promise<SqlJsDriver> {
    assertSqliteHeader(bytes);
    const SQL = await loadSqlJs(wasmDir);

    let db: Database;
    try {
      // sql.js puede mutar en sitio el búfer de entrada si recibe un Buffer de Node.
      // Se copia siempre a un Uint8Array propio para que los snapshots sean inmutables.
      db = new SQL.Database(new Uint8Array(bytes));
    } catch (error) {
      throw new Error(`No se pudo abrir la base de datos: ${errorMessage(error)}`);
    }

    try {
      SqlJsDriver.configureConnection(db);
      const versionResult = db.exec('SELECT sqlite_version()');
      const version = versionResult[0]?.values[0]?.[0];
      return new SqlJsDriver(db, version === undefined ? 'desconocida' : String(version));
    } catch (error) {
      db.close();
      throw error;
    }
  }

  private static configureConnection(db: Database): void {
    // Las claves foráneas se respetan al escribir; query_only protege la conexión en reposo.
    db.run('PRAGMA foreign_keys = ON');
    db.run('PRAGMA query_only = ON');
  }

  exec(sql: string): RawResultSet[] {
    const results = this.db.exec(sql).map((result) => ({
      columns: result.columns,
      values: result.values as SqlValue[][],
    }));

    if (results.length > 0) {
      return results;
    }

    // sql.js omite los result sets sin filas (por ejemplo, un SELECT con WHERE 1 = 0).
    // Se prepara (sin ejecutar) para conservar las columnas de la primera sentencia.
    const statement = this.db.prepare(sql);
    try {
      const columns = statement.getColumnNames();
      return columns.length > 0 ? [{ columns, values: [] }] : [];
    } finally {
      statement.free();
    }
  }

  select(sql: string, params: SqlValue[] = []): RawResultSet {
    const statement = this.db.prepare(sql);
    try {
      const columns = statement.getColumnNames();
      if (params.length > 0) {
        statement.bind(params);
      }
      const values: SqlValue[][] = [];
      while (statement.step()) {
        values.push(statement.get());
      }
      return { columns, values };
    } finally {
      statement.free();
    }
  }

  writeTransaction<T>(work: (tx: WriteTransaction) => T): T {
    this.db.run('PRAGMA query_only = OFF');
    let inTransaction = false;
    try {
      this.db.run('BEGIN IMMEDIATE');
      inTransaction = true;

      const tx: WriteTransaction = {
        run: (sql: string, params: SqlValue[] = []): number => {
          if (params.length > 0) {
            this.db.run(sql, params);
          } else {
            this.db.run(sql);
          }
          return this.db.getRowsModified();
        },
      };

      const result = work(tx);
      this.db.run('COMMIT');
      inTransaction = false;
      return result;
    } catch (error) {
      if (inTransaction) {
        try {
          this.db.run('ROLLBACK');
        } catch {
          // Si el ROLLBACK falla, se propaga el error original.
        }
      }
      throw error;
    } finally {
      // Pase lo que pase, la conexión vuelve a quedar en solo lectura.
      this.db.run('PRAGMA query_only = ON');
    }
  }

  exportBytes(): Uint8Array {
    const bytes = this.db.export();
    // sql.js puede cerrar y reabrir la conexión al exportar; se restauran los PRAGMA.
    SqlJsDriver.configureConnection(this.db);
    return bytes;
  }

  close(): void {
    this.db.close();
  }
}
