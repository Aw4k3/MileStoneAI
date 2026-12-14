// src/data/technicalDocsData.js
// Single synchronized structured documentation catalog powering /docs Technical Spec,
// matching docs/*.md across implemented architecture and clearly separated planned V2 specs.

export const DOC_STATUS = {
  IMPLEMENTED: 'implemented',
  PLANNED: 'planned',
};

export const TECHNICAL_SECTIONS_META = [
  { id: 'overview', title: 'Platform & Layer Architecture', status: DOC_STATUS.IMPLEMENTED, group: 'Core Architecture' },
  { id: 'stack-frontend', title: 'Tech Stack, Frontend & PWA', status: DOC_STATUS.IMPLEMENTED, group: 'Core Architecture' },
  { id: 'database', title: 'Database Schema (24 Tables) & RLS', status: DOC_STATUS.IMPLEMENTED, group: 'Core Architecture' },
  { id: 'security-auth', title: 'Authentication, Hardening & SSRF', status: DOC_STATUS.IMPLEMENTED, group: 'Core Architecture' },
  { id: 'pipelines', title: 'Blueprint Compiler & Studio QR', status: DOC_STATUS.IMPLEMENTED, group: 'AI & Integrations' },
  { id: 'ai-tokens', title: 'AI Mentor, Prompts & Token Opt', status: DOC_STATUS.IMPLEMENTED, group: 'AI & Integrations' },
  { id: 'rag-graph', title: 'Adaptive Hybrid & GraphRAG', status: DOC_STATUS.IMPLEMENTED, group: 'AI & Integrations' },
  { id: 'mcp-agent', title: 'Bidirectional MCP & Agent Loop', status: DOC_STATUS.IMPLEMENTED, group: 'AI & Integrations' },
  { id: 'observability-push', title: 'Observability V1 & Web Push', status: DOC_STATUS.IMPLEMENTED, group: 'AI & Integrations' },
  { id: 'api-reference', title: 'Edge Functions API (All 10)', status: DOC_STATUS.IMPLEMENTED, group: 'API & Operations' },
  { id: 'env-deploy-ops', title: 'Env Vars, CI/CD, Setup & Playbook', status: DOC_STATUS.IMPLEMENTED, group: 'API & Operations' },
  { id: 'planned-roadmap', title: 'Planned V2 Architecture Specs (A–F)', status: DOC_STATUS.PLANNED, group: 'Future Roadmap' },
];

export const TECH_STACK_ITEMS = [
  { layer: 'Frontend SPA', tech: 'React 19.3.1 + React Router 7.18.6', detail: '16 lazy-loaded routes, PrivateRoute guards, zero-FOUC Ink theme' },
  { layer: 'Styling & Motion', tech: 'Tailwind CSS v4.3.5 + Framer Motion 14.14.0', detail: 'Dark-first & light accessible tokens, reduced-motion safe animations' },
  { layer: 'Build & PWA', tech: 'Vite 8.3.6 + vite-plugin-pwa 2.0 + Workbox 7.4.1', detail: 'injectManifest SW precache (88 assets) + NetworkFirst page navigation' },
  { layer: 'QR & Markdown', tech: 'qrcode 1.5.4 + react-markdown 10.1 + remark-gfm', detail: '1024px EC-H branded QR canvas PNGs (verified via jsqr in Vitest)' },
  { layer: 'Database & Auth', tech: 'Supabase PostgreSQL 17 + pgvector + GoTrue', detail: '12 migrations, 24 RLS tables, HNSW vector(768), GIN tsvector, Storage' },
  { layer: 'Serverless Compute', tech: 'Supabase Edge Functions (Deno v2, --no-verify-jwt)', detail: '10 Edge functions enforcing JWT verification & sliding-window limits in code' },
  { layer: 'MCP Protocol', tech: '@modelcontextprotocol/sdk 1.32.2 + zod 4.6.7', detail: 'eval-free @cfworker/json-schema 4.1.8 validator across Edge & Node 24 CLI' },
  { layer: 'Quality & CI', tech: 'Vitest 5.1.2 + TypeScript 7.0.2 + oxlint 1.90.0', detail: '29 offline test files (75 tests) using MockLLMProvider + GitHub Actions CI' },
];

