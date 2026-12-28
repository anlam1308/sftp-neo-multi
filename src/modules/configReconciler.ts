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
