# Nested SFTP Config Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fork SFTP Neo into `sftp-neo-multi`, discover `.vscode/sftp.json` in every folder of a workspace, apply the nearest config using `ignore` to prune scans, reload configs live, and package a VSIX.

**Architecture:** Pure discovery walks each workspace folder, reads config `ignore` lists from the nearest config to prune descendant directories, and returns sorted deduplicated config paths. Pure reconciliation/loader helpers decide which config paths to load or dispose and keep existing services when a config file cannot be parsed. VS Code wiring loads configs into the existing longest-prefix trie (`FileService`), watches config files for create/change/delete, and packages the fork as a new extension identity.

**Tech Stack:** TypeScript, VS Code Extension API, webpack, Jest, `ignore`, `fs-extra`, `@vscode/vsce`.

## Global Constraints

- Source repo: `D:\code\project\sftp-neo-multi`.
- New extension identity: `name: sftp-neo-multi`, `displayName: SFTP Neo Multi`, temporary `publisher: local`, `version: 1.0.0`.
- Keep upstream MIT `LICENSE` and credit SFTP Neo by Philip Daoud.
- Keep existing command/setting/view IDs `sftp.*`.
- Do not hardcode skipped directory names; only the nearest config's `ignore` prunes discovery.
- `context` in `<dir>/.vscode/sftp.json` resolves relative to `<dir>`; effective local base is `<dir>/<context>`.
- Root configs keep their previous behavior (`<workspace>/<context>`).
- Never commit credentials or PATs.

---

### Task 1: Bootstrap the fork and rename the package

**Files:**
- Create (copy from upstream): all upstream source/config files except `.git`
- Modify: `package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: none
- Produces: working fork at `D:\code\project\sftp-neo-multi` with dependencies installed and package identity `sftp-neo-multi`, plus `jsonValidation.fileMatch` set to `**/.vscode/sftp.json`.

- [ ] **Step 1: Copy upstream source into the repo**

Run in `D:\code\project\sftp-neo-multi`:

```powershell
$upstream = Join-Path $env:TEMP "sftp-neo-upstream-src"
if (Test-Path -LiteralPath $upstream) { Remove-Item -Recurse -Force -LiteralPath $upstream }
git clone --depth 1 https://github.com/philipdaoud/sftp-neo.git $upstream
$repo = "D:\code\project\sftp-neo-multi"
Get-ChildItem -Force -LiteralPath $upstream | Where-Object { $_.Name -ne '.git' } | ForEach-Object {
  if ($_.Name -eq 'docs') {
    New-Item -ItemType Directory -Force -Path "$repo\docs" | Out-Null
    Get-ChildItem -Force -LiteralPath $_.FullName | Copy-Item -Destination "$repo\docs" -Recurse -Force
  } elseif ($_.PSIsContainer) {
    Copy-Item -LiteralPath $_.FullName -Destination $repo -Recurse -Force
  } else {
    Copy-Item -LiteralPath $_.FullName -Destination $repo -Force
  }
}
```

- [ ] **Step 2: Update package identity and lock metadata**

Run in `D:\code\project\sftp-neo-multi`:

```powershell
node -e "const fs=require('fs'); const p=JSON.parse(fs.readFileSync('package.json','utf8')); p.name='sftp-neo-multi'; p.displayName='SFTP Neo Multi'; p.description='SFTP/FTP sync with .vscode/sftp.json discovered in any workspace folder'; p.version='1.0.0'; p.publisher='local'; delete p.bugs; delete p.homepage; delete p.repository; const jv=p.contributes.jsonValidation.find(x=>x.url==='./schema/config.schema.json'); if(jv){jv.fileMatch='**/.vscode/sftp.json';} fs.writeFileSync('package.json', JSON.stringify(p,null,'\t')+'\n'); const l=JSON.parse(fs.readFileSync('package-lock.json','utf8')); l.name=p.name; l.version=p.version; if(l.packages&&l.packages['']){l.packages[''].name=p.name; l.packages[''].version=p.version;} fs.writeFileSync('package-lock.json', JSON.stringify(l,null,'  ')+'\n');"
```

- [ ] **Step 3: Install and verify baseline**

Run in `D:\code\project\sftp-neo-multi`:

```powershell
npm ci
npm test -- --runInBand
npm run lint
npm run compile
```

Expected: install completes, all existing tests pass, lint exits 0, webpack compile succeeds.

- [ ] **Step 4: Commit**

```powershell
git add .
git commit -m "chore: bootstrap sftp-neo-multi fork"
```

---

### Task 2: Extract shared base-path helpers

**Files:**
- Create: `src/helper/basePath.ts`
- Create: `test/helper/basePath.spec.js`
- Modify: `src/modules/serviceManager/index.ts`

**Interfaces:**
- Consumes: none
- Produces: `getBasePath(context: string | undefined, workspace: string): string` and `normalizePathForTrie(pathname: string): string` exported from `src/helper/basePath.ts`.

- [ ] **Step 1: Write the failing test**

Create `test/helper/basePath.spec.js`:

```js
const path = require('path');
const { getBasePath, normalizePathForTrie } = require('../../src/helper/basePath');

