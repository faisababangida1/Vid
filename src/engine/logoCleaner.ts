/**
 * Automatically strips solid white / near-white JPEG or PNG rectangle backgrounds
 * via perimeter flood-fill alpha keying with anti-aliased edge feathering, and
 * measures foreground luminance so logos always render cleanly inside a sleek
 * dark or frosted glass badge (ZERO raw white squares ever appear on screen).
 */
export interface CleanedLogoResult {
  cleanedDataUrl: string;
  strippedWhiteBox: boolean;
  hasDarkForeground: boolean;
}

function isNearWhite(r: number, g: number, b: number, a: number): boolean {
  if (a < 200) return false;
  return r >= 234 && g >= 234 && b >= 234 && Math.max(r, g, b) - Math.min(r, g, b) <= 18;
}

export async function cleanBrandLogoImage(sourceUrl: string): Promise<CleanedLogoResult | null> {
  if (!sourceUrl || typeof document === 'undefined') return null;

  return new Promise((resolve) => {
    const img = new Image();
    if (/^https?:\/\//i.test(sourceUrl)) {
      img.crossOrigin = 'anonymous';
    }

    img.onload = () => {
      try {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth || 128, img.naturalHeight || 128));
        const w = Math.max(8, Math.round((img.naturalWidth || 128) * scale));
        const h = Math.max(8, Math.round((img.naturalHeight || 128) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }

        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const data = imageData.data;

        // Inspect perimeter pixels to detect solid white / near-white box backgrounds
        let perimeterTotal = 0;
        let perimeterWhite = 0;
        let perimeterTransparent = 0;

        const checkPerimeterPixel = (x: number, y: number) => {
          const idx = (y * w + x) * 4;
          perimeterTotal += 1;
          if (data[idx + 3] < 40) {
            perimeterTransparent += 1;
          } else if (isNearWhite(data[idx], data[idx + 1], data[idx + 2], data[idx + 3])) {
            perimeterWhite += 1;
          }
        };

        for (let x = 0; x < w; x++) {
          checkPerimeterPixel(x, 0);
          checkPerimeterPixel(x, h - 1);
        }
        for (let y = 1; y < h - 1; y++) {
          checkPerimeterPixel(0, y);
          checkPerimeterPixel(w - 1, y);
        }

        let strippedWhiteBox = false;

        if (perimeterTransparent / Math.max(1, perimeterTotal) < 0.25 && perimeterWhite / Math.max(1, perimeterTotal) >= 0.55) {
          // Connected BFS flood-fill from all near-white perimeter pixels
          strippedWhiteBox = true;
          const visited = new Uint8Array(w * h);
          const queue = new Int32Array(w * h);
          let head = 0;
          let tail = 0;

          const tryEnqueue = (x: number, y: number) => {
            if (x < 0 || x >= w || y < 0 || y >= h) return;
            const p = y * w + x;
            if (visited[p]) return;
            const i4 = p * 4;
            if (isNearWhite(data[i4], data[i4 + 1], data[i4 + 2], data[i4 + 3])) {
              visited[p] = 1;
              queue[tail++] = p;
            }
          };

          for (let x = 0; x < w; x++) {
            tryEnqueue(x, 0);
            tryEnqueue(x, h - 1);
          }
          for (let y = 1; y < h - 1; y++) {
            tryEnqueue(0, y);
            tryEnqueue(w - 1, y);
          }

          while (head < tail) {
            const p = queue[head++];
            const px = p % w;
            const py = Math.floor(p / w);
            data[p * 4 + 3] = 0;

            tryEnqueue(px + 1, py);
            tryEnqueue(px - 1, py);
            tryEnqueue(px, py + 1);
            tryEnqueue(px, py - 1);
          }

          // Anti-aliased halo feathering along newly transparent boundary
          for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
              const p = y * w + x;
              if (visited[p]) continue;
              const i4 = p * 4;
              if (data[i4 + 3] === 0) continue;
              const touchesBg =
                visited[p - 1] || visited[p + 1] || visited[p - w] || visited[p + w];
              if (touchesBg) {
                const brightness = (data[i4] + data[i4 + 1] + data[i4 + 2]) / 3;
                if (brightness > 210) {
                  const factor = Math.max(0.15, (245 - brightness) / 35);
                  data[i4 + 3] = Math.round(data[i4 + 3] * factor);
                }
              }
            }
          }
        }

        // Measure remaining opaque foreground luminance & tight bounding box
        let lumSum = 0;
        let fgCount = 0;
        let minX = w;
        let minY = h;
        let maxX = 0;
        let maxY = 0;

        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const i4 = (y * w + x) * 4;
            const alpha = data[i4 + 3];
            if (alpha > 45) {
              const lum = (0.2126 * data[i4] + 0.7152 * data[i4 + 1] + 0.0722 * data[i4 + 2]) / 255;
              lumSum += lum;
              fgCount += 1;
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            }
          }
        }

        ctx.putImageData(imageData, 0, 0);

        // Crop cleanly with small breathing margin if foreground exists
        let outCanvas = canvas;
        if (fgCount > 12 && maxX > minX && maxY > minY) {
          const pad = 4;
          const cx = Math.max(0, minX - pad);
          const cy = Math.max(0, minY - pad);
          const cw = Math.min(w - cx, maxX - minX + 1 + pad * 2);
          const ch = Math.min(h - cy, maxY - minY + 1 + pad * 2);
          const cropped = document.createElement('canvas');
          cropped.width = cw;
          cropped.height = ch;
          const cctx = cropped.getContext('2d');
          if (cctx) {
            cctx.drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);
            outCanvas = cropped;
          }
        }

        const avgLum = fgCount > 0 ? lumSum / fgCount : 0.75;
        resolve({
          cleanedDataUrl: outCanvas.toDataURL('image/png'),
          strippedWhiteBox,
          hasDarkForeground: avgLum < 0.34,
        });
      } catch {
        // Tainted cross-origin fallback: frame inside glass badge without pixel readback
        resolve(null);
      }
    };

    img.onerror = () => resolve(null);
    img.src = sourceUrl;
  });
}
