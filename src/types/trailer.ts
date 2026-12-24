export type AspectRatioPreset = '9:16' | '16:9' | '1:1';

export type TargetDurationSec = 30 | 45 | 60 | 90 | 120;

export type ContentMode = 'organic_value_story' | 'product_showcase';

export type NarrativeScope = 'full_connected_system' | 'single_pain_deep_dive';

export type ViralHookFramework =
  | 'mistake_callout'
  | 'hidden_cost_reveal'
  | 'behind_the_scenes'
  | 'contrarian_take'
  | 'step_by_step_tactic'
  | 'before_after_transformation';

export type VisualDirectionMode =
  | 'luxury_editorial'
  | 'kinetic_collage'
  | 'dark_tech_launch';

export type SceneVisualWorld =
  | 'editorial_color_typography'
  | 'white_collage_metaphor'
  | 'full_bleed_broll'
  | 'light_mode_ui'
  | 'dark_3d_glass'
  | 'airy_light_brand_close';

export type EditorialVectorIconType =
  | 'clock'
  | 'receipts'
  | 'ledger'
  | 'alert'
  | 'check'
  | 'spark'
  | 'none';

export type VoiceEngineType = 'gemini_tts' | 'elevenlabs';

export type VoiceVibePreset =
  | 'confident_founder'
  | 'warm_storyteller'
  | 'crisp_tech_launch';

export type StoryArcPreset =
  | 'problem_to_relief'
  | 'before_vs_after'
  | 'single_feature_reveal'
  | 'founder_vision';

export type FontVibe = 'geometric_sans' | 'editorial_serif' | 'technical_mono';

export type SceneType =
  | 'cold_open_tension'
  | 'kinetic_statement'
  | 'shader_reveal'
  | 'ui_3d_showcase'
  | 'interactive_demo'
  | 'stat_roll'
  | 'before_after_split'
  | 'earned_cta';

export type ShaderPreset =
  | 'dark_aurora'
  | 'fluted_glass'
  | 'paper_grain'
  | 'god_rays'
  | 'swirl'
  | 'mesh_gradient'
  | 'simplex_noise';

export type TransitionType =
  | 'hard_beat_cut'
  | 'match_scale'
  | 'whip_pan';

export type UiSimulationType =
  | 'none'
  | 'live_ledger_counter'
  | 'whatsapp_alert_pop'
  | 'status_badge_flip'
  | 'ocr_handwriting_scan'
  | 'approval_tap_flow'
  | 'floating_3d_screenshot';

export type MotionGraphicKind =
  | 'system_flowchart'
  | 'live_kpi_counter'
  | 'problem_vs_solution'
  | 'kinetic_highlight'
  | 'notification_card';

export interface MotionGraphicSpec {
  kind: MotionGraphicKind;
  title?: string;
  subtitle?: string;
  /** Nodes for animated system_flowchart showing how product pillars connect */
  nodes?: string[];
  /** Live counting KPI fields */
  metricStart?: number;
  metricValue?: number;
  metricPrefix?: string;
  metricSuffix?: string;
  metricLabel?: string;
  /** Split-screen Problem vs Solution cards */
  problemTitle?: string;
  problemItems?: string[];
  solutionTitle?: string;
  solutionItems?: string[];
  /** Glowing kinetic highlight callout */
  highlightText?: string;
  highlightBadge?: string;
  /** Notification card fields */
  senderName?: string;
  messagePreview?: string;
  statusBadge?: string;
}

export type KineticRevealStyle =
  | 'scale_down_fade'
  | 'line_slide_mask'
  | 'center_pop';

export type SfxTriggerType =
  | 'whoosh'
  | 'soft_click'
  | 'chime'
  | 'bass_drop'
  | 'scan_hum'
  | 'paper_rustle'
  | 'camera_shutter'
  | 'notification_ping';

export type HybridVisualTag = 'OMNI LIVE VIDEO' | 'REAL PHONE UI' | 'EDITORIAL MOTION';

export type StudioVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export interface WordTimestamp {
  word: string;
  startMs: number;
  endMs: number;
}

export interface ZoomTargetSpec {
  enabled: boolean;
  /** Normalized horizontal focus point inside device screen (0.15 - 0.85) */
  x: number;
  /** Normalized vertical focus point inside device screen (0.15 - 0.85) */
  y: number;
  /** Camera detail magnification factor (1.15 - 1.55) */
  zoom: number;
  /** Short 2-4 word callout pill shown during detail push */
  calloutLabel?: string;
}

export interface UploadedScreenshot {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  /** Explicit feature pillar tag so the renderer ONLY displays this screenshot when narrating the matching feature */
  featureTag?: string;
}

