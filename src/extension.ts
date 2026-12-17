import * as vscode from 'vscode';
import { SqliteEditorProvider } from './editor/SqliteEditorProvider';

const SQLITE_EXTENSIONS = ['sqlite', 'sqlite3', 'db', 'db3'];

export function activate(context: vscode.ExtensionContext): void {
  const provider = new SqliteEditorProvider(context.extensionUri);

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(SqliteEditorProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: false },
      supportsMultipleEditorsPerDocument: false,
    }),
    vscode.commands.registerCommand('sqliteStudio.openDatabase', async (resource?: unknown) => {
      let uri = resource instanceof vscode.Uri ? resource : undefined;

      if (!uri) {
        const selection = await vscode.window.showOpenDialog({
          canSelectFiles: true,
          canSelectFolders: false,
          canSelectMany: false,
          title: 'Abrir base de datos SQLite',
          openLabel: 'Abrir',
          filters: {
            'Bases de datos SQLite': SQLITE_EXTENSIONS,
            'Todos los archivos': ['*'],
          },
        });
        uri = selection?.[0];
      }

      if (!uri) {
        return;
      }

      try {
        await vscode.commands.executeCommand('vscode.openWith', uri, SqliteEditorProvider.viewType);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(`SQLite Studio: ${message}`);
      }
    }),
  );
}

export function deactivate(): void {
  // Los recursos se liberan mediante context.subscriptions.
}