export const FRONTEND_ROUTES = [
  { route: '/', auth: 'Public', page: 'LandingPage.jsx', role: 'Marketing hero & product entry CTA' },
  { route: '/auth, /reset-password', auth: 'Public', page: 'AuthPage.jsx, ResetPasswordPage.jsx', role: 'Email/password (8+ chars), recovery, Google OAuth, safe relative redirect' },
  { route: '/docs', auth: 'Public', page: 'DocsPage.jsx + TechnicalSpecView.jsx', role: 'Pitch deck, synchronized engineering manual, live Edge probe & team' },
  { route: '/blueprint/:slug', auth: 'Public', page: 'PublicBlueprintPage.jsx', role: 'Zero-login published curriculum (get_public_blueprint) + auth-gated clone' },
  { route: '/dashboard', auth: 'Hybrid', page: 'DashboardPage.jsx', role: 'Curriculum overview, XP/streak progress, logged-out showcase blueprints' },
  { route: '/wizard (/pathway/new)', auth: 'Private', page: 'WizardPage.jsx', role: '4-step curriculum compiler & overload-guarded duration calibrator' },
  { route: '/roadmap/:id', auth: 'Private', page: 'RoadmapPage.jsx', role: 'Deliverables checklist, ProgressRing, 3-question micro-quiz, AI Rebalance, .md/.ics' },
  { route: '/roadmap/:id/chat', auth: 'Private', page: 'ChatPage.jsx', role: 'SSE AI Mentor, persona switch, RAG citations, MCP tool approval cards & traces' },
  { route: '/studio, /studio/new, /studio/:id', auth: 'Private', page: 'BlueprintStudioPage.jsx, BlueprintEditorPage.jsx', role: 'Manual + AI-Assisted curriculum authoring, DnD stages, live HTTP URL verification, QR modal' },
  { route: '/knowledge', auth: 'Private', page: 'KnowledgeBasePage.jsx', role: 'Adaptive Hybrid RAG ingestion workbench & GraphRAG relationship inspector' },
  { route: '/analytics', auth: 'Private', page: 'TokenAnalyticsPage.jsx', role: '4-tab telemetry workbench (LLM/Tokens, Retrieval, Agent/MCP, Phase 7 Evaluator)' },
  { route: '/settings', auth: 'Private', page: 'SettingsPage.jsx', role: 'Profile, model routing modes, Web Push opt-in, External MCP CRUD & CLI snippets' },
];

