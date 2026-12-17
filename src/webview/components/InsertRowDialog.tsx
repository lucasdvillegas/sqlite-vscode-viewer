import { useMemo, useState, type FormEvent } from 'react';
import {
  MAX_CELL_VALUE_LENGTH,
  type ColumnInfo,
  type DatabaseObjectInfo,
  type InsertColumnValue,
} from '../../protocol';
import { CloseIcon } from '../icons';

type FieldMode = 'default' | 'value' | 'null';

interface FieldState {
  mode: FieldMode;
  value: string;
}

interface InsertRowDialogProps {
  object: DatabaseObjectInfo;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (values: InsertColumnValue[]) => void;
}

function isSingleIntegerPrimaryKey(column: ColumnInfo, object: DatabaseObjectInfo): boolean {
  return (
    column.primaryKey &&
    !object.withoutRowid &&
    object.columns.filter((candidate) => candidate.primaryKey).length === 1 &&
    /INT/i.test(column.type)
  );
}

function canOmitByDefault(column: ColumnInfo, object: DatabaseObjectInfo): boolean {
  return column.defaultValue !== null || !column.notNull || isSingleIntegerPrimaryKey(column, object);
}

function defaultHint(column: ColumnInfo, object: DatabaseObjectInfo): string {
  if (column.defaultValue !== null) {
    return `Por defecto: ${column.defaultValue}`;
  }
  if (isSingleIntegerPrimaryKey(column, object)) {
    return 'Se genera automáticamente';
  }
  if (!column.notNull) {
    return 'Quedará NULL';
  }
  return 'Sin valor por defecto';
}

export function InsertRowDialog({ object, busy, error, onCancel, onSubmit }: InsertRowDialogProps) {
  const columns = useMemo(() => object.columns.filter((column) => !column.generated), [object]);

  const [fields, setFields] = useState<Record<string, FieldState>>(() =>
    Object.fromEntries(
      columns.map((column) => [
        column.name,
        {
          mode: canOmitByDefault(column, object) ? 'default' : 'value',
          value: '',
        } satisfies FieldState,
      ]),
    ),
  );

  const [focusTarget, setFocusTarget] = useState<string | null>(
    () => columns.find((column) => !canOmitByDefault(column, object))?.name ?? null,
  );

  const setField = (name: string, patch: Partial<FieldState>) => {
    setFields((previous) => ({ ...previous, [name]: { ...previous[name], ...patch } }));
    if (patch.mode === 'value') {
      setFocusTarget(name);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    const values: InsertColumnValue[] = [];
    for (const column of columns) {
      const field = fields[column.name];
      if (field.mode === 'value') {
        values.push({ column: column.name, value: field.value });
      } else if (field.mode === 'null') {
        values.push({ column: column.name, value: null });
      }
    }
    onSubmit(values);
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onCancel();
        }
      }}
    >
      <form
        className="modal insert-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="insert-dialog-title"
        onSubmit={handleSubmit}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      >
        <div className="modal-header">
          <div className="modal-heading">
            <h2 id="insert-dialog-title" className="modal-title">
              Insertar fila
            </h2>
            <p className="modal-subtitle">
              Tabla <code>{object.name}</code>
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onCancel}
            disabled={busy}
            aria-label="Cerrar"
          >
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="modal-body">
          <p className="modal-note">
            Las columnas en «Por defecto» se omiten en el INSERT para que SQLite aplique su valor
            por defecto, su rowid automático o NULL. El cambio queda en memoria hasta que guardes.
          </p>

          {columns.length === 0 ? (
            <div className="empty-card">
              Esta tabla no tiene columnas insertables; se ejecutará{' '}
              <code>INSERT INTO ... DEFAULT VALUES</code>.
            </div>
          ) : (
            <div className="insert-fields">
              {columns.map((column) => {
                const field = fields[column.name];
                return (
                  <div className="insert-field" key={column.name}>
                    <div className="insert-field-label">
                      <span className="insert-column-name" title={column.name}>
                        {column.name}
                      </span>
                      <div className="insert-column-meta">
                        {column.type && <code className="type-code">{column.type}</code>}
                        {column.primaryKey && <span className="pk-badge">PK</span>}
                        {column.notNull && <span className="notnull-badge">NOT NULL</span>}
                      </div>
                    </div>
                    <div className="insert-field-controls">
                      <select
                        className="select-input insert-mode-select"
                        value={field.mode}
                        onChange={(event) =>
                          setField(column.name, { mode: event.target.value as FieldMode })
                        }
                        disabled={busy}
                        aria-label={`Modo de valor para ${column.name}`}
                      >
                        <option value="default">Por defecto</option>
                        <option value="value">Valor</option>
                        <option value="null">NULL</option>
                      </select>
                      {field.mode === 'value' ? (
                        <input
                          type="text"
                          className="text-input insert-value-input"
                          value={field.value}
                          onChange={(event) => setField(column.name, { value: event.target.value })}
                          maxLength={MAX_CELL_VALUE_LENGTH}
                          autoFocus={focusTarget === column.name}
                          autoComplete="off"
                          spellCheck={false}
                          placeholder={`Valor para ${column.name}`}
                          aria-label={`Valor para ${column.name}`}
                          disabled={busy}
                        />
                      ) : (
                        <span className="field-hint">
                          {field.mode === 'null'
                            ? 'Se insertará NULL explícitamente'
                            : defaultHint(column, object)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {error && (
            <div className="modal-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="secondary-button" onClick={onCancel} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="primary-button" disabled={busy}>
            {busy ? 'Insertando…' : 'Insertar fila'}
          </button>
        </div>
      </form>
    </div>
  );
}
