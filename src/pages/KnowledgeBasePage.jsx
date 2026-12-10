// src/pages/KnowledgeBasePage.jsx
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  FileText,
  GitBranch,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import Layout from '../components/common/Layout';
import Spinner from '../components/common/Spinner';
import { useKnowledgeBase } from '../hooks/useKnowledgeBase';
import { useRoadmaps } from '../hooks/useRoadmaps';

const CHUNKING_STRATEGIES = [
  { value: 'auto', label: 'Auto (Adaptive)', hint: 'Picks best strategy per format' },
  { value: 'structure_aware', label: 'Structure-aware', hint: 'Headings, code fences & parent links' },
  { value: 'semantic', label: 'Semantic', hint: 'Topical coherence boundaries' },
  { value: 'recursive', label: 'Recursive', hint: 'Hierarchical paragraph/sentence split' },
  { value: 'fixed_overlap', label: 'Fixed overlap', hint: 'Uniform windowed chunks + overlap' },
];

const RETRIEVAL_MODES = [
  { value: 'auto', label: 'Auto Query Router' },
  { value: 'hybrid', label: 'Hybrid (Vector + Lexical)' },
  { value: 'graph', label: 'Graph Multi-Hop Traversal' },
  { value: 'lexical', label: 'Lexical (BM25 / FTS)' },
  { value: 'dense_vector', label: 'Dense Semantic Vector' },
];

