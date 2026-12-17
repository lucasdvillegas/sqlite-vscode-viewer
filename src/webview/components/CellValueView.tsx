import type { CellValue } from '../../protocol';
import { formatBytes } from '../format';

export function CellValueView({ value }: { value: CellValue }) {
  switch (value.kind) {
    case 'null':
      return (
        <span className="cell-null" title="NULL">
          NULL
        </span>
      );

    case 'number':
      return <span className="cell-number-value">{value.display}</span>;

    case 'text': {
      if (value.value.length === 0) {
        return (
          <span className="cell-empty" title="Cadena vacía">
            &quot;&quot;
          </span>
        );
      }
      return (
        <span
          className="cell-text"
          title={value.truncated ? `${value.value}\n… (texto truncado)` : value.value}
        >
          {value.value}
        </span>
      );
    }

    case 'blob':
      return (
        <span
          className="cell-blob"
          title={`BLOB de ${value.size.toLocaleString('es-ES')} bytes\nHex: ${value.preview}${value.size > 16 ? '…' : ''}`}
        >
          BLOB · {formatBytes(value.size)}
        </span>
      );
  }
}
