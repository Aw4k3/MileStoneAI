// src/pages/DocsPage.jsx
// Live /docs Module: YC-Style Pitch Deck + Technical Documentation + Live Telemetry

import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import {
  Presentation,
  Activity,
  Users,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Check,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  Cpu,
  Database,
  Terminal,
  Lock,
  Download,
  Layers,
  ArrowRight,
  RefreshCw,
  Compass,
  Menu,
  X,
} from 'lucide-react';
import BrandMark from '../components/common/BrandMark';
import { useAuth } from '../contexts/AuthContext';
import { supabase, supabaseUrl, supabaseAnonKey } from '../lib/supabase';

const DOCS_TABS = [
  { id: 'pitch', label: 'Pitch deck', short: 'Deck', icon: Presentation },
  { id: 'technical', label: 'Technical spec', short: 'Tech', icon: Terminal },
  { id: 'telemetry', label: 'Live status', short: 'Status', icon: Activity },
  { id: 'team', label: 'Team', short: 'Team', icon: Users },
];

const COMPARISON_ROWS = [
  {
    capability: 'Curriculum synthesis',
    milestone: 'Instant (4–16+ weeks)',
    chat: 'Unformatted text',
    mooc: 'Pre-recorded static',
    notion: 'Manual entry',
    chatTone: 'text-amber-400',
    moocTone: 'text-[#7a8296]',
    notionTone: 'text-[#e5484d]',
  },
  {
    capability: 'Context-aware mentor',
    milestone: 'Roadmap state locked',
    chat: 'Stateless',
    mooc: 'Static forum',
    notion: 'None',
    chatTone: 'text-[#e5484d]',
    moocTone: 'text-[#e5484d]',
    notionTone: 'text-[#e5484d]',
  },
  {
    capability: 'Actionable deliverables',
    milestone: 'Checklist + XP',
    chat: 'Plain list',
    mooc: 'Passive video',
    notion: 'Static boxes',
    chatTone: 'text-amber-400',
    moocTone: 'text-[#7a8296]',
    notionTone: 'text-amber-400',
  },
  {
    capability: 'Adaptive rescheduling',
    milestone: 'AI rebalance',
    chat: 'None',
    mooc: 'Fixed cohorts',
    notion: 'Manual edits',
    chatTone: 'text-[#e5484d]',
    moocTone: 'text-[#e5484d]',
    notionTone: 'text-[#e5484d]',
  },
];

