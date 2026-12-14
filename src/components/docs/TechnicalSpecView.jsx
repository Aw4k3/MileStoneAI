// src/components/docs/TechnicalSpecView.jsx
// Synchronized technical manual mirroring GitHub docs/*.md across Implemented V1 and Planned V2 specs.

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Cpu,
  Database,
  FileCode2,
  GitBranch,
  Layers,
  Lock,
  Network,
  QrCode,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  DATABASE_GROUPS,
  DATABASE_RPCS,
  DOC_STATUS,
  EDGE_ENDPOINTS,
  ENVIRONMENT_MATRIX,
  FRONTEND_ROUTES,
  PLANNED_SPECS,
  TECH_STACK_ITEMS,
  TECHNICAL_SECTIONS_META,
} from '../../data/technicalDocsData';

function StatusBadge({ status }) {
  const isPlanned = status === DOC_STATUS.PLANNED;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono border shrink-0 ${
        isPlanned
          ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
          : 'bg-emerald-500/10 text-[#4cc38a] border-emerald-500/30'
      }`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${isPlanned ? 'bg-amber-400' : 'bg-[#4cc38a]'}`}
        aria-hidden="true"
      />
      {isPlanned ? 'Planned · Not Implemented' : 'Implemented'}
    </span>
  );
}