export const DATABASE_GROUPS = [
  {
    domain: 'Identity & Config',
    tone: 'blue',
    tables: [
      { name: 'profiles', details: 'id (PK -> auth.users), display_name, avatar_url, email; triggered by handle_new_user()' },
      { name: 'user_stats', details: 'user_id (UNIQUE FK), total_xp, current_streak, longest_streak, last_activity_date, badges (JSONB)' },
      { name: 'user_settings', details: "user_id (UNIQUE FK), default_model ('flash'|'pro'), mentor_persona, push_enabled, routing_mode ('auto'|'eco'|'balanced'|'pro'), token_optimization_enabled" },
    ],
  },
  {
    domain: 'Curriculum Execution',
    tone: 'emerald',
    tables: [
      { name: 'roadmaps', details: 'duration_months (1..24), pacing enum, source_blueprint_id (UNIQUE per user_id partial index prevents duplicate imports), status' },
      { name: 'milestones', details: 'roadmap_id (FK CASCADE), order_index, is_major, due_date, learning_objectives/projects/key_topics (JSONB), source_studio_milestone_id' },
      { name: 'deliverables & resources', details: "Atomic milestone tasks + validated external links (type IN 'course','book','video','docs','project', is_free)" },
      { name: 'chat_messages', details: "roadmap_id (FK), user_id, role ('user'|'assistant'), content, persona ('tutor'|'coach'|'peer')" },
    ],
  },
  {
    domain: 'Blueprint Studio',
    tone: 'amber',
    tables: [
      { name: 'studio_blueprints', details: "creator_id (owner RLS), public_slug (UNIQUE ^[a-z0-9][a-z0-9-]{2,80}$), status ('draft'|'published'), is_public, partial slug index" },
      { name: 'studio_milestones', details: 'blueprint_id (FK CASCADE), order_index, objectives/key_topics/resources/activities (JSONB), study_notes, additional_instructions' },
    ],
  },
  {
    domain: 'Token Optimization',
    tone: 'blue',
    tables: [
      { name: 'token_usage_logs', details: "usage_source ('provider'|'estimated'), component breakdowns (system/history/retrieved/tool), baseline_input_tokens, tokens_saved, NUMERIC(12,8) cost, status, retry_count" },
      { name: 'conversation_memory', details: 'UNIQUE (user_id, roadmap_id), summary_text, preserved_facts (JSONB), summarized_message_count, token_count' },
    ],
  },
  {
    domain: 'Adaptive Hybrid RAG',
    tone: 'emerald',
    tables: [
      { name: 'knowledge_documents', details: 'SHA-256 content_hash dedup, version increments, source_type, chunking_strategy, status, embedded_chunk_count + private bucket knowledge-files' },
      { name: 'knowledge_chunks', details: 'parent_chunk_index, section_title, page_number, stored generated fts tsvector (GIN), embedding vector(768) (HNSW cosine partial index)' },
      { name: 'retrieval_events', details: 'query_intent, strategy_used, fallback_triggered, top_score, confidence, insufficient_evidence, citations (JSONB)' },
    ],
  },
  {
    domain: 'Postgres GraphRAG',
    tone: 'amber',
    tables: [
      { name: 'knowledge_entities', details: "UNIQUE (user_id, normalized_name), entity_type (8 types), mention_count, roadmap_id scope" },
      { name: 'knowledge_relationships', details: 'CHECK (source_entity_id <> target_entity_id), UNIQUE edge tuple, weight > 0, evidence_excerpt, chunk_id' },
      { name: 'entity_chunk_mentions', details: 'UNIQUE (entity_id, chunk_id), salience > 0 — bridges graph entities back to source chunks' },
    ],
  },
  {
    domain: 'MCP Client & Agent',
    tone: 'blue',
    tables: [
      { name: 'mcp_server_connections', details: "UNIQUE (user_id, slug), endpoint_url, trust_mode ('ask_every_time'|'trusted_read_only'|'trusted_all'|'disabled'), discovered_tools (JSONB)" },
      { name: 'mcp_server_secrets', details: 'server_id PK; REVOKE ALL FROM anon, authenticated, PUBLIC; GRANT ALL TO service_role only (zero policies)' },
      { name: 'agent_tool_executions', details: "request_id, tool_source ('internal'|'external_mcp'), trust_level, status ('success'|'error'|'timeout'|'denied'|'confirmation_required'), latency_ms" },
    ],
  },
  {
    domain: 'Observability & Web Push',
    tone: 'emerald',
    tables: [
      { name: 'evaluation_runs', details: 'Persists Phase 7 baseline-vs-adaptive JSON snapshots (rag_comparison, agent_evaluation, token_benchmark)' },
      { name: 'push_subscriptions', details: 'UNIQUE (user_id, endpoint), p256dh, auth, platform, is_standalone' },
      { name: 'notification_events', details: 'UNIQUE (user_id, event_key) server-side idempotency guard; SELECT-only to authenticated' },
    ],
  },
];

export const DATABASE_RPCS = [
  { name: 'public.hybrid_search_chunks(...)', security: 'SECURITY INVOKER · search_path = public, extensions', grants: 'authenticated, service_role', role: 'Combines websearch_to_tsquery GIN lexical hits and vector(768) HNSW cosine similarity via Reciprocal Rank Fusion (1 / (60 + rank)).' },
  { name: 'public.traverse_knowledge_graph(...)', security: 'SECURITY INVOKER · search_path = public, extensions', grants: 'authenticated, service_role', role: 'Cycle-guarded WITH RECURSIVE bidirectional CTE traversal (1–3 hops, 0.72 hop decay) joining entity_chunk_mentions salience.' },
  { name: 'public.get_public_blueprint(p_slug)', security: 'SECURITY DEFINER · search_path = public', grants: 'anon, authenticated, service_role', role: 'Returns published blueprint & ordered milestones to unauthenticated visitors using display_name only (zero creator email/UUID/ai_model).' },
  { name: 'public.handle_new_user()', security: 'SECURITY DEFINER · search_path = public, auth', grants: 'Trigger only (revoked from API)', role: 'Seeds profiles, user_stats, and user_settings on auth.users AFTER INSERT.' },
  { name: 'public.handle_updated_at()', security: 'SECURITY INVOKER · search_path = public', grants: '12 BEFORE UPDATE triggers', role: 'Maintains updated_at = now() cleanly across editable domain tables.' },
];

