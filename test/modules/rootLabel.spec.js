const { getExplorerRootLabel } = require('../../src/modules/remoteExplorer/rootLabel');

describe('getExplorerRootLabel', () => {
  test('uses the selected profile key first', () => {
    expect(
      getExplorerRootLabel({
        selectedProfile: 'daicathay_excel_real',
        configName: 'daicathay_excel',
        serviceName: 'daicathay_excel',
        fallback: '/remote/path',
      })
    ).toBe('daicathay_excel_real');
  });

  test('falls back to config name, service name, then remote path basename', () => {
    expect(
      getExplorerRootLabel({
        selectedProfile: null,
        configName: 'config-name',
        serviceName: 'service-name',
        fallback: 'remote-path',
      })
    ).toBe('config-name');

    expect(
      getExplorerRootLabel({
        selectedProfile: null,
        serviceName: 'service-name',
        fallback: 'remote-path',
      })
    ).toBe('service-name');

    expect(
      getExplorerRootLabel({
        selectedProfile: null,
        fallback: 'remote-path',
      })
    ).toBe('remote-path');
  });
});
