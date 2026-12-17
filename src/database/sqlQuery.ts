import { MAX_SQL_LENGTH, MAX_SQL_ROWS, type ResultSetData } from '../protocol';
import type { DatabaseDriver, RawResultSet } from './types';
import { errorMessage, serializeRows } from './values';

/**
 * La consola SQL es de solo lectura. La conexión ya tiene query_only=ON,
 * pero se bloquea explícitamente cualquier intento de desactivarlo mediante PRAGMA.
 */
function assertReadOnlySql(sql: string): void {
  if (/\bquery_only\b/i.test(sql)) {
    throw new Error('La consola SQL es de solo lectura: no se permite modificar PRAGMA query_only.');
  }
}

/**
 * Ejecuta SQL en la conexión de exploración (query_only=ON).
 * Si hay varias sentencias, se devuelve el result set de la última.
 */
export function runReadOnlyQuery(
  driver: DatabaseDriver,
  sql: string,
  maxRows: number = MAX_SQL_ROWS,
): ResultSetData {
  if (sql.trim().length === 0) {
    throw new Error('Escribe una consulta SQL para ejecutar.');
  }
  if (sql.length > MAX_SQL_LENGTH) {
    throw new Error(
      `La consulta es demasiado larga (máximo ${MAX_SQL_LENGTH.toLocaleString('es-ES')} caracteres).`,
    );
  }
  assertReadOnlySql(sql);

  const startedAt = performance.now();
  let resultSets: RawResultSet[];
  try {
    resultSets = driver.exec(sql);
  } catch (error) {
    const message = errorMessage(error);
    if (/attempt to write a readonly database/i.test(message)) {
      throw new Error('Operación no permitida: la consola SQL es de solo lectura.');
    }
    throw error;
  }
  const lastResult = resultSets.at(-1);

  const columns = lastResult?.columns ?? [];
  const values = lastResult?.values ?? [];
  const truncated = values.length > maxRows;
  const shownValues = truncated ? values.slice(0, maxRows) : values;
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;

  return {
    columns,
    rows: serializeRows(shownValues),
    rowCount: values.length,
    truncated,
    durationMs,
  };
}