export interface WorkspaceFeaturePillar {
  id: string;
  tag: string;
  title: string;
  summary: string;
}

export interface WorkspaceDefaultCTAs {
  organicCommentCta: string;
  commentKeyword: string;
  directProductCta: string;
}

export type ShutterAnglePreset = 0 | 180 | 240;

export type LensFovPreset = 84 | 47 | 29;

export type DirectionalLightingPreset =
  | 'studio_softbox_left'
  | 'golden_rim_right'
  | 'top_editorial_key'
  | 'low_dramatic_under'
  | 'backlit_halo_bloom'
  | 'balanced_daylight_fill';

export const CAMERA_VERBS = [
  'dolly_push',
  'dolly_pull',
  'whip_zoom',
  'orbit_drift',
  'orbit_arc_left',
  'orbit_arc_right',
  'pedestal_reveal',
  'pedestal_drop',
  'handheld_micro_drift',
  'truck_left',
  'truck_right',
  'tilt_up_hero',
  'tilt_down_detail',
  'dutch_tension',
  'rack_focus_snap',
  'crash_zoom_in',
  'macro_ui_lock',
  'parallax_glide',
  'over_shoulder_lean',
  'crane_rise',
  'static_lockoff',
  'breathe_hold',
] as const;

export type CameraVerb = (typeof CAMERA_VERBS)[number];

export interface StyleBibleRule {
  id: string;
  polarity: 'M+' | 'M-';
  rule: string;
  createdAt: string;
}

export interface StyleBible {
  cutPacingRule: string;
  transitionBudget: string;
  silenceDropMs: number;
  lightingPreset: DirectionalLightingPreset;
  lensFovDeg: LensFovPreset;
  cameraFps: 30 | 60;
  assetStepFps: 12 | 24 | 30;
  shutterAngleDeg: ShutterAnglePreset;
  learnedRules: StyleBibleRule[];
}

export interface PreFlightInterviewAnswers {
  hookAngle: string;
  targetMood: VisualDirectionMode;
  focalProductMoment: string;
  narratorPace: 'measured_warm' | 'crisp_modern' | 'rapid_kinetic';
}

