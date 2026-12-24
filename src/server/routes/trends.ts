import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { appendStyleBibleRule } from '../../engine/visualDirection';
import type { DistilledTrendStyle, TasteMemoryItem, VaultHierarchy } from '../../types/trailer';
import { createOptionalAuth0OrgMiddleware } from '../adapters/auth0OrgAdapter';
import {
  buildDistilledStyleFallback,
  dispatchE2bCloudRender,
  extractReferenceVideoInE2b,
} from '../adapters/e2bAdapter';
import {
  embedTasteText,
  readVaultHierarchy,
  sanitizeEntityId,
  syncVaultToYandexPostgres,
  vaultSelectionToCompanyWorkspace,
  writeVaultHierarchy,
} from '../adapters/vaultStoreAdapter';
import { discoverNicheTrendsWithNimble } from '../adapters/nimbleAdapter';
import { generateStructuredFlashLite } from '../clients';
import { createIpRateLimiter } from '../security';

export function createTrendsRouter(): Router {
  const router = Router();
  const trendLimiter = createIpRateLimiter({
    maxRequests: 25,
    windowMs: 60_000,
    label: 'trends',
  });
  const optionalAuth = createOptionalAuth0OrgMiddleware();

  /**
   * Discovers trending public TikTok, Instagram Reels, and YouTube Shorts hooks
   * for the active Product's niche via Nimble (or niche benchmarks when unset).
   */
  router.post('/api/trends/discover', trendLimiter, async (req: Request, res: Response) => {
    try {
      const { productId, nicheOverride } = (req.body || {}) as {
        productId?: string;
        nicheOverride?: string;
      };
      const vault = readVaultHierarchy();
      const active = vaultSelectionToCompanyWorkspace(vault, productId);
      const niche = String(nicheOverride || active.company.industry || active.product.tagline).slice(
        0,
        140
      );

      const discovered = await discoverNicheTrendsWithNimble({
        niche,
        productName: active.product.name,
        audience: active.product.audienceProfile,
      });

      res.json({
        ok: true,
        provider: discovered.provider,
        productId: active.product.id,
        niche,
        items: discovered.items,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to discover niche trends.',
      });
    }
  });

  /**
   * Runs SSRF-validated E2B sandbox extraction (`yt-dlp` + `ffmpeg` cut pacing, silence drops,
   * 4x4 keyframe strip) and uses Gemini Flash-Lite to distill a reusable StyleBible & M+/M- rules.
   */
  router.post('/api/trends/analyze', trendLimiter, optionalAuth, async (req: Request, res: Response) => {
    try {
      const { url, hookHint, productId, saveToStyleBible } = (req.body || {}) as {
        url?: string;
        hookHint?: string;
        productId?: string;
        saveToStyleBible?: boolean;
      };
      if (!url || typeof url !== 'string') {
        res.status(400).json({ error: 'Public reference video URL is required.' });
        return;
      }

      let extraction;
      try {
        extraction = await extractReferenceVideoInE2b(url);
      } catch (ssrfErr) {
        res.status(422).json({
          error: ssrfErr instanceof Error ? ssrfErr.message : 'Reference URL was blocked for safety.',
        });
        return;
      }

      const vault = readVaultHierarchy();
      const active = vaultSelectionToCompanyWorkspace(vault, productId);
      let distilled: DistilledTrendStyle = buildDistilledStyleFallback(extraction, hookHint);

      // Distill reusable StyleBible rules with Gemini Flash-Lite when GEMINI_API_KEY is available
      if (process.env.GEMINI_API_KEY?.trim()) {
        try {
          const llmPrompt = [
            `Distill a reusable short-form video StyleBible from this extracted reference:`,
            `- Platform: ${extraction.platform}`,
            `- Reference URL: ${extraction.sourceUrl}`,
            `- Measured avgCutSec: ${extraction.avgCutSec}s`,
            `- Measured silenceDropMs: ${extraction.silenceDropMs}ms`,
            `- Hook hint: ${hookHint || 'N/A'}`,
            `- Active Product: ${active.product.name} (${active.product.tagline})`,
            `- Audience: ${active.product.audienceProfile}`,
            `Return strict JSON with keys: hookFormula (string), retentionRules (array of 3 objects { polarity: "M+"|"M-", rule: string }).`,
          ].join('\n');

          const llmOut = await generateStructuredFlashLite({
            taskInstruction:
              'You are a viral short-form editor. Output concise, actionable JSON retention rules. Never invent unverifiable product claims.',
            contents: llmPrompt,
            responseSchema: {
              type: 'OBJECT',
              properties: {
                hookFormula: { type: 'STRING' },
                retentionRules: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      polarity: { type: 'STRING', enum: ['M+', 'M-'] },
                      rule: { type: 'STRING' },
                    },
                    required: ['polarity', 'rule'],
                  },
                },
              },
              required: ['hookFormula', 'retentionRules'],
            },
          });

          const parsed = JSON.parse(llmOut.text) as {
            hookFormula?: string;
            retentionRules?: Array<{ polarity?: 'M+' | 'M-'; rule?: string }>;
          };

          if (parsed) {
            distilled = {
              ...distilled,
              hookFormula: String(parsed.hookFormula || distilled.hookFormula).slice(0, 240),
              retentionRules:
                Array.isArray(parsed.retentionRules) && parsed.retentionRules.length > 0
                  ? parsed.retentionRules
                      .slice(0, 4)
                      .map((r) => ({
                        polarity: r.polarity === 'M-' ? ('M-' as const) : ('M+' as const),
                        rule: String(r.rule || '').trim().slice(0, 240),
                      }))
                      .filter((r) => Boolean(r.rule))
                  : distilled.retentionRules,
            };
          }
        } catch {
          // Keep clean fallback distilled style
        }
      }

      let updatedVault: VaultHierarchy | undefined;
      if (saveToStyleBible) {
        let nextStyle = {
          ...active.product.styleBible,
          cutPacingRule: `${Math.max(1.2, distilled.avgCutSec - 0.3).toFixed(1)}s–${(distilled.avgCutSec + 0.4).toFixed(1)}s micro-cuts · 10-frame median moves · 1.06→1.0 landings`,
          silenceDropMs: distilled.silenceDropMs,
          lightingPreset: distilled.recommendedLighting,
          lensFovDeg: distilled.recommendedFov,
        };
        const newMemories: TasteMemoryItem[] = [];
        for (const r of distilled.retentionRules) {
          nextStyle = appendStyleBibleRule(nextStyle, r.polarity, r.rule);
          const { vector } = await embedTasteText(r.rule);
          newMemories.push({
            id: sanitizeEntityId(`mem-${crypto.randomBytes(5).toString('hex')}`, 'mem'),
            companyId: active.company.id,
            subBrandId: active.subBrand.id,
            productId: active.product.id,
            polarity: r.polarity,
            lesson: r.rule,
            source: 'trend_radar',
            embedding: vector,
            createdAt: new Date().toISOString(),
          });
        }

        updatedVault = writeVaultHierarchy({
          ...vault,
          products: vault.products.map((p) =>
            p.id === active.product.id
              ? { ...p, styleBible: nextStyle, updatedAt: new Date().toISOString() }
              : p
          ),
          tasteMemory: [...newMemories, ...vault.tasteMemory].slice(0, 200),
        });
        void syncVaultToYandexPostgres(updatedVault);
      }

      res.json({
        ok: true,
        extraction,
        distilled,
        savedToVault: Boolean(saveToStyleBible),
        vault: updatedVault,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to analyze reference video.',
      });
    }
  });

  /**
   * Phone-safe E2B cloud render offload endpoint (multi-layer FFmpeg compositing or headless Blender 3D).
   */
  router.post('/api/cloud-render', trendLimiter, optionalAuth, async (req: Request, res: Response) => {
    try {
      const { mode, width, height, fps, sceneCount } = (req.body || {}) as {
        mode?: 'ffmpeg_composite' | 'blender_3d';
        width?: number;
        height?: number;
        fps?: number;
        sceneCount?: number;
      };
      const result = await dispatchE2bCloudRender({
        mode: mode === 'blender_3d' ? 'blender_3d' : 'ffmpeg_composite',
        width: Math.max(360, Math.min(1920, Number(width) || 1080)),
        height: Math.max(360, Math.min(1920, Number(height) || 1920)),
        fps: Number(fps) === 60 ? 60 : 30,
        sceneCount: Math.max(1, Math.min(60, Number(sceneCount) || 13)),
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to dispatch cloud render.',
      });
    }
  });

  return router;
}