export const EDGE_ENDPOINTS = [
  {
    name: '1. Unified Blueprint AI Gateway',
    slug: 'gemini-proxy',
    method: 'POST',
    path: '/functions/v1/gemini-proxy',
    rateLimit: '30 req / min',
    maxBytes: '256 KB',
    model: 'DefaultModelRouter (Gemini 3.5 Flash / Lite / 3.1 Pro)',
    description:
      'Unified JWT-protected gateway supporting generate_title, suggest_titles, generate_roadmap, chat, micro_quiz, estimate_duration, estimate_pathway_duration, compile_pathway, and rebalance.',
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/gemini-proxy \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action":"generate_title","payload":{"goal":"Build distributed KV store in Rust"}}'`,
    response: {
      title: 'Distributed KV Storage in Rust',
      model_used: 'gemini-3.5-flash-lite',
      usage: { inputTokens: 112, outputTokens: 14, totalTokens: 126, source: 'provider' },
      optimization: { estimatedSavedTokens: 54 },
    },
  },
  {
    name: '2. Context-Aware Streaming AI Mentor (SSE)',
    slug: 'chat-mentor',
    method: 'POST (SSE)',
    path: '/functions/v1/chat-mentor',
    rateLimit: '30 req / min',
    maxBytes: '256 KB',
    model: 'gemini-3-flash-preview failover + Agent Loop',
    description:
      'Streams grounded AI mentorship (agent_status, chunk, telemetry, [DONE]) with Hybrid/GraphRAG context injection, rolling conversation_memory, and controlled tool confirmation gates.',
    curl: `curl -N -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/chat-mentor \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"roadmapContext":{"title":"Rust KV","activeMilestone":"Raft Log"},"persona":"tutor","chatHistory":[],"message":"Explain log compaction safely"}'`,
    response:
      'data: {"type":"agent_status","status":"planning"}\ndata: {"chunk":"Log compaction snapshots state..."}\ndata: {"type":"telemetry","model_used":"gemini-3-flash-preview","usage":{"inputTokens":412,"outputTokens":148}}\ndata: [DONE]',
  },
  {
    name: '3. Goal Duration Estimator',
    slug: 'estimate-duration',
    method: 'POST',
    path: '/functions/v1/estimate-duration',
    rateLimit: '20 req / min',
    maxBytes: '256 KB',
    model: 'gemini-3.5-flash failover',
    description:
      'Calibrates realistic 1–24 month timelines (goal max 500 chars) with pacing explanation; degrades cleanly if GEMINI_API_KEY is absent.',
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/estimate-duration \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"goal":"Learn Async Rust & React Observability"}'`,
    response: {
      recommended_months: 5,
      reasoning: 'Combining async Tokio internals with React real-time UI takes steady weekly builds.',
      model_used: 'gemini-3.5-flash',
    },
  },
  {
    name: '4. Legacy Roadmap Compiler',
    slug: 'generate-roadmap',
    method: 'POST',
    path: '/functions/v1/generate-roadmap',
    rateLimit: '15 req / min',
    maxBytes: '256 KB',
    model: 'gemini-3.5-flash failover',
    description:
      'Backward-compatible milestone compilation endpoint generating structured milestones, tasks, deliverables, XP rewards, and validated free resource links.',
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/generate-roadmap \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"goal":"Full-Stack TypeScript Engineering","difficulty":"intermediate","targetMonths":4,"pacing":"weekly"}'`,
    response: {
      title: 'Full-Stack TypeScript Engineering',
      milestones: [{ id: 'm1', title: 'Strict Type Modeling', is_major: true, xp_reward: 150 }],
      model_used: 'gemini-3.5-flash',
    },
  },
  {
    name: '5. Adaptive Hybrid RAG & GraphRAG Engine',
    slug: 'knowledge-base',
    method: 'POST',
    path: '/functions/v1/knowledge-base',
    rateLimit: '30 req / min',
    maxBytes: '1 MB',
    model: 'gemini-embedding-001 (768d) + Postgres RRF + CTE Graph',
    description:
      'Handles document ingestion (SHA-256 dedup, 4 chunkers, storage upload, embeddings, entities/edges), listing, retrieval, deletion, graph export, and adaptive search with insufficient-evidence gating.',
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/knowledge-base \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action":"search","payload":{"query":"How does JwtVerifier connect to QuotaThrottle?"}}'`,
    response: {
      strategyUsed: 'graph',
      queryIntent: 'relational',
      confidence: 0.798,
      insufficientEvidence: false,
      graphPaths: [{ entityName: 'QuotaThrottle', hopDepth: 2, pathSummary: 'JwtVerifier -> RevocationList -> QuotaThrottle' }],
      citations: [{ index: 1, documentTitle: 'Security Architecture', score: 0.89 }],
    },
  },
  {
    name: '6. Observability & Phase 7 Evaluation Suite',
    slug: 'token-analytics',
    method: 'POST',
    path: '/functions/v1/token-analytics',
    rateLimit: '30 req / min',
    maxBytes: '256 KB',
    model: 'Postgres Telemetry Aggregator + Deterministic Evaluator',
    description:
      'Aggregates LLM token/retry/error telemetry, retrieval metrics, and Agent/MCP health (summary, 1–365d), or runs deterministic offline RAG/Agent/Token benchmarks (benchmark, evaluate).',
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/token-analytics \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action":"evaluate","days":30}'`,
    response: {
      persisted: true,
      report: {
        ragComparison: { deltaFaithfulnessPercent: 33.3, deltaAbstentionPercent: 100 },
        agentEvaluation: { passedCount: 4, totalCount: 4 },
        tokenBenchmark: { savingsPercent: 44.8, factRetentionPercent: 100 },
      },
    },
  },
  {
    name: '7. Model Context Protocol (MCP) Server',
    slug: 'mcp-server',
    method: 'GET / POST / DELETE',
    path: '/functions/v1/mcp-server',
    rateLimit: '45 req / min',
    maxBytes: '256 KB',
    model: '@modelcontextprotocol/sdk 1.32.2 (Stateless Streamable HTTP)',
    description:
      'Exposes 9 verified tools, 7 tenant-isolated resources (plus document URI completion), and 4 prompts over JSON-RPC 2.0 using CfWorkerJsonSchemaValidator.',
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/mcp-server \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
    response: {
      jsonrpc: '2.0',
      id: 1,
      result: { serverInfo: { name: 'milestone-ai-mcp', version: '1.5.0' }, capabilities: { tools: {}, resources: {}, prompts: {} } },
    },
  },
  {
    name: '8. External MCP Client & Server Registry',
    slug: 'mcp-client',
    method: 'POST',
    path: '/functions/v1/mcp-client',
    rateLimit: '30 req / min',
    maxBytes: '256 KB',
    model: '@modelcontextprotocol/sdk Client + SSRF Guard',
    description:
      'Manages user-configured external HTTPS Streamable HTTP MCP endpoints (list, register, discover, update, delete), isolating tokens strictly inside service-role mcp_server_secrets.',
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/mcp-client \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action":"list","payload":{}}'`,
    response: {
      servers: [{ name: 'Docs Companion MCP', trustMode: 'trusted_read_only', status: 'connected', hasAuth: true }],
      executions: [],
    },
  },
  {
    name: '9. Blueprint Studio AI & Resource Probe',
    slug: 'studio-ai',
    method: 'POST',
    path: '/functions/v1/studio-ai',
    rateLimit: '20 req / min',
    maxBytes: '256 KB',
    model: 'Gemini + SSRF-Guarded Live HTTP Resource Validator',
    description:
      'Powers AI-assisted Studio authoring (generate_blueprint, regenerate_milestone, rebalance_learner_blueprint) while verifying candidate URLs via concurrent HEAD/GET probes and stripping dead links.',
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/studio-ai \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action":"generate_blueprint","payload":{"goal":"PostgreSQL Performance Internals","targetDuration":"8 weeks","milestoneCount":5}}'`,
    response: {
      draft: { title: 'PostgreSQL Performance Internals', milestones: [{ title: 'MVCC & Vacuum Mechanics' }] },
      stats: { candidateResources: 10, verifiedResources: 9, removedUnverified: 1 },
      model_used: 'gemini-3.5-flash',
    },
  },
  {
    name: '10. Idempotent Web Push Dispatcher',
    slug: 'send-push-notification',
    method: 'POST',
    path: '/functions/v1/send-push-notification',
    rateLimit: '30 req / min',
    maxBytes: '256 KB',
    model: 'web-push@3.6.7 (VAPID P-256, TTL 86400)',
    description:
      'Sends test or deduplicated milestone/streak/badge Web Push notifications using UNIQUE (user_id, event_key) tracking and automatic 404/410 expired subscription cleanup.',
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/send-push-notification \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action":"dispatch","eventKey":"milestone_done:demo","eventType":"milestone_completed","title":"Milestone cleared"}'`,
    response: { ok: true, delivered: 1, failed: 0, pruned: 0 },
  },
];