export const DEFAULT_STYLE_BIBLE: StyleBible = {
  cutPacingRule: '1.5s–2.5s micro-cuts · 10-frame median moves · 1.06→1.0 oversize landings',
  transitionBudget: '95% hard_beat_cut · max 2 match_scale · max 1 whip_pan',
  silenceDropMs: 180,
  lightingPreset: 'studio_softbox_left',
  lensFovDeg: 47,
  cameraFps: 60,
  assetStepFps: 24,
  shutterAngleDeg: 180,
  learnedRules: [
    {
      id: 'rule-default-1',
      polarity: 'M+',
      rule: 'Open Scene 1 on real moving human footage inside 0–3s with crisp 9:16 safe-zone typography.',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'rule-default-2',
      polarity: 'M-',
      rule: 'Never stack duplicate captions or expose internal workflow tags over video frames.',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
};

export const DIRECTIONAL_LIGHTING_PRESETS: Record<
  DirectionalLightingPreset,
  {
    label: string;
    shortLabel: string;
    summary: string;
    keyPos: [number, number, number];
    keyColor: string;
    keyIntensity: number;
    rimPos: [number, number, number];
    rimColor: string;
    rimIntensity: number;
    hemiSky: string;
    hemiGround: string;
    hemiIntensity: number;
  }
> = {
  studio_softbox_left: {
    label: 'Studio Softbox Left',
    shortLabel: 'Softbox L',
    summary: 'Clean 45° architectural softbox key from upper left with crisp cyan rim separation.',
    keyPos: [-3.8, 4.4, 5.2],
    keyColor: '#FFF7ED',
    keyIntensity: 2.35,
    rimPos: [3.8, -1.6, 3.4],
    rimColor: '#38BDF8',
    rimIntensity: 2.4,
    hemiSky: '#BFDBFE',
    hemiGround: '#090D16',
    hemiIntensity: 0.9,
  },
  golden_rim_right: {
    label: 'Golden Rim Right',
    shortLabel: 'Golden Rim',
    summary: 'Warm afternoon key from camera right with amber rim highlight and cool slate fill.',
    keyPos: [4.2, 3.6, 4.6],
    keyColor: '#FFE4B5',
    keyIntensity: 2.5,
    rimPos: [-3.6, 2.2, 2.8],
    rimColor: '#F59E0B',
    rimIntensity: 2.8,
    hemiSky: '#FEF3C7',
    hemiGround: '#0F172A',
    hemiIntensity: 0.82,
  },
  top_editorial_key: {
    label: 'Top Editorial Key',
    shortLabel: 'Top Key',
    summary: 'Overhead gallery spotlight sculpting crisp titanium bevels and dramatic contact shadow.',
    keyPos: [0.4, 6.2, 3.8],
    keyColor: '#F8FAFC',
    keyIntensity: 2.6,
    rimPos: [-2.8, -2.6, 3.0],
    rimColor: '#60A5FA',
    rimIntensity: 2.2,
    hemiSky: '#E2E8F0',
    hemiGround: '#070A12',
    hemiIntensity: 0.72,
  },
  low_dramatic_under: {
    label: 'Low Dramatic Under',
    shortLabel: 'Low Drama',
    summary: 'Tension-building low-angle bounce key with deep moody shadows for Act 1 hooks.',
    keyPos: [-2.2, -3.6, 4.2],
    keyColor: '#CBD5E1',
    keyIntensity: 1.9,
    rimPos: [3.6, 3.4, 2.4],
    rimColor: '#10B981',
    rimIntensity: 3.1,
    hemiSky: '#64748B',
    hemiGround: '#05080F',
    hemiIntensity: 0.58,
  },
  backlit_halo_bloom: {
    label: 'Backlit Halo Bloom',
    shortLabel: 'Halo Backlit',
    summary: 'High-contrast rear edge light carving a glowing halo silhouette around the 3D device.',
    keyPos: [2.6, 3.2, 4.0],
    keyColor: '#E0F2FE',
    keyIntensity: 1.75,
    rimPos: [0.0, 1.4, -2.4],
    rimColor: '#38BDF8',
    rimIntensity: 3.8,
    hemiSky: '#93C5FD',
    hemiGround: '#060A13',
    hemiIntensity: 0.78,
  },
  balanced_daylight_fill: {
    label: 'Balanced Daylight Fill',
    shortLabel: 'Daylight',
    summary: 'Bright airy commercial daylight balance tailored for clean light-mode UI reveals.',
    keyPos: [3.2, 4.8, 5.8],
    keyColor: '#FFFFFF',
    keyIntensity: 2.45,
    rimPos: [-3.4, 2.0, 4.0],
    rimColor: '#E0F2FE',
    rimIntensity: 2.1,
    hemiSky: '#F8FAFC',
    hemiGround: '#1E293B',
    hemiIntensity: 1.15,
  },
};

export const LENS_FOV_PRESETS: Record<
  LensFovPreset,
  { label: string; mmEquivalent: string; summary: string }
> = {
  84: { label: '84° Wide', mmEquivalent: '24mm Wide', summary: 'Dynamic spatial energy and bold depth exaggeration.' },
  47: { label: '47° Normal', mmEquivalent: '50mm Natural', summary: 'True-to-eye human commercial framing with clean perspective.' },
  29: { label: '29° Tele', mmEquivalent: '85mm Portrait', summary: 'Compressed luxury editorial optics for crisp product macro reveals.' },
};

export interface CompanyWorkspace {
  id: string;
  companyName: string;
  productName: string;
  /** Phonetic pronunciation used strictly in TTS spokenText — NEVER shown on screen */
  spokenPronunciation: string;
  domain: string;
  url: string;
  tagline: string;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  backgroundHex: string;
  fontVibe: FontVibe;
  audienceProfile: string;
  /** Mandatory local audience casting, setting & literal-error guardrails injected into every Omni/Nano Banana prompt */
  visualCastingAndSetting: string;
  corePainPoints: string[];
  connectedFeaturesList: WorkspaceFeaturePillar[];
  realBenefits: string[];
  forbiddenClaims: string[];
  logoUrl: string;
  cleanedLogoDataUrl?: string;
  logoHasDarkContent?: boolean;
  taggedUIScreenshots: UploadedScreenshot[];
  defaultCTAs: WorkspaceDefaultCTAs;
  styleBible?: StyleBible;
  updatedAt?: string;
}

export interface MediaCostEstimate {
  totalUsd: number;
  omniClipCount: 0 | 1;
  omniDurationSec: 0 | 10 | 12;
  stillCount: number;
  hasMusic: boolean;
  summaryLabel: string;
}

export interface BrandProfile {
  url: string;
  /** Clean memorable root website shown on closing CTA & watermarks */
  publicDomain?: string;
  productName: string;
  companyName?: string;
  /** Phonetic pronunciation strictly for TTS spokenText */
  spokenPronunciation?: string;
  /** Local audience casting and authentic visual environment rules */
  visualCastingAndSetting?: string;
  tagline: string;
  primaryHex: string;
  /** Brand secondary surface color persisted in Brand Kit */
  secondaryHex?: string;
  accentHex: string;
  backgroundHex: string;
  fontVibe: FontVibe;
  logoUrl: string;
  /** White-background-stripped transparent PNG data URL */
  cleanedLogoDataUrl?: string;
  /** True when logo foreground ink is dark and needs a frosted light badge */
  logoHasDarkContent?: boolean;
  deepContext: string;
  screenshots: UploadedScreenshot[];
}

export interface CameraRig {
  startZoom: number;
  endZoom: number;
  startPanX: number;
  endPanX: number;
  startPanY: number;
  endPanY: number;
  rotateX: number;
  rotateY: number;
  focusBlur: number;
}

export interface UiComparisonRows {
  before: string[];
  after: string[];
}

export interface UiSimulationSpec {
  type: UiSimulationType;
  surfaceTheme?: 'dark' | 'light';
  screenshotIndex?: number;
  title?: string;
  subtitle?: string;
  metricPrefix?: string;
  metricStart?: number;
  metricEnd?: number;
  metricSuffix?: string;
  badgeBefore?: string;
  badgeAfter?: string;
  senderName?: string;
  messagePreview?: string;
  buttonLabel?: string;
  /** Product-specific structured lines for ocr_handwriting_scan */
  ocrLines?: string[];
  /** Product-specific comparison rows for before_after_split */
  comparisonRows?: UiComparisonRows;
}

export interface EditorialSceneTheme {
  canvasHex: string;
  accentStat?: string;
  iconType?: EditorialVectorIconType;
  cursorTag?: string;
}

export interface CursorPath {
  enabled: boolean;
  startX: number;
  startY: number;
  controlX: number;
  controlY: number;
  endX: number;
  endY: number;
  clickBeatOffset: number;
}

export interface KineticTextSpec {
  headline: string;
  sublabel?: string;
  style: KineticRevealStyle;
  fontScale?: number;
  anchorY?: number;
}

export interface SfxTrigger {
  type: SfxTriggerType;
  beatOffset: number;
  offsetMs?: number;
}

export type SceneRenderMode = 'code_motion' | 'generative_footage' | 'hybrid_layered';

export interface CompanyEntity {
  id: string;
  name: string;
  industry: string;
  defaultRegion: string;
  createdAt: string;
}

export interface SubBrandEntity {
  id: string;
  companyId: string;
  name: string;
  voiceTone: string;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  backgroundHex: string;
  fontVibe: FontVibe;
  logoUrl: string;
  cleanedLogoDataUrl?: string;
  logoHasDarkContent?: boolean;
}

export interface ProductEntity {
  id: string;
  companyId: string;
  subBrandId: string;
  workspaceId?: string;
  name: string;
  spokenPronunciation?: string;
  domain: string;
  url: string;
  tagline: string;
  audienceProfile: string;
  visualCastingAndSetting: string;
  corePainPoints: string[];
  connectedFeaturesList: WorkspaceFeaturePillar[];
  realBenefits: string[];
  forbiddenClaims: string[];
  assets: UploadedScreenshot[];
  defaultCTAs: WorkspaceDefaultCTAs;
  styleBible: StyleBible;
  updatedAt: string;
}

export interface TasteMemoryItem {
  id: string;
  companyId: string;
  subBrandId: string;
  productId: string;
  polarity: 'M+' | 'M-';
  lesson: string;
  source: 'director_feedback' | 'vlm_critique' | 'trend_radar' | 'seed';
  embedding?: number[];
  createdAt: string;
}

export interface VaultHierarchy {
  activeCompanyId: string;
  activeSubBrandId: string;
  activeProductId: string;
  companies: CompanyEntity[];
  subBrands: SubBrandEntity[];
  products: ProductEntity[];
  tasteMemory: TasteMemoryItem[];
}

export interface TrendItem {
  id: string;
  platform: 'tiktok' | 'instagram_reels' | 'youtube_shorts';
  title: string;
  hookText: string;
  url: string;
  viewsLabel: string;
  engagementRate: string;
  avgCutSec: number;
  dominantRenderMode: SceneRenderMode;
  nicheTag: string;
  source: 'nimble_live' | 'niche_benchmark';
}

export interface DistilledTrendStyle {
  sourceUrl: string;
  platform: string;
  avgCutSec: number;
  silenceDropMs: number;
  transitionBudget: string;
  recommendedLighting: DirectionalLightingPreset;
  recommendedFov: LensFovPreset;
  hookFormula: string;
  retentionRules: Array<{ polarity: 'M+' | 'M-'; rule: string }>;
  keyframeStripUrl?: string;
  extractorEngine: 'e2b_sandbox' | 'local_analyzer';
}

export interface DirectorScene {
  id: string;
  sceneType: SceneType;
  /** Per-beat intelligent routing mode: 3D code motion, Runware/Omni generative footage, or layered hybrid */
  renderMode?: SceneRenderMode;
  visualWorld?: SceneVisualWorld;
  visualTag?: HybridVisualTag;
  editorialTheme?: EditorialSceneTheme;
  /** Code-rendered dynamic motion graphic overlay (system flowchart, live counter, split card, kinetic highlight, notification) */
  motionGraphic?: MotionGraphicSpec;
  /** Exact feature tag matching UploadedScreenshot.featureTag */
  featureTag?: string;
  /** True in Organic Story / Value Mode when this beat introduces the subtle soft brand mention */
  isSoftBrandMention?: boolean;
  /** Concise 2-5 word stock B-roll search query matched to narration */
  brollQuery?: string;
  /** Bespoke cinematic Omni 1.2 Flash / Runware video generation prompt matched to narration */
  brollPrompt?: string;
  /** Key into project.brollVideos when a real MP4 B-roll clip is attached */
  brollAssetId?: string;
  /** Shared clip pool index (0..3) so 2-4 Omni clips can be sliced across many 1.5s-2.5s micro-beats */
  clipSlotIndex?: number;
  /** Slice window start inside the referenced Omni clip (seconds) */
  clipStartSec?: number;
  /** Slice window end inside the referenced Omni clip (seconds) */
  clipEndSec?: number;
  /** Unique Nano Banana 3 editorial photography cutaway prompt */
  metaphorPrompt?: string;
  /** Key into project.editorialProps when a unique editorial cutaway photo is generated */
  metaphorAssetId?: string;
  startBeat: number;
  durationBeats: number;
  startTimeSec?: number;
  durationSec?: number;
  jCutLeadMs?: number;
  wordTimings?: WordTimestamp[];
  zoomTarget?: ZoomTargetSpec;
  transitionIn: TransitionType;
  shaderPreset: ShaderPreset;
  cameraVerb?: CameraVerb;
  lightingPreset?: DirectionalLightingPreset;
  cameraRig: CameraRig;
  uiSimulation: UiSimulationSpec;
  cursorPath: CursorPath;
  kineticText: KineticTextSpec;
  displayText?: string;
  spokenText?: string;
  narrationLine: string;
  sfxTriggers: SfxTrigger[];
  geometryRepairs?: string[];
}

export interface TrailerFormatConfig {
  aspectRatio: AspectRatioPreset;
  fps: 60 | 30;
  bpm: 118 | 124;
  storyArc: StoryArcPreset;
  shutterAngleDeg?: ShutterAnglePreset;
}

export interface VoiceoverClipMap {
  [sceneId: string]: {
    wavBase64: string;
    durationSec?: number;
  };
}

export interface BrollVideoAsset {
  id: string;
  url: string;
  source: 'omni' | 'veo' | 'pexels';
  modelUsed?: string;
  query: string;
  mimeType: string;
  durationSec?: number;
}

export interface EditorialPropAsset {
  id: string;
  dataUrl: string;
  prompt: string;
  modelUsed?: string;
  isFullBleedPhoto?: boolean;
}

export interface MediaGenerationReport {
  omniGenerated: number;
  omniRequested: number;
  omniPhotoFallbacks?: number;
  omniErrors: string[];
  editorialImagesGenerated: number;
  editorialImagesRequested: number;
  editorialErrors: string[];
  lyriaModelUsed?: string;
  lyriaError?: string;
}

export interface ApiModelHealthItem {
  id: string;
  label: string;
  ready: boolean;
  httpStatus: number;
  latencyMs: number;
  message: string;
  fallbackModel?: string;
  fallbackReady?: boolean;
}

export interface ApiHealthReport {
  checkedAt: string;
  hasApiKey: boolean;
  models: ApiModelHealthItem[];
}

export interface ServerCapabilities {
  hasPexelsKey: boolean;
  hasElevenLabsKey: boolean;
  hasFfmpeg: boolean;
}

export interface TrailerProject {
  id: string;
  exportId?: string;
  storySlug?: string;
  activeWorkspaceId?: string;
  contentMode: ContentMode;
  narrativeScope: NarrativeScope;
  hookFramework: ViralHookFramework;
  organicCommentKeyword?: string;
  brand: BrandProfile;
  format: TrailerFormatConfig;
  visualDirection: VisualDirectionMode;
  veoBrollClipCount: 0 | 1 | 2 | 3 | 4;
  useStudioMusic: boolean;
  voiceEngine: VoiceEngineType;
  targetDurationSec: TargetDurationSec;
  voiceVibe: VoiceVibePreset;
  creativePrompt: string;
  voiceName: StudioVoiceName;
  musicVolume: number;
  sfxVolume: number;
  voiceVolume: number;
  scenes: DirectorScene[];
  voiceoverClips: VoiceoverClipMap;
  unifiedVoiceoverUrl?: string;
  unifiedVoiceoverWavBase64?: string;
  unifiedVoiceoverDurationSec?: number;
  lyriaMusicUrl?: string;
  lyriaMusicBase64?: string;
  lyriaMusicMimeType?: string;
  lyriaMusicModel?: string;
  brollVideos?: Record<string, BrollVideoAsset>;
  editorialProps?: Record<string, EditorialPropAsset>;
  mediaGenerationReport?: MediaGenerationReport | null;
  voQuotaNotice?: string | null;
  vlmCritiqueSummary?: string | null;
  geometryAuditSummary?: string | null;
  styleBible?: StyleBible;
}

export type ContentMixCategory = 'empathy_60' | 'awe_25' | 'contrarian_15';

export type EmotionalBeatRole = 'mirror' | 'weight' | 'relief' | 'identity';

export interface StrategistBlueprintScene {
  sceneNumber: number;
  beatRole: EmotionalBeatRole;
  durationSec?: number;
  visualTag?: HybridVisualTag;
  featureTag?: string;
  motionGraphic?: MotionGraphicSpec;
  headline: string;
  displayText?: string;
  spokenText?: string;
  narrationLine: string;
  visualNote: string;
  soundCue?: SfxTriggerType;
}

export interface StrategistBlueprint {
  title: string;
  mixCategory: ContentMixCategory;
  audienceDoor: string;
  hookLine: string;
  emotionalAngle: string;
  visualDirection: VisualDirectionMode;
  contentMode?: ContentMode;
  narrativeScope?: NarrativeScope;
  hookFramework?: ViralHookFramework;
  targetDurationSec?: TargetDurationSec;
  scenes: StrategistBlueprintScene[];
}

export interface StrategistConceptCard {
  id: string;
  mixCategory: ContentMixCategory;
  mixBadge: string;
  audienceDoor: string;
  title: string;
  hookLine: string;
  emotionalAngle: string;
  visualDirection: VisualDirectionMode;
  contentMode?: ContentMode;
  hookFramework?: ViralHookFramework;
  creativePrompt: string;
  blueprint: StrategistBlueprint;
}

export interface StrategistChatMessage {
  id: string;
  role: 'user' | 'strategist';
  text: string;
  blueprint?: StrategistBlueprint;
}

export interface SocialPostKit {
  tiktokCaption: string;
  instagramReelsCaption: string;
  pinnedFirstComment: string;
  videoCoverHeadline: string;
}

export const DURATION_PRESETS: Array<{
  value: TargetDurationSec;
  shortLabel: string;
  label: string;
  recommendedBeats: number;
  omniClips: 1;
  omniClipDurationSec: 10 | 12;
  stillCount: number;
}> = [
  { value: 30, shortLabel: '30s', label: '30s Quick Hook', recommendedBeats: 13, omniClips: 1, omniClipDurationSec: 10, stillCount: 3 },
  { value: 45, shortLabel: '45s', label: '45s Tight Story', recommendedBeats: 19, omniClips: 1, omniClipDurationSec: 10, stillCount: 4 },
  { value: 60, shortLabel: '60s', label: '60s Full Breakdown', recommendedBeats: 25, omniClips: 1, omniClipDurationSec: 10, stillCount: 4 },
  { value: 90, shortLabel: '90s', label: '90s Deep Story', recommendedBeats: 36, omniClips: 1, omniClipDurationSec: 12, stillCount: 5 },
  { value: 120, shortLabel: '120s', label: '120s Masterclass', recommendedBeats: 46, omniClips: 1, omniClipDurationSec: 12, stillCount: 5 },
];

export const CONTENT_MODE_CONFIG: Record<
  ContentMode,
  {
    label: string;
    shortLabel: string;
    description: string;
    ctaGuidance: string;
  }
> = {
  organic_value_story: {
    label: 'Organic Story / Value Mode',
    shortLabel: 'Organic Story',
    description:
      '80–85% pure audience empathy & actionable tactics viewers can apply today, soft brand mention only in the final 15%, and a comment/save engagement CTA.',
    ctaGuidance: 'Algorithm-friendly comment keyword trigger or Save & Follow for part 2.',
  },
  product_showcase: {
    label: 'Product Showcase Mode',
    shortLabel: 'Product Ad',
    description:
      'High-trust direct explainer covering the core problem, connected system pillars, measurable outcomes, and a clear website or free trial CTA.',
    ctaGuidance: 'Direct website visit or free trial CTA.',
  },
};

export const NARRATIVE_SCOPE_CONFIG: Record<
  NarrativeScope,
  {
    label: string;
    shortLabel: string;
    description: string;
  }
> = {
  full_connected_system: {
    label: 'Full Connected System',
    shortLabel: 'Full System',
    description:
      'Core problem → how all product pillars connect together → measurable outcomes → CTA.',
  },
  single_pain_deep_dive: {
    label: 'Single Pain Deep Dive',
    shortLabel: 'Single Pain',
    description:
      'Zooms deeply into one vivid daily bottleneck, exposes the hidden friction, and shows the exact resolution.',
  },
};

export const VIRAL_HOOK_FRAMEWORKS: Record<
  ViralHookFramework,
  {
    label: string;
    shortLabel: string;
    pattern: string;
    exampleFormula: string;
  }
> = {
  mistake_callout: {
    label: 'Mistake Callout',
    shortLabel: 'Mistake',
    pattern: 'Expose a silent habit costing the audience time, money, or trust right now.',
    exampleFormula: 'Stop doing [common manual habit] — it quietly leaks [real cost] every week.',
  },
  hidden_cost_reveal: {
    label: 'Hidden Cost Reveal',
    shortLabel: 'Hidden Cost',
    pattern: 'Quantify the invisible cost buried inside a seemingly harmless routine.',
    exampleFormula: 'That small [daily task] actually costs your team [time/money] every single month.',
  },
  behind_the_scenes: {
    label: 'Behind-the-Scenes Story',
    shortLabel: 'Behind Scenes',
    pattern: 'Open inside a specific timestamp and real-world moment the viewer recognizes instantly.',
    exampleFormula: 'It is 8:15 AM on Monday, and one small breakdown is about to derail the whole week.',
  },
  contrarian_take: {
    label: 'Contrarian Take',
    shortLabel: 'Contrarian',
    pattern: 'Challenge an accepted industry assumption with calm, undeniable operational truth.',
    exampleFormula: 'Working harder will not fix [problem] — the workflow itself is broken.',
  },
  step_by_step_tactic: {
    label: 'Step-by-Step Tactic',
    shortLabel: 'Step-by-Step',
    pattern: 'Deliver 3 concrete, immediately usable steps viewers bookmark and share.',
    exampleFormula: 'Here is the 3-step system high-performing teams use to eliminate [pain] in 10 minutes.',
  },
  before_after_transformation: {
    label: 'Before / After Transformation',
    shortLabel: 'Before / After',
    pattern: 'Contrast chaotic yesterday against calm, measurable automated clarity today.',
    exampleFormula: 'Same team. Same workload. Here is what changed when the old bottleneck disappeared.',
  },
};

export const VISUAL_DIRECTION_CONFIG: Record<
  VisualDirectionMode,
  {
    label: string;
    inspiration: string;
    summary: string;
    lyriaPrompt30: string;
    lyriaPromptLong: string;
    editorialPalettes: string[];
  }
> = {
  luxury_editorial: {
    label: 'Luxury Editorial',
    inspiration: 'Higgsfield / Cinema Style',
    summary:
      'Full-bleed editorial poster typography, sliced multi-shot live video, and crisp product proof.',
    lyriaPrompt30:
      'Generate a 30-second cinematic 3-act instrumental score at 118 BPM. Act 1 (0-10s): tense, curious minimal felt-piano pulse with subtle ticking texture. Act 2 (10-20s): dramatic low sub-bass drop and tightening percussion on the turning point. Act 3 (20-30s): warm confident melodic lift with rich strings and clean resolution, generous headroom for voiceover, strictly instrumental, no vocals.',
    lyriaPromptLong:
      'Generate a cinematic 3-act commercial instrumental score at 118 BPM. Act 1: tense curious minimal felt-piano motifs and subtle pulse. Act 2: dramatic bass drop and rhythmic momentum shift at the midpoint turn. Act 3: warm confident uplifting resolution with airy chords and clean ending, leaves clean headroom for spoken narration, strictly instrumental, no vocals.',
    editorialPalettes: ['#0A1128', '#0B3061', '#141B2D'],
  },
  kinetic_collage: {
    label: 'Kinetic Editorial',
    inspiration: 'Riffle Style',
    summary:
      'Rapid pattern-interrupt cuts alternating bold poster type, sliced live footage, and crisp light-mode UI.',
    lyriaPrompt30:
      'Generate a 30-second 3-act modern rhythmic instrumental score at 124 BPM. Act 1: curious minimal plucked bass groove with crisp dry percussion. Act 2: punchy dramatic transition drop into syncopated drive. Act 3: warm confident Rhodes chord lift and clean final cadence, strictly instrumental, no vocals.',
    lyriaPromptLong:
      'Generate a dynamic 3-act modern rhythmic instrumental score at 124 BPM. Act 1: curious minimal syncopated groove. Act 2: dramatic bass drop and energizing percussive turn. Act 3: warm confident Rhodes resolution and crisp ending, strictly instrumental, no vocals.',
    editorialPalettes: ['#FFFFFF', '#F8FAFC', '#F1F5F9'],
  },
  dark_tech_launch: {
    label: 'Dark Tech Launch',
    inspiration: 'Linear / Vercel Style',
    summary:
      'Obsidian editorial typography, connected architecture flow, and razor-sharp product UI proof.',
    lyriaPrompt30:
      'Generate a 30-second 3-act minimal analog synth cinematic score at 124 BPM. Act 1: tense curious low synth pulse. Act 2: dramatic sub-bass drop and crisp percussive turn. Act 3: warm confident harmonic lift and clean resolution, leaves clear voiceover headroom, strictly instrumental, no vocals.',
    lyriaPromptLong:
      'Generate a dynamic 3-act modern minimal analog synth cinematic score at 124 BPM. Act 1: tense curious minimal pulse. Act 2: dramatic bass drop on the turn. Act 3: warm confident uplifting synth chords and crisp resolution, strictly instrumental, no vocals.',
    editorialPalettes: ['#090D16', '#0F172A', '#111827'],
  },
};

export const VOICE_VIBE_CONFIG: Record<
  VoiceVibePreset,
  {
    label: string;
    voiceName: StudioVoiceName;
    styleInstruction: string;
    elevenLabsVoiceId: string;
  }
> = {
  confident_founder: {
    label: 'Confident Founder',
    voiceName: 'Kore',
    styleInstruction:
      'Warm, grounded, confident human storyteller speaking like a trusted peer in conversation, natural rhythm and gentle breath pauses, zero stiff corporate PowerPoint delivery',
    elevenLabsVoiceId: 'JBFqnCBsd6RMkjVDRZzb',
  },
  warm_storyteller: {
    label: 'Warm Storyteller',
    voiceName: 'Zephyr',
    styleInstruction:
      'Intimate, empathetic, relatable human narrator moving smoothly from everyday tension into calm relief, conversational phrasing with genuine warmth, never salesy or robotic',
    elevenLabsVoiceId: 'EXAVITQu4vr4xnSDxMaL',
  },
  crisp_tech_launch: {
    label: 'Crisp Tech Launch',
    voiceName: 'Puck',
    styleInstruction:
      'Sharp, modern, articulate human storyteller with crisp rhythmic pacing, relaxed authority and natural inflection, never announcer-style or stiff',
    elevenLabsVoiceId: 'TxGEqnHWrfWFTfGW9XjX',
  },
};

export const ASPECT_RATIO_DIMENSIONS: Record<
  AspectRatioPreset,
  { width: number; height: number; label: string; shortLabel: string; platforms: string }
> = {
  '9:16': {
    width: 1080,
    height: 1920,
    label: '9:16 Vertical',
    shortLabel: '9:16',
    platforms: 'TikTok · Reels · Shorts',
  },
  '16:9': {
    width: 1920,
    height: 1080,
    label: '16:9 Widescreen',
    shortLabel: '16:9',
    platforms: 'YouTube · X · Hero',
  },
  '1:1': {
    width: 1080,
    height: 1080,
    label: '1:1 Square',
    shortLabel: '1:1',
    platforms: 'LinkedIn · Feed',
  },
};

export const STORY_ARC_LABELS: Record<
  StoryArcPreset,
  { title: string; shortLabel: string; summary: string; promptSeed: string }
> = {
  problem_to_relief: {
    title: 'Problem to Relief',
    shortLabel: 'Problem to Relief',
    summary: 'Opens on sharp operational chaos and resolves into instant automated calm.',
    promptSeed:
      'Open on the concrete daily loss teams dread in plain human language, contrast the old manual headache against instant live clarity, and close on a memorable one-line truth.',
  },
  before_vs_after: {
    title: 'Before vs After',
    shortLabel: 'Before vs After',
    summary: 'Contrasts manual spreadsheets or paper friction against crisp live automation.',
    promptSeed:
      'Contrast the old broken manual routine side by side against our instant live workspace, showing real balances, approvals, and notifications locking in seconds.',
  },
  founder_vision: {
    title: 'Product Launch Film',
    shortLabel: 'Product Launch Film',
    summary: 'Bold flagship launch film paced to musical drops with crisp UI proof.',
    promptSeed:
      'Direct a flagship launch commercial with stark editorial hooks, real-world B-roll proof, zoomed product UI interactions, and an earned category-defining close.',
  },
  single_feature_reveal: {
    title: 'Feature Spotlight',
    shortLabel: 'Feature Spotlight',
    summary: 'Builds intrigue around one signature workflow and zooms into the exact click.',
    promptSeed:
      'Spotlight our single most magical workflow from initial trigger to zoomed cursor click, live status flip, and instant verified delivery.',
  },
};
