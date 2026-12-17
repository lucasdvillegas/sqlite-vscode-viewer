import type { DatabaseObjectInfo } from '../../protocol';
import { formatNumber } from '../format';

function primaryKeyLabel(order: number): string {
  if (order <= 0) {
    return '—';
  }
  return order > 1 ? `PK ${order}` : 'PK';
}

export function StructureView({ object }: { object: DatabaseObjectInfo }) {
  return (
    <div className="structure-view">
      <div className="structure-heading">
        <h2>
          Columnas <span className="count-pill">{object.columns.length}</span>
        </h2>
        <div className="structure-badges">
          {object.kind === 'view' && <span className="meta-badge">Vista</span>}
          {object.kind === 'table' && object.withoutRowid && (
            <span className="meta-badge">WITHOUT ROWID</span>
          )}
          {object.kind === 'table' && object.strict && <span className="meta-badge">STRICT</span>}
        </div>
      </div>

      {object.columns.length === 0 ? (
        <div className="empty-card">
          Esta {object.kind === 'view' ? 'vista' : 'tabla'} no tiene columnas visibles.
        </div>
      ) : (
        <div className="structure-table-wrap">
          <table className="structure-table">
            <thead>
              <tr>
                <th scope="col" className="structure-number">
                  #
                </th>
                <th scope="col">Nombre</th>
                <th scope="col">Tipo</th>
                <th scope="col">NOT NULL</th>
                <th scope="col">Clave primaria</th>
                <th scope="col">Por defecto</th>
              </tr>
            </thead>
            <tbody>
              {object.columns.map((column, index) => (
                <tr key={`${column.name}-${index}`}>
                  <td className="structure-number">{index + 1}</td>
                  <td className="structure-name">{column.name}</td>
                  <td>
                    {column.type ? (
                      <code className="type-code">{column.type}</code>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    {column.notNull ? (
                      <span className="flag-yes">Sí</span>
                    ) : (
                      <span className="muted">No</span>
                    )}
                  </td>
                  <td>
                    {column.primaryKey ? (
                      <span className="pk-badge">{primaryKeyLabel(column.primaryKeyOrder)}</span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    {column.defaultValue !== null ? (
                      <code className="default-code">{column.defaultValue}</code>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="structure-summary">
        {formatNumber(object.columns.length)}{' '}
        {object.columns.length === 1 ? 'columna' : 'columnas'} en total
        {object.columns.some((column) => column.primaryKey)
          ? ` · Clave primaria: ${object.columns
              .filter((column) => column.primaryKey)
              .sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder)
              .map((column) => column.name)
              .join(', ')}`
          : ' · Sin clave primaria declarada'}
      </p>

      <h2 className="structure-sql-title">SQL de creación</h2>
      <pre className="sql-definition">
        <code>{object.sql ?? '-- Sin definición SQL disponible'}</code>
      </pre>
    </div>
  );
}
