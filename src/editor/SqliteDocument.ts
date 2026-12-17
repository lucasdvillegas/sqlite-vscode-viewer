import { constants as fsConstants, promises as fsp } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { introspectSchema } from '../database/schema';
import { assertSqliteHeader, SqlJsDriver } from '../database/SqlJsDriver';
import { errorMessage } from '../database/values';
import type { DatabaseInfo } from '../protocol';

const LARGE_DATABASE_BYTES = 100 * 1024 * 1024;

type ReadOnlyReason = 'untrusted' | 'file' | 'wal' | null;

interface LoadedSnapshot {
  driver: SqlJsDriver;
  info: DatabaseInfo;
  bytes: Uint8Array;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sidecarUri(uri: vscode.Uri, suffix: string): vscode.Uri {
  return uri.with({ path: `${uri.path}${suffix}` });
}

async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

async function isFileReadOnly(uri: vscode.Uri): Promise<boolean> {
  if (uri.scheme === 'file') {
    try {
      // En Windows, FileStat.permissions no siempre refleja el atributo de solo lectura.
      await fsp.access(uri.fsPath, fsConstants.W_OK);
      return false;
    } catch {
      return true;
    }
  }
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    return ((stat.permissions ?? 0) & vscode.FilePermission.Readonly) !== 0;
  } catch {
    return false;
  }
}

/**
 * Construye un snapshot en memoria a partir de bytes de un archivo SQLite.
 * `fromBackup` omite la comprobación del sidecar -wal (el backup ya es una
 * exportación completa de la base) y no debe usarse para decidir el modo
 * solo lectura por WAL.
 */
async function buildSnapshot(
  uri: vscode.Uri,
  wasmDir: string,
  bytes: Uint8Array,
  options: { fromBackup: boolean },
): Promise<LoadedSnapshot> {
  assertSqliteHeader(bytes);

  let readOnlyReason: ReadOnlyReason = null;
  if (!vscode.workspace.isTrusted) {
    readOnlyReason = 'untrusted';
  } else if (await isFileReadOnly(uri)) {
    readOnlyReason = 'file';
  } else if (!options.fromBackup && (await fileExists(sidecarUri(uri, '-wal')))) {
    readOnlyReason = 'wal';
  }
  const readOnly = readOnlyReason !== null;

  const warnings: string[] = [];
  if (bytes.byteLength === 0) {
    warnings.push('El archivo está vacío: se muestra como una base de datos sin tablas.');
  }
  if (bytes.byteLength > LARGE_DATABASE_BYTES) {
    warnings.push(
      `El archivo ocupa ${formatBytes(bytes.byteLength)} y se carga completo en memoria; la vista puede ir lenta.`,
    );
  }
  if (readOnlyReason === 'untrusted') {
    warnings.push(
      'Este workspace no es confiable: la base de datos se abre en modo solo lectura.',
    );
  } else if (readOnlyReason === 'file') {
    warnings.push(
      'El archivo es de solo lectura: la base de datos se abre en modo solo lectura y los cambios no se pueden guardar.',
    );
  } else if (readOnlyReason === 'wal') {
    warnings.push(
      'Se detectó un archivo WAL asociado (-wal). Para evitar perder cambios pendientes, la base de datos se abre en modo solo lectura.',
    );
  }

  const driver = await SqlJsDriver.open(bytes, wasmDir);
  try {
    const objects = introspectSchema(driver);
    const info: DatabaseInfo = {
      fileName: path.posix.basename(uri.path) || uri.toString(),
      uri: uri.toString(),
      sizeBytes: bytes.byteLength,
      sqliteVersion: driver.sqliteVersion,
      readOnly,
      objects,
      warnings,
    };
    return { driver, info, bytes };
  } catch (error) {
    driver.close();
    throw error;
  }
}

async function loadFromDisk(uri: vscode.Uri, wasmDir: string): Promise<LoadedSnapshot> {
  const bytes = await vscode.workspace.fs.readFile(uri);
  return buildSnapshot(uri, wasmDir, bytes, { fromBackup: false });
}

async function loadFromBackup(uri: vscode.Uri, wasmDir: string, backupId: string): Promise<LoadedSnapshot> {
  const backupUri = vscode.Uri.parse(backupId);
  const bytes = await vscode.workspace.fs.readFile(backupUri);
  return buildSnapshot(uri, wasmDir, bytes, { fromBackup: true });
}

/**
 * Documento asociado a un archivo SQLite abierto en SQLite Studio.
 *
 * Mantiene la conexión en memoria (SqlJsDriver), el esquema y los snapshots
 * necesarios para guardar, descartar, respaldar (hot exit) y deshacer/rehacer.
 *
 * Un documento también puede estar en estado de error (archivo inválido o
 * ilegible). En ese caso no lanza una excepción al abrirse: la Webview muestra
 * el error y permite reintentar la carga.
 */
export class SqliteDocument implements vscode.CustomDocument {
  /**
   * Abre un documento desde disco. Si se proporciona `backupId` (hot exit de
   * VS Code), intenta restaurar primero el backup; si falla, abre el archivo.
   */
  static async open(uri: vscode.Uri, wasmDir: string, backupId?: string): Promise<SqliteDocument> {
    if (backupId) {
      try {
        const loaded = await loadFromBackup(uri, wasmDir, backupId);
        // Si el backup existe, el documento tiene cambios sin guardar (salvo que sea solo lectura).
        const lastSaved = loaded.info.readOnly ? loaded.bytes : null;
        return new SqliteDocument(
          uri,
          wasmDir,
          loaded.driver,
          loaded.info,
          loaded.bytes,
          lastSaved,
          null,
        );
      } catch {
        // El backup no se pudo leer: se intenta abrir el archivo original.
      }
    }

    try {
      const loaded = await loadFromDisk(uri, wasmDir);
      return new SqliteDocument(
        uri,
        wasmDir,
        loaded.driver,
        loaded.info,
        loaded.bytes,
        loaded.bytes,
        null,
      );
    } catch (error) {
      return new SqliteDocument(uri, wasmDir, null, null, null, null, errorMessage(error));
    }
  }

