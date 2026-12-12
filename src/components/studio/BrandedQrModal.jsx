// src/components/studio/BrandedQrModal.jsx
// High-resolution scannable branded QR modal featuring Milestone AI's official centered logo.

import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  QrCode,
  Share2,
  AlertCircle,
} from 'lucide-react';
import Modal from '../common/Modal';
import Spinner from '../common/Spinner';
import {
  buildPublicBlueprintUrl,
  downloadBrandedQrPng,
  generateBrandedQrPngDataUrl,
} from '../../lib/brandedQr';

export default function BrandedQrModal({ isOpen, onClose, blueprint }) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [rendering, setRendering] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [renderError, setRenderError] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [shareFeedback, setShareFeedback] = useState('');

  const slug = blueprint?.public_slug || blueprint?.slug || '';
  const publicUrl = slug ? buildPublicBlueprintUrl(slug) : '';

  useEffect(() => {
    let active = true;
    if (!isOpen || !publicUrl) {
      setQrDataUrl('');
      setRenderError('');
      return undefined;
    }

    setRendering(true);
    setRenderError('');
    generateBrandedQrPngDataUrl(publicUrl, 1024)
      .then((dataUrl) => {
        if (!active) return;
        setQrDataUrl(dataUrl);
      })
      .catch((err) => {
        if (!active) return;
        setRenderError(err?.message || 'Unable to generate branded QR code.');
      })
      .finally(() => {
        if (active) setRendering(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, publicUrl]);

  const handleCopyUrl = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      setShareFeedback('Select and copy the public link manually.');
    }
  };

  const handleDownloadQr = async () => {
    if (!publicUrl) return;
    setDownloading(true);
    try {
      await downloadBrandedQrPng({
        url: publicUrl,
        fileName: `milestone-${slug || 'blueprint'}-qr.png`,
      });
    } catch (err) {
      setRenderError(err?.message || 'Unable to download PNG file.');
    } finally {
      setDownloading(false);
    }
  };

  const handleShare = async () => {
    if (!publicUrl) return;
    setShareFeedback('');
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: blueprint?.title || 'Milestone AI Learning Blueprint',
          text: `Explore "${blueprint?.title || 'this learning blueprint'}" on Milestone AI`,
          url: publicUrl,
        });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    await handleCopyUrl();
    setShareFeedback('Public URL copied to clipboard.');
    setTimeout(() => setShareFeedback(''), 2500);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Share blueprint & branded QR code"
      maxWidth="max-w-lg"
    >
      <div className="space-y-5">
        {/* Course summary bar */}
        <div className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-mono text-[#7a8296] uppercase tracking-wider">
              Published curriculum
            </p>
            <p className="text-sm font-medium text-[#eef0f5] truncate mt-0.5">
              {blueprint?.title || 'Untitled Blueprint'}
            </p>
          </div>
          <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[11px] font-mono">
            <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
            EC-H · 1024px
          </span>
        </div>

        {/* High-contrast Branded QR preview */}
        <div className="flex flex-col items-center justify-center py-4 px-4 rounded-2xl bg-[#0b0d14] border border-white/[0.08]">
          {rendering ? (
            <div className="w-60 h-60 flex flex-col items-center justify-center gap-3">
              <Spinner size="lg" />
              <p className="text-xs font-mono text-[#7a8296]">Rendering high-res QR…</p>
            </div>
          ) : renderError ? (
            <div className="w-full py-10 px-4 text-center space-y-2">
              <AlertCircle className="w-6 h-6 text-rose-400 mx-auto" aria-hidden="true" />
              <p className="text-xs text-rose-300">{renderError}</p>
            </div>
          ) : qrDataUrl ? (
            <div className="p-3 rounded-2xl bg-white shadow-lg border border-slate-200">
              <img
                src={qrDataUrl}
                alt={`Scannable QR code for ${blueprint?.title || 'blueprint'}`}
                className="w-56 h-56 sm:w-64 sm:h-64 block rounded-lg"
              />
            </div>
          ) : null}

          <p className="mt-3 text-[11px] text-[#7a8296] text-center max-w-sm">
            Includes the official Milestone AI emblem with high-redundancy error correction so phone cameras scan reliably in print or on screen.
          </p>
        </div>

        {/* Public URL copy bar */}
        <div className="space-y-2">
          <label
            htmlFor="public-blueprint-url-input"
            className="block text-xs font-mono text-[#a3a9b8]"
          >
            Permanent public link (no login required to read)
          </label>
          <div className="flex items-center gap-2">
            <input
              id="public-blueprint-url-input"
              type="text"
              readOnly
              value={publicUrl}
              onFocus={(e) => e.target.select()}
              className="input-field h-10 text-xs font-mono flex-1 min-w-0 select-all"
            />
            <button
              type="button"
              onClick={handleCopyUrl}
              className="btn-secondary h-10 px-3.5 text-xs shrink-0"
              aria-label="Copy public URL"
            >
              {copiedUrl ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" aria-hidden="true" />
                  <span>Copy URL</span>
                </>
              )}
            </button>
          </div>
          {shareFeedback && (
            <p className="text-xs text-emerald-400 font-mono">{shareFeedback}</p>
          )}
        </div>

        {/* Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.08]">
          <a
            href={`/blueprint/${encodeURIComponent(slug)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary h-9 px-3.5 text-xs"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Open public view</span>
          </a>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleShare}
              className="btn-secondary h-9 px-3.5 text-xs"
            >
              <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Share</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadQr}
              disabled={!qrDataUrl || downloading}
              className="btn-primary h-9 px-4 text-xs disabled:opacity-50"
            >
              {downloading ? (
                <Spinner size="sm" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Download QR PNG</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
