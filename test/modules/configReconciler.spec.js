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
