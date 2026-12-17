import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZE_OPTIONS,
  type DatabaseInfo,
  type DatabaseObjectInfo,
  type EditorTab,
  type HostToWebviewMessage,
  type InsertColumnValue,
  type RowKey,
  type SortSpec,
  type TablePageData,
  type WebviewToHostMessage,
} from '../protocol';
import { isObjectEditable } from '../rowIdentity';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DataGrid } from './components/DataGrid';
import { InsertRowDialog } from './components/InsertRowDialog';
import { Pagination } from './components/Pagination';
import { SqlView, type SqlState } from './components/SqlView';
import { StructureView } from './components/StructureView';
import { formatBytes, formatNumber } from './format';
import {
  CloseIcon,
  DatabaseIcon,
  DiscardIcon,
  ErrorIcon,
  PlusIcon,
  RefreshIcon,
  SaveIcon,
  SuccessIcon,
  TableIcon,
  TrashIcon,
  UndoIcon,
  RedoIcon,
  ViewIcon,
  WarningIcon,
} from './icons';
import { getVsCodeApi } from './vscodeApi';

const EMPTY_OBJECTS: DatabaseObjectInfo[] = [];

const DEFAULT_SQL = `SELECT name, type, sql
FROM sqlite_master
WHERE type IN ('table', 'view')
  AND name NOT LIKE 'sqlite_%'
ORDER BY type, name;`;

interface PersistedState {
  selectedObject: string | null;
  activeTab: EditorTab;
  page: number;
  pageSize: number;
  sort: SortSpec | null;
  sqlText: string;
}

type TableState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: TablePageData }
  | { status: 'error'; error: string };

interface OpenErrorInfo {
  fileName: string;
  uri: string;
  message: string;
}

interface ToastInfo {
  kind: 'success' | 'error';
  message: string;
}

interface DiscardConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  toastMessage: string;
}

function isAllowedPageSize(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    (PAGE_SIZE_OPTIONS as readonly number[]).includes(value)
  );
}

function loadPersistedState(): PersistedState {
  const fallback: PersistedState = {
    selectedObject: null,
    activeTab: 'data',
    page: 0,
    pageSize: DEFAULT_PAGE_SIZE,
    sort: null,
    sqlText: DEFAULT_SQL,
  };

  const raw = getVsCodeApi().getState();
  if (typeof raw !== 'object' || raw === null) {
    return fallback;
  }

  const saved = raw as Partial<PersistedState>;
  const activeTab: EditorTab =
    saved.activeTab === 'structure' || saved.activeTab === 'sql' ? saved.activeTab : 'data';
  const sort =
    saved.sort &&
    typeof saved.sort === 'object' &&
    typeof saved.sort.column === 'string' &&
    (saved.sort.direction === 'asc' || saved.sort.direction === 'desc')
      ? { column: saved.sort.column, direction: saved.sort.direction }
      : null;

  return {
    selectedObject: typeof saved.selectedObject === 'string' ? saved.selectedObject : null,
    activeTab,
    page: typeof saved.page === 'number' && Number.isInteger(saved.page) && saved.page >= 0 ? saved.page : 0,
    pageSize: isAllowedPageSize(saved.pageSize) ? saved.pageSize : DEFAULT_PAGE_SIZE,
    sort,
    sqlText: typeof saved.sqlText === 'string' ? saved.sqlText : DEFAULT_SQL,
  };
}

interface ObjectListProps {
  objects: DatabaseObjectInfo[];
  selectedName: string | null;
  onSelect: (name: string) => void;
}

function ObjectList({ objects, selectedName, onSelect }: ObjectListProps) {
  return (
    <>
      {objects.map((object) => {
        const isSelected = object.name === selectedName;
        return (
          <button
            key={`${object.kind}:${object.name}`}
            type="button"
            className={`object-item${isSelected ? ' active' : ''}`}
            onClick={() => onSelect(object.name)}
            title={object.name}
            aria-current={isSelected ? 'true' : undefined}
          >
            {object.kind === 'table' ? <TableIcon size={13} /> : <ViewIcon size={13} />}
            <span className="object-item-name">{object.name}</span>
          </button>
        );
      })}
    </>
  );
}

