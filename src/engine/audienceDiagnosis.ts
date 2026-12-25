import type { AspectRatioPreset, DirectorScene, TargetDurationSec } from '../types/trailer';

export interface AudiencePersonaVerdict {
  id: string;
  persona: string;
  verdict: 'holds' | 'watch';
  reaction: string;
}

export interface AudienceDiagnosisFix {
  id: string;
  label: string;
  actionPrompt: string;
}

export interface AudienceDiagnosis {
  hookScorePct: number;
  dropOffSec: number;
  summaryLine: string;
  personas: AudiencePersonaVerdict[];
  topFixes: [AudienceDiagnosisFix, AudienceDiagnosisFix];
}

function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

/**
 * Generates a concise, deterministic 5-persona audience retention diagnosis
 * (hook %, estimated drop-off second, 5 distinct viewer verdicts, and top 2 clickable fixes).
 * Runs synchronously so the Director can always return immediate creative insight while the
 * Producer builds/renders asynchronously in the background.
 */
export function buildAudienceDiagnosis(params: {
  prompt: string;
  productName: string;
  audienceProfile?: string;
  scenes: DirectorScene[];
  durationSec: TargetDurationSec | number;
  aspectRatio?: AspectRatioPreset;
}): AudienceDiagnosis {
  const { prompt, productName, scenes, durationSec, aspectRatio = '9:16' } = params;
  const firstScene = scenes[0];
  const openingHeadline = (
    firstScene?.kineticText?.headline ||
    firstScene?.displayText ||
    prompt
  ).trim();
  const openingWords = countWords(openingHeadline);
  const openingDurSec = Number(firstScene?.durationSec ?? 2.2);

  // Score hook strength (0-100) from opening brevity, beat speed, curiosity/contrast phrasing
  let hookScore = 76;
  if (openingWords > 0 && openingWords <= 7) hookScore += 9;
  else if (openingWords > 12) hookScore -= 11;

  if (openingDurSec <= 2.3) hookScore += 6;
  else if (openingDurSec > 3.2) hookScore -= 9;

  if (/\?|why|stop|never|before|instead|fast|zero|every|without/i.test(`${prompt} ${openingHeadline}`)) {
    hookScore += 5;
  }
  if (durationSec >= 15 && durationSec <= 35) {
    hookScore += 3;
  } else if (durationSec > 60) {
    hookScore -= 6;
  }

  const hookScorePct = Math.max(48, Math.min(96, Math.round(hookScore)));

  // Estimate primary drop-off second where viewers lose visual momentum
  let elapsed = 0;
  let detectedDropOff = 0;
  for (let i = 0; i < scenes.length; i++) {
    const dur = Math.max(1.2, Number(scenes[i].durationSec ?? 2.2));
    if (i > 0 && (dur > 3.1 || countWords(scenes[i].displayText || '') > 11)) {
      detectedDropOff = elapsed + Math.min(1.6, dur * 0.55);
      break;
    }
    elapsed += dur;
  }
  if (detectedDropOff <= 0) {
    detectedDropOff = Math.min(Math.max(2.6, durationSec * 0.24), 7.4);
  }
  const dropOffSec = Number(detectedDropOff.toFixed(1));

  const hasLongBeat = scenes.some((s) => Number(s.durationSec ?? 2.2) > 3.0);
  const hasBrollOr3d = scenes.some(
    (s) =>
      s.renderMode === 'hybrid_layered' ||
      s.renderMode === 'generative_footage' ||
      s.visualWorld === 'full_bleed_broll'
  );
  const isVertical = aspectRatio === '9:16';

  const personas: AudiencePersonaVerdict[] = [
    {
      id: 'cold_scroller',
      persona: 'Cold Scroller',
      verdict: hookScorePct >= 80 ? 'holds' : 'watch',
      reaction:
        hookScorePct >= 80
          ? 'Stops thumb in frame 1 — crisp opener lands before 1.5s.'
          : 'Needs a sharper 5-word contrast hook in the first 1.5s.',
    },
    {
      id: 'busy_buyer',
      persona: 'Decision-Maker',
      verdict: durationSec <= 35 ? 'holds' : 'watch',
      reaction:
        durationSec <= 35
          ? `Tight ${durationSec}s runtime respects executive attention.`
          : `${durationSec}s cut risks losing busy buyers after ${dropOffSec}s.`,
    },
    {
      id: 'skeptical_eval',
      persona: 'Skeptical Buyer',
      verdict: hasBrollOr3d ? 'holds' : 'watch',
      reaction: hasBrollOr3d
        ? `Concrete ${productName} proof visuals build trust quickly.`
        : `Wants one real ${productName} proof screen before the CTA.`,
    },
    {
      id: 'daily_operator',
      persona: 'Team Operator',
      verdict: hasLongBeat ? 'watch' : 'holds',
      reaction: hasLongBeat
        ? `Mid-scene lingers near ${dropOffSec}s — tighten cut rhythm.`
        : 'Micro-cut pacing feels practical and directly relatable.',
    },
    {
      id: 'muted_mobile',
      persona: 'Sound-Off Mobile',
      verdict: isVertical && openingWords <= 9 ? 'holds' : 'watch',
      reaction:
        isVertical && openingWords <= 9
          ? '9:16 kinetic captions read cleanly without sound.'
          : 'Trim on-screen copy to 6–8 words per beat for muted scrollers.',
    },
  ];

  const fix1: AudienceDiagnosisFix =
    openingWords > 8 || hookScorePct < 84
      ? {
          id: 'fix-hook',
          label: 'Tighten Scene 1 hook to 5 words',
          actionPrompt: `Make Scene 1 punchier and faster with a bold 5-word curiosity hook for ${productName}`,
        }
      : {
          id: 'fix-zoom',
          label: 'Add faster zoom cut on Scene 2',
          actionPrompt: `Make Scene 2 faster and zoom tighter before ${dropOffSec}s to prevent drop-off`,
        };

  const fix2: AudienceDiagnosisFix = hasLongBeat
    ? {
        id: 'fix-pacing',
        label: `Trim pacing dip around ${dropOffSec}s`,
        actionPrompt: `Speed up middle scenes around ${dropOffSec}s into crisp 2.0s micro-cuts`,
      }
    : {
        id: 'fix-proof',
        label: 'Feature real UI proof earlier',
        actionPrompt: `Bring a clean ${productName} UI proof card into Scene 2 with high contrast`,
      };

  return {
    hookScorePct,
    dropOffSec,
    summaryLine: `${hookScorePct}% 3s hook hold · watch dip at ${dropOffSec}s`,
    personas,
    topFixes: [fix1, fix2],
  };
}
