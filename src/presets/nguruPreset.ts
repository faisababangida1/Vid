import type {
  CompanyWorkspace,
  StoryArcPreset,
  StrategistConceptCard,
  TrailerProject,
} from '../types/trailer';
import { runGeometryAndCausalityGate } from '../engine/geometryGate';
import { applyVisualDirectionToScenes } from '../engine/visualDirection';
import {
  buildMicroCutTimelineForSettings,
  workspaceToBrandProfile,
} from '../engine/workspaceStore';

/**
 * Workspace #1 Preset: NGURU EDTECH LTD / Nguru OS
 * All company-specific product truths, pronunciation, pain points, 4 connected workflows,
 * forbidden claims, and default Organic vs Product CTAs live strictly inside this workspace profile.
 */
export const NGURU_WORKSPACE_PRESET: CompanyWorkspace = {
  id: 'ws-nguru-edtech',
  companyName: 'NGURU EDTECH LTD',
  productName: 'Nguru OS',
  spokenPronunciation: 'En-goo-roo',
  domain: 'nguru.org',
  url: 'https://nguru.org',
  tagline:
    'Automated fee reminders, tracked parent broadcasts, Teacher Portal care alerts & Snap-to-Exam-Paper, and strict exam clearance.',
  primaryHex: '#10B981',
  secondaryHex: '#0B3061',
  accentHex: '#38BDF8',
  backgroundHex: '#0A1128',
  fontVibe: 'geometric_sans',
  audienceProfile: 'Nigerian and West African private nursery, primary, and secondary school proprietors, bursars, and teachers',
  visualCastingAndSetting:
    'Authentic Nigerian and West African private school proprietors, bursars, teachers, and pupils in smart school uniforms inside realistic modern Nigerian school offices and classrooms with warm natural daylight. Strictly forbid generic Western or European actors and forbid literal visual errors: school broadcasts must show a Nigerian school administrator sending a WhatsApp or SMS update on a smartphone to parents, never a radio station, microphone, or mixing console.',
  corePainPoints: [
    'Paper fee slips folded into school bags never reach fathers before salary Friday',
    'Printed circulars vanish while noisy WhatsApp chats bury critical school notices',
    'Teachers stay up past 11 PM rewriting handwritten exam questions for one typist',
    'Unclear fee ledgers create awkward exam-week confrontation at the school gate',
  ],
  connectedFeaturesList: [
    {
      id: 'feat-fee-ledger',
      tag: 'fee_ledger_reminders',
      title: 'Automated Fee Ledger & Reminders',
      summary:
        'Tracks live balances and sends scheduled personalized SMS and WhatsApp fee reminders with delivery proof.',
    },
    {
      id: 'feat-broadcasts',
      tag: 'tracked_broadcasts',
      title: 'Tracked School Broadcasts',
      summary:
        'Sends direct tracked broadcasts by school, section, or class to replace lost paper circulars.',
    },
    {
      id: 'feat-teacher-portal',
      tag: 'teacher_portal_exam_snap',
      title: 'Teacher Portal Care Alerts & Snap-to-Exam',
      summary:
        '1-tap admin-approved student absence/behavior care alerts plus Snap-to-Exam-Paper digitizing handwritten exam questions on any phone.',
    },
    {
      id: 'feat-exam-clearance',
      tag: 'strict_exam_clearance',
      title: 'Ledger-Linked Exam Clearance',
      summary:
        'Prints exam papers strictly for 100% cleared pupils straight from the live fee ledger.',
    },
  ],
  realBenefits: [
    'Balances settle on time without awkward phone calls',
    'Parents receive caring updates with verified delivery proof',
    'Teachers finish exam paper formatting in seconds instead of late nights',
    'Calm predictable mornings backed by a Starter 1-Month Free Trial',
  ],
  forbiddenClaims: [
    'report cards',
    'typing results',
    'grading',
    'gradebook',
    'score entry',
    'automated grading',
  ],
  logoUrl: '',
  taggedUIScreenshots: [],
  defaultCTAs: {
    organicCommentCta:
      'Comment "SYSTEM" and we will send you our 1-page Term Fee Recovery Checklist, or test the full automated system free for 30 days at nguru.org.',
    commentKeyword: 'SYSTEM',
    directProductCta:
      'Start your 1-month free trial on the Starter plan at nguru.org so next term fees settle before exam week, with zero upfront cost.',
  },
  updatedAt: '2026-12-15T00:00:00.000Z',
};

