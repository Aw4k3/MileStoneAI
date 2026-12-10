import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';

describe('Milestone AI MCP Server — Real Subprocess stdio E2E', () => {
  it('spawns mcp/stdio.mjs via StdioClientTransport, lists primitives, and executes deterministic tools cleanly', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['mcp/stdio.mjs'],
      cwd: process.cwd(),
      env: {
        ...process.env,
        GEMINI_API_KEY: '',
        SUPABASE_URL: '',
        VITE_SUPABASE_URL: '',
        SUPABASE_ANON_KEY: '',
        VITE_SUPABASE_ANON_KEY: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        MILESTONE_USER_JWT: '',
        MILESTONE_MCP_USER_ID: '',
      },
      stderr: 'pipe',
    });

    const client = new Client(
      { name: 'vitest-stdio-e2e', version: '1.0.0' },
      { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() }
    );

    try {
      await client.connect(transport);

      const tools = await client.listTools();
      expect(tools.tools.length).toBe(9);

      const capabilities = await client.callTool({
        name: 'get_available_capabilities',
        arguments: {},
      });
      expect(capabilities.isError).toBeFalsy();
      const capObj = capabilities.structuredContent as Record<string, unknown>;
      expect((capObj.runtimeStatus as Record<string, unknown>).authMode).toBe('local_stdio');
      expect((capObj.runtimeStatus as Record<string, unknown>).llmConfigured).toBe(false);

      const analysis = await client.callTool({
        name: 'analyze_text',
        arguments: {
          title: 'MCP Stdio Check',
          text: '# Transport\n\n`StdioServerTransport` communicates via stdin and stdout JSON-RPC.',
        },
      });
      expect(analysis.isError).toBeFalsy();
      const analyzed = analysis.structuredContent as Record<string, unknown>;
      expect(Number(analyzed.estimatedTokens)).toBeGreaterThan(5);

      // Auth/DB-gated tool fails gracefully with structured JSON error payload when local stdio is unauthenticated
      const unauthUsage = await client.callTool({
        name: 'get_token_usage',
        arguments: { days: 7 },
      });
      expect(unauthUsage.isError).toBe(true);
      const firstBlock = Array.isArray(unauthUsage.content) ? unauthUsage.content[0] : null;
      const errText =
        firstBlock && typeof firstBlock === 'object' && 'text' in firstBlock
          ? String(firstBlock.text)
          : '{}';
      expect(JSON.parse(errText).code).toBe('AUTH_ERROR');
    } finally {
      await transport.close();
    }
  });
});
