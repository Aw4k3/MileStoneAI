// src/hooks/useTokenAnalytics.js
// Fetches unified LLM, Retrieval, and Agent/MCP observability logs and runs reproducible Phase 7 evaluations.

import { useCallback, useEffect, useState } from 'react';
import { runTokenOptimizationBenchmarkSuite } from '../../supabase/functions/_shared/core/benchmark.ts';
import { runFullEvaluationSuite } from '../../supabase/functions/_shared/core/evaluation/runner.ts';
import {
  aggregateAgentObservability,
  aggregateRetrievalAnalytics,
} from '../../supabase/functions/_shared/services/observabilityService.ts';
import { aggregateTokenAnalytics } from '../../supabase/functions/_shared/services/usageLedger.ts';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured, supabase, supabaseAnonKey, supabaseUrl } from '../lib/supabase';
import { clearLocalTelemetry, loadLocalTelemetry } from '../lib/tokenTelemetry';

export function useTokenAnalytics(windowDays = 30) {
  const { user } = useAuth();
  const [summary, setSummary] = useState(() => aggregateTokenAnalytics([]));
  const [retrievalSummary, setRetrievalSummary] = useState(() => aggregateRetrievalAnalytics([]));
  const [agentSummary, setAgentSummary] = useState(() => aggregateAgentObservability([]));
  const [recentEvaluations, setRecentEvaluations] = useState([]);
  const [benchmarkReport, setBenchmarkReport] = useState(() =>
    runTokenOptimizationBenchmarkSuite()
  );
  const [evaluationReport, setEvaluationReport] = useState(null);
  const [storageSource, setStorageSource] = useState('local');
  const [loading, setLoading] = useState(true);
  const [runningBenchmark, setRunningBenchmark] = useState(false);
  const [runningEvaluation, setRunningEvaluation] = useState(false);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    const localRows = loadLocalTelemetry();

    if (!isSupabaseConfigured || !user) {
      setSummary(aggregateTokenAnalytics(localRows));
      setRetrievalSummary(aggregateRetrievalAnalytics([]));
      setAgentSummary(aggregateAgentObservability([]));
      setRecentEvaluations([]);
      setStorageSource('local');
      setLoading(false);
      return;
    }

    try {
      const cutoffIso = new Date(
        Date.now() - Math.max(1, windowDays) * 24 * 60 * 60 * 1000
      ).toISOString();

      const [tokenRes, retrievalRes, agentRes, evalRes] = await Promise.allSettled([
        supabase
          .from('token_usage_logs')
          .select('*')
          .eq('user_id', user.id)
          .gte('created_at', cutoffIso)
          .order('created_at', { ascending: false })
          .limit(400),
        supabase
          .from('retrieval_events')
          .select('*')
          .eq('user_id', user.id)
          .gte('created_at', cutoffIso)
          .order('created_at', { ascending: false })
          .limit(250),
        supabase
          .from('agent_tool_executions')
          .select('*')
          .eq('user_id', user.id)
          .gte('created_at', cutoffIso)
          .order('created_at', { ascending: false })
          .limit(250),
        supabase
          .from('evaluation_runs')
          .select('id, created_at, suite_name, dataset_version, summary')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(10),
      ]);

      const tokenOk = tokenRes.status === 'fulfilled' && !tokenRes.value.error;
      if (!tokenOk) {
        const msg =
          tokenRes.status === 'fulfilled'
            ? tokenRes.value.error?.message
            : tokenRes.reason?.message;
        throw new Error(msg || 'Failed to load token ledger');
      }

      const dbRows = Array.isArray(tokenRes.value.data) ? tokenRes.value.data : [];
      if (dbRows.length > 0) {
        setSummary(aggregateTokenAnalytics(dbRows));
        setStorageSource('cloud');
      } else if (localRows.length > 0) {
        setSummary(aggregateTokenAnalytics(localRows));
        setStorageSource('cloud+local');
      } else {
        setSummary(aggregateTokenAnalytics([]));
        setStorageSource('cloud');
      }

      const retRows =
        retrievalRes.status === 'fulfilled' &&
        !retrievalRes.value.error &&
        Array.isArray(retrievalRes.value.data)
          ? retrievalRes.value.data
          : [];
      setRetrievalSummary(aggregateRetrievalAnalytics(retRows));

      const agRows =
        agentRes.status === 'fulfilled' &&
        !agentRes.value.error &&
        Array.isArray(agentRes.value.data)
          ? agentRes.value.data
          : [];
      setAgentSummary(aggregateAgentObservability(agRows));

      const evRows =
        evalRes.status === 'fulfilled' &&
        !evalRes.value.error &&
        Array.isArray(evalRes.value.data)
          ? evalRes.value.data
          : [];
      setRecentEvaluations(evRows);
    } catch (err) {
      console.warn('Telemetry Supabase notice (using local fallback):', err?.message);
      setSummary(aggregateTokenAnalytics(localRows));
      setRetrievalSummary(aggregateRetrievalAnalytics([]));
      setAgentSummary(aggregateAgentObservability([]));
      setRecentEvaluations([]);
      setStorageSource('local');
    } finally {
      setLoading(false);
    }
  }, [user, windowDays]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  // Execute the lightweight offline Phase 7 suite once cleanly so tabs display reproducible IR/Agent metrics
  useEffect(() => {
    let active = true;
    runFullEvaluationSuite()
      .then((report) => {
        if (active) setEvaluationReport(report);
      })
      .catch(() => {
        // Ignore initialization errors; user can re-trigger manually
      });
    return () => {
      active = false;
    };
  }, []);

  const runBenchmark = useCallback(async () => {
    setRunningBenchmark(true);
    try {
      const localReport = runTokenOptimizationBenchmarkSuite();

      if (isSupabaseConfigured && user) {
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          const token = sessionData?.session?.access_token;
          if (token) {
            const res = await fetch(`${supabaseUrl}/functions/v1/token-analytics`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                apikey: supabaseAnonKey,
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ action: 'benchmark' }),
            });
            if (res.ok) {
              const json = await res.json();
              if (json?.report?.cases) {
                setBenchmarkReport(json.report);
                return json.report;
              }
            }
          }
        } catch {
          // Fall back cleanly to shared deterministic client benchmark
        }
      }

      setBenchmarkReport(localReport);
      return localReport;
    } finally {
      setRunningBenchmark(false);
    }
  }, [user]);

  const runEvaluationSuite = useCallback(async () => {
    setRunningEvaluation(true);
    try {
      if (isSupabaseConfigured && user) {
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          const token = sessionData?.session?.access_token;
          if (token) {
            const res = await fetch(`${supabaseUrl}/functions/v1/token-analytics`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                apikey: supabaseAnonKey,
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ action: 'evaluate' }),
            });
            if (res.ok) {
              const json = await res.json();
              if (json?.report?.ragComparison) {
                setEvaluationReport(json.report);
                if (json.report.tokenBenchmark?.cases) {
                  setBenchmarkReport(json.report.tokenBenchmark);
                }
                if (json.persisted) {
                  loadAnalytics();
                }
                return json.report;
              }
            }
          }
        } catch {
          // Fall back cleanly to offline evaluation runner
        }
      }

      const localEval = await runFullEvaluationSuite();
      setEvaluationReport(localEval);
      if (localEval?.tokenBenchmark?.cases) {
        setBenchmarkReport(localEval.tokenBenchmark);
      }
      return localEval;
    } finally {
      setRunningEvaluation(false);
    }
  }, [user, loadAnalytics]);

  const resetLocalLogs = useCallback(() => {
    clearLocalTelemetry();
    loadAnalytics();
  }, [loadAnalytics]);

  return {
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
    refresh: loadAnalytics,
    runBenchmark,
    runEvaluationSuite,
    resetLocalLogs,
  };
}
