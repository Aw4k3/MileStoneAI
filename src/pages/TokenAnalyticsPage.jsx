// src/pages/TokenAnalyticsPage.jsx
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Cpu,
  Database,
  Gauge,
  Layers,
  Play,
  RefreshCw,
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

export default function TokenAnalyticsPage() {
  const [windowDays, setWindowDays] = useState(30);
  const {
    summary,
    benchmarkReport,
    storageSource,
    loading,
    runningBenchmark,
    refresh,
    runBenchmark,
  } = useTokenAnalytics(windowDays);

  const maxModelTokens = Math.max(
    1,
    ...(summary.byModel || []).map((m) => Number(m.totalTokens) || 0)
  );

  return (
    <Layout>
      <div className="space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-[#eef0f5] flex items-center gap-2.5">
                <BarChart3 className="w-6 h-6 text-blue-400 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                Token optimization &amp; telemetry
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
              Per-request token consumption, prompt &amp; context savings against unoptimized baselines,
              and quality-verified routing benchmarks (Google AI Studio Free Tier: $0 billed).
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

        {/* KPI Ledger Strip */}
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-3 bg-[#11141c] border border-white/[0.08] rounded-xl">
            <Spinner size="md" />
            <span className="text-xs font-mono text-[#7a8296]">Loading telemetry ledger…</span>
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
                {summary.totalRequests} requests
              </p>
            </div>

            <div className="p-4 sm:p-5 space-y-1 border-r lg:border-r-0 border-white/[0.08]">
              <span className="text-[11px] font-mono text-[#7a8296] block">Cached input</span>
              <p className="text-xl sm:text-2xl font-medium font-mono tnum text-blue-400">
                {formatCompact(summary.totalCachedTokens)}
              </p>
              <p className="text-[11px] font-mono text-[#7a8296]">prefix cache hits</p>
            </div>

            <div className="p-4 sm:p-5 space-y-1">
              <span className="text-[11px] font-mono text-[#7a8296] block">Avg context size</span>
              <p className="text-xl sm:text-2xl font-medium font-mono tnum text-[#eef0f5]">
                {formatCompact(summary.avgContextSize)}
              </p>
              <p className="text-[11px] font-mono text-[#7a8296]">tokens / prompt</p>
            </div>

            <div className="p-4 sm:p-5 space-y-1 border-r lg:border-r-0 border-white/[0.08]">
              <span className="text-[11px] font-mono text-[#7a8296] block">Baseline savings</span>
              <p className="text-xl sm:text-2xl font-medium font-mono tnum text-[#4cc38a]">
                {summary.overallSavingsPercent}%
              </p>
              <p className="text-[11px] font-mono text-[#7a8296] tnum">
                {formatCompact(summary.totalTokensSaved)} tokens saved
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

        {/* Source Attribution Banner */}
        <div className="p-4 rounded-xl bg-[#11141c] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start sm:items-center gap-2.5 text-[#a3a9b8]">
            <ShieldCheck className="w-4 h-4 text-[#4cc38a] shrink-0 mt-0.5 sm:mt-0" strokeWidth={1.5} aria-hidden="true" />
            <span>
              Accounting distinguishes actual Gemini <code className="font-mono text-[#eef0f5]">usageMetadata</code>{' '}
              ({summary.providerReportedCount} requests) from fallback tokenizer estimates (
              {summary.estimatedCount} requests). Baseline comparison measures input against unpruned full-history prompts.
            </span>
          </div>
          <span className="text-[11px] font-mono text-[#7a8296] shrink-0 tnum">
            {summary.totalThoughtsTokens > 0
              ? `${formatCompact(summary.totalThoughtsTokens)} thinking tokens`
              : 'Live + offline compatible'}
          </span>
        </div>

        {/* Consumption by Model & Workflow */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* By Model */}
          <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-[#eef0f5] flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#7a8296]" strokeWidth={1.5} aria-hidden="true" />
                Consumption by model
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
                          {m.avgLatencyMs} ms avg · ref {formatUsd(m.estimatedCostUsd)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* By Workflow / Action */}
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

        {/* Baseline vs Optimized Benchmark Runner */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
            <div>
              <h2 className="text-base font-medium text-[#eef0f5] flex items-center gap-2">
                <Gauge className="w-4 h-4 text-blue-400" strokeWidth={1.5} aria-hidden="true" />
                Baseline vs. optimized pipeline benchmark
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
              {runningBenchmark ? 'Running suite…' : 'Run reproducible benchmark'}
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
              <span className="text-[11px] font-mono text-[#7a8296] block">Quality &amp; fact retention</span>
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

        {/* Recent Requests Table */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-[#eef0f5] flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#7a8296]" strokeWidth={1.5} aria-hidden="true" />
              Recent request telemetry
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
                    <th className="py-2 px-2 font-normal">Source</th>
                    <th className="py-2 px-2 font-normal text-right">In / Out</th>
                    <th className="py-2 px-2 font-normal text-right">Saved</th>
                    <th className="py-2 pl-2 font-normal text-right">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] font-mono tnum">
                  {summary.recentRequests.map((row, idx) => (
                    <tr key={row.id || `${row.created_at}-${idx}`} className="text-[#a3a9b8]">
                      <td className="py-2.5 pr-3 whitespace-nowrap text-[#7a8296]">
                        {formatTimestamp(row.created_at)}
                      </td>
                      <td className="py-2.5 px-2 text-[#eef0f5]">{row.action}</td>
                      <td className="py-2.5 px-2 whitespace-nowrap">{row.model_used}</td>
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
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
