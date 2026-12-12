// src/lib/brandedQr.js
// Generates high-resolution scannable QR codes (Error Correction Level H) with Milestone AI's official logo centered.

import QRCode from 'qrcode';

export const BRANDED_QR_CONFIG = {
  sizePx: 1024,
  errorCorrectionLevel: 'H',
  quietZoneModules: 4,
  logoBoxFraction: 0.21, // ~21% width (~4.4% area), safely well inside 30% EC-H recovery capacity
  haloPaddingFraction: 0.12,
  darkColor: '#0b0d14',
  lightColor: '#ffffff',
  logoPath: '/icons/pwa-512x512.png',
  fallbackLogoPath: '/favicon.svg',
};

export function buildPublicBlueprintUrl(slug, originOverride) {
  const cleanSlug = String(slug || '')
    .trim()
    .toLowerCase();
  const baseOrigin =
    originOverride ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'https://milestonegen.vercel.app');
  const trimmedOrigin = String(baseOrigin).replace(/\/+$/, '');
  return `${trimmedOrigin}/blueprint/${encodeURIComponent(cleanSlug)}`;
}

/**
 * Pure deterministic QR bit-matrix builder shared by browser renderer and automated scan tests.
 */
export function generateBrandedQrMatrix(url) {
  const qr = QRCode.create(String(url || ''), {
    errorCorrectionLevel: BRANDED_QR_CONFIG.errorCorrectionLevel,
  });
  const size = qr.modules.size;
  const data = qr.modules.data;
  return {
    size,
    quietZone: BRANDED_QR_CONFIG.quietZoneModules,
    isDark(row, col) {
      if (row < 0 || col < 0 || row >= size || col >= size) return false;
      return Boolean(data[row * size + col]);
    },
  };
}

function drawRoundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      reject(new Error('Image API unavailable'));
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

async function loadOfficialLogoImage() {
  try {
    return await loadImage(BRANDED_QR_CONFIG.logoPath);
  } catch {
    return await loadImage(BRANDED_QR_CONFIG.fallbackLogoPath);
  }
}

/**
 * Renders crisp EC-H QR code onto canvas with centered official Milestone AI logo and white protective halo.
 */
export async function renderBrandedQrToCanvas({
  canvas,
  url,
  sizePx = BRANDED_QR_CONFIG.sizePx,
}) {
  if (!canvas || !url) {
    throw new Error('Canvas and target URL are required to render QR code.');
  }

  canvas.width = sizePx;
  canvas.height = sizePx;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable.');

  const matrix = generateBrandedQrMatrix(url);
  const totalModules = matrix.size + matrix.quietZone * 2;
  const modulePx = sizePx / totalModules;

  // High-contrast crisp white background
  ctx.fillStyle = BRANDED_QR_CONFIG.lightColor;
  ctx.fillRect(0, 0, sizePx, sizePx);

  // Crisp QR modules (avoid gaps via Math.ceil width/height alignment)
  ctx.fillStyle = BRANDED_QR_CONFIG.darkColor;
  for (let r = 0; r < matrix.size; r += 1) {
    for (let c = 0; c < matrix.size; c += 1) {
      if (!matrix.isDark(r, c)) continue;
      const x = Math.floor((c + matrix.quietZone) * modulePx);
      const y = Math.floor((r + matrix.quietZone) * modulePx);
      const nextX = Math.floor((c + matrix.quietZone + 1) * modulePx);
      const nextY = Math.floor((r + matrix.quietZone + 1) * modulePx);
      ctx.fillRect(x, y, Math.max(1, nextX - x), Math.max(1, nextY - y));
    }
  }

  // White protective badge behind centered logo to keep surrounding modules visually unambiguous
  const innerQrPx = matrix.size * modulePx;
  const badgeBoxPx = Math.round(innerQrPx * BRANDED_QR_CONFIG.logoBoxFraction);
  const badgeX = Math.round((sizePx - badgeBoxPx) / 2);
  const badgeY = Math.round((sizePx - badgeBoxPx) / 2);
  const badgeRadius = Math.round(badgeBoxPx * 0.24);

  ctx.save();
  ctx.fillStyle = BRANDED_QR_CONFIG.lightColor;
  drawRoundedRectPath(ctx, badgeX, badgeY, badgeBoxPx, badgeBoxPx, badgeRadius);
  ctx.fill();
  ctx.lineWidth = Math.max(2, Math.round(sizePx * 0.003));
  ctx.strokeStyle = 'rgba(11, 13, 20, 0.14)';
  ctx.stroke();

  const pad = Math.round(badgeBoxPx * BRANDED_QR_CONFIG.haloPaddingFraction);
  const logoSize = badgeBoxPx - pad * 2;
  const logoX = badgeX + pad;
  const logoY = badgeY + pad;

  const logoImg = await loadOfficialLogoImage();
  ctx.drawImage(logoImg, logoX, logoY, logoSize, logoSize);
  ctx.restore();

  return canvas;
}

export async function generateBrandedQrPngDataUrl(url, sizePx = BRANDED_QR_CONFIG.sizePx) {
  if (typeof document === 'undefined') {
    throw new Error('DOM canvas required to generate PNG data URL.');
  }
  const canvas = document.createElement('canvas');
  await renderBrandedQrToCanvas({ canvas, url, sizePx });
  return canvas.toDataURL('image/png');
}

export async function downloadBrandedQrPng({ url, fileName = 'blueprint-qr.png' }) {
  const dataUrl = await generateBrandedQrPngDataUrl(url, BRANDED_QR_CONFIG.sizePx);
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName.endsWith('.png') ? fileName : `${fileName}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return dataUrl;
}
