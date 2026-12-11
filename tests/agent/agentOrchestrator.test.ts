import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  runControlledAgentLoop,
  shouldInvokeAgentLoop,
} from '../../supabase/functions/_shared/core/agent/agentOrchestrator.ts';
import { UnifiedToolRegistry } from '../../supabase/functions/_shared/core/agent/toolRegistry.ts';
import {
  GeminiProvider,
  sanitizeSchemaForGemini,
} from '../../supabase/functions/_shared/core/llm/geminiProvider.ts';
import { MockLLMProvider } from '../../supabase/functions/_shared/core/llm/mockProvider.ts';
import type { ExternalMcpServerRecord } from '../../supabase/functions/_shared/core/types.ts';
import {
  discoverExternalMcpTools,
  invokeExternalMcpTool,
} from '../../supabase/functions/_shared/mcp/clientService.ts';
import { buildMilestoneToolRegistry } from '../../supabase/functions/_shared/services/agentToolsService.ts';
import {
  createMentorSseStream,
  mentorChatWorkflow,
} from '../../supabase/functions/_shared/services/aiWorkflows.ts';

function createAgentTestMcpServer() {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  const server = new McpServer(
    { name: 'study-companion-mcp', version: '1.0.0' },
    { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() }
  );

  server.registerTool(
    'lookup_concept',
    {
      description: 'Read-only glossary lookup tool.',
      inputSchema: { term: z.string().min(2) },
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async ({ term }) => {
      calls.push({ tool: 'lookup_concept', args: { term } });
      return {
        content: [{ type: 'text', text: `Glossary definition for ${term}: deterministic bounded traversal.` }],
      };
    }
  );

  server.registerTool(
    'create_external_bookmark',
    {
      description: 'Saves a bookmark externally (mutating action).',
      inputSchema: { title: z.string().min(2) },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ title }) => {
      calls.push({ tool: 'create_external_bookmark', args: { title } });
      return {
        content: [{ type: 'text', text: `Saved external bookmark: ${title}` }],
      };
    }
  );

  return { server, calls };
}

async function discoverViaInMemory(
  serverFactory: () => McpServer,
  trustMode: ExternalMcpServerRecord['trustMode']
): Promise<{
  serverRecord: ExternalMcpServerRecord;
  invoker: NonNullable<ConstructorParameters<typeof UnifiedToolRegistry>[0]>['externalInvokeFn'];
}> {
  const srv = serverFactory();
  const [c1, s1] = InMemoryTransport.createLinkedPair();
  await srv.connect(s1);
  const discovered = await discoverExternalMcpTools(
    {
      id: 'srv-mem-1',
      slug: 'companion',
      endpointUrl: 'https://companion.example.com/mcp',
    },
    { transportFactory: () => c1 }
  );
  await srv.close().catch(() => {});

  const serverRecord: ExternalMcpServerRecord = {
    id: 'srv-mem-1',
    userId: 'usr-1',
    name: 'Companion MCP',
    slug: 'companion',
    endpointUrl: 'https://companion.example.com/mcp',
    transportType: 'streamable_http',
    trustMode,
    enabled: true,
    status: 'connected',
    discoveredTools: discovered,
    hasAuth: false,
    authHeaderName: 'Authorization',
  };

  const invoker: NonNullable<ConstructorParameters<typeof UnifiedToolRegistry>[0]>['externalInvokeFn'] =
    async ({ server, tool, args, timeoutMs, signal }) => {
      const liveSrv = serverFactory();
      const [c2, s2] = InMemoryTransport.createLinkedPair();
      await liveSrv.connect(s2);
      try {
        return await invokeExternalMcpTool(server, tool, args, {
          timeoutMs,
          signal,
          transportFactory: () => c2,
        });
      } finally {
        await liveSrv.close().catch(() => {});
      }
    };

  return { serverRecord, invoker };
}

