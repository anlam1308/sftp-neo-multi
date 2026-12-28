export function getExplorerRootLabel(input: {
  selectedProfile?: string | null;
  configName?: string;
  serviceName?: string;
  fallback: string;
}): string {
  return input.selectedProfile || input.configName || input.serviceName || input.fallback;
}