export function App() {
  const [restored] = useState<PersistedState>(() => loadPersistedState());

  const [database, setDatabase] = useState<DatabaseInfo | null>(null);
  const [openError, setOpenError] = useState<OpenErrorInfo | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selectedName, setSelectedName] = useState<string | null>(restored.selectedObject);
  const [activeTab, setActiveTab] = useState<EditorTab>(restored.activeTab);
  const [page, setPage] = useState(restored.page);
  const [pageSize, setPageSize] = useState(restored.pageSize);
  const [sort, setSort] = useState<SortSpec | null>(restored.sort);
  const [tableState, setTableState] = useState<TableState>({ status: 'idle' });
  const [sqlText, setSqlText] = useState(restored.sqlText);
  const [sqlState, setSqlState] = useState<SqlState>({ status: 'idle' });
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [tableReloadToken, setTableReloadToken] = useState(0);
  const [selectedRows, setSelectedRows] = useState<ReadonlySet<number>>(() => new Set());
  const [insertDialogOpen, setInsertDialogOpen] = useState(false);
  const [insertError, setInsertError] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState<DiscardConfirmState | null>(null);
  const [toast, setToast] = useState<ToastInfo | null>(null);

  const readySentRef = useRef(false);
  const tableRequestRef = useRef(0);
  const sqlRequestRef = useRef(0);
  const mutationRequestRef = useRef(0);
  const pendingRevertToastRef = useRef<string | null>(null);

  const post = useCallback((message: WebviewToHostMessage) => {
    getVsCodeApi().postMessage(message);
  }, []);

  const showToast = useCallback((kind: ToastInfo['kind'], message: string) => {
    setToast({ kind, message });
  }, []);

  const objects = database?.objects ?? EMPTY_OBJECTS;
  const tables = useMemo(() => objects.filter((object) => object.kind === 'table'), [objects]);
  const views = useMemo(() => objects.filter((object) => object.kind === 'view'), [objects]);
  const selectedObject = useMemo(
    () => objects.find((object) => object.name === selectedName) ?? null,
    [objects, selectedName],
  );
  const hasDatabase = database !== null;
  const tableEditable =
    database !== null && selectedObject !== null && isObjectEditable(database, selectedObject);

  // Avisa al Extension Host de que la Webview está lista para recibir el esquema.
  useEffect(() => {
    if (readySentRef.current) {
      return;
    }
    readySentRef.current = true;
    post({ type: 'ready' });
  }, [post]);

  // Persiste la selección y preferencias de UI para cuando VS Code recree la Webview.
  useEffect(() => {
    getVsCodeApi().setState({
      selectedObject: selectedName,
      activeTab,
      page,
      pageSize,
      sort,
      sqlText,
    } satisfies PersistedState);
  }, [selectedName, activeTab, page, pageSize, sort, sqlText]);

  // Auto-cierre de toasts.
  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), toast.kind === 'error' ? 7000 : 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Mensajes del Extension Host.
  useEffect(() => {
    const handleMessage = (event: MessageEvent<HostToWebviewMessage>) => {
      const message = event.data;
      if (!message || typeof message !== 'object') {
        return;
      }

      switch (message.type) {
        case 'init': {
          tableRequestRef.current += 1;
          sqlRequestRef.current += 1;
          mutationRequestRef.current += 1;
          setDatabase(message.database);
          setOpenError(null);
          setDirty(message.dirty);
          setGlobalError(null);
          setRefreshing(false);
          setSaving(false);
          setMutating(false);
          setTableState({ status: 'idle' });
          setSqlState({ status: 'idle' });
          setSelectedRows(new Set());
          setInsertDialogOpen(false);
          setInsertError(null);
          setDeleteDialogOpen(false);
          setDeleteError(null);
          setConfirmDiscard(null);

          if (message.reason === 'refresh') {
            setPage(0);
            setSort(null);
          }

          setSelectedName((previous) => {
            if (previous && message.database.objects.some((object) => object.name === previous)) {
              return previous;
            }
            return message.database.objects[0]?.name ?? null;
          });
          break;
        }

        case 'openError': {
          tableRequestRef.current += 1;
          sqlRequestRef.current += 1;
          mutationRequestRef.current += 1;
          setDatabase(null);
          setOpenError({
            fileName: message.fileName,
            uri: message.uri,
            message: message.message,
          });
          setDirty(false);
          setGlobalError(null);
          setRefreshing(false);
          setSaving(false);
          setMutating(false);
          setTableState({ status: 'idle' });
          setSqlState({ status: 'idle' });
          setSelectedRows(new Set());
          setInsertDialogOpen(false);
          setInsertError(null);
          setDeleteDialogOpen(false);
          setDeleteError(null);
          setConfirmDiscard(null);
          break;
        }

        case 'tableData': {
          if (message.requestId !== tableRequestRef.current) {
            return;
          }
          if (message.data) {
            const data = message.data;
            setTableState({ status: 'ready', data });
            setPage((previous) => (previous === data.page ? previous : data.page));
          } else {
            setTableState({
              status: 'error',
              error: message.error ?? 'No se pudieron cargar los datos.',
            });
          }
          break;
        }

        case 'sqlResult': {
          if (message.requestId !== sqlRequestRef.current) {
            return;
          }
          if (message.data) {
            setSqlState({ status: 'ready', data: message.data });
          } else {
            setSqlState({
              status: 'error',
              error: message.error ?? 'No se pudo ejecutar la consulta.',
            });
          }
          break;
        }

        case 'mutationResult': {
          if (message.requestId !== mutationRequestRef.current) {
            return;
          }
          setMutating(false);
          setDirty(message.dirty);

          if (message.error) {
            showToast('error', message.error);
            if (message.action === 'insertRow') {
              setInsertError(message.error);
            } else if (message.action === 'deleteRows') {
              setDeleteError(message.error);
            }
            break;
          }

          const affected = message.data?.affectedRows ?? 0;
          setSqlState({ status: 'idle' });

          if (message.action === 'updateCell') {
            setSelectedRows(new Set());
            setTableReloadToken((token) => token + 1);
            showToast('success', 'Celda actualizada.');
          } else if (message.action === 'insertRow') {
            setInsertDialogOpen(false);
            setInsertError(null);
            setSelectedRows(new Set());
            // Limpiar el orden y saltar a la última página suele revelar la fila recién insertada.
            setSort(null);
            setPage(Number.MAX_SAFE_INTEGER);
            setTableReloadToken((token) => token + 1);
            showToast('success', 'Fila insertada.');
          } else {
            setDeleteDialogOpen(false);
            setDeleteError(null);
            setSelectedRows(new Set());
            setTableReloadToken((token) => token + 1);
            showToast(
              'success',
              `${formatNumber(affected)} ${affected === 1 ? 'fila eliminada' : 'filas eliminadas'}.`,
            );
          }
          break;
        }

        case 'stateChanged': {
          if (message.reason === 'save' || message.reason === 'saveAs') {
            // Solo cambian metadatos (tamaño del archivo, nombre tras Guardar como).
            setDatabase(message.database);
            setDirty(message.dirty);
            setSaving(false);
            setRefreshing(false);
            setGlobalError(null);
            break;
          }

          // undo, redo o revert: cambió el contenido de la base de datos en memoria.
          tableRequestRef.current += 1;
          sqlRequestRef.current += 1;
          mutationRequestRef.current += 1;
          setDatabase(message.database);
          setDirty(message.dirty);
          setOpenError(null);
          setGlobalError(null);
          setRefreshing(false);
          setSaving(false);
          setMutating(false);
          setTableState({ status: 'idle' });
          setSqlState({ status: 'idle' });
          setSelectedRows(new Set());
          setInsertDialogOpen(false);
          setInsertError(null);
          setDeleteDialogOpen(false);
          setDeleteError(null);
          setConfirmDiscard(null);

          if (message.reason === 'revert') {
            setPage(0);
            setSort(null);
            setSelectedName((previous) => {
              if (previous && message.database.objects.some((object) => object.name === previous)) {
                return previous;
              }
              return message.database.objects[0]?.name ?? null;
            });
            showToast(
              'success',
              pendingRevertToastRef.current ?? 'El archivo se recargó desde disco.',
            );
            pendingRevertToastRef.current = null;
          } else {
            showToast('success', message.reason === 'undo' ? 'Cambio deshecho.' : 'Cambio rehecho.');
          }

          setTableReloadToken((token) => token + 1);
          break;
        }

        case 'globalError': {
          setGlobalError(message.message);
          setRefreshing(false);
          setSaving(false);
          setMutating(false);
          break;
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [showToast]);

  // Si el esquema cambió (o el estado persistido era de otra base), corrige la selección.
  useEffect(() => {
    if (!database) {
      return;
    }

    if (selectedName !== null && !database.objects.some((object) => object.name === selectedName)) {
      setSelectedName(database.objects[0]?.name ?? null);
      setPage(0);
      setSort(null);
      return;
    }

    if (!selectedObject && activeTab === 'structure') {
      setActiveTab('data');
      return;
    }

    if (selectedObject && sort && !selectedObject.columns.some((column) => column.name === sort.column)) {
      setSort(null);
      setPage(0);
    }
  }, [database, selectedName, selectedObject, activeTab, sort]);

  // Carga la página actual cada vez que cambia la tabla, página, tamaño, orden o tras una recarga.
  // No depende de `database` para que guardar metadatos no recargue la tabla innecesariamente.
  useEffect(() => {
    if (!hasDatabase || !selectedObject || activeTab !== 'data') {
      return;
    }

    const requestId = tableRequestRef.current + 1;
    tableRequestRef.current = requestId;
    setSelectedRows(new Set());
    setTableState({ status: 'loading' });
    post({
      type: 'loadTable',
      requestId,
      objectName: selectedObject.name,
      page,
      pageSize,
      sort,
    });
  }, [hasDatabase, selectedObject, activeTab, page, pageSize, sort, tableReloadToken, post]);

  const handleSelectObject = (name: string) => {
    setSelectedName(name);
    setSort(null);
    setPage(0);
    setActiveTab('data');
  };

  const handleToggleSort = (column: string) => {
    setSort((previous) => {
      if (!previous || previous.column !== column) {
        return { column, direction: 'asc' };
      }
      if (previous.direction === 'asc') {
        return { column, direction: 'desc' };
      }
      return null;
    });
    setPage(0);
  };

  const handlePageChange = (nextPage: number) => {
    if (tableState.status !== 'ready') {
      return;
    }
    const clamped = Math.min(Math.max(0, nextPage), tableState.data.totalPages - 1);
    setPage(clamped);
  };

  const handlePageSizeChange = (nextPageSize: number) => {
    setPageSize(nextPageSize);
    setPage(0);
  };

  // ---------------------------------------------------------------------------
  // Edición, guardado, descarte y deshacer
  // ---------------------------------------------------------------------------

  const beginMutation = (): number => {
    const requestId = mutationRequestRef.current + 1;
    mutationRequestRef.current = requestId;
    setMutating(true);
    setGlobalError(null);
    return requestId;
  };

  const handleCellSave = (rowIndex: number, columnIndex: number, value: string | null) => {
    const data = tableState.status === 'ready' ? tableState.data : null;
    if (mutating || !data || !selectedObject) {
      return;
    }
    const rowKey = data.rowKeys[rowIndex];
    const columnName = data.columns[columnIndex];
    if (!rowKey || !columnName) {
      showToast('error', 'No se pudo identificar la celda para editarla.');
      return;
    }
    const requestId = beginMutation();
    post({
      type: 'updateCell',
      requestId,
      objectName: data.objectName,
      column: columnName,
      rowKey,
      value,
    });
  };

  const handleInsertSubmit = (values: InsertColumnValue[]) => {
    if (mutating || !selectedObject) {
      return;
    }
    setInsertError(null);
    const requestId = beginMutation();
    post({ type: 'insertRow', requestId, objectName: selectedObject.name, values });
  };

  const handleConfirmDelete = () => {
    if (mutating || !selectedObject || tableState.status !== 'ready') {
      return;
    }
    const keys: RowKey[] = [];
    for (const rowIndex of [...selectedRows].sort((a, b) => a - b)) {
      const rowKey = tableState.data.rowKeys[rowIndex];
      if (rowKey) {
        keys.push(rowKey);
      }
    }
    if (keys.length === 0 || keys.length !== selectedRows.size) {
      setDeleteError('No se pudieron identificar todas las filas seleccionadas. Vuelve a seleccionarlas.');
      return;
    }
    setDeleteError(null);
    const requestId = beginMutation();
    post({ type: 'deleteRows', requestId, objectName: selectedObject.name, rowKeys: keys });
  };

  const handleToggleRow = useCallback((rowIndex: number) => {
    setSelectedRows((previous) => {
      const next = new Set(previous);
      if (next.has(rowIndex)) {
        next.delete(rowIndex);
      } else {
        next.add(rowIndex);
      }
      return next;
    });
  }, []);

  const handleToggleAllRows = useCallback(() => {
    if (tableState.status !== 'ready') {
      return;
    }
    const count = tableState.data.rows.length;
    setSelectedRows((previous) =>
      previous.size === count && count > 0
        ? new Set()
        : new Set(Array.from({ length: count }, (_, index) => index)),
    );
  }, [tableState]);

  const canEditColumn = useCallback(
    (columnIndex: number) => {
      if (!selectedObject) {
        return false;
      }
      const column = selectedObject.columns[columnIndex];
      return column !== undefined && !column.generated;
    },
    [selectedObject],
  );

  const requestSave = () => {
    if (!database || database.readOnly || !dirty || saving || mutating || refreshing) {
      return;
    }
    setSaving(true);
    setGlobalError(null);
    post({ type: 'save' });
  };

  const requestRevert = () => {
    if (refreshing || mutating) {
      return;
    }
    setRefreshing(true);
    setGlobalError(null);
    setConfirmDiscard(null);
    post({ type: 'revert' });
  };

  const handleDiscardClick = () => {
    if (!database || !dirty || mutating || refreshing) {
      return;
    }
    setConfirmDiscard({
      title: 'Descartar cambios',
      message:
        '¿Descartar todos los cambios sin guardar? Se volverá a cargar la última versión guardada del archivo y se perderán las ediciones en memoria.',
      confirmLabel: 'Descartar cambios',
      toastMessage: 'Cambios descartados. Se recargó la versión guardada del archivo.',
    });
  };

  const handleRefresh = () => {
    if (refreshing || mutating) {
      return;
    }
    if (openError) {
      setRefreshing(true);
      setGlobalError(null);
      post({ type: 'refresh' });
      return;
    }
    if (!database) {
      return;
    }
    if (dirty) {
      setConfirmDiscard({
        title: 'Recargar desde disco',
        message:
          'Hay cambios sin guardar. Si recargas el archivo desde disco, estos cambios se descartarán y volverás a la última versión guardada.',
        confirmLabel: 'Recargar y descartar',
        toastMessage: 'Archivo recargado desde disco. Se descartaron los cambios sin guardar.',
      });
      return;
    }
    setRefreshing(true);
    setGlobalError(null);
    post({ type: 'refresh' });
  };

  const requestUndo = () => {
    if (!database || database.readOnly || mutating || saving || refreshing) {
      return;
    }
    post({ type: 'undo' });
  };

  const requestRedo = () => {
    if (!database || database.readOnly || mutating || saving || refreshing) {
      return;
    }
    post({ type: 'redo' });
  };

  const runSql = useCallback(() => {
    if (!database || sqlState.status === 'loading') {
      return;
    }
    const requestId = sqlRequestRef.current + 1;
    sqlRequestRef.current = requestId;
    setSqlState({ status: 'loading' });
    post({ type: 'runSql', requestId, sql: sqlText });
  }, [database, post, sqlState.status, sqlText]);

  // Atajos de deshacer/rehacer cuando el foco no está en un campo de texto.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!database || database.readOnly || mutating || saving || refreshing) {
        return;
      }
      if (insertDialogOpen || deleteDialogOpen || confirmDiscard !== null) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        post({ type: event.shiftKey ? 'redo' : 'undo' });
      } else if (key === 'y' && !event.shiftKey) {
        event.preventDefault();
        post({ type: 'redo' });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [database, mutating, saving, refreshing, insertDialogOpen, deleteDialogOpen, confirmDiscard, post]);

  const rowCountLabel =
    activeTab === 'data' && tableState.status === 'ready'
      ? `${formatNumber(tableState.data.totalRows)} ${tableState.data.totalRows === 1 ? 'fila' : 'filas'}`
      : null;

  const readOnlyStripMessage =
    selectedObject?.kind === 'view'
      ? 'Las vistas son de solo lectura. Para modificar datos, edita la tabla de origen.'
      : selectedObject?.isVirtual
        ? 'Las tablas virtuales no se pueden editar desde esta vista.'
        : database?.readOnly
          ? 'La base de datos está abierta en modo solo lectura. Revisa los avisos superiores para saber el motivo.'
          : 'Esta tabla no se puede editar.';

  const editBusy = mutating || saving || refreshing;

  return (
    <div className="app">
      <header className="titlebar">
        <div className="brand">
          <DatabaseIcon size={16} />
          <span className="app-title">SQLite Studio</span>
        </div>

        {(database || openError) && (
          <div className="file-chip" title={database?.uri ?? openError?.uri}>
            <span className="file-chip-name">{database?.fileName ?? openError?.fileName}</span>
            {database && <span className="file-chip-size">{formatBytes(database.sizeBytes)}</span>}
          </div>
        )}

        {database && (
          <span
            className={database.readOnly ? 'readonly-badge' : 'editable-badge'}
            title={
              database.readOnly
                ? 'La base de datos está abierta en modo solo lectura.'
                : 'Puedes editar filas. Los cambios se escriben en el archivo al guardar (Ctrl+S).'
            }
          >
            <span className={database.readOnly ? 'readonly-dot' : 'editable-dot'} />
            {database.readOnly ? 'Solo lectura' : 'Editable'}
          </span>
        )}

        <div className="titlebar-spacer" />

        {database && (
          <span className="sqlite-version" title="Versión del motor SQLite">
            SQLite {database.sqliteVersion}
          </span>
        )}

        {dirty && database && !database.readOnly && (
          <>
            <span
              className="dirty-badge"
              title="Hay cambios en memoria que aún no se escriben en el archivo."
            >
              <span className="dirty-dot" />
              Sin guardar
            </span>
            <button
              type="button"
              className="primary-button titlebar-button"
              onClick={requestSave}
              disabled={saving || mutating || refreshing}
              title="Guardar cambios en el archivo (Ctrl+S)"
            >
              <SaveIcon size={13} />
              {saving ? 'Guardando…' : 'Guardar'}
            </button>
            <button
              type="button"
              className="secondary-button titlebar-button"
              onClick={handleDiscardClick}
              disabled={mutating || refreshing}
              title="Descartar los cambios y volver al archivo guardado"
            >
              <DiscardIcon size={13} />
              Descartar
            </button>
          </>
        )}

        <button
          type="button"
          className="secondary-button refresh-button"
          onClick={handleRefresh}
          disabled={((!database && !openError) || refreshing || mutating || saving)}
          title={
            openError
              ? 'Volver a intentar abrir el archivo'
              : 'Volver a leer el archivo desde disco'
          }
        >
          <RefreshIcon size={13} className={refreshing ? 'spin' : undefined} />
          {refreshing ? 'Recargando…' : openError ? 'Reintentar' : 'Recargar'}
        </button>
      </header>

      {(database && database.warnings.length > 0) || globalError ? (
        <div className="notices">
          {database?.warnings.map((warning, index) => (
            <div className="notice notice-warning" role="status" key={`${index}-${warning}`}>
              <WarningIcon size={14} />
              <span>{warning}</span>
            </div>
          ))}
          {globalError && (
            <div className="notice notice-error" role="alert">
              <ErrorIcon size={14} />
              <span className="notice-text">{globalError}</span>
              <button
                type="button"
                className="notice-close"
                onClick={() => setGlobalError(null)}
                aria-label="Cerrar aviso"
              >
                <CloseIcon size={12} />
              </button>
            </div>
          )}
        </div>
      ) : null}

      <div className="workspace">
        <aside className="sidebar" aria-label="Objetos de la base de datos">
          {openError ? (
            <div className="sidebar-empty">Archivo no válido</div>
          ) : database ? (
            <>
              <div className="sidebar-section-title">
                <span>Tablas</span>
                <span className="sidebar-count">{tables.length}</span>
              </div>
              {tables.length === 0 ? (
                <div className="sidebar-empty">Sin tablas</div>
              ) : (
                <ObjectList objects={tables} selectedName={selectedName} onSelect={handleSelectObject} />
              )}

              <div className="sidebar-section-title">
                <span>Vistas</span>
                <span className="sidebar-count">{views.length}</span>
              </div>
              {views.length === 0 ? (
                <div className="sidebar-empty">Sin vistas</div>
              ) : (
                <ObjectList objects={views} selectedName={selectedName} onSelect={handleSelectObject} />
              )}
            </>
          ) : (
            <div className="sidebar-empty">Cargando base de datos…</div>
          )}
        </aside>

        <main className="main">
          <div className="main-header">
            <div className="object-heading">
              {selectedObject ? (
                <>
                  {selectedObject.kind === 'table' ? <TableIcon size={15} /> : <ViewIcon size={15} />}
                  <h1 className="object-name" title={selectedObject.name}>
                    {selectedObject.name}
                  </h1>
                  <span className={`kind-badge kind-${selectedObject.kind}`}>
                    {selectedObject.kind === 'table' ? 'tabla' : 'vista'}
                  </span>
                  {rowCountLabel && <span className="row-count-badge">{rowCountLabel}</span>}
                </>
              ) : openError ? (
                <>
                  <ErrorIcon size={15} className="heading-error-icon" />
                  <h1 className="object-name">No se pudo abrir</h1>
                </>
              ) : (
                <>
                  <DatabaseIcon size={15} />
                  <h1 className="object-name muted">
                    {database ? 'Sin tablas ni vistas' : 'Cargando…'}
                  </h1>
                </>
              )}
            </div>

            {database && (
              <div className="tabs" role="tablist" aria-label="Vistas de la base de datos">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'data'}
                  className={`tab${activeTab === 'data' ? ' active' : ''}`}
                  onClick={() => setActiveTab('data')}
                >
                  Datos
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'structure'}
                  className={`tab${activeTab === 'structure' ? ' active' : ''}`}
                  onClick={() => setActiveTab('structure')}
                  disabled={!selectedObject}
                >
                  Estructura
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'sql'}
                  className={`tab${activeTab === 'sql' ? ' active' : ''}`}
                  onClick={() => setActiveTab('sql')}
                >
                  SQL
                </button>
              </div>
            )}
          </div>

          <div className="content">
            {!database ? (
              openError ? (
                <div className="center-state open-error" role="alert">
                  <span className="open-error-icon">
                    <ErrorIcon size={28} />
                  </span>
                  <h2 className="open-error-title">No se pudo abrir la base de datos</h2>
                  <p className="open-error-file">{openError.fileName}</p>
                  <p className="open-error-message">{openError.message}</p>
                  <button
                    type="button"
                    className="secondary-button open-error-retry"
                    onClick={handleRefresh}
                    disabled={refreshing}
                  >
                    <RefreshIcon size={13} className={refreshing ? 'spin' : undefined} />
                    {refreshing ? 'Reintentando…' : 'Reintentar'}
                  </button>
                  <p className="subtle">
                    Comprueba que el archivo sea una base de datos SQLite válida y vuelve a intentarlo.
                  </p>
                </div>
              ) : (
                <div className="center-state">
                  <span className="spinner" aria-hidden="true" />
                  <p>Cargando base de datos…</p>
                </div>
              )
            ) : activeTab === 'data' ? (
              selectedObject ? (
                <div className="data-view">
                  {tableEditable ? (
                    <div className="data-toolbar">
                      <div className="toolbar-group">
                        <button
                          type="button"
                          className="secondary-button toolbar-button"
                          onClick={() => {
                            setInsertError(null);
                            setInsertDialogOpen(true);
                          }}
                          disabled={mutating || tableState.status !== 'ready'}
                          title="Insertar una nueva fila en esta tabla"
                        >
                          <PlusIcon size={13} />
                          Insertar fila
                        </button>
                        <button
                          type="button"
                          className="secondary-button toolbar-button danger-outline"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteDialogOpen(true);
                          }}
                          disabled={mutating || selectedRows.size === 0 || tableState.status !== 'ready'}
                          title="Eliminar las filas seleccionadas"
                        >
                          <TrashIcon size={13} />
                          Eliminar{selectedRows.size > 0 ? ` (${selectedRows.size})` : ''}
                        </button>
                      </div>
                      <div className="toolbar-group toolbar-history">
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={requestUndo}
                          disabled={editBusy}
                          title="Deshacer (Ctrl+Z)"
                        >
                          <UndoIcon size={14} />
                          Deshacer
                        </button>
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={requestRedo}
                          disabled={editBusy}
                          title="Rehacer (Ctrl+Shift+Z / Ctrl+Y)"
                        >
                          <RedoIcon size={14} />
                          Rehacer
                        </button>
                      </div>
                      <span className="toolbar-hint">Doble clic en una celda para editarla</span>
                    </div>
                  ) : (
                    <div className="readonly-strip">{readOnlyStripMessage}</div>
                  )}

                  <div className="grid-scroll">
                    {tableState.status === 'loading' || tableState.status === 'idle' ? (
                      <div className="center-state">
                        <span className="spinner" aria-hidden="true" />
                        <p>Cargando datos…</p>
                      </div>
                    ) : tableState.status === 'error' ? (
                      <div className="center-state error-state" role="alert">
                        <ErrorIcon size={22} />
                        <p>{tableState.error}</p>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => setTableReloadToken((token) => token + 1)}
                        >
                          Reintentar
                        </button>
                      </div>
                    ) : (
                      <DataGrid
                        columns={tableState.data.columns}
                        rows={tableState.data.rows}
                        sort={tableState.data.sort}
                        onToggleSort={handleToggleSort}
                        startIndex={tableState.data.page * tableState.data.pageSize}
                        emptyMessage={
                          tableEditable
                            ? 'Esta tabla no tiene filas. Pulsa «Insertar fila» para añadir una.'
                            : 'Esta tabla no tiene filas.'
                        }
                        selectedRows={tableEditable ? selectedRows : undefined}
                        onToggleRow={tableEditable ? handleToggleRow : undefined}
                        onToggleAllRows={tableEditable ? handleToggleAllRows : undefined}
                        selectionDisabled={mutating}
                        editable={tableEditable && !mutating}
                        canEditColumn={canEditColumn}
                        onCellSave={tableEditable ? handleCellSave : undefined}
                      />
                    )}
                  </div>

                  {tableState.status === 'ready' && (
                    <Pagination
                      data={tableState.data}
                      pageSize={pageSize}
                      onPageChange={handlePageChange}
                      onPageSizeChange={handlePageSizeChange}
                    />
                  )}
                </div>
              ) : (
                <div className="center-state">
                  <DatabaseIcon size={28} />
                  <p>Esta base de datos no tiene tablas ni vistas.</p>
                  <p className="subtle">
                    {database.warnings.length === 0
                      ? 'Puedes ejecutar consultas en la pestaña SQL.'
                      : 'Revisa los avisos de arriba.'}
                  </p>
                </div>
              )
            ) : activeTab === 'structure' ? (
              selectedObject ? (
                <StructureView object={selectedObject} />
              ) : (
                <div className="center-state">
                  <p>Selecciona una tabla o vista para ver su estructura.</p>
                </div>
              )
            ) : (
              <SqlView
                sql={sqlText}
                onSqlChange={setSqlText}
                onRun={runSql}
                state={sqlState}
                enabled={sqlState.status !== 'loading'}
              />
            )}
          </div>
        </main>
      </div>

      {insertDialogOpen && selectedObject && (
        <InsertRowDialog
          object={selectedObject}
          busy={mutating}
          error={insertError}
          onCancel={() => {
            if (!mutating) {
              setInsertDialogOpen(false);
              setInsertError(null);
            }
          }}
          onSubmit={handleInsertSubmit}
        />
      )}

      {deleteDialogOpen && selectedObject && (
        <ConfirmDialog
          title="Eliminar filas"
          message={`¿Eliminar ${formatNumber(selectedRows.size)} ${selectedRows.size === 1 ? 'fila' : 'filas'} de «${selectedObject.name}»? Los cambios se aplican en memoria y podrás deshacerlos o descartarlos antes de guardar.`}
          confirmLabel={
            selectedRows.size === 1 ? 'Eliminar fila' : `Eliminar ${formatNumber(selectedRows.size)} filas`
          }
          busyLabel="Eliminando…"
          busy={mutating}
          error={deleteError}
          tone="danger"
          onCancel={() => {
            if (!mutating) {
              setDeleteDialogOpen(false);
              setDeleteError(null);
            }
          }}
          onConfirm={handleConfirmDelete}
        />
      )}

      {confirmDiscard && (
        <ConfirmDialog
          title={confirmDiscard.title}
          message={confirmDiscard.message}
          confirmLabel={confirmDiscard.confirmLabel}
          tone="danger"
          onCancel={() => setConfirmDiscard(null)}
          onConfirm={() => {
            pendingRevertToastRef.current = confirmDiscard.toastMessage;
            requestRevert();
          }}
        />
      )}

      {toast && (
        <div
          className={`toast toast-${toast.kind}`}
          role={toast.kind === 'error' ? 'alert' : 'status'}
        >
          <span className="toast-icon">
            {toast.kind === 'success' ? <SuccessIcon size={15} /> : <ErrorIcon size={15} />}
          </span>
          <span className="toast-message">{toast.message}</span>
          <button
            type="button"
            className="toast-close"
            onClick={() => setToast(null)}
            aria-label="Cerrar notificación"
          >
            <CloseIcon size={12} />
          </button>
        </div>
      )}

      {editBusy && (
        <span className="sr-only" role="status" aria-live="polite">
          Procesando…
        </span>
      )}
    </div>
  );
}
