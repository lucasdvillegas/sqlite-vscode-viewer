/** Valor crudo devuelto por el motor SQLite. */
export type SqlValue = null | number | string | Uint8Array;

export interface RawResultSet {
  columns: string[];
  values: SqlValue[][];
}

/** Operaciones disponibles dentro de una transacción de escritura. */
export interface WriteTransaction {
  /** Ejecuta una sentencia de escritura y devuelve el número de filas modificadas. */
  run(sql: string, params?: SqlValue[]): number;
}

/**
 * Contrato de bajo nivel para el motor de base de datos.
 * La UI y la lógica de negocio no conocen sql.js ni better-sqlite3:
 * solo hablan con esta interfaz.
 *
 * La conexión se mantiene en modo query_only fuera de writeTransaction:
 * las escrituras solo ocurren dentro de una transacción explícita y controlada.
 */
export interface DatabaseDriver {
  readonly sqliteVersion: string;
  /** Ejecuta una o varias sentencias SQL y devuelve todos los result sets. */
  exec(sql: string): RawResultSet[];
  /** Ejecuta una única sentencia preparada con parámetros opcionales. */
  select(sql: string, params?: SqlValue[]): RawResultSet;
  /** Ejecuta `work` dentro de una transacción de escritura atómica. */
  writeTransaction<T>(work: (tx: WriteTransaction) => T): T;
  /** Exporta la base de datos completa como bytes de un archivo SQLite. */
  exportBytes(): Uint8Array;
  close(): void;
}
