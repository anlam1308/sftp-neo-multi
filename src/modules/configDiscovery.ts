import * as fs from 'fs';
import * as path from 'path';
import { CONGIF_FILENAME } from '../constants';
import Ignore from '../core/ignore';
import { getBasePath } from '../helper/basePath';

export interface ConfigDiscoveryError {
  sourcePath: string;
  error: Error;
}

export interface ConfigDiscoveryResult {
  configPaths: string[];
  errors: ConfigDiscoveryError[];
}

interface IgnoreEntry {
  baseDir: string;
  ignore: Ignore | null;
}

function normalizeKey(fsPath: string): string {
  const resolved = path.resolve(fsPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export function isSftpConfigPath(fsPath: string): boolean {
  return (
    path.basename(fsPath) === CONGIF_FILENAME &&
    path.basename(path.dirname(fsPath)) === '.vscode'
  );
}

export function getConfigDir(configPath: string): string {
  return path.dirname(path.dirname(configPath));
}

function readConfigs(configPath: string, errors: ConfigDiscoveryError[]): any[] | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (error) {
    errors.push({ sourcePath: configPath, error: toError(error) });
    return null;
  }
}

function createIgnoreEntries(configDir: string, configs: any[]): IgnoreEntry[] {
  return configs.map(config => {
    const context = typeof config?.context === 'string' ? config.context : undefined;
    const baseDir = getBasePath(context, configDir);
    const patterns = Array.isArray(config?.ignore)
      ? config.ignore.filter((pattern: unknown): pattern is string => typeof pattern === 'string')
      : [];
    return {
      baseDir,
      ignore: patterns.length > 0 ? Ignore.from(patterns) : null,
    };
  });
}

function isDirectoryIgnored(entries: IgnoreEntry[], dirPath: string): boolean {
  return entries.some(entry => {
    if (!entry.ignore) {
      return false;
    }
    const relative = path.relative(entry.baseDir, dirPath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      return false;
    }
    const posixRelative = relative.split(path.sep).join('/');
    return entry.ignore.ignores(posixRelative) || entry.ignore.ignores(`${posixRelative}/`);
  });
}

function isDirectoryEntry(entry: fs.Dirent, fullPath: string): boolean {
  if (entry.isDirectory()) {
    return true;
  }
  if (!entry.isSymbolicLink()) {
    return false;
  }
  try {
    return fs.statSync(fullPath).isDirectory();
  } catch (error) {
    return false;
  }
}

export function discoverSftpConfigFiles(workspaceDir: string): ConfigDiscoveryResult {
  const configPaths = new Map<string, string>();
  const errors: ConfigDiscoveryError[] = [];
  const visitedRealDirs = new Set<string>();

  const walk = (dir: string, activeEntries: IgnoreEntry[]) => {
    let realDir = path.resolve(dir);
    try {
      realDir = fs.realpathSync(dir);
    } catch (error) {
      realDir = path.resolve(dir);
    }
    const realKey = normalizeKey(realDir);
    if (visitedRealDirs.has(realKey)) {
      return;
    }
    visitedRealDirs.add(realKey);

    const configPath = path.join(dir, '.vscode', CONGIF_FILENAME);
    const configStat = fs.statSync(configPath, { throwIfNoEntry: false });
    let nextEntries = activeEntries;
    if (configStat?.isFile()) {
      const configs = readConfigs(configPath, errors);
      if (configs) {
        const key = normalizeKey(configPath);
        if (!configPaths.has(key)) {
          configPaths.set(key, configPath);
        }
        nextEntries = createIgnoreEntries(dir, configs);
      }
    }

    let children: fs.Dirent[];
    try {
      children = fs
        .readdirSync(dir, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch (error) {
      errors.push({ sourcePath: dir, error: toError(error) });
      return;
    }

    for (const child of children) {
      const childPath = path.join(dir, child.name);
      if (!isDirectoryEntry(child, childPath)) {
        continue;
      }
      if (isDirectoryIgnored(nextEntries, childPath)) {
        continue;
      }
      walk(childPath, nextEntries);
    }
  };

  walk(workspaceDir, []);
  return {
    configPaths: Array.from(configPaths.values()).sort((a, b) => a.localeCompare(b)),
    errors,
  };
}

export function discoverSftpConfigFilesInRoots(
  workspaceRoots: string[]
): ConfigDiscoveryResult {
  const configPaths = new Map<string, string>();
  const errors: ConfigDiscoveryError[] = [];

  for (const root of workspaceRoots) {
    const result = discoverSftpConfigFiles(root);
    errors.push(...result.errors);
    for (const configPath of result.configPaths) {
      const key = normalizeKey(configPath);
      if (!configPaths.has(key)) {
        configPaths.set(key, configPath);
      }
    }
  }

  return {
    configPaths: Array.from(configPaths.values()).sort((a, b) => a.localeCompare(b)),
    errors,
  };
}
