import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { WorkspacesApi } from "../api/workspaces.js";
import type { ModelsApi } from "../api/models.js";
import type { ListsApi } from "../api/lists.js";
import type { TransactionalApi } from "../api/transactional.js";
import type { SessionCacheManager } from "../session/cache.js";
import { formatTable } from "./format.js";

export interface ReportingContext {
  workspaces: WorkspacesApi;
  models: ModelsApi;
  lists: ListsApi;
  transactional: TransactionalApi;
  cache: SessionCacheManager;
}

function text(t: string) {
  return { content: [{ type: "text" as const, text: t }] };
}

function requireSession(cache: SessionCacheManager): string | null {
  if (!cache.isInitialized()) {
    return "Session not initialized. Call init_session first.";
  }
  return null;
}

export function registerReportingTools(server: McpServer, ctx: ReportingContext): void {
  const { workspaces, lists, transactional, cache } = ctx;

  // ─── identify_user ─────────────────────────────────────────────
  server.tool(
    "identify_user",
    "List the Anaplan workspaces accessible to the current credentials. Call this first to understand what the user can see.",
    {},
    async () => {
      const ws = await workspaces.list();
      if (ws.length === 0) {
        return text("No workspaces accessible with the current credentials.");
      }
      const { table, footer } = formatTable(
        ws,
        [
          { header: "Name", key: "name" },
          { header: "ID", key: "id" },
        ],
        "workspaces",
      );
      return text([table, footer].filter(Boolean).join("\n\n"));
    },
  );

  // ─── init_session ──────────────────────────────────────────────
  server.tool(
    "init_session",
    "Scan all accessible models, admit only those with AI Model Metadata and AI Module Metadata sentinel modules, cache their modules and tagged line items. Must be called once before any data-reading tool.",
    {},
    async () => {
      const sessionCache = await cache.init(
        // We pass through the models API via transactional — cache.init uses models.listAll()
        // The cache constructor receives what it needs from the server wiring
        ctx.models,
        transactional,
      );

      const models = sessionCache.models;
      if (models.length === 0) {
        return text(
          "No AI-layer models found. Models must contain both an \"AI Model Metadata\" module and an \"AI Module Metadata\" module to be accessible through this server.",
        );
      }

      const lines = [
        `Session initialized at ${new Date(sessionCache.initializedAt).toISOString()}.`,
        "",
        `**${models.length} model(s)** passed the iron-door check:`,
        "",
      ];

      for (const m of models) {
        const liCount = m.modules.reduce((sum, mod) => sum + mod.lineItems.length, 0);
        lines.push(
          `- **${m.name}** — ${m.modules.length} module(s), ${liCount} tagged line item(s)`,
        );
      }

      lines.push("", "Use `list_accessible_models` or `read_module_summary` next.");
      return text(lines.join("\n"));
    },
  );

  // ─── list_accessible_models ────────────────────────────────────
  server.tool(
    "list_accessible_models",
    "List all AI-layer models from the session cache with their modules and line item counts. Requires init_session.",
    {},
    async () => {
      const err = requireSession(cache);
      if (err) return text(err);

      const models = cache.getModels();
      if (models.length === 0) {
        return text("No accessible models in session cache.");
      }

      const rows = models.map(m => ({
        name: m.name,
        workspace: m.workspaceId,
        modules: String(m.modules.length),
        lineItems: String(
          m.modules.reduce((sum, mod) => sum + mod.lineItems.length, 0),
        ),
      }));

      const { table, footer } = formatTable(
        rows,
        [
          { header: "Model", key: "name" },
          { header: "Workspace", key: "workspace" },
          { header: "Modules", key: "modules" },
          { header: "Line Items", key: "lineItems" },
        ],
        "models",
      );
      return text([table, footer].filter(Boolean).join("\n\n"));
    },
  );

  // ─── read_module_summary ───────────────────────────────────────
  server.tool(
    "read_module_summary",
    "Read a pre-computed rollup of a module's data. Automatically resolves list dimensions to their topLevelItem for aggregated results. One call returns line item metadata + cell data.",
    {
      model: z.string().describe("Model name (from list_accessible_models)"),
      module: z.string().describe("Module name within the model"),
    },
    async ({ model: modelName, module: moduleName }) => {
      const err = requireSession(cache);
      if (err) return text(err);

      // Resolve model
      const modelEntry = cache.findModel(modelName);
      if (!modelEntry) {
        return text(
          `Model "${modelName}" not found in session cache. It may not have AI-layer metadata modules configured. Use list_accessible_models to see available models.`,
        );
      }

      // Resolve module
      const modEntry = cache.findModule(modelEntry.id, moduleName);
      if (!modEntry) {
        const available = modelEntry.modules.map(m => m.name).join(", ");
        return text(
          `Module "${moduleName}" not found in model "${modelEntry.name}". Available modules: ${available || "(none)"}`,
        );
      }

      // Get default view for the module
      let views: any[];
      try {
        views = await transactional.getModuleViews(modelEntry.id, modEntry.id);
      } catch (e: any) {
        return text(`Failed to get views for module "${modEntry.name}": ${e.message}`);
      }

      if (views.length === 0) {
        return text(`Module "${modEntry.name}" has no views. Cannot read data without a view.`);
      }
      const defaultView = views[0];

      // Build pages map from list dimensions → topLevelItem
      const pages: Record<string, string> = {};
      const dimContext: string[] = [];

      for (const li of modEntry.lineItems) {
        for (const dimId of li.dimensionIds) {
          if (pages[dimId]) continue; // already resolved

          try {
            // Try to get list metadata for this dimension
            const listMeta = await lists.getMetadata(
              modelEntry.workspaceId,
              modelEntry.id,
              dimId,
            );

            const topItem =
              listMeta?.topLevelItem ??
              listMeta?.metadata?.topLevelItem ??
              listMeta?.topItem;

            if (topItem) {
              const itemId = typeof topItem === "string" ? topItem : topItem.id;
              const itemName = typeof topItem === "string" ? topItem : topItem.name ?? topItem.id;
              pages[dimId] = itemId;
              dimContext.push(`${listMeta.name ?? dimId} → ${itemName}`);
            }
          } catch {
            // Not a list dimension or no metadata — skip
          }
        }
      }

      // Read cells with page selections
      let cellData: any;
      try {
        cellData = await transactional.readCellsWithPages(
          modelEntry.id,
          defaultView.id,
          Object.keys(pages).length > 0 ? pages : undefined,
        );
      } catch (e: any) {
        return text(`Failed to read data from view "${defaultView.name}": ${e.message}`);
      }

      // Format response
      const sections: string[] = [
        `## ${modelEntry.name} / ${modEntry.name}`,
        "",
        `**View:** ${defaultView.name}`,
        `**Line items:** ${modEntry.lineItems.length}`,
      ];

      if (dimContext.length > 0) {
        sections.push("", "**Rollup dimensions (topLevelItem):**");
        for (const d of dimContext) sections.push(`- ${d}`);
      }

      if (modEntry.lineItems.length > 0) {
        sections.push("", "**Tagged line items:**");
        for (const li of modEntry.lineItems) {
          sections.push(`- ${li.name} (${li.format})`);
        }
      }

      if (cellData?._truncated) {
        sections.push("", `> ${cellData._message}`);
      } else {
        sections.push("", "**Data:**", "```json", JSON.stringify(cellData, null, 2), "```");
      }

      return text(sections.join("\n"));
    },
  );

  // ─── read_module_detail ────────────────────────────────────────
  server.tool(
    "read_module_detail",
    "Read module data with explicit page selections to drill into a specific slice. Use when the user asks to filter by a specific dimension member instead of the top-level rollup.",
    {
      model: z.string().describe("Model name (from list_accessible_models)"),
      module: z.string().describe("Module name within the model"),
      pages: z
        .record(z.string(), z.string())
        .optional()
        .describe(
          "Optional page selections: { dimensionName: itemName }. Overrides the automatic topLevelItem rollup.",
        ),
    },
    async ({ model: modelName, module: moduleName, pages: userPages }) => {
      const err = requireSession(cache);
      if (err) return text(err);

      const modelEntry = cache.findModel(modelName);
      if (!modelEntry) {
        return text(
          `Model "${modelName}" not found in session cache. Use list_accessible_models to see available models.`,
        );
      }

      const modEntry = cache.findModule(modelEntry.id, moduleName);
      if (!modEntry) {
        const available = modelEntry.modules.map(m => m.name).join(", ");
        return text(
          `Module "${moduleName}" not found in model "${modelEntry.name}". Available modules: ${available || "(none)"}`,
        );
      }

      // Get default view
      let views: any[];
      try {
        views = await transactional.getModuleViews(modelEntry.id, modEntry.id);
      } catch (e: any) {
        return text(`Failed to get views for module "${modEntry.name}": ${e.message}`);
      }

      if (views.length === 0) {
        return text(`Module "${modEntry.name}" has no views.`);
      }
      const defaultView = views[0];

      // Resolve user-supplied dimension names to IDs if needed
      // userPages keys could be dimension names — we need IDs for the API
      const resolvedPages: Record<string, string> | undefined = userPages
        ? Object.fromEntries(
            Object.entries(userPages).map(([k, v]) => [k, v]),
          )
        : undefined;

      let cellData: any;
      try {
        cellData = await transactional.readCellsWithPages(
          modelEntry.id,
          defaultView.id,
          resolvedPages,
        );
      } catch (e: any) {
        return text(`Failed to read data: ${e.message}`);
      }

      const sections: string[] = [
        `## ${modelEntry.name} / ${modEntry.name} (detail)`,
        "",
        `**View:** ${defaultView.name}`,
      ];

      if (userPages && Object.keys(userPages).length > 0) {
        sections.push("", "**Page selections:**");
        for (const [dim, item] of Object.entries(userPages)) {
          sections.push(`- ${dim} = ${item}`);
        }
      }

      if (cellData?._truncated) {
        sections.push("", `> ${cellData._message}`);
      } else {
        sections.push("", "**Data:**", "```json", JSON.stringify(cellData, null, 2), "```");
      }

      return text(sections.join("\n"));
    },
  );
}