export const INITIAL_BRAND = workspaceToBrandProfile(NGURU_WORKSPACE_PRESET);

const initialMicroCutScenes = buildMicroCutTimelineForSettings(NGURU_WORKSPACE_PRESET, {
  targetDurationSec: 30,
  contentMode: 'product_showcase',
  narrativeScope: 'full_connected_system',
  hookFramework: 'behind_the_scenes',
  visualDirection: 'luxury_editorial',
  organicCommentKeyword: NGURU_WORKSPACE_PRESET.defaultCTAs.commentKeyword,
});

const styledInitialScenes = applyVisualDirectionToScenes(
  initialMicroCutScenes,
  'luxury_editorial',
  INITIAL_BRAND,
  124
);
const initialAudit = runGeometryAndCausalityGate(styledInitialScenes, INITIAL_BRAND, '9:16', 124);

export const NGURU_OS_PROJECT: TrailerProject = {
  id: 'nguru-os-hybrid-v4',
  activeWorkspaceId: NGURU_WORKSPACE_PRESET.id,
  contentMode: 'product_showcase',
  narrativeScope: 'full_connected_system',
  hookFramework: 'behind_the_scenes',
  organicCommentKeyword: NGURU_WORKSPACE_PRESET.defaultCTAs.commentKeyword,
  storySlug: 'connected-school-os',
  brand: initialAudit.adjustedBrand,
  format: {
    aspectRatio: '9:16',
    fps: 60,
    bpm: 124,
    storyArc: 'problem_to_relief',
  },
  visualDirection: 'luxury_editorial',
  veoBrollClipCount: 1,
  useStudioMusic: true,
  voiceEngine: 'gemini_tts',
  targetDurationSec: 30,
  voiceVibe: 'warm_storyteller',
  creativePrompt: INITIAL_BRAND.deepContext,
  voiceName: 'Kore',
  musicVolume: 0.54,
  sfxVolume: 0.82,
  voiceVolume: 0.96,
  voiceoverClips: {},
  brollVideos: {},
  editorialProps: {},
  scenes: initialAudit.scenes,
  geometryAuditSummary: initialAudit.summary,
};

export const CREATIVE_QUICK_TEMPLATES: Array<{
  id: StoryArcPreset;
  label: string;
  description: string;
  buildPrompt: (productName: string, workspace?: CompanyWorkspace) => string;
}> = [
  {
    id: 'problem_to_relief',
    label: 'Full Connected System',
    description: 'Core operational bottleneck to connected product pillars and calm measurable outcomes.',
    buildPrompt: (name, ws) => {
      const pain = ws?.corePainPoints?.[0] || 'daily manual bottlenecks draining team time';
      const pillars =
        ws?.connectedFeaturesList?.map((f) => f.title).join(', ') || 'connected core workflows';
      return `Direct a crisp micro-cut hybrid film showing how ${pain} ends when ${name} connects ${pillars} into one verified system.`;
    },
  },
  {
    id: 'single_feature_reveal',
    label: 'Single Pain Deep Dive',
    description: 'Zoom deeply into one vivid bottleneck and reveal the exact 3-second workflow fix.',
    buildPrompt: (name, ws) => {
      const pain = ws?.corePainPoints?.[2] || ws?.corePainPoints?.[0] || 'late-night manual rework';
      const feat = ws?.connectedFeaturesList?.[2]?.title || ws?.connectedFeaturesList?.[0]?.title || 'the core workflow';
      return `Zoom deeply into one pain point (${pain}) and show how ${name} solves it cleanly through ${feat}.`;
    },
  },
  {
    id: 'before_vs_after',
    label: 'Before vs After Split',
    description: 'Side-by-side manual friction contrasted against live automated proof.',
    buildPrompt: (name, ws) => {
      const pain = ws?.corePainPoints?.[1] || 'scattered manual updates';
      const benefit = ws?.realBenefits?.[0] || 'instant verified clarity';
      return `Contrast ${pain} against ${name} delivering ${benefit} with rapid 2-second visual cuts and clean split cards.`;
    },
  },
  {
    id: 'founder_vision',
    label: 'Organic Playbook Story',
    description: '80% pure audience tactics & empathy, soft brand mention at the end, comment CTA.',
    buildPrompt: (name, ws) => {
      const audience = ws?.audienceProfile || 'modern operators';
      const pain = ws?.corePainPoints?.[0] || 'silent weekly operational leaks';
      return `Tell an organic value story for ${audience} exposing ${pain}, sharing 3 practical steps they can use today, with only a light mention of ${name} near the end.`;
    },
  },
];