  private constructor(
    private _uri: vscode.Uri,
    private readonly wasmDir: string,
    private _driver: SqlJsDriver | null,
    private _info: DatabaseInfo | null,
    private _currentSnapshot: Uint8Array | null,
    private _lastSavedSnapshot: Uint8Array | null,
    private _error: string | null,
  ) {}

  get uri(): vscode.Uri {
    return this._uri;
  }

  get info(): DatabaseInfo | null {
    return this._info;
  }

  get database(): SqlJsDriver | null {
    return this._driver;
  }

  get error(): string | null {
    return this._error;
  }

  /** Bytes del estado actual en memoria (última versión conocida de la base). */
  get snapshot(): Uint8Array | null {
    return this._currentSnapshot;
  }

  /**
   * Hay cambios sin guardar si el snapshot actual no es exactamente el mismo
   * objeto que el último guardado. Al deshacer hasta el punto de guardado se
   * recupera la misma referencia y el documento vuelve a considerarse limpio.
   */
  get isDirty(): boolean {
    return this._currentSnapshot !== null && this._currentSnapshot !== this._lastSavedSnapshot;
  }

  private hasValidState(): boolean {
    return this._driver !== null && this._info !== null && this._currentSnapshot !== null;
  }

  private applyLoaded(loaded: LoadedSnapshot, markSaved: boolean): void {
    const previousDriver = this._driver;
    this._driver = loaded.driver;
    this._info = loaded.info;
    this._currentSnapshot = loaded.bytes;
    if (markSaved) {
      this._lastSavedSnapshot = loaded.bytes;
    }
    this._error = null;
    previousDriver?.close();
  }

  /**
   * Exporta el estado actual de la conexión a bytes y lo registra como snapshot.
   * Debe llamarse después de cada mutación exitosa (fuera de la transacción).
   */
  refreshSnapshot(): Uint8Array {
    if (!this._driver) {
      throw new Error('La base de datos no está disponible.');
    }
    const bytes = this._driver.exportBytes();
    this._currentSnapshot = bytes;
    return bytes;
  }

  /**
   * Sustituye la conexión en memoria por otra cargada desde un snapshot.
   * Se usa para deshacer y rehacer; no modifica el último guardado.
   */
  async restoreSnapshot(snapshot: Uint8Array): Promise<void> {
    if (!this._driver) {
      throw new Error('La base de datos no está disponible.');
    }
    const replacement = await SqlJsDriver.open(snapshot, this.wasmDir);
    const previousDriver = this._driver;
    this._driver = replacement;
    this._currentSnapshot = snapshot;
    previousDriver.close();
  }

  /**
   * Vuelve a leer el archivo desde disco (Recargar / reintentar desde error).
   * - Si la carga tiene éxito, sustituye la versión anterior.
   * - Si falla y había una versión válida abierta, lanza el error para conservar
   *   los datos actuales y mostrar un aviso.
   * - Si falla y el documento nunca llegó a cargarse, guarda el error para que
   *   la Webview lo muestre.
   */
  async reload(): Promise<void> {
    try {
      const loaded = await loadFromDisk(this._uri, this.wasmDir);
      this.applyLoaded(loaded, true);
    } catch (error) {
      const message = errorMessage(error);
      if (this.hasValidState()) {
        throw new Error(message);
      }
      this._error = message;
    }
  }

  /** Recarga desde disco para "Descartar cambios" / revertir. Lanza si falla. */
  async revertFromDisk(): Promise<void> {
    const loaded = await loadFromDisk(this._uri, this.wasmDir);
    this.applyLoaded(loaded, true);
  }

  async save(): Promise<void> {
    if (!this._info || !this._currentSnapshot) {
      throw new Error('No hay una base de datos para guardar.');
    }
    if (this._info.readOnly) {
      throw new Error('La base de datos está abierta en modo solo lectura.');
    }

    const bytes = this._currentSnapshot;
    await vscode.workspace.fs.writeFile(this._uri, bytes);
    this._lastSavedSnapshot = bytes;
    this._info = { ...this._info, sizeBytes: bytes.byteLength };
  }

  async saveAs(destination: vscode.Uri): Promise<void> {
    if (!this._info || !this._currentSnapshot) {
      throw new Error('No hay una base de datos para guardar.');
    }
    if (this._info.readOnly) {
      throw new Error('La base de datos está abierta en modo solo lectura.');
    }

    const bytes = this._currentSnapshot;
    await vscode.workspace.fs.writeFile(destination, bytes);
    this._lastSavedSnapshot = bytes;
    this._uri = destination;
    this._info = {
      ...this._info,
      uri: destination.toString(),
      fileName: path.posix.basename(destination.path) || destination.toString(),
      sizeBytes: bytes.byteLength,
    };
  }

  /** Escribe los bytes actuales en la ubicación de backup indicada por VS Code. */
  async backupTo(destination: vscode.Uri): Promise<void> {
    if (!this._currentSnapshot) {
      return;
    }
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(destination, '..'));
    await vscode.workspace.fs.writeFile(destination, this._currentSnapshot);
  }

  dispose(): void {
    this._driver?.close();
  }
}
