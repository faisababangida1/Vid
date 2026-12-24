import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  Globe,
  ImagePlus,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  Check,
  ChevronDown,
  ChevronUp,
  Film,
  Music,
  Save,
} from 'lucide-react';
import {
  ASPECT_RATIO_DIMENSIONS,
  DURATION_PRESETS,
  VISUAL_DIRECTION_CONFIG,
  VOICE_VIBE_CONFIG,
  type AspectRatioPreset,
  type CompanyWorkspace,
  type ContentMode,
  type NarrativeScope,
  type StrategistBlueprint,
  type TargetDurationSec,
  type TrailerProject,
  type UploadedScreenshot,
  type ViralHookFramework,
  type VisualDirectionMode,
  type VoiceVibePreset,
} from '../types/trailer';
import { CREATIVE_QUICK_TEMPLATES } from '../presets/nguruPreset';
import { cleanPublicDomain } from '../engine/brandUtils';
import { resizeAndUploadBrandAsset } from '../engine/brandAssetStorage';
import { CreativeLabPanel } from './CreativeLabPanel';

export type AutopilotPipelineStage =
  | 'idle'
  | 'stage1_script'
  | 'stage2_voice'
  | 'stage2b_media'
  | 'stage3_geometry'
  | 'stage4_vlm'
  | 'complete';

interface AutopilotSidebarProps {
  project: TrailerProject;
  activeWorkspace: CompanyWorkspace;
  workspaces: CompanyWorkspace[];
  onOpenWorkspaceManager: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onUpdateProject: (updater: (prev: TrailerProject) => TrailerProject) => void;
  onSelectVisualDirection: (mode: VisualDirectionMode) => void;
  onChangeContentMode: (mode: ContentMode) => void;
  onChangeDuration: (durationSec: TargetDurationSec) => void;
  onChangeNarrativeScope: (scope: NarrativeScope) => void;
  onChangeHookFramework: (framework: ViralHookFramework) => void;
  onChangeOrganicKeyword: (keyword: string) => void;
  onExtractBrand: (url: string) => Promise<void>;
  isExtractingBrand: boolean;
  brandError: string | null;
  onUploadLogoFile: (file: File) => Promise<void>;
  onAutoProduce: (approvedBlueprint?: StrategistBlueprint) => Promise<void>;
  pipelineStage: AutopilotPipelineStage;
  pipelineError: string | null;
  mediaProgressText?: string | null;
  brandKitStatus: 'saved' | 'saving';
  onSaveBrandKitNow: () => Promise<void>;
  workspaceEpoch?: number;
}