export const ENVIRONMENT_MATRIX = [
  { scope: 'Client (.env.local)', name: 'VITE_SUPABASE_URL', required: 'Yes', note: 'Public Supabase project REST/Auth endpoint' },
  { scope: 'Client (.env.local)', name: 'VITE_SUPABASE_ANON_KEY', required: 'Yes', note: 'Public publishable key (never send as Edge Bearer user JWT)' },
  { scope: 'Client (.env.local)', name: 'VITE_VAPID_PUBLIC_KEY', required: 'Optional', note: 'Public P-256 key for PushManager subscriptions' },
  { scope: 'Edge Secrets', name: 'GEMINI_API_KEY', required: 'For AI calls', note: 'Google AI Studio free-tier key (never in client bundle)' },
  { scope: 'Edge Secrets', name: 'SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY', required: 'Auto-injected', note: 'JWT resolution, telemetry writes, mcp_server_secrets access' },
  { scope: 'Edge Secrets', name: 'VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT', required: 'For Push', note: 'Server-side P-256 signing inside send-push-notification' },
  { scope: 'Edge Secrets', name: 'ALLOWED_EXTRA_ORIGINS, ALLOW_LOCAL_MCP_HTTP', required: 'Optional', note: 'Extra HTTPS CORS origins & dev-only local MCP HTTP switch' },
  { scope: 'Edge / Core', name: 'MILESTONE_DEFAULT_MODEL / _CHAT_MODEL / _PRO_MODEL / _DISABLED_MODELS', required: 'Optional', note: 'Runtime model routing overrides (models.ts)' },
  { scope: 'Local MCP CLI', name: 'MILESTONE_USER_JWT, MILESTONE_MCP_PORT, MILESTONE_MCP_HTTP_TOKEN', required: 'CLI / HTTP', note: 'User RLS token, port override (default 8787), local static Bearer guard' },
];

