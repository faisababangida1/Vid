import type {
  BrandProfile,
  DirectorScene,
  FontVibe,
  MotionGraphicSpec,
  TrailerProject,
} from '../types/trailer';
import {
  buildCleanDisplayText,
  cleanPublicDomain,
} from './brandUtils';
import { getSafeZoneMargins } from './geometryGate';
import {
  clamp,
  decelerateIn,
  hexToRgba,
  lerp,
  oversizeArrival,
  smoothstep,
} from './physics';
import type { ResolvedFrameScene } from './timeline';
import { matchScreenshotByFeatureTag } from './workspaceStore';

function getDisplayFontStack(vibe: FontVibe): string {
  if (vibe === 'editorial_serif') return '"Fraunces", Georgia, serif';
  if (vibe === 'technical_mono') return '"JetBrains Mono", monospace';
  return '"Space Grotesk", "Inter", system-ui, sans-serif';
}

const FORBIDDEN_CANVAS_DEBUG_LABEL =
  /^(OMNI\s+LIVE\s+VIDEO|EDITORIAL\s+MOTION|REAL\s+PHONE\s+UI|LIVE\s+BEAT|STUDIO\s+MOTION)$/i;

/**
 * Hard-bans internal debug/pipeline labels from EVER rendering onto the preview canvas or exported MP4.
 */
export function stripForbiddenCanvasLabel(label?: string): string {
  const clean = String(label || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (FORBIDDEN_CANVAS_DEBUG_LABEL.test(clean)) return '';
  return clean;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function layoutSafeLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontWeight: number,
  initialFontSize: number,
  fontFamily: string,
  maxLines = 3
): { lines: string[]; fontSize: number } {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { lines: [], fontSize: initialFontSize };

  let fontSize = initialFontSize;
  const minFontSize = Math.max(12, Math.floor(initialFontSize * 0.44));

  while (fontSize >= minFontSize) {
    ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    const widestWord = words.reduce((m, w) => Math.max(m, ctx.measureText(w).width), 0);
    if (widestWord > maxWidth * 0.96 && fontSize > minFontSize) {
      fontSize -= 1;
      continue;
    }

    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);

    if (lines.length <= maxLines) {
      return { lines, fontSize };
    }
    if (fontSize <= minFontSize) {
      return { lines: lines.slice(0, maxLines), fontSize: minFontSize };
    }
    fontSize -= 1;
  }

  return { lines: [words.join(' ')], fontSize: minFontSize };
}

function drawFittedSingleLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  fontWeight: number,
  baseSize: number,
  fontFamily: string
): void {
  if (!text || maxWidth <= 8) return;
  let size = baseSize;
  ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
  while (size > 10 && ctx.measureText(text).width > maxWidth) {
    size -= 1;
    ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
  }
  ctx.fillText(text, x, y);
}

/**
 * Renders the active workspace Brand Badge inside a sleek rounded container.
 * 100% company-agnostic: uses uploaded logo when present, or a clean geometric initial mark.
 */
function drawSleekBrandBadge(
  ctx: CanvasRenderingContext2D,
  brand: BrandProfile,
  imageCache: Map<string, HTMLImageElement>,
  x: number,
  y: number,
  badgeH: number
): number {
  const cleanLogo =
    imageCache.get('__brand_logo_clean__') || imageCache.get('__brand_logo__') || null;
  const hasLogoImg = Boolean(cleanLogo && cleanLogo.complete && cleanLogo.naturalWidth > 0);
  const darkInk = Boolean(brand.logoHasDarkContent);

  const iconBox = badgeH;
  drawRoundedRect(ctx, x, y, iconBox, iconBox, Math.round(iconBox * 0.26));
  ctx.fillStyle = hasLogoImg
    ? darkInk
      ? 'rgba(255, 255, 255, 0.96)'
      : 'rgba(11, 20, 40, 0.94)'
    : brand.secondaryHex || '#0B3061';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = darkInk ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.2)';
  ctx.stroke();

  if (hasLogoImg && cleanLogo) {
    const pad = Math.round(iconBox * 0.16);
    const avail = iconBox - pad * 2;
    const ratio = Math.min(
      avail / Math.max(1, cleanLogo.naturalWidth),
      avail / Math.max(1, cleanLogo.naturalHeight)
    );
    const dw = cleanLogo.naturalWidth * ratio;
    const dh = cleanLogo.naturalHeight * ratio;
    ctx.save();
    drawRoundedRect(ctx, x + 2, y + 2, iconBox - 4, iconBox - 4, Math.round(iconBox * 0.22));
    ctx.clip();
    ctx.drawImage(cleanLogo, x + (iconBox - dw) / 2, y + (iconBox - dh) / 2, dw, dh);
    ctx.restore();
  } else {
    ctx.save();
    drawRoundedRect(ctx, x + 2, y + 2, iconBox - 4, iconBox - 4, Math.round(iconBox * 0.22));
    const g = ctx.createLinearGradient(x, y, x + iconBox, y + iconBox);
    g.addColorStop(0, brand.secondaryHex || '#0B3061');
    g.addColorStop(1, brand.primaryHex || '#10B981');
    ctx.fillStyle = g;
    ctx.fill();

    const initial = (brand.productName || 'P').trim().charAt(0).toUpperCase();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${Math.round(iconBox * 0.52)}px "Space Grotesk", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initial, x + iconBox / 2, y + iconBox / 2 + 1);
    ctx.restore();
  }

  return iconBox;
}

