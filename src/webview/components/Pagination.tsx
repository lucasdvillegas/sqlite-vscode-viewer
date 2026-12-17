import { PAGE_SIZE_OPTIONS, type TablePageData } from '../../protocol';
import { formatNumber } from '../format';
import { ChevronLeftIcon, ChevronRightIcon } from '../icons';

interface PaginationProps {
  data: TablePageData;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

export function Pagination({ data, pageSize, onPageChange, onPageSizeChange }: PaginationProps) {
  const isFirstPage = data.page <= 0;
  const isLastPage = data.page >= data.totalPages - 1;

  return (
    <footer className="pagination">
      <div className="pagination-info">
        <span>
          {formatNumber(data.totalRows)} {data.totalRows === 1 ? 'fila' : 'filas'}
        </span>
        <span className="pagination-separator">·</span>
        <span>
          Página {formatNumber(data.page + 1)} de {formatNumber(data.totalPages)}
        </span>
        <span className="pagination-separator">·</span>
        <span>{data.durationMs.toLocaleString('es-ES')} ms</span>
      </div>

      <div className="pagination-controls">
        <label className="page-size-label">
          <span>Filas</span>
          <select
            className="select-input"
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            aria-label="Filas por página"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className="secondary-button"
          onClick={() => onPageChange(data.page - 1)}
          disabled={isFirstPage}
          aria-label="Página anterior"
        >
          <ChevronLeftIcon size={13} />
          Anterior
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() => onPageChange(data.page + 1)}
          disabled={isLastPage}
          aria-label="Página siguiente"
        >
          Siguiente
          <ChevronRightIcon size={13} />
        </button>
      </div>
    </footer>
  );
}
