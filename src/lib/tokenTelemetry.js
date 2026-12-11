// src/lib/tokenTelemetry.js
// Lightweight localStorage telemetry mirror used alongside Supabase Postgres token_usage_logs.

const STORAGE_KEY = 'milestone_ai_token_telemetry_v1';
const MAX_LOCAL_EVENTS = 150;

export function loadLocalTelemetry() {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordLocalTelemetry({
  action,
  roadmapId = null,
  modelUsed = 'gemini-3.5-flash',
  usage,
  optimization = {},
  latencyMs = 0,
  status = 'success',
  retryCount = 0,
}) {
  if (typeof localStorage === 'undefined' || !usage) return null;
  try {
    const entry = {
      id: `loc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      created_at: new Date().toISOString(),
      roadmap_id: roadmapId,
      action: action || 'unknown',
      model_used: modelUsed || 'gemini-3.5-flash',
      provider: 'google_gemini',
      usage_source: usage.source === 'provider' ? 'provider' : 'estimated',
      input_tokens: Math.max(0, Math.round(Number(usage.inputTokens) || 0)),
      output_tokens: Math.max(0, Math.round(Number(usage.outputTokens) || 0)),
      cached_input_tokens: Math.max(0, Math.round(Number(usage.cachedInputTokens) || 0)),
      thoughts_tokens: Math.max(0, Math.round(Number(usage.thoughtsTokens) || 0)),
      total_tokens: Math.max(0, Math.round(Number(usage.totalTokens) || 0)),
      system_tokens: Math.max(0, Math.round(Number(usage.systemTokens) || 0)),
      history_tokens: Math.max(0, Math.round(Number(usage.historyTokens) || 0)),
      retrieved_context_tokens: Math.max(
        0,
        Math.round(Number(usage.retrievedContextTokens) || 0)
      ),
      tool_tokens: Math.max(0, Math.round(Number(usage.toolTokens) || 0)),
      baseline_input_tokens: Math.max(
        0,
        Math.round(Number(usage.baselineInputTokens ?? usage.inputTokens) || 0)
      ),
      tokens_saved: Math.max(0, Math.round(Number(usage.estimatedSavedTokens) || 0)),
      estimated_cost_usd: Number(usage.estimatedCostUsd) || 0,
      latency_ms: Math.max(0, Math.round(Number(latencyMs) || 0)),
      status: status === 'error' || status === 'partial' ? status : 'success',
      retry_count: Math.max(0, Math.round(Number(retryCount) || 0)),
      optimization_metadata: optimization || {},
    };

    const existing = loadLocalTelemetry();
    const updated = [entry, ...existing].slice(0, MAX_LOCAL_EVENTS);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    return entry;
  } catch {
    return null;
  }
}

export function clearLocalTelemetry() {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Non-fatal
  }
}
