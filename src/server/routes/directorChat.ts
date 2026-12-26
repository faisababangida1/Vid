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
  DIRECTOR_VOICE_PRESETS,
  getDirectorVoicePreset,
  normalizeDirectorVoiceId,
  resolveRequestedVoiceFromMessage,
} from '../../utils/directorVoices';
import {
  queryIsolatedTasteMemory,
  readVaultHierarchy,
  vaultSelectionToCompanyWorkspace,
} from '../adapters/vaultStoreAdapter';
import {
  formatGeminiApiError,
  generateConversationalDirectorReply,
  generateStructuredFlashLite,
  type DirectorChatHistoryTurn,
} from '../clients';
import { createIpRateLimiter } from '../security';

function buildPromptDrivenScenes(params: {
  prompt: string;
  exactDurationSec: number;
  renderMode: 'code_motion' | 'generative_footage' | 'hybrid_layered';
  wantsNarration: boolean;
  productName: string;
  domain: string;
}): DirectorScene[] {
  const { prompt, exactDurationSec, renderMode, wantsNarration, productName, domain } = params;
  const quotedMatch = /["“]([^"”]{2,80})["”]/.exec(prompt);
  const cleanHeadline = quotedMatch
    ? quotedMatch[1].trim()
    : prompt
        .replace(/^(please\s+)?(make|create|build|generate|render|shoot|film)\s+(me\s+)?(a\s+)?(\d+(?:\.\d+)?\s*(s|sec|secs|second|seconds|min|minute)\s*)?(vertical|horizontal|square|9:16|16:9|1:1|short|quick|test|video|clip|reel|promo|ad|title\s+card|motion\s+graphic|with|of|for|about|\s)+/i, '')
        .replace(/^(saying|showing|reading|titled|with\s+text|text)\s+/i, '')
        .trim()
        .slice(0, 56) || productName || 'New Video';

  // Exact duration: single beat for <= 6s clips (so a 2s test = 2.0s video!), balanced beats for longer videos
  const beatCount =
    exactDurationSec <= 6
      ? 1
      : exactDurationSec <= 15
        ? Math.max(2, Math.round(exactDurationSec / 3.5))
        : Math.max(3, Math.min(12, Math.round(exactDurationSec / 2.5)));

  const baseBeatSec = Number((exactDurationSec / beatCount).toFixed(2));
  const out: DirectorScene[] = [];
  let cursor = 0;

  for (let i = 0; i < beatCount; i++) {
    const isLast = i === beatCount - 1;
    const isFirst = i === 0;
    const durationSec = isLast
      ? Math.max(0.5, Number((exactDurationSec - cursor).toFixed(2)))
      : Math.max(0.5, baseBeatSec);

    const headline =
      beatCount === 1
        ? cleanHeadline
        : isFirst
          ? cleanHeadline
          : isLast && domain
            ? domain
            : `${cleanHeadline.slice(0, 32)} · Beat ${i + 1}`;

    const scene: DirectorScene = {
      id: `sc-${Date.now()}-${i}`,
      startBeat: Math.round(cursor * 2),
      durationBeats: Math.max(1, Math.round(durationSec * 2)),
      startTimeSec: Number(cursor.toFixed(2)),
      durationSec,
      sceneType:
        renderMode === 'generative_footage'
          ? 'cold_open_tension'
          : 'kinetic_statement',
      visualWorld: renderMode === 'code_motion' ? 'dark_3d_glass' : 'full_bleed_broll',
      renderMode,
      transitionIn: 'hard_beat_cut',
      shaderPreset: 'fluted_glass',
      cameraVerb: isFirst ? 'dolly_push' : 'breathe_hold',
      lightingPreset: 'studio_softbox_left',
      cameraRig: {
        startZoom: isFirst ? 1.0 : 1.02,
        endZoom: isFirst ? 1.06 : 1.04,
        startPanX: 0,
        endPanX: 0,
        startPanY: 0,
        endPanY: 0,
        rotateX: 0,
        rotateY: 0,
        focusBlur: 0,
      },
      brollPrompt:
        renderMode === 'code_motion'
          ? undefined
          : `Cinematic photorealistic shot matching: ${prompt.slice(0, 260)}. Natural lighting, zero on-screen text.`,
      uiSimulation: {
        type: 'none',
        title: headline,
        subtitle: '',
      },
      cursorPath: {
        enabled: false,
        startX: 0.5,
        startY: 0.65,
        controlX: 0.5,
        controlY: 0.55,
        endX: 0.5,
        endY: 0.5,
        clickBeatOffset: 0.5,
      },
      kineticText: {
        headline,
        sublabel: beatCount === 1 ? '' : isLast && domain ? domain : '',
        style: 'scale_down_fade',
      },
      displayText: headline,
      narrationLine: wantsNarration ? headline : '',
      spokenText: wantsNarration ? headline : '',
      sfxTriggers: [],
    };
    out.push(scene);
    cursor += durationSec;
  }

  return out;
}

