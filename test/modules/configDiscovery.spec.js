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
