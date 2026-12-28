import * as path from 'path';
import * as vscode from 'vscode';
import app from '../app';
import { reportError } from '../helper';
import { getWorkspaceFolders, setContextValue } from '../host';
import { readConfigsFromFile } from './config';
import { discoverSftpConfigFilesInRoots } from './configDiscovery';
import { reconcileConfigs } from './configReconciler';
import { loadConfigFile } from './configServiceLoader';
import {
  createFileService,
  disposeFileService,
  findFileServicesByConfigPath,
  getAllFileService,
} from './serviceManager';

const loaderDeps = {
  readConfigs: readConfigsFromFile,
  findServicesByConfigPath: findFileServicesByConfigPath,
  disposeService: disposeFileService,
  createFileService,
  reportError: (error: Error, context?: string) => reportError(error, context),
};

let watchers: vscode.Disposable[] = [];
let pendingChangedPaths = new Set<string>();
let reconcileTimer: NodeJS.Timeout | undefined;

function getWorkspaceRoots(): string[] {
  return (getWorkspaceFolders() || []).map(folder => folder.uri.fsPath);
}

function getConfigWorkspaceRoot(configPath: string): string {
  const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(configPath));
  return folder ? folder.uri.fsPath : path.dirname(path.dirname(configPath));
}

function discoverActiveConfigPaths(): string[] {
  const result = discoverSftpConfigFilesInRoots(getWorkspaceRoots());
  result.errors.forEach(item => {
    reportError(item.error, `discover config ${item.sourcePath}`);
  });
  return result.configPaths;
}

export async function reconcileWorkspaceConfigs(
  changedConfigPaths: string[] = []
): Promise<void> {
  await reconcileConfigs(changedConfigPaths, {
    discoverActiveConfigPaths,
    getExistingConfigPaths: () =>
      getAllFileService()
        .map(service => service.configPath)
        .filter(configPath => Boolean(configPath)),
    disposeConfigPath: configPath => {
      findFileServicesByConfigPath(configPath).forEach(service => disposeFileService(service));
    },
    loadConfigPath: configPath =>
      loadConfigFile(configPath, loaderDeps, getConfigWorkspaceRoot(configPath)),
  });

  if (app.remoteExplorer) {
    app.remoteExplorer.refresh();
  }
  setContextValue('hasConfig', getAllFileService().length > 0);
}

export function scheduleConfigReconcile(configPath: string): void {
  pendingChangedPaths.add(path.resolve(configPath));
  if (reconcileTimer) {
    clearTimeout(reconcileTimer);
  }
  reconcileTimer = setTimeout(() => {
    const changedPaths = Array.from(pendingChangedPaths);
    pendingChangedPaths = new Set();
    reconcileTimer = undefined;
    reconcileWorkspaceConfigs(changedPaths).catch(error => reportError(error));
  }, 150);
}

export function disposeConfigWatchers(): void {
  if (reconcileTimer) {
    clearTimeout(reconcileTimer);
    reconcileTimer = undefined;
  }
  pendingChangedPaths.clear();
  watchers.forEach(watcher => watcher.dispose());
  watchers = [];
}

export function initConfigWatchers(context: vscode.ExtensionContext): void {
  const nextWatchers: vscode.Disposable[] = [];
  getWorkspaceRoots().forEach(root => {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(root, '**/.vscode/sftp.json')
    );
    watcher.onDidCreate(uri => scheduleConfigReconcile(uri.fsPath));
    watcher.onDidChange(uri => scheduleConfigReconcile(uri.fsPath));
    watcher.onDidDelete(uri => scheduleConfigReconcile(uri.fsPath));
    nextWatchers.push(watcher);
  });

  watchers = nextWatchers;
  context.subscriptions.push({ dispose: disposeConfigWatchers });
}
