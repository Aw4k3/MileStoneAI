// src/hooks/useMcpClient.js
// React hook managing user-configured external MCP servers, tool discovery, trust policies & agent traces.

import { useState, useEffect, useCallback } from 'react';
import { isSupabaseConfigured } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { invokeSupabaseFunction } from '../lib/gemini';

export function useMcpClient() {
  const { user } = useAuth();
  const [servers, setServers] = useState([]);
  const [executions, setExecutions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const fetchServers = useCallback(async () => {
    if (!isSupabaseConfigured || !user) {
      setServers([]);
      setExecutions([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const data = await invokeSupabaseFunction('mcp-client', { action: 'list', payload: {} }, 15000);
      setServers(Array.isArray(data?.servers) ? data.servers : []);
      setExecutions(Array.isArray(data?.executions) ? data.executions : []);
    } catch (err) {
      setError(err?.message || 'Unable to load external MCP connections right now.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchServers();
  }, [fetchServers]);

  const registerServer = async ({
    name,
    endpointUrl,
    trustMode = 'ask_every_time',
    authHeaderName = 'Authorization',
    authToken = '',
  }) => {
    if (!isSupabaseConfigured || !user) {
      throw new Error('Sign in with cloud sync enabled to connect external MCP servers.');
    }
    setBusy(true);
    setError('');
    try {
      const data = await invokeSupabaseFunction(
        'mcp-client',
        {
          action: 'register',
          payload: {
            name,
            endpointUrl,
            trustMode,
            authHeaderName,
            authToken,
            autoDiscover: true,
          },
        },
        20000
      );
      await fetchServers();
      return data;
    } catch (err) {
      setError(err?.message || 'Failed to register external MCP server.');
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const discoverServer = async (serverId) => {
    if (!isSupabaseConfigured || !user) return null;
    setBusy(true);
    setError('');
    try {
      const data = await invokeSupabaseFunction(
        'mcp-client',
        { action: 'discover', payload: { serverId } },
        18000
      );
      await fetchServers();
      return data;
    } catch (err) {
      setError(err?.message || 'Failed to discover external MCP server tools.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const updateServer = async (serverId, updates) => {
    if (!isSupabaseConfigured || !user) return null;
    setBusy(true);
    setError('');
    try {
      const data = await invokeSupabaseFunction(
        'mcp-client',
        { action: 'update', payload: { serverId, ...updates } },
        15000
      );
      if (data?.server) {
        setServers((prev) => prev.map((s) => (s.id === serverId ? data.server : s)));
      }
      return data?.server || null;
    } catch (err) {
      setError(err?.message || 'Failed to update MCP server settings.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const deleteServer = async (serverId) => {
    if (!isSupabaseConfigured || !user) return;
    setBusy(true);
    setError('');
    try {
      await invokeSupabaseFunction('mcp-client', { action: 'delete', payload: { serverId } }, 15000);
      setServers((prev) => prev.filter((s) => s.id !== serverId));
    } catch (err) {
      setError(err?.message || 'Failed to delete MCP server connection.');
    } finally {
      setBusy(false);
    }
  };

  const enabledToolCount = servers.reduce((sum, s) => {
    if (!s.enabled || s.trustMode === 'disabled') return sum;
    return sum + (s.discoveredTools || []).filter((t) => t.enabled).length;
  }, 0);

  return {
    servers,
    executions,
    enabledToolCount,
    loading,
    busy,
    error,
    registerServer,
    discoverServer,
    updateServer,
    deleteServer,
    refetch: fetchServers,
  };
}
