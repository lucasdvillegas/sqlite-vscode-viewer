import path from 'node:path';
import * as vscode from 'vscode';
import { deleteRows, insertRow, updateCell, type MutationOutcome } from '../database/mutations';
import { runReadOnlyQuery } from '../database/sqlQuery';
import { readTablePage } from '../database/tablePage';
import { errorMessage } from '../database/values';
import {
  VIEW_TYPE,
  type HostToWebviewMessage,
  type MutationAction,
  type StateChangeReason,
  type WebviewToHostMessage,
} from '../protocol';
import { parseWebviewMessage } from './parseWebviewMessage';
import { SqliteDocument } from './SqliteDocument';
import { buildWebviewHtml } from './webviewHtml';

function fileNameOf(uri: vscode.Uri): string {
  return path.posix.basename(uri.path) || uri.toString();
}

export class SqliteEditorProvider implements vscode.CustomEditorProvider<SqliteDocument> {
  public static readonly viewType = VIEW_TYPE;

  private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<
    vscode.CustomDocumentEditEvent<SqliteDocument>
  >();
  public readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

  /** Hay como máximo una Webview por documento (supportsMultipleEditorsPerDocument: false). */
  private readonly webviews = new Map<SqliteDocument, vscode.Webview>();

  constructor(private readonly extensionUri: vscode.Uri) {}

  async openCustomDocument(
    uri: vscode.Uri,
    openContext: vscode.CustomDocumentOpenContext,
    _token: vscode.CancellationToken,
  ): Promise<SqliteDocument> {
    const wasmDir = path.join(this.extensionUri.fsPath, 'dist');
    return SqliteDocument.open(uri, wasmDir, openContext.backupId);
  }

  resolveCustomEditor(
    document: SqliteDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): void {
    const webview = webviewPanel.webview;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist')],
    };
    webview.html = buildWebviewHtml(webview, this.extensionUri);
    this.webviews.set(document, webview);

    let disposed = false;
    webviewPanel.onDidDispose(() => {
      disposed = true;
      if (this.webviews.get(document) === webview) {
        this.webviews.delete(document);
      }
    });

