import {
  MAX_CELL_VALUE_LENGTH,
  type DatabaseObjectInfo,
  type InsertColumnValue,
  type KeyValue,
  type RowKey,
} from '../protocol';
import { getRowIdentity, type RowIdentity } from '../rowIdentity';
import { fromKeyValue } from './rowKeys';
import { quoteIdentifier } from './sql';
import type { DatabaseDriver, SqlValue } from './types';
import { errorMessage } from './values';

export interface MutationOutcome {
  affectedRows: number;
}

export interface UpdateCellRequest {
  objectName: string;
  column: string;
  rowKey: RowKey;
  value: string | null;
}

export interface InsertRowRequest {
  objectName: string;
  values: InsertColumnValue[];
}

export interface DeleteRowsRequest {
  objectName: string;
  rowKeys: RowKey[];
}

const MAX_ROWS_PER_DELETE = 1000;

/** Traduce los errores más frecuentes de SQLite a mensajes claros en español. */
export function translateSqliteError(error: unknown): Error {
  const message = errorMessage(error);

  const unique = /UNIQUE constraint failed:\s*(.+)/i.exec(message);
  if (unique) {
    return new Error(
      `Ya existe otra fila con el mismo valor en ${unique[1].trim()} (restricción UNIQUE).`,
    );
  }

  const notNull = /NOT NULL constraint failed:\s*(.+)/i.exec(message);
  if (notNull) {
    return new Error(`La columna ${notNull[1].trim()} no admite NULL (restricción NOT NULL).`);
  }

  const check = /CHECK constraint failed:\s*(.+)/i.exec(message);
  if (check) {
    return new Error(`El valor no cumple la restricción CHECK (${check[1].trim()}).`);
  }

  if (/FOREIGN KEY constraint failed/i.test(message)) {
    return new Error(
      'La operación viola una restricción de clave foránea: hay filas relacionadas que lo impiden.',
    );
  }

  const strict = /cannot store (.+?) value in (.+?) column/i.exec(message);
  if (strict) {
    return new Error(
      `No se puede guardar un valor ${strict[1].trim()} en la columna ${strict[2].trim()} (tabla STRICT).`,
    );
  }

  if (/attempt to write a readonly database/i.test(message)) {
    return new Error('La base de datos está en modo solo lectura.');
  }

  return new Error(message);
}

function requireEditableObject(
  objects: DatabaseObjectInfo[],
  objectName: string,
  readOnly: boolean,
): { object: DatabaseObjectInfo; identity: RowIdentity } {
  const object = objects.find((candidate) => candidate.name === objectName);
  if (!object) {
    throw new Error(`No existe la tabla o vista "${objectName}".`);
  }
  if (readOnly) {
    throw new Error('La base de datos está abierta en modo solo lectura.');
  }
  if (object.kind !== 'table') {
    throw new Error(`"${object.name}" es una vista: las vistas son de solo lectura.`);
  }
  if (object.isVirtual) {
    throw new Error(`La tabla virtual "${object.name}" no se puede editar desde esta vista.`);
  }
  const identity = getRowIdentity(object);
  if (!identity) {
    throw new Error(`La tabla "${object.name}" no tiene una clave de fila utilizable para editarla.`);
  }
  return { object, identity };
}

function assertInputValue(value: unknown): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new Error('El valor de la celda no es válido.');
  }
  if (value.length > MAX_CELL_VALUE_LENGTH) {
    throw new Error(
      `El valor es demasiado largo (máximo ${MAX_CELL_VALUE_LENGTH.toLocaleString('es-ES')} caracteres).`,
    );
  }
  return value;
}

function validateKeyValue(value: unknown): asserts value is KeyValue {
  if (value === null || typeof value === 'string') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('La clave de fila contiene un número no válido.');
    }
    return;
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    (value as { type?: unknown }).type === 'blob' &&
    typeof (value as { base64?: unknown }).base64 === 'string'
  ) {
    return;
  }
  throw new Error('La clave de fila contiene un valor no válido.');
}

function buildRowCondition(
  identity: RowIdentity,
  rowKey: RowKey,
  tableName: string,
): { sql: string; params: SqlValue[] } {
  if (identity.kind === 'rowid') {
    if (
      rowKey.kind !== 'rowid' ||
      typeof rowKey.value !== 'number' ||
      !Number.isSafeInteger(rowKey.value)
    ) {
      throw new Error(`La clave de fila no es válida para la tabla "${tableName}".`);
    }
    return { sql: `${identity.alias} = ?`, params: [rowKey.value] };
  }

  if (
    rowKey.kind !== 'primaryKey' ||
    !Array.isArray(rowKey.values) ||
    rowKey.values.length !== identity.columns.length
  ) {
    throw new Error(`La clave de fila no es válida para la tabla "${tableName}".`);
  }

  for (const value of rowKey.values) {
    validateKeyValue(value);
    if (value === null) {
      throw new Error('La clave primaria no puede contener NULL.');
    }
  }

  return {
    sql: identity.columns.map((column) => `${quoteIdentifier(column)} = ?`).join(' AND '),
    params: rowKey.values.map(fromKeyValue),
  };
}

