// src/pages/TokenAnalyticsPage.jsx
// Unified Observability, Retrieval/Agent Telemetry & Phase 7 Evaluation Suite Dashboard.
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bot,
  CheckCircle2,
  Cpu,
  Database,
  FlaskConical,
  Gauge,
  Layers,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import Layout from '../components/common/Layout';
import Spinner from '../components/common/Spinner';
import { useTokenAnalytics } from '../hooks/useTokenAnalytics';

function formatCompact(num) {
  const n = Number(num) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

function formatUsd(usd) {
  const n = Number(usd) || 0;
  if (n === 0) return '$0.0000';
  if (n < 0.0001) return `$${n.toFixed(6)}`;
  return `$${n.toFixed(4)}`;
}

function formatTimestamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDelta(val, suffix = '') {
  const n = Number(val) || 0;
  const sign = n > 0 ? '+' : '';
  return `${sign}${n}${suffix}`;
}

const TABS = [
  { id: 'llm', label: 'LLM & Tokens', icon: Cpu },
  { id: 'retrieval', label: 'Retrieval & GraphRAG', icon: Search },
  { id: 'agent', label: 'Agent & MCP Health', icon: Bot },
  { id: 'evaluation', label: 'Evaluation Suite', icon: FlaskConical },
];

export default function TokenAnalyticsPage() {
  const [windowDays, setWindowDays] = useState(30);
  const [activeTab, setActiveTab] = useState('llm');
  const {
    summary,
    retrievalSummary,
    agentSummary,
    recentEvaluations,
    benchmarkReport,
    evaluationReport,
    storageSource,
    loading,
    runningBenchmark,
    runningEvaluation,
    refresh,
    runBenchmark,
    runEvaluationSuite,
  } = useTokenAnalytics(windowDays);

  const maxModelTokens = Math.max(
    1,
    ...(summary.byModel || []).map((m) => Number(m.totalTokens) || 0)
  );

  return (
    <Layout>
      <div className="space-y-7">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-[#eef0f5] flex items-center gap-2.5">
                <BarChart3
                  className="w-6 h-6 text-blue-400 shrink-0"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                Observability &amp; evaluation ledger
              </h1>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#1a1e28] border border-white/[0.08] text-[#a3a9b8]">
                {storageSource === 'cloud'
                  ? 'Supabase Postgres Ledger'
                  : storageSource === 'cloud+local'
                  ? 'Local Cache + Cloud Sync'
                  : 'Local Telemetry Cache'}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-[#7a8296] mt-1 max-w-2xl">
              Live telemetry across LLM token efficiency, Adaptive Hybrid &amp; GraphRAG retrieval quality,
              controlled Agent/MCP tool calls, and repeatable offline benchmarks ($0 billed on Free Tier).
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              aria-label="Analytics time window"
              value={windowDays}
              onChange={(e) => setWindowDays(Number(e.target.value))}
              className="h-9 px-3 rounded-lg bg-[#11141c] border border-white/[0.1] text-xs font-mono text-[#eef0f5]"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              className="btn-secondary h-9 px-3.5 text-xs"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              Refresh
            </button>
            <Link to="/settings" className="btn-secondary h-9 px-3.5 text-xs">
              <Sliders className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              Routing rules
            </Link>
          </div>
        </div>

        {/* Always-visible 6-Card Overview Strip */}
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-3 bg-[#11141c] border border-white/[0.08] rounded-xl">
            <Spinner size="md" />
            <span className="text-xs font-mono text-[#7a8296]">Loading observability ledger…</span>
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-6 bg-[#11141c] border border-white/[0.08] rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
            <div className="p-4 sm:p-5 space-y-1 border-r lg:border-r-0 border-white/[0.08]">
              <span className="text-[11px] font-mono text-[#7a8296] block">Total tokens</span>
              <p className="text-xl sm:text-2xl font-medium font-mono tnum text-[#eef0f5]">
                {formatCompact(summary.totalTokens)}
              </p>
              <p className="text-[11px] font-mono text-[#7a8296] tnum">
                {formatCompact(summary.totalInputTokens)} in · {formatCompact(summary.totalOutputTokens)} out
              </p>
            </div>

            <div className="p-4 sm:p-5 space-y-1">
              <span className="text-[11px] font-mono text-[#7a8296] block">Avg / request</span>
              <p className="text-xl sm:text-2xl font-medium font-mono tnum text-[#eef0f5]">
                {formatCompact(summary.avgTokensPerRequest)}
              </p>
              <p className="text-[11px] font-mono text-[#7a8296] tnum">
                {summary.totalRequests} req · {summary.totalRetries || 0} retries · {summary.totalErrors || 0} err
              </p>
            </div>

            <div className="p-4 sm:p-5 space-y-1 border-r lg:border-r-0 border-white/[0.08]">
              <span className="text-[11px] font-mono text-[#7a8296] block">Baseline savings</span>
              <p className="text-xl sm:text-2xl font-medium font-mono tnum text-[#4cc38a]">
                {summary.overallSavingsPercent}%
              </p>
              <p className="text-[11px] font-mono text-[#7a8296] tnum">
                {formatCompact(summary.totalTokensSaved)} saved · {formatCompact(summary.totalCachedTokens)} cached
              </p>
            </div>

            <div className="p-4 sm:p-5 space-y-1">
              <span className="text-[11px] font-mono text-[#7a8296] block">Retrieval quality</span>
              <p className="text-xl sm:text-2xl font-medium font-mono tnum text-blue-400">
                {retrievalSummary.totalQueries > 0 ? retrievalSummary.avgConfidence : '—'}
              </p>
              <p className="text-[11px] font-mono text-[#7a8296] tnum">
                {retrievalSummary.totalQueries} queries · {retrievalSummary.citationCoverageRatePercent}% cited
              </p>
            </div>

            <div className="p-4 sm:p-5 space-y-1 border-r lg:border-r-0 border-white/[0.08]">
              <span className="text-[11px] font-mono text-[#7a8296] block">Agent &amp; MCP health</span>
              <p className="text-xl sm:text-2xl font-medium font-mono tnum text-[#eef0f5]">
                {agentSummary.totalExecutions > 0 ? `${agentSummary.successRatePercent}%` : '—'}
              </p>
              <p className="text-[11px] font-mono text-[#7a8296] tnum">
                {agentSummary.totalExecutions} calls · {agentSummary.externalMcpCount} ext MCP
              </p>
            </div>

            <div className="p-4 sm:p-5 space-y-1">
              <span className="text-[11px] font-mono text-[#7a8296] block">Indicative API value</span>
              <p className="text-xl sm:text-2xl font-medium font-mono tnum text-[#eef0f5]">
                {formatUsd(summary.totalEstimatedCostUsd)}
              </p>
              <p className="text-[11px] font-mono text-[#4cc38a]">$0 billed (free tier)</p>
            </div>
          </div>
        )}

        {/* Section Switcher Tabs */}
        <div
          role="tablist"
          aria-label="Observability views"
          className="flex flex-wrap items-center gap-2 p-1.5 rounded-xl bg-[#11141c] border border-white/[0.08]"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={selected}
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                  selected
                    ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                    : 'text-[#a3a9b8] hover:text-[#eef0f5] border border-transparent hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: LLM & TOKENS */}
        {activeTab === 'llm' && (
          <div className="space-y-6">
            {/* Source Attribution Banner */}
            <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start sm:items-center gap-2.5 text-[#a3a9b8]">
                <ShieldCheck
                  className="w-4 h-4 text-[#4cc38a] shrink-0 mt-0.5 sm:mt-0"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>
                  Accounting distinguishes actual Gemini{' '}
                  <code className="font-mono text-[#eef0f5]">usageMetadata</code> (
                  {summary.providerReportedCount} requests) from fallback tokenizer estimates (
                  {summary.estimatedCount} requests). Error rate: {summary.errorRatePercent}% · Total
                  tool tokens: {formatCompact(summary.totalToolTokens || 0)}.
                </span>
              </div>
              <span className="text-[11px] font-mono text-[#7a8296] shrink-0 tnum">
                Avg prompt context: {formatCompact(summary.avgContextSize)} tok
              </span>
            </div>

            {/* By Model & Workflow */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-[#eef0f5] flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-[#7a8296]" strokeWidth={1.5} aria-hidden="true" />
                    Consumption &amp; reliability by model
                  </h2>
                  <span className="text-[11px] font-mono text-[#7a8296] tnum">
                    {summary.byModel.length} active model{summary.byModel.length === 1 ? '' : 's'}
                  </span>
                </div>

                {summary.byModel.length === 0 ? (
                  <p className="text-xs text-[#7a8296] py-6 text-center bg-[#0b0d14] border border-white/[0.06] rounded-lg">
                    No AI requests recorded in this window yet. Ask the Mentor or generate a blueprint to populate live telemetry.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {summary.byModel.map((m) => {
                      const pct = Math.max(4, Math.round((m.totalTokens / maxModelTokens) * 100));
                      return (
                        <div
                          key={m.model}
                          className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.06] space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono font-medium text-[#eef0f5] truncate">
                              {m.model}
                            </span>
                            <span className="font-mono text-[#a3a9b8] shrink-0 tnum">
                              {formatCompact(m.totalTokens)} tok · {m.requests} req
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-blue-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#7a8296] tnum">
                            <span>
                              {formatCompact(m.inputTokens)} in / {formatCompact(m.outputTokens)} out
                              {m.cachedTokens > 0 ? ` / ${formatCompact(m.cachedTokens)} cached` : ''}
                            </span>
                            <span>
                              {m.avgLatencyMs} ms avg · {m.retryCount || 0} retry ·{' '}
                              {m.errorCount || 0} err · ref {formatUsd(m.estimatedCostUsd)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-[#eef0f5] flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#7a8296]" strokeWidth={1.5} aria-hidden="true" />
                    Consumption by workflow
                  </h2>
                  <span className="text-[11px] font-mono text-[#7a8296] tnum">
                    {summary.byAction.length} task type{summary.byAction.length === 1 ? '' : 's'}
                  </span>
                </div>

                {summary.byAction.length === 0 ? (
                  <p className="text-xs text-[#7a8296] py-6 text-center bg-[#0b0d14] border border-white/[0.06] rounded-lg">
                    Per-task usage breakdown appears automatically after your first blueprint compile, quiz, or mentor turn.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-[11px] font-mono text-[#7a8296]">
                          <th className="py-2 pr-3 font-normal">Task</th>
                          <th className="py-2 px-2 font-normal text-right">Reqs</th>
                          <th className="py-2 px-2 font-normal text-right">Avg in</th>
                          <th className="py-2 px-2 font-normal text-right">Total</th>
                          <th className="py-2 pl-2 font-normal text-right">Saved</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06] font-mono tnum">
                        {summary.byAction.map((a) => (
                          <tr key={a.action} className="text-[#a3a9b8]">
                            <td className="py-2.5 pr-3 text-[#eef0f5]">{a.action}</td>
                            <td className="py-2.5 px-2 text-right">{a.requests}</td>
                            <td className="py-2.5 px-2 text-right">{formatCompact(a.avgInputTokens)}</td>
                            <td className="py-2.5 px-2 text-right">{formatCompact(a.totalTokens)}</td>
                            <td className="py-2.5 pl-2 text-right text-[#4cc38a]">
                              {a.tokensSaved > 0 ? `-${formatCompact(a.tokensSaved)}` : '0'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Baseline vs Optimized Token Optimization Benchmark */}
            <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
                <div>
                  <h2 className="text-base font-medium text-[#eef0f5] flex items-center gap-2">
                    <Gauge className="w-4 h-4 text-blue-400" strokeWidth={1.5} aria-hidden="true" />
                    Token optimization benchmark (baseline vs. pruned)
                  </h2>
                  <p className="text-xs text-[#7a8296] mt-1 max-w-2xl">
                    {benchmarkReport.methodology}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={runBenchmark}
                  disabled={runningBenchmark}
                  className="btn-primary h-9 px-4 text-xs shrink-0 self-start sm:self-auto"
                >
                  <Play className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                  {runningBenchmark ? 'Running suite…' : 'Run token benchmark'}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.06]">
                  <span className="text-[11px] font-mono text-[#7a8296] block">Baseline total</span>
                  <span className="text-lg font-mono font-medium text-[#eef0f5] tnum">
                    {benchmarkReport.totalBaselineTokens.toLocaleString()} tok
                  </span>
                </div>
                <div className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.06]">
                  <span className="text-[11px] font-mono text-[#7a8296] block">Optimized total</span>
                  <span className="text-lg font-mono font-medium text-blue-400 tnum">
                    {benchmarkReport.totalOptimizedTokens.toLocaleString()} tok
                  </span>
                </div>
                <div className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.06]">
                  <span className="text-[11px] font-mono text-[#7a8296] block">Measured reduction</span>
                  <span className="text-lg font-mono font-medium text-[#4cc38a] tnum">
                    -{benchmarkReport.overallSavingsPercent}% ({benchmarkReport.totalTokensSaved} tok)
                  </span>
                </div>
                <div className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.06]">
                  <span className="text-[11px] font-mono text-[#7a8296] block">Fact retention</span>
                  <span className="text-lg font-mono font-medium text-[#4cc38a] flex items-center gap-1.5 tnum">
                    <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                    {benchmarkReport.averageFactRetentionRate}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {benchmarkReport.cases.map((c) => (
                  <div
                    key={c.id}
                    className="p-4 rounded-lg bg-[#0b0d14] border border-white/[0.08] space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-mono uppercase tracking-wider text-blue-400">
                          {c.category.replace('_', ' ')}
                        </span>
                        <h3 className="text-xs sm:text-sm font-medium text-[#eef0f5] mt-0.5">
                          {c.label}
                        </h3>
                      </div>
                      <span
                        className={`text-[11px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                          c.qualityPassed
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-[#4cc38a]'
                            : 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                        }`}
                      >
                        {c.qualityPassed ? 'Quality OK' : 'Degraded'}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-1 text-xs font-mono tnum">
                      <div>
                        <span className="text-[10px] text-[#7a8296] block">Before → After</span>
                        <span className="text-[#eef0f5]">
                          {c.baselineInputTokens} → {c.optimizedInputTokens}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#7a8296] block">Token reduction</span>
                        <span className="text-[#4cc38a]">-{c.savingsPercent}%</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#7a8296] block">Facts retained</span>
                        <span className="text-[#eef0f5]">
                          {c.requiredFactsRetained}/{c.requiredFactsTotal} ({c.factRetentionRate}%)
                        </span>
                      </div>
                    </div>

                    <p className="text-[11px] text-[#7a8296] leading-relaxed">{c.notes}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Recent LLM Requests Table */}
            <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-[#eef0f5] flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#7a8296]" strokeWidth={1.5} aria-hidden="true" />
                  Recent LLM request traces
                </h2>
                <span className="text-[11px] font-mono text-[#7a8296] flex items-center gap-1.5 tnum">
                  <Database className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                  Latest {summary.recentRequests.length}
                </span>
              </div>

              {summary.recentRequests.length === 0 ? (
                <p className="text-xs text-[#7a8296] py-6 text-center bg-[#0b0d14] border border-white/[0.06] rounded-lg">
                  No request traces recorded yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-[11px] font-mono text-[#7a8296]">
                        <th className="py-2 pr-3 font-normal">Time</th>
                        <th className="py-2 px-2 font-normal">Task</th>
                        <th className="py-2 px-2 font-normal">Model</th>
                        <th className="py-2 px-2 font-normal">Status</th>
                        <th className="py-2 px-2 font-normal">Source</th>
                        <th className="py-2 px-2 font-normal text-right">In / Out</th>
                        <th className="py-2 px-2 font-normal text-right">Saved</th>
                        <th className="py-2 pl-2 font-normal text-right">Latency</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] font-mono tnum">
                      {summary.recentRequests.map((row, idx) => {
                        const rowStatus =
                          row.status || row.optimization_metadata?.status || 'success';
                        const rowRetries =
                          row.retry_count ?? row.optimization_metadata?.retryCount ?? 0;
                        return (
                          <tr key={row.id || `${row.created_at}-${idx}`} className="text-[#a3a9b8]">
                            <td className="py-2.5 pr-3 whitespace-nowrap text-[#7a8296]">
                              {formatTimestamp(row.created_at)}
                            </td>
                            <td className="py-2.5 px-2 text-[#eef0f5]">{row.action}</td>
                            <td className="py-2.5 px-2 whitespace-nowrap">{row.model_used}</td>
                            <td className="py-2.5 px-2 whitespace-nowrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] border ${
                                  rowStatus === 'error'
                                    ? 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                                    : rowStatus === 'partial'
                                    ? 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                                    : 'bg-emerald-500/10 border-emerald-500/25 text-[#4cc38a]'
                                }`}
                              >
                                {rowStatus}
                                {rowRetries > 0 ? ` (${rowRetries}r)` : ''}
                              </span>
                            </td>
                            <td className="py-2.5 px-2">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] border ${
                                  row.usage_source === 'provider'
                                    ? 'bg-emerald-500/10 border-emerald-500/25 text-[#4cc38a]'
                                    : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                                }`}
                              >
                                {row.usage_source}
                              </span>
                            </td>
                            <td className="py-2.5 px-2 text-right whitespace-nowrap">
                              {row.input_tokens} / {row.output_tokens}
                            </td>
                            <td className="py-2.5 px-2 text-right text-[#4cc38a] whitespace-nowrap">
                              {row.tokens_saved > 0 ? `-${row.tokens_saved}` : '0'}
                            </td>
                            <td className="py-2.5 pl-2 text-right whitespace-nowrap text-[#7a8296]">
                              {row.latency_ms ? `${row.latency_ms} ms` : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: RETRIEVAL & GRAPHRAG */}
        {activeTab === 'retrieval' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Total queries</span>
                <p className="text-xl font-mono font-medium text-[#eef0f5] tnum mt-1">
                  {retrievalSummary.totalQueries}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Mean confidence</span>
                <p className="text-xl font-mono font-medium text-blue-400 tnum mt-1">
                  {retrievalSummary.avgConfidence}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Avg top score</span>
                <p className="text-xl font-mono font-medium text-[#eef0f5] tnum mt-1">
                  {retrievalSummary.avgTopScore}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Citation coverage</span>
                <p className="text-xl font-mono font-medium text-[#4cc38a] tnum mt-1">
                  {retrievalSummary.citationCoverageRatePercent}%
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Fallback rate</span>
                <p className="text-xl font-mono font-medium text-amber-300 tnum mt-1">
                  {retrievalSummary.fallbackRatePercent}%
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Avg latency</span>
                <p className="text-xl font-mono font-medium text-[#eef0f5] tnum mt-1">
                  {retrievalSummary.avgLatencyMs} ms
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
                <h2 className="text-sm font-medium text-[#eef0f5]">Strategy routing distribution</h2>
                {retrievalSummary.byStrategy.length === 0 ? (
                  <p className="text-xs text-[#7a8296] py-6 text-center bg-[#0b0d14] border border-white/[0.06] rounded-lg">
                    No retrieval telemetry events recorded yet. Upload documents and ask grounded Mentor questions to inspect live routing.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {retrievalSummary.byStrategy.map((s) => (
                      <div
                        key={s.strategy}
                        className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.06] space-y-2"
                      >
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span className="text-[#eef0f5] font-medium">{s.strategy}</span>
                          <span className="text-[#a3a9b8] tnum">
                            {s.count} queries ({s.sharePercent}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#4cc38a]"
                            style={{ width: `${Math.max(4, Math.round(s.sharePercent))}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[11px] font-mono text-[#7a8296] tnum">
                          <span>Avg confidence: {s.avgConfidence}</span>
                          <span>{s.avgLatencyMs} ms avg</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
                <h2 className="text-sm font-medium text-[#eef0f5]">Query intent mix</h2>
                {retrievalSummary.byIntent.length === 0 ? (
                  <p className="text-xs text-[#7a8296] py-6 text-center bg-[#0b0d14] border border-white/[0.06] rounded-lg">
                    Query classification breakdown appears alongside retrieval traces.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {retrievalSummary.byIntent.map((it) => (
                      <div
                        key={it.intent}
                        className="flex items-center justify-between p-3 rounded-lg bg-[#0b0d14] border border-white/[0.06] text-xs font-mono"
                      >
                        <span className="text-[#eef0f5]">{it.intent}</span>
                        <span className="text-blue-400 tnum">{it.count}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-[#eef0f5]">Recent retrieval executions</h2>
                <span className="text-[11px] font-mono text-[#7a8296] tnum">
                  Insufficient evidence rate: {retrievalSummary.insufficientEvidenceRatePercent}%
                </span>
              </div>
              {retrievalSummary.recentRetrievals.length === 0 ? (
                <p className="text-xs text-[#7a8296] py-6 text-center bg-[#0b0d14] border border-white/[0.06] rounded-lg">
                  No retrieval events logged yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-[11px] font-mono text-[#7a8296]">
                        <th className="py-2 pr-3 font-normal">Time</th>
                        <th className="py-2 px-2 font-normal">Query</th>
                        <th className="py-2 px-2 font-normal">Strategy</th>
                        <th className="py-2 px-2 font-normal text-right">Chunks</th>
                        <th className="py-2 px-2 font-normal text-right">Confidence</th>
                        <th className="py-2 pl-2 font-normal text-right">Latency</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] font-mono tnum">
                      {retrievalSummary.recentRetrievals.map((r, idx) => (
                        <tr key={r.id || `${r.created_at}-${idx}`} className="text-[#a3a9b8]">
                          <td className="py-2.5 pr-3 whitespace-nowrap text-[#7a8296]">
                            {formatTimestamp(r.created_at)}
                          </td>
                          <td className="py-2.5 px-2 text-[#eef0f5] max-w-[260px] truncate">
                            {r.query_text}
                          </td>
                          <td className="py-2.5 px-2 whitespace-nowrap">
                            {r.strategy_used}
                            {r.fallback_triggered ? ' (fallback)' : ''}
                            {r.insufficient_evidence ? ' · abstained' : ''}
                          </td>
                          <td className="py-2.5 px-2 text-right">{r.returned_count || 0}</td>
                          <td className="py-2.5 px-2 text-right">
                            {Number(r.confidence || 0).toFixed(2)}
                          </td>
                          <td className="py-2.5 pl-2 text-right whitespace-nowrap text-[#7a8296]">
                            {r.latency_ms || 0} ms
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: AGENT & MCP HEALTH */}
        {activeTab === 'agent' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Tool calls</span>
                <p className="text-xl font-mono font-medium text-[#eef0f5] tnum mt-1">
                  {agentSummary.totalExecutions}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Reliability</span>
                <p className="text-xl font-mono font-medium text-[#4cc38a] tnum mt-1">
                  {agentSummary.totalExecutions > 0 ? `${agentSummary.successRatePercent}%` : '—'}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Tools / request</span>
                <p className="text-xl font-mono font-medium text-blue-400 tnum mt-1">
                  {agentSummary.avgToolsPerRequest}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Internal / Ext MCP</span>
                <p className="text-xl font-mono font-medium text-[#eef0f5] tnum mt-1">
                  {agentSummary.internalCount} / {agentSummary.externalMcpCount}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Ext MCP latency</span>
                <p className="text-xl font-mono font-medium text-[#eef0f5] tnum mt-1">
                  {agentSummary.externalMcpAvgLatencyMs} ms
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08]">
                <span className="text-[11px] font-mono text-[#7a8296] block">Gated / Denied</span>
                <p className="text-xl font-mono font-medium text-amber-300 tnum mt-1">
                  {agentSummary.confirmationRequiredCount + agentSummary.deniedCount}
                </p>
              </div>
            </div>

            <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
              <h2 className="text-sm font-medium text-[#eef0f5]">Tool execution breakdown</h2>
              {agentSummary.byTool.length === 0 ? (
                <p className="text-xs text-[#7a8296] py-6 text-center bg-[#0b0d14] border border-white/[0.06] rounded-lg">
                  No controlled agent or external MCP tool calls recorded in this window yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-[11px] font-mono text-[#7a8296]">
                        <th className="py-2 pr-3 font-normal">Tool</th>
                        <th className="py-2 px-2 font-normal">Source</th>
                        <th className="py-2 px-2 font-normal">Trust level</th>
                        <th className="py-2 px-2 font-normal text-right">Calls</th>
                        <th className="py-2 px-2 font-normal text-right">Success</th>
                        <th className="py-2 px-2 font-normal text-right">Errors</th>
                        <th className="py-2 pl-2 font-normal text-right">Avg latency</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] font-mono tnum">
                      {agentSummary.byTool.map((t) => (
                        <tr key={t.qualifiedName} className="text-[#a3a9b8]">
                          <td className="py-2.5 pr-3 text-[#eef0f5]">{t.qualifiedName}</td>
                          <td className="py-2.5 px-2">{t.toolSource}</td>
                          <td className="py-2.5 px-2">{t.trustLevel}</td>
                          <td className="py-2.5 px-2 text-right">{t.calls}</td>
                          <td className="py-2.5 px-2 text-right text-[#4cc38a]">{t.successCount}</td>
                          <td className="py-2.5 px-2 text-right text-rose-300">{t.errorCount}</td>
                          <td className="py-2.5 pl-2 text-right text-[#7a8296]">{t.avgLatencyMs} ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: REPRODUCIBLE EVALUATION SUITE */}
        {activeTab === 'evaluation' && (
          <div className="space-y-6">
            <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-base font-medium text-[#eef0f5] flex items-center gap-2">
                      <FlaskConical
                        className="w-4 h-4 text-blue-400"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      Baseline RAG vs. Adaptive Hybrid + GraphRAG Evaluation
                    </h2>
                    {evaluationReport && (
                      <span
                        className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                          evaluationReport.overallPassed
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-[#4cc38a]'
                            : 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                        }`}
                      >
                        {evaluationReport.overallPassed ? 'Suite Verified' : 'Attention Required'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#7a8296] mt-1 max-w-3xl">
                    {evaluationReport?.methodology ||
                      'Runs fixed-chunk dense baseline vs. Adaptive Hybrid+GraphRAG, Agent trust gates, and Token optimization across 7 IR/faithfulness cases + 4 agent cases.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={runEvaluationSuite}
                  disabled={runningEvaluation}
                  className="btn-primary h-9 px-4 text-xs shrink-0 self-start sm:self-auto"
                >
                  <Play className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                  {runningEvaluation ? 'Running evaluation…' : 'Run full evaluation'}
                </button>
              </div>

              {!evaluationReport ? (
                <div className="py-10 flex items-center justify-center gap-3">
                  <Spinner size="md" />
                  <span className="text-xs font-mono text-[#7a8296]">
                    Computing offline baseline vs. adaptive evaluation…
                  </span>
                </div>
              ) : (
                <>
                  {/* Aggregate Comparison Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-[11px] font-mono text-[#7a8296]">
                          <th className="py-2 pr-3 font-normal">Metric (n={evaluationReport.ragComparison.queryCount} queries)</th>
                          <th className="py-2 px-3 font-normal text-right">Naive Fixed Vector Baseline</th>
                          <th className="py-2 px-3 font-normal text-right">Adaptive Hybrid + GraphRAG</th>
                          <th className="py-2 pl-3 font-normal text-right">Measured Delta</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06] font-mono tnum">
                        <tr>
                          <td className="py-2.5 pr-3 text-[#eef0f5]">Mean Recall@3</td>
                          <td className="py-2.5 px-3 text-right text-[#a3a9b8]">
                            {evaluationReport.ragComparison.baseline.meanRecallAt3}
                          </td>
                          <td className="py-2.5 px-3 text-right text-blue-400">
                            {evaluationReport.ragComparison.adaptive.meanRecallAt3}
                          </td>
                          <td className="py-2.5 pl-3 text-right text-[#4cc38a]">
                            {formatDelta(evaluationReport.ragComparison.deltas.recallAt3Delta)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-3 text-[#eef0f5]">Mean Reciprocal Rank (MRR)</td>
                          <td className="py-2.5 px-3 text-right text-[#a3a9b8]">
                            {evaluationReport.ragComparison.baseline.meanMrr}
                          </td>
                          <td className="py-2.5 px-3 text-right text-blue-400">
                            {evaluationReport.ragComparison.adaptive.meanMrr}
                          </td>
                          <td className="py-2.5 pl-3 text-right text-[#4cc38a]">
                            {formatDelta(evaluationReport.ragComparison.deltas.mrrDelta)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-3 text-[#eef0f5]">nDCG@3</td>
                          <td className="py-2.5 px-3 text-right text-[#a3a9b8]">
                            {evaluationReport.ragComparison.baseline.meanNdcgAt3}
                          </td>
                          <td className="py-2.5 px-3 text-right text-blue-400">
                            {evaluationReport.ragComparison.adaptive.meanNdcgAt3}
                          </td>
                          <td className="py-2.5 pl-3 text-right text-[#4cc38a]">
                            {formatDelta(evaluationReport.ragComparison.deltas.ndcgAt3Delta)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-3 text-[#eef0f5]">Citation coverage</td>
                          <td className="py-2.5 px-3 text-right text-[#a3a9b8]">
                            {evaluationReport.ragComparison.baseline.meanCitationCoverage}
                          </td>
                          <td className="py-2.5 px-3 text-right text-blue-400">
                            {evaluationReport.ragComparison.adaptive.meanCitationCoverage}
                          </td>
                          <td className="py-2.5 pl-3 text-right text-[#4cc38a]">
                            {formatDelta(evaluationReport.ragComparison.deltas.citationCoverageDelta)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-3 text-[#eef0f5]">Answer faithfulness pass rate</td>
                          <td className="py-2.5 px-3 text-right text-[#a3a9b8]">
                            {evaluationReport.ragComparison.baseline.faithfulnessPassRate}%
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#4cc38a]">
                            {evaluationReport.ragComparison.adaptive.faithfulnessPassRate}%
                          </td>
                          <td className="py-2.5 pl-3 text-right text-[#4cc38a]">
                            {formatDelta(
                              evaluationReport.ragComparison.deltas.faithfulnessDeltaPercent,
                              '%'
                            )}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-3 text-[#eef0f5]">
                            Abstention accuracy (insufficient source)
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#a3a9b8]">
                            {evaluationReport.ragComparison.baseline.abstentionAccuracy}%
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#4cc38a]">
                            {evaluationReport.ragComparison.adaptive.abstentionAccuracy}%
                          </td>
                          <td className="py-2.5 pl-3 text-right text-[#4cc38a]">
                            {formatDelta(
                              evaluationReport.ragComparison.deltas.abstentionDeltaPercent,
                              '%'
                            )}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-3 text-[#eef0f5]">Avg assembled context size</td>
                          <td className="py-2.5 px-3 text-right text-[#a3a9b8]">
                            {evaluationReport.ragComparison.baseline.avgContextTokens} tok
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#eef0f5]">
                            {evaluationReport.ragComparison.adaptive.avgContextTokens} tok
                          </td>
                          <td className="py-2.5 pl-3 text-right text-[#7a8296]">
                            {formatDelta(
                              evaluationReport.ragComparison.deltas.contextTokenDelta,
                              ' tok'
                            )}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* Per-Query Dataset Matrix */}
                  <div className="space-y-3 pt-2">
                    <h3 className="text-xs font-mono uppercase tracking-wider text-[#7a8296]">
                      Per-query retrieval &amp; faithfulness matrix
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-white/[0.08] text-[11px] font-mono text-[#7a8296]">
                            <th className="py-2 pr-3 font-normal">Case</th>
                            <th className="py-2 px-2 font-normal">Category</th>
                            <th className="py-2 px-2 font-normal">Strategy</th>
                            <th className="py-2 px-2 font-normal text-right">Base R@3</th>
                            <th className="py-2 px-2 font-normal text-right">Adapt R@3</th>
                            <th className="py-2 px-2 font-normal text-right">nDCG@3</th>
                            <th className="py-2 pl-2 font-normal text-right">Faithfulness</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] font-mono tnum">
                          {evaluationReport.ragComparison.cases.map((c) => (
                            <tr key={c.id} className="text-[#a3a9b8]">
                              <td className="py-2.5 pr-3 text-[#eef0f5]">{c.label}</td>
                              <td className="py-2.5 px-2 whitespace-nowrap text-[#7a8296]">
                                {c.category}
                              </td>
                              <td className="py-2.5 px-2 whitespace-nowrap text-blue-300">
                                {c.adaptive.strategyUsed}
                                {c.adaptive.graphPathsCount > 0
                                  ? ` (${c.adaptive.graphPathsCount} path)`
                                  : ''}
                              </td>
                              <td className="py-2.5 px-2 text-right">{c.baseline.recallAt3}</td>
                              <td className="py-2.5 px-2 text-right text-[#4cc38a]">
                                {c.adaptive.recallAt3}
                              </td>
                              <td className="py-2.5 px-2 text-right">{c.adaptive.ndcgAt3}</td>
                              <td className="py-2.5 pl-2 text-right">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] border ${
                                    c.adaptive.faithfulnessPassed
                                      ? 'bg-emerald-500/10 border-emerald-500/25 text-[#4cc38a]'
                                      : 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                                  }`}
                                >
                                  {c.adaptive.faithfulnessPassed ? 'Pass' : 'Fail'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Agent & MCP Trust-Gate Evaluation */}
                  <div className="space-y-3 pt-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-mono uppercase tracking-wider text-[#7a8296]">
                        Controlled Agent &amp; MCP trust-gate checks
                      </h3>
                      <span className="text-xs font-mono text-[#4cc38a] tnum">
                        {evaluationReport.agentEvaluation.passedCases}/
                        {evaluationReport.agentEvaluation.totalCases} passed (
                        {evaluationReport.agentEvaluation.passRatePercent}%)
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {evaluationReport.agentEvaluation.cases.map((a) => (
                        <div
                          key={a.id}
                          className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-[#eef0f5]">{a.label}</span>
                            <span
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${
                                a.passed
                                  ? 'bg-emerald-500/10 border-emerald-500/25 text-[#4cc38a]'
                                  : 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                              }`}
                            >
                              {a.passed ? 'Pass' : 'Fail'}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono text-blue-400">
                            stop={a.stopReason} · tool_calls={a.toolCallsExecuted}
                          </p>
                          <p className="text-[11px] text-[#7a8296]">{a.notes}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>

            {recentEvaluations.length > 0 && (
              <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-3">
                <h3 className="text-sm font-medium text-[#eef0f5]">
                  Saved cloud evaluation snapshots
                </h3>
                <div className="space-y-2">
                  {recentEvaluations.map((ev) => (
                    <div
                      key={ev.id}
                      className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-[#0b0d14] border border-white/[0.06] text-xs font-mono tnum"
                    >
                      <span className="text-[#eef0f5]">{ev.suite_name}</span>
                      <span className="text-[#a3a9b8]">
                        R@3={ev.summary?.ragMeanRecallAt3 ?? '—'} · Agent=
                        {ev.summary?.agentPassRatePercent ?? '—'}% · Savings=
                        {ev.summary?.tokenSavingsPercent ?? '—'}%
                      </span>
                      <span className="text-[#7a8296]">{formatTimestamp(ev.created_at)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Layout>
  );
}
