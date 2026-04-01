# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run build        # TypeScript → dist/
npm run dev          # Run with tsx (no build step)
npm run typecheck    # tsc --noEmit
npm start            # node dist/index.js (requires build first)
```

Auth is configured via environment variables: `ANAPLAN_USERNAME`/`ANAPLAN_PASSWORD`, `ANAPLAN_CLIENT_ID`, or `ANAPLAN_CERTIFICATE_PATH`/`ANAPLAN_PRIVATE_KEY_PATH`. The server runs on stdio (MCP transport).

## Architecture

This is a **read-only, session-cached** MCP server for Anaplan business users. It exposes 5 tools (not 68 like its sibling `anaplan-mcp`). The auth layer, HTTP client, transport, and format utility are copied verbatim from `anaplan-mcp` — the API files have write methods stripped.

**Flow:** `index.ts` → `server.ts:createServer()` → wires `AuthManager.fromEnv()` → `AnaplanClient` → API classes + `SessionCacheManager` → registers 5 tools via `registerReportingTools()`.

### Iron Door

The core design constraint. `SessionCacheManager.init()` scans all models and only admits those with **both** an "AI Model Metadata" and an "AI Module Metadata" module (case-insensitive `includes`). Within admitted models, only line items tagged "AI LI Metadata" are cached. All data tools check `cache.isInitialized()` and resolve against the cache — if a model/module isn't cached, the tool refuses.

### Session Cache (`src/session/`)

`SessionCacheManager` holds a `SessionCache` in memory: `ModelEntry[] → ModuleEntry[] → LineItemEntry[]`. Populated once by `init_session`, then all tools read from it. Lookup methods: `findModel(nameOrId)`, `findModule(modelId, nameOrId)`, `findLineItem(moduleId, nameOrId)` — all case-insensitive name or exact ID match.

### Tools (`src/tools/reporting.ts`)

Five tools registered on `McpServer` with Zod schemas:
- `identify_user` — workspaces list, no iron door
- `init_session` — populates cache, reports which models passed
- `list_accessible_models` — table from cache
- `read_module_summary` — compound: resolves list dimensions to `topLevelItem` from list metadata, reads cells via `readCellsWithPages` with auto-computed pages
- `read_module_detail` — same but accepts explicit `pages: Record<string, string>` for drill-down

### API Layer (`src/api/`)

Read-only subset. `AnaplanClient` handles retries (429 + 5xx), pagination (`getAll`), and 30s timeouts. `TransactionalApi` is the primary data layer — has `readCellsWithPages(modelId, viewId, pages?)` using Anaplan's `?pages=dimId:itemId` format. Response truncation at 50K chars.

### Auth (`src/auth/`)

Three providers behind `AuthProvider` interface: Basic, Certificate (v1/v2 nonce), OAuth (device grant + authorization code). `AuthManager` auto-detects from env vars (cert > OAuth > basic) and refreshes tokens 5 min before the 35-min expiry.

## Key Constraints

- **No writes.** No `writeCells`, `addListItems`, no bulk imports/exports, no admin ops.
- **No raw IDs to users.** Tools use names; hex IDs stay internal.
- `src/api/dimensions.ts` and `src/api/modules.ts` are available but not wired into server.ts — they exist for potential future use by the session cache or tools.
- Server instructions are loaded from `.claude/commands/*.md` at startup and passed to the MCP server's `instructions` field.
