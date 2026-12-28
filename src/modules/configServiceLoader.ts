import { getConfigDir } from './configDiscovery';

export interface ConfigLoaderDeps {
  readConfigs: (configPath: string) => Promise<any[]>;
  findServicesByConfigPath: (configPath: string) => any[];
  disposeService: (service: any) => void;
  createFileService: (
    config: any,
    configDir: string,
    configPath: string,
    workspaceRoot: string
  ) => void;
  reportError: (error: Error, context?: string) => void;
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export async function loadConfigFile(
  configPath: string,
  deps: ConfigLoaderDeps,
  workspaceRoot = getConfigDir(configPath)
): Promise<boolean> {
  let configs: any[];
  try {
    configs = await deps.readConfigs(configPath);
  } catch (error) {
    deps.reportError(toError(error), `load config ${configPath}`);
    return false;
  }

  deps.findServicesByConfigPath(configPath).forEach(service => deps.disposeService(service));
  const configDir = getConfigDir(configPath);

  for (const config of configs) {
    try {
      deps.createFileService(config, configDir, configPath, workspaceRoot);
    } catch (error) {
      deps.reportError(toError(error), `load config ${configPath}`);
    }
  }

  return true;
}