export const PLANNED_SPECS = [
  {
    code: 'A',
    title: 'Centralized System Prompt Architecture',
    status: DOC_STATUS.PLANNED,
    baseline:
      'Currently STABLE_MENTOR_PREFIX and mentor/quiz builders reside in _shared/core/promptTemplates.ts while Studio & RAG rewrite prompts sit inline in studioWorkflows.ts and queryRouter.ts.',
    proposal:
      'Introduce public.prompt_registry + immutable versioned Git seeds compiling a strict 5-layer hierarchy: Global Policy -> Untrusted Data Boundary -> Workflow Contract -> Agent/Persona Directive -> Dynamic Bounded State, emitting prompt_version into token_usage_logs.',
    integration: '_shared/core/promptTemplates.ts, aiWorkflows.ts, studioWorkflows.ts, token_usage_logs.optimization_metadata',
    specs: [
      'Semantic versioning (e.g., mentor.system@2.1.0) with active / canary / deprecated rollout states.',
      'Immutable SHA-256 checksums preventing unreviewed prompt edits in production.',
      'CI prompt-regression gate verifying output JSON contracts across updates before promotion.',
    ],
  },
  {
    code: 'B',
    title: 'Role-Based Access Control (RBAC) & Expanded OAuth',
    status: DOC_STATUS.PLANNED,
    baseline:
      'Currently Email/Password (8+ chars, 1h OTP), Google OAuth, and TOTP MFA config are active. Authorization relies solely on owner RLS (auth.uid() = user_id / creator_id) with zero app-level roles.',
    proposal:
      'Add public.user_roles (learner, creator, moderator, admin) + Supabase Auth Custom Access Token hook stamping app_role & permission scopes into JWTs, paired with has_role() RLS helpers, Edge requirePermission() guards, and PKCE GitHub + enterprise OIDC federation.',
    integration: 'supabase/config.jsonc, AuthContext.jsx, _shared/security.ts, studio_blueprints moderation policies',
    specs: [
      'Role matrix separating learner self-study, creator publishing, moderator link audits, and admin routing governance.',
      'Fine-grained OAuth/MCP scopes (mcp:read, mcp:chat, mcp:kb:write) validated inside serverFactory.ts.',
      'Zero breaking migration path: existing authenticated users default seamlessly to learner + creator ownership.',
    ],
  },
  {
    code: 'C',
    title: 'Strict Centralized AI Guardrails',
    status: DOC_STATUS.PLANNED,
    baseline:
      'Protections currently live per subsystem: Mentor domain lock in promptTemplates.ts, SSRF + zero-width injection stripping in core/agent/security.ts, URL validation in studioWorkflows.ts, and RAG insufficientEvidence checks.',
    proposal:
      'Wrap all 10 Edge Functions in a single 3-stage Guardrail Middleware: Stage 1 Pre-Flight (input size, PII/secret scrubbing, injection screening) -> Stage 2 In-Flight (hierarchy lock, tool whitelist) -> Stage 3 Post-Flight (Zod JSON check, grounded citation verifier, prompt-leak detector).',
    integration: '_shared/core/requestSecurity.ts, all supabase/functions/*/index.ts, public.guardrail_events audit table',
    specs: [
      'Uniform policy enforcement across mentor chat, roadmap generation, quiz synthesis, and Blueprint Studio AI.',
      'Online adaptation of evaluateCitationCoverage() blocking fabricated [n] references before streaming completes.',
      'Structured guardrail_events table logging blocked injection/scope events without storing raw secrets.',
    ],
  },
  {
    code: 'D',
    title: 'Caching for Blueprint Generation',
    status: DOC_STATUS.PLANNED,
    baseline:
      'No blueprint or response cache exists today (only RAG SHA-256 document dedup and implicit Gemini cachedContentTokenCount tracking exist).',
    proposal:
      'Add public.blueprint_cache (Postgres TTL store + optional free-tier Upstash Redis hot tier & Gemini cachedContents API) keyed by sha256(normalized_goal | difficulty | months | pacing | workflow | promptVersion | catalogVersion), paired with a 90s single-flight lock.',
    integration: 'aiWorkflows.ts (compile_pathway / estimate), studioWorkflows.ts (generate_blueprint), geminiProvider.ts',
    specs: [
      'TTLs: 7 days for standard roadmaps, 24 hours for Studio blueprints requiring fresh HTTP resource validation.',
      'Explicit bypass on user forceRegenerate flags, custom focusNotes, or personalized learner AI Rebalancing.',
      'Automatic invalidation on prompt_version increments and seamless passthrough fallback if cache storage errors.',
    ],
  },
  {
    code: 'E',
    title: 'Intelligent Multi-Provider AI Model Routing (V2)',
    status: DOC_STATUS.PLANNED,
    baseline:
      'DefaultModelRouter (_shared/core/models.ts) routes across Google Gemini models only (Flash / Lite / Pro / Embedding) using static task policies + fixed 1.5s retry.',
    proposal:
      'Extend LLMProvider adapters beyond Google Gemini to support Groq free tier, OpenRouter :free endpoints, and local Ollama / WebGPU runtimes, driven by real-time sliding-window 429/latency health circuit breakers and dynamic cost/quality selection rules.',
    integration: '_shared/core/models.ts, _shared/core/llm/*, public.routing_policies config table',
    specs: [
      'Capability-aware matching (requiresJsonMode, requiresToolCalling, minContextWindow) across heterogeneous providers.',
      '60–300s per-model cooldown circuit breaker preventing futile retries on exhausted free-tier quotas.',
      'Structured selection logs persisted per request in token_usage_logs for full explainability.',
    ],
  },
  {
    code: 'F',
    title: 'Comprehensive Observability & Monitoring (V2)',
    status: DOC_STATUS.PLANNED,
    baseline:
      'Postgres records per-user LLM, retrieval, agent, and eval telemetry (/analytics), while Edge logs emit secret-scrubbed stdout JSON per isolate without distributed correlation IDs or global rate limits.',
    proposal:
      'Propagate W3C traceparent correlation spans across Browser -> Edge Functions -> LLM/MCP -> Postgres, stream anonymized OTLP telemetry to a free-tier collector (Grafana Cloud / Axiom / Sentry), synchronize rate limiting globally, and configure SLO/latency/guardrail alerts.',
    integration: 'src/lib/gemini.js, _shared/core/errors.ts, observabilityService.ts, TokenAnalyticsPage.jsx',
    specs: [
      'Atomic Redis/Postgres sliding-window rate limiter eliminating per-isolate quota drift.',
      'Span timings broken down across auth, Hybrid RRF, Graph CTE, LLM TTFT, external MCP RTT, and URL probing.',
      'Automated anomaly alerts on 5xx spikes (>2%), Gemini 429 exhaustion, and repeated SSRF/guardrail violations.',
    ],
  },
];