    webview.onDidReceiveMessage((raw: unknown) => {
      const message = parseWebviewMessage(raw);
      if (!message) {
        return;
      }
      void this.handleMessage(message, document, webview, () => disposed).catch((error: unknown) => {
        if (!disposed) {
          void webview.postMessage({
            type: 'globalError',
            message: errorMessage(error),
          } satisfies HostToWebviewMessage);
        }
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Notificaciones hacia la Webview
  // ---------------------------------------------------------------------------

  private post(document: SqliteDocument, message: HostToWebviewMessage): void {
    const webview = this.webviews.get(document);
    if (!webview) {
      return;
    }
    void Promise.resolve(webview.postMessage(message)).catch(() => undefined);
  }

  private initMessage(document: SqliteDocument, reason: 'open' | 'refresh'): HostToWebviewMessage {
    const info = document.info;
    if (info) {
      return { type: 'init', reason, database: info, dirty: document.isDirty };
    }
    return {
      type: 'openError',
      fileName: fileNameOf(document.uri),
      uri: document.uri.toString(),
      message: document.error ?? 'No se pudo abrir el archivo.',
    };
  }

  private notifyState(document: SqliteDocument, reason: StateChangeReason): void {
    const info = document.info;
    if (!info) {
      return;
    }
    this.post(document, {
      type: 'stateChanged',
      reason,
      database: info,
      dirty: document.isDirty,
    });
  }

  // ---------------------------------------------------------------------------
  // Mensajes de la Webview
  // ---------------------------------------------------------------------------

  private async handleMessage(
    message: WebviewToHostMessage,
    document: SqliteDocument,
    webview: vscode.Webview,
    isDisposed: () => boolean,
  ): Promise<void> {
    switch (message.type) {
      case 'ready':
        await webview.postMessage(this.initMessage(document, 'open'));
        break;

      case 'refresh': {
        if (document.isDirty) {
          throw new Error(
            'Hay cambios sin guardar. Guarda o descarta los cambios antes de recargar.',
          );
        }
        await document.reload();
        if (!isDisposed()) {
          await webview.postMessage(this.initMessage(document, 'refresh'));
        }
        break;
      }

      case 'save':
        await vscode.commands.executeCommand('workbench.action.files.save');
        break;

      case 'revert':
        await vscode.commands.executeCommand('workbench.action.files.revert');
        break;

      case 'undo':
        await vscode.commands.executeCommand('undo');
        break;

      case 'redo':
        await vscode.commands.executeCommand('redo');
        break;

      case 'loadTable': {
        try {
          const driver = document.database;
          const info = document.info;
          if (!driver || !info) {
            throw new Error('La base de datos no está disponible.');
          }
          const data = readTablePage(driver, info.objects, {
            objectName: message.objectName,
            page: message.page,
            pageSize: message.pageSize,
            sort: message.sort,
          });
          await webview.postMessage({
            type: 'tableData',
            requestId: message.requestId,
            data,
          } satisfies HostToWebviewMessage);
        } catch (error) {
          await webview.postMessage({
            type: 'tableData',
            requestId: message.requestId,
            error: errorMessage(error),
          } satisfies HostToWebviewMessage);
        }
        break;
      }

      case 'runSql': {
        try {
          const driver = document.database;
          if (!driver) {
            throw new Error('La base de datos no está disponible.');
          }
          const data = runReadOnlyQuery(driver, message.sql);
          await webview.postMessage({
            type: 'sqlResult',
            requestId: message.requestId,
            data,
          } satisfies HostToWebviewMessage);
        } catch (error) {
          await webview.postMessage({
            type: 'sqlResult',
            requestId: message.requestId,
            error: errorMessage(error),
          } satisfies HostToWebviewMessage);
        }
        break;
      }

      case 'updateCell':
      case 'insertRow':
      case 'deleteRows': {
        const action: MutationAction = message.type;
        try {
          const driver = document.database;
          const info = document.info;
          const before = document.snapshot;
          if (!driver || !info || !before) {
            throw new Error('La base de datos no está disponible.');
          }

          let outcome: MutationOutcome;
          let label: string;

          if (message.type === 'updateCell') {
            outcome = updateCell(driver, info.objects, info.readOnly, {
              objectName: message.objectName,
              column: message.column,
              rowKey: message.rowKey,
              value: message.value,
            });
            label = `Editar ${message.objectName}.${message.column}`;
          } else if (message.type === 'insertRow') {
            outcome = insertRow(driver, info.objects, info.readOnly, {
              objectName: message.objectName,
              values: message.values,
            });
            label = `Insertar fila en ${message.objectName}`;
          } else {
            outcome = deleteRows(driver, info.objects, info.readOnly, {
              objectName: message.objectName,
              rowKeys: message.rowKeys,
            });
            label =
              message.rowKeys.length === 1
                ? `Eliminar fila de ${message.objectName}`
                : `Eliminar ${message.rowKeys.length} filas de ${message.objectName}`;
          }

          const after = document.refreshSnapshot();

          // Notifica a VS Code del nuevo estado editable para su pila de deshacer.
          this._onDidChangeCustomDocument.fire({
            document,
            label,
            undo: async () => {
              await document.restoreSnapshot(before);
              this.notifyState(document, 'undo');
            },
            redo: async () => {
              await document.restoreSnapshot(after);
              this.notifyState(document, 'redo');
            },
          });

          await webview.postMessage({
            type: 'mutationResult',
            requestId: message.requestId,
            action,
            data: { affectedRows: outcome.affectedRows },
            dirty: document.isDirty,
          } satisfies HostToWebviewMessage);
        } catch (error) {
          await webview.postMessage({
            type: 'mutationResult',
            requestId: message.requestId,
            action,
            error: errorMessage(error),
            dirty: document.isDirty,
          } satisfies HostToWebviewMessage);
        }
        break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // CustomEditorProvider: guardar, revertir, backup y hot exit
  // ---------------------------------------------------------------------------

  async saveCustomDocument(
    document: SqliteDocument,
    _cancellation: vscode.CancellationToken,
  ): Promise<void> {
    try {
      await document.save();
      this.notifyState(document, 'save');
    } catch (error) {
      this.post(document, { type: 'globalError', message: errorMessage(error) });
      throw error;
    }
  }

  async saveCustomDocumentAs(
    document: SqliteDocument,
    destination: vscode.Uri,
    _cancellation: vscode.CancellationToken,
  ): Promise<void> {
    try {
      await document.saveAs(destination);
      this.notifyState(document, 'saveAs');
    } catch (error) {
      this.post(document, { type: 'globalError', message: errorMessage(error) });
      throw error;
    }
  }

  async revertCustomDocument(
    document: SqliteDocument,
    _cancellation: vscode.CancellationToken,
  ): Promise<void> {
    try {
      await document.revertFromDisk();
      if (document.info) {
        this.notifyState(document, 'revert');
      } else {
        this.post(document, this.initMessage(document, 'refresh'));
      }
    } catch (error) {
      this.post(document, { type: 'globalError', message: errorMessage(error) });
      throw error;
    }
  }

  async backupCustomDocument(
    document: SqliteDocument,
    context: vscode.CustomDocumentBackupContext,
    _cancellation: vscode.CancellationToken,
  ): Promise<vscode.CustomDocumentBackup> {
    const destination = context.destination;
    if (!document.snapshot) {
      return { id: destination.toString(), delete: () => undefined };
    }

    await document.backupTo(destination);
    return {
      id: destination.toString(),
      delete: () => {
        void Promise.resolve(vscode.workspace.fs.delete(destination)).catch(() => undefined);
      },
    };
  }
}
