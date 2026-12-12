import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
// @ts-expect-error pngjs ships untyped CommonJS without bundled declaration files
import { PNG } from 'pngjs';
import {
  BRANDED_QR_CONFIG,
  buildPublicBlueprintUrl,
  generateBrandedQrMatrix,
} from '../../src/lib/brandedQr.js';

interface DecodedPngLike {
  width: number;
  height: number;
  data: Uint8Array;
}

function renderMatrixWithCenterLogoRgba(
  url: string,
  logoPng: DecodedPngLike,
  sizePx = BRANDED_QR_CONFIG.sizePx
) {
  const matrix = generateBrandedQrMatrix(url);
  const totalModules = matrix.size + matrix.quietZone * 2;
  const modulePx = sizePx / totalModules;

  const rgba = new Uint8ClampedArray(sizePx * sizePx * 4);
  // Fill pure white background
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 255;
    rgba[i + 1] = 255;
    rgba[i + 2] = 255;
    rgba[i + 3] = 255;
  }

  // Paint QR dark modules (#0b0d14 -> RGB 11, 13, 20)
  for (let r = 0; r < matrix.size; r += 1) {
    for (let c = 0; c < matrix.size; c += 1) {
      if (!matrix.isDark(r, c)) continue;
      const xStart = Math.floor((c + matrix.quietZone) * modulePx);
      const yStart = Math.floor((r + matrix.quietZone) * modulePx);
      const xEnd = Math.floor((c + matrix.quietZone + 1) * modulePx);
      const yEnd = Math.floor((r + matrix.quietZone + 1) * modulePx);
      for (let py = yStart; py < yEnd; py += 1) {
        for (let px = xStart; px < xEnd; px += 1) {
          const idx = (py * sizePx + px) * 4;
          rgba[idx] = 11;
          rgba[idx + 1] = 13;
          rgba[idx + 2] = 20;
          rgba[idx + 3] = 255;
        }
      }
    }
  }

  // White protective badge box at exact center matching canvas renderer
  const innerQrPx = matrix.size * modulePx;
  const badgeBoxPx = Math.round(innerQrPx * BRANDED_QR_CONFIG.logoBoxFraction);
  const badgeX = Math.round((sizePx - badgeBoxPx) / 2);
  const badgeY = Math.round((sizePx - badgeBoxPx) / 2);

  for (let py = badgeY; py < badgeY + badgeBoxPx; py += 1) {
    for (let px = badgeX; px < badgeX + badgeBoxPx; px += 1) {
      const idx = (py * sizePx + px) * 4;
      rgba[idx] = 255;
      rgba[idx + 1] = 255;
      rgba[idx + 2] = 255;
      rgba[idx + 3] = 255;
    }
  }

  // Stamp the official Milestone AI logo (public/icons/pwa-512x512.png) inside the white halo
  const pad = Math.round(badgeBoxPx * BRANDED_QR_CONFIG.haloPaddingFraction);
  const logoSize = badgeBoxPx - pad * 2;
  const logoX = badgeX + pad;
  const logoY = badgeY + pad;

  for (let py = 0; py < logoSize; py += 1) {
    const srcY = Math.min(
      logoPng.height - 1,
      Math.floor((py / logoSize) * logoPng.height)
    );
    for (let px = 0; px < logoSize; px += 1) {
      const srcX = Math.min(
        logoPng.width - 1,
        Math.floor((px / logoSize) * logoPng.width)
      );
      const srcIdx = (srcY * logoPng.width + srcX) * 4;
      const dstIdx = ((logoY + py) * sizePx + (logoX + px)) * 4;
      const alpha = logoPng.data[srcIdx + 3] / 255;
      rgba[dstIdx] = Math.round(logoPng.data[srcIdx] * alpha + 255 * (1 - alpha));
      rgba[dstIdx + 1] = Math.round(logoPng.data[srcIdx + 1] * alpha + 255 * (1 - alpha));
      rgba[dstIdx + 2] = Math.round(logoPng.data[srcIdx + 2] * alpha + 255 * (1 - alpha));
      rgba[dstIdx + 3] = 255;
    }
  }

  return rgba;
}

describe('Branded QR Code Generation & Scan Verification', () => {
  it('builds consistent public blueprint URLs', () => {
    const url = buildPublicBlueprintUrl('Rust Systems Track', 'https://milestonegen.vercel.app/');
    expect(url).toBe('https://milestonegen.vercel.app/blueprint/rust%20systems%20track');

    const cleanSlugUrl = buildPublicBlueprintUrl('rust-systems-a1b2c3', 'https://milestonegen.vercel.app');
    expect(cleanSlugUrl).toBe('https://milestonegen.vercel.app/blueprint/rust-systems-a1b2c3');
  });

  it('produces a valid scannable EC-H QR code at 1024px with official Milestone AI logo embedded', () => {
    const logoPath = path.resolve(process.cwd(), 'public/icons/pwa-512x512.png');
    const logoPng = PNG.sync.read(fs.readFileSync(logoPath));
    expect(logoPng.width).toBe(512);
    expect(logoPng.height).toBe(512);

    const shortUrl = buildPublicBlueprintUrl('rust-101-k9m2p4', 'https://milestonegen.vercel.app');
    const shortRgba = renderMatrixWithCenterLogoRgba(shortUrl, logoPng, 1024);
    const decodedShort = jsQR(shortRgba, 1024, 1024);
    expect(decodedShort).not.toBeNull();
    expect(decodedShort?.data).toBe(shortUrl);

    const longUrl = buildPublicBlueprintUrl(
      'applied-distributed-systems-and-consensus-engineering-8f4d2c',
      'https://milestonegen.vercel.app'
    );
    const longRgba = renderMatrixWithCenterLogoRgba(longUrl, logoPng, 1024);
    const decodedLong = jsQR(longRgba, 1024, 1024);
    expect(decodedLong).not.toBeNull();
    expect(decodedLong?.data).toBe(longUrl);
  });
});
