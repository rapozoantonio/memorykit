/**
 * MCP Server setup and tool registration
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

// Read version from package.json at runtime — prevents version drift
const _pkgPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "package.json",
);
const _pkg = JSON.parse(readFileSync(_pkgPath, "utf-8")) as { version: string };
import {
  isProjectInitialized,
  isGlobalInitialized,
} from "./storage/scope-resolver.js";
import { storeMemoryTool, handleStoreMemory } from "./tools/store-memory.js";
import {
  retrieveContextTool,
  handleRetrieveContext,
} from "./tools/retrieve-context.js";
import { updateMemoryTool, handleUpdateMemory } from "./tools/update-memory.js";
import { forgetMemoryTool, handleForgetMemory } from "./tools/forget-memory.js";
import { consolidateTool, handleConsolidate } from "./tools/consolidate.js";
import { listMemoriesTool, handleListMemories } from "./tools/list-memories.js";
import {
  initializeMemoryTool,
  handleInitializeMemory,
} from "./tools/initialize-memory.js";

/**
 * Create and configure MCP server
 */
export function createServer(): Server {
  const server = new Server(
    {
      name: "memorykit",
      version: _pkg.version,
    },
    {
      capabilities: {
        tools: {},
      },
      instructions:
        "Before any task: call retrieve_context with a narrow query (module name, bug, topic) — not generic. " +
        "After work: call store_memory for architecture decisions (facts), bugs+root causes (episodes), or conventions (procedures). " +
        "Call initialize_memory if other tools return initialization errors.",
    },
  );

  // Register tool list handler
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      { ...initializeMemoryTool, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
      { ...storeMemoryTool, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
      { ...retrieveContextTool, annotations: { readOnlyHint: true, openWorldHint: false } },
      { ...updateMemoryTool, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } },
      { ...forgetMemoryTool, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } },
      { ...consolidateTool, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } },
      { ...listMemoriesTool, annotations: { readOnlyHint: true, openWorldHint: false } },
    ],
  }));

  // Register tool call handler
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    if (!args) {
      return {
        content: [
          {
            type: "text",
            text: "Error: No arguments provided",
          },
        ],
        isError: true,
      };
    }

    try {
      switch (name) {
        case "initialize_memory":
          return await handleInitializeMemory(args);

        case "store_memory":
          return await handleStoreMemory(args);

        case "retrieve_context":
          return await handleRetrieveContext(args);

        case "update_memory":
          return await handleUpdateMemory(args);

        case "forget_memory":
          return await handleForgetMemory(args);

        case "consolidate":
          return await handleConsolidate(args);

        case "list_memories":
          return await handleListMemories(args);

        default:
          return {
            content: [
              {
                type: "text",
                text: `Unknown tool: ${name}`,
              },
            ],
            isError: true,
          };
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      console.error(`Error handling tool ${name}:`, error);

      return {
        content: [
          {
            type: "text",
            text: `Error: ${errorMessage}`,
          },
        ],
        isError: true,
      };
    }
  });

  return server;
}

/**
 * Start MCP server with stdio transport
 */
export async function startServer(): Promise<void> {
  if (!isProjectInitialized() && !isGlobalInitialized()) {
    console.error(
      '[MemoryKit] No memory directory found. Run "memorykit init" in your project ' +
        '(or "memorykit init --global") before starting the server.',
    );
    process.exit(1);
  }

  const server = createServer();
  const transport = new StdioServerTransport();

  process.on("SIGTERM", () => process.exit(0));
  process.on("SIGINT", () => process.exit(0));

  // onnxruntime-node (an optional native dependency, loaded transitively via
  // @xenova/transformers) probes its binding asynchronously on some platforms;
  // a failed probe rejects outside any promise this code awaits. Embedding
  // generation itself already degrades gracefully on failure (see embedding.ts),
  // so this only prevents that unrelated probe from taking down the process.
  process.on("unhandledRejection", (reason) => {
    console.error("[MemoryKit] Unhandled rejection (non-fatal):", reason);
  });

  await server.connect(transport);

  console.error("[MemoryKit] MCP server ready");
}