export const AutopilotSidebar: React.FC<AutopilotSidebarProps> = ({
  project,
  activeWorkspace,
  workspaces,
  onOpenWorkspaceManager,
  onSelectWorkspace,
  onUpdateProject,
  onSelectVisualDirection,
  onChangeContentMode,
  onChangeDuration,
  onChangeNarrativeScope,
  onChangeHookFramework,
  onChangeOrganicKeyword,
  onExtractBrand,
  isExtractingBrand,
  brandError,
  onUploadLogoFile,
  onAutoProduce,
  pipelineStage,
  pipelineError,
  mediaProgressText = null,
  brandKitStatus,
  onSaveBrandKitNow,
  workspaceEpoch = 0,
}) => {
  const [urlInput, setUrlInput] = useState(project.brand.url);
  const [isDraggingShots, setIsDraggingShots] = useState(false);
  const [showBrandDetails, setShowBrandDetails] = useState(false);

  useEffect(() => {
    setUrlInput(project.brand.url);
  }, [project.brand.url]);

  const screenshotInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const isProducing = pipelineStage !== 'idle' && pipelineStage !== 'complete';
  const activePublicDomain = cleanPublicDomain(
    project.brand.publicDomain || project.brand.url,
    activeWorkspace.domain || 'example.com'
  );

  const featureTagOptions = [
    { value: 'general', label: 'General / Overview' },
    ...activeWorkspace.connectedFeaturesList.map((f) => ({
      value: f.tag,
      label: f.title,
    })),
  ];

  const ingestScreenshotFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remainingSlots = Math.max(0, 4 - project.brand.screenshots.length);
    const chosen = Array.from(files)
      .filter((f) => /^image\/(png|jpe?g|webp|gif)$/i.test(f.type))
      .slice(0, remainingSlots);

    chosen.forEach((file, idx) => {
      void resizeAndUploadBrandAsset(file, 'shot').then((uploaded) => {
        if (!uploaded) return;
        const defaultTag =
          activeWorkspace.connectedFeaturesList[
            (project.brand.screenshots.length + idx) %
              Math.max(1, activeWorkspace.connectedFeaturesList.length)
          ]?.tag || 'general';
        const item: UploadedScreenshot = {
          id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          dataUrl: uploaded.assetUrl,
          width: uploaded.width,
          height: uploaded.height,
          featureTag: defaultTag,
        };
        onUpdateProject((prev) => ({
          ...prev,
          brand: {
            ...prev.brand,
            screenshots: [...prev.brand.screenshots, item].slice(0, 4),
          },
        }));
      });
    });
  };

  const displayLogoSrc =
    project.brand.cleanedLogoDataUrl || project.brand.logoUrl || '';

  const visualDirections: VisualDirectionMode[] = [
    'luxury_editorial',
    'kinetic_collage',
    'dark_tech_launch',
  ];
  const formats: AspectRatioPreset[] = ['9:16', '16:9', '1:1'];
  const voiceVibes: VoiceVibePreset[] = [
    'confident_founder',
    'warm_storyteller',
    'crisp_tech_launch',
  ];
  const brollClipOptions: Array<0 | 1 | 2 | 3 | 4> = [0, 1, 2, 3, 4];

  const stageSteps: Array<{ id: AutopilotPipelineStage; label: string }> = [
    { id: 'stage1_script', label: '1. Micro-Cut Hybrid Story Plan' },
    { id: 'stage2_voice', label: '2. Zero-Cutoff Voice & Word Sync' },
    { id: 'stage2b_media', label: '3. Omni 1.2 Clips, Lyria 3.5 & Nano Banana' },
    { id: 'stage3_geometry', label: '4. Safe-Zone & Causality Gate' },
    { id: 'stage4_vlm', label: '5. 4×4 VLM Visual Polish' },
  ];

  const activeStageOrder = stageSteps.findIndex((s) => s.id === pipelineStage);

  return (
    <aside
      aria-label="Autopilot trailer creation controls"
      className="w-full lg:w-[404px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#1E2533] bg-[#0F131B] flex flex-col overflow-y-auto"
    >
      <div className="p-4 sm:p-5 space-y-4">
        {/* Active Company Workspace Switcher Strip */}
        <div className="p-2.5 rounded-xl bg-[#090C12] border border-[#222D42] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/30"
              style={{ backgroundColor: activeWorkspace.primaryHex || '#10B981' }}
            />
            <select
              aria-label="Switch Company Workspace"
              data-testid="sidebar-workspace-select"
              value={activeWorkspace.id}
              onChange={(e) => onSelectWorkspace(e.target.value)}
              className="flex-1 min-w-0 bg-transparent text-xs font-semibold text-slate-100 focus:outline-none cursor-pointer truncate"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id} className="bg-[#0F131B] text-slate-100">
                  {ws.productName} ({ws.domain})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onOpenWorkspaceManager}
            className="px-2.5 py-1 rounded-md bg-[#162033] hover:bg-[#1E2B44] border border-[#2B3B59] text-[11px] font-medium text-sky-300 flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <Building2 className="w-3 h-3" />
            <span>Brands</span>
          </button>
        </div>

        {/* 0. AI Creative Co-Director & Pre-Production Scene Plan */}
        <CreativeLabPanel
          brand={project.brand}
          workspace={activeWorkspace}
          visualDirection={project.visualDirection}
          targetDurationSec={project.targetDurationSec}
          contentMode={project.contentMode}
          narrativeScope={project.narrativeScope}
          hookFramework={project.hookFramework}
          organicCommentKeyword={
            project.organicCommentKeyword || activeWorkspace.defaultCTAs.commentKeyword || 'GUIDE'
          }
          isProducing={isProducing}
          workspaceEpoch={workspaceEpoch}
          onChangeContentMode={onChangeContentMode}
          onChangeDuration={onChangeDuration}
          onChangeNarrativeScope={onChangeNarrativeScope}
          onChangeHookFramework={onChangeHookFramework}
          onChangeOrganicKeyword={onChangeOrganicKeyword}
          onAdoptConcept={({ visualDirection, creativePrompt }) => {
            onSelectVisualDirection(visualDirection);
            onUpdateProject((prev) => ({
              ...prev,
              visualDirection,
              creativePrompt,
            }));
          }}
          onProduceBlueprint={(blueprint) => onAutoProduce(blueprint)}
        />

        {/* 1. Saved Brand Kit: Domain, Logo Badge, Colors & Feature-Tagged Screenshots */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <label
                htmlFor="autopilot-product-url"
                className="text-xs font-semibold text-slate-200 truncate"
              >
                Saved Brand Kit
              </label>
              <span
                data-testid="brand-kit-status"
                className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-300 shrink-0"
              >
                {brandKitStatus === 'saving' ? 'Saving...' : 'Saved'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowBrandDetails((s) => !s)}
              aria-expanded={showBrandDetails}
              className="text-[11px] text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer shrink-0"
            >
              <span>{project.brand.productName}</span>
              <span className="text-emerald-400 font-mono">· {activePublicDomain}</span>
              {showBrandDetails ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <div className="flex gap-2">
            <div className="relative flex-1 min-w-0">
              <Globe className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="autopilot-product-url"
                type="url"
                value={urlInput}
                onChange={(e) => {
                  const nextUrl = e.target.value;
                  setUrlInput(nextUrl);
                  const cleanDom = cleanPublicDomain(nextUrl, activePublicDomain);
                  onUpdateProject((prev) => ({
                    ...prev,
                    brand: {
                      ...prev.brand,
                      url: nextUrl,
                      publicDomain: cleanDom,
                    },
                  }));
                }}
                placeholder={`https://${activePublicDomain}`}
                className="w-full pl-8 pr-3 py-2 bg-[#090C12] border border-[#232C3D] rounded-lg text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>
            <button
              type="button"
              disabled={isExtractingBrand || !urlInput.trim()}
              onClick={() => onExtractBrand(urlInput)}
              className="px-3 py-2 bg-[#171E2C] hover:bg-[#1F293C] disabled:opacity-45 border border-[#283347] rounded-lg text-xs font-medium text-slate-200 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5"
            >
              {isExtractingBrand && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />}
              Sync Brand
            </button>
          </div>

          {brandError && (
            <p className="text-[11px] text-amber-300 leading-snug">{brandError}</p>
          )}

          {showBrandDetails && (
            <div className="p-3 rounded-lg bg-[#090C12] border border-[#1E2636] space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="autopilot-product-name"
                    className="block text-[11px] text-slate-400 mb-1"
                  >
                    Brand Name
                  </label>
                  <input
                    id="autopilot-product-name"
                    type="text"
                    value={project.brand.productName}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        brand: { ...prev.brand, productName: e.target.value },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 bg-[#0F131B] border border-[#232C3D] rounded text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="autopilot-public-domain"
                    className="block text-[11px] text-slate-400 mb-1"
                  >
                    Closing Domain
                  </label>
                  <input
                    id="autopilot-public-domain"
                    type="text"
                    value={activePublicDomain}
                    onChange={(e) => {
                      const cleanDom = cleanPublicDomain(e.target.value, activePublicDomain);
                      onUpdateProject((prev) => ({
                        ...prev,
                        brand: {
                          ...prev.brand,
                          publicDomain: cleanDom,
                          url: `https://${cleanDom}`,
                        },
                      }));
                    }}
                    className="w-full px-2.5 py-1.5 bg-[#0F131B] border border-[#232C3D] rounded text-xs font-mono text-emerald-300 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <label
                    htmlFor="autopilot-bg-color"
                    className="block text-[10px] text-slate-400 mb-1"
                  >
                    Deep Base
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="autopilot-bg-color"
                      type="color"
                      value={project.brand.backgroundHex || '#0A1128'}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          brand: { ...prev.brand, backgroundHex: e.target.value.toUpperCase() },
                        }))
                      }
                      className="w-6 h-6 rounded border border-[#283347] bg-transparent cursor-pointer shrink-0"
                    />
                    <span className="text-[10px] font-mono text-slate-300 truncate">
                      {project.brand.backgroundHex || '#0A1128'}
                    </span>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="autopilot-navy-color"
                    className="block text-[10px] text-slate-400 mb-1"
                  >
                    Brand Navy
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="autopilot-navy-color"
                      type="color"
                      value={project.brand.secondaryHex || '#0B3061'}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          brand: { ...prev.brand, secondaryHex: e.target.value.toUpperCase() },
                        }))
                      }
                      className="w-6 h-6 rounded border border-[#283347] bg-transparent cursor-pointer shrink-0"
                    />
                    <span className="text-[10px] font-mono text-slate-300 truncate">
                      {project.brand.secondaryHex || '#0B3061'}
                    </span>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="autopilot-primary-color"
                    className="block text-[10px] text-slate-400 mb-1"
                  >
                    Primary Accent
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="autopilot-primary-color"
                      type="color"
                      value={project.brand.primaryHex}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          brand: { ...prev.brand, primaryHex: e.target.value.toUpperCase() },
                        }))
                      }
                      className="w-6 h-6 rounded border border-[#283347] bg-transparent cursor-pointer shrink-0"
                    />
                    <span className="text-[10px] font-mono text-slate-300 truncate">
                      {project.brand.primaryHex}
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="autopilot-knowledge-brief"
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  Product Knowledge Brief
                </label>
                <textarea
                  id="autopilot-knowledge-brief"
                  rows={2}
                  value={project.brand.deepContext}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      brand: { ...prev.brand, deepContext: e.target.value },
                    }))
                  }
                  className="w-full px-2.5 py-1.5 bg-[#0F131B] border border-[#232C3D] rounded text-[11px] text-slate-200 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              <button
                type="button"
                onClick={() => void onSaveBrandKitNow()}
                className="w-full py-1.5 px-3 rounded-md bg-[#162033] hover:bg-[#1E2B44] border border-[#2B3B59] text-[11px] font-medium text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3 h-3 text-emerald-400" />
                <span>Save Workspace Profile Now</span>
              </button>
            </div>
          )}

          {/* Brand Logo Badge Upload + Feature-Tagged Product Screenshots */}
          <div className="grid grid-cols-12 gap-2.5">
            <div className="col-span-4 bg-[#090C12] border border-[#232C3D] rounded-lg p-2.5 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-medium text-slate-300">Logo</span>
                {displayLogoSrc && (
                  <button
                    type="button"
                    aria-label="Remove brand logo"
                    onClick={() =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        brand: {
                          ...prev.brand,
                          logoUrl: '',
                          cleanedLogoDataUrl: undefined,
                          logoHasDarkContent: undefined,
                        },
                      }))
                    }
                    className="text-slate-500 hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>

              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                aria-label="Upload brand logo image"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void onUploadLogoFile(file);
                  e.target.value = '';
                }}
                className="hidden"
              />

              <button
                type="button"
                onClick={() => logoInputRef.current?.click()}
                className="h-12 rounded-lg border border-dashed border-[#2C374D] hover:border-blue-500/70 flex items-center justify-center gap-1.5 px-2 transition-colors cursor-pointer"
              >
                {displayLogoSrc ? (
                  <div
                    data-testid="cleaned-logo-badge"
                    className={`w-9 h-9 rounded-xl flex items-center justify-center p-1.5 border ${
                      project.brand.logoHasDarkContent
                        ? 'bg-slate-50 border-white/60'
                        : 'bg-slate-900 border-emerald-500/40'
                    }`}
                  >
                    <img
                      src={displayLogoSrc}
                      alt={`${project.brand.productName} cleaned badge`}
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="flex flex-col items-center text-slate-400">
                    <Upload className="w-3.5 h-3.5 mb-0.5 text-slate-400" />
                    <span className="text-[10px]">Upload</span>
                  </div>
                )}
              </button>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingShots(true);
              }}
              onDragLeave={() => setIsDraggingShots(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingShots(false);
                ingestScreenshotFiles(e.dataTransfer.files);
              }}
              className={`col-span-8 bg-[#090C12] border rounded-lg p-2.5 flex flex-col justify-between transition-colors ${
                isDraggingShots ? 'border-blue-500 bg-blue-500/10' : 'border-[#232C3D]'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-medium text-slate-300">
                  Feature-Tagged UI ({project.brand.screenshots.length}/4)
                </span>
                {project.brand.screenshots.length < 4 && (
                  <button
                    type="button"
                    onClick={() => screenshotInputRef.current?.click()}
                    className="text-[11px] text-blue-400 hover:text-blue-300 font-medium cursor-pointer"
                  >
                    + Add
                  </button>
                )}
              </div>

              <input
                ref={screenshotInputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp"
                aria-label="Upload 1 to 4 product UI screenshots"
                onChange={(e) => {
                  ingestScreenshotFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />

              {project.brand.screenshots.length === 0 ? (
                <button
                  type="button"
                  onClick={() => screenshotInputRef.current?.click()}
                  className="h-12 rounded-lg border border-dashed border-[#2C374D] hover:border-blue-500/70 flex items-center justify-center gap-2 text-slate-400 text-[11px] transition-colors cursor-pointer px-2"
                >
                  <ImagePlus className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>Drop 1–4 UI shots</span>
                </button>
              ) : (
                <div className="space-y-1.5">
                  {project.brand.screenshots.map((shot, idx) => (
                    <div
                      key={shot.id}
                      className="flex items-center gap-2 p-1 rounded-md bg-[#0E131D] border border-[#222E44]"
                    >
                      <img
                        src={shot.dataUrl}
                        alt={`Product screenshot ${idx + 1}`}
                        className="w-8 h-8 rounded object-cover shrink-0 border border-[#2C374D]"
                      />
                      <select
                        aria-label={`Feature tag for screenshot ${idx + 1}`}
                        value={shot.featureTag || 'general'}
                        onChange={(e) => {
                          const nextTag = e.target.value;
                          onUpdateProject((prev) => ({
                            ...prev,
                            brand: {
                              ...prev.brand,
                              screenshots: prev.brand.screenshots.map((s) =>
                                s.id === shot.id ? { ...s, featureTag: nextTag } : s
                              ),
                            },
                          }));
                        }}
                        className="flex-1 min-w-0 bg-[#090C12] border border-[#253147] rounded px-1.5 py-1 text-[10px] text-slate-200 focus:outline-none focus:border-blue-500"
                      >
                        {featureTagOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        aria-label={`Remove screenshot ${idx + 1}`}
                        onClick={() =>
                          onUpdateProject((prev) => ({
                            ...prev,
                            brand: {
                              ...prev.brand,
                              screenshots: prev.brand.screenshots.filter((s) => s.id !== shot.id),
                            },
                          }))
                        }
                        className="p-1 text-slate-500 hover:text-red-400 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 2. Prominent Visual Direction Selector (3 Distinct Studio Styles) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">Visual Direction</span>
            <span className="text-[11px] text-slate-400">
              {VISUAL_DIRECTION_CONFIG[project.visualDirection].inspiration}
            </span>
          </div>
          <div
            role="group"
            aria-label="Visual Direction studio style"
            className="grid grid-cols-3 gap-1.5"
          >
            {visualDirections.map((mode) => {
              const cfg = VISUAL_DIRECTION_CONFIG[mode];
              const active = project.visualDirection === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectVisualDirection(mode)}
                  className={`px-2 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-600/20 border-blue-500 text-white'
                      : 'bg-[#090C12] border-[#222B3C] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  <div className="text-[11px] font-semibold leading-tight truncate">
                    {cfg.label}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate mt-0.5">
                    {cfg.inspiration}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Creative Prompt Box + Quick-Start Templates */}
        <div className="space-y-2">
          <label
            htmlFor="autopilot-creative-prompt"
            className="block text-xs font-semibold text-slate-200"
          >
            Creative Story Prompt
          </label>

          <div
            role="group"
            aria-label="Quick-start story templates"
            className="grid grid-cols-2 gap-1.5"
          >
            {CREATIVE_QUICK_TEMPLATES.map((tpl) => {
              const isSelected = project.format.storyArc === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      format: { ...prev.format, storyArc: tpl.id },
                      creativePrompt: tpl.buildPrompt(prev.brand.productName),
                    }))
                  }
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-left border transition-colors cursor-pointer truncate ${
                    isSelected
                      ? 'bg-blue-600/20 border-blue-500 text-white'
                      : 'bg-[#090C12] border-[#222B3C] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {tpl.label}
                </button>
              );
            })}
          </div>

          <textarea
            id="autopilot-creative-prompt"
            rows={3}
            value={project.creativePrompt}
            onChange={(e) =>
              onUpdateProject((prev) => ({
                ...prev,
                creativePrompt: e.target.value,
                brand: { ...prev.brand, deepContext: e.target.value },
              }))
            }
            placeholder="Describe the story, problem, or workflows you want to showcase..."
            className="w-full h-[76px] px-3 py-2 bg-[#090C12] border border-[#232C3D] rounded-lg text-xs text-slate-100 placeholder:text-slate-500 leading-[17px] focus:outline-none focus:border-blue-500 resize-none"
          />
        </div>

        {/* 4. Selector Controls: Full 30s-120s Duration, Format, Voice Vibe, Omni Clips & Lyria */}
        <div className="space-y-2.5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-[11px] font-medium text-slate-400">
                Target Runtime
              </span>
              <span className="text-[10px] font-medium text-blue-300 truncate">
                {DURATION_PRESETS.find((p) => p.value === project.targetDurationSec)?.label ||
                  `${project.targetDurationSec}s`}
              </span>
            </div>
            <div
              role="group"
              aria-label="Target trailer duration"
              data-testid="duration-picker"
              className="grid grid-cols-5 gap-1 bg-[#090C12] p-1 rounded-lg border border-[#1E2636]"
            >
              {DURATION_PRESETS.map((preset) => {
                const active = project.targetDurationSec === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    aria-pressed={active}
                    title={preset.label}
                    onClick={() => onChangeDuration(preset.value)}
                    className={`py-1 rounded-md text-xs font-mono tabular-nums font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {preset.value}s
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-12 gap-2.5">
            <div className="col-span-5">
              <span className="block text-[11px] font-medium text-slate-400 mb-1">
                Format
              </span>
              <div
                role="group"
                aria-label="Video aspect ratio"
                className="grid grid-cols-3 gap-1 bg-[#090C12] p-1 rounded-lg border border-[#1E2636]"
              >
                {formats.map((fmt) => {
                  const active = project.format.aspectRatio === fmt;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          format: { ...prev.format, aspectRatio: fmt },
                        }))
                      }
                      className={`py-1 rounded-md text-[11px] font-mono tabular-nums font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {ASPECT_RATIO_DIMENSIONS[fmt].shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="col-span-7">
              <span className="block text-[11px] font-medium text-slate-400 mb-1">
                Voice Vibe
              </span>
              <div
                role="group"
                aria-label="Narrator voice vibe"
                className="grid grid-cols-3 gap-1"
              >
                {voiceVibes.map((vibe) => {
                  const cfg = VOICE_VIBE_CONFIG[vibe];
                  const active = project.voiceVibe === vibe;
                  return (
                    <button
                      key={vibe}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          voiceVibe: vibe,
                          voiceName: cfg.voiceName,
                        }))
                      }
                      className={`px-1.5 py-1.5 rounded-lg text-[10px] font-medium border transition-colors cursor-pointer text-center leading-tight truncate ${
                        active
                          ? 'bg-blue-600/20 border-blue-500 text-white'
                          : 'bg-[#090C12] border-[#222B3C] text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {cfg.label.split(' ')[0]}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Hybrid Cinema Media Controls: Live Gemini Omni 1.2 Flash Video (0x–4x) & Lyria 3.5 Music */}
          <div className="grid grid-cols-12 gap-2 pt-0.5">
            <div className="col-span-7 bg-[#090C12] border border-[#1E2636] rounded-lg px-2 py-1.5 flex items-center justify-between gap-1.5">
              <span className="text-[11px] text-slate-300 flex items-center gap-1 whitespace-nowrap">
                <Film className="w-3 h-3 text-emerald-400 shrink-0" />
                Omni
              </span>
              <div
                role="group"
                aria-label="Generate Gemini Omni 1.2 live video clips count"
                className="flex items-center gap-0.5"
              >
                {brollClipOptions.map((cnt) => {
                  const active = project.veoBrollClipCount === cnt;
                  return (
                    <button
                      key={cnt}
                      type="button"
                      aria-label={cnt === 0 ? 'Omni Live Video Off' : `${cnt} Omni Live Video clips`}
                      aria-pressed={active}
                      onClick={() =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          veoBrollClipCount: cnt,
                        }))
                      }
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums cursor-pointer ${
                        active
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {cnt === 0 ? 'Off' : `${cnt}x`}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              aria-pressed={project.useStudioMusic}
              onClick={() =>
                onUpdateProject((prev) => ({
                  ...prev,
                  useStudioMusic: !prev.useStudioMusic,
                }))
              }
              className={`col-span-5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex items-center justify-between transition-colors cursor-pointer ${
                project.useStudioMusic
                  ? 'bg-blue-600/15 border-blue-500/70 text-slate-100'
                  : 'bg-[#090C12] border-[#1E2636] text-slate-400'
              }`}
            >
              <span className="flex items-center gap-1 truncate">
                <Music className="w-3 h-3 text-sky-400 shrink-0" />
                Lyria 3.5
              </span>
              <span className="font-mono text-[10px]">
                {project.useStudioMusic ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>
        </div>

        {/* 5. One Primary Button: Auto-Produce Studio Film */}
        <div className="sticky bottom-0 z-10 -mx-4 px-4 pt-2.5 pb-1 bg-[#0E1117]/95 backdrop-blur-sm border-t border-[#1E2533]/80 space-y-2.5">
          <button
            type="button"
            disabled={isProducing}
            onClick={() => void onAutoProduce()}
            className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 shadow-lg transition-colors cursor-pointer"
          >
            {isProducing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>
              {isProducing
                ? `Producing ${project.targetDurationSec}s Hybrid Film...`
                : `Auto-Produce ${project.targetDurationSec}s Hybrid Film`}
            </span>
          </button>

          {pipelineStage !== 'idle' && (
            <div className="p-3 rounded-lg bg-[#090C12] border border-[#1E2636] space-y-1.5 text-[11px]">
              {stageSteps.map((step, idx) => {
                const isDone =
                  pipelineStage === 'complete' ||
                  (activeStageOrder > idx && activeStageOrder !== -1);
                const isActive = pipelineStage === step.id;
                return (
                  <div key={step.id} className="space-y-1">
                    <div
                      className={`flex items-center justify-between ${
                        isActive
                          ? 'text-blue-300 font-medium'
                          : isDone
                            ? 'text-emerald-300'
                            : 'text-slate-500'
                      }`}
                    >
                      <span>{step.label}</span>
                      {isActive && <Loader2 className="w-3 h-3 animate-spin text-blue-400" />}
                      {isDone && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                    </div>
                    {isActive && step.id === 'stage2b_media' && mediaProgressText && (
                      <p
                        data-testid="media-live-progress"
                        className="text-[10px] font-mono text-sky-300 pl-2 truncate"
                      >
                        {mediaProgressText}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Real Media Generation Status Report */}
          {project.mediaGenerationReport && (
            <div
              data-testid="media-generation-report"
              className="p-2.5 rounded-lg bg-[#090C12] border border-[#1E2636] space-y-1.5 text-[11px]"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {project.mediaGenerationReport.omniRequested > 0 && (
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-medium ${
                      project.mediaGenerationReport.omniGenerated ===
                      project.mediaGenerationReport.omniRequested
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                        : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                    }`}
                  >
                    Omni Video: {project.mediaGenerationReport.omniGenerated}/
                    {project.mediaGenerationReport.omniRequested} Clips
                  </span>
                )}
                {(project.mediaGenerationReport.omniPhotoFallbacks ?? 0) > 0 && (
                  <span className="px-2 py-0.5 rounded border bg-amber-500/15 border-amber-500/35 text-amber-200 text-[10px] font-medium">
                    Photo Fallback: {project.mediaGenerationReport.omniPhotoFallbacks}
                  </span>
                )}
                {project.mediaGenerationReport.editorialImagesRequested > 0 && (
                  <span className="px-2 py-0.5 rounded border bg-sky-500/15 border-sky-500/35 text-sky-300 text-[10px] font-medium">
                    Nano Banana: {project.mediaGenerationReport.editorialImagesGenerated}/
                    {project.mediaGenerationReport.editorialImagesRequested} Visuals
                  </span>
                )}
                {project.mediaGenerationReport.lyriaModelUsed && (
                  <span className="px-2 py-0.5 rounded border bg-indigo-500/15 border-indigo-500/35 text-indigo-300 text-[10px] font-medium">
                    Music: {project.mediaGenerationReport.lyriaModelUsed}
                  </span>
                )}
              </div>

              {project.mediaGenerationReport.omniErrors.length > 0 && (
                <p className="text-[10px] text-red-300 bg-red-950/30 border border-red-500/30 rounded px-2 py-1 leading-snug">
                  Omni Video Error: {project.mediaGenerationReport.omniErrors[0]}
                </p>
              )}
              {project.mediaGenerationReport.lyriaError && (
                <p className="text-[10px] text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded px-2 py-1 leading-snug">
                  Lyria Error: {project.mediaGenerationReport.lyriaError}
                </p>
              )}
              {project.mediaGenerationReport.editorialErrors.length > 0 && (
                <p className="text-[10px] text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded px-2 py-1 leading-snug">
                  Editorial Image Error: {project.mediaGenerationReport.editorialErrors[0]}
                </p>
              )}
            </div>
          )}

          {project.voQuotaNotice && (
            <p className="text-[11px] text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded-lg px-3 py-2 leading-snug">
              {project.voQuotaNotice}
            </p>
          )}

          {project.vlmCritiqueSummary && !pipelineError && (
            <p className="text-[11px] text-slate-400 leading-snug">
              Director Polish · {project.vlmCritiqueSummary}
            </p>
          )}

          {pipelineError && (
            <p className="text-[11px] text-red-300 bg-red-950/30 border border-red-500/30 rounded-lg px-3 py-2 leading-snug">
              {pipelineError}
            </p>
          )}
        </div>
      </div>
    </aside>
  );
};