export default function KnowledgeBasePage() {
  const { roadmaps } = useRoadmaps();
  const [filterRoadmapId, setFilterRoadmapId] = useState('');
  const {
    documents,
    graphSummary,
    backendMode,
    loading,
    busy,
    errorMessage,
    refreshDocuments,
    ingestDocument,
    inspectDocument,
    removeDocument,
    searchKnowledge,
  } = useKnowledgeBase(filterRoadmapId);

  // Ingestion form state
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [targetRoadmapId, setTargetRoadmapId] = useState('');
  const [chunkingStrategy, setChunkingStrategy] = useState('auto');
  const [mimeType, setMimeType] = useState('text/markdown');
  const [ingestNotice, setIngestNotice] = useState(null);

  // Chunk preview inspector
  const [expandedDocId, setExpandedDocId] = useState('');
  const [inspectedChunks, setInspectedChunks] = useState([]);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Retrieval Lab state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchStrategy, setSearchStrategy] = useState('auto');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState(null);

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_000_000) {
      setIngestNotice({ type: 'error', text: 'File exceeds 1 MB text ingestion preview cap.' });
      return;
    }
    const text = await file.text();
    if (!title.trim()) {
      setTitle(file.name);
    }
    setMimeType(file.type || 'text/plain');
    setContent(text);
    setIngestNotice(null);
  };

  const handleIngestSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim() || !content.trim() || busy) return;
    setIngestNotice(null);
    try {
      const res = await ingestDocument({
        title: title.trim(),
        content,
        roadmapId: targetRoadmapId,
        chunkingStrategy,
        mimeType,
      });

      setIngestNotice({
        type: 'success',
        text: res.deduplicated
          ? `Identical content already indexed (SHA-256 match, v${res.document?.version || 1}). Skipped duplicate embedding.`
          : `Indexed "${res.document?.title}" (v${res.document?.version || 1}) using ${res.strategy_used}: ${res.chunk_count} chunk(s), ${res.embedded_chunk_count || 0} vector(s), ${res.entities_extracted || 0} graph entities, ${res.relationships_extracted || 0} edges.`,
      });
      setTitle('');
      setContent('');
    } catch (err) {
      setIngestNotice({ type: 'error', text: err?.message || 'Document ingestion failed.' });
    }
  };

  const handleToggleInspect = async (docId) => {
    if (expandedDocId === docId) {
      setExpandedDocId('');
      setInspectedChunks([]);
      return;
    }
    setExpandedDocId(docId);
    setInspectLoading(true);
    try {
      const detail = await inspectDocument(docId);
      setInspectedChunks(Array.isArray(detail?.chunks) ? detail.chunks : []);
    } finally {
      setInspectLoading(false);
    }
  };

  const handleRunSearch = async (e) => {
    e.preventDefault();
    if (!searchQuery.trim() || searching) return;
    setSearching(true);
    try {
      const res = await searchKnowledge({
        query: searchQuery.trim(),
        roadmapId: filterRoadmapId,
        strategy: searchStrategy,
        topK: 5,
      });
      setSearchResult(res);
    } finally {
      setSearching(false);
    }
  };

  return (
    <Layout>
      <div className="space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-[#eef0f5] flex items-center gap-2.5">
                <BookOpen className="w-6 h-6 text-blue-400 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                Knowledge base &amp; adaptive RAG
              </h1>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#1a1e28] border border-white/[0.08] text-[#a3a9b8]">
                {backendMode === 'cloud'
                  ? 'pgvector 768-dim + Postgres FTS'
                  : 'Local Indexed Store'}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-[#7a8296] mt-1 max-w-2xl">
              Upload course notes, technical specs, Markdown, CSV/JSON, or code snippets. Chunks are hashed
              with SHA-256, versioned automatically, and queried via adaptive hybrid routing by your AI Mentor.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              aria-label="Filter knowledge base by blueprint"
              value={filterRoadmapId}
              onChange={(e) => setFilterRoadmapId(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#11141c] border border-white/[0.1] text-xs font-mono text-[#eef0f5] max-w-[200px]"
            >
              <option value="">All blueprints &amp; global docs</option>
              {roadmaps.map((rm) => (
                <option key={rm.id} value={rm.id}>
                  {rm.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={refreshDocuments}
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
          </div>
        </div>

        {errorMessage && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300" role="alert">
            {errorMessage}
          </div>
        )}

        {/* Two-column workspace: Ingest + Query Sandbox */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Ingest Document Card */}
          <form
            onSubmit={handleIngestSubmit}
            className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-[#eef0f5] flex items-center gap-2">
                <Plus className="w-4 h-4 text-blue-400" strokeWidth={1.5} aria-hidden="true" />
                Ingest document or study notes
              </h2>
              <label className="btn-secondary h-7 px-2.5 text-[11px] cursor-pointer">
                <Upload className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                <span>Load file</span>
                <input
                  type="file"
                  accept=".md,.txt,.json,.csv,.js,.ts,.jsx,.tsx,.py,.rs,.go,.sql"
                  onChange={handleFileUpload}
                  className="sr-only"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="kb-doc-title" className="text-[11px] font-mono text-[#7a8296] block">
                  Document title
                </label>
                <input
                  id="kb-doc-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Tokio Channel Notes.md"
                  className="input-field h-9 text-xs"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="kb-doc-blueprint" className="text-[11px] font-mono text-[#7a8296] block">
                  Scope
                </label>
                <select
                  id="kb-doc-blueprint"
                  value={targetRoadmapId}
                  onChange={(e) => setTargetRoadmapId(e.target.value)}
                  className="input-field h-9 text-xs"
                >
                  <option value="">Workspace-wide (all chats)</option>
                  {roadmaps.map((rm) => (
                    <option key={rm.id} value={rm.id}>
                      Blueprint: {rm.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="kb-chunk-strategy" className="text-[11px] font-mono text-[#7a8296] block">
                Chunking strategy
              </label>
              <select
                id="kb-chunk-strategy"
                value={chunkingStrategy}
                onChange={(e) => setChunkingStrategy(e.target.value)}
                className="input-field h-9 text-xs"
              >
                {CHUNKING_STRATEGIES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label} — {s.hint}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="kb-doc-content" className="text-[11px] font-mono text-[#7a8296] block">
                Content (Markdown, code, text, JSON, or CSV)
              </label>
              <textarea
                id="kb-doc-content"
                rows={7}
                required
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="# Async Channels&#10;Paste notes, documentation excerpts, or code here..."
                className="input-field text-xs font-mono py-2.5 resize-y"
              />
            </div>

            {ingestNotice && (
              <div
                className={`p-3 rounded-lg text-xs border ${
                  ingestNotice.type === 'error'
                    ? 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                    : 'bg-emerald-500/10 border-emerald-500/25 text-[#4cc38a]'
                }`}
                role="status"
              >
                {ingestNotice.text}
              </div>
            )}

            <button
              type="submit"
              disabled={busy || !title.trim() || !content.trim()}
              className="btn-primary h-9 px-4 text-xs w-full sm:w-auto disabled:opacity-40"
            >
              {busy ? 'Chunking & indexing…' : 'Ingest & index document'}
            </button>
          </form>

          {/* Interactive Adaptive Retrieval Test Bench */}
          <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] flex flex-col space-y-4">
            <div>
              <h2 className="text-sm font-medium text-[#eef0f5] flex items-center gap-2">
                <Search className="w-4 h-4 text-blue-400" strokeWidth={1.5} aria-hidden="true" />
                Retrieval routing &amp; confidence inspector
              </h2>
              <p className="text-xs text-[#7a8296] mt-0.5">
                Inspect how queries classify (`exact_factual` vs `conceptual` vs `relational`), trigger
                confidence fallback, and score citations.
              </p>
            </div>

            <form onSubmit={handleRunSearch} className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  aria-label="Test retrieval query"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="e.g. How does tokio::sync::mpsc handle backpressure?"
                  className="input-field h-9 text-xs flex-1"
                />
                <select
                  aria-label="Retrieval strategy"
                  value={searchStrategy}
                  onChange={(e) => setSearchStrategy(e.target.value)}
                  className="input-field h-9 text-xs sm:w-48"
                >
                  {RETRIEVAL_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                disabled={searching || !searchQuery.trim()}
                className="btn-secondary h-8 px-3.5 text-xs disabled:opacity-40"
              >
                {searching ? 'Retrieving…' : 'Run adaptive retrieval'}
              </button>
            </form>

            {searchResult ? (
              <div className="space-y-3 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/25 text-blue-400">
                    strategy: {searchResult.strategyUsed}
                  </span>
                  {searchResult.queryIntent && (
                    <span className="px-2 py-0.5 rounded bg-[#0b0d14] border border-white/[0.08] text-[#a3a9b8]">
                      intent: {searchResult.queryIntent}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded bg-[#0b0d14] border border-white/[0.08] text-[#eef0f5] tnum">
                    confidence: {Math.round((searchResult.confidence || 0) * 100)}%
                  </span>
                  <span className="text-[#7a8296] tnum">{searchResult.latencyMs} ms</span>
                  {searchResult.fallbackTriggered && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 text-amber-300">
                      fallback expanded
                    </span>
                  )}
                </div>

                {Array.isArray(searchResult.graphPaths) && searchResult.graphPaths.length > 0 && (
                  <div className="p-3 rounded-lg bg-[#0b0d14] border border-blue-500/20 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-blue-400">
                      <GitBranch className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                      <span>
                        Multi-hop graph reasoning paths ({searchResult.graphPaths.length})
                      </span>
                    </div>
                    <div className="space-y-1">
                      {searchResult.graphPaths.slice(0, 4).map((p, idx) => (
                        <p key={`${p.pathSummary}-${idx}`} className="text-[11px] font-mono text-[#a3a9b8]">
                          {p.pathSummary}{' '}
                          <span className="text-[#7a8296]">({p.hopDepth}h)</span>
                        </p>
                      ))}
                    </div>
                  </div>
                )}

                {searchResult.insufficientEvidence && (
                  <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-200 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.5} aria-hidden="true" />
                    <span>
                      {searchResult.clarificationHint ||
                        'Insufficient evidence in uploaded knowledge base to answer reliably.'}
                    </span>
                  </div>
                )}

                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {(searchResult.chunks || []).map((chunk, i) => (
                    <div
                      key={chunk.chunkId}
                      className="p-3 rounded-lg bg-[#0b0d14] border border-white/[0.08] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="text-[#eef0f5] truncate">
                          [{i + 1}] {chunk.documentTitle}
                          {chunk.sectionTitle ? ` § ${chunk.sectionTitle}` : ''}
                          {chunk.pageNumber ? ` (p.${chunk.pageNumber})` : ''}
                        </span>
                        <span className="text-[#4cc38a] shrink-0 tnum">
                          score {Number(chunk.score).toFixed(2)}
                        </span>
                      </div>
                      <p className="text-xs text-[#a3a9b8] leading-relaxed line-clamp-3">
                        {chunk.content}
                      </p>
                    </div>
                  ))}
                  {(searchResult.chunks || []).length === 0 && !searchResult.insufficientEvidence && (
                    <p className="text-xs text-[#7a8296] py-4 text-center">
                      Query skipped retrieval (`direct` conversational mode).
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center p-6 rounded-lg bg-[#0b0d14] border border-dashed border-white/[0.08] text-center">
                <p className="text-xs text-[#7a8296] max-w-xs">
                  Ingest a document on the left, then test exact identifier lookups, conceptual questions,
                  or multi-topic comparisons here.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Indexed Documents List */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-[#eef0f5] flex items-center gap-2">
              <Database className="w-4 h-4 text-[#7a8296]" strokeWidth={1.5} aria-hidden="true" />
              Indexed documents
            </h2>
            <span className="text-xs font-mono text-[#7a8296] tnum">
              {documents.length} document{documents.length === 1 ? '' : 's'}
            </span>
          </div>

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-3">
              <Spinner size="md" />
              <span className="text-xs font-mono text-[#7a8296]">Loading documents…</span>
            </div>
          ) : documents.length === 0 ? (
            <div className="py-10 text-center space-y-2 bg-[#0b0d14] border border-white/[0.06] rounded-lg">
              <FileText className="w-5 h-5 text-[#7a8296] mx-auto" strokeWidth={1.5} aria-hidden="true" />
              <p className="text-xs text-[#7a8296]">
                No knowledge-base documents yet. Add notes above so your AI Mentor can cite them directly.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {documents.map((doc) => {
                const expanded = expandedDocId === doc.id;
                const roadmapObj = roadmaps.find((r) => r.id === doc.roadmap_id);
                return (
                  <div
                    key={doc.id}
                    className="rounded-lg bg-[#0b0d14] border border-white/[0.08] overflow-hidden"
                  >
                    <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-[#eef0f5] truncate">
                            {doc.title}
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1a1e28] border border-white/[0.08] text-[#a3a9b8] tnum">
                            v{doc.version || 1}
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-400">
                            {doc.chunking_strategy}
                          </span>
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded border inline-flex items-center gap-1 ${
                              doc.status === 'ready'
                                ? 'bg-emerald-500/10 border-emerald-500/25 text-[#4cc38a]'
                                : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                            }`}
                          >
                            <CheckCircle2 className="w-2.5 h-2.5" strokeWidth={2} aria-hidden="true" />
                            {doc.status}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-[#7a8296] tnum">
                          {doc.chunk_count} chunk(s) · {doc.embedded_chunk_count || 0}/{doc.chunk_count} vectors ·{' '}
                          {roadmapObj ? (
                            <Link to={`/roadmap/${roadmapObj.id}/chat`} className="text-blue-400 hover:underline">
                              {roadmapObj.title}
                            </Link>
                          ) : (
                            'Global workspace'
                          )}{' '}
                          · hash {String(doc.content_hash || '').slice(0, 10)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleInspect(doc.id)}
                          className="btn-secondary h-8 px-3 text-xs"
                        >
                          <Layers className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                          <span>Chunks</span>
                          {expanded ? (
                            <ChevronUp className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeDocument(doc.id)}
                          disabled={busy}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-[#7a8296] hover:text-[#e5484d] hover:bg-rose-500/10 border border-white/[0.08] transition-colors"
                          aria-label={`Delete ${doc.title}`}
                          title="Delete document"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="border-t border-white/[0.08] p-4 bg-[#11141c]/50 space-y-2.5 max-h-80 overflow-y-auto">
                        {inspectLoading ? (
                          <div className="flex items-center gap-2 text-xs font-mono text-[#7a8296]">
                            <Spinner size="sm" />
                            <span>Loading chunk hierarchy…</span>
                          </div>
                        ) : (
                          inspectedChunks.map((ch) => (
                            <div
                              key={ch.id}
                              className="p-3 rounded-lg bg-[#0b0d14] border border-white/[0.06] space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#7a8296] tnum">
                                <span>
                                  chunk #{ch.chunk_index} · {ch.content_type}
                                  {ch.section_title ? ` · § ${ch.section_title}` : ''}
                                  {ch.page_number ? ` · p.${ch.page_number}` : ''}
                                  {ch.parent_chunk_index !== null && ch.parent_chunk_index !== undefined
                                    ? ` · parent #${ch.parent_chunk_index}`
                                    : ''}
                                </span>
                                <span>~{ch.token_count} tok</span>
                              </div>
                              <p className="text-xs text-[#a3a9b8] whitespace-pre-wrap leading-relaxed">
                                {ch.content}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Extracted Knowledge Graph Index (Multi-hop Retrieval Backbone) */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium text-[#eef0f5] flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-blue-400" strokeWidth={1.5} aria-hidden="true" />
                Knowledge graph index (entities &amp; relationships)
              </h2>
              <p className="text-xs text-[#7a8296] mt-0.5">
                Canonical entities and directed edges traverse across documents to surface multi-hop evidence.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono text-[#a3a9b8] tnum">
              <span className="px-2 py-0.5 rounded bg-[#0b0d14] border border-white/[0.08]">
                {graphSummary.entityCount} entities
              </span>
              <span className="px-2 py-0.5 rounded bg-[#0b0d14] border border-white/[0.08]">
                {graphSummary.relationshipCount} edges
              </span>
            </div>
          </div>

          {graphSummary.entityCount === 0 ? (
            <p className="text-xs text-[#7a8296] py-6 text-center bg-[#0b0d14] border border-white/[0.06] rounded-lg">
              Entities and cross-document links populate automatically during document ingestion.
            </p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] space-y-2.5">
                <span className="text-[11px] font-mono text-[#7a8296] block">
                  Top extracted concepts &amp; components
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {graphSummary.entities.slice(0, 18).map((ent) => (
                    <span
                      key={ent.id}
                      className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#11141c] border border-white/[0.08] text-[#a3a9b8] tnum"
                    >
                      {ent.name} · {ent.mentionCount}x
                    </span>
                  ))}
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] space-y-2 max-h-48 overflow-y-auto">
                <span className="text-[11px] font-mono text-[#7a8296] block">
                  Strongest directed edges
                </span>
                {graphSummary.relationships.length === 0 ? (
                  <p className="text-xs text-[#7a8296]">No explicit cross-entity edges extracted yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {graphSummary.relationships.slice(0, 12).map((rel) => (
                      <div
                        key={rel.id}
                        className="text-[11px] font-mono text-[#a3a9b8] flex items-center gap-1.5 flex-wrap"
                      >
                        <span className="text-[#eef0f5]">{rel.sourceName}</span>
                        <span className="text-blue-400">-[{rel.relationType}]-&gt;</span>
                        <span className="text-[#eef0f5]">{rel.targetName}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
