import type { KeyboardEvent } from 'react';
import type { ResultSetData } from '../../protocol';
import { formatNumber } from '../format';
import { ErrorIcon, PlayIcon } from '../icons';
import { DataGrid } from './DataGrid';

export type SqlState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: ResultSetData }
  | { status: 'error'; error: string };

interface SqlViewProps {
  sql: string;
  onSqlChange: (value: string) => void;
  onRun: () => void;
  state: SqlState;
  enabled: boolean;
}

export function SqlView({ sql, onSqlChange, onRun, state, enabled }: SqlViewProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      onRun();
    }
  };

  return (
    <div className="sql-view">
      <div className="sql-editor-panel">
        <div className="sql-toolbar">
          <button
            type="button"
            className="primary-button"
            onClick={onRun}
            disabled={!enabled}
            title="Ejecutar consulta (Ctrl+Enter)"
          >
            <PlayIcon size={12} />
            {state.status === 'loading' ? 'Ejecutando…' : 'Ejecutar'}
          </button>
          <span className="sql-hint">Ctrl+Enter para ejecutar · Solo lectura</span>
        </div>
        <textarea
          className="sql-textarea"
          value={sql}
          onChange={(event) => onSqlChange(event.target.value)}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          placeholder="SELECT * FROM ..."
          aria-label="Consulta SQL"
        />
      </div>

      <div className="sql-results">
        {state.status === 'idle' && (
          <div className="center-state">
            <p>Los resultados aparecerán aquí.</p>
            <p className="subtle">
              Si escribes varias sentencias, se muestra el resultado de la última.
            </p>
          </div>
        )}

        {state.status === 'loading' && (
          <div className="center-state">
            <span className="spinner" aria-hidden="true" />
            <p>Ejecutando consulta…</p>
          </div>
        )}

        {state.status === 'error' && (
          <div className="sql-error" role="alert">
            <ErrorIcon size={16} />
            <span>{state.error}</span>
          </div>
        )}

        {state.status === 'ready' && (
          <>
            <div className="sql-result-status">
              {state.data.columns.length === 0 ? (
                <span>La consulta no devolvió un conjunto de resultados.</span>
              ) : (
                <span>
                  {state.data.truncated
                    ? `Mostrando ${formatNumber(state.data.rows.length)} de ${formatNumber(state.data.rowCount)} filas`
                    : `${formatNumber(state.data.rowCount)} ${state.data.rowCount === 1 ? 'fila' : 'filas'}`}
                </span>
              )}
              <span className="pagination-separator">·</span>
              <span>{state.data.durationMs.toLocaleString('es-ES')} ms</span>
            </div>
            {state.data.columns.length > 0 && (
              <div className="sql-grid-scroll">
                <DataGrid
                  columns={state.data.columns}
                  rows={state.data.rows}
                  emptyMessage="La consulta no devolvió filas."
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
