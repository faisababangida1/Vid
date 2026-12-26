import { Router, type Request, type Response } from 'express';
import { buildAudienceDiagnosis } from '../../engine/audienceDiagnosis';
import {
  buildDeterministicFastPatches,
  type SparseScenePatch,
} from '../../engine/directorPatcher';
import { inferDirectorIntent } from '../../engine/intentRouter';
import type {
  AspectRatioPreset,
  ContentMode,
  DirectorScene,
  TargetDurationSec,
  VisualDirectionMode,
} from '../../types/trailer';
import {
  queryIsolatedTasteMemory,
  readVaultHierarchy,
  vaultSelectionToCompanyWorkspace,
} from '../adapters/vaultStoreAdapter';
import { generateStructuredFlashLite } from '../clients';
import { createIpRateLimiter } from '../security';

export function createDirectorChatRouter(): Router {
  const router = Router();
  const chatLimiter = createIpRateLimiter({
    maxRequests: 35,
    windowMs: 60_000,
    label: 'director-chat',
  });

  /**
   * Conversational Creative Director endpoint:
   * - Automatically loads the active Product's isolated Brand Vault + StyleBible + top-K M+/M- taste memory.
   * - Auto-routes casual voice/text prompts into concise 15-35s default Reels, aspectRatio, pacing, and renderMode.
   * - Returns a concise 5-persona audience diagnosis (hook %, drop-off second, top 2 fixes) while Producer runs async.
   * - Produces surgical SparseScenePatch[] edits so untouched scenes stay 100% intact.
   */
  router.post('/api/director-chat', chatLimiter, async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        message?: string;
        productId?: string;
        scenes?: DirectorScene[];
        durationSec?: TargetDurationSec;
        aspectRatio?: AspectRatioPreset;
        contentMode?: ContentMode;
        visualDirection?: VisualDirectionMode;
        defaults?: {
          durationSec?: TargetDurationSec;
          aspectRatio?: AspectRatioPreset;
          contentMode?: ContentMode;
          visualDirection?: VisualDirectionMode;
        };
        useProDirector?: boolean;
      };

      const message = String(body.message || '').trim().slice(0, 1400);
      if (!message) {
        res.status(400).json({ error: 'Please share a voice or text direction note.' });
        return;
      }

      const vault = readVaultHierarchy();
      const active = vaultSelectionToCompanyWorkspace(vault, body.productId);
      const scenes = Array.isArray(body.scenes) ? body.scenes : [];

      const plan = inferDirectorIntent(message, {
        durationSec: body.defaults?.durationSec || body.durationSec || 30,
        aspectRatio: body.defaults?.aspectRatio || body.aspectRatio || '9:16',
        contentMode: body.defaults?.contentMode || body.contentMode || 'product_showcase',
        visualDirection: body.defaults?.visualDirection || body.visualDirection || 'luxury_editorial',
      });

      // Conversational fast path: greetings & capability questions NEVER attach diagnosis cards or trigger renders
      if (plan.intentType === 'chat') {
        let chatReply = `Hey! I'm your Creative Director for ${active.product.name}. Ask me anything, or tell me the video you want to create (for example, "Make a 25s vertical launch reel for ${active.product.name}") and I'll direct and render it in the background.`;
        if (process.env.GEMINI_API_KEY?.trim()) {
          try {
            const llmChat = await generateStructuredFlashLite({
              useProDirector: Boolean(body.useProDirector),
              taskInstruction:
                'You are a friendly, concise Creative Director for a video studio. Reply in 1-2 short natural sentences. Do NOT start rendering or invent a film brief unless the user explicitly asked to create or edit a video.',
              contents: `ACTIVE PRODUCT: ${active.product.name} (${active.product.domain})\nUSER MESSAGE: "${message}"\nRespond in strict JSON: { "reply": string }`,
              responseSchema: {
                type: 'OBJECT',
                properties: {
                  reply: { type: 'STRING' },
                },
                required: ['reply'],
              },
            });
            const parsedChat = JSON.parse(llmChat.text) as { reply?: string };
            if (parsedChat?.reply?.trim()) {
              chatReply = parsedChat.reply.trim();
            }
          } catch {
            // Keep crisp deterministic greeting reply
          }
        }
        res.json({
          ok: true,
          action: 'chat',
          reply: chatReply,
          inferredPlan: plan,
          memoryApplied: [],
        });
        return;
      }

      const audienceDiagnosis = buildAudienceDiagnosis({
        prompt: message,
        productName: active.product.name,
        audienceProfile: active.product.audienceProfile,
        scenes,
        durationSec: plan.targetDurationSec,
        aspectRatio: plan.aspectRatio,
      });

      const memoryMatches = await queryIsolatedTasteMemory({
        vault,
        companyId: active.company.id,
        subBrandId: active.subBrand.id,
        productId: active.product.id,
        queryText: message,
        limit: 5,
      });

      if (plan.intentType === 'clarify') {
        res.json({
          ok: true,
          action: 'clarify',
          reply: `Got it for ${active.product.name}. Before I cut the timeline, two quick choices:\n1. ${plan.clarifyingQuestions[0]}\n2. ${plan.clarifyingQuestions[1]}`,
          clarifyingQuestions: plan.clarifyingQuestions,
          inferredPlan: plan,
          memoryApplied: memoryMatches.map((m) => ({ polarity: m.polarity, lesson: m.lesson })),
        });
        return;
      }

      // Fast deterministic surgical patch path (0ms latency, zero untouched-scene drift)
      if (plan.intentType === 'surgical_edit' && scenes.length > 0) {
        const fast = buildDeterministicFastPatches(
          message,
          scenes,
          active.product.assets.length
        );
        if (fast) {
          res.json({
            ok: true,
            action: 'patch_scenes',
            reply: `${fast.summary} Producer is updating the background cut while untouched scenes remain locked.`,
            patches: fast.patches,
            inferredPlan: plan,
            audienceDiagnosis,
            memoryApplied: memoryMatches.map((m) => ({ polarity: m.polarity, lesson: m.lesson })),
            suggestedMemory: {
              polarity: 'M+' as const,
              lesson: `${fast.summary} (${active.product.name})`,
            },
          });
          return;
        }
      }

      // LLM-assisted surgical patch or creative brief reply using the >=4,096-token static craft prefix
      if (process.env.GEMINI_API_KEY?.trim()) {
        try {
          const memoryBlock =
            memoryMatches.length > 0
              ? memoryMatches.map((m) => `[${m.polarity}] ${m.lesson}`).join('\n')
              : 'No prior product lessons yet.';

          const sceneSummary = scenes
            .slice(0, 20)
            .map(
              (s, i) =>
                `Scene ${i + 1}: "${s.kineticText?.headline || s.displayText || ''}" (${(s.durationSec ?? 2.2).toFixed(1)}s, mode=${s.renderMode || 'hybrid_layered'}, verb=${s.cameraVerb || 'dolly_push'})`
            )
            .join('\n');

          const volatileBrief = [
            `ACTIVE PRODUCT CONTEXT (STRICTLY ISOLATED — NEVER MIX OTHER BRANDS):`,
            `Company: ${active.company.name} | Sub-Brand: ${active.subBrand.name} | Product: ${active.product.name} (${active.product.domain})`,
            `Tagline: ${active.product.tagline}`,
            `Audience: ${active.product.audienceProfile}`,
            `StyleBible: lighting=${active.product.styleBible.lightingPreset}, fov=${active.product.styleBible.lensFovDeg}deg, pacing=${active.product.styleBible.cutPacingRule}`,
            `ISOLATED M+/M- TASTE MEMORY:\n${memoryBlock}`,
            `CURRENT TIMELINE (${scenes.length} beats):\n${sceneSummary}`,
            `USER MESSAGE: "${message}"`,
            `INFERRED PLAN: action=${plan.intentType}, duration=${plan.targetDurationSec}s, aspect=${plan.aspectRatio}, renderMode=${plan.dominantRenderMode}`,
            `Respond in strict JSON: { "reply": string (2 concise friendly sentences), "action": "patch_scenes" | "compile_film", "patches": SparseScenePatch[] (only include targeted sceneIndex edits when action is patch_scenes), "suggestedLesson": string (concise reusable preference for M+ memory) }`,
          ].join('\n\n');

          const llmRes = await generateStructuredFlashLite({
            useProDirector: Boolean(body.useProDirector),
            taskInstruction:
              'You are a calm, expert personal Creative Director. Return strict JSON only. Keep replies short, natural, and actionable.',
            contents: volatileBrief,
            responseSchema: {
              type: 'OBJECT',
              properties: {
                reply: { type: 'STRING' },
                action: { type: 'STRING', enum: ['patch_scenes', 'compile_film'] },
                patches: { type: 'ARRAY', items: { type: 'OBJECT' } },
                suggestedLesson: { type: 'STRING' },
              },
              required: ['reply', 'action'],
            },
          });

          const parsed = JSON.parse(llmRes.text) as {
            reply?: string;
            action?: 'patch_scenes' | 'compile_film';
            patches?: SparseScenePatch[];
            suggestedLesson?: string;
          };

          if (parsed?.reply) {
            const safePatches = Array.isArray(parsed.patches)
              ? parsed.patches.slice(0, 6)
              : [];
            const resolvedAction =
              parsed.action === 'patch_scenes' && safePatches.length > 0
                ? 'patch_scenes'
                : plan.intentType === 'create_film'
                  ? 'compile_film'
                  : 'patch_scenes';

            res.json({
              ok: true,
              action: resolvedAction,
              reply: parsed.reply,
              patches: safePatches,
              inferredPlan: plan,
              audienceDiagnosis,
              modelUsed: llmRes.modelUsed,
              memoryApplied: memoryMatches.map((m) => ({ polarity: m.polarity, lesson: m.lesson })),
              suggestedMemory: parsed.suggestedLesson
                ? { polarity: 'M+' as const, lesson: parsed.suggestedLesson }
                : undefined,
            });
            return;
          }
        } catch {
          // Graceful deterministic response below
        }
      }

      // Deterministic local fallback when GEMINI_API_KEY is unset or busy
      res.json({
        ok: true,
        action: plan.intentType === 'surgical_edit' ? 'patch_scenes' : 'compile_film',
        reply:
          plan.intentType === 'surgical_edit'
            ? `Updated the targeted beats for ${active.product.name} while Producer refreshes your preview in the background.`
            : `Producer is building your ${plan.targetDurationSec}s ${plan.aspectRatio} cut for ${active.product.name} in the background. Here is our 5-persona audience diagnosis right away.`,
        patches:
          plan.intentType === 'surgical_edit' && scenes.length > 0
            ? [{ sceneIndex: 0, headline: message.slice(0, 48) }]
            : [],
        inferredPlan: plan,
        audienceDiagnosis,
        memoryApplied: memoryMatches.map((m) => ({ polarity: m.polarity, lesson: m.lesson })),
        suggestedMemory: {
          polarity: 'M+' as const,
          lesson: `Prefer ${plan.dominantRenderMode} with ${plan.pacingLabel} for ${active.product.name}.`,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Director chat failed.',
      });
    }
  });

  return router;
}