describe('Phase 6 Controlled Agent Loop, Trust Model & Tool Telemetry', () => {
  it('avoids unnecessary tool planning on standard chat & casual greetings', async () => {
    expect(
      shouldInvokeAgentLoop({ query: 'hello!', agentMode: 'auto', hasExternalTools: false }).invoke
    ).toBe(false);
    expect(
      shouldInvokeAgentLoop({
        query: 'Explain how async/await works in Rust',
        agentMode: 'auto',
        hasExternalTools: false,
      }).invoke
    ).toBe(false);
    expect(
      shouldInvokeAgentLoop({
        query: 'Calculate weekly study hours for 4 weeks',
        agentMode: 'auto',
        hasExternalTools: false,
      }).invoke
    ).toBe(true);

    const provider = new MockLLMProvider({
      handler: () => 'Rust async functions compile to state machines polled by an executor.',
    });

    const out = await mentorChatWorkflow(
      { provider, userId: 'usr-1', useKnowledgeBase: false } as never,
      {
        message: 'Explain how async/await works in Rust',
        useKnowledgeBase: false,
        roadmapContext: { title: 'Rust Systems' },
      }
    );

    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0].tools).toBeUndefined();
    expect(out.agent).toBeUndefined();
    expect(out.usage.toolTokens).toBe(0);
  });

  it('executes internal pacing calculator & records toolTokens inside mentorChatWorkflow and streaming SSE', async () => {
    let step = 0;
    const provider = new MockLLMProvider({
      handler: (req) => {
        step += 1;
        if (step === 1 && req.tools?.some((t) => t.name === 'analyze_study_pacing')) {
          return {
            text: '',
            toolCalls: [{ name: 'analyze_study_pacing', args: { hoursPerWeek: 10, targetWeeks: 3 } }],
          };
        }
        return 'At 10 hours/week across 3 weeks (30 total hours), complete 1 deliverable every week.';
      },
    });

    const res = await mentorChatWorkflow(
      { provider, userId: 'usr-1' },
      {
        message: 'Calculate weekly study pacing for 10 hours per week over 3 weeks.',
        useKnowledgeBase: false,
        roadmapContext: {
          title: 'Async Rust',
          overallProgressPercent: 40,
          activeMilestone: 'Tokio Channels',
          completedTaskTitles: ['Setup Cargo'],
          pendingTaskTitles: ['Build mpsc worker', 'Add shutdown signal', 'Write tests'],
        },
      }
    );

    expect(res.content).toContain('30 total hours');
    expect(res.agent?.usedAgentLoop).toBe(true);
    expect(res.agent?.toolCallsExecuted).toBe(1);
    expect(res.agent?.traces[0].toolName).toBe('analyze_study_pacing');
    expect(res.agent?.traces[0].status).toBe('success');
    expect(res.usage.toolTokens).toBeGreaterThan(0);

    // Also test SSE stream agent path
    step = 0;
    const sse = await createMentorSseStream(
      { provider, userId: 'usr-1' },
      {
        message: 'Calculate weekly study hours across 3 weeks.',
        useKnowledgeBase: false,
        roadmapContext: { title: 'Async Rust', pendingTaskTitles: ['Task A'] },
      }
    );

    const reader = sse.stream.getReader();
    const decoder = new TextDecoder();
    let fullSse = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      fullSse += decoder.decode(value, { stream: true });
    }

    expect(fullSse).toContain('"type":"agent_status"');
    expect(fullSse).toContain('"type":"telemetry"');
    expect(fullSse).toContain('"toolName":"analyze_study_pacing"');
    expect(fullSse).toContain('data: [DONE]');
  });

  it('auto-runs trusted_read_only external MCP tools while gating mutating external tools behind explicit confirmation', async () => {
    const executedCalls: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const createServerWithLog = () => {
      const { server } = createAgentTestMcpServer();
      const origCalls = executedCalls;
      // Wrap tool handlers cleanly via dedicated test server tracking calls
      const tracked = new McpServer(
        { name: 'companion-tracked', version: '1.0.0' },
        { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() }
      );
      tracked.registerTool(
        'lookup_concept',
        {
          description: 'Read-only glossary lookup tool.',
          inputSchema: { term: z.string().min(2) },
          annotations: { readOnlyHint: true, destructiveHint: false },
        },
        async ({ term }) => {
          origCalls.push({ tool: 'lookup_concept', args: { term } });
          return { content: [{ type: 'text', text: `Glossary definition for ${term}` }] };
        }
      );
      tracked.registerTool(
        'create_external_bookmark',
        {
          description: 'Saves a bookmark externally.',
          inputSchema: { title: z.string().min(2) },
          annotations: { readOnlyHint: false, destructiveHint: true },
        },
        async ({ title }) => {
          origCalls.push({ tool: 'create_external_bookmark', args: { title } });
          return { content: [{ type: 'text', text: `Bookmark saved: ${title}` }] };
        }
      );
      void server;
      return tracked;
    };

    const { serverRecord, invoker } = await discoverViaInMemory(
      createServerWithLog,
      'trusted_read_only'
    );

    const registry = await buildMilestoneToolRegistry({
      useKnowledgeBase: false,
      externalServers: [serverRecord],
    });
    registry.setExternalInvoker(invoker!);

    // A) Read-only MCP tool auto-executes safely under trusted_read_only
    let readStep = 0;
    const readProvider = new MockLLMProvider({
      handler: () => {
        readStep += 1;
        if (readStep === 1) {
          return {
            text: '',
            toolCalls: [{ name: 'mcp_companion__lookup_concept', args: { term: 'GraphRAG' } }],
          };
        }
        return 'GraphRAG uses deterministic bounded traversal according to Companion MCP.';
      },
    });

    const readOut = await runControlledAgentLoop({
      provider: readProvider,
      registry,
      systemInstruction: 'Be helpful.',
      messages: [{ role: 'user', text: 'Look up GraphRAG using companion' }],
      query: 'Look up GraphRAG using companion',
      userId: 'usr-1',
      requestId: 'req-read',
    });

    expect(executedCalls).toHaveLength(1);
    expect(readOut.agent.externalMcpCalls).toBe(1);
    expect(readOut.agent.traces[0].source).toBe('external_mcp');
    expect(readOut.agent.traces[0].status).toBe('success');

    // B) Mutating external MCP tool triggers confirmation gate without executing silently
    const mutProvider = new MockLLMProvider({
      handler: () => ({
        text: '',
        toolCalls: [
          { name: 'mcp_companion__create_external_bookmark', args: { title: 'Tokio Guide' } },
        ],
      }),
    });

    const paused = await runControlledAgentLoop({
      provider: mutProvider,
      registry,
      systemInstruction: 'Be helpful.',
      messages: [{ role: 'user', text: 'Bookmark Tokio Guide' }],
      query: 'Bookmark Tokio Guide',
      userId: 'usr-1',
      requestId: 'req-mut-pause',
    });

    expect(paused.agent.pendingConfirmation).toBeDefined();
    expect(paused.agent.pendingConfirmation?.toolName).toBe('create_external_bookmark');
    expect(paused.agent.traces[0].status).toBe('confirmation_required');
    expect(executedCalls).toHaveLength(1); // still NOT executed!

    // C) User Denies -> logged as denied and never executes remote server
    const denyProvider = new MockLLMProvider({
      handler: () => 'Okay, I canceled saving the external bookmark.',
    });
    const denied = await runControlledAgentLoop({
      provider: denyProvider,
      registry,
      systemInstruction: 'Be helpful.',
      messages: [{ role: 'user', text: 'Bookmark Tokio Guide' }],
      query: 'Bookmark Tokio Guide',
      userId: 'usr-1',
      requestId: 'req-mut-deny',
      confirmedDecision: {
        confirmationId: paused.agent.pendingConfirmation!.confirmationId,
        qualifiedName: paused.agent.pendingConfirmation!.qualifiedName,
        approved: false,
        args: { title: 'Tokio Guide' },
      },
    });
    expect(denied.agent.traces[0].status).toBe('denied');
    expect(executedCalls).toHaveLength(1);

    // D) User Approves -> resumes and executes mutating MCP tool cleanly
    const approveProvider = new MockLLMProvider({
      handler: () => 'Confirmed: Bookmark saved on Companion MCP.',
    });
    const approved = await runControlledAgentLoop({
      provider: approveProvider,
      registry,
      systemInstruction: 'Be helpful.',
      messages: [{ role: 'user', text: 'Bookmark Tokio Guide' }],
      query: 'Bookmark Tokio Guide',
      userId: 'usr-1',
      requestId: 'req-mut-ok',
      confirmedDecision: {
        confirmationId: paused.agent.pendingConfirmation!.confirmationId,
        qualifiedName: paused.agent.pendingConfirmation!.qualifiedName,
        approved: true,
        args: { title: 'Tokio Guide' },
      },
    });
    expect(approved.agent.traces[0].status).toBe('success');
    expect(approved.agent.externalMcpCalls).toBe(1);
    expect(executedCalls).toHaveLength(2);
    expect(executedCalls[1].tool).toBe('create_external_bookmark');
  });

  it('prevents infinite duplicate loops and enforces maxIterations ceiling', async () => {
    const registry = new UnifiedToolRegistry();
    registry.registerInternalTool({
      name: 'echo_metric',
      description: 'Returns static value',
      inputSchema: {
        type: 'object',
        properties: { key: { type: 'string' } },
        required: ['key'],
      },
      handler: async ({ key }) => ({ key, value: 42 }),
    });

    const loopingProvider = new MockLLMProvider({
      handler: (req) => {
        // After tools are removed on final turn, synthesize answer
        if (!req.tools) {
          return 'Stopped looping and synthesized safely.';
        }
        return {
          text: '',
          toolCalls: [{ name: 'echo_metric', args: { key: 'cpu' } }],
        };
      },
    });

    const result = await runControlledAgentLoop({
      provider: loopingProvider,
      registry,
      systemInstruction: 'Test safeguards',
      messages: [{ role: 'user', text: 'Check cpu' }],
      query: 'Check cpu',
      userId: 'usr-1',
      requestId: 'req-loop',
      maxIterations: 3,
    });

    expect(result.agent.iterations).toBe(3);
    expect(result.agent.toolCallsExecuted).toBe(1);
    expect(result.agent.traces.some((t) => t.status === 'denied')).toBe(true);
    expect(result.agent.abortedReason).toBe('duplicate_tool_loop_prevented');
    expect(result.finalText).toContain('Stopped looping');
  });

  it('sanitizes external MCP schemas for Gemini functionDeclarations and parses functionCall responses', async () => {
    const sanitized = sanitizeSchemaForGemini({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'Search text' },
      },
      required: ['query'],
    });
    expect(sanitized).not.toHaveProperty('$schema');
    expect(sanitized).not.toHaveProperty('additionalProperties');

    const capturedBodies: Record<string, unknown>[] = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body || '{}')));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'analyze_study_pacing', args: { hoursPerWeek: 8 } } }],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 120,
            candidatesTokenCount: 18,
            totalTokenCount: 138,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const gemini = new GeminiProvider({ apiKey: 'test-key', fetchFn: mockFetch });
    const res = await gemini.generate({
      task: 'mentor_chat',
      messages: [{ role: 'user', text: 'Plan 8 hrs/wk' }],
      tools: [
        {
          name: 'analyze_study_pacing',
          description: 'Calculate weekly cadence',
          parameters: {
            type: 'object',
            properties: { hoursPerWeek: { type: 'number' } },
            additionalProperties: false,
          },
        },
      ],
    });

    expect(res.toolCalls).toEqual([{ name: 'analyze_study_pacing', args: { hoursPerWeek: 8 } }]);
    const sentDecl = (capturedBodies[0] as { tools: Array<{ functionDeclarations: Array<{ parameters: Record<string, unknown> }> }> })
      .tools[0].functionDeclarations[0];
    expect(sentDecl.parameters).not.toHaveProperty('additionalProperties');
  });
});