const prescaledShotCache = new WeakMap<HTMLImageElement, HTMLCanvasElement>();

function getDrawReadyScreenshot(img: HTMLImageElement): CanvasImageSource {
  const maxDim = 1400;
  if (img.naturalWidth <= maxDim && img.naturalHeight <= maxDim) {
    return img;
  }
  const cached = prescaledShotCache.get(img);
  if (cached) return cached;

  const scale = maxDim / Math.max(img.naturalWidth, img.naturalHeight);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const sCtx = c.getContext('2d');
  if (!sCtx) return img;
  sCtx.imageSmoothingEnabled = true;
  sCtx.imageSmoothingQuality = 'high';
  sCtx.drawImage(img, 0, 0, w, h);
  prescaledShotCache.set(img, c);
  return c;
}

/**
 * Paints ONLY a real user-uploaded UI screenshot strictly matched to the scene's featureTag.
 */
export function paintDeviceScreenCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: DirectorScene,
  resolved: ResolvedFrameScene,
  project: TrailerProject,
  imageCache: Map<string, HTMLImageElement>
): void {
  const { brand } = project;
  const { progress } = resolved;
  const ui = scene.uiSimulation;
  const isLight = ui.surfaceTheme !== 'dark';

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = isLight ? '#F8FAFC' : '#090D16';
  ctx.fillRect(0, 0, w, h);

  const matched = matchScreenshotByFeatureTag(
    brand.screenshots,
    scene.featureTag,
    `${scene.kineticText.headline} ${scene.narrationLine}`
  );
  const shotMeta = matched?.screenshot;
  const img = shotMeta ? imageCache.get(shotMeta.id) : undefined;

  if (!img || !img.complete || img.naturalWidth <= 0) {
    return;
  }

  const readySource = getDrawReadyScreenshot(img);
  ctx.save();
  drawRoundedRect(ctx, 12, 12, w - 24, h - 24, 18);
  ctx.clip();

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const padW = w - 24;
  const padH = h - 24;
  const srcW = readySource instanceof HTMLCanvasElement ? readySource.width : img.naturalWidth;
  const srcH = readySource instanceof HTMLCanvasElement ? readySource.height : img.naturalHeight;
  const coverScale = Math.max(padW / srcW, padH / srcH);
  const zoomFactor = lerp(1.0, 1.07, smoothstep(0.05, 0.95, progress));
  const dw = srcW * coverScale * zoomFactor;
  const dh = srcH * coverScale * zoomFactor;
  const dx = 12 + (padW - dw) / 2;
  const dy = 12 + (padH - dh) / 2;

  ctx.drawImage(readySource, dx, dy, dw, dh);
  ctx.restore();
}

/**
 * High-contrast animated architectural studio backdrop — GUARANTEES ZERO BLANK DARK FRAMES
 * from 0.0s onward even before Omni video or Nano Banana photos arrive.
 */
function paintAnimatedStudioCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: DirectorScene,
  resolved: ResolvedFrameScene,
  project: TrailerProject
): void {
  const { brand, visualDirection } = project;
  const t = resolved.globalTimeSec;
  const isLightCollage = visualDirection === 'kinetic_collage' && scene.visualTag !== 'OMNI LIVE VIDEO';

  if (isLightCollage) {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#F8FAFC');
    bg.addColorStop(0.55, '#EFF6FF');
    bg.addColorStop(1, '#ECFDF5');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
  } else {
    const baseHex = scene.editorialTheme?.canvasHex || brand.secondaryHex || '#0F2544';
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, baseHex);
    bg.addColorStop(0.52, brand.secondaryHex || '#0B3061');
    bg.addColorStop(1, '#111E38');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
  }

  // Moving luminous color orbs (vivid depth + continuous motion at 0.0s)
  const orb1X = w * (0.24 + Math.sin(t * 0.75 + resolved.sceneIndex) * 0.14);
  const orb1Y = h * (0.28 + Math.cos(t * 0.62) * 0.1);
  const orb1 = ctx.createRadialGradient(orb1X, orb1Y, 12, orb1X, orb1Y, Math.max(w, h) * 0.56);
  orb1.addColorStop(0, hexToRgba(brand.primaryHex || '#10B981', isLightCollage ? 0.24 : 0.42));
  orb1.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = orb1;
  ctx.fillRect(0, 0, w, h);

  const orb2X = w * (0.78 + Math.cos(t * 0.68 + resolved.sceneIndex * 1.4) * 0.13);
  const orb2Y = h * (0.72 + Math.sin(t * 0.54) * 0.1);
  const orb2 = ctx.createRadialGradient(orb2X, orb2Y, 12, orb2X, orb2Y, Math.max(w, h) * 0.52);
  orb2.addColorStop(0, hexToRgba(brand.accentHex || '#38BDF8', isLightCollage ? 0.22 : 0.36));
  orb2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = orb2;
  ctx.fillRect(0, 0, w, h);

  // Clean editorial cinema vignette & soft light sweep (STRICTLY ZERO grid lines or empty boxes!)
  ctx.save();
  const sweepX = ((t * 0.28 + resolved.sceneIndex * 0.25) % 1.6 - 0.3) * w;
  const beam = ctx.createLinearGradient(sweepX - w * 0.28, 0, sweepX + w * 0.28, h);
  beam.addColorStop(0, 'rgba(255,255,255,0)');
  beam.addColorStop(0.5, isLightCollage ? 'rgba(16, 185, 129, 0.08)' : 'rgba(255, 255, 255, 0.06)');
  beam.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = beam;
  ctx.fillRect(0, 0, w, h);

  if (!isLightCollage) {
    const vignette = ctx.createRadialGradient(w * 0.5, h * 0.45, Math.min(w, h) * 0.22, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(4, 8, 18, 0.42)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

/**
 * Paints full-bleed live Omni video OR full-bleed Nano Banana photo with active Ken Burns motion,
 * falling back to our animated high-contrast motion studio canvas (ZERO black frames ever!).
 */
function paintFullBleedVisualLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: DirectorScene,
  resolved: ResolvedFrameScene,
  project: TrailerProject,
  imageCache: Map<string, HTMLImageElement>,
  videoCache?: Map<string, HTMLVideoElement>
): { hasPhotoOrVideo: boolean } {
  const { progress } = resolved;
  const zoom = lerp(1.02, 1.11, smoothstep(0, 1, progress));
  const panShiftX = lerp(-0.015, 0.015, progress) * (resolved.sceneIndex % 2 === 0 ? 1 : -1) * w;
  const panShiftY = lerp(0.012, -0.012, progress) * h;

  // 1. Live moving Gemini Omni video clip (checks direct brollAssetId, shared slot, or scene id)
  const brollCandidates = [
    scene.brollAssetId,
    scene.clipSlotIndex !== undefined ? `omni-slot-${scene.clipSlotIndex}` : undefined,
    `broll-${scene.id}`,
  ].filter(Boolean) as string[];

  for (const key of brollCandidates) {
    const videoEl = videoCache?.get(key);
    if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      const scale = Math.max(w / videoEl.videoWidth, h / videoEl.videoHeight) * zoom;
      const dw = videoEl.videoWidth * scale;
      const dh = videoEl.videoHeight * scale;
      ctx.drawImage(videoEl, (w - dw) / 2 + panShiftX, (h - dh) / 2 + panShiftY, dw, dh);
      return { hasPhotoOrVideo: true };
    }
  }

  // 2. Unique Nano Banana full-bleed editorial photograph with lively Ken Burns push
  const propKey = scene.metaphorAssetId || `prop-${scene.id}`;
  const photoImg = imageCache.get(propKey);
  if (photoImg && photoImg.complete && photoImg.naturalWidth > 0) {
    const scale = Math.max(w / photoImg.naturalWidth, h / photoImg.naturalHeight) * zoom;
    const dw = photoImg.naturalWidth * scale;
    const dh = photoImg.naturalHeight * scale;
    ctx.drawImage(photoImg, (w - dw) / 2 + panShiftX, (h - dh) / 2 + panShiftY, dw, dh);
    return { hasPhotoOrVideo: true };
  }

  // 3. Zero-Black-Frame Active Architectural Studio Canvas
  paintAnimatedStudioCanvas(ctx, w, h, scene, resolved, project);
  return { hasPhotoOrVideo: false };
}

/**
 * Renders 2026 code-driven kinetic motion graphics cleanly inside the safe zone:
 * 1) Animated System Flowchart (connected nodes + pulsing signal packets)
 * 2) Live Counting KPI (eased rolling metric + progress ring + bar)
 * 3) Split-Screen Problem vs Solution Cards
 * 4) Glowing Kinetic Highlight Box
 * 5) Dynamic Frosted Notification Card (100% scene-driven, zero hardcoded company text!)
 */
