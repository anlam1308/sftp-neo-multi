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
