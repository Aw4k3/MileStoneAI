import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { MockLLMProvider } from '../../supabase/functions/_shared/core/llm/mockProvider.ts';
import { handleMcpWebRequest } from '../../supabase/functions/_shared/mcp/httpHandler.ts';
import { SlidingWindowRateLimiter } from '../../supabase/functions/_shared/mcp/rateLimiter.ts';
import { ingestDocumentWorkflow } from '../../supabase/functions/_shared/services/ragService.ts';

function createLocalMcpTestDb() {
  const tables: Record<string, Record<string, unknown>[]> = {
    knowledge_documents: [],
    knowledge_chunks: [],
    knowledge_entities: [],
    knowledge_relationships: [],
    entity_chunk_mentions: [],
    retrieval_events: [],
    token_usage_logs: [],
    conversation_memory: [],
    user_settings: [],
    roadmaps: [],
  };

  const applyFilters = (
    rows: Record<string, unknown>[],
    filters: Array<{ op: 'eq' | 'gte'; col: string; val: unknown }>
  ) =>
    rows.filter((r) =>
      filters.every((f) => {
        if (f.op === 'gte') {
          return String(r[f.col] ?? '') >= String(f.val ?? '');
        }
        return r[f.col] === f.val;
      })
    );

  const wrapChain = <T, M extends Record<string, unknown>>(resolveFn: () => T, methods: M) => {
    const promise = Promise.resolve().then(resolveFn);
    return Object.assign(promise, methods);
  };

  const makeSelectBuilder = (rows: Record<string, unknown>[]) => {
    const filters: Array<{ op: 'eq' | 'gte'; col: string; val: unknown }> = [];
    let sortCol: string | null = null;
    let sortAsc = true;
    let rowLimit = rows.length;

    const resolveRows = () => {
      let res = applyFilters(rows, filters);
      if (sortCol) {
        res = [...res].sort((a, b) => {
          const av = String(a[sortCol!] ?? '');
          const bv = String(b[sortCol!] ?? '');
          return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      return res.slice(0, rowLimit);
    };

    const methods = {
      eq(col: string, val: unknown) {
        filters.push({ op: 'eq', col, val });
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      gte(col: string, val: unknown) {
        filters.push({ op: 'gte', col, val });
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      or() {
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      order(col: string, opts?: { ascending?: boolean }) {
        sortCol = col;
        sortAsc = opts?.ascending !== false;
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      limit(n: number) {
        rowLimit = n;
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      maybeSingle: async () => ({ data: resolveRows()[0] ?? null, error: null }),
      single: async () => ({ data: resolveRows()[0] ?? null, error: null }),
    };

    return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
  };

  let idSeq = 1;

  return {
    tables,
    from(table: string) {
      const target = tables[table] || [];
      return {
        select(cols?: string) {
          if (table === 'knowledge_chunks' && cols?.includes('knowledge_documents')) {
            const joined = tables.knowledge_chunks.map((c) => {
              const parentDoc = tables.knowledge_documents.find((d) => d.id === c.document_id);
              return {
                ...c,
                knowledge_documents: parentDoc
                  ? { title: parentDoc.title, status: parentDoc.status }
                  : { title: 'Doc', status: 'ready' },
              };
            });
            return makeSelectBuilder(joined);
          }
          return makeSelectBuilder(target);
        },
        insert(payload: Record<string, unknown> | Record<string, unknown>[]) {
          const list = Array.isArray(payload) ? payload : [payload];
          const inserted = list.map((row) => {
            const next = {
              id: row.id || `${table}-${idSeq++}`,
              created_at: row.created_at || new Date().toISOString(),
              ...row,
            };
            target.push(next);
            return next;
          });
          return wrapChain(() => ({ data: inserted, error: null }), {
            select() {
              return wrapChain(() => ({ data: inserted, error: null }), {
                single: async () => ({ data: inserted[0], error: null }),
              });
            },
          });
        },
        upsert(payload: Record<string, unknown>) {
          const idx = target.findIndex(
            (r) => r.user_id === payload.user_id && r.roadmap_id === payload.roadmap_id
          );
          if (idx >= 0) {
            target[idx] = { ...target[idx], ...payload };
          } else {
            target.push({ id: `${table}-${idSeq++}`, ...payload });
          }
          return Promise.resolve({ data: null, error: null });
        },
        update(patch: Record<string, unknown>) {
          const filters: Array<{ col: string; val: unknown }> = [];
          const runUpdate = () => {
            const matched: Record<string, unknown>[] = [];
            for (let i = 0; i < target.length; i += 1) {
              if (filters.every((f) => target[i][f.col] === f.val)) {
                target[i] = { ...target[i], ...patch };
                matched.push(target[i]);
              }
            }
            return matched;
          };
          const methods = {
            eq(col: string, val: unknown) {
              filters.push({ col, val });
              return wrapChain(() => ({ data: runUpdate(), error: null }), methods);
            },
            select() {
              return wrapChain(() => ({ data: runUpdate(), error: null }), {
                single: async () => ({ data: runUpdate()[0] ?? null, error: null }),
              });
            },
          };
          return methods;
        },
      };
    },
  };
}

function createNodeHttpBridge(
  handler: (req: Request) => Promise<Response>
): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const bodyBuf = Buffer.concat(chunks);
      const url = `http://${req.headers.host || '127.0.0.1'}${req.url || '/'}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) {
          for (const item of v) headers.append(k, item);
        } else if (v !== undefined) {
          headers.set(k, v);
        }
      }
      const webReq = new Request(url, {
        method: req.method || 'GET',
        headers,
        body: req.method === 'POST' || req.method === 'PUT' ? bodyBuf : undefined,
      });
      const webRes = await handler(webReq);
      const outHeaders: Record<string, string> = {};
      webRes.headers.forEach((value, key) => {
        outHeaders[key] = value;
      });
      res.writeHead(webRes.status, outHeaders);
      const buf = Buffer.from(await webRes.arrayBuffer());
      res.end(buf);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}/mcp` });
    });
  });
}

describe('Milestone AI MCP Server — Streamable HTTP, Security & Primitives', () => {
  const db = createLocalMcpTestDb();
  const provider = new MockLLMProvider({
    handler: () => 'Grounded answer citing `AuthToken` and `RateWindowQuota` [1].',
  });

  let httpServer: http.Server;
  let mcpEndpoint = '';
  let alphaDocId = '';
  let betaDocId = '';

  beforeAll(async () => {
    // Seed documents for two distinct tenants to verify strict tenant isolation
    const d1 = await ingestDocumentWorkflow(
      { db, userId: 'user-alpha', provider },
      {
        title: 'Alpha Auth Pipeline',
        content: '# Auth\n\n`AuthToken` depends on `SessionVerifier` before forwarding requests to `QuotaCoordinator`.',
      }
    );
    alphaDocId = String((d1.document as Record<string, unknown>).id);

    await ingestDocumentWorkflow(
      { db, userId: 'user-alpha', provider },
      {
        title: 'Alpha Quota Engine',
        content: '# Quotas\n\n`QuotaCoordinator` enforces `RateWindowQuota` per user isolate.',
      }
    );

    const dBeta = await ingestDocumentWorkflow(
      { db, userId: 'user-beta', provider },
      {
        title: 'Beta Secret Design',
        content: '# Secret\n\nConfidential roadmap notes exclusively belonging to tenant beta.',
      }
    );
    betaDocId = String((dBeta.document as Record<string, unknown>).id);

    db.tables.roadmaps.push(
      {
        id: '11111111-1111-4111-8111-111111111111',
        user_id: 'user-alpha',
        title: 'Rust & Distributed Systems',
        goal_summary: 'Master async runtime internals and backpressure.',
        difficulty: 'intermediate',
        duration_months: 4,
        pacing: 'weekly',
        status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        user_id: 'user-beta',
        title: 'Private Beta Roadmap',
        goal_summary: 'Must never appear for user-alpha.',
        difficulty: 'beginner',
        duration_months: 2,
        pacing: 'daily',
        status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
    );

    const bridge = await createNodeHttpBridge((req) =>
      handleMcpWebRequest(
        req,
        async (incomingReq) => {
          const auth = incomingReq.headers.get('authorization') || '';
          if (auth === 'Bearer token-alpha') {
            return {
              context: {
                userId: 'user-alpha',
                authMode: 'supabase_jwt',
                db,
                provider,
                rateLimiter: new SlidingWindowRateLimiter(),
              },
            };
          }
          if (auth === 'Bearer token-beta') {
            return {
              context: {
                userId: 'user-beta',
                authMode: 'supabase_jwt',
                db,
                provider,
                rateLimiter: new SlidingWindowRateLimiter(),
              },
            };
          }
          return {
            errorResponse: new Response(JSON.stringify({ error: 'Authentication required' }), {
              status: 401,
              headers: { 'Content-Type': 'application/json' },
            }),
          };
        },
        {
          corsHeaders: { 'Access-Control-Allow-Origin': 'http://localhost:5173' },
          enableJsonResponse: true,
        }
      )
    );
    httpServer = bridge.server;
    mcpEndpoint = bridge.baseUrl;
  });

  afterAll(async () => {
    if (!httpServer) return;
    httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  });

  it('connects a real external Streamable HTTP client, discovers primitives, and executes tools & resources', async () => {
    const client = new Client(
      { name: 'vitest-streamable-client', version: '1.0.0' },
      { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() }
    );
    const transport = new StreamableHTTPClientTransport(new URL(mcpEndpoint), {
      requestInit: {
        headers: { Authorization: 'Bearer token-alpha' },
      },
    });

    await client.connect(transport);

    const toolsRes = await client.listTools();
    const toolNames = toolsRes.tools.map((t) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        'get_available_capabilities',
        'get_model_information',
        'analyze_text',
        'get_token_usage',
        'search_documents',
        'retrieve_document',
        'query_knowledge_base',
        'summarize_content',
        'chat_completion',
      ])
    );

    const resourcesRes = await client.listResources();
    const resourceUris = resourcesRes.resources.map((r) => r.uri);
    expect(resourceUris).toEqual(
      expect.arrayContaining([
        'milestone://config/capabilities',
        'milestone://models/catalog',
        'milestone://usage/summary',
        'milestone://knowledge/documents',
        'milestone://knowledge/graph',
        'milestone://roadmaps',
      ])
    );

    const templatesRes = await client.listResourceTemplates();
    expect(templatesRes.resourceTemplates.map((t) => t.uriTemplate)).toContain(
      'milestone://knowledge/document/{documentId}'
    );

    const promptsRes = await client.listPrompts();
    expect(promptsRes.prompts.map((p) => p.name)).toEqual(
      expect.arrayContaining([
        'analyze_document',
        'research_assistant',
        'summarize_material',
        'knowledge_base_qa',
      ])
    );

    // 1. Capabilities check (no secret keys)
    const caps = await client.callTool({ name: 'get_available_capabilities', arguments: {} });
    expect(caps.isError).toBeFalsy();
    const capsJson = caps.structuredContent as Record<string, unknown>;
    expect((capsJson.server as Record<string, unknown>).name).toBe('milestone-ai-mcp');
    expect((capsJson.server as Record<string, unknown>).freeAndOpenSourceOnly).toBe(true);

    // 2. Model information filter check
    const models = await client.callTool({
      name: 'get_model_information',
      arguments: { tier: 'lite', includeRetired: false },
    });
    const modelList = (models.structuredContent as Record<string, unknown>).models as Array<
      Record<string, unknown>
    >;
    expect(modelList.length).toBeGreaterThan(0);
    expect(modelList.every((m) => m.tier === 'lite')).toBe(true);

    // 3. Deterministic text & GraphRAG structure analysis
    const analyzed = await client.callTool({
      name: 'analyze_text',
      arguments: {
        title: 'Security Spec',
        text: '# Auth Flow\n\n`TokenGate` depends on `JwtVerifier` before reaching `UsageLedger`.',
        sampleQuery: 'How does TokenGate connect to UsageLedger?',
      },
    });
    const analyzedData = analyzed.structuredContent as Record<string, unknown>;
    expect(Number(analyzedData.estimatedTokens)).toBeGreaterThan(5);
    expect((analyzedData.chunking as Record<string, unknown>).strategyUsed).toBe('structure_aware');
    expect(Number((analyzedData.graph as Record<string, unknown>).entityCount)).toBeGreaterThanOrEqual(
      2
    );
    expect((analyzedData.queryRoutingPreview as Record<string, unknown>).recommendedStrategy).toBe(
      'graph'
    );

    // 4. Tenant-isolated document search & retrieval
    const searched = await client.callTool({ name: 'search_documents', arguments: {} });
    const docs = (searched.structuredContent as Record<string, unknown>).documents as Array<
      Record<string, unknown>
    >;
    expect(docs).toHaveLength(2);
    expect(docs.some((d) => String(d.title).includes('Beta Secret'))).toBe(false);

    const retrievedAlpha = await client.callTool({
      name: 'retrieve_document',
      arguments: { documentId: alphaDocId },
    });
    expect(retrievedAlpha.isError).toBeFalsy();
    expect(
      ((retrievedAlpha.structuredContent as Record<string, unknown>).document as Record<string, unknown>)
        .title
    ).toBe('Alpha Auth Pipeline');

    // Cross-tenant document retrieval must fail
    const retrievedBeta = await client.callTool({
      name: 'retrieve_document',
      arguments: { documentId: betaDocId },
    });
    expect(retrievedBeta.isError).toBe(true);

    // 5. GraphRAG query across documents
    const kbRes = await client.callTool({
      name: 'query_knowledge_base',
      arguments: {
        query: 'How does AuthToken connect to RateWindowQuota?',
        strategy: 'auto',
      },
    });
    const kbData = kbRes.structuredContent as Record<string, unknown>;
    expect(kbData.strategyUsed).toBe('graph');
    expect(String(kbData.contextBlock)).toContain('QuotaCoordinator');

    // 6. Grounded chat completion + usage tracking verification
    const chatRes = await client.callTool({
      name: 'chat_completion',
      arguments: {
        message: 'How does AuthToken connect to RateWindowQuota?',
        roadmapTitle: 'Rust & Distributed Systems',
        useKnowledgeBase: true,
      },
    });
    expect(chatRes.isError).toBeFalsy();
    const chatData = chatRes.structuredContent as Record<string, unknown>;
    expect(chatData.content).toContain('RateWindowQuota');
    expect((chatData.retrieval as Record<string, unknown>).strategyUsed).toBe('graph');

    const usageRes = await client.callTool({
      name: 'get_token_usage',
      arguments: { days: 30, includeBenchmark: true },
    });
    const usageData = usageRes.structuredContent as Record<string, unknown>;
    expect(usageData.storageReady).toBe(true);
    expect(Number((usageData.summary as Record<string, unknown>).totalRequests)).toBeGreaterThanOrEqual(
      1
    );
    expect(
      Number((usageData.benchmark as Record<string, unknown>).overallSavingsPercent)
    ).toBeGreaterThan(25);

    // 7. Resource reading + Prompt resolution (scoped roadmaps only)
    const roadmapsResource = await client.readResource({ uri: 'milestone://roadmaps' });
    const firstContent = roadmapsResource.contents[0];
    const roadmapsText = 'text' in firstContent ? firstContent.text : '';
    const parsedRoadmaps = JSON.parse(roadmapsText) as {
      roadmaps: Array<{ title: string }>;
    };
    expect(parsedRoadmaps.roadmaps).toHaveLength(1);
    expect(parsedRoadmaps.roadmaps[0].title).toBe('Rust & Distributed Systems');

    const promptRes = await client.getPrompt({
      name: 'knowledge_base_qa',
      arguments: { question: 'How does AuthToken connect to RateWindowQuota?' },
    });
    expect(promptRes.messages[0].role).toBe('user');

    // 8. Summarize content tool & dynamic document ResourceTemplate + graph resource
    const sumRes = await client.callTool({
      name: 'summarize_content',
      arguments: {
        text: 'Async runtimes coordinate backpressure via bounded mpsc channels and cooperative task yielding.',
        maxBullets: 3,
      },
    });
    expect(sumRes.isError).toBeFalsy();
    expect(String((sumRes.structuredContent as Record<string, unknown>).summary)).toContain('AuthToken');

    const docTemplateRes = await client.readResource({
      uri: `milestone://knowledge/document/${alphaDocId}`,
    });
    const docTplText =
      'text' in docTemplateRes.contents[0] ? docTemplateRes.contents[0].text : '{}';
    expect(JSON.parse(docTplText).document.title).toBe('Alpha Auth Pipeline');

    const graphResource = await client.readResource({ uri: 'milestone://knowledge/graph' });
    const graphText = 'text' in graphResource.contents[0] ? graphResource.contents[0].text : '{}';
    expect(JSON.parse(graphText).entities.length).toBeGreaterThan(0);

    await transport.close();
  });

  it('supports stateful Streamable HTTP sessions and enforces cross-user session isolation', async () => {
    const sessions = new Map();
    const statefulBridge = await createNodeHttpBridge((req) =>
      handleMcpWebRequest(
        req,
        async (r) => {
          const auth = r.headers.get('authorization') || '';
          const userId = auth === 'Bearer token-beta' ? 'user-beta' : 'user-alpha';
          return {
            context: {
              userId,
              authMode: 'local_http',
              db,
              provider,
            },
          };
        },
        { sessions, enableJsonResponse: true }
      )
    );

    try {
      const initRes = await fetch(statefulBridge.baseUrl, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-alpha',
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'session-probe', version: '1.0.0' },
          },
        }),
      });
      expect(initRes.status).toBe(200);
      const sessionId = initRes.headers.get('mcp-session-id');
      expect(sessionId).toBeTruthy();

      // Another user trying to hijack the session ID receives 403 Forbidden
      const hijackRes = await fetch(statefulBridge.baseUrl, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-beta',
          'Mcp-Session-Id': sessionId!,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      });
      expect(hijackRes.status).toBe(403);

      // Owner closes session cleanly
      const delRes = await fetch(statefulBridge.baseUrl, {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer token-alpha',
          'Mcp-Session-Id': sessionId!,
        },
      });
      expect(delRes.status).toBeLessThan(400);

      // Closed session returns 404
      const afterCloseRes = await fetch(statefulBridge.baseUrl, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-alpha',
          'Mcp-Session-Id': sessionId!,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
      });
      expect(afterCloseRes.status).toBe(404);
    } finally {
      statefulBridge.server.closeAllConnections?.();
      await new Promise<void>((resolve) => statefulBridge.server.close(() => resolve()));
    }
  });

  it('enforces HTTP 401 unauthorized, 413 payload caps, 429 rate limits, and Zod input errors', async () => {
    // 401 missing JWT
    const unauthRes = await fetch(mcpEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    });
    expect(unauthRes.status).toBe(401);

    // 413 oversized payload (> 256 KB)
    const hugeBody = 'x'.repeat(300_000);
    const oversizedRes = await fetch(mcpEndpoint, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-alpha',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { pad: hugeBody } }),
    });
    expect(oversizedRes.status).toBe(413);

    // Per-user sliding window HTTP rate limit (429)
    const strictLimiter = new SlidingWindowRateLimiter();
    const rateLimitedBridge = await createNodeHttpBridge((req) =>
      handleMcpWebRequest(
        req,
        async () => ({
          context: { userId: 'burst-user', authMode: 'test' },
        }),
        { rateLimiter: strictLimiter, maxRequestsPerMinute: 2, enableJsonResponse: true }
      )
    );

    try {
      const initBody = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'rate-probe', version: '1.0.0' },
        },
      });
      const r1 = await fetch(rateLimitedBridge.baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: initBody,
      });
      const r2 = await fetch(rateLimitedBridge.baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: initBody,
      });
      const r3 = await fetch(rateLimitedBridge.baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: initBody,
      });
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(429);
      expect(r3.headers.get('retry-after')).toBeTruthy();
    } finally {
      rateLimitedBridge.server.closeAllConnections?.();
      await new Promise<void>((resolve) => rateLimitedBridge.server.close(() => resolve()));
    }

    // Invalid Zod argument check via connected client returns structured MCP tool error
    const client = new Client(
      { name: 'vitest-validation-client', version: '1.0.0' },
      { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() }
    );
    const transport = new StreamableHTTPClientTransport(new URL(mcpEndpoint), {
      requestInit: { headers: { Authorization: 'Bearer token-alpha' } },
    });
    await client.connect(transport);
    const badRes = await client.callTool({
      name: 'summarize_content',
      arguments: { text: 'too short' },
    });
    expect(badRes.isError).toBe(true);
    const firstBlock = Array.isArray(badRes.content) ? badRes.content[0] : null;
    const msg = firstBlock && typeof firstBlock === 'object' && 'text' in firstBlock ? String(firstBlock.text) : '';
    expect(msg).toMatch(/Invalid arguments|Too small/i);
    await transport.close();
  });
});