function drawCodeMotionGraphic(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  safeLeftPx: number,
  safeRightPx: number,
  topY: number,
  bottomLimitY: number,
  mg: MotionGraphicSpec,
  scene: DirectorScene,
  resolved: ResolvedFrameScene,
  project: TrailerProject,
  imageCache: Map<string, HTMLImageElement>,
  isLightStage: boolean
): void {
  const { brand, format } = project;
  const { progress, localFrame } = resolved;
  const fps = format.fps;
  const safeW = safeRightPx - safeLeftPx;
  const availH = Math.max(140, bottomLimitY - topY);
  const enterT = decelerateIn(clamp(localFrame / Math.max(1, Math.round(fps * 0.28)), 0, 1));
  const slideY = (1 - enterT) * 28;
  const primary = brand.primaryHex || '#10B981';
  const accent = brand.accentHex || '#38BDF8';

  ctx.save();
  ctx.globalAlpha = clamp(enterT * 1.15, 0, 1);

  if (mg.kind === 'system_flowchart') {
    const nodes = (mg.nodes && mg.nodes.length >= 2 ? mg.nodes : ['Capture', 'Verify', 'Deliver', 'Confirm']).slice(0, 4);
    const cardW = Math.min(safeW * 0.94, w * 0.82);
    const cardX = safeLeftPx + (safeW - cardW) / 2;
    const isHorizontal = format.aspectRatio === '16:9';
    const boxH = isHorizontal ? Math.min(110, availH * 0.45) : Math.min(82, (availH - 36) / nodes.length - 14);
    const gap = isHorizontal ? 26 : Math.max(16, Math.min(28, (availH - nodes.length * boxH) / Math.max(1, nodes.length)));

    if (mg.title) {
      ctx.fillStyle = isLightStage ? '#0F172A' : '#E2E8F0';
      ctx.font = `700 ${Math.max(13, Math.round(w * 0.024))}px "Space Grotesk", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(mg.title.toUpperCase(), safeLeftPx + safeW / 2, topY + slideY - 8);
    }

    const startTop = topY + 24 + slideY;
    const centers: Array<{ x: number; y: number }> = [];

    nodes.forEach((label, idx) => {
      const nodeEnter = smoothstep(idx * 0.12, idx * 0.12 + 0.28, progress);
      let nx: number;
      let ny: number;
      let nw: number;
      if (isHorizontal) {
        nw = (cardW - gap * (nodes.length - 1)) / nodes.length;
        nx = cardX + idx * (nw + gap);
        ny = startTop + (availH - boxH) * 0.28;
      } else {
        nw = cardW;
        nx = cardX;
        ny = startTop + idx * (boxH + gap);
      }
      centers.push({ x: nx + nw / 2, y: ny + boxH / 2 });

      // Animated connector line + pulsing signal dot to next pillar
      if (idx > 0) {
        const prev = centers[idx - 1];
        const curr = centers[idx];
        ctx.save();
        ctx.strokeStyle = hexToRgba(primary, 0.72);
        ctx.lineWidth = Math.max(2.5, w * 0.004);
        ctx.beginPath();
        ctx.moveTo(prev.x, isHorizontal ? prev.y : prev.y + boxH / 2);
        ctx.lineTo(curr.x, isHorizontal ? curr.y : curr.y - boxH / 2);
        ctx.stroke();

        const pulseT = (resolved.globalTimeSec * 1.45 + idx * 0.33) % 1;
        const px = lerp(prev.x, curr.x, pulseT);
        const py = lerp(
          isHorizontal ? prev.y : prev.y + boxH / 2,
          isHorizontal ? curr.y : curr.y - boxH / 2,
          pulseT
        );
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(4.5, w * 0.008), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Node card
      ctx.save();
      ctx.globalAlpha = clamp(nodeEnter * 1.2 + 0.25, 0, 1);
      drawRoundedRect(ctx, nx, ny, nw, boxH, 16);
      ctx.fillStyle = isLightStage ? 'rgba(255, 255, 255, 0.94)' : 'rgba(10, 18, 36, 0.88)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = idx === Math.floor(progress * nodes.length) ? primary : hexToRgba(accent, 0.45);
      ctx.stroke();

      // Step dot badge
      const dotR = Math.max(12, Math.round(boxH * 0.22));
      const dotX = nx + 16 + dotR;
      const dotY = ny + boxH / 2;
      ctx.beginPath();
      ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(primary, 0.22);
      ctx.fill();
      ctx.fillStyle = primary;
      ctx.font = `700 ${Math.round(dotR * 1.05)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`0${idx + 1}`, dotX, dotY + 1);

      ctx.fillStyle = isLightStage ? '#0F172A' : '#F8FAFC';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const nodeTextX = dotX + dotR + 14;
      const nodeMaxW = Math.max(80, nw - (dotR * 2 + 44));
      const nodeLayout = layoutSafeLines(
        ctx,
        label,
        nodeMaxW,
        700,
        Math.max(15, Math.round(boxH * 0.28)),
        '"Space Grotesk", sans-serif',
        2
      );
      ctx.font = `700 ${nodeLayout.fontSize}px "Space Grotesk", sans-serif`;
      const nodeLineH = nodeLayout.fontSize * 1.18;
      const nodeStartY = dotY - ((nodeLayout.lines.length - 1) * nodeLineH) / 2;
      nodeLayout.lines.forEach((nLine, lIdx) => {
        ctx.fillText(nLine, nodeTextX, nodeStartY + lIdx * nodeLineH);
      });
      ctx.restore();
    });
  } else if (mg.kind === 'notification_card') {
    const cardW = Math.min(safeW * 0.94, w * 0.86);
    const cardH = Math.round(clamp(h * 0.148, 96, 172));
    const cardX = safeLeftPx + (safeW - cardW) / 2;
    const cardY = topY + Math.max(8, (availH - cardH) * 0.24) + slideY;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.34)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 12;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 20);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.fill();
    ctx.restore();

    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 20);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = hexToRgba(primary, 0.45);
    ctx.stroke();

    const iconSize = Math.round(cardH * 0.5);
    const iconX = cardX + 18;
    const iconY = cardY + (cardH - iconSize) / 2;
    drawSleekBrandBadge(ctx, brand, imageCache, iconX, iconY, iconSize);

    const textX = iconX + iconSize + 16;
    const badgeText = (mg.statusBadge || scene.uiSimulation.badgeAfter || 'DELIVERED').toUpperCase();
    const badgePx = Math.max(11, Math.round(cardH * 0.125));
    ctx.font = `700 ${badgePx}px "Space Grotesk", sans-serif`;
    const badgeW = Math.min(cardW * 0.32, ctx.measureText(badgeText).width + 22);
    const badgeH = Math.round(badgePx * 1.9);
    const badgeX = cardX + cardW - badgeW - 16;
    const badgeY = cardY + 16;

    drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, badgeH / 2);
    ctx.fillStyle = hexToRgba(primary, 0.16);
    ctx.fill();
    ctx.fillStyle = '#047857';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + badgeH / 2 + 1);

    const sender = mg.senderName || scene.uiSimulation.senderName || brand.productName;
    const msg = mg.messagePreview || scene.uiSimulation.messagePreview || scene.kineticText.headline;
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    drawFittedSingleLine(
      ctx,
      sender,
      textX,
      cardY + 18,
      Math.max(80, badgeX - textX - 10),
      700,
      Math.max(14, Math.round(cardH * 0.165)),
      '"Space Grotesk", sans-serif'
    );

    const bodyLayout = layoutSafeLines(
      ctx,
      msg,
      cardX + cardW - textX - 18,
      500,
      Math.max(13, Math.round(cardH * 0.155)),
      '"Inter", sans-serif',
      2
    );
    ctx.fillStyle = '#334155';
    ctx.font = `500 ${bodyLayout.fontSize}px "Inter", sans-serif`;
    bodyLayout.lines.forEach((line, idx) => {
      ctx.fillText(line, textX, cardY + cardH * 0.48 + idx * bodyLayout.fontSize * 1.24);
    });
  } else {
    // Bold, high-contrast full-frame Higgsfield-style editorial poster typography
    // (ZERO cramped box borders, ZERO percentage gimmicks, ZERO debug labels, ZERO character clipping!)
    const posterMaxW = safeW * 0.94;
    const posterCenterX = safeLeftPx + safeW / 2;
    const bodyText = mg.highlightText || scene.kineticText.headline;
    const cleanEyebrow = stripForbiddenCanvasLabel(mg.highlightBadge).toUpperCase();
    const rawSub = stripForbiddenCanvasLabel(mg.subtitle);
    const showSub =
      rawSub.length > 0 &&
      rawSub.length <= 56 &&
      rawSub.toLowerCase() !== bodyText.trim().toLowerCase();

    const baseHeroSize = Math.round(
      Math.min(w, h) * (format.aspectRatio === '9:16' ? 0.082 : format.aspectRatio === '1:1' ? 0.07 : 0.064)
    );
    const bodyLayout = layoutSafeLines(
      ctx,
      bodyText,
      posterMaxW,
      800,
      baseHeroSize,
      getDisplayFontStack(brand.fontVibe),
      4
    );

    const eyebrowPx = Math.max(13, Math.round(w * 0.025));
    const subPx = Math.max(14, Math.round(w * 0.026));
    const lineH = Math.round(bodyLayout.fontSize * 1.12);
    const bodyBlockH = bodyLayout.lines.length * lineH;
    const accentRuleH = 4;
    const eyebrowBlockH = cleanEyebrow ? eyebrowPx + 18 : 0;
    const subBlockH = showSub ? subPx + 24 : 0;
    const totalPosterH = accentRuleH + 20 + eyebrowBlockH + bodyBlockH + subBlockH;
    const startY = topY + Math.max(10, (availH - totalPosterH) * 0.42) + slideY;

    // Minimal editorial accent bar above headline
    const ruleW = Math.round(Math.min(72, safeW * 0.16));
    drawRoundedRect(ctx, posterCenterX - ruleW / 2, startY, ruleW, accentRuleH, 2);
    ctx.fillStyle = primary;
    ctx.fill();

    let cursorY = startY + accentRuleH + 20;

    if (cleanEyebrow) {
      ctx.fillStyle = isLightStage ? brand.secondaryHex || '#0B3061' : accent;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      drawFittedSingleLine(
        ctx,
        cleanEyebrow,
        posterCenterX,
        cursorY,
        posterMaxW,
        700,
        eyebrowPx,
        '"Space Grotesk", sans-serif'
      );
      cursorY += eyebrowPx + 18;
    }

    ctx.fillStyle = isLightStage ? '#0A1128' : '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `800 ${bodyLayout.fontSize}px ${getDisplayFontStack(brand.fontVibe)}`;
    if (!isLightStage) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 6;
    }
    bodyLayout.lines.forEach((line, idx) => {
      ctx.fillText(line, posterCenterX, cursorY + idx * lineH);
    });
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    if (showSub) {
      const subLayout = layoutSafeLines(
        ctx,
        rawSub,
        posterMaxW * 0.9,
        600,
        subPx,
        '"Inter", sans-serif',
        2
      );
      ctx.fillStyle = isLightStage ? '#334155' : '#CBD5E1';
      ctx.font = `600 ${subLayout.fontSize}px "Inter", sans-serif`;
      const subStartY = cursorY + bodyBlockH + 20;
      subLayout.lines.forEach((sLine, sIdx) => {
        ctx.fillText(sLine, posterCenterX, subStartY + sIdx * subLayout.fontSize * 1.25);
      });
    }
  }

  ctx.restore();
}

