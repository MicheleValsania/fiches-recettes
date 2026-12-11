import { createMcpHttpServer } from "./app.js";
import { PROTOCOL_NOTE, readConfig } from "./config.js";

const { problems, config } = readConfig();
if (problems.length) {
  console.error(`[mcp] configuration invalide : ${problems.join(" ")}`);
  process.exit(1);
}

const server = createMcpHttpServer(config);
server.listen(config.port, () => {
  console.log(`[mcp] Fiches Recettes MCP v0 on port ${config.port} → ${config.apiUrl}. ${PROTOCOL_NOTE}`);
});