const workspace = path.join(path.sep, 'work', 'project');

describe('base path helpers', () => {
  test('empty context uses the workspace path', () => {
    expect(getBasePath(undefined, workspace)).toBe(normalizePathForTrie(workspace));
  });

  test('relative context is joined to the workspace path', () => {
    expect(getBasePath('client/app', workspace)).toBe(
      normalizePathForTrie(path.join(workspace, 'client', 'app'))
    );
  });

  test('relative context resolves from a nested config folder', () => {
    const configDir = path.join(path.sep, 'work', 'project', 'single');
    expect(getBasePath('app', configDir)).toBe(
      normalizePathForTrie(path.join(configDir, 'app'))
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
npx jest test/helper/basePath.spec.js --runInBand
```

Expected: FAIL because `src/helper/basePath.ts` does not exist.

- [ ] **Step 3: Create the helper module**

Create `src/helper/basePath.ts`:

```ts
import * as path from 'path';

const WIN_DRIVE_REGEX = /^([a-zA-Z]):/;
const isWindows = process.platform === 'win32';

export function normalizePathForTrie(pathname: string) {
  if (isWindows) {
    const device = pathname.substr(0, 2);
    if (device.charAt(1) === ':') {
      pathname = pathname[0].toLowerCase() + pathname.substr(1);
    }
  }

  return path.normalize(pathname);
}

export function getBasePath(context: string | undefined, workspace: string) {
  let dirpath;
  if (context) {
    if (path.isAbsolute(context)) {
      dirpath = context;
      if (isWindows) {
        const contextBeginWithDrive = context.match(WIN_DRIVE_REGEX);
        if (!contextBeginWithDrive) {
          const workspaceDrive = workspace.match(WIN_DRIVE_REGEX);
          if (workspaceDrive) {
            const drive = workspaceDrive[1];
            dirpath = path.join(`${drive}:`, context);
          }
        }
      }
    } else {
      dirpath = path.join(workspace, context);
    }
  } else {
    dirpath = workspace;
  }

  return normalizePathForTrie(dirpath);
}
```

- [ ] **Step 4: Use the extracted helpers in service manager**

In `src/modules/serviceManager/index.ts`:

1. Add import after the existing imports:

```ts
import { getBasePath, normalizePathForTrie } from '../../helper/basePath';
```

2. Delete these lines:

```ts
const WIN_DRIVE_REGEX = /^([a-zA-Z]):/;
const isWindows = process.platform === 'win32';
```

3. Delete the local `normalizePathForTrie` and `getBasePath` function definitions (the block from `function normalizePathForTrie(pathname) {` through the closing brace of `export function getBasePath`).

- [ ] **Step 5: Run tests to verify they pass**

Run:

```powershell
npx jest test/helper/basePath.spec.js test/trie.spec.js --runInBand
```

Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add src/helper/basePath.ts test/helper/basePath.spec.js src/modules/serviceManager/index.ts
git commit -m "refactor: extract base path helpers"
```

---

### Task 3: Implement config discovery with ignore pruning

**Files:**
- Create: `src/modules/configDiscovery.ts`
- Create: `test/modules/configDiscovery.spec.js`

**Interfaces:**
- Consumes: `getBasePath` from `src/helper/basePath.ts`, `Ignore` from `src/core/ignore.ts`, `CONGIF_FILENAME` from `src/constants.ts`.
- Produces:
  - `discoverSftpConfigFiles(workspaceDir: string): ConfigDiscoveryResult`
  - `discoverSftpConfigFilesInRoots(workspaceRoots: string[]): ConfigDiscoveryResult`
  - `getConfigDir(configPath: string): string`
  - `isSftpConfigPath(fsPath: string): boolean`
  - `ConfigDiscoveryResult = { configPaths: string[]; errors: Array<{ sourcePath: string; error: Error }> }`

- [ ] **Step 1: Write the failing tests**

Create `test/modules/configDiscovery.spec.js`:

```js
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  discoverSftpConfigFiles,
  discoverSftpConfigFilesInRoots,
  getConfigDir,
  isSftpConfigPath,
} = require('../../src/modules/configDiscovery');
const Trie = require('../../src/modules/serviceManager/trie').default;
const { normalizePathForTrie } = require('../../src/helper/basePath');

function baseConfig(extra = {}) {
  return {
    host: 'example.com',
    username: 'user',
    remotePath: '/',
    ...extra,
  };
}

function writeConfig(dir, config) {
  const vscodeDir = path.join(dir, '.vscode');
  fs.mkdirSync(vscodeDir, { recursive: true });
  const configPath = path.join(vscodeDir, 'sftp.json');
  fs.writeFileSync(configPath, JSON.stringify(config));
  return configPath;
}

function sorted(paths) {
  return paths.slice().sort((a, b) => a.localeCompare(b));
}

describe('config discovery', () => {
  let tmp;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sftp-config-discovery-'));
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('finds root and nested configs', () => {
    const rootConfig = writeConfig(tmp, baseConfig());
    const singleConfig = writeConfig(path.join(tmp, 'single'), baseConfig());
    const deepConfig = writeConfig(path.join(tmp, 'single', 'deep'), baseConfig());

    const result = discoverSftpConfigFiles(tmp);

    expect(result.errors).toEqual([]);
    expect(result.configPaths).toEqual(sorted([rootConfig, singleConfig, deepConfig]));
  });

  test('does not hardcode skip common folder names', () => {
    const rootConfig = writeConfig(tmp, baseConfig());
    const nodeModulesConfig = writeConfig(path.join(tmp, 'node_modules', 'pkg'), baseConfig());
    const gitConfig = writeConfig(path.join(tmp, '.git', 'hooks'), baseConfig());

    const result = discoverSftpConfigFiles(tmp);

    expect(result.configPaths).toEqual(sorted([rootConfig, nodeModulesConfig, gitConfig]));
  });

  test('deepest config prefix wins for nested files', () => {
    const rootBase = normalizePathForTrie(tmp);
    const nestedBase = normalizePathForTrie(path.join(tmp, 'single'));
    const trie = new Trie({}, { delimiter: path.sep });
    trie.add(rootBase, 'root');
    trie.add(nestedBase, 'nested');

    expect(
      trie.findPrefix(normalizePathForTrie(path.join(tmp, 'single', 'file.js')))
    ).toBe('nested');
    expect(trie.findPrefix(normalizePathForTrie(path.join(tmp, 'other.js')))).toBe('root');
  });

  test('nearest config ignore prunes descendants and replaces parent ignore for its subtree', () => {
    const rootConfig = writeConfig(tmp, baseConfig({ ignore: ['ignored-root', 'parent-only'] }));
    writeConfig(path.join(tmp, 'ignored-root', 'child'), baseConfig());
    const keptConfig = writeConfig(path.join(tmp, 'kept'), baseConfig({ ignore: ['ignored-by-kept'] }));
    writeConfig(path.join(tmp, 'kept', 'ignored-by-kept', 'child'), baseConfig());
    const restoredConfig = writeConfig(path.join(tmp, 'kept', 'parent-only'), baseConfig());

    const result = discoverSftpConfigFiles(tmp);

    expect(result.configPaths).toEqual(sorted([rootConfig, keptConfig, restoredConfig]));
  });

  test('evaluates ignore relative to effective base of context', () => {
    const rootConfig = writeConfig(tmp, baseConfig({ context: 'app', ignore: ['ignored'] }));
    writeConfig(path.join(tmp, 'app', 'ignored', 'child'), baseConfig());
    const outsideConfig = writeConfig(path.join(tmp, 'ignored', 'child'), baseConfig());

    const result = discoverSftpConfigFiles(tmp);

    expect(result.configPaths).toEqual(sorted([rootConfig, outsideConfig]));
  });

  test('unions ignore arrays from config arrays', () => {
    const rootConfig = writeConfig(tmp, [
      baseConfig({ ignore: ['a'] }),
      baseConfig({ ignore: ['b'] }),
    ]);
    writeConfig(path.join(tmp, 'a', 'child'), baseConfig());
    writeConfig(path.join(tmp, 'b', 'child'), baseConfig());
    const keptConfig = writeConfig(path.join(tmp, 'c', 'child'), baseConfig());

    const result = discoverSftpConfigFiles(tmp);

    expect(result.configPaths).toEqual(sorted([rootConfig, keptConfig]));
  });

  test('deduplicates overlapping workspace roots', () => {
    const rootConfig = writeConfig(tmp, baseConfig());
    const nestedConfig = writeConfig(path.join(tmp, 'single'), baseConfig());

    const result = discoverSftpConfigFilesInRoots([tmp, path.join(tmp, 'single')]);

    expect(result.configPaths).toEqual(sorted([rootConfig, nestedConfig]));
  });

  test('terminates on symlink loops', () => {
    const rootConfig = writeConfig(tmp, baseConfig());
    const nestedConfig = writeConfig(path.join(tmp, 'nested'), baseConfig());
    const linkPath = path.join(tmp, 'loop');

    try {
      fs.symlinkSync(tmp, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(error.code)) {
        return;
      }
      throw error;
    }

    const result = discoverSftpConfigFiles(tmp);

    expect(result.configPaths).toEqual(sorted([rootConfig, nestedConfig]));
  });

  test('reports invalid config JSON without throwing', () => {
    fs.mkdirSync(path.join(tmp, '.vscode'), { recursive: true });
    const badConfigPath = path.join(tmp, '.vscode', 'sftp.json');
    fs.writeFileSync(badConfigPath, '{ bad json');

    const result = discoverSftpConfigFiles(tmp);

    expect(result.configPaths).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].sourcePath).toBe(badConfigPath);
  });

  test('config path helpers recognize only .vscode/sftp.json', () => {
    const valid = path.join(tmp, 'single', '.vscode', 'sftp.json');
    expect(getConfigDir(valid)).toBe(path.join(tmp, 'single'));
    expect(isSftpConfigPath(valid)).toBe(true);
    expect(isSftpConfigPath(path.join(tmp, 'single', 'sftp.json'))).toBe(false);
    expect(isSftpConfigPath(path.join(tmp, 'single', '.vscode', 'other.json'))).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```powershell
npx jest test/modules/configDiscovery.spec.js --runInBand
```

Expected: FAIL because `src/modules/configDiscovery.ts` does not exist.

- [ ] **Step 3: Implement discovery**

Create `src/modules/configDiscovery.ts`:

```ts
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run:

```powershell
npx jest test/modules/configDiscovery.spec.js --runInBand
```

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/modules/configDiscovery.ts test/modules/configDiscovery.spec.js
git commit -m "feat: discover nested sftp config files with ignore pruning"
```

---

### Task 4: Add reconciliation planning and config loader

**Files:**
- Create: `src/modules/configReconciler.ts`
- Create: `src/modules/configServiceLoader.ts`
- Create: `test/modules/configReconciler.spec.js`
- Create: `test/modules/configServiceLoader.spec.js`

**Interfaces:**
- Consumes: `getConfigDir` from `src/modules/configDiscovery.ts`.
- Produces:
  - `planConfigReconcile(input: { existingConfigPaths: string[]; activeConfigPaths: string[]; changedConfigPaths: string[] }): { loadConfigPaths: string[]; disposeConfigPaths: string[] }`
  - `reconcileConfigs(changedConfigPaths: string[], deps: ReconcileConfigDeps): Promise<void>`
  - `loadConfigFile(configPath: string, deps: ConfigLoaderDeps): Promise<boolean>`

- [ ] **Step 1: Write failing tests for reconciliation**

Create `test/modules/configReconciler.spec.js`:

```js
const path = require('path');
const { planConfigReconcile, reconcileConfigs } = require('../../src/modules/configReconciler');

function configPath(...parts) {
  return path.join(path.sep, 'work', 'project', ...parts, '.vscode', 'sftp.json');
}

describe('planConfigReconcile', () => {
  const root = configPath();
  const nested = configPath('single');
  const deep = configPath('single', 'deep');

  test('loads new active config paths', () => {
    expect(
      planConfigReconcile({
        existingConfigPaths: [root],
        activeConfigPaths: [root, nested],
        changedConfigPaths: [],
      })
    ).toEqual({ loadConfigPaths: [nested], disposeConfigPaths: [] });
  });

  test('disposes config paths that are no longer active', () => {
    expect(
      planConfigReconcile({
        existingConfigPaths: [root, nested],
        activeConfigPaths: [root],
        changedConfigPaths: [],
      })
    ).toEqual({ loadConfigPaths: [], disposeConfigPaths: [nested] });
  });

  test('reloads changed active config path', () => {
    expect(
      planConfigReconcile({
        existingConfigPaths: [root, nested],
        activeConfigPaths: [root, nested],
        changedConfigPaths: [nested],
      })
    ).toEqual({ loadConfigPaths: [nested], disposeConfigPaths: [] });
  });

  test('does nothing for unchanged active config paths', () => {
    expect(
      planConfigReconcile({
        existingConfigPaths: [root, nested],
        activeConfigPaths: [root, nested, deep],
        changedConfigPaths: [],
      })
    ).toEqual({ loadConfigPaths: [deep], disposeConfigPaths: [] });
  });
});

describe('reconcileConfigs', () => {
  test('runs dispose before load and awaits every load', async () => {
    const order = [];
    const deps = {
      discoverActiveConfigPaths: jest.fn(() => ['/a/.vscode/sftp.json', '/b/.vscode/sftp.json']),
      getExistingConfigPaths: jest.fn(() => ['/a/.vscode/sftp.json', '/old/.vscode/sftp.json']),
      disposeConfigPath: jest.fn(p => order.push(`dispose:${p}`)),
      loadConfigPath: jest.fn(async p => {
        order.push(`load:${p}`);
        return true;
      }),
    };

    await reconcileConfigs(['/b/.vscode/sftp.json'], deps);

    expect(order).toEqual([
      'dispose:/old/.vscode/sftp.json',
      'load:/b/.vscode/sftp.json',
    ]);
  });
});
```

- [ ] **Step 2: Write failing tests for config loading**

Create `test/modules/configServiceLoader.spec.js`:

```js
const path = require('path');
const { loadConfigFile } = require('../../src/modules/configServiceLoader');

const configPath = path.join(
  path.sep,
  'work',
  'project',
  'single',
  '.vscode',
  'sftp.json'
);
const configDir = path.join(path.sep, 'work', 'project', 'single');
const firstConfig = { host: 'h1', username: 'u', remotePath: '/' };
const secondConfig = { host: 'h2', username: 'u', remotePath: '/two' };

function createDeps(overrides = {}) {
  return {
    readConfigs: jest.fn(() => Promise.resolve([firstConfig])),
    findServicesByConfigPath: jest.fn(() => []),
    disposeService: jest.fn(),
    createFileService: jest.fn(),
    reportError: jest.fn(),
    ...overrides,
  };
}

describe('loadConfigFile', () => {
  test('creates services with the config directory as workspace', async () => {
    const deps = createDeps();

    await expect(loadConfigFile(configPath, deps)).resolves.toBe(true);

    expect(deps.createFileService).toHaveBeenCalledWith(firstConfig, configDir, configPath);
  });

  test('disposes existing services only after a valid read', async () => {
    const oldService = { id: 1 };
    const deps = createDeps({
      findServicesByConfigPath: jest.fn(() => [oldService]),
    });

    await loadConfigFile(configPath, deps);

    expect(deps.disposeService).toHaveBeenCalledWith(oldService);
    expect(deps.createFileService).toHaveBeenCalledWith(firstConfig, configDir, configPath);
  });

  test('preserves existing services when reading or parsing fails', async () => {
    const oldService = { id: 1 };
    const error = new Error('bad json');
    const deps = createDeps({
      readConfigs: jest.fn(() => Promise.reject(error)),
      findServicesByConfigPath: jest.fn(() => [oldService]),
    });

    await expect(loadConfigFile(configPath, deps)).resolves.toBe(false);

    expect(deps.reportError).toHaveBeenCalledWith(error, `load config ${configPath}`);
    expect(deps.disposeService).not.toHaveBeenCalled();
    expect(deps.createFileService).not.toHaveBeenCalled();
  });

  test('continues loading later configs when one create fails', async () => {
    const createFileService = jest
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('bad profile');
      })
      .mockImplementationOnce(() => undefined);
    const deps = createDeps({
      readConfigs: jest.fn(() => Promise.resolve([firstConfig, secondConfig])),
      createFileService,
    });

    await expect(loadConfigFile(configPath, deps)).resolves.toBe(true);

    expect(createFileService).toHaveBeenCalledTimes(2);
    expect(deps.reportError).toHaveBeenCalledWith(expect.any(Error), `load config ${configPath}`);
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run:

```powershell
npx jest test/modules/configReconciler.spec.js test/modules/configServiceLoader.spec.js --runInBand
```

Expected: FAIL because both implementation modules are missing.

- [ ] **Step 4: Implement reconciler**

Create `src/modules/configReconciler.ts`:

```ts
import * as path from 'path';

export interface ConfigReconcileInput {
  existingConfigPaths: string[];
  activeConfigPaths: string[];
  changedConfigPaths: string[];
}

export interface ConfigReconcilePlan {
  loadConfigPaths: string[];
  disposeConfigPaths: string[];
}

export interface ReconcileConfigDeps {
  discoverActiveConfigPaths: () => string[];
  getExistingConfigPaths: () => string[];
  disposeConfigPath: (configPath: string) => void;
  loadConfigPath: (configPath: string) => Promise<boolean>;
}

function normalizeKey(fsPath: string): string {
  const resolved = path.resolve(fsPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function planConfigReconcile(input: ConfigReconcileInput): ConfigReconcilePlan {
  const activeByKey = new Map<string, string>();
  input.activeConfigPaths.forEach(configPath => {
    activeByKey.set(normalizeKey(configPath), configPath);
  });

  const existingByKey = new Map<string, string>();
  input.existingConfigPaths.forEach(configPath => {
    if (!configPath) {
      return;
    }
    const key = normalizeKey(configPath);
    if (!existingByKey.has(key)) {
      existingByKey.set(key, configPath);
    }
  });

  const changedKeys = new Set(input.changedConfigPaths.map(normalizeKey));
  const loadConfigPaths: string[] = [];
  const disposeConfigPaths: string[] = [];

  for (const [key, configPath] of activeByKey) {
    if (!existingByKey.has(key) || changedKeys.has(key)) {
      loadConfigPaths.push(configPath);
    }
  }

  for (const [key, configPath] of existingByKey) {
    if (!activeByKey.has(key)) {
      disposeConfigPaths.push(configPath);
    }
  }

  return { loadConfigPaths, disposeConfigPaths };
}

export async function reconcileConfigs(
  changedConfigPaths: string[],
  deps: ReconcileConfigDeps
): Promise<void> {
  const activeConfigPaths = deps.discoverActiveConfigPaths();
  const existingConfigPaths = deps.getExistingConfigPaths();
  const plan = planConfigReconcile({
    existingConfigPaths,
    activeConfigPaths,
    changedConfigPaths,
  });

  for (const configPath of plan.disposeConfigPaths) {
    deps.disposeConfigPath(configPath);
  }

  for (const configPath of plan.loadConfigPaths) {
    await deps.loadConfigPath(configPath);
  }
}
```

- [ ] **Step 5: Implement config loader**

Create `src/modules/configServiceLoader.ts`:

```ts
import { getConfigDir } from './configDiscovery';

export interface ConfigLoaderDeps {
  readConfigs: (configPath: string) => Promise<any[]>;
  findServicesByConfigPath: (configPath: string) => any[];
  disposeService: (service: any) => void;
  createFileService: (config: any, configDir: string, configPath: string) => void;
  reportError: (error: Error, context?: string) => void;
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export async function loadConfigFile(
  configPath: string,
  deps: ConfigLoaderDeps
): Promise<boolean> {
  let configs: any[];
  try {
    configs = await deps.readConfigs(configPath);
  } catch (error) {
    deps.reportError(toError(error), `load config ${configPath}`);
    return false;
  }

  deps.findServicesByConfigPath(configPath).forEach(deps.disposeService);
  const configDir = getConfigDir(configPath);

  for (const config of configs) {
    try {
      deps.createFileService(config, configDir, configPath);
    } catch (error) {
      deps.reportError(toError(error), `load config ${configPath}`);
    }
  }

  return true;
}
```

- [ ] **Step 6: Run tests to verify they pass**

Run:

```powershell
npx jest test/modules/configReconciler.spec.js test/modules/configServiceLoader.spec.js --runInBand
```

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/modules/configReconciler.ts src/modules/configServiceLoader.ts test/modules/configReconciler.spec.js test/modules/configServiceLoader.spec.js
git commit -m "feat: reconcile and reload config files by source path"
```

---

### Task 5: Track config source paths on FileService and services

**Files:**
- Modify: `src/core/fileService.ts`
- Modify: `src/modules/serviceManager/index.ts`
- Modify: `src/helper/file.ts`
- Modify: `test/core/fileService.spec.js`
- Create: `test/helper/fileConfig.spec.js`

**Interfaces:**
- Consumes: `isSftpConfigPath` from `src/modules/configDiscovery.ts`.
- Produces:
  - `FileService.configPath: string`
  - `createFileService(config: any, workspace: string, configPath?: string): FileService`
  - `findFileServicesByConfigPath(configPath: string): FileService[]`
  - `disposeFileServicesByConfigPath(configPath: string): void`
  - `isConfigFile(uri)` recognizes only `<...>/.vscode/sftp.json`.

- [ ] **Step 1: Write failing tests**

Append to `test/core/fileService.spec.js`:

```js
describe('FileService config source path', () => {
  test('stores the config path used to create the service', () => {
    const configPath = '/workspace/single/.vscode/sftp.json';
    const service = new FileService('/workspace/single', '/workspace/single', createConfig(), configPath);

    expect(service.configPath).toBe(configPath);
  });
});
```

Create `test/helper/fileConfig.spec.js`:

```js
jest.mock('vscode', () => ({}));

const path = require('path');
const { isConfigFile } = require('../../src/helper/file');

function uri(fsPath) {
  return { fsPath, scheme: 'file' };
}

describe('isConfigFile', () => {
  test('accepts .vscode/sftp.json at any depth', () => {
    expect(isConfigFile(uri(path.join(path.sep, 'work', '.vscode', 'sftp.json')))).toBe(true);
    expect(
      isConfigFile(uri(path.join(path.sep, 'work', 'single', '.vscode', 'sftp.json')))
    ).toBe(true);
  });

  test('rejects sftp.json outside .vscode', () => {
    expect(isConfigFile(uri(path.join(path.sep, 'work', 'sftp.json')))).toBe(false);
    expect(
      isConfigFile(uri(path.join(path.sep, 'work', 'single', 'sftp.json')))
    ).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```powershell
npx jest test/core/fileService.spec.js test/helper/fileConfig.spec.js --runInBand
```

Expected: FAIL because `configPath` is undefined and `isConfigFile` does not check the parent `.vscode` folder.

- [ ] **Step 3: Add configPath to FileService**

In `src/core/fileService.ts`:

1. In class `FileService`, add a public field next to `baseDir` and `workspace`:

```ts
  id: number;
  baseDir: string;
  workspace: string;
  configPath: string;
```

2. Change the constructor to accept and assign it:

```ts
  constructor(
    baseDir: string,
    workspace: string,
    config: FileServiceConfig,
    configPath = ''
  ) {
    this.id = ++id;
    this.workspace = workspace;
    this.baseDir = baseDir;
    this.configPath = configPath;
    this._config = config;
    if (config.profiles) {
      this._profiles = Object.keys(config.profiles);
    }
  }
```

- [ ] **Step 4: Pass configPath through createFileService and add lookup helpers**

In `src/modules/serviceManager/index.ts`:

1. Replace `createFileService` signature and construction:

```ts
export function createFileService(config: any, workspace: string, configPath = '') {
```

and:

```ts
  const normalizedBasePath = getBasePath(config.context, workspace);
  const service = new FileService(normalizedBasePath, workspace, config, configPath);

  logger.info(`config at ${normalizedBasePath}`, maskConfig(config));

  service.name = config.name;
  service.setConfigValidator(validateConfig);
  service.setWatcherService(watcherService);
```

2. Move `serviceManager.add(normalizedBasePath, service);` so it runs after `service.setWatcherService(watcherService);` and before `service.beforeTransfer(...)`.

3. After `getFileService`, add:

```ts
function sameFsPath(left: string, right: string) {
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  return process.platform === 'win32'
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

export function findFileServicesByConfigPath(configPath: string): FileService[] {
  return getAllFileService().filter(
    service => service.configPath && sameFsPath(service.configPath, configPath)
  );
}

export function disposeFileServicesByConfigPath(configPath: string): void {
  findFileServicesByConfigPath(configPath).forEach(disposeFileService);
}
```

- [ ] **Step 5: Update config file detection**

In `src/helper/file.ts`:

1. Add import:

```ts
import { isSftpConfigPath } from '../modules/configDiscovery';
```

2. Replace `isConfigFile` body with:

```ts
export function isConfigFile(uri: vscode.Uri) {
  return isSftpConfigPath(uri.fsPath);
}
```

- [ ] **Step 6: Run tests to verify they pass**

Run:

```powershell
npx jest test/core/fileService.spec.js test/helper/fileConfig.spec.js --runInBand
```

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/core/fileService.ts src/modules/serviceManager/index.ts src/helper/file.ts test/core/fileService.spec.js test/helper/fileConfig.spec.js
git commit -m "feat: track config source paths on file services"
```

---

### Task 6: Wire discovery, live reload watchers, and extension activation

**Files:**
- Create: `src/modules/configWorkspace.ts`
- Modify: `src/extension.ts`
- Modify: `src/modules/fileActivityMonitor.ts`

**Interfaces:**
- Consumes: task 3 discovery, task 4 reconciler/loader, task 5 service helpers.
- Produces:
  - `reconcileWorkspaceConfigs(changedConfigPaths?: string[]): Promise<void>`
  - `scheduleConfigReconcile(configPath: string): void`
  - `initConfigWatchers(context: vscode.ExtensionContext): void`
  - `disposeConfigWatchers(): void`

- [ ] **Step 1: Write the integration module**

Create `src/modules/configWorkspace.ts`:

```ts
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
      findFileServicesByConfigPath(configPath).forEach(disposeFileService);
    },
    loadConfigPath: configPath => loadConfigFile(configPath, loaderDeps),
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
```

- [ ] **Step 2: Update extension activation**

In `src/extension.ts`:

1. Replace the config import:

```ts
import { tryLoadConfigs } from './modules/config';
```

with:

```ts
import {
  reconcileWorkspaceConfigs,
  initConfigWatchers,
  disposeConfigWatchers,
} from './modules/configWorkspace';
```

2. Replace `setupWorkspaceFolder` and `setup` with:

```ts
function setup() {
  fileActivityMonitor.init();
  return reconcileWorkspaceConfigs();
}
```

3. Change the activation call:

```ts
    await setup(workspaceFolders);
```

to:

```ts
    await setup();
```

4. After `app.remoteExplorer = new RemoteExplorer(context);`, add:

```ts
    initConfigWatchers(context);
```

5. In `deactivate`, add `disposeConfigWatchers();` before `fileActivityMonitor.destory();`.

- [ ] **Step 3: Update file activity monitor**

In `src/modules/fileActivityMonitor.ts`:

1. Remove:

```ts
import { readConfigsFromFile } from './config';
```

2. Replace the service manager import block:

```ts
import {
  createFileService,
  getFileService,
  findAllFileService,
  disposeFileService,
} from './serviceManager';
```

with:

```ts
import { getFileService } from './serviceManager';
```

3. Add:

```ts
import { scheduleConfigReconcile } from './configWorkspace';
```

4. Delete the entire `handleConfigSave` function (from `async function handleConfigSave(uri: vscode.Uri) {` through its closing brace).

5. In `init()`, change:

```ts
  watchWorkspace({
    onDidSaveFile: handleFileSave,
    onDidSaveSftpConfig: handleConfigSave,
  });
```

to:

```ts
  watchWorkspace({
    onDidSaveFile: handleFileSave,
    onDidSaveSftpConfig: uri => scheduleConfigReconcile(uri.fsPath),
  });
```

- [ ] **Step 4: Run tests, lint, and compile**

Run:

```powershell
npm test -- --runInBand
npm run lint
npm run compile
```

Expected: all tests pass, lint exits 0, webpack compile succeeds.

- [ ] **Step 5: Commit**

```powershell
git add src/modules/configWorkspace.ts src/extension.ts src/modules/fileActivityMonitor.ts
git commit -m "feat: apply nested sftp configs and reload them live"
```

---

### Task 7: Document the fork, verify, and package the VSIX

**Files:**
- Modify: `README.md`
- Modify: `CHANGELOG.md`
- Modify: `docs/options.md`
- Create: `sftp-neo-multi-1.0.0.vsix` (generated artifact, do not commit)

**Interfaces:**
- Consumes: completed implementation from tasks 1-6.
- Produces: final VSIX and updated docs.

- [ ] **Step 1: Add fork notice to README**

Run in `D:\code\project\sftp-neo-multi`:

```powershell
node -e "const fs=require('fs'); const notice='# SFTP Neo Multi\n\nFork of SFTP Neo by Philip Daoud. This fork adds support for `.vscode/sftp.json` in any folder of a workspace: the nearest config wins for files under its folder, and directories listed in that config\'s `ignore` are not scanned. Keep the upstream MIT license notice (see LICENSE).\n\nUpstream project: https://github.com/philipdaoud/sftp-neo\n\n---\n\n'; const content=fs.readFileSync('README.md','utf8'); if(!content.startsWith('# SFTP Neo Multi')){ fs.writeFileSync('README.md', notice+content, 'utf8'); }"
```

- [ ] **Step 2: Add changelog entry**

Run:

```powershell
node -e "const fs=require('fs'); const entry='## 1.0.0\n\n### Features\n\n* Support `.vscode/sftp.json` in any folder of a workspace. The nearest config wins for files under its folder, `context` resolves relative to the config folder, and configs are discovered/reloaded live.\n* Discovery scans all folders by default; directories listed in the nearest config\'s `ignore` are pruned.\n\n'; const content=fs.readFileSync('CHANGELOG.md','utf8'); if(!content.startsWith('## 1.0.0')){ fs.writeFileSync('CHANGELOG.md', entry+content, 'utf8'); }"
```

- [ ] **Step 3: Update context documentation**

Run:

```powershell
node -e "const fs=require('fs'); let content=fs.readFileSync('docs/options.md','utf8'); const oldText='`context` is a path relative to the workspace root. Files under it belong to\nthis configuration and map onto `remotePath`:'; const newText='Each `<dir>/.vscode/sftp.json` is discovered in any workspace folder and uses `<dir>` as its local root. The nearest config wins for files under its folder. `context` is a path relative to that config folder (the workspace root for the root config). Files under it belong to this configuration and map onto `remotePath`:'; if(content.includes(oldText)){ content=content.replace(oldText,newText); fs.writeFileSync('docs/options.md',content,'utf8'); }"
```

- [ ] **Step 4: Run full verification and package**

Run:

```powershell
npm test -- --runInBand
npm run lint
npm run compile
npx --yes @vscode/vsce package --allow-missing-repository --out sftp-neo-multi-1.0.0.vsix
Test-Path -LiteralPath sftp-neo-multi-1.0.0.vsix
```

Expected: tests pass, lint exits 0, compile succeeds, VSIX file exists (`True`).

- [ ] **Step 5: Commit docs and ignore VSIX**

Run:

```powershell
Add-Content -Path .gitignore -Value '*.vsix'
git add README.md CHANGELOG.md docs/options.md .gitignore
git commit -m "docs: document nested config support and package fork"
```

- [ ] **Step 6: Report publish handoff**

Report to the user:

- VSIX path: `D:\code\project\sftp-neo-multi\sftp-neo-multi-1.0.0.vsix`.
- Before publishing: replace `"publisher": "local"` in `package.json` with the Marketplace publisher ID, then re-run `npx --yes @vscode/vsce package --allow-missing-repository --out sftp-neo-multi-1.0.0.vsix`.
- Publish with their PAT: set `VSCE_PAT` in the environment and run `npx --yes @vscode/vsce publish --allow-missing-repository` from the repo.
- Disable/uninstall the original SFTP Neo extension while testing the fork because both use `sftp.*` command/view IDs.
