import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { MAX_CELL_VALUE_LENGTH, type CellValue, type SortSpec } from '../../protocol';
import { CellValueView } from './CellValueView';

type GridRow = CellValue[];

interface EditingState {
  rowIndex: number;
  columnIndex: number;
  draft: string;
  initialKind: CellValue['kind'];
  initialText: string;
}

interface DataGridProps {
  columns: string[];
  rows: CellValue[][];
  sort?: SortSpec | null;
  onToggleSort?: (column: string) => void;
  /** Índice (base 0) de la primera fila mostrada, para numerar filas. */
  startIndex?: number;
  emptyMessage?: string;
  selectedRows?: ReadonlySet<number>;
  onToggleRow?: (rowIndex: number) => void;
  onToggleAllRows?: () => void;
  selectionDisabled?: boolean;
  editable?: boolean;
  canEditColumn?: (columnIndex: number) => boolean;
  onCellSave?: (rowIndex: number, columnIndex: number, value: string | null) => void;
}

function cellClassName(value: CellValue): string | undefined {
  if (value.kind === 'number') {
    return 'cell-number';
  }
  if (value.kind === 'blob') {
    return 'cell-blob-container';
  }
  return undefined;
}

function draftOf(value: CellValue): string {
  if (value.kind === 'text') {
    return value.value;
  }
  if (value.kind === 'number') {
    return value.display;
  }
  return '';
}

/**
 * Un valor es editable en línea si no es un BLOB y, en el caso de texto, no
 * viene truncado desde el Host (editar un texto truncado perdería el resto).
 */
function isInlineEditableValue(value: CellValue): boolean {
  if (value.kind === 'blob') {
    return false;
  }
  if (value.kind === 'text' && value.truncated) {
    return false;
  }
  return true;
}

