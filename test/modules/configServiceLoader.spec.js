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
const workspaceRoot = path.join(path.sep, 'work', 'project');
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

    expect(deps.createFileService).toHaveBeenCalledWith(
      firstConfig,
      configDir,
      configPath,
      configDir
    );
  });

  test('passes the workspace root separately for host-key scoping', async () => {
    const deps = createDeps();

    await expect(loadConfigFile(configPath, deps, workspaceRoot)).resolves.toBe(true);

    expect(deps.createFileService).toHaveBeenCalledWith(
      firstConfig,
      configDir,
      configPath,
      workspaceRoot
    );
  });

  test('disposes existing services only after a valid read', async () => {
    const oldService = { id: 1 };
    const deps = createDeps({
      findServicesByConfigPath: jest.fn(() => [oldService]),
    });

    await loadConfigFile(configPath, deps);

    expect(deps.disposeService).toHaveBeenCalledWith(oldService);
    expect(deps.createFileService).toHaveBeenCalledWith(
      firstConfig,
      configDir,
      configPath,
      configDir
    );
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
