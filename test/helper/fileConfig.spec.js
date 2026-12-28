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
