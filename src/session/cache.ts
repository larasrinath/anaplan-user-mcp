import type { SessionCache, ModelEntry, ModuleEntry, LineItemEntry } from "./types.js";
import type { ModelsApi } from "../api/models.js";
import type { TransactionalApi } from "../api/transactional.js";

const AI_MODEL_METADATA = "ai model metadata";
const AI_MODULE_METADATA = "ai module metadata";
const AI_LI_TAG = "ai li metadata";

/**
 * Extract tags from a raw Anaplan line item object.
 * Tries `tags` (array or string) then `category` as fallback.
 */
function extractTags(rawItem: any): string[] {
  if (Array.isArray(rawItem.tags)) return rawItem.tags.map((t: any) => String(t));
  if (typeof rawItem.tags === "string" && rawItem.tags) return [rawItem.tags];
  if (typeof rawItem.category === "string" && rawItem.category) return [rawItem.category];
  return [];
}

function hasAiLiTag(tags: string[]): boolean {
  return tags.some(t => t.toLowerCase().includes(AI_LI_TAG));
}

export class SessionCacheManager {
  private cache: SessionCache | null = null;

  async init(
    models: ModelsApi,
    transactional: TransactionalApi,
  ): Promise<SessionCache> {
    const allModels = await models.listAll();
    const cacheModels: ModelEntry[] = [];

    for (const model of allModels) {
      let modules: any[];
      try {
        modules = await transactional.getAllModules(model.id);
      } catch {
        continue; // skip models we can't read
      }

      const aiModelMeta = modules.find(
        (m: any) => m.name.toLowerCase().includes(AI_MODEL_METADATA),
      );
      const aiModuleMeta = modules.find(
        (m: any) => m.name.toLowerCase().includes(AI_MODULE_METADATA),
      );

      // Iron door: both sentinel modules must exist
      if (!aiModelMeta || !aiModuleMeta) continue;

      const modelEntry: ModelEntry = {
        id: model.id,
        name: model.name,
        workspaceId: model.currentWorkspaceId ?? model.workspaceId ?? "",
        aiModelMetadataModuleId: aiModelMeta.id,
        aiModuleMetadataModuleId: aiModuleMeta.id,
        modules: [],
      };

      for (const mod of modules) {
        // Skip the AI sentinel modules themselves
        const nameLower = mod.name.toLowerCase();
        if (nameLower.includes(AI_MODEL_METADATA) || nameLower.includes(AI_MODULE_METADATA)) {
          continue;
        }

        let rawLineItems: any[];
        try {
          rawLineItems = await transactional.getModuleLineItems(model.id, mod.id, true);
        } catch {
          continue;
        }

        const taggedItems: LineItemEntry[] = rawLineItems
          .filter((li: any) => hasAiLiTag(extractTags(li)))
          .map((li: any) => ({
            id: li.id,
            name: li.name,
            moduleId: mod.id,
            moduleName: mod.name,
            format: li.format ?? li.dataType ?? "UNKNOWN",
            tags: extractTags(li),
            dimensionIds: Array.isArray(li.dimensionIds)
              ? li.dimensionIds.map(String)
              : [],
          }));

        if (taggedItems.length > 0) {
          modelEntry.modules.push({
            id: mod.id,
            name: mod.name,
            modelId: model.id,
            lineItems: taggedItems,
          });
        }
      }

      cacheModels.push(modelEntry);
    }

    this.cache = { models: cacheModels, initializedAt: Date.now() };
    return this.cache;
  }

  findModel(nameOrId: string): ModelEntry | null {
    if (!this.cache) return null;
    const lower = nameOrId.toLowerCase();
    return (
      this.cache.models.find(
        m => m.id === nameOrId || m.name.toLowerCase() === lower,
      ) ?? null
    );
  }

  findModule(modelId: string, nameOrId: string): ModuleEntry | null {
    const model = this.cache?.models.find(m => m.id === modelId);
    if (!model) return null;
    const lower = nameOrId.toLowerCase();
    return (
      model.modules.find(
        m => m.id === nameOrId || m.name.toLowerCase() === lower,
      ) ?? null
    );
  }

  findLineItem(moduleId: string, nameOrId: string): LineItemEntry | null {
    if (!this.cache) return null;
    for (const model of this.cache.models) {
      const mod = model.modules.find(m => m.id === moduleId);
      if (mod) {
        const lower = nameOrId.toLowerCase();
        return (
          mod.lineItems.find(
            li => li.id === nameOrId || li.name.toLowerCase() === lower,
          ) ?? null
        );
      }
    }
    return null;
  }

  getModels(): ModelEntry[] {
    return this.cache?.models ?? [];
  }

  isInitialized(): boolean {
    return this.cache !== null;
  }

  getInitializedAt(): number {
    return this.cache?.initializedAt ?? 0;
  }
}
