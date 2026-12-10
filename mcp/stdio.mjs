// mcp/stdio.mjs
// Official @modelcontextprotocol/sdk stdio server entrypoint for desktop MCP clients (Claude Desktop, Cursor, Antigravity).

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMilestoneMcpServer } from '../supabase/functions/_shared/mcp/serverFactory.ts';
import { resolveLocalMcpRuntimeContext } from './localRuntime.mjs';

async function main() {
  const ctx = await resolveLocalMcpRuntimeContext({ authMode: 'local_stdio' });
  const server = createMilestoneMcpServer(ctx);
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    await server.close().catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await server.connect(transport);
  ctx.logger?.info('mcp_stdio_ready', {
    hasUser: Boolean(ctx.userId),
    hasDb: Boolean(ctx.db),
    hasProvider: Boolean(ctx.provider),
  });
}

main().catch((err) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'error', service: 'mcp-stdio', event: 'startup_failed', message: err?.message || String(err) })}\n`
  );
  process.exit(1);
});