export function createDirectorChatRouter(): Router {
  const router = Router();
  const chatLimiter = createIpRateLimiter({
    maxRequests: 35,
    windowMs: 60_000,
    label: 'director-chat',
  });

  /**
   * Conversational Creative Director endpoint:
   * - Respects blank-slate first-time users (zero hardcoded Nguru OS leakage).
   * - Parses exact requested durations (e.g. 2s test = 2.0s single scene).
   * - Routes graphics/UI to code_motion + E2B FFmpeg, realistic clips to Gemini Omni Flash, or hybrid.
   * - Returns surgical SparseScenePatch[] edits without modifying unmentioned scenes.
   */
  router.post('/api/director-chat', chatLimiter, async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        message?: string;
        productId?: string;
        activeVoice?: string;
        history?: DirectorChatHistoryTurn[];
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
      const hasSavedBrand = Boolean(active.product.name.trim() || active.company.name.trim());
      const brandLabel = active.product.name.trim() || active.company.name.trim() || 'Blank Slate';
      const brandDomain = active.product.domain.trim();
      const scenes = Array.isArray(body.scenes) ? body.scenes : [];
      const history = Array.isArray(body.history) ? body.history.slice(-12) : [];

      const plan = inferDirectorIntent(message, {
        durationSec: body.defaults?.durationSec || body.durationSec || 30,
        aspectRatio: body.defaults?.aspectRatio || body.aspectRatio || '9:16',
        contentMode: body.defaults?.contentMode || body.contentMode || 'product_showcase',
        visualDirection: body.defaults?.visualDirection || body.visualDirection || 'luxury_editorial',
      });

      // Live Conversational Director: ALL non-video messages (greetings, brainstorming, questions, voice changes)
      // go straight to live gemini-3.5-flash-lite with chat history + active Brand Vault context.
      if (plan.intentType === 'chat') {
        const currentVoiceId = normalizeDirectorVoiceId(body.activeVoice);
        const requestedVoiceId = resolveRequestedVoiceFromMessage(message, currentVoiceId);
        const activeVoicePreset = getDirectorVoicePreset(requestedVoiceId || currentVoiceId);
        const availableVoiceList = DIRECTOR_VOICE_PRESETS.map(
          (v) => `${v.label} (${v.id})`
        ).join(', ');

        const brandContextLines = hasSavedBrand
          ? [
              `Active Brand Vault:`,
              `- Company: ${active.company.name || '(unset)'}`,
              `- Product: ${active.product.name || '(unset)'}${brandDomain ? ` (${brandDomain})` : ''}`,
              active.product.tagline ? `- Tagline: ${active.product.tagline}` : '',
              active.product.audienceProfile ? `- Audience: ${active.product.audienceProfile}` : '',
            ].filter(Boolean)
          : [
              'Active Brand Vault: Blank slate (no company or product saved yet). Do NOT invent a brand name; invite the user to describe any video or save their brand info in Brand Vault if helpful.',
            ];

        const voiceDirective = requestedVoiceId
          ? `VOICE SWITCH APPLIED: The user asked to change your voice, and the studio just switched your active voice to "${activeVoicePreset.label}" (${activeVoicePreset.id}). Confirm the switch naturally in your reply so they hear the new voice right away.`
          : `Current studio voice: ${activeVoicePreset.label}. Available voices: ${availableVoiceList}.`;

        const systemInstruction = [
          'You are the personal Creative Director inside PulseCut Studio — warm, sharp, collaborative, and conversational.',
          'Reply naturally in 1 to 3 concise sentences tailored to what the user actually said. Never use stiff canned scripts or robotic boilerplate.',
          'Capabilities you can collaborate on: brainstorming hooks & concepts, compiling exact-duration videos (from 2s title tests up to 120s stories), routing graphics/UI to Code Motion + E2B Cloud FFmpeg or realistic footage to Gemini Omni Flash, making surgical scene edits, and switching your speaking voice.',
          'Do NOT claim you started rendering a video during a casual chat, question, brainstorm, or voice change.',
          ...brandContextLines,
          voiceDirective,
        ].join('\n');

        try {
          const llmChat = await generateConversationalDirectorReply({
            systemInstruction,
            message,
            history,
          });
          res.json({
            ok: true,
            action: 'chat',
            reply: llmChat.reply,
            switchedVoice: requestedVoiceId || undefined,
            modelUsed: llmChat.modelUsed,
            inferredPlan: plan,
            memoryApplied: [],
          });
          return;
        } catch (err: unknown) {
          const msg = formatGeminiApiError(err, 'Live Gemini conversational reply failed.');
          const status = !process.env.GEMINI_API_KEY?.trim() ? 503 : 502;
          res.status(status).json({
            ok: false,
            error: msg,
          });
          return;
        }
      }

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
          reply: `Got it! Before I build the timeline, two quick choices:\n1. ${plan.clarifyingQuestions[0]}\n2. ${plan.clarifyingQuestions[1]}`,
          clarifyingQuestions: plan.clarifyingQuestions,
          inferredPlan: plan,
          memoryApplied: memoryMatches.map((m) => ({ polarity: m.polarity, lesson: m.lesson })),
        });
        return;
      }

      // Surgical edit path: ONLY touch scenes explicitly targeted by the user!
      if (plan.intentType === 'surgical_edit' && scenes.length > 0) {
        const fast = buildDeterministicFastPatches(
          message,
          scenes,
          active.product.assets.length
        );
        if (fast && fast.patches.length > 0) {
          const audienceDiagnosis = buildAudienceDiagnosis({
            prompt: message,
            productName: brandLabel,
            audienceProfile: active.product.audienceProfile,
            scenes,
            durationSec: plan.exactDurationSec,
            aspectRatio: plan.aspectRatio,
          });
          res.json({
            ok: true,
            action: 'patch_scenes',
            reply: `${fast.summary} Untouched scenes remain locked.`,
            patches: fast.patches,
            inferredPlan: plan,
            audienceDiagnosis,
            memoryApplied: memoryMatches.map((m) => ({ polarity: m.polarity, lesson: m.lesson })),
            suggestedMemory: active.product.name.trim()
              ? { polarity: 'M+' as const, lesson: `${fast.summary} (${brandLabel})` }
              : undefined,
          });
          return;
        }
      }

      // Fresh compilation path matching user's exact duration & routed engine
      const compiledFallbackScenes = buildPromptDrivenScenes({
        prompt: message,
        exactDurationSec: plan.exactDurationSec,
        renderMode: plan.dominantRenderMode,
        wantsNarration: plan.wantsNarration,
        productName: active.product.name.trim(),
        domain: brandDomain,
      });

      const audienceDiagnosis =
        plan.exactDurationSec >= 10
          ? buildAudienceDiagnosis({
              prompt: message,
              productName: brandLabel,
              audienceProfile: active.product.audienceProfile,
              scenes: compiledFallbackScenes,
              durationSec: plan.exactDurationSec,
              aspectRatio: plan.aspectRatio,
            })
          : undefined;

      const engineLabel =
        plan.recommendedEngine === 'gemini_omni_flash'
          ? 'Gemini Omni Flash (gemini-omni-1.2-flash)'
          : plan.recommendedEngine === 'hybrid'
            ? 'Hybrid (Omni Flash + Code Motion)'
            : 'Code Motion + E2B Cloud FFmpeg';

      // LLM-assisted brief & exact-duration scene check when GEMINI_API_KEY is available
      if (process.env.GEMINI_API_KEY?.trim()) {
        try {
          const memoryBlock =
            memoryMatches.length > 0
              ? memoryMatches.map((m) => `[${m.polarity}] ${m.lesson}`).join('\n')
              : 'No prior brand taste rules yet.';

          const sceneSummary = scenes
            .slice(0, 20)
            .map(
              (s, i) =>
                `Scene ${i + 1}: "${s.kineticText?.headline || s.displayText || ''}" (${(s.durationSec ?? 2.0).toFixed(1)}s, mode=${s.renderMode || 'code_motion'})`
            )
            .join('\n');

          const volatileBrief = [
            `ACTIVE BRAND CONTEXT (may be blank for new users — never invent unrelated brands):`,
            `Brand: ${brandLabel}${brandDomain ? ` (${brandDomain})` : ''}`,
            active.product.tagline ? `Tagline: ${active.product.tagline}` : '',
            active.product.audienceProfile ? `Audience: ${active.product.audienceProfile}` : '',
            `ISOLATED M+/M- TASTE MEMORY:\n${memoryBlock}`,
            `CURRENT TIMELINE (${scenes.length} beats):\n${sceneSummary || '(empty blank slate)'}`,
            `USER MESSAGE: "${message}"`,
            `ROUTED PLAN: action=${plan.intentType}, exactDuration=${plan.exactDurationSec}s, aspect=${plan.aspectRatio}, engine=${engineLabel}, wantsNarration=${plan.wantsNarration}`,
            `STRICT RULES: If action is surgical_edit, only include patches for the exact sceneIndex(es) the user mentioned — NEVER touch other scenes. Keep reply to 1-2 short natural sentences naming the exact duration (${plan.exactDurationSec}s) and engine (${engineLabel}).`,
            `Respond in strict JSON: { "reply": string, "action": "patch_scenes" | "compile_film", "patches": SparseScenePatch[], "headline": string, "suggestedLesson": string }`,
          ]
            .filter(Boolean)
            .join('\n\n');

          const llmRes = await generateStructuredFlashLite({
            useProDirector: Boolean(body.useProDirector),
            taskInstruction:
              'You are a calm, expert personal Creative Director. Return strict JSON only. Never invent unrelated demo brands.',
            contents: volatileBrief,
            responseSchema: {
              type: 'OBJECT',
              properties: {
                reply: { type: 'STRING' },
                action: { type: 'STRING', enum: ['patch_scenes', 'compile_film'] },
                patches: { type: 'ARRAY', items: { type: 'OBJECT' } },
                headline: { type: 'STRING' },
                suggestedLesson: { type: 'STRING' },
              },
              required: ['reply', 'action'],
            },
          });

          const parsed = JSON.parse(llmRes.text) as {
            reply?: string;
            action?: 'patch_scenes' | 'compile_film';
            patches?: SparseScenePatch[];
            headline?: string;
            suggestedLesson?: string;
          };

          if (parsed?.reply) {
            const safePatches = Array.isArray(parsed.patches)
              ? parsed.patches
                  .filter((p) => Number.isInteger(Number(p?.sceneIndex)) && Number(p.sceneIndex) >= 0 && Number(p.sceneIndex) < scenes.length)
                  .slice(0, 6)
              : [];

            const resolvedAction =
              parsed.action === 'patch_scenes' && safePatches.length > 0 && scenes.length > 0
                ? 'patch_scenes'
                : 'compile_film';

            const finalScenes =
              resolvedAction === 'compile_film' && parsed.headline?.trim() && compiledFallbackScenes.length === 1
                ? compiledFallbackScenes.map((s) => ({
                    ...s,
                    kineticText: { ...s.kineticText, headline: parsed.headline!.trim().slice(0, 72) },
                    displayText: parsed.headline!.trim().slice(0, 72),
                    narrationLine: plan.wantsNarration ? parsed.headline!.trim().slice(0, 120) : '',
                    spokenText: plan.wantsNarration ? parsed.headline!.trim().slice(0, 120) : '',
                  }))
                : compiledFallbackScenes;

            res.json({
              ok: true,
              action: resolvedAction,
              reply: parsed.reply,
              patches: resolvedAction === 'patch_scenes' ? safePatches : [],
              compiledScenes: resolvedAction === 'compile_film' ? finalScenes : undefined,
              inferredPlan: plan,
              audienceDiagnosis,
              modelUsed: llmRes.modelUsed,
              memoryApplied: memoryMatches.map((m) => ({ polarity: m.polarity, lesson: m.lesson })),
              suggestedMemory:
                parsed.suggestedLesson && active.product.name.trim()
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
        action: 'compile_film',
        reply: `Building your ${plan.exactDurationSec}s ${plan.aspectRatio} cut via ${engineLabel}${plan.wantsNarration ? ' with narration' : ' (no narration)'}.`,
        patches: [],
        compiledScenes: compiledFallbackScenes,
        inferredPlan: plan,
        audienceDiagnosis,
        memoryApplied: memoryMatches.map((m) => ({ polarity: m.polarity, lesson: m.lesson })),
        suggestedMemory: active.product.name.trim()
          ? {
              polarity: 'M+' as const,
              lesson: `Prefer ${plan.dominantRenderMode} with ${plan.pacingLabel} for ${brandLabel}.`,
            }
          : undefined,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Director chat failed.',
      });
    }
  });

  return router;
}
