import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { readdirSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { AuthManager } from "./auth/manager.js";
import { AnaplanClient } from "./api/client.js";
import { WorkspacesApi } from "./api/workspaces.js";
import { ModelsApi } from "./api/models.js";
import { ListsApi } from "./api/lists.js";
import { TransactionalApi } from "./api/transactional.js";
import { SessionCacheManager } from "./session/cache.js";
import { registerReportingTools } from "./tools/reporting.js";

export function createServer(): McpServer {
  const auth = AuthManager.fromEnv();
  const client = new AnaplanClient(auth);

  const workspaces = new WorkspacesApi(client);
  const models = new ModelsApi(client);
  const lists = new ListsApi(client);
  const transactional = new TransactionalApi(client);
  const cache = new SessionCacheManager();

  const __dirname = dirname(fileURLToPath(import.meta.url));
  const commandsDir = join(__dirname, "../.claude/commands");
  let instructions = "";
  try {
    instructions = readdirSync(commandsDir)
      .filter(f => f.endsWith(".md"))
      .sort()
      .map(f => readFileSync(join(commandsDir, f), "utf-8"))
      .join("\n\n---\n\n");
  } catch {
    // commands dir may not exist in all deployments
  }

  const server = new McpServer(
    { name: "anaplan-user-mcp", version: "1.0.0" },
    instructions ? { instructions } : {},
  );

  registerReportingTools(server, {
    workspaces,
    models,
    lists,
    transactional,
    cache,
  });

  return server;
}