export const DEFAULT_NGURU_STRATEGIST_CONCEPTS: StrategistConceptCard[] = [
  {
    id: 'concept-organic-fee-playbook',
    mixCategory: 'empathy_60',
    mixBadge: 'Organic Value · Mistake Callout',
    audienceDoor: 'Proprietors & Bursars · Organic Playbook',
    title: '3 Reasons Monday Fee Circulars Never Get Paid by Friday',
    hookLine: 'Stop sending paper fee slips home in backpacks — here is why fathers never see them.',
    emotionalAngle:
      '85% pure actionable school-operations value (why paper slips fail + 3 practical collection habits), soft mention of Nguru OS at the end, and a Comment "GUIDE" CTA.',
    visualDirection: 'luxury_editorial',
    contentMode: 'organic_value_story',
    hookFramework: 'mistake_callout',
    creativePrompt:
      'Organic Story / Value Mode (45s): Give school proprietors 3 immediately actionable tactics to fix Friday fee-collection gaps without awkward gate confrontations, softly mention Nguru OS in the final 15%, and close with Comment "GUIDE" below.',
    blueprint: {
      title: '3 Reasons Monday Fee Circulars Never Get Paid by Friday',
      mixCategory: 'empathy_60',
      audienceDoor: 'Proprietors & Bursars · Organic Playbook',
      hookLine: 'Stop trusting folded paper fee slips',
      emotionalAngle: 'Pure practical value first, soft brand mention last, high save/comment rate.',
      visualDirection: 'luxury_editorial',
      contentMode: 'organic_value_story',
      narrativeScope: 'single_pain_deep_dive',
      hookFramework: 'mistake_callout',
      targetDurationSec: 45,
      scenes: [
        {
          sceneNumber: 1,
          beatRole: 'mirror',
          durationSec: 2.0,
          visualTag: 'OMNI LIVE VIDEO',
          headline: 'Stop trusting folded paper fee slips',
          displayText: 'Stop trusting folded paper fee slips',
          narrationLine: 'Stop trusting paper fee slips that vanish inside backpacks by Monday afternoon.',
          spokenText: 'Stop trusting paper fee slips that vanish inside backpacks by Monday afternoon.',
          soundCue: 'paper_rustle',
          visualNote: 'Live B-roll cut of pupil tucking a folded circular into a canvas school bag.',
        },
        {
          sceneNumber: 2,
          beatRole: 'weight',
          durationSec: 2.2,
          visualTag: 'EDITORIAL MOTION',
          headline: 'Step 1: Message the decision-maker directly',
          displayText: 'Step 1: Message the decision-maker directly',
          narrationLine: 'First, send balances directly to the paying parent instead of hoping a child remembers.',
          spokenText: 'First, send balances directly to the paying parent instead of hoping a child remembers.',
          soundCue: 'whoosh',
          visualNote: 'Clean Problem vs Solution split card contrasting paper slip vs direct delivery.',
        },
        {
          sceneNumber: 3,
          beatRole: 'relief',
          durationSec: 2.2,
          visualTag: 'EDITORIAL MOTION',
          headline: 'Step 2: Track real delivery proof',
          displayText: 'Step 2: Track real delivery proof',
          narrationLine: 'Second, log delivery timestamps so your front desk knows who actually saw the notice.',
          spokenText: 'Second, log delivery timestamps so your front desk knows who actually saw the notice.',
          soundCue: 'notification_ping',
          visualNote: 'Live KPI counter rolling to 100% delivery proof.',
        },
        {
          sceneNumber: 4,
          beatRole: 'relief',
          durationSec: 2.4,
          visualTag: 'REAL PHONE UI',
          featureTag: 'fee_ledger_reminders',
          headline: 'Automate the whole loop with Nguru OS',
          displayText: 'Automate the whole loop with Nguru OS',
          narrationLine: 'Nguru OS automates scheduled WhatsApp reminders and exam clearance in one calm flow.',
          spokenText: 'Ngoo-roo O S automates scheduled WhatsApp reminders and exam clearance in one calm flow.',
          soundCue: 'soft_click',
          visualNote: 'Connected system flowchart or matched Fee Ledger screenshot.',
        },
        {
          sceneNumber: 5,
          beatRole: 'identity',
          durationSec: 3.4,
          visualTag: 'EDITORIAL MOTION',
          headline: 'Comment "GUIDE" for the checklist',
          displayText: 'Comment "GUIDE" for the checklist',
          narrationLine: 'Comment GUIDE below for our free school operations checklist, and follow for part two.',
          spokenText: 'Comment GUIDE below for our free school operations checklist, and follow for part two.',
          soundCue: 'chime',
          visualNote: 'Clean closing card with Comment "GUIDE" badge and subtle nguru.org.',
        },
      ],
    },
  },
  {
    id: 'concept-connected-system-60',
    mixCategory: 'awe_25',
    mixBadge: 'Product Showcase · Full System',
    audienceDoor: 'School Owners · Full Connected System',
    title: 'How 4 Connected School Workflows Eliminate Chaos',
    hookLine: 'One broken workflow leaks fees, loses notices, and keeps teachers up until midnight.',
    emotionalAngle:
      'Direct Product Showcase walking cleanly through all 4 connected Nguru OS pillars and the Starter 1-Month Free Trial.',
    visualDirection: 'kinetic_collage',
    contentMode: 'product_showcase',
    hookFramework: 'hidden_cost_reveal',
    creativePrompt:
      'Product Showcase Mode (60s, Full Connected System): Show how Nguru OS connects automated fee reminders with delivery proof, tracked broadcasts, Teacher Portal care alerts & Snap-to-Exam-Paper, and strict ledger-linked exam clearance, closing with the Starter 1-Month Free Trial at nguru.org.',
    blueprint: {
      title: 'How 4 Connected School Workflows Eliminate Chaos',
      mixCategory: 'awe_25',
      audienceDoor: 'School Owners · Full Connected System',
      hookLine: 'Four disconnected headaches. One calm OS.',
      emotionalAngle: 'Shows the full connected flowchart and concrete outcomes for every stakeholder.',
      visualDirection: 'kinetic_collage',
      contentMode: 'product_showcase',
      narrativeScope: 'full_connected_system',
      hookFramework: 'hidden_cost_reveal',
      targetDurationSec: 60,
      scenes: [
        {
          sceneNumber: 1,
          beatRole: 'mirror',
          durationSec: 2.1,
          visualTag: 'OMNI LIVE VIDEO',
          headline: 'Four disconnected headaches. One calm OS.',
          displayText: 'Four disconnected headaches. One calm OS.',
          narrationLine: 'Lost circulars, overdue balances, and midnight exam typing all come from disconnected tools.',
          spokenText: 'Lost circulars, overdue balances, and midnight exam typing all come from disconnected tools.',
          soundCue: 'bass_drop',
          visualNote: 'Fast live B-roll cut of bustling school desk at morning rush.',
        },
        {
          sceneNumber: 2,
          beatRole: 'relief',
          durationSec: 2.3,
          visualTag: 'EDITORIAL MOTION',
          headline: 'Four pillars connected in real time',
          displayText: 'Four pillars connected in real time',
          narrationLine: 'Nguru OS links fee reminders, broadcasts, Teacher Portal, and exam clearance together.',
          spokenText: 'Ngoo-roo O S links fee reminders, broadcasts, Teacher Portal, and exam clearance together.',
          soundCue: 'whoosh',
          visualNote: 'Animated 4-node System Flowchart showing pulsing connections between pillars.',
        },
        {
          sceneNumber: 3,
          beatRole: 'relief',
          durationSec: 2.2,
          visualTag: 'REAL PHONE UI',
          featureTag: 'teacher_portal_exam_snap',
          headline: 'Snap handwritten exam papers in seconds',
          displayText: 'Snap handwritten exam papers in seconds',
          narrationLine: 'Teachers log care alerts for 1-tap approval and snap handwritten exam papers cleanly on any phone.',
          spokenText: 'Teachers log care alerts for one-tap approval and snap handwritten exam papers cleanly on any phone.',
          soundCue: 'camera_shutter',
          visualNote: 'Teacher Portal screenshot or clean frosted workflow card.',
        },
        {
          sceneNumber: 4,
          beatRole: 'relief',
          durationSec: 2.2,
          visualTag: 'OMNI LIVE VIDEO',
          featureTag: 'strict_exam_clearance',
          headline: 'Strict ledger-linked exam printing',
          displayText: 'Strict ledger-linked exam printing',
          narrationLine: 'Exam papers print strictly for cleared pupils while parents stay updated automatically.',
          spokenText: 'Exam papers print strictly for cleared pupils while parents stay updated automatically.',
          soundCue: 'chime',
          visualNote: 'Relieved school proprietor reviewing calm morning dashboard.',
        },
        {
          sceneNumber: 5,
          beatRole: 'identity',
          durationSec: 3.4,
          visualTag: 'EDITORIAL MOTION',
          headline: 'Starter 1-Month Free Trial',
          displayText: 'Starter 1-Month Free Trial',
          narrationLine: 'Start your Starter one-month free trial of Nguru OS at nguru.org today.',
          spokenText: 'Start your Starter one-month free trial of Ngoo-roo O S at Ngoo-roo dot org today.',
          soundCue: 'chime',
          visualNote: 'Crisp closing frame with Nguru logo and nguru.org.',
        },
      ],
    },
  },
  {
    id: 'concept-contrarian-circulars',
    mixCategory: 'contrarian_15',
    mixBadge: 'Contrarian Take · Single Pain',
    audienceDoor: 'School Leaders · Communication Fix',
    title: 'Why Printing 500 Circulars Hurts Parent Trust',
    hookLine: 'Printing more paper notices will never make parents read them.',
    emotionalAngle:
      'Sharp contrarian take contrasting lost paper notices and noisy group chats against tracked broadcasts.',
    visualDirection: 'dark_tech_launch',
    contentMode: 'organic_value_story',
    hookFramework: 'contrarian_take',
    creativePrompt:
      'Contrarian Take (30s): Challenge the habit of printing 500 paper circulars every term, contrast noisy chats against direct tracked section/class broadcasts, and close cleanly.',
    blueprint: {
      title: 'Why Printing 500 Circulars Hurts Parent Trust',
      mixCategory: 'contrarian_15',
      audienceDoor: 'School Leaders · Communication Fix',
      hookLine: 'More paper circulars will not fix parent silence',
      emotionalAngle: 'Contrarian opening hook with crisp split-screen proof.',
      visualDirection: 'dark_tech_launch',
      contentMode: 'organic_value_story',
      narrativeScope: 'single_pain_deep_dive',
      hookFramework: 'contrarian_take',
      targetDurationSec: 30,
      scenes: [
        {
          sceneNumber: 1,
          beatRole: 'mirror',
          durationSec: 2.0,
          visualTag: 'OMNI LIVE VIDEO',
          headline: 'Paper circulars vanish before dinner',
          displayText: 'Paper circulars vanish before dinner',
          narrationLine: 'Stop printing five hundred paper circulars that half your parents never open.',
          spokenText: 'Stop printing five hundred paper circulars that half your parents never open.',
          soundCue: 'paper_rustle',
          visualNote: 'Live cut of crumpled circular inside a school bag.',
        },
        {
          sceneNumber: 2,
          beatRole: 'weight',
          durationSec: 2.2,
          visualTag: 'EDITORIAL MOTION',
          headline: 'Noisy chats bury key dates',
          displayText: 'Noisy chats bury key dates',
          narrationLine: 'Group chats bury resumption dates in minutes while your front desk answers repeat calls.',
          spokenText: 'Group chats bury resumption dates in minutes while your front desk answers repeat calls.',
          soundCue: 'whoosh',
          visualNote: 'Split card comparing noisy chat vs direct tracked broadcast.',
        },
        {
          sceneNumber: 3,
          beatRole: 'relief',
          durationSec: 2.3,
          visualTag: 'REAL PHONE UI',
          featureTag: 'tracked_broadcasts',
          headline: 'Direct tracked broadcasts by class',
          displayText: 'Direct tracked broadcasts by class',
          narrationLine: 'Switch to direct tracked broadcasts by school, section, or class with instant delivery proof.',
          spokenText: 'Switch to direct tracked broadcasts by school, section, or class with instant delivery proof.',
          soundCue: 'notification_ping',
          visualNote: 'Tracked Broadcast notification card or matched screenshot.',
        },
        {
          sceneNumber: 4,
          beatRole: 'identity',
          durationSec: 3.4,
          visualTag: 'EDITORIAL MOTION',
          headline: 'Comment "SYSTEM" for our template',
          displayText: 'Comment "SYSTEM" for our template',
          narrationLine: 'Comment SYSTEM below for our parent communication template, or try Nguru OS free for 30 days at nguru.org.',
          spokenText: 'Comment SYSTEM below for our parent communication template, or try En-goo-roo Oh-Ess free for 30 days at En-goo-roo dot org.',
          soundCue: 'chime',
          visualNote: 'Clean closing card with Comment "SYSTEM" CTA.',
        },
      ],
    },
  },
  {
    id: 'concept-teacher-exam-relief',
    mixCategory: 'empathy_60',
    mixBadge: 'Product Ad · Exam Week Relief',
    audienceDoor: 'Principals & Teachers · Exam Prep',
    title: 'How Teachers Turn Handwritten Notes Into Print-Ready Exams in Seconds',
    hookLine: 'Why are your best teachers still typing exam papers at 11 PM?',
    emotionalAngle:
      'Relatable late-night teacher exhaustion turning into calm relief with snap-to-digital AI Exam Prep and a 1-month free Starter trial.',
    visualDirection: 'luxury_editorial',
    contentMode: 'product_showcase',
    hookFramework: 'before_after_transformation',
    creativePrompt:
      'Product Ad (45s): Show a Nigerian school teacher overwhelmed by handwritten exam questions at night, then reveal Nguru OS AI Exam Prep turning a snapped notebook page into print-ready tests in seconds, closing with a 1-month free Starter trial at nguru.org.',
    blueprint: {
      title: 'How Teachers Turn Handwritten Notes Into Print-Ready Exams in Seconds',
      mixCategory: 'empathy_60',
      audienceDoor: 'Principals & Teachers · Exam Prep',
      hookLine: 'Why are teachers still typing exams at midnight?',
      emotionalAngle: 'From Sunday-night exam fatigue to instant print-ready tests.',
      visualDirection: 'luxury_editorial',
      contentMode: 'product_showcase',
      narrativeScope: 'single_pain_deep_dive',
      hookFramework: 'before_after_transformation',
      targetDurationSec: 45,
      scenes: [
        {
          sceneNumber: 1,
          beatRole: 'mirror',
          durationSec: 2.0,
          visualTag: 'OMNI LIVE VIDEO',
          headline: 'Sunday 11 PM, still typing exams',
          displayText: 'Sunday 11 PM, still typing exams',
          narrationLine: 'It is Sunday night and your teachers are still squinting at handwritten exam notes.',
          spokenText: 'It is Sunday night and your teachers are still squinting at handwritten exam notes.',
          soundCue: 'whoosh',
          visualNote: 'Tired Nigerian teacher writing exam questions under a warm desk lamp.',
        },
        {
          sceneNumber: 2,
          beatRole: 'weight',
          durationSec: 2.2,
          visualTag: 'EDITORIAL MOTION',
          headline: 'Hours lost before Monday bell',
          displayText: 'Hours lost before Monday bell',
          narrationLine: 'Formatting paper tests by hand drains the energy your teachers need in the classroom.',
          spokenText: 'Formatting paper tests by hand drains the energy your teachers need in the classroom.',
          soundCue: 'whoosh',
          visualNote: 'Bold editorial poster highlighting lost teacher prep hours.',
        },
        {
          sceneNumber: 3,
          beatRole: 'relief',
          durationSec: 2.3,
          visualTag: 'REAL PHONE UI',
          featureTag: 'teacher_ai_exam_prep',
          headline: 'Snap a page, get print-ready tests',
          displayText: 'Snap a page, get print-ready tests',
          narrationLine: 'With Nguru OS, snap a handwritten notebook page and generate clean print-ready exam papers in seconds.',
          spokenText: 'With En-goo-roo Oh-Ess, snap a handwritten notebook page and generate clean print-ready exam papers in seconds.',
          soundCue: 'notification_ping',
          visualNote: 'AI Exam Prep UI showcase.',
        },
        {
          sceneNumber: 4,
          beatRole: 'identity',
          durationSec: 3.4,
          visualTag: 'EDITORIAL MOTION',
          headline: 'Start your 1-month free trial at nguru.org',
          displayText: 'Start your 1-month free trial at nguru.org',
          narrationLine: 'Start your 1-month free trial on the Starter plan at nguru.org with zero upfront cost.',
          spokenText: 'Start your 1-month free trial on the Starter plan at En-goo-roo dot org with zero upfront cost.',
          soundCue: 'chime',
          visualNote: 'Clean closing brand card with 1-month free trial offer.',
        },
      ],
    },
  },
];