const PITCH_SLIDES = [
  {
    id: 1,
    tag: 'The vision & hook',
    title: 'Milestone AI',
    subtitle: 'From blank ambition to structured mastery in seconds',
    stat: '10x',
    statLabel: 'Faster curriculum formulation vs manual search',
    content: (
      <div className="space-y-4">
        <p className="text-base sm:text-lg text-[#a3a9b8] leading-relaxed">
          An adaptive, context-anchored curriculum generator. Milestone AI transforms
          natural-language career goals into week-by-week production blueprints with verified
          resources and a 24/7 guardrailed AI mentor.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4">
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
            <span className="text-xs font-mono text-blue-400">Zero fluff</span>
            <p className="text-xs text-[#a3a9b8] mt-1">
              Real documentation, verified courses, and concrete code deliverables.
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
            <span className="text-xs font-mono text-[#4cc38a]">Context-aware</span>
            <p className="text-xs text-[#a3a9b8] mt-1">
              AI mentor injected with active milestone state and progress history.
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
            <span className="text-xs font-mono text-amber-400">$0 operating cost</span>
            <p className="text-xs text-[#a3a9b8] mt-1">
              Engineered on Google Gemini Flash and Supabase Edge for free-tier scale.
            </p>
          </div>
        </div>
      </div>
    ),
  },
  {
    id: 2,
    tag: 'The problem',
    title: 'The tutorial hell & blank calendar crisis',
    subtitle: 'Self-directed learners suffer from decision fatigue, not lack of content',
    stat: '73%',
    statLabel: 'Drop-out rate for self-directed tech upskilling courses',
    content: (
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
            <div className="w-7 h-7 rounded-lg bg-rose-500/10 text-[#e5484d] border border-rose-500/20 flex items-center justify-center font-mono text-xs mb-2.5 tnum">
              01
            </div>
            <h4 className="font-medium text-[#eef0f5] text-sm mb-1">Information overload</h4>
            <p className="text-xs text-[#a3a9b8] leading-relaxed">
              Learners bookmark 50 fragmented YouTube videos, outdated articles, and random GitHub repos, leading to immediate overwhelm.
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
            <div className="w-7 h-7 rounded-lg bg-rose-500/10 text-[#e5484d] border border-rose-500/20 flex items-center justify-center font-mono text-xs mb-2.5 tnum">
              02
            </div>
            <h4 className="font-medium text-[#eef0f5] text-sm mb-1">The blank calendar</h4>
            <p className="text-xs text-[#a3a9b8] leading-relaxed">
              No realistic sequencing. Learners stall when they cannot judge whether a topic takes 3 days or 3 weeks.
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
            <div className="w-7 h-7 rounded-lg bg-rose-500/10 text-[#e5484d] border border-rose-500/20 flex items-center justify-center font-mono text-xs mb-2.5 tnum">
              03
            </div>
            <h4 className="font-medium text-[#eef0f5] text-sm mb-1">Stateless chatbots</h4>
            <p className="text-xs text-[#a3a9b8] leading-relaxed">
              Generic prompts return generic replies without remembering what you finished yesterday or where you are stuck.
            </p>
          </div>
        </div>
      </div>
    ),
  },
  {
    id: 3,
    tag: 'The solution',
    title: 'Adaptive learning blueprints',
    subtitle: 'An AI curriculum architect paired with a state-aware mentor',
    stat: '15s',
    statLabel: 'Average time to generate a verified 16-week path',
    content: (
      <div className="space-y-4">
        <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
          <h4 className="font-medium text-[#eef0f5] text-sm mb-3">How Milestone AI solves the triad</h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-[#a3a9b8]">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#4cc38a] shrink-0 mt-0.5" strokeWidth={1.5} />
              <span>
                <strong className="text-[#eef0f5] font-medium">Structured synthesis:</strong> breaks goals into progressive milestones with deliverables.
              </span>
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#4cc38a] shrink-0 mt-0.5" strokeWidth={1.5} />
              <span>
                <strong className="text-[#eef0f5] font-medium">Calibrated pacing:</strong> duration estimator balances scope against timeline complexity.
              </span>
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#4cc38a] shrink-0 mt-0.5" strokeWidth={1.5} />
              <span>
                <strong className="text-[#eef0f5] font-medium">Guardrailed mentor:</strong> low-latency chat contextualized with active roadmap state.
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pt-1 font-mono text-xs text-[#7a8296]">
          <span className="px-2.5 py-1 rounded-md bg-[#0b0d14] border border-white/[0.08]">Zero-key client architecture</span>
          <span className="px-2.5 py-1 rounded-md bg-[#0b0d14] border border-white/[0.08]">Real-time SSE streaming</span>
          <span className="px-2.5 py-1 rounded-md bg-[#0b0d14] border border-white/[0.08]">PostgreSQL RLS isolation</span>
          <span className="px-2.5 py-1 rounded-md bg-[#0b0d14] border border-white/[0.08]">XP &amp; streak tracking</span>
        </div>
      </div>
    ),
  },
  {
    id: 4,
    tag: 'Product & secret sauce',
    title: 'Context-aware AI mentor & zero-key stack',
    subtitle: 'State retention plus edge execution keep learners moving',
    stat: '<120ms',
    statLabel: 'Time-to-first-token with Gemini streaming',
    content: (
      <div className="space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
            <h4 className="font-medium text-[#eef0f5] text-sm mb-2 flex items-center gap-2">
              <Compass className="w-4 h-4 text-blue-400" strokeWidth={1.5} />
              Dynamic context injection
            </h4>
            <p className="text-xs text-[#a3a9b8] leading-relaxed">
              Every mentor query injects current roadmap title, completion ratio, active milestone,
              completed tasks, and pending deliverables. The mentor sees exact progress.
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
            <h4 className="font-medium text-[#eef0f5] text-sm mb-2 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
              Zero client visibility
            </h4>
            <p className="text-xs text-[#a3a9b8] leading-relaxed">
              API keys live strictly in Supabase backend secrets. Clients never supply keys or select models,
              protecting quotas and keeping the flow one-click.
            </p>
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] text-xs text-[#a3a9b8]">
          <strong className="text-[#eef0f5] font-medium">Pedagogical personas:</strong> switch anytime between Socratic Tutor (guides discovery),
          Strict Coach (deliverable discipline), and Study Peer (collaborative troubleshooting).
        </div>
      </div>
    ),
  },
  {
    id: 5,
    tag: 'Market opportunity',
    title: 'The $420B self-directed upskilling economy',
    subtitle: 'Continuous technical education and career pivoting at global scale',
    stat: '$420B',
    statLabel: 'Global market size for self-paced digital upskilling',
    content: (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono">
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] text-center">
            <span className="text-2xl font-medium text-[#eef0f5] tnum">$420B</span>
            <p className="text-xs text-blue-400 mt-0.5">TAM</p>
            <p className="text-[11px] text-[#7a8296] mt-1 font-sans">Total addressable global online learning market.</p>
          </div>
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] text-center">
            <span className="text-2xl font-medium text-[#eef0f5] tnum">$48B</span>
            <p className="text-xs text-[#4cc38a] mt-0.5">SAM</p>
            <p className="text-[11px] text-[#7a8296] mt-1 font-sans">Software engineering, AI, DevOps, and STEM transitioners.</p>
          </div>
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] text-center">
            <span className="text-2xl font-medium text-[#eef0f5] tnum">$4.2B</span>
            <p className="text-xs text-amber-400 mt-0.5">SOM</p>
            <p className="text-[11px] text-[#7a8296] mt-1 font-sans">Early adopters of AI curriculum copilots.</p>
          </div>
        </div>
        <p className="text-xs text-[#a3a9b8] leading-relaxed bg-[#0b0d14] p-3.5 rounded-xl border border-white/[0.08]">
          <strong className="text-[#eef0f5] font-medium">Why now:</strong> fast Gemini Flash inference synthesizes full structured curricula and
          streams low-latency mentorship at fractions of a cent per session.
        </p>
      </div>
    ),
  },
  {
    id: 6,
    tag: 'Business model & unit economics',
    title: 'Freemium B2C + cohort B2B licensing',
    subtitle: '98%+ gross margins powered by serverless edge execution',
    stat: '98%',
    statLabel: 'Gross margin via edge token routing',
    content: (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
          <div className="flex items-center justify-between mb-2">
            <h4 className="font-medium text-[#eef0f5] text-sm">B2C Freemium &amp; Pro</h4>
            <span className="text-xs font-mono px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 tnum">$12 / mo</span>
          </div>
          <ul className="text-xs text-[#a3a9b8] space-y-1.5 list-disc pl-4">
            <li><strong className="text-[#eef0f5] font-medium">Free tier:</strong> 2 active roadmaps, mentor chat, curated public resources.</li>
            <li><strong className="text-[#eef0f5] font-medium">Pro tier ($12/mo):</strong> unlimited blueprints, quiz certification, GitHub deliverable review.</li>
          </ul>
        </div>
        <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
          <div className="flex items-center justify-between mb-2">
            <h4 className="font-medium text-[#eef0f5] text-sm">B2B education &amp; bootcamps</h4>
            <span className="text-xs font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-[#4cc38a] tnum">$25 / seat</span>
          </div>
          <ul className="text-xs text-[#a3a9b8] space-y-1.5 list-disc pl-4">
            <li><strong className="text-[#eef0f5] font-medium">Cohort dashboard:</strong> instructors assign blueprints and track milestone telemetry.</li>
            <li><strong className="text-[#eef0f5] font-medium">Curriculum export:</strong> syllabus generation with verified reading lists.</li>
          </ul>
        </div>
      </div>
    ),
  },
  {
    id: 7,
    tag: 'Competitive advantage',
    title: 'Why Milestone AI wins',
    subtitle: 'State-aware execution outperforms static playlists and stateless chats',
    stat: '3x',
    statLabel: 'Higher milestone completion vs traditional MOOCs',
    content: (
      <div className="min-w-0 max-w-full">
        {/* Stacked mobile cards (< 768px) prevent wide table scrolling */}
        <div className="grid grid-cols-1 gap-2.5 md:hidden">
          {COMPARISON_ROWS.map((row) => (
            <div
              key={row.capability}
              className="p-3 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2 text-xs"
            >
              <div className="font-medium text-[#eef0f5]">{row.capability}</div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="p-2 rounded bg-blue-500/10 border border-blue-500/20">
                  <span className="text-blue-400 block font-mono">Milestone AI</span>
                  <span className="font-medium text-[#4cc38a]">{row.milestone}</span>
                </div>
                <div className="p-2 rounded bg-[#11141c] border border-white/[0.06]">
                  <span className="text-[#7a8296] block font-mono">ChatGPT / Claude</span>
                  <span className={row.chatTone}>{row.chat}</span>
                </div>
                <div className="p-2 rounded bg-[#11141c] border border-white/[0.06]">
                  <span className="text-[#7a8296] block font-mono">Coursera / Udemy</span>
                  <span className={row.moocTone}>{row.mooc}</span>
                </div>
                <div className="p-2 rounded bg-[#11141c] border border-white/[0.06]">
                  <span className="text-[#7a8296] block font-mono">Notion templates</span>
                  <span className={row.notionTone}>{row.notion}</span>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop comparison table (md+) */}
        <div className="hidden md:block overflow-x-auto max-w-full min-w-0">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-white/[0.1] text-[#7a8296]">
                <th className="py-2.5 px-3 font-medium">Capability</th>
                <th className="py-2.5 px-3 text-blue-400 font-medium bg-blue-500/10 rounded-t-md">Milestone AI</th>
                <th className="py-2.5 px-3 font-medium">ChatGPT / Claude</th>
                <th className="py-2.5 px-3 font-medium">Coursera / Udemy</th>
                <th className="py-2.5 px-3 font-medium">Notion templates</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-[#a3a9b8]">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.capability}>
                  <td className="py-2.5 px-3 font-medium text-[#eef0f5]">{row.capability}</td>
                  <td className="py-2.5 px-3 font-medium text-[#4cc38a] bg-blue-500/5">{row.milestone}</td>
                  <td className={`py-2.5 px-3 ${row.chatTone}`}>{row.chat}</td>
                  <td className={`py-2.5 px-3 ${row.moocTone}`}>{row.mooc}</td>
                  <td className={`py-2.5 px-3 ${row.notionTone}`}>{row.notion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    ),
  },
  {
    id: 8,
    tag: 'Traction & validation',
    title: 'Shipped, deployed & live in production',
    subtitle: 'Verified end-to-end across Vercel Edge and Supabase',
    stat: '9 Edge Fn',
    statLabel: 'Production Deno microservices on Supabase',
    content: (
      <div className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center font-mono">
          <div className="p-3 sm:p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] min-w-0 [overflow-wrap:anywhere]">
            <span className="text-base font-medium text-[#4cc38a]">Live</span>
            <p className="text-[11px] text-[#7a8296] mt-1 font-sans">milestonegen.vercel.app</p>
          </div>
          <div className="p-3 sm:p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] min-w-0 [overflow-wrap:anywhere]">
            <span className="text-base font-medium text-blue-400">MCP x2</span>
            <p className="text-[11px] text-[#7a8296] mt-1 font-sans">Server + External Client</p>
          </div>
          <div className="p-3 sm:p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] min-w-0 [overflow-wrap:anywhere]">
            <span className="text-base font-medium text-amber-400">GraphRAG</span>
            <p className="text-[11px] text-[#7a8296] mt-1 font-sans">pgvector + FTS + Graph</p>
          </div>
          <div className="p-3 sm:p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] min-w-0 [overflow-wrap:anywhere]">
            <span className="text-base font-medium text-[#eef0f5]">Audited</span>
            <p className="text-[11px] text-[#7a8296] mt-1 font-sans">RLS, SSRF &amp; Eval Suite</p>
          </div>
        </div>
        <p className="text-xs text-[#a3a9b8] leading-relaxed">
          Shipped end-to-end: Google OAuth &amp; hardened Row-Level Security isolation, Adaptive Hybrid &amp; GraphRAG retrieval,
          bidirectional Model Context Protocol (MCP Server &amp; External MCP Client Agent), token optimization telemetry,
          offline evaluation harness, PWA installability, and SSE mentor streaming.
        </p>
      </div>
    ),
  },
  {
    id: 9,
    tag: 'The roadmap & vision',
    title: 'What we are building next',
    subtitle: 'Evolving Milestone AI into an autonomous learning & verification workspace',
    stat: 'Next',
    statLabel: 'Planned verification & cohort milestones',
    content: (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 font-mono text-xs tnum">P1</span>
            <h4 className="font-medium text-[#eef0f5] text-xs">GitHub repo auto-checks</h4>
          </div>
          <p className="text-xs text-[#7a8296]">
            Connect a project repository to a deliverable and verify test suites automatically before marking complete.
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-[#4cc38a] font-mono text-xs tnum">P2</span>
            <h4 className="font-medium text-[#eef0f5] text-xs">Verifiable milestone portfolios</h4>
          </div>
          <p className="text-xs text-[#7a8296]">
            Export public share links showing verified deliverables, quiz scores, and completed builds for employers.
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 font-mono text-xs tnum">P3</span>
            <h4 className="font-medium text-[#eef0f5] text-xs">Peer &amp; mentor cohorts</h4>
          </div>
          <p className="text-xs text-[#7a8296]">
            Sync blueprints across study groups, compare milestone streaks, and run asynchronous code reviews together.
          </p>
        </div>
      </div>
    ),
  },
  {
    id: 10,
    tag: 'The ask & close',
    title: 'Join us in structured technical mastery',
    subtitle: 'Every self-directed learner deserves a disciplined curriculum architect',
    stat: 'Now',
    statLabel: 'Seeking seed partners & pilot education cohorts',
    content: (
      <div className="space-y-4">
        <p className="text-sm text-[#a3a9b8] leading-relaxed">
          We are partnering with angel investors, seed funds, and university or bootcamp pilot cohorts
          to expand automated evaluation and bring structured blueprints to learners worldwide.
        </p>
        <div className="p-4 rounded-xl bg-[#0b0d14] border border-blue-500/30 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div>
            <h4 className="font-medium text-[#eef0f5] text-sm">Experience the live application</h4>
            <p className="text-xs text-[#7a8296]">Live on Vercel Edge with zero-key Gemini cloud routing.</p>
          </div>
          <Link to="/auth" className="btn-primary h-9 px-4 text-xs shrink-0">
            Try Milestone AI
            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
          </Link>
        </div>
        <div className="text-center pt-2">
          <span className="text-xs text-[#7a8296]">
            Built with Gemini, Supabase Postgres &amp; Vercel Edge · Open Source MIT
          </span>
        </div>
      </div>
    ),
  },
];

const TECH_ENDPOINTS = [
  {
    name: 'Endpoint 1: Unified Blueprint Gateway',
    slug: 'gemini-proxy',
    method: 'POST',
    path: '/functions/v1/gemini-proxy',
    model: 'gemini-3.5-flash failover',
    temp: '0.2 – 0.3',
    responseMime: 'application/json',
    description:
      'Primary JWT-protected AI gateway handling blueprint compilation (compile_pathway), title naming (generate_title), duration estimation, graded micro-quizzes, schedule rebalancing, and fallback chat.',
    response: {
      overview: {
        ai_title: 'Machine Learning Engineering',
        difficulty_level: 'Intermediate',
        estimated_duration_weeks: 17,
      },
      milestones: [
        {
          id: 'm1',
          title: 'Linear Algebra & NumPy Matrix Operations',
          estimated_week_offset: 1,
          learning_objectives: ['Vector spaces', 'Matrix multiplication'],
          resources: [
            {
              type: 'course',
              title: 'Kaggle Learn · Intro to Machine Learning',
              url: 'https://www.kaggle.com/learn/intro-to-machine-learning',
              is_free: true,
            },
          ],
          deliverables: ['Implement vectorized dot products and OLS regression in NumPy'],
        },
      ],
      model_used: 'gemini-3.5-flash',
    },
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/gemini-proxy \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action": "generate_title", "payload": {"goal": "Learn Machine Learning Engineering"}}'`,
  },
  {
    name: 'Endpoint 2: Duration Estimator',
    slug: 'estimate-duration',
    method: 'POST',
    path: '/functions/v1/estimate-duration',
    model: 'gemini-3.5-flash failover',
    temp: '0.2',
    responseMime: 'application/json',
    description:
      'Analyzes learning scope to recommend realistic completion duration (1–24 months) with concise pacing reasoning.',
    response: {
      recommended_months: 6,
      reasoning:
        "Mastering Rust's ownership model requires 2–3 months of dedicated practice before integrating backend services with React.",
      model_used: 'gemini-3.5-flash',
    },
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/estimate-duration \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"goal": "Learn Full-Stack Development with Rust and React"}'`,
  },
  {
    name: 'Endpoint 3: Context-Aware Streaming AI Mentor',
    slug: 'chat-mentor',
    method: 'POST (SSE)',
    path: '/functions/v1/chat-mentor',
    model: 'gemini-3-flash-preview / 3.5',
    temp: '0.7',
    responseMime: 'text/event-stream',
    description:
      'Provides low-latency SSE streaming mentorship anchored to active blueprint state, completed/pending deliverables, and selectable tutor/coach/peer personas.',
    response: 'data: {"chunk": "Start with "}\ndata: {"chunk": "verifying your gradient computation…"}\ndata: [DONE]',
    curl: `curl -N -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/chat-mentor \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{
    "roadmapContext": {"title": "Machine Learning", "overallProgressPercent": 35, "activeMilestone": "Math Foundations", "completedTaskTitles": [], "pendingTaskTitles": []},
    "persona": "tutor",
    "chatHistory": [],
    "message": "Where should I start practice problems for this?"
  }'`,
  },
  {
    name: 'Endpoint 4: Idempotent Web Push Dispatcher',
    slug: 'send-push-notification',
    method: 'POST',
    path: '/functions/v1/send-push-notification',
    model: 'VAPID P-256 / Web Push',
    temp: 'N/A',
    responseMime: 'application/json',
    description:
      'Dispatches deduplicated VAPID Web Push alerts for milestone completions, streak achievements, and badges using UNIQUE (user_id, event_key) tracking.',
    response: {
      ok: true,
      delivered: 1,
      failed: 0,
      pruned: 0,
    },
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/send-push-notification \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action": "dispatch", "eventKey": "milestone_completed:uuid", "eventType": "milestone_completed", "title": "Milestone completed"}'`,
  },
  {
    name: 'Endpoint 5: Platform Observability & Phase 7 Evaluation Suite',
    slug: 'token-analytics',
    method: 'POST',
    path: '/functions/v1/token-analytics',
    model: 'Postgres Ledger + Eval Harness',
    temp: 'N/A',
    responseMime: 'application/json',
    description:
      'Aggregates LLM token/retry/error telemetry, retrieval strategy & citation metrics, and Agent/MCP execution health across Postgres tables, or executes deterministic Baseline-vs-Adaptive RAG & Token benchmarks ("evaluate" / "benchmark").',
    response: {
      storageReady: true,
      windowDays: 30,
      summary: {
        totalRequests: 14,
        totalTokens: 9840,
        totalTokensSaved: 3910,
        overallSavingsPercent: 39.7,
        totalRetries: 1,
        totalErrors: 0,
      },
      retrievalSummary: { totalQueries: 9, avgConfidence: 0.74, fallbackRatePercent: 11.1 },
      agentSummary: { totalExecutions: 5, successRatePercent: 100, externalMcpCount: 2 },
    },
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/token-analytics \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action": "observability", "days": 30}'`,
  },
  {
    name: 'Endpoint 6: Adaptive Hybrid & GraphRAG Knowledge Base',
    slug: 'knowledge-base',
    method: 'POST',
    path: '/functions/v1/knowledge-base',
    model: 'gemini-embedding-001 (768d) + Postgres RRF & Recursive Graph',
    temp: 'N/A',
    responseMime: 'application/json',
    description:
      'Ingests normalized documents with SHA-256 dedup, version tracking, 4 chunking strategies, 768-dim vectors, and canonical knowledge graph entity/edge extraction for multi-hop search.',
    response: {
      strategyUsed: 'graph',
      queryIntent: 'relational',
      confidence: 0.89,
      insufficientEvidence: false,
      graphPaths: [{ entityName: 'RateLimiter', hopDepth: 2, pathSummary: 'JWT -> AuthVerifier -> RateLimiter' }],
      citations: [{ index: 1, documentTitle: 'Async Notes', sectionTitle: 'Bounded Channels', score: 0.89 }],
    },
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/knowledge-base \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action": "search", "payload": {"query": "How does AuthVerifier connect to RateLimiter?"}}'`,
  },
  {
    name: 'Endpoint 7: Model Context Protocol (MCP) Server',
    slug: 'mcp-server',
    method: 'POST',
    path: '/functions/v1/mcp-server',
    model: '@modelcontextprotocol/sdk (Streamable HTTP + stdio CLI)',
    temp: 'N/A',
    responseMime: 'application/json',
    description:
      'Exposes 9 verified tools (chat_completion, query_knowledge_base, search_documents, retrieve_document, summarize_content, analyze_text, get_model_information, get_token_usage, get_available_capabilities), 7 resources, and 4 reusable prompts with JWT + RLS isolation and per-user sliding-window rate limits.',
    response: {
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: '2025-03-26',
        serverInfo: { name: 'milestone-ai-mcp', version: '1.5.0' },
        capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} },
      },
    },
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/mcp-server \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
  },
  {
    name: 'Endpoint 8: External MCP Client & Agent Registry',
    slug: 'mcp-client',
    method: 'POST',
    path: '/functions/v1/mcp-client',
    model: '@modelcontextprotocol/sdk Client + CfWorkerJsonSchemaValidator',
    temp: 'N/A',
    responseMime: 'application/json',
    description:
      'Manages user-configured external HTTPS Streamable HTTP MCP connections, SSRF-guarded dynamic tool discovery, isolated credentials, trust policies (ask_every_time, trusted_read_only, trusted_all), and agent tool execution audit logs.',
    response: {
      servers: [
        {
          name: 'Docs Companion MCP',
          trustMode: 'trusted_read_only',
          status: 'connected',
          hasAuth: true,
          discoveredTools: [{ name: 'lookup_reference', readOnlyHint: true, enabled: true }],
        },
      ],
      executions: [],
    },
    curl: `curl -X POST https://pgoeqctzvbzwhafcrcvq.supabase.co/functions/v1/mcp-client \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <SUPABASE_USER_JWT>" \\
  -d '{"action": "list", "payload": {}}'`,
  },
];

const TEAM_MEMBERS = [
  {
    name: 'Akib (Mahin Akib)',
    role: 'Lead Architect & Full-Stack Engineer',
    bio: 'Product engineer specializing in generative AI orchestration, serverless distributed systems, and modern edge user experiences.',
    github: 'https://github.com/Aw4k3',
    avatarLetter: 'A',
    badge: 'Founder',
  },
  {
    name: 'Google Gemini AI',
    role: 'Reasoning Engine & Curriculum Synthesizer',
    bio: 'Powering high-precision educational breakdown, duration calibration, and real-time streaming mentorship.',
    github: 'https://deepmind.google/technologies/gemini/',
    avatarLetter: 'G',
    badge: 'AI partner',
  },
  {
    name: 'Supabase Platform',
    role: 'Cloud Persistence & Edge Runtime',
    bio: 'Managing PostgreSQL Row-Level Security, Edge Functions in Deno runtime, and Google OAuth 2.0 authentication.',
    github: 'https://supabase.com',
    avatarLetter: 'S',
    badge: 'Cloud host',
  },
];

export default function DocsPage() {
  const { user } = useAuth();
  const prefersReducedMotion = useReducedMotion();
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  );
  const [{ activeTab, tabDirection, switchCount }, setTabState] = useState({
    activeTab: 'pitch',
    tabDirection: 1,
    switchCount: 0,
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [hasSwitchedSlide, setHasSwitchedSlide] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (event) => setIsMobileViewport(event.matches);
    setIsMobileViewport(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  const [isPinging, setIsPinging] = useState(false);
  const [probeResult, setProbeResult] = useState(null);

  const currentSlide = PITCH_SLIDES[currentSlideIndex];
  const activeTabMeta = DOCS_TABS.find((tab) => tab.id === activeTab) || DOCS_TABS[0];
  const ActiveTabIcon = activeTabMeta.icon;
  const motionEase = [0.16, 1, 0.3, 1];

  const handleSelectTab = (tabId) => {
    setTabState((prev) => {
      const prevIdx = DOCS_TABS.findIndex((tab) => tab.id === prev.activeTab);
      const nextIdx = DOCS_TABS.findIndex((tab) => tab.id === tabId);
      if (nextIdx === -1 || nextIdx === prevIdx) return prev;
      return {
        activeTab: tabId,
        tabDirection: nextIdx > prevIdx ? 1 : -1,
        switchCount: prev.switchCount + 1,
      };
    });
    setMobileMenuOpen(false);
  };

  const selectSlide = (nextOrUpdater) => {
    setHasSwitchedSlide(true);
    setCurrentSlideIndex(nextOrUpdater);
  };

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false);
        return;
      }
      if (activeTab !== 'pitch') return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
        return;
      }
      if (e.key === 'ArrowRight') {
        selectSlide((prev) => (prev < PITCH_SLIDES.length - 1 ? prev + 1 : prev));
      } else if (e.key === 'ArrowLeft') {
        selectSlide((prev) => (prev > 0 ? prev - 1 : prev));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, mobileMenuOpen]);

  const runLiveHealthProbe = async () => {
    setIsPinging(true);
    const startTime = performance.now();
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;

      if (!user || !accessToken) {
        setProbeResult({
          status: 'auth_required',
          statusCode: 401,
          durationMs: Math.round(performance.now() - startTime),
          data: {
            security: 'JWT authentication enforced',
            message: 'Sign in to execute live AI Edge Function telemetry probes.',
          },
          timestamp: new Date().toLocaleTimeString(),
        });
        return;
      }

      const res = await fetch(`${supabaseUrl}/functions/v1/estimate-duration`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ goal: 'Health Check Probe: Rust & React' }),
      });
      const durationMs = Math.round(performance.now() - startTime);
      const data = await res.json();
      setProbeResult({
        status: res.status === 200 ? 'healthy' : 'degraded',
        statusCode: res.status,
        durationMs,
        data,
        timestamp: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      const durationMs = Math.round(performance.now() - startTime);
      setProbeResult({
        status: 'error',
        error: err.message,
        durationMs,
        timestamp: new Date().toLocaleTimeString(),
      });
    } finally {
      setIsPinging(false);
    }
  };

  const copyToClipboard = (text, key) => {
    navigator.clipboard?.writeText(text)?.catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  };

  const MotionSpan = prefersReducedMotion ? 'span' : motion.span;
  const tapScaleProps = (scale) => (prefersReducedMotion ? {} : { whileTap: { scale } });
  const sectionTransitionClass =
    prefersReducedMotion || switchCount === 0
      ? ''
      : tabDirection >= 0
        ? 'docs-enter-next'
        : 'docs-enter-prev';
  const slideTransitionClass = prefersReducedMotion || !hasSwitchedSlide ? '' : 'docs-slide-enter';

  const desktopTabList = (
    <div
      className="hidden md:flex items-center seg-track text-xs font-mono shrink-0"
      role="tablist"
      aria-label="Documentation sections"
    >
      {DOCS_TABS.map((tab) => {
        const Icon = tab.icon;
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => handleSelectTab(tab.id)}
            className={`relative flex items-center gap-1.5 md:px-2.5 lg:px-3 h-7 font-medium rounded-[0.375rem] whitespace-nowrap transition-colors ${
              active
                ? 'text-[var(--tab-active-fg)]'
                : 'text-[var(--tab-idle-fg)] hover:text-[var(--tab-active-fg)]'
            }`}
          >
            {active && (
              <MotionSpan
                {...(prefersReducedMotion
                  ? {}
                  : {
                      layoutId: 'docs-active-tab-pill',
                      transition: { duration: 0.22, ease: motionEase },
                    })}
                aria-hidden="true"
                className="absolute inset-0 rounded-[0.375rem] bg-[var(--tab-active-bg)] border border-white/[0.08]"
              />
            )}
            <MotionSpan {...tapScaleProps(0.97)} className="relative z-10 flex items-center gap-1.5">
              <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
              <span className="md:inline lg:hidden">{tab.short}</span>
              <span className="hidden lg:inline">{tab.label}</span>
            </MotionSpan>
          </button>
        );
      })}
    </div>
  );

  const mobileTabGrid = (
    <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Documentation sections">
      {DOCS_TABS.map((tab) => {
        const Icon = tab.icon;
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => handleSelectTab(tab.id)}
            className={`relative flex items-center gap-2 h-10 px-3 rounded-lg border text-xs font-medium text-left transition-colors ${
              active
                ? 'border-blue-500/40 text-[#eef0f5]'
                : 'bg-[#11141c] border-white/[0.08] text-[#a3a9b8] hover:text-[#eef0f5] hover:border-white/[0.16]'
            }`}
          >
            {active && (
              <MotionSpan
                {...(prefersReducedMotion
                  ? {}
                  : {
                      layoutId: 'docs-mobile-active-pill',
                      transition: { duration: 0.18, ease: motionEase },
                    })}
                aria-hidden="true"
                className="absolute inset-0 rounded-[0.45rem] bg-[#1a1e28]"
              />
            )}
            <MotionSpan
              {...tapScaleProps(0.96)}
              className="relative z-10 flex items-center gap-2 min-w-0 w-full"
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${active ? 'text-blue-400' : 'text-[#7a8296]'}`}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="truncate">{tab.label}</span>
            </MotionSpan>
          </button>
        );
      })}
    </div>
  );

  const mobileMenuBody = (
    <div className="max-w-6xl mx-auto space-y-2">
      {prefersReducedMotion ? (
        mobileTabGrid
      ) : (
        <LayoutGroup id="docs-mobile-nav-tabs">{mobileTabGrid}</LayoutGroup>
      )}

      <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-mono text-[#7a8296]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#4cc38a]" />
          <span>Milestone AI · v1.2</span>
        </div>
        <Link
          to="/dashboard"
          onClick={() => setMobileMenuOpen(false)}
          className="btn-secondary text-xs h-9 px-3.5 whitespace-nowrap"
        >
          Enter app <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
        </Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#0b0d14] text-[#eef0f5] overflow-x-clip">
      {/* Docs Top Header */}
      <header className="sticky top-0 z-40 bg-[#0b0d14]/95 backdrop-blur-md border-b border-white/[0.08] pt-[env(safe-area-inset-top)]">
        <div className="max-w-6xl mx-auto pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              to="/dashboard"
              onClick={() => setMobileMenuOpen(false)}
              className="focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg min-w-0 shrink-0"
            >
              <BrandMark suffix="/docs" />
            </Link>
            <div className="hidden lg:flex items-center gap-1.5 text-[#7a8296] text-xs font-mono shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#4cc38a]" />
              <span>v1.2</span>
            </div>
          </div>

          {/* Desktop Section Tabs (shared animated indicator across md+ viewports) */}
          {prefersReducedMotion ? (
            desktopTabList
          ) : (
            <LayoutGroup id="docs-nav-tabs">{desktopTabList}</LayoutGroup>
          )}

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/dashboard"
              className="hidden md:inline-flex btn-secondary text-xs h-8 px-3 whitespace-nowrap"
            >
              Enter app <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
            </Link>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="docs-mobile-menu"
              aria-label={mobileMenuOpen ? 'Close documentation menu' : 'Open documentation menu'}
              className="md:hidden inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-[#11141c] border border-white/[0.1] text-xs font-medium text-[#eef0f5] hover:bg-[#1a1e28] focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors shrink-0 overflow-hidden"
            >
              <MotionSpan
                {...tapScaleProps(0.95)}
                className="inline-flex items-center gap-1.5"
              >
                {prefersReducedMotion || !isMobileViewport ? (
                  <span className="inline-flex items-center gap-1.5">
                    <ActiveTabIcon className="w-3.5 h-3.5 text-blue-400 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                    <span className="font-mono">{activeTabMeta.short}</span>
                  </span>
                ) : (
                  <motion.span
                    key={activeTab}
                    initial={{ opacity: 0.4, y: tabDirection * 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, ease: motionEase }}
                    className="inline-flex items-center gap-1.5"
                  >
                    <ActiveTabIcon className="w-3.5 h-3.5 text-blue-400 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                    <span className="font-mono">{activeTabMeta.short}</span>
                  </motion.span>
                )}
                {mobileMenuOpen ? (
                  <X className="w-4 h-4 text-[#a3a9b8] shrink-0" strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Menu className="w-4 h-4 text-[#a3a9b8] shrink-0" strokeWidth={1.5} aria-hidden="true" />
                )}
              </MotionSpan>
            </button>
          </div>
        </div>

        {/* Mobile / PWA Collapsible Navigation Panel (renders in flow inside sticky header) */}
        {prefersReducedMotion ? (
          mobileMenuOpen && (
            <nav
              id="docs-mobile-menu"
              aria-label="Mobile documentation navigation"
              className="md:hidden border-t border-white/[0.08] bg-[#0b0d14]/95 px-3 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-h-[calc(100dvh-3.5rem)] overflow-y-auto"
            >
              {mobileMenuBody}
            </nav>
          )
        ) : (
          <AnimatePresence initial={false}>
            {mobileMenuOpen && (
              <motion.nav
                id="docs-mobile-menu"
                aria-label="Mobile documentation navigation"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4, transition: { duration: 0.12, ease: motionEase } }}
                transition={{ duration: 0.18, ease: motionEase }}
                className="md:hidden border-t border-white/[0.08] bg-[#0b0d14]/95 px-3 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-h-[calc(100dvh-3.5rem)] overflow-y-auto"
              >
                {mobileMenuBody}
              </motion.nav>
            )}
          </AnimatePresence>
        )}
      </header>

      {/* Main */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8 min-w-0 overflow-x-clip">
        <div key={activeTab} className={`min-w-0 max-w-full ${sectionTransitionClass}`.trim()}>
        {/* VIEW 1: PITCH DECK */}
        {activeTab === 'pitch' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#11141c] border border-white/[0.08] text-xs">
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[#eef0f5] tnum">
                  Slide {String(currentSlideIndex + 1).padStart(2, '0')} / {String(PITCH_SLIDES.length).padStart(2, '0')}
                </span>
                <span className="text-[#7a8296]">·</span>
                <span className="text-blue-400 font-mono hidden sm:inline">{currentSlide.tag}</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentSlideIndex === 0}
                  onClick={() => selectSlide((i) => Math.max(0, i - 1))}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[#a3a9b8] hover:text-[#eef0f5] bg-[#1a1e28] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  title="Previous slide (Left arrow)"
                >
                  <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
                </button>

                <div className="hidden sm:flex items-center gap-1" role="tablist" aria-label="Pitch deck slides">
                  {PITCH_SLIDES.map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      role="tab"
                      aria-selected={idx === currentSlideIndex}
                      onClick={() => selectSlide(idx)}
                      className={`h-1.5 rounded-full transition-colors ${
                        idx === currentSlideIndex ? 'w-5 bg-blue-500' : 'w-1.5 bg-white/15 hover:bg-white/30'
                      }`}
                      aria-label={`Go to slide ${idx + 1}`}
                    />
                  ))}
                </div>

                <button
                  type="button"
                  disabled={currentSlideIndex === PITCH_SLIDES.length - 1}
                  onClick={() => selectSlide((i) => Math.min(PITCH_SLIDES.length - 1, i + 1))}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[#a3a9b8] hover:text-[#eef0f5] bg-[#1a1e28] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  title="Next slide (Right arrow or Space)"
                >
                  <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
                </button>

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[#a3a9b8] hover:text-[#eef0f5] bg-[#1a1e28] transition-colors ml-1"
                  title="Print or save PDF"
                >
                  <Download className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>

            <div
              key={currentSlide.id}
              className={`p-4 sm:p-10 rounded-2xl bg-[#11141c] border border-white/[0.1] min-h-[380px] sm:min-h-[400px] min-w-0 max-w-full flex flex-col justify-between ${slideTransitionClass}`.trim()}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4 mb-5">
                  <span className="px-2.5 py-1 rounded-md bg-blue-500/10 border border-blue-500/20 text-blue-400 text-xs font-mono">
                    {currentSlide.tag}
                  </span>

                  {currentSlide.stat && (
                    <div className="sm:text-right min-w-0">
                      <span className="text-2xl sm:text-3xl font-medium text-[#eef0f5] font-mono tnum">
                        {currentSlide.stat}
                      </span>
                      <p className="text-xs text-[#7a8296]">{currentSlide.statLabel}</p>
                    </div>
                  )}
                </div>

                <h2 className="text-xl sm:text-3xl font-medium tracking-tight text-[#eef0f5] mb-2">
                  {currentSlide.title}
                </h2>
                <p className="text-sm sm:text-base text-[#7a8296] mb-6">
                  {currentSlide.subtitle}
                </p>

                <div className="text-sm text-[#a3a9b8] min-w-0">{currentSlide.content}</div>
              </div>

              <div className="pt-6 mt-6 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-xs text-[#7a8296] font-mono">
                <span>Milestone AI · Architecture pitch deck</span>
                <span>Use arrow keys to navigate</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <div className="card space-y-1">
                <span className="text-xs font-mono text-[#7a8296]">The moat</span>
                <p className="text-xs text-[#a3a9b8]">
                  Active state retention and pedagogical guardrails keep answers aligned with student deliverables.
                </p>
              </div>
              <div className="card space-y-1">
                <span className="text-xs font-mono text-[#7a8296]">The engine</span>
                <p className="text-xs text-[#a3a9b8]">
                  Gemini synthesis routed through Supabase Edge functions with zero client key exposure.
                </p>
              </div>
              <div className="card space-y-1">
                <span className="text-xs font-mono text-[#7a8296]">The stack</span>
                <p className="text-xs text-[#a3a9b8]">
                  Serverless edge stack designed to support thousands of active learners cleanly.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* VIEW 2: TECHNICAL DOCUMENTATION */}
        {activeTab === 'technical' && (
          <div className="space-y-8 min-w-0 max-w-full">
            <div className="card p-4 sm:p-8 space-y-4 min-w-0 max-w-full">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#1a1e28] border border-white/[0.08] text-[#a3a9b8] flex items-center justify-center shrink-0">
                  <Layers className="w-4 h-4" strokeWidth={1.5} />
                </div>
                <div>
                  <h2 className="text-lg font-medium text-[#eef0f5]">System architecture &amp; security model</h2>
                  <p className="text-xs text-[#7a8296]">Zero-key cloud engine &amp; Deno serverless edge execution</p>
                </div>
              </div>

              <p className="text-xs sm:text-sm text-[#a3a9b8] leading-relaxed">
                Milestone AI utilizes a decoupled serverless architecture designed for high availability and zero client credentials leakage.
                All generative reasoning is proxied through Supabase Edge Functions running on Deno, accessing Google Gemini
                with streaming Server-Sent Events (SSE).
              </p>

              <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] text-xs font-mono max-w-full min-w-0 text-[#a3a9b8]">
                <div className="flex flex-col md:flex-row items-center justify-between gap-3 text-center min-w-0">
                  <div className="p-3 rounded-lg bg-[#11141c] border border-white/[0.08] w-full md:w-auto min-w-0 [overflow-wrap:anywhere]">
                    <span className="text-blue-400 font-medium block">React 19 + Vite</span>
                    <span className="text-[11px] text-[#7a8296]">Client (Vercel Edge)</span>
                  </div>
                  <span className="text-[#7a8296] shrink-0">── HTTPS / SSE ──►</span>
                  <div className="p-3 rounded-lg bg-[#11141c] border border-white/[0.08] w-full md:w-auto min-w-0 [overflow-wrap:anywhere]">
                    <span className="text-[#4cc38a] font-medium block">Supabase Edge Functions</span>
                    <span className="text-[11px] text-[#7a8296]">Deno Runtime (pgoeqctzvbzwhafcrcvq)</span>
                  </div>
                  <span className="text-[#7a8296] shrink-0">── Secret API Key ──►</span>
                  <div className="p-3 rounded-lg bg-[#11141c] border border-white/[0.08] w-full md:w-auto min-w-0 [overflow-wrap:anywhere]">
                    <span className="text-amber-400 font-medium block">Google Gemini Engine</span>
                    <span className="text-[11px] text-[#7a8296]">Auto-fallback routing</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
                  <span className="text-xs font-medium text-[#4cc38a] flex items-center gap-1.5 mb-1">
                    <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.5} /> Secret key isolation
                  </span>
                  <p className="text-xs text-[#7a8296]">
                    <code>GEMINI_API_KEY</code> is never exposed in client bundles or network requests. Injected strictly in serverless runtime.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
                  <span className="text-xs font-medium text-blue-400 flex items-center gap-1.5 mb-1">
                    <Lock className="w-3.5 h-3.5" strokeWidth={1.5} /> Postgres RLS
                  </span>
                  <p className="text-xs text-[#7a8296]">
                    Row-Level Security ensures users can only query, modify, and delete their own roadmaps, milestones, and chat logs.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08]">
                  <span className="text-xs font-medium text-amber-400 flex items-center gap-1.5 mb-1">
                    <Cpu className="w-3.5 h-3.5" strokeWidth={1.5} /> Strict domain lock
                  </span>
                  <p className="text-xs text-[#7a8296]">
                    Mentor system instructions enforce pedagogical discipline, rejecting prompt-injection attempts and off-topic queries.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-base font-medium text-[#eef0f5] flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#7a8296]" strokeWidth={1.5} />
                Supabase Edge Functions API reference
              </h3>

              <div className="space-y-4">
                {TECH_ENDPOINTS.map((endpoint) => (
                  <div key={endpoint.slug} className="card p-4 sm:p-6 space-y-4 min-w-0 max-w-full">
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 font-mono text-xs shrink-0">
                          {endpoint.method}
                        </span>
                        <code className="text-xs sm:text-sm font-medium text-[#eef0f5] break-all">{endpoint.path}</code>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono max-w-full">
                        <span className="px-2 py-0.5 rounded bg-[#0b0d14] border border-white/[0.08] text-[#a3a9b8] break-words max-w-full">
                          Model: {endpoint.model}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#0b0d14] border border-white/[0.08] text-[#a3a9b8]">
                          Temp: {endpoint.temp}
                        </span>
                      </div>
                    </div>

                    <p className="text-xs text-[#a3a9b8] leading-relaxed">{endpoint.description}</p>

                    <div className="space-y-2 min-w-0">
                      <div className="flex items-center justify-between text-xs text-[#7a8296]">
                        <span>cURL execution</span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(endpoint.curl, endpoint.slug)}
                          className="flex items-center gap-1 text-blue-400 hover:text-blue-300 transition-colors"
                        >
                          {copiedKey === endpoint.slug ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} />
                              <span className="text-[#4cc38a]">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                              <span>Copy cURL</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] text-xs font-mono text-[#a3a9b8] whitespace-pre-wrap [overflow-wrap:anywhere] max-w-full">
                        {endpoint.curl}
                      </pre>
                    </div>

                    <div className="space-y-1.5 min-w-0">
                      <span className="text-xs font-mono text-[#7a8296] block">
                        Response schema ({endpoint.responseMime})
                      </span>
                      <pre className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] text-xs font-mono text-[#a3a9b8] overflow-y-auto max-h-48 whitespace-pre-wrap [overflow-wrap:anywhere] max-w-full">
                        {typeof endpoint.response === 'string'
                          ? endpoint.response
                          : JSON.stringify(endpoint.response, null, 2)}
                      </pre>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card p-4 sm:p-6 space-y-4 min-w-0 max-w-full">
              <h3 className="text-base font-medium text-[#eef0f5] flex items-center gap-2">
                <Database className="w-4 h-4 text-[#7a8296]" strokeWidth={1.5} />
                PostgreSQL schema &amp; Row-Level Security
              </h3>
              <p className="text-xs text-[#a3a9b8] leading-relaxed">
                Relational tables structured for atomic milestone progression, deliverable checklists, and conversation turns.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs font-mono">
                <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
                  <span className="font-medium text-blue-400 block">roadmaps</span>
                  <ul className="text-[#7a8296] space-y-1 list-disc pl-4 text-xs">
                    <li><code>id (UUID, PK)</code></li>
                    <li><code>user_id (UUID, FK -&gt; profiles)</code></li>
                    <li><code>title, goal_summary, difficulty</code></li>
                    <li><code>duration_months, pacing</code></li>
                    <li><code>key_outcomes (JSONB)</code></li>
                    <li><code>status (&apos;active&apos; | &apos;completed&apos;)</code></li>
                  </ul>
                </div>

                <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
                  <span className="font-medium text-[#4cc38a] block">milestones</span>
                  <ul className="text-[#7a8296] space-y-1 list-disc pl-4 text-xs">
                    <li><code>id (UUID, PK)</code></li>
                    <li><code>roadmap_id (UUID, FK -&gt; roadmaps)</code></li>
                    <li><code>order_index, estimated_week_offset</code></li>
                    <li><code>title, description, due_date</code></li>
                    <li><code>learning_objectives, projects (JSONB)</code></li>
                    <li><code>is_major, is_completed, xp_reward</code></li>
                  </ul>
                </div>

                <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
                  <span className="font-medium text-amber-400 block">deliverables &amp; resources</span>
                  <ul className="text-[#7a8296] space-y-1 list-disc pl-4 text-xs">
                    <li><code>deliverables.milestone_id (FK)</code></li>
                    <li><code>deliverables.title, is_completed</code></li>
                    <li><code>resources.milestone_id (FK)</code></li>
                    <li><code>resources.url, type, is_free</code></li>
                  </ul>
                </div>

                <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
                  <span className="font-medium text-[#eef0f5] block">chat_messages</span>
                  <ul className="text-[#7a8296] space-y-1 list-disc pl-4 text-xs">
                    <li><code>id (UUID, PK)</code></li>
                    <li><code>roadmap_id (UUID, FK -&gt; roadmaps)</code></li>
                    <li><code>user_id (UUID, FK -&gt; profiles)</code></li>
                    <li><code>role (&apos;user&apos; | &apos;assistant&apos;)</code></li>
                    <li><code>persona (&apos;tutor&apos; | &apos;coach&apos; | &apos;peer&apos;)</code></li>
                  </ul>
                </div>

                <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
                  <span className="font-medium text-blue-400 block">user_stats &amp; user_settings</span>
                  <ul className="text-[#7a8296] space-y-1 list-disc pl-4 text-xs">
                    <li><code>total_xp, current_streak, badges</code></li>
                    <li><code>mentor_persona, push_enabled</code></li>
                    <li><code>notification_preferences (JSONB)</code></li>
                  </ul>
                </div>

                <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
                  <span className="font-medium text-[#4cc38a] block">push_subscriptions &amp; events</span>
                  <ul className="text-[#7a8296] space-y-1 list-disc pl-4 text-xs">
                    <li><code>endpoint, p256dh, auth, platform</code></li>
                    <li><code>UNIQUE (user_id, event_key)</code></li>
                    <li><code>delivered_count, sent_at</code></li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* VIEW 3: LIVE TELEMETRY */}
        {activeTab === 'telemetry' && (
          <div className="space-y-6 min-w-0 max-w-full">
            <div className="card p-4 sm:p-8 space-y-6 min-w-0 max-w-full">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-[#1a1e28] border border-white/[0.08] text-[#4cc38a] flex items-center justify-center">
                    <Activity className="w-4 h-4" strokeWidth={1.5} />
                  </div>
                  <div>
                    <h2 className="text-lg font-medium text-[#eef0f5]">Live infrastructure telemetry</h2>
                    <p className="text-xs text-[#7a8296]">Microservice latency &amp; health verification</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={runLiveHealthProbe}
                  disabled={isPinging}
                  className="btn-primary h-9 px-4 text-xs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isPinging ? 'animate-spin' : ''}`} strokeWidth={1.5} aria-hidden="true" />
                  {isPinging ? 'Pinging edge…' : 'Execute health probe'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  {
                    name: 'gemini-proxy',
                    state: probeResult ? (probeResult.status === 'healthy' ? 'Verified' : probeResult.status === 'auth_required' ? 'Auth Gated' : 'Check') : 'Configured',
                    sub: 'Supabase Edge',
                  },
                  {
                    name: 'estimate-duration',
                    state: probeResult ? (probeResult.status === 'healthy' ? `Healthy (${probeResult.durationMs}ms)` : probeResult.status === 'auth_required' ? 'Auth Protected' : `HTTP ${probeResult.statusCode || 'Err'}`) : 'Ready to probe',
                    sub: 'Supabase Edge',
                  },
                  {
                    name: 'chat-mentor (SSE)',
                    state: 'Configured',
                    sub: 'Streaming enabled',
                  },
                  {
                    name: 'PostgreSQL RLS',
                    state: user ? 'Session Active' : 'Public Read Off',
                    sub: 'pgoeqctzvbzwhafcrcvq',
                  },
                ].map((svc) => {
                  const dotClass =
                    probeResult && svc.name === 'estimate-duration'
                      ? probeResult.status === 'healthy'
                        ? 'bg-[#4cc38a]'
                        : probeResult.status === 'auth_required'
                        ? 'bg-amber-400'
                        : 'bg-[#e5484d]'
                      : 'bg-blue-400';
                  return (
                    <div key={svc.name} className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] min-w-0 [overflow-wrap:anywhere]">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs text-[#7a8296] font-mono">{svc.name}</span>
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                      </div>
                      <span className="text-base font-medium text-[#eef0f5]">{svc.state}</span>
                      <p className="text-xs text-[#7a8296] mt-0.5 font-mono">{svc.sub}</p>
                    </div>
                  );
                })}
              </div>

              {probeResult && (
                <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#eef0f5] flex items-center gap-1.5 tnum">
                      {probeResult.status === 'auth_required' ? (
                        <Lock className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                      ) : probeResult.status === 'healthy' ? (
                        <CheckCircle2 className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-[#e5484d]" strokeWidth={1.5} />
                      )}
                      {probeResult.status === 'auth_required'
                        ? 'Endpoint protected (401 Auth Required)'
                        : probeResult.status === 'healthy'
                        ? `Live probe response (${probeResult.durationMs}ms)`
                        : `Probe issue (${probeResult.durationMs}ms)`}
                    </span>
                    <span className="text-[#7a8296] font-mono">{probeResult.timestamp}</span>
                  </div>
                  <pre className="p-3 rounded-lg bg-[#07080d] font-mono text-xs text-[#a3a9b8] whitespace-pre-wrap [overflow-wrap:anywhere] max-w-full">
                    {JSON.stringify(probeResult.data || probeResult.error, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}

        {/* VIEW 4: TEAM */}
        {activeTab === 'team' && (
          <div className="card p-4 sm:p-8 space-y-6 min-w-0 max-w-full">
            <div>
              <h2 className="text-lg font-medium text-[#eef0f5]">Builders &amp; partners</h2>
              <p className="text-xs text-[#7a8296]">Engineering structured technical education</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {TEAM_MEMBERS.map((member) => (
                <div key={member.name} className="p-5 rounded-xl bg-[#0b0d14] border border-white/[0.08] flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="w-9 h-9 rounded-lg bg-[#1a1e28] text-[#eef0f5] flex items-center justify-center font-mono text-sm border border-white/[0.08]">
                        {member.avatarLetter}
                      </div>
                      <span className="text-xs font-mono px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                        {member.badge}
                      </span>
                    </div>
                    <div>
                      <h4 className="font-medium text-[#eef0f5] text-sm">{member.name}</h4>
                      <p className="text-xs text-blue-400 mt-0.5">{member.role}</p>
                    </div>
                    <p className="text-xs text-[#7a8296] leading-relaxed">{member.bio}</p>
                  </div>

                  <div className="pt-4 mt-4 border-t border-white/[0.08]">
                    <a
                      href={member.github}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-[#a3a9b8] hover:text-[#eef0f5] transition-colors"
                    >
                      Learn more <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        </div>
      </main>

      {/* Footer */}
      <footer className="text-center text-xs text-[#7a8296] py-6 border-t border-white/[0.08]">
        <p>© {new Date().getFullYear()} Milestone AI · Architecture &amp; Technical Documentation</p>
      </footer>
    </div>
  );
}
