// src/hooks/useTokenAnalytics.js
// Fetches per-user token & cost ledger (Supabase Postgres + local fallback) and runs reproducible benchmarks.

import { useCallback, useEffect, useState } from 'react';
import { runTokenOptimizationBenchmarkSuite } from '../../supabase/functions/_shared/core/benchmark.ts';
import { aggregateTokenAnalytics } from '../../supabase/functions/_shared/services/usageLedger.ts';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured, supabase, supabaseAnonKey, supabaseUrl } from '../lib/supabase';
import { clearLocalTelemetry, loadLocalTelemetry } from '../lib/tokenTelemetry';

export function useTokenAnalytics(windowDays = 30) {
  const { user } = useAuth();
  const [summary, setSummary] = useState(() => aggregateTokenAnalytics([]));
  const [benchmarkReport, setBenchmarkReport] = useState(() =>
    runTokenOptimizationBenchmarkSuite()
  );
  const [storageSource, setStorageSource] = useState('local');
  const [loading, setLoading] = useState(true);
  const [runningBenchmark, setRunningBenchmark] = useState(false);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    const localRows = loadLocalTelemetry();

    if (!isSupabaseConfigured || !user) {
      setSummary(aggregateTokenAnalytics(localRows));
      setStorageSource('local');
      setLoading(false);
      return;
    }

    try {
      const cutoffIso = new Date(
        Date.now() - Math.max(1, windowDays) * 24 * 60 * 60 * 1000
      ).toISOString();

      const { data, error } = await supabase
        .from('token_usage_logs')
        .select('*')
        .eq('user_id', user.id)
        .gte('created_at', cutoffIso)
        .order('created_at', { ascending: false })
        .limit(400);

      if (error) {
        throw error;
      }

      const dbRows = Array.isArray(data) ? data : [];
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
    } catch (err) {
      console.warn('Token analytics Supabase notice (using local fallback):', err?.message);
      setSummary(aggregateTokenAnalytics(localRows));
      setStorageSource('local');
    } finally {
      setLoading(false);
    }
  }, [user, windowDays]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const runBenchmark = useCallback(async () => {
    setRunningBenchmark(true);
    try {
      // Also run locally so benchmark works offline/deterministically immediately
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

  const resetLocalLogs = useCallback(() => {
    clearLocalTelemetry();
    loadAnalytics();
  }, [loadAnalytics]);

  return {
    summary,
    benchmarkReport,
    storageSource,
    loading,
    runningBenchmark,
    refresh: loadAnalytics,
    runBenchmark,
    resetLocalLogs,
  };
}
