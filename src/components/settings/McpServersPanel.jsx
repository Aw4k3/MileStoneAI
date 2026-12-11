// src/components/settings/McpServersPanel.jsx
// External MCP server connection manager, tool discovery inspector, trust policy controls, and execution trace viewer.

import React, { useState } from 'react';
import {
  PlugZap,
  Plus,
  RefreshCw,
  Trash2,
  ShieldAlert,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Activity,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { isSupabaseConfigured } from '../../lib/supabase';
import { useMcpClient } from '../../hooks/useMcpClient';

const TRUST_OPTIONS = [
  { value: 'ask_every_time', label: 'Ask before every call (safest)' },
  { value: 'trusted_read_only', label: 'Auto-run read-only tools' },
  { value: 'trusted_all', label: 'Trust all tools on server' },
  { value: 'disabled', label: 'Disabled' },
];

export default function McpServersPanel() {
  const { user } = useAuth();
  const {
    servers,
    executions,
    loading,
    busy,
    error,
    registerServer,
    discoverServer,
    updateServer,
    deleteServer,
  } = useMcpClient();

  const [showAddForm, setShowAddForm] = useState(false);
  const [showTraces, setShowTraces] = useState(false);
  const [name, setName] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [trustMode, setTrustMode] = useState('ask_every_time');
  const [authHeaderName, setAuthHeaderName] = useState('Authorization');
  const [authToken, setAuthToken] = useState('');
  const [formNotice, setFormNotice] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormNotice('');
    try {
      const res = await registerServer({
        name,
        endpointUrl,
        trustMode,
        authHeaderName,
        authToken,
      });
      setName('');
      setEndpointUrl('');
      setAuthToken('');
      setShowAddForm(false);
      if (res?.discoveryError) {
        setFormNotice(`Server saved, but discovery returned: ${res.discoveryError}`);
      } else {
        setFormNotice(
          `Connected and discovered ${res?.server?.discoveredTools?.length || 0} MCP tool(s).`
        );
      }
    } catch (err) {
      setFormNotice(err?.message || 'Unable to register external MCP server.');
    }
  };

  const cloudReady = isSupabaseConfigured && Boolean(user);

  return (
    <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <PlugZap className="w-4 h-4 text-[#7a8296] shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <div>
            <h2 className="text-sm font-medium text-[#eef0f5]">
              External MCP servers (Agent client)
            </h2>
            <p className="text-xs text-[#7a8296]">
              Connect external Streamable HTTP MCP servers with schema validation and explicit tool trust gates
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          {executions.length > 0 && (
            <button
              type="button"
              onClick={() => setShowTraces((v) => !v)}
              className="btn-secondary text-xs h-8 px-3"
            >
              <Activity className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              Traces ({executions.length})
            </button>
          )}
          <button
            type="button"
            disabled={!cloudReady}
            onClick={() => setShowAddForm((v) => !v)}
            className="btn-secondary text-xs h-8 px-3 disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
            Add server
          </button>
        </div>
      </div>

      {!cloudReady && (
        <div className="p-3 rounded-lg bg-[#0b0d14] border border-white/[0.08] text-xs text-[#7a8296]">
          Sign in with Supabase cloud sync active to register and discover remote HTTPS external MCP servers. Built-in internal agent tools remain active in Mentor Chat.
        </div>
      )}

      {(error || formNotice) && (
        <div
          className="p-3 rounded-lg bg-[#0b0d14] border border-white/[0.12] text-xs text-[#a3a9b8]"
          role="status"
        >
          {error || formNotice}
        </div>
      )}

      {showAddForm && cloudReady && (
        <form
          onSubmit={handleSubmit}
          className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="mcp-server-name" className="text-[11px] font-mono text-[#7a8296] block">
                Server name
              </label>
              <input
                id="mcp-server-name"
                type="text"
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="GitHub Docs MCP"
                className="input-field h-9 text-xs"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="mcp-server-trust" className="text-[11px] font-mono text-[#7a8296] block">
                Permission &amp; trust policy
              </label>
              <select
                id="mcp-server-trust"
                value={trustMode}
                onChange={(e) => setTrustMode(e.target.value)}
                className="input-field h-9 text-xs"
              >
                {TRUST_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-[#11141c]">
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="mcp-server-url" className="text-[11px] font-mono text-[#7a8296] block">
              Streamable HTTP URL (HTTPS required)
            </label>
            <input
              id="mcp-server-url"
              type="url"
              required
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://example-mcp.yourdomain.com/mcp"
              className="input-field h-9 text-xs font-mono"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="mcp-auth-header" className="text-[11px] font-mono text-[#7a8296] block">
                Optional auth header name
              </label>
              <input
                id="mcp-auth-header"
                type="text"
                value={authHeaderName}
                onChange={(e) => setAuthHeaderName(e.target.value)}
                placeholder="Authorization"
                className="input-field h-9 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="mcp-auth-token" className="text-[11px] font-mono text-[#7a8296] block">
                Optional Bearer / API token (server-only)
              </label>
              <input
                id="mcp-auth-token"
                type="password"
                autoComplete="new-password"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                placeholder="Stored isolated from client DB reads"
                className="input-field h-9 text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="btn-secondary text-xs h-8 px-3"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="btn-primary text-xs h-8 px-3.5 disabled:opacity-40"
            >
              {busy ? 'Connecting…' : 'Save & discover tools'}
            </button>
          </div>
        </form>
      )}

      {loading && cloudReady && (
        <p className="text-xs text-[#7a8296] font-mono">Loading connected MCP servers…</p>
      )}

      {!loading && cloudReady && servers.length === 0 && !showAddForm && (
        <p className="text-xs text-[#7a8296]">
          No external MCP servers connected yet. Click &ldquo;Add server&rdquo; to attach an HTTPS Streamable HTTP MCP server for Mentor Chat.
        </p>
      )}

      {servers.length > 0 && (
        <div className="space-y-3">
          {servers.map((srv) => {
            const tools = Array.isArray(srv.discoveredTools) ? srv.discoveredTools : [];
            const enabledCount = tools.filter((t) => t.enabled).length;
            return (
              <div
                key={srv.id}
                className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-[#eef0f5]">{srv.name}</span>
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                          srv.status === 'connected'
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-[#4cc38a]'
                            : srv.status === 'error'
                            ? 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                            : 'bg-[#1a1e28] border-white/[0.08] text-[#7a8296]'
                        }`}
                      >
                        {srv.status}
                      </span>
                      <span className="text-[10px] font-mono text-[#7a8296] tnum">
                        {enabledCount}/{tools.length} tools active
                      </span>
                      {srv.hasAuth && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-400">
                          Auth sealed
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono text-[#7a8296] truncate max-w-md">
                      {srv.endpointUrl}
                    </p>
                    {srv.lastError && (
                      <p className="text-[11px] text-rose-300">{srv.lastError}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <select
                      aria-label={`Trust policy for ${srv.name}`}
                      value={srv.trustMode}
                      disabled={busy}
                      onChange={(e) => updateServer(srv.id, { trustMode: e.target.value })}
                      className="h-8 px-2 rounded-lg bg-[#11141c] border border-white/[0.08] text-[11px] font-mono text-[#a3a9b8]"
                    >
                      {TRUST_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => discoverServer(srv.id)}
                      className="h-8 px-2.5 rounded-lg bg-[#11141c] border border-white/[0.08] text-[11px] font-mono text-[#a3a9b8] hover:text-[#eef0f5] flex items-center gap-1"
                      title="Re-discover MCP tools"
                    >
                      <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} strokeWidth={1.5} />
                      Discover
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => deleteServer(srv.id)}
                      className="w-8 h-8 rounded-lg bg-[#11141c] border border-white/[0.08] text-[#7a8296] hover:text-rose-400 flex items-center justify-center"
                      aria-label={`Remove ${srv.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>

                {tools.length > 0 && (
                  <div className="pt-2 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {tools.map((tool) => (
                      <div
                        key={tool.qualifiedName}
                        className="p-2.5 rounded-lg bg-[#11141c] border border-white/[0.06] flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[11px] font-mono font-medium text-[#eef0f5] truncate">
                              {tool.name}
                            </span>
                            {tool.readOnlyHint && !tool.destructiveHint ? (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-mono text-[#4cc38a]">
                                <ShieldCheck className="w-2.5 h-2.5" strokeWidth={1.5} /> read
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-mono text-amber-300">
                                <ShieldAlert className="w-2.5 h-2.5" strokeWidth={1.5} /> confirm
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#7a8296] line-clamp-2">
                            {tool.description}
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            updateServer(srv.id, {
                              toggleToolName: tool.name,
                              toolEnabled: !tool.enabled,
                            })
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-mono shrink-0 border ${
                            tool.enabled
                              ? 'bg-blue-500/10 border-blue-500/30 text-blue-400'
                              : 'bg-[#0b0d14] border-white/[0.08] text-[#7a8296]'
                          }`}
                        >
                          {tool.enabled ? 'On' : 'Off'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showTraces && executions.length > 0 && (
        <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
          <div className="flex items-center justify-between text-xs font-mono text-[#7a8296]">
            <span>Recent agent &amp; external MCP tool executions</span>
            <button
              type="button"
              onClick={() => setShowTraces(false)}
              className="hover:text-[#eef0f5] inline-flex items-center gap-1"
            >
              Hide {showTraces ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>
          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {executions.slice(0, 12).map((row) => (
              <div
                key={row.id}
                className="p-2 rounded-lg bg-[#11141c] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                      row.tool_source === 'external_mcp'
                        ? 'bg-blue-500/10 text-blue-400'
                        : 'bg-white/[0.06] text-[#a3a9b8]'
                    }`}
                  >
                    {row.tool_source === 'external_mcp' ? 'MCP' : 'Internal'}
                  </span>
                  <span className="text-[#eef0f5] truncate">{row.tool_name}</span>
                </div>
                <div className="flex items-center gap-2 text-[10px] text-[#7a8296] tnum">
                  <span
                    className={
                      row.status === 'success'
                        ? 'text-[#4cc38a]'
                        : row.status === 'denied' || row.status === 'confirmation_required'
                        ? 'text-amber-300'
                        : 'text-rose-300'
                    }
                  >
                    {row.status}
                  </span>
                  <span>{row.latency_ms}ms</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
