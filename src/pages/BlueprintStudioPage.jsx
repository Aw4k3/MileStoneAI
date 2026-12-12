// src/pages/BlueprintStudioPage.jsx
// Blueprint Studio Creator Dashboard: manage drafts & published curriculums,
// copy public links, preview/download branded QR codes, publish/unpublish, and delete.

import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  Globe,
  Layers,
  Lock,
  Plus,
  QrCode,
  Share2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import Layout from '../components/common/Layout';
import Spinner from '../components/common/Spinner';
import DeleteConfirmModal from '../components/common/DeleteConfirmModal';
import BrandedQrModal from '../components/studio/BrandedQrModal';
import { useBlueprintStudio } from '../hooks/useBlueprintStudio';
import { buildPublicBlueprintUrl } from '../lib/brandedQr';

export default function BlueprintStudioPage() {
  const {
    blueprints,
    milestoneCounts,
    loading,
    setPublishState,
    deleteBlueprint,
  } = useBlueprintStudio();

  const [filterStatus, setFilterStatus] = useState('all'); // 'all' | 'published' | 'draft'
  const [copiedId, setCopiedId] = useState(null);
  const [qrBlueprint, setQrBlueprint] = useState(null);
  const [togglingPublishId, setTogglingPublishId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [actionNotice, setActionNotice] = useState('');
  const [actionError, setActionError] = useState('');

  const stats = useMemo(() => {
    const total = blueprints.length;
    const published = blueprints.filter((b) => b.status === 'published').length;
    const drafts = total - published;
    return { total, published, drafts };
  }, [blueprints]);

  const filteredBlueprints = useMemo(() => {
    if (filterStatus === 'all') return blueprints;
    return blueprints.filter((b) => b.status === filterStatus);
  }, [blueprints, filterStatus]);

  const handleCopyUrl = async (bp) => {
    const bpSlug = bp.public_slug || bp.slug || '';
    const url = buildPublicBlueprintUrl(bpSlug);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(bp.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setActionNotice(`Public URL: ${url}`);
    }
  };

  const handleShare = async (bp) => {
    const bpSlug = bp.public_slug || bp.slug || '';
    const url = buildPublicBlueprintUrl(bpSlug);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: bp.title,
          text: `Explore "${bp.title}" curriculum on Milestone AI`,
          url,
        });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    await handleCopyUrl(bp);
    setActionNotice(`Copied share link for "${bp.title}".`);
    setTimeout(() => setActionNotice(''), 3000);
  };

  const handleTogglePublish = async (bp) => {
    const nextPublished = bp.status !== 'published';
    setActionError('');
    setActionNotice('');
    setTogglingPublishId(bp.id);
    try {
      const updated = await setPublishState(bp.id, nextPublished);
      if (nextPublished) {
        setActionNotice(
          `"${updated.title}" is now published and accessible to anyone via its public URL & QR code.`
        );
        setQrBlueprint(updated);
      } else {
        setActionNotice(
          `"${updated.title}" has been unpublished. Its public URL is temporarily inaccessible.`
        );
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to update blueprint publish status.');
    } finally {
      setTogglingPublishId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setActionError('');
    try {
      await deleteBlueprint(deleteTarget.id);
      setActionNotice(
        `Deleted "${deleteTarget.title}". Its public URL and QR code destination are now invalidated.`
      );
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err?.message || 'Failed to delete blueprint.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Layout>
      <div className="space-y-8">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
          <div className="space-y-1 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-mono text-blue-400">
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Blueprint Studio</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-[#eef0f5]">
              Curriculum creator studio
            </h1>
            <p className="text-xs sm:text-sm text-[#7a8296]">
              Create once, share with everyone. Build custom courses manually or with AI, publish with a permanent link and branded QR code, and let every learner track progress their own way.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto shrink-0">
            <Link to="/studio/new?mode=ai" className="btn-secondary h-10 px-3.5 text-xs">
              <Sparkles className="w-4 h-4 text-blue-400" aria-hidden="true" />
              <span>AI-assisted draft</span>
            </Link>
            <Link to="/studio/new" className="btn-primary h-10 px-4 text-xs sm:text-sm">
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Create Blueprint</span>
            </Link>
          </div>
        </div>

        {/* Summary Metrics & Status Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="grid grid-cols-3 gap-3 sm:gap-4 w-full sm:w-auto">
            <div className="px-4 py-3 rounded-xl bg-[#11141c] border border-white/[0.08]">
              <span className="text-[11px] font-mono text-[#7a8296] block">Total</span>
              <span className="text-xl font-mono font-medium tnum text-[#eef0f5]">
                {stats.total}
              </span>
            </div>
            <div className="px-4 py-3 rounded-xl bg-[#11141c] border border-white/[0.08]">
              <span className="text-[11px] font-mono text-[#7a8296] block">Published</span>
              <span className="text-xl font-mono font-medium tnum text-emerald-400">
                {stats.published}
              </span>
            </div>
            <div className="px-4 py-3 rounded-xl bg-[#11141c] border border-white/[0.08]">
              <span className="text-[11px] font-mono text-[#7a8296] block">Drafts</span>
              <span className="text-xl font-mono font-medium tnum text-amber-300">
                {stats.drafts}
              </span>
            </div>
          </div>

          <div className="inline-flex seg-track p-1 text-xs self-start" role="tablist">
            {[
              { id: 'all', label: `All (${stats.total})` },
              { id: 'published', label: `Published (${stats.published})` },
              { id: 'draft', label: `Drafts (${stats.drafts})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filterStatus === tab.id}
                onClick={() => setFilterStatus(tab.id)}
                className={`h-8 px-3 font-medium seg-tab ${
                  filterStatus === tab.id ? 'seg-tab-active' : ''
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {actionNotice && (
          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-center justify-between gap-3">
            <span>{actionNotice}</span>
            <button
              type="button"
              onClick={() => setActionNotice('')}
              className="text-emerald-300 hover:text-white font-mono text-[11px]"
            >
              Dismiss
            </button>
          </div>
        )}

        {actionError && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 flex items-center justify-between gap-3">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError('')}
              className="text-rose-300 hover:text-white font-mono text-[11px]"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Blueprints Grid */}
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3">
            <Spinner size="lg" />
            <p className="text-xs font-mono text-[#7a8296]">Loading studio blueprints…</p>
          </div>
        ) : filteredBlueprints.length === 0 ? (
          <div className="p-10 rounded-2xl bg-[#11141c] border border-dashed border-white/[0.12] text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[#1a1e28] border border-white/[0.08] text-blue-400 flex items-center justify-center mx-auto">
              <Layers className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h2 className="text-base font-medium text-[#eef0f5]">
                {blueprints.length === 0
                  ? 'Create your first learning blueprint'
                  : 'No blueprints match this filter'}
              </h2>
              <p className="text-xs text-[#7a8296]">
                Design a complete structured curriculum manually or let AI scaffold milestones and verified external resources, then publish with a shareable URL and Milestone AI QR code.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <Link to="/studio/new?mode=ai" className="btn-secondary h-9 px-4 text-xs">
                <Sparkles className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                <span>Start with AI</span>
              </Link>
              <Link to="/studio/new" className="btn-primary h-9 px-4 text-xs">
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Create Blueprint</span>
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredBlueprints.map((bp) => {
              const isPublished = bp.status === 'published';
              const msCount = milestoneCounts[bp.id] ?? 0;
              const isToggling = togglingPublishId === bp.id;
              return (
                <article
                  key={bp.id}
                  className="p-5 rounded-2xl bg-[#11141c] border border-white/[0.1] flex flex-col justify-between gap-4 hover:border-white/[0.18] transition-colors"
                >
                  <div className="space-y-3">
                    {/* Badges */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border ${
                            isPublished
                              ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                              : 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                          }`}
                        >
                          {isPublished ? (
                            <Globe className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Lock className="w-3 h-3" aria-hidden="true" />
                          )}
                          {isPublished ? 'Published' : 'Draft'}
                        </span>

                        <span className="px-2 py-0.5 rounded bg-[#0b0d14] border border-white/[0.08] text-[#a3a9b8]">
                          {msCount} {msCount === 1 ? 'milestone' : 'milestones'}
                        </span>

                        <span className="px-2 py-0.5 rounded bg-[#0b0d14] border border-white/[0.08] text-[#a3a9b8]">
                          {bp.duration_label || `${bp.estimated_months || 2} mo`}
                        </span>

                        {bp.ai_generated && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-300">
                            <Sparkles className="w-3 h-3" aria-hidden="true" />
                            AI-assisted
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Title & Overview */}
                    <div className="space-y-1">
                      <h2 className="text-lg font-medium text-[#eef0f5] tracking-tight break-words">
                        {bp.title}
                      </h2>
                      <p className="text-xs text-[#7a8296] line-clamp-2 leading-relaxed">
                        {bp.description}
                      </p>
                    </div>

                    {/* Permanent URL strip */}
                    {isPublished && (bp.public_slug || bp.slug) && (
                      <div className="px-3 py-2 rounded-lg bg-[#0b0d14] border border-white/[0.06] flex items-center justify-between gap-2 text-[11px] font-mono text-[#7a8296]">
                        <span className="truncate">/blueprint/{bp.public_slug || bp.slug}</span>
                        <a
                          href={`/blueprint/${encodeURIComponent(bp.public_slug || bp.slug)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 shrink-0"
                        >
                          <span>Open</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                    )}
                  </div>

                  {/* Creator Controls */}
                  <div className="pt-3 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link
                        to={`/studio/${bp.id}`}
                        className="btn-secondary h-8 px-2.5 text-xs"
                      >
                        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </Link>
                      <Link
                        to={`/studio/${bp.id}?view=preview`}
                        className="btn-secondary h-8 px-2.5 text-xs"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Preview</span>
                      </Link>

                      {isPublished && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleCopyUrl(bp)}
                            className="btn-secondary h-8 px-2.5 text-xs"
                          >
                            {copiedId === bp.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>{copiedId === bp.id ? 'Copied' : 'Copy URL'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setQrBlueprint(bp)}
                            className="btn-secondary h-8 px-2.5 text-xs"
                            title="Preview and download branded QR code"
                          >
                            <QrCode className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                            <span>QR Code</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleShare(bp)}
                            className="btn-secondary h-8 w-8 p-0 justify-center"
                            aria-label={`Share ${bp.title}`}
                            title="Share link"
                          >
                            <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isToggling}
                        onClick={() => handleTogglePublish(bp)}
                        className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 ${
                          isPublished
                            ? 'bg-[#0b0d14] border-white/[0.1] text-[#a3a9b8] hover:text-amber-300 hover:border-amber-500/30'
                            : 'bg-blue-600 hover:bg-blue-500 border-blue-500 text-white'
                        }`}
                      >
                        {isToggling
                          ? 'Updating…'
                          : isPublished
                          ? 'Unpublish'
                          : 'Publish'}
                      </button>

                      <button
                        type="button"
                        onClick={() => setDeleteTarget(bp)}
                        className="w-8 h-8 rounded-lg border border-white/[0.08] bg-[#0b0d14] hover:bg-rose-500/10 hover:border-rose-500/30 text-[#7a8296] hover:text-[#e5484d] transition-colors flex items-center justify-center"
                        aria-label={`Delete ${bp.title}`}
                        title="Delete blueprint"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Branded QR Modal */}
      <BrandedQrModal
        isOpen={Boolean(qrBlueprint)}
        onClose={() => setQrBlueprint(null)}
        blueprint={qrBlueprint}
      />

      {/* Delete Confirmation Modal */}
      <DeleteConfirmModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        itemTitle={deleteTarget?.title || ''}
        itemType="Studio Blueprint"
        isDeleting={isDeleting}
      />
    </Layout>
  );
}
