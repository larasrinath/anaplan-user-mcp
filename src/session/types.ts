export interface LineItemEntry {
  id: string;
  name: string;
  moduleId: string;
  moduleName: string;
  format: string;
  tags: string[];
  dimensionIds: string[];
}

export interface ModuleEntry {
  id: string;
  name: string;
  modelId: string;
  lineItems: LineItemEntry[];
}

export interface ModelEntry {
  id: string;
  name: string;
  workspaceId: string;
  aiModelMetadataModuleId: string;
  aiModuleMetadataModuleId: string;
  modules: ModuleEntry[];
}

export interface SessionCache {
  models: ModelEntry[];
  initializedAt: number;
}