function SectionCard({ id, icon: Icon, title, subtitle, status, children }) {
  return (
    <section
      id={`spec-${id}`}
      className="card p-4 sm:p-7 space-y-5 min-w-0 max-w-full scroll-mt-20"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#1a1e28] border border-white/[0.08] text-[#a3a9b8] flex items-center justify-center shrink-0 mt-0.5">
            <Icon className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-medium text-[#eef0f5] [overflow-wrap:anywhere]">
              {title}
            </h2>
            <p className="text-xs text-[#7a8296] mt-0.5">{subtitle}</p>
          </div>
        </div>
        <StatusBadge status={status} />
      </div>
      {children}
    </section>
  );
}

function CopySnippet({ label, code, copyId, copiedKey, onCopy }) {
  const copied = copiedKey === copyId;
  return (
    <div className="space-y-1.5 min-w-0 max-w-full">
      <div className="flex items-center justify-between gap-2 text-xs text-[#7a8296]">
        <span className="font-mono">{label}</span>
        <button
          type="button"
          onClick={() => onCopy(code, copyId)}
          className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 transition-colors shrink-0"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} />
              <span className="text-[#4cc38a]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] text-xs font-mono text-[#a3a9b8] whitespace-pre-wrap [overflow-wrap:anywhere] max-w-full overflow-x-auto">
        {code}
      </pre>
    </div>
  );
}

export default function TechnicalSpecView({ copiedKey, onCopy }) {
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');

  const normalizedQuery = query.trim().toLowerCase();

  const matchesText = (...fields) => {
    if (!normalizedQuery) return true;
    return fields.some((f) => String(f || '').toLowerCase().includes(normalizedQuery));
  };

  const visibleSections = useMemo(() => {
    return TECHNICAL_SECTIONS_META.filter((sec) => {
      if (statusFilter === 'implemented' && sec.status !== DOC_STATUS.IMPLEMENTED) return false;
      if (statusFilter === 'planned' && sec.status !== DOC_STATUS.PLANNED) return false;
      if (!normalizedQuery) return true;
      return (
        sec.title.toLowerCase().includes(normalizedQuery) ||
        sec.group.toLowerCase().includes(normalizedQuery) ||
        sec.id.toLowerCase().includes(normalizedQuery) ||
        (sec.id === 'api-reference' &&
          EDGE_ENDPOINTS.some((e) =>
            `${e.name} ${e.path} ${e.description}`.toLowerCase().includes(normalizedQuery)
          )) ||
        (sec.id === 'database' &&
          DATABASE_GROUPS.some((g) =>
            `${g.domain} ${g.tables.map((t) => `${t.name} ${t.details}`).join(' ')}`
              .toLowerCase()
              .includes(normalizedQuery)
          )) ||
        (sec.id === 'env-deploy-ops' &&
          ENVIRONMENT_MATRIX.some((env) =>
            `${env.name} ${env.scope} ${env.note}`.toLowerCase().includes(normalizedQuery)
          )) ||
        (sec.id === 'planned-roadmap' &&
          PLANNED_SPECS.some((p) =>
            `${p.title} ${p.baseline} ${p.proposal} ${p.integration}`
              .toLowerCase()
              .includes(normalizedQuery)
          ))
      );
    });
  }, [statusFilter, normalizedQuery]);

  const showSection = (id) => visibleSections.some((s) => s.id === id);

  const filteredEndpoints = EDGE_ENDPOINTS.filter((ep) =>
    matchesText(ep.name, ep.slug, ep.path, ep.description, ep.model)
  );
  const effectiveEndpoints = filteredEndpoints.length > 0 ? filteredEndpoints : EDGE_ENDPOINTS;

  const filteredPlanned = PLANNED_SPECS.filter((p) =>
    matchesText(p.title, p.baseline, p.proposal, p.integration, ...(p.specs || []))
  );
  const effectivePlanned = filteredPlanned.length > 0 ? filteredPlanned : PLANNED_SPECS;

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      {/* Navigation, Search & Status Filter Bar */}
      <div className="card p-4 sm:p-5 space-y-4 min-w-0 max-w-full">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-blue-400 mb-1">
              <FileCode2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>SYNCHRONIZED WITH GITHUB docs/ SUITE</span>
            </div>
            <h2 className="text-lg font-medium text-[#eef0f5]">
              Complete Platform Technical Documentation
            </h2>
            <p className="text-xs text-[#7a8296]">
              Exhaustive engineering reference grounded in source code, explicitly separating live
              production behavior from proposed V2 designs.
            </p>
          </div>

          {/* Filter Pills */}
          <div
            className="flex flex-wrap items-center gap-1.5 seg-track text-xs font-mono shrink-0"
            role="group"
            aria-label="Filter documentation status"
          >
            {[
              { id: 'all', label: 'All (12)' },
              { id: 'implemented', label: 'Implemented (11)' },
              { id: 'planned', label: 'Planned V2 (6 Specs)' },
            ].map((item) => {
              const active = statusFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStatusFilter(item.id)}
                  className={`px-2.5 h-7 rounded-[0.375rem] transition-colors ${
                    active
                      ? 'bg-[var(--tab-active-bg)] text-[var(--tab-active-fg)] border border-white/[0.08]'
                      : 'text-[var(--tab-idle-fg)] hover:text-[var(--tab-active-fg)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Filter Input */}
        <div className="relative">
          <Search
            className="w-4 h-4 text-[#7a8296] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.5}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by Edge Function, SQL table (e.g. studio_blueprints, pgvector), MCP tool, RBAC, Guardrails..."
            aria-label="Filter technical documentation"
            className="input-field w-full pl-9 pr-3 py-2 text-xs font-mono"
          />
        </div>

        {/* Section Quick-Jump Chips */}
        <div className="flex flex-wrap gap-1.5">
          {visibleSections.map((sec) => (
            <a
              key={sec.id}
              href={`#spec-${sec.id}`}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono border transition-colors ${
                sec.status === DOC_STATUS.PLANNED
                  ? 'bg-amber-500/10 text-amber-400 border-amber-500/25 hover:border-amber-500/50'
                  : 'bg-[#0b0d14] text-[#a3a9b8] border-white/[0.08] hover:text-[#eef0f5] hover:border-white/[0.16]'
              }`}
            >
              <span>{sec.title}</span>
            </a>
          ))}
        </div>
      </div>

      {/* Empty Search Guard */}
      {visibleSections.length === 0 && (
        <div className="card p-8 text-center space-y-2">
          <p className="text-sm font-medium text-[#eef0f5]">No documentation sections matched &ldquo;{query}&rdquo;.</p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setStatusFilter('all');
            }}
            className="btn-secondary text-xs h-8 px-3"
          >
            Reset filters
          </button>
        </div>
      )}

      {/* 1. PLATFORM OVERVIEW & BOUNDARIES */}
      {showSection('overview') && (
        <SectionCard
          id="overview"
          icon={Layers}
          title="System Architecture & Layer Boundaries"
          subtitle="Four strict runtime layers across React SPA, Deno v2 Edge, Node 24 CLI & PostgreSQL 17"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <p className="text-xs sm:text-sm text-[#a3a9b8] leading-relaxed">
            Milestone AI separates UI rendering, HTTP/JWT ingress controls, shared orchestration services, and
            pure Web-Standard TypeScript core logic under <code>supabase/functions/_shared/core/</code> so Edge
            Functions, Vitest unit/integration suites, Node MCP CLIs, and Vite frontend adapters execute identical
            routing, validation, token accounting, and RAG logic on 100% free-tier infrastructure.
          </p>

          {/* Clean System Flow Diagram */}
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] text-xs font-mono text-[#a3a9b8]">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-stretch text-center">
              <div className="p-3 rounded-lg bg-[#11141c] border border-white/[0.08] space-y-1">
                <span className="text-blue-400 font-medium block">1. Client Surfaces</span>
                <span className="text-[11px] text-[#7a8296] block">
                  React 19 PWA (Vercel) + External MCP Clients (IDE/Desktop)
                </span>
              </div>
              <div className="p-3 rounded-lg bg-[#11141c] border border-white/[0.08] space-y-1">
                <span className="text-[#4cc38a] font-medium block">2. Transport Adapters</span>
                <span className="text-[11px] text-[#7a8296] block">
                  10 Deno Edge Functions (JWT + 413/429 + CORS) &amp; Node mcp/stdio+http
                </span>
              </div>
              <div className="p-3 rounded-lg bg-[#11141c] border border-white/[0.08] space-y-1">
                <span className="text-amber-400 font-medium block">3. Services &amp; Core</span>
                <span className="text-[11px] text-[#7a8296] block">
                  aiWorkflows · studioWorkflows · ragService · serverFactory · GeminiProvider
                </span>
              </div>
              <div className="p-3 rounded-lg bg-[#11141c] border border-white/[0.08] space-y-1">
                <span className="text-[#eef0f5] font-medium block">4. Persistence &amp; AI</span>
                <span className="text-[11px] text-[#7a8296] block">
                  24 Postgres RLS Tables (pgvector + GIN + Graph CTE) · Gemini v1beta · HTTPS MCP
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="font-medium text-[#eef0f5] block mb-1">Core Separation Rule</span>
              <p className="text-[#7a8296]">
                <code>_shared/core/*</code> must remain free of <code>node:*</code>, <code>Deno.*</code>, and browser{' '}
                <code>window</code> globals. All LLM calls go through injected <code>LLMProvider</code> contracts (
                <code>GeminiProvider</code> live, <code>MockLLMProvider</code> in tests/evals).
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="font-medium text-[#eef0f5] block mb-1">Execution Topology Note</span>
              <p className="text-[#7a8296]">
                Zero external queues (<code>pg_cron</code>, <code>pgmq</code>, Redis) run today. Chunking, embeddings,
                HTTP link verification, memory compaction, and Web Push dispatches run cleanly inside active HTTP/SSE
                invocations.
              </p>
            </div>
          </div>
        </SectionCard>
      )}

      {/* 2. TECH STACK & FRONTEND */}
      {showSection('stack-frontend') && (
        <SectionCard
          id="stack-frontend"
          icon={Compass}
          title="Technology Stack, Frontend Architecture & PWA"
          subtitle="Verified package versions, 16 lazy React routes, Service Worker (src/sw.js), & theme system"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {TECH_STACK_ITEMS.map((item) => (
              <div key={item.layer} className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-medium text-[#eef0f5]">{item.layer}</span>
                  <span className="font-mono text-[11px] text-blue-400">{item.tech}</span>
                </div>
                <p className="text-[#7a8296]">{item.detail}</p>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-mono text-[#7a8296] uppercase tracking-wider">
              Client Routing Map (src/App.jsx)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {FRONTEND_ROUTES.map((r) => (
                <div
                  key={r.route}
                  className="p-3 rounded-lg bg-[#0b0d14] border border-white/[0.08] flex flex-col justify-between gap-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <code className="text-blue-400 font-mono text-[11px]">{r.route}</code>
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                        r.auth === 'Private'
                          ? 'bg-emerald-500/10 text-[#4cc38a]'
                          : 'bg-[#1a1e28] text-[#a3a9b8]'
                      }`}
                    >
                      {r.auth}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#a3a9b8]">
                    <span className="font-mono text-[#7a8296]">{r.page}</span> — {r.role}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </SectionCard>
      )}

      {/* 3. DATABASE ARCHITECTURE */}
      {showSection('database') && (
        <SectionCard
          id="database"
          icon={Database}
          title="PostgreSQL 17 Schema (24 Tables), Indexes, Triggers & RPCs"
          subtitle="Applied chronologically via 12 SQL migrations with pgvector HNSW, GIN tsvector, & private storage"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center font-mono text-xs">
            <div className="p-3 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-base font-medium text-blue-400 block tnum">24</span>
              <span className="text-[11px] text-[#7a8296] font-sans">RLS Public Tables</span>
            </div>
            <div className="p-3 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-base font-medium text-[#4cc38a] block tnum">12</span>
              <span className="text-[11px] text-[#7a8296] font-sans">Ordered SQL Migrations</span>
            </div>
            <div className="p-3 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-base font-medium text-amber-400 block tnum">5 RPCs</span>
              <span className="text-[11px] text-[#7a8296] font-sans">Search, Graph &amp; Public</span>
            </div>
            <div className="p-3 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-base font-medium text-[#eef0f5] block tnum">13</span>
              <span className="text-[11px] text-[#7a8296] font-sans">Auth &amp; Updated Triggers</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {DATABASE_GROUPS.map((grp) => (
              <div key={grp.domain} className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2.5">
                <span
                  className={`font-mono font-medium block ${
                    grp.tone === 'emerald'
                      ? 'text-[#4cc38a]'
                      : grp.tone === 'amber'
                        ? 'text-amber-400'
                        : 'text-blue-400'
                  }`}
                >
                  {grp.domain}
                </span>
                <ul className="space-y-2 text-[#a3a9b8]">
                  {grp.tables.map((t) => (
                    <li key={t.name} className="leading-relaxed">
                      <code className="text-[#eef0f5] font-mono text-[11px] block">{t.name}</code>
                      <span className="text-[11px] text-[#7a8296]">{t.details}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-mono text-[#7a8296] uppercase tracking-wider">
              Database RPCs &amp; Trigger Functions
            </h3>
            <div className="space-y-2">
              {DATABASE_RPCS.map((fn) => (
                <div
                  key={fn.name}
                  className="p-3 rounded-lg bg-[#0b0d14] border border-white/[0.08] text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <code className="font-mono text-blue-400">{fn.name}</code>
                    <span className="font-mono text-[11px] text-[#4cc38a]">{fn.security}</span>
                  </div>
                  <p className="text-[#a3a9b8] text-[11px]">{fn.role}</p>
                  <span className="font-mono text-[10px] text-[#7a8296] block">
                    EXECUTE Grants: {fn.grants}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </SectionCard>
      )}

      {/* 4. AUTHENTICATION, SECURITY & SSRF */}
      {showSection('security-auth') && (
        <SectionCard
          id="security-auth"
          icon={ShieldCheck}
          title="Authentication, Least-Privilege RLS, SSRF & Edge Hardening"
          subtitle="Email + Google OAuth, anon privilege revocation, streaming 413 body caps, & secret scrubbing"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1.5">
              <span className="font-medium text-blue-400 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" strokeWidth={1.5} /> Auth &amp; JWT Enforcement
              </span>
              <p className="text-[#7a8296] leading-relaxed">
                Email/password (8-char minimum, 1h 8-digit OTP confirmations), Google OAuth, and TOTP MFA config. Edge
                functions deploy with <code>--no-verify-jwt</code> and enforce Bearer validation in{' '}
                <code>requireAuthenticatedUser()</code>, rejecting <code>anon</code> and <code>sb_publishable_*</code>{' '}
                tokens (401).
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1.5">
              <span className="font-medium text-[#4cc38a] flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.5} /> Grant &amp; RLS Isolation
              </span>
              <p className="text-[#7a8296] leading-relaxed">
                Migration <code>20261211050000</code> revokes schema-wide <code>anon</code>/<code>PUBLIC</code> grants.
                All 24 tables enable RLS with explicit <code>WITH CHECK</code> policies; <code>mcp_server_secrets</code>{' '}
                restricts access strictly to <code>service_role</code>.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1.5">
              <span className="font-medium text-amber-400 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5" strokeWidth={1.5} /> SSRF, Caps &amp; Redaction
              </span>
              <p className="text-[#7a8296] leading-relaxed">
                <code>validateExternalMcpUrl()</code> blocks loopback, RFC1918, metadata IPs, octal/hex/integer IP
                obfuscations, and NAT64 IPv6. Streaming caps block bodies &gt;256 KB (1 MB ingest) with <code>413</code>;
                <code>createLogger()</code> strips keys/JWTs before logs.
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] text-xs text-[#a3a9b8]">
            <strong className="text-[#eef0f5] font-medium">Vercel Edge Security Headers (`vercel.json`):</strong>{' '}
            <code>X-Content-Type-Options: nosniff</code>, <code>X-Frame-Options: DENY</code>,{' '}
            <code>Strict-Transport-Security: max-age=31536000; includeSubDomains</code>,{' '}
            <code>Referrer-Policy: strict-origin-when-cross-origin</code>, and <code>/sw.js</code>{' '}
            <code>no-store</code> cache directives.
          </div>
        </SectionCard>
      )}

      {/* 5. BLUEPRINT COMPILER & STUDIO PIPELINE */}
      {showSection('pipelines') && (
        <SectionCard
          id="pipelines"
          icon={QrCode}
          title="Blueprint Generation Pipeline & Blueprint Studio QR Engine"
          subtitle="Overload-guarded 4-Step Wizard, chunked compilation, live HTTP URL verification, & zero-PII cloning"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
              <span className="font-medium text-blue-400 block">4-Step Wizard &amp; Adaptive Roadmaps</span>
              <ul className="space-y-1.5 text-[#a3a9b8] list-disc pl-4">
                <li>
                  <strong>Timeline Calibration:</strong> Calls <code>estimate_pathway_duration</code> (1–24 mo) and blocks
                  unsustainable daily cadence when <code>durationMonths &gt; 6</code>.
                </li>
                <li>
                  <strong>Chunked Parallel Build:</strong> Above 20 milestones, <code>generateRoadmapWithAI()</code> compiles
                  batches of 16 at bounded concurrency 2.
                </li>
                <li>
                  <strong>Mastery &amp; Rebalance:</strong> 3-question <code>micro_quiz</code> verification, 1-click{' '}
                  <code>rebalance</code> (preserves finished steps), and client <code>.md</code> / <code>.ics</code>{' '}
                  exports.
                </li>
              </ul>
            </div>

            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
              <span className="font-medium text-[#4cc38a] block">Blueprint Studio &amp; Public Cloning</span>
              <ul className="space-y-1.5 text-[#a3a9b8] list-disc pl-4">
                <li>
                  <strong>Live URL Verification:</strong> <code>verifyAndFilterStudioResources()</code> runs concurrent SSRF-safe{' '}
                  <code>HEAD</code> -&gt; <code>GET Range</code> probes (3.2s timeout, up to 20 URLs) stripping dead/placeholder links.
                </li>
                <li>
                  <strong>Branded QR PNG (`src/lib/brandedQr.js`):</strong> Renders <code>1024x1024</code> Error Correction Level{' '}
                  <code>H</code> PNG with centered official emblem (<code>logoBoxFraction: 0.21</code>), decoded via <code>jsqr</code> tests.
                </li>
                <li>
                  <strong>Zero-Login Share + Independent Fork:</strong> <code>get_public_blueprint(p_slug)</code> serves public views
                  without PII; post-login **Add to My Curriculum** clones into isolated <code>roadmaps</code> (unique constraint blocks duplicates).
                </li>
              </ul>
            </div>
          </div>
        </SectionCard>
      )}

      {/* 6. AI MENTOR, PROMPTS & TOKEN OPTIMIZATION */}
      {showSection('ai-tokens') && (
        <SectionCard
          id="ai-tokens"
          icon={Zap}
          title="AI Mentor, Prefix-Cache Prompts, Token Optimization & Routing V1"
          subtitle="STABLE_MENTOR_PREFIX, rolling conversation_memory, 44.8% input savings, & complexity routing"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center font-mono text-xs">
            <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-lg font-medium text-[#4cc38a] block tnum">44.8%</span>
              <span className="text-[11px] text-[#7a8296] font-sans">Input Tokens Saved (1,978 -&gt; 1,091)</span>
            </div>
            <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-lg font-medium text-blue-400 block tnum">100%</span>
              <span className="text-[11px] text-[#7a8296] font-sans">Critical Fact Retention (4 Scenarios)</span>
            </div>
            <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-lg font-medium text-amber-400 block tnum">8 Models</span>
              <span className="text-[11px] text-[#7a8296] font-sans">Active Gemini Catalog (Retired Filtered)</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-[#a3a9b8]">
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1.5">
              <span className="font-medium text-[#eef0f5] block">AdaptiveTokenManager (`contextOptimizer.ts`)</span>
              <p>
                Collapses near-duplicate retries (<code>jaccard &gt;= 0.9</code>), condenses older messages while
                extracting technical constraints (<code>FACT_SIGNAL_RE</code>, max 8), prunes within complexity budgets
                (900 / 1800 / 2600 tok), and updates rolling <code>conversation_memory</code> via Eco-tier summarization.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1.5">
              <span className="font-medium text-[#eef0f5] block">DefaultModelRouter V1 (`models.ts`)</span>
              <p>
                Supports <code>auto</code>, <code>eco</code>, <code>balanced</code>, and <code>pro</code> modes across
                <code>gemini-3.5-flash</code>, <code>3.5-flash-lite</code>, <code>3-flash-preview</code>, <code>3.8-flash</code>, and{' '}
                <code>3.1-pro-preview</code>, rejecting retired <code>2.0/2.5/text-embedding-004</code> IDs cleanly.
              </p>
            </div>
          </div>
        </SectionCard>
      )}

      {/* 7. ADAPTIVE HYBRID RAG & GRAPHRAG */}
      {showSection('rag-graph') && (
        <SectionCard
          id="rag-graph"
          icon={GitBranch}
          title="Adaptive Hybrid RAG & PostgreSQL Recursive GraphRAG"
          subtitle="4 chunking strategies, 768-dim HNSW + GIN RRF, cycle-guarded CTE graph, & MMR reranking"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs font-mono">
            <div className="p-3 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-[#4cc38a] font-medium block">Mean Recall@3 / MRR</span>
              <span className="text-base text-[#eef0f5] tnum">1.00 / 1.00</span>
            </div>
            <div className="p-3 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-[#4cc38a] font-medium block">Answer Faithfulness</span>
              <span className="text-base text-[#eef0f5] tnum">100% (+33.3%)</span>
            </div>
            <div className="p-3 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-[#4cc38a] font-medium block">Abstention Accuracy</span>
              <span className="text-base text-[#eef0f5] tnum">100% (+100%)</span>
            </div>
            <div className="p-3 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
              <span className="text-blue-400 font-medium block">Graph Multi-Hop</span>
              <span className="text-base text-[#eef0f5] tnum">100% (6 Paths)</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-[#a3a9b8]">
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1.5">
              <span className="font-medium text-blue-400 block">Ingestion &amp; 4 Chunker Modes</span>
              <p>
                Normalizes Markdown, code, CSV, JSON, and prose; deduplicates by SHA-256 <code>content_hash</code>; embeds via
                <code>gemini-embedding-001</code> (50 chunks/call, 768d); selects <code>structure_aware</code> (code fence &amp; heading safe),{' '}
                <code>semantic</code> (TF cosine &lt; 0.16), <code>recursive</code>, or <code>fixed_overlap</code>.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1.5">
              <span className="font-medium text-[#4cc38a] block">Routing, Traversal &amp; Abstention</span>
              <p>
                Routes queries to <code>direct</code>, <code>lexical</code> (exact codes/symbols), <code>dense_vector</code>,{' '}
                <code>hybrid</code>, or <code>graph</code> (<code>traverse_knowledge_graph()</code> 1–3 hops). Applies MMR diversity (0.76); confidence{' '}
                &lt; 0.34 triggers multi-query rewrite fallback or strict citation abstention.
              </p>
            </div>
          </div>
        </SectionCard>
      )}

      {/* 8. MCP SERVER & CLIENT AGENT */}
      {showSection('mcp-agent') && (
        <SectionCard
          id="mcp-agent"
          icon={Bot}
          title="Bidirectional Model Context Protocol (MCP) & Controlled Agent"
          subtitle="9 Server tools, 7 resources, 4 prompts (HTTP + stdio) + SSRF-guarded Client & ask_every_time gate"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
              <span className="font-medium text-blue-400 flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5" strokeWidth={1.5} /> MCP Server (`serverFactory.ts`)
              </span>
              <p className="text-[#a3a9b8]">
                Shares 1 definition across Edge <code>/functions/v1/mcp-server</code> (stateless JWT, 45 req/min),{' '}
                <code>npm run mcp:http</code> (:8787), and local CLI <code>npm run mcp:stdio</code>:
              </p>
              <ul className="text-[#7a8296] list-disc pl-4 space-y-1 font-mono text-[11px]">
                <li>9 Tools: capabilities, models, analyze_text, token_usage, search/retrieve docs, KB QA, summarize, chat</li>
                <li>7 Resources: milestone://config/capabilities .. document/{'{documentId}'}</li>
                <li>4 Prompts: analyze_document, research_assistant, summarize_material, knowledge_base_qa</li>
              </ul>
            </div>

            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
              <span className="font-medium text-[#4cc38a] flex items-center gap-1.5">
                <Network className="w-3.5 h-3.5" strokeWidth={1.5} /> External MCP Client &amp; Agent Loop
              </span>
              <p className="text-[#a3a9b8]">
                Combines <strong>6 internal tools</strong> (<code>analyze_study_pacing</code>, <code>search_knowledge_base</code>,{' '}
                <code>list_user_documents</code>, <code>retrieve_document_chunks</code>, <code>inspect_knowledge_graph</code>,{' '}
                <code>get_token_usage_summary</code>) with dynamic external tools:
              </p>
              <ul className="text-[#7a8296] list-disc pl-4 space-y-1 text-[11px]">
                <li>Bypass gate <code>shouldInvokeAgentLoop</code> skips casual messages (0 tool overhead)</li>
                <li>Trust modes: <code>ask_every_time</code> (default), <code>trusted_read_only</code>, <code>trusted_all</code>, <code>disabled</code></li>
                <li>Bounded loop: max 4 iterations, 6 tool calls, 18s wall time, duplicate-call blocker, 4/4 offline E2E evals passing</li>
              </ul>
            </div>
          </div>

          <CopySnippet
            label="Desktop stdio MCP Client Config (~/.cursor/mcp.json or Claude Desktop)"
            copyId="mcp-stdio-cfg"
            copiedKey={copiedKey}
            onCopy={onCopy}
            code={`{
  "mcpServers": {
    "milestone-ai": {
      "command": "node",
      "args": ["mcp/stdio.mjs"],
      "cwd": "D:/MilestoneAI",
      "env": {
        "SUPABASE_URL": "https://your-project-ref.supabase.co",
        "SUPABASE_ANON_KEY": "your-supabase-anon-key",
        "MILESTONE_USER_JWT": "<OPTIONAL_SUPABASE_USER_JWT>",
        "GEMINI_API_KEY": "<OPTIONAL_GEMINI_FREE_KEY>"
      }
    }
  }
}`}
          />
        </SectionCard>
      )}

      {/* 9. OBSERVABILITY V1 & WEB PUSH */}
      {showSection('observability-push') && (
        <SectionCard
          id="observability-push"
          icon={Bell}
          title="Observability V1 (/analytics), Offline Evals & Web Push Integration"
          subtitle="Provider vs estimated tokens, Phase 7 IR evaluation harness, & idempotent VAPID push dispatch"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-[#a3a9b8]">
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1.5">
              <span className="font-medium text-blue-400 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5" strokeWidth={1.5} /> Multi-Surface Observability &amp; `npm run evaluate`
              </span>
              <p>
                <code>observabilityService.ts</code> &amp; <code>token-analytics</code> aggregate <code>token_usage_logs</code>{' '}
                (latency, status, retry_count, component breakdown), <code>retrieval_events</code>,{' '}
                <code>agent_tool_executions</code>, and persisted <code>evaluation_runs</code> inside the 4-tab <code>/analytics</code> UI.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1.5">
              <span className="font-medium text-[#4cc38a] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.5} /> Idempotent VAPID Web Push (`src/sw.js`)
              </span>
              <p>
                <code>send-push-notification</code> uses <code>web-push@3.6.7</code>, deduplicates alerts via{' '}
                <code>notification_events UNIQUE (user_id, event_key)</code> + local 200-key cache, prunes 404/410 subscriptions,
                and triggers <code>MILESTONE_NAVIGATE</code> inside active PWA windows.
              </p>
            </div>
          </div>
        </SectionCard>
      )}

      {/* 10. ALL 10 EDGE FUNCTIONS API REFERENCE */}
      {showSection('api-reference') && (
        <SectionCard
          id="api-reference"
          icon={Terminal}
          title="Supabase Edge Functions API Reference (All 10 Microservices)"
          subtitle="Verified routes, rate limits, streaming body caps, copyable cURLs & public RPC interface"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] text-xs text-[#a3a9b8]">
            <strong className="text-[#eef0f5] font-medium block mb-1">
              Public PostgREST RPC (`/rest/v1/rpc/get_public_blueprint`)
            </strong>
            Exposed read-only to <code>anon</code> and <code>authenticated</code> visitors for <code>/blueprint/:slug</code>:{' '}
            <code>{`{"p_slug": "<slug>"}`}</code> returns sanitized course &amp; ordered milestones with zero creator PII.
          </div>

          <div className="space-y-4">
            {effectiveEndpoints.map((ep) => (
              <div key={ep.slug} className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-3 min-w-0 max-w-full">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 font-mono text-xs shrink-0">
                      {ep.method}
                    </span>
                    <code className="text-xs sm:text-sm font-medium text-[#eef0f5] break-all">{ep.path}</code>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-[#11141c] border border-white/[0.08] text-[#4cc38a]">
                      {ep.rateLimit}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#11141c] border border-white/[0.08] text-[#a3a9b8]">
                      Max {ep.maxBytes}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#11141c] border border-white/[0.08] text-[#7a8296]">
                      {ep.model}
                    </span>
                  </div>
                </div>

                <p className="text-xs text-[#a3a9b8] leading-relaxed">{ep.description}</p>

                <CopySnippet
                  label="cURL Example"
                  code={ep.curl}
                  copyId={`api-${ep.slug}`}
                  copiedKey={copiedKey}
                  onCopy={onCopy}
                />

                <div className="space-y-1">
                  <span className="text-[11px] font-mono text-[#7a8296] block">Sample Response Payload</span>
                  <pre className="p-3 rounded-lg bg-[#07080d] border border-white/[0.06] text-[11px] font-mono text-[#a3a9b8] whitespace-pre-wrap [overflow-wrap:anywhere] max-h-40 overflow-y-auto">
                    {typeof ep.response === 'string' ? ep.response : JSON.stringify(ep.response, null, 2)}
                  </pre>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {/* 11. ENV CONFIG, DEPLOYMENT, CI & TROUBLESHOOTING */}
      {showSection('env-deploy-ops') && (
        <SectionCard
          id="env-deploy-ops"
          icon={Wrench}
          title="Environment Config, Deployment, CI/CD & Troubleshooting"
          subtitle="All .env.local / Edge / CLI variables, 29-suite offline Vitest tests, & troubleshooting fixes"
          status={DOC_STATUS.IMPLEMENTED}
        >
          <div className="space-y-2">
            <h3 className="text-xs font-mono text-[#7a8296] uppercase tracking-wider">Environment Variable Matrix</h3>
            <div className="space-y-2">
              {ENVIRONMENT_MATRIX.map((env) => (
                <div
                  key={env.name}
                  className="p-3 rounded-lg bg-[#0b0d14] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono text-blue-400 break-all">{env.name}</code>
                      <span className="px-1.5 py-0.5 rounded bg-[#11141c] font-mono text-[10px] text-[#7a8296]">
                        {env.scope}
                      </span>
                    </div>
                    <p className="text-[#7a8296] text-[11px] mt-0.5">{env.note}</p>
                  </div>
                  <span className="font-mono text-[11px] text-[#4cc38a] shrink-0">{env.required}</span>
                </div>
              ))}
            </div>
          </div>

          <CopySnippet
            label="Full Local CI Check & Production Supabase Deploy Commands"
            copyId="cli-deploy-all"
            copiedKey={copiedKey}
            onCopy={onCopy}
            code={`# 1. Verify lint (0 warnings), TS types, 75 offline tests, Phase 7 evals & Vite PWA build
npm run lint && npm run typecheck && npm test && npm run evaluate && npm run build

# 2. Apply migrations & deploy all 10 Edge Functions cleanly
npx supabase db push
npx supabase secrets set GEMINI_API_KEY=your-google-ai-studio-key
npx supabase functions deploy gemini-proxy chat-mentor estimate-duration generate-roadmap knowledge-base token-analytics mcp-server mcp-client studio-ai send-push-notification --import-map supabase/functions/deno.json --no-verify-jwt`}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1">
              <span className="font-medium text-[#eef0f5] block">CI Pipeline (`.github/workflows/ci.yml`)</span>
              <p className="text-[#7a8296]">
                Runs on Node 24 for push/PR to <code>main</code>: <code>npm ci</code> -&gt; <code>oxlint</code> -&gt;{' '}
                <code>tsc --noEmit</code> -&gt; <code>vitest run</code> (75 tests via <code>MockLLMProvider</code>) -&gt;{' '}
                <code>vite build</code>. Edge deploy &amp; migrations execute separately via Supabase CLI.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1">
              <span className="font-medium text-[#eef0f5] block">Common Troubleshooting Guards</span>
              <p className="text-[#7a8296]">
                <strong>401:</strong> User JWT required (<code>anon</code> keys blocked).{' '}
                <strong>413:</strong> Over 256 KB / 1 MB.{' '}
                <strong>429:</strong> Sliding window limit or Gemini RPM cap (enable Eco mode).{' '}
                <strong>SSRF block on local MCP:</strong> Set <code>ALLOW_LOCAL_MCP_HTTP=true</code> strictly locally.
              </p>
            </div>
          </div>
        </SectionCard>
      )}

      {/* 12. PLANNED ARCHITECTURE ROADMAP (SECTIONS A-F) */}
      {showSection('planned-roadmap') && (
        <SectionCard
          id="planned-roadmap"
          icon={Cpu}
          title="Planned Architecture & Technical Evolution Roadmap (Specs A–F)"
          subtitle="Proposed future system architectures — NOT implemented in current production code"
          status={DOC_STATUS.PLANNED}
        >
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" strokeWidth={1.5} />
            <div>
              <strong className="text-amber-400 font-medium block mb-0.5">
                Architectural Boundary Notice (No Production Stubs)
              </strong>
              None of Specifications A–F below are active in current production code. Each card documents our exact
              current baseline verified in source alongside the proposed V2 architecture, storage schema, and
              integration path.
            </div>
          </div>

          <div className="space-y-4">
            {effectivePlanned.map((spec) => (
              <div
                key={spec.code}
                className="p-4 sm:p-5 rounded-xl bg-[#0b0d14] border border-amber-500/25 space-y-3 min-w-0 max-w-full"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center justify-center font-mono text-xs shrink-0">
                      {spec.code}
                    </span>
                    <h3 className="text-sm sm:text-base font-medium text-[#eef0f5]">{spec.title}</h3>
                  </div>
                  <StatusBadge status={spec.status} />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#11141c] border border-white/[0.06]">
                    <span className="font-mono text-[11px] text-[#7a8296] block mb-1">
                      CURRENT BASELINE (VERIFIED IN SOURCE)
                    </span>
                    <p className="text-[#a3a9b8] leading-relaxed">{spec.baseline}</p>
                  </div>
                  <div className="p-3 rounded-lg bg-[#11141c] border border-amber-500/20">
                    <span className="font-mono text-[11px] text-amber-400 block mb-1">
                      PROPOSED TARGET ARCHITECTURE
                    </span>
                    <p className="text-[#a3a9b8] leading-relaxed">{spec.proposal}</p>
                  </div>
                </div>

                <ul className="text-xs text-[#a3a9b8] space-y-1 list-disc pl-4">
                  {spec.specs.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>

                <div className="text-[11px] font-mono text-[#7a8296] pt-1 border-t border-white/[0.06]">
                  Integration Anchors: <span className="text-[#a3a9b8]">{spec.integration}</span>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}
    </div>
  );
}