/**
 * Actualiza una única celda de una fila identificada por su RowKey.
 * La fila debe existir exactamente una vez; si no, la transacción se revierte.
 */
export function updateCell(
  driver: DatabaseDriver,
  objects: DatabaseObjectInfo[],
  readOnly: boolean,
  request: UpdateCellRequest,
): MutationOutcome {
  try {
    const { object, identity } = requireEditableObject(objects, request.objectName, readOnly);

    const column = object.columns.find((candidate) => candidate.name === request.column);
    if (!column) {
      throw new Error(`La columna "${request.column}" no existe en "${object.name}".`);
    }
    if (column.generated) {
      throw new Error(`La columna "${column.name}" es generada y no se puede editar.`);
    }

    const value = assertInputValue(request.value);
    const condition = buildRowCondition(identity, request.rowKey, object.name);

    const affectedRows = driver.writeTransaction((tx) => {
      const updated = tx.run(
        `UPDATE ${quoteIdentifier(object.name)} SET ${quoteIdentifier(column.name)} = ? WHERE ${condition.sql}`,
        [value, ...condition.params],
      );
      if (updated === 0) {
        throw new Error('La fila ya no existe o cambió; recarga la tabla e inténtalo de nuevo.');
      }
      if (updated > 1) {
        throw new Error('La clave de fila ha coincidido con más de una fila; operación cancelada.');
      }
      return updated;
    });

    return { affectedRows };
  } catch (error) {
    throw translateSqliteError(error);
  }
}

/**
 * Inserta una fila. Las columnas omitidas en `values` usan su valor por defecto
 * (o NULL / rowid automático según el esquema). Todo ocurre en una transacción.
 */
export function insertRow(
  driver: DatabaseDriver,
  objects: DatabaseObjectInfo[],
  readOnly: boolean,
  request: InsertRowRequest,
): MutationOutcome {
  try {
    const { object } = requireEditableObject(objects, request.objectName, readOnly);

    if (!Array.isArray(request.values)) {
      throw new Error('Los valores de la fila no son válidos.');
    }

    const seen = new Set<string>();
    const columns = request.values.map((item) => {
      if (typeof item !== 'object' || item === null || typeof item.column !== 'string') {
        throw new Error('Los valores de la fila no son válidos.');
      }
      const column = object.columns.find((candidate) => candidate.name === item.column);
      if (!column) {
        throw new Error(`La columna "${item.column}" no existe en "${object.name}".`);
      }
      if (column.generated) {
        throw new Error(`La columna "${column.name}" es generada y no se puede insertar un valor.`);
      }
      if (seen.has(column.name)) {
        throw new Error(`La columna "${column.name}" está repetida.`);
      }
      seen.add(column.name);
      return { column, value: assertInputValue(item.value) };
    });

    const table = quoteIdentifier(object.name);
    const sql =
      columns.length === 0
        ? `INSERT INTO ${table} DEFAULT VALUES`
        : `INSERT INTO ${table} (${columns.map((item) => quoteIdentifier(item.column.name)).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
    const params = columns.map((item) => item.value);

    const affectedRows = driver.writeTransaction((tx) => {
      const inserted = tx.run(sql, params);
      if (inserted !== 1) {
        throw new Error('No se pudo insertar la fila.');
      }
      return inserted;
    });

    return { affectedRows };
  } catch (error) {
    throw translateSqliteError(error);
  }
}

/**
 * Elimina una o varias filas en una única transacción.
 * Si alguna clave ya no existe, no se elimina ninguna fila.
 */
export function deleteRows(
  driver: DatabaseDriver,
  objects: DatabaseObjectInfo[],
  readOnly: boolean,
  request: DeleteRowsRequest,
): MutationOutcome {
  try {
    const { object, identity } = requireEditableObject(objects, request.objectName, readOnly);

    if (!Array.isArray(request.rowKeys) || request.rowKeys.length === 0) {
      throw new Error('Selecciona al menos una fila para eliminar.');
    }
    if (request.rowKeys.length > MAX_ROWS_PER_DELETE) {
      throw new Error(
        `Demasiadas filas en una sola operación (máximo ${MAX_ROWS_PER_DELETE.toLocaleString('es-ES')}).`,
      );
    }

    // Se validan todas las claves antes de abrir la transacción.
    const conditions = request.rowKeys.map((rowKey) =>
      buildRowCondition(identity, rowKey, object.name),
    );
    const table = quoteIdentifier(object.name);

    const affectedRows = driver.writeTransaction((tx) => {
      let total = 0;
      for (const condition of conditions) {
        const deleted = tx.run(`DELETE FROM ${table} WHERE ${condition.sql}`, condition.params);
        if (deleted === 0) {
          throw new Error(
            'Una de las filas seleccionadas ya no existe o cambió; no se eliminó ninguna fila.',
          );
        }
        if (deleted > 1) {
          throw new Error(
            'Una clave de fila ha coincidido con más de una fila; no se eliminó ninguna fila.',
          );
        }
        total += deleted;
      }
      return total;
    });

    return { affectedRows };
  } catch (error) {
    throw translateSqliteError(error);
  }
}