function drawCenteredCinematicCaption(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  centerX: number,
  maxTextWidth: number,
  centerY: number,
  headline: string,
  scene: DirectorScene,
  resolved: ResolvedFrameScene,
  displayFont: string,
  aspectRatio: TrailerProject['format']['aspectRatio'],
  fps: number,
  isLightStage: boolean
): void {
  const arrival = oversizeArrival(resolved.localFrame, fps, 1.04);
  const basePx = Math.round(
    Math.min(w, h) * (aspectRatio === '9:16' ? 0.064 : aspectRatio === '1:1' ? 0.056 : 0.052) * (scene.kineticText.fontScale ?? 1)
  );
  const { lines, fontSize } = layoutSafeLines(ctx, headline, maxTextWidth * 0.94, 700, basePx, displayFont, 3);
  const lh = fontSize * 1.15;
  const totalH = lines.length * lh;
  const startY = centerY - totalH / 2 + arrival.yOffsetNorm * h;

  ctx.save();
  ctx.globalAlpha = arrival.opacity;
  ctx.font = `700 ${fontSize}px ${displayFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = isLightStage ? '#0F172A' : '#FFFFFF';
  if (!isLightStage) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 4;
  }
  lines.forEach((line, idx) => {
    ctx.fillText(line, centerX, startY + idx * lh);
  });
  ctx.restore();
}

/**
 * Master HUD & Hybrid Visual Layer Painter:
 * Guarantees ZERO blank dark frames on every frame from 0.0s onward, alternating
 * live Omni B-roll micro-cuts, code-rendered motion graphics (Flowchart, KPI Counter,
 * Split Problem/Solution, Highlight Box, Dynamic Notification Card), strictly feature-matched
 * UI screenshots, and Organic vs Product Closing CTAs.
 */
export function paintKineticTypographyOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: DirectorScene,
  resolved: ResolvedFrameScene,
  project: TrailerProject,
  imageCache: Map<string, HTMLImageElement>,
  videoCache?: Map<string, HTMLVideoElement>
): void {
  const { brand, format } = project;
  const aspectRatio = format.aspectRatio;
  const fps = format.fps;
  const safeZones = getSafeZoneMargins(aspectRatio);
  const safeLeftPx = Math.round(w * safeZones.leftNorm);
  const safeRightPx = Math.round(w * safeZones.rightNorm);
  const safeTopPx = Math.round(h * safeZones.topNorm);
  const safeBottomPx = Math.round(h * safeZones.bottomNorm);
  const centerX = (safeLeftPx + safeRightPx) / 2;
  const maxTextWidth = safeRightPx - safeLeftPx;
  const displayFont = getDisplayFontStack(brand.fontVibe);
  const cleanRoot = cleanPublicDomain(brand.publicDomain || brand.url, 'example.com');
  const speechOpts = {
    productName: brand.productName,
    spokenPronunciation: brand.spokenPronunciation,
  };
  const displayHeadline = buildCleanDisplayText(
    scene.displayText || scene.kineticText.headline,
    cleanRoot,
    speechOpts
  );

  ctx.clearRect(0, 0, w, h);

  const world = scene.visualWorld || 'editorial_color_typography';
  const isClosingCard = world === 'airy_light_brand_close' || scene.sceneType === 'earned_cta';

  // =========================================================================
  // CLOSING BEAT (Organic Comment CTA OR Direct Product Website/Trial CTA)
  // =========================================================================
  if (isClosingCard) {
    const useNavyClose = project.visualDirection === 'dark_tech_launch';
    const bgHex = useNavyClose ? brand.backgroundHex || '#0A1128' : '#FAF8F5';
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, w, h);

    const halo = ctx.createRadialGradient(
      centerX,
      h * 0.42,
      20,
      centerX,
      h * 0.42,
      Math.max(w, h) * 0.58
    );
    halo.addColorStop(
      0,
      useNavyClose ? hexToRgba(brand.primaryHex, 0.2) : hexToRgba(brand.primaryHex, 0.12)
    );
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);

    const arrival = oversizeArrival(resolved.localFrame, fps, 1.04);
    const logoSize = Math.round(Math.min(w, h) * 0.14);
    const logoY = h * 0.25;
    drawSleekBrandBadge(ctx, brand, imageCache, centerX - logoSize / 2, logoY, logoSize);

    const headPx = Math.round(Math.min(w, h) * (aspectRatio === '9:16' ? 0.056 : 0.05));
    const { lines, fontSize } = layoutSafeLines(
      ctx,
      displayHeadline,
      maxTextWidth * 0.94,
      800,
      headPx,
      displayFont,
      3
    );
    const lh = fontSize * 1.16;
    const startY = logoY + logoSize + Math.round(h * 0.04) + arrival.yOffsetNorm * h;

    ctx.save();
    ctx.globalAlpha = arrival.opacity;
    ctx.fillStyle = useNavyClose ? '#F8FAFC' : '#0A1128';
    ctx.font = `800 ${fontSize}px ${displayFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    lines.forEach((line, idx) => {
      ctx.fillText(line, centerX, startY + idx * lh);
    });

    const isOrganic = project.contentMode === 'organic_value_story';
    const kw = (project.organicCommentKeyword || 'SYSTEM').trim().toUpperCase();
    const pillLabel = isOrganic ? `Comment "${kw}" below` : `Start Free Trial · ${cleanRoot}`;
    const ctaFontPx = Math.max(18, Math.round(fontSize * 0.52));
    ctx.font = `700 ${ctaFontPx}px "Space Grotesk", sans-serif`;
    const pillW = Math.min(maxTextWidth * 0.92, ctx.measureText(pillLabel).width + 64);
    const pillH = Math.round(ctaFontPx * 2.15);
    const pillY = startY + lines.length * lh + Math.round(h * 0.038);

    drawRoundedRect(ctx, centerX - pillW / 2, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = isOrganic ? brand.primaryHex || '#10B981' : useNavyClose ? '#FFFFFF' : '#0A1128';
    ctx.fill();

    ctx.fillStyle = isOrganic ? '#04140F' : useNavyClose ? '#0A1128' : '#FFFFFF';
    ctx.textBaseline = 'middle';
    drawFittedSingleLine(
      ctx,
      pillLabel,
      centerX,
      pillY + pillH / 2 + 1,
      pillW - 28,
      700,
      ctaFontPx,
      '"Space Grotesk", sans-serif'
    );

    const closeSubtext = isOrganic
      ? `Free 1-Page Checklist · ${cleanRoot}`
      : '1-Month Free Trial · Starter Plan · Zero Upfront Cost';
    ctx.fillStyle = useNavyClose ? '#94A3B8' : '#475569';
    drawFittedSingleLine(
      ctx,
      closeSubtext,
      centerX,
      pillY + pillH + 26,
      maxTextWidth * 0.9,
      600,
      Math.max(13, Math.round(ctaFontPx * 0.68)),
      '"Inter", sans-serif'
    );
    ctx.restore();
    return;
  }

  // =========================================================================
  // STRICTLY MATCHED REAL UI SCREENSHOT SCENE (3D Bezel paints the screenshot!)
  // =========================================================================
  const matchedShot =
    scene.uiSimulation.type === 'floating_3d_screenshot'
      ? matchScreenshotByFeatureTag(
          brand.screenshots,
          scene.featureTag,
          `${scene.kineticText.headline} ${scene.narrationLine}`
        )
      : null;

  if (matchedShot) {
    drawCenteredCinematicCaption(
      ctx,
      w,
      h,
      centerX,
      maxTextWidth,
      h * (aspectRatio === '9:16' ? 0.175 : 0.155),
      displayHeadline,
      scene,
      resolved,
      displayFont,
      aspectRatio,
      fps,
      project.visualDirection === 'kinetic_collage'
    );
    return;
  }

  // =========================================================================
  // ALL HYBRID MICRO-CUT BEATS (0.0s ONWARD):
  // Full-bleed Omni Video / Nano Banana Photo / Animated Studio Backdrop
  // + Code-Rendered Motion Graphics (Flowchart / Live KPI / Split Cards / Highlight / Notification)
  // =========================================================================
  const { hasPhotoOrVideo } = paintFullBleedVisualLayer(
    ctx,
    w,
    h,
    scene,
    resolved,
    project,
    imageCache,
    videoCache
  );

  const isLightStage =
    !hasPhotoOrVideo && project.visualDirection === 'kinetic_collage' && scene.visualTag !== 'OMNI LIVE VIDEO';

  if (hasPhotoOrVideo) {
    const scrim = ctx.createLinearGradient(0, 0, 0, h);
    scrim.addColorStop(0, 'rgba(6, 10, 18, 0.24)');
    scrim.addColorStop(0.45, 'rgba(6, 10, 18, 0.36)');
    scrim.addColorStop(1, 'rgba(6, 10, 18, 0.64)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, w, h);
  }

  const normalizedMotionGraphic: MotionGraphicSpec | undefined =
    scene.motionGraphic
      ? {
          ...scene.motionGraphic,
          kind:
            scene.motionGraphic.kind === 'system_flowchart' ||
            scene.motionGraphic.kind === 'notification_card'
              ? scene.motionGraphic.kind
              : 'kinetic_highlight',
          highlightBadge: stripForbiddenCanvasLabel(scene.motionGraphic.highlightBadge),
          highlightText: scene.motionGraphic.highlightText || displayHeadline,
        }
      : scene.uiSimulation.type !== 'none' && scene.uiSimulation.type !== 'floating_3d_screenshot'
        ? {
            kind: 'notification_card',
            senderName: scene.uiSimulation.senderName || brand.productName,
            messagePreview: scene.uiSimulation.messagePreview || displayHeadline,
            statusBadge: scene.uiSimulation.badgeAfter || 'DELIVERED',
          }
        : !hasPhotoOrVideo
          ? {
              kind: 'kinetic_highlight',
              highlightBadge: '',
              highlightText: displayHeadline,
              subtitle: '',
            }
          : undefined;

  const effectiveMotionGraphic = normalizedMotionGraphic;

  const showMotionCard =
    Boolean(effectiveMotionGraphic) &&
    (!hasPhotoOrVideo || effectiveMotionGraphic?.kind !== 'kinetic_highlight');

  const isDuplicateHighlightHero =
    showMotionCard &&
    effectiveMotionGraphic?.kind === 'kinetic_highlight';

  if (!isDuplicateHighlightHero) {
    const captionCenterY = showMotionCard
      ? safeTopPx + (safeBottomPx - safeTopPx) * 0.17
      : h * 0.48;

    drawCenteredCinematicCaption(
      ctx,
      w,
      h,
      centerX,
      maxTextWidth,
      captionCenterY,
      displayHeadline,
      scene,
      resolved,
      displayFont,
      aspectRatio,
      fps,
      isLightStage
    );
  }

  if (showMotionCard && effectiveMotionGraphic) {
    const graphicTopY = isDuplicateHighlightHero
      ? safeTopPx + (safeBottomPx - safeTopPx) * 0.16
      : safeTopPx + (safeBottomPx - safeTopPx) * 0.36;
    drawCodeMotionGraphic(
      ctx,
      w,
      h,
      safeLeftPx,
      safeRightPx,
      graphicTopY,
      safeBottomPx - 8,
      effectiveMotionGraphic,
      scene,
      resolved,
      project,
      imageCache,
      isLightStage
    );
  }
}
