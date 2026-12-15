import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerTools } from "./tools";

const SERVER_NAME = "tokenscope";
const SERVER_VERSION = "0.1.0";

/** A fresh server per request: the endpoint keeps no sessions, so nothing carries between calls. */
export function createMcpServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  registerTools(server);
  return server;
}
