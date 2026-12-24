import type { BrandProfile } from '../types/trailer';
import { safeFetchJson } from '../utils/safeFetchJson';

/**
 * Strips giant inline base64 `data:image/...` payloads from BrandProfile before
 * writing to `localStorage` so mobile Chrome never holds multi-MB image strings
 * in localStorage RAM (full binary assets persist safely on `/api/brand-kit/assets/:id`).
 */
export function buildLightweightLocalStorageBrand(brand: BrandProfile): BrandProfile {
  const isInlineData = (val?: string) =>
    typeof val === 'string' && val.startsWith('data:');

  return {
    ...brand,
    logoUrl: isInlineData(brand.logoUrl) ? '' : brand.logoUrl,
    cleanedLogoDataUrl: isInlineData(brand.cleanedLogoDataUrl)
      ? undefined
      : brand.cleanedLogoDataUrl,
    screenshots: (brand.screenshots || [])
      .filter((s) => s.dataUrl && !isInlineData(s.dataUrl))
      .slice(0, 4),
  };
}

/**
 * Downscales an uploaded image file to a crisp mobile-safe maximum dimension
 * (e.g., 1080px for UI screenshots, 512px for logos), immediately frees the
 * temporary canvas buffer (`width = 0; height = 0`), and uploads it to the
 * backend binary asset store (`/api/brand-kit/assets`), returning a short URL.
 */
export async function resizeAndUploadBrandAsset(
  file: File,
  kind: 'logo' | 'shot'
): Promise<{ assetUrl: string; width: number; height: number } | null> {
  if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) {
    return null;
  }

  const maxEdge = kind === 'logo' ? 512 : 1080;
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode uploaded image.'));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || 800;
    const natH = img.naturalHeight || 800;
    const scale = Math.min(1, maxEdge / Math.max(natW, natH));
    const targetW = Math.max(32, Math.round(natW * scale));
    const targetH = Math.max(32, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const outMime = kind === 'logo' ? 'image/png' : 'image/jpeg';
    const dataUrl = canvas.toDataURL(outMime, kind === 'logo' ? undefined : 0.86);

    // Immediately collapse offscreen canvas backing buffer
    canvas.width = 0;
    canvas.height = 0;

    const uploaded = await uploadDataUrlBrandAsset(dataUrl, kind);
    return {
      assetUrl: uploaded || dataUrl,
      width: targetW,
      height: targetH,
    };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadDataUrlBrandAsset(
  dataUrl: string,
  kind: 'logo' | 'logo-clean' | 'shot'
): Promise<string | null> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return dataUrl || null;
  }
  const res = await safeFetchJson<{ ok?: boolean; assetUrl?: string }>('/api/brand-kit/assets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl, kind }),
  });
  if (res.ok && res.data?.assetUrl) {
    return res.data.assetUrl;
  }
  return null;
}