export function DataGrid({
  columns,
  rows,
  sort = null,
  onToggleSort,
  startIndex = 0,
  emptyMessage = 'Sin filas',
  selectedRows,
  onToggleRow,
  onToggleAllRows,
  selectionDisabled = false,
  editable = false,
  canEditColumn,
  onCellSave,
}: DataGridProps) {
  const [editing, setEditing] = useState<EditingState | null>(null);
  const editingRef = useRef<EditingState | null>(null);

  const tableColumns = useMemo<ColumnDef<GridRow>[]>(
    () =>
      columns.map((name, index) => ({
        id: `col-${index}`,
        header: name,
        accessorFn: (row) => row[index],
        cell: (info) => <CellValueView value={info.getValue() as CellValue} />,
      })),
    [columns],
  );

  const table = useReactTable({
    data: rows,
    columns: tableColumns,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
  });

  const updateEditing = (next: EditingState | null) => {
    editingRef.current = next;
    setEditing(next);
  };

  const startEdit = (rowIndex: number, columnIndex: number, value: CellValue) => {
    if (!editable || !onCellSave || !isInlineEditableValue(value) || !(canEditColumn?.(columnIndex) ?? true)) {
      return;
    }
    const draft = draftOf(value);
    updateEditing({
      rowIndex,
      columnIndex,
      draft,
      initialKind: value.kind,
      initialText: draft,
    });
  };

  const cancelEdit = () => {
    updateEditing(null);
  };

  const finishEdit = (override?: string | null) => {
    const current = editingRef.current;
    if (!current) {
      return;
    }
    // Se limpia la referencia antes de notificar para evitar dobles commits por blur/click.
    updateEditing(null);

    const nextValue: string | null = override === undefined ? current.draft : override;

    // Si el valor no cambió realmente, no se envía ninguna mutación al Host.
    if (nextValue === null) {
      if (current.initialKind === 'null') {
        return;
      }
    } else if (current.initialKind !== 'null' && nextValue === current.initialText) {
      return;
    }

    onCellSave?.(current.rowIndex, current.columnIndex, nextValue);
  };

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      finishEdit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelEdit();
    } else if (event.altKey && event.key.toLowerCase() === 'n') {
      event.preventDefault();
      finishEdit(null);
    }
  };

  if (columns.length === 0) {
    return <div className="center-state">{emptyMessage}</div>;
  }

  const showSelection = Boolean(selectedRows && onToggleRow && onToggleAllRows);
  const selectedCount = selectedRows?.size ?? 0;
  const allSelected = showSelection && rows.length > 0 && selectedCount === rows.length;
  const someSelected = showSelection && selectedCount > 0 && selectedCount < rows.length;

  return (
    <table className="data-grid">
      <thead>
        {table.getHeaderGroups().map((headerGroup) => (
          <tr key={headerGroup.id}>
            <th className="row-index-header" scope="col">
              {showSelection ? (
                <div className="row-index-inner">
                  <input
                    type="checkbox"
                    className="row-checkbox"
                    checked={allSelected}
                    ref={(element) => {
                      if (element) {
                        element.indeterminate = someSelected;
                      }
                    }}
                    onChange={() => onToggleAllRows?.()}
                    disabled={selectionDisabled || rows.length === 0}
                    aria-label="Seleccionar todas las filas de esta página"
                    title="Seleccionar todas las filas de esta página"
                  />
                  <span aria-hidden="true">#</span>
                </div>
              ) : (
                '#'
              )}
            </th>
            {headerGroup.headers.map((header, index) => {
              const columnName = columns[index] ?? header.column.id;
              const isSorted = sort?.column === columnName;
              const indicator = isSorted ? (sort?.direction === 'asc' ? '▲' : '▼') : '↕';
              const ariaSort = isSorted
                ? sort?.direction === 'asc'
                  ? 'ascending'
                  : 'descending'
                : 'none';
              return (
                <th key={header.id} scope="col" aria-sort={ariaSort}>
                  {onToggleSort ? (
                    <button
                      type="button"
                      className="sort-button"
                      onClick={() => onToggleSort(columnName)}
                      title={`Ordenar por "${columnName}"`}
                    >
                      <span className="column-name">
                        {flexRender(header.column.columnDef.header, header.getContext())}
                      </span>
                      <span className={`sort-indicator${isSorted ? ' active' : ''}`} aria-hidden="true">
                        {indicator}
                      </span>
                    </button>
                  ) : (
                    <span className="column-name">
                      {flexRender(header.column.columnDef.header, header.getContext())}
                    </span>
                  )}
                </th>
              );
            })}
          </tr>
        ))}
      </thead>
      <tbody>
        {table.getRowModel().rows.length === 0 ? (
          <tr>
            <td className="empty-row" colSpan={columns.length + 1}>
              {emptyMessage}
            </td>
          </tr>
        ) : (
          table.getRowModel().rows.map((row, rowIndex) => (
            <tr key={row.id} className="data-row">
              <td className="row-index">
                {showSelection ? (
                  <div className="row-index-inner">
                    <input
                      type="checkbox"
                      className="row-checkbox"
                      checked={selectedRows?.has(rowIndex) ?? false}
                      onChange={() => onToggleRow?.(rowIndex)}
                      disabled={selectionDisabled}
                      aria-label={`Seleccionar fila ${startIndex + rowIndex + 1}`}
                    />
                    <span>{startIndex + rowIndex + 1}</span>
                  </div>
                ) : (
                  startIndex + rowIndex + 1
                )}
              </td>
              {row.getVisibleCells().map((cell) => {
                const columnIndex = Number(cell.column.id.slice(4));
                const value = cell.getValue() as CellValue;
                const isEditingCell =
                  editing !== null &&
                  editing.rowIndex === rowIndex &&
                  editing.columnIndex === columnIndex;
                const canEditValue =
                  editable &&
                  onCellSave !== undefined &&
                  isInlineEditableValue(value) &&
                  (canEditColumn?.(columnIndex) ?? true);

                return (
                  <td
                    key={cell.id}
                    className={[
                      cellClassName(value),
                      canEditValue && !isEditingCell ? 'cell-editable' : '',
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined}
                    onDoubleClick={
                      canEditValue && !isEditingCell
                        ? () => startEdit(rowIndex, columnIndex, value)
                        : undefined
                    }
                  >
                    {isEditingCell ? (
                      <div className="cell-editor-wrap">
                        <input
                          type="text"
                          className="cell-editor"
                          value={editing.draft}
                          maxLength={MAX_CELL_VALUE_LENGTH}
                          autoFocus
                          spellCheck={false}
                          autoComplete="off"
                          placeholder={editing.initialKind === 'null' ? 'NULL — Enter para cadena vacía, Esc para cancelar' : 'Valor'}
                          aria-label={`Editar valor de ${columns[columnIndex] ?? 'columna'}`}
                          onFocus={(event) => event.currentTarget.select()}
                          onChange={(event) => {
                            const current = editingRef.current;
                            if (current) {
                              updateEditing({ ...current, draft: event.target.value });
                            }
                          }}
                          onKeyDown={handleEditorKeyDown}
                          onBlur={() => finishEdit()}
                        />
                        <button
                          type="button"
                          className="cell-editor-null"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => finishEdit(null)}
                          title="Establecer NULL (Alt+N)"
                          aria-label="Establecer NULL"
                        >
                          NULL
                        </button>
                      </div>
                    ) : (
                      flexRender(cell.column.columnDef.cell, cell.getContext())
                    )}
                  </td>
                );
              })}
            </tr>
          ))
        )}
      </tbody>
    </table>
  );
}
