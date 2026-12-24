import React, { useRef, useState } from 'react';
import {
  Building2,
  Check,
  Globe,
  ImagePlus,
  Loader2,
  Save,
  Settings2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { BrandProfile, CompanyWorkspace, UploadedScreenshot } from '../types/trailer';
import { cleanPublicDomain } from '../engine/brandUtils';

interface BrandWorkspaceDrawerProps {
  isOpen: boolean;
  workspaces: CompanyWorkspace[];
  activeWorkspace: CompanyWorkspace;
  brand: BrandProfile;
  isBrandSaved: boolean;
  isExtractingBrand: boolean;
  onClose: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onOpenFullWorkspaceManager: () => void;
  onUpdateBrand: (patch: Partial<BrandProfile>) => void;
  onSaveBrandKit: () => Promise<void>;
  onExtractBrand: (url: string) => Promise<void>;
  onUploadLogo: (file: File) => Promise<void>;
  onUploadScreenshots: (files: FileList) => Promise<void>;
  onRemoveScreenshot: (id: string) => void;
  onUpdateScreenshotTag: (id: string, featureTag: string) => void;
}

export const BrandWorkspaceDrawer: React.FC<BrandWorkspaceDrawerProps> = ({
  isOpen,
  workspaces,
  activeWorkspace,
  brand,
  isBrandSaved,
  isExtractingBrand,
  onClose,
  onSelectWorkspace,
  onOpenFullWorkspaceManager,
  onUpdateBrand,
  onSaveBrandKit,
  onExtractBrand,
  onUploadLogo,
  onUploadScreenshots,
  onRemoveScreenshot,
  onUpdateScreenshotTag,
}) => {
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const shotsInputRef = useRef<HTMLInputElement | null>(null);
  const [urlInput, setUrlInput] = useState(brand.url || `https://${activeWorkspace.domain}`);
  const [isSaving, setIsSaving] = useState(false);

  if (!isOpen) return null;

  const featureTagOptions = activeWorkspace.connectedFeaturesList || [];

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSaveBrandKit();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Brand Kit and Company Workspaces"
      data-testid="brand-workspace-drawer"
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
    >
      <div className="flex-1" onClick={onClose} aria-hidden="true" />
      <aside className="w-full max-w-md h-full bg-[#0C1018] border-l border-[#1E2738] shadow-2xl flex flex-col overflow-hidden">
        {/* Drawer Header */}
        <div className="px-4 py-3.5 bg-[#101622] border-b border-[#1E2738] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Building2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-100 truncate">
                Brand Kit &amp; Workspaces
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {activeWorkspace.productName} · {cleanPublicDomain(brand.publicDomain || activeWorkspace.domain)}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Brand and Workspaces drawer"
            data-testid="close-brand-drawer-btn"
            onClick={onClose}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-[#1A2232] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {/* Section 1: Company Workspace Switcher */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="drawer-workspace-select"
                className="text-[11px] font-semibold uppercase tracking-wider text-slate-400"
              >
                Active Company Workspace
              </label>
              <button
                type="button"
                data-testid="open-full-workspace-manager-btn"
                onClick={() => {
                  onClose();
                  onOpenFullWorkspaceManager();
                }}
                className="text-[11px] font-medium text-sky-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5" />
                Manage All ({workspaces.length})
              </button>
            </div>
            <select
              id="drawer-workspace-select"
              data-testid="drawer-workspace-select"
              value={activeWorkspace.id}
              onChange={(e) => onSelectWorkspace(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#090C12] border border-[#243047] text-xs font-medium text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.productName} ({ws.domain})
                </option>
              ))}
            </select>
          </section>

          {/* Section 2: Brand Identity & Website */}
          <section className="space-y-3 pt-3 border-t border-[#1A2232]">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Brand Identity
              </h3>
              {isBrandSaved && (
                <span className="text-[11px] text-emerald-400 flex items-center gap-1">
                  <Check className="w-3 h-3" /> Saved
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Brand Name</label>
                <input
                  type="text"
                  value={brand.productName}
                  onChange={(e) => onUpdateBrand({ productName: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg bg-[#090C12] border border-[#243047] text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Public Domain</label>
                <input
                  type="text"
                  value={brand.publicDomain || cleanPublicDomain(brand.url)}
                  onChange={(e) =>
                    onUpdateBrand({
                      publicDomain: e.target.value,
                      url: `https://${cleanPublicDomain(e.target.value)}`,
                    })
                  }
                  placeholder="nguru.org"
                  className="w-full h-9 px-2.5 rounded-lg bg-[#090C12] border border-[#243047] text-xs font-mono text-emerald-300 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Voiceover Pronunciation (off-screen TTS only)
              </label>
              <input
                type="text"
                value={brand.spokenPronunciation || ''}
                onChange={(e) => onUpdateBrand({ spokenPronunciation: e.target.value })}
                placeholder="En-goo-roo"
                className="w-full h-9 px-2.5 rounded-lg bg-[#090C12] border border-[#243047] text-xs text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Extract brand from website */}
            <div className="flex gap-2">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://nguru.org"
                className="flex-1 h-9 px-2.5 rounded-lg bg-[#090C12] border border-[#243047] text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                disabled={isExtractingBrand}
                onClick={() => void onExtractBrand(urlInput)}
                className="px-3 h-9 rounded-lg bg-[#162033] hover:bg-[#1E2B44] border border-[#2B3B58] text-xs font-medium text-slate-200 flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
              >
                {isExtractingBrand ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe className="w-3.5 h-3.5 text-sky-400" />
                )}
                Scan
              </button>
            </div>
          </section>

          {/* Section 3: Local Visual Casting & Setting */}
          <section className="space-y-2 pt-3 border-t border-[#1A2232]">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              Local Visual Casting &amp; Setting
            </label>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Automatically injected into every Omni video &amp; Nano Banana still prompt so visuals always match your real audience.
            </p>
            <textarea
              rows={4}
              data-testid="drawer-casting-textarea"
              value={brand.visualCastingAndSetting || activeWorkspace.visualCastingAndSetting || ''}
              onChange={(e) => onUpdateBrand({ visualCastingAndSetting: e.target.value })}
              className="w-full p-2.5 rounded-lg bg-[#090C12] border border-emerald-500/35 text-xs text-slate-100 leading-relaxed focus:outline-none focus:border-emerald-400 resize-none"
            />
          </section>

          {/* Section 4: Logo & Palette */}
          <section className="space-y-3 pt-3 border-t border-[#1A2232]">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Logo &amp; Brand Colors
            </h3>

            <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[#090C12] border border-[#1E2738]">
              <div className="w-12 h-12 rounded-lg bg-[#121826] border border-[#253147] flex items-center justify-center overflow-hidden shrink-0">
                {brand.cleanedLogoDataUrl || brand.logoUrl ? (
                  <img
                    src={brand.cleanedLogoDataUrl || brand.logoUrl}
                    alt={`${brand.productName} logo`}
                    className="w-full h-full object-contain p-1"
                  />
                ) : (
                  <span className="text-sm font-bold text-emerald-400">
                    {(brand.productName || 'P').charAt(0)}
                  </span>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-xs font-medium text-slate-200 truncate">
                  {brand.cleanedLogoDataUrl || brand.logoUrl ? 'Brand Logo Active' : 'No Logo Uploaded'}
                </div>
                <div className="text-[11px] text-slate-500">
                  PNG/SVG auto-cleaned for closing card
                </div>
              </div>
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void onUploadLogo(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => logoInputRef.current?.click()}
                className="px-3 h-9 rounded-lg bg-[#162033] hover:bg-[#1E2B44] border border-[#2B3B58] text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Upload className="w-3.5 h-3.5 text-sky-400" />
                Logo
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { key: 'secondaryHex', label: 'Brand Navy' },
                  { key: 'primaryHex', label: 'Primary' },
                  { key: 'accentHex', label: 'Accent' },
                ] as const
              ).map(({ key, label }) => (
                <div
                  key={key}
                  className="p-2 rounded-lg bg-[#090C12] border border-[#1E2738] flex items-center gap-2"
                >
                  <input
                    type="color"
                    value={brand[key] || '#10B981'}
                    onChange={(e) => onUpdateBrand({ [key]: e.target.value.toUpperCase() })}
                    className="w-6 h-6 rounded border border-[#2B3B58] bg-transparent cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-400">{label}</div>
                    <div className="text-[10px] font-mono text-slate-200 truncate">
                      {brand[key]}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 5: Tagged Real UI Screenshots */}
          <section className="space-y-2.5 pt-3 border-t border-[#1A2232]">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Tagged UI Screenshots ({brand.screenshots.length})
              </h3>
              <input
                ref={shotsInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    void onUploadScreenshots(e.target.files);
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => shotsInputRef.current?.click()}
                className="px-2.5 h-8 rounded-lg bg-[#162033] hover:bg-[#1E2B44] border border-[#2B3B58] text-[11px] font-medium text-sky-300 flex items-center gap-1 cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                Add UI
              </button>
            </div>

            {brand.screenshots.length === 0 ? (
              <p className="text-[11px] text-slate-500 bg-[#090C12] border border-[#1A2232] rounded-lg p-3">
                Upload real product screenshots and tag them to a workflow so they appear at the exact matching beat.
              </p>
            ) : (
              <div className="space-y-2">
                {brand.screenshots.map((shot: UploadedScreenshot) => (
                  <div
                    key={shot.id}
                    className="p-2 rounded-lg bg-[#090C12] border border-[#1E2738] flex items-center gap-2.5"
                  >
                    <img
                      src={shot.dataUrl}
                      alt={shot.name}
                      className="w-10 h-14 object-cover rounded border border-[#243047] shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="text-[11px] text-slate-200 truncate">{shot.name}</div>
                      <select
                        value={shot.featureTag || 'general'}
                        onChange={(e) => onUpdateScreenshotTag(shot.id, e.target.value)}
                        className="w-full h-7 px-2 rounded bg-[#101624] border border-[#243047] text-[10px] font-mono text-emerald-300 focus:outline-none"
                      >
                        <option value="general">general (overview)</option>
                        {featureTagOptions.map((f) => (
                          <option key={f.id} value={f.tag}>
                            {f.tag} · {f.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove screenshot ${shot.name}`}
                      onClick={() => onRemoveScreenshot(shot.id)}
                      className="p-1.5 text-slate-500 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Drawer Footer */}
        <div className="px-4 py-3 bg-[#101622] border-t border-[#1E2738] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3 h-10 rounded-lg bg-[#161F30] hover:bg-[#1E2A40] border border-[#28354D] text-xs font-medium text-slate-200 cursor-pointer"
          >
            Done
          </button>
          <button
            type="button"
            data-testid="drawer-save-brand-btn"
            disabled={isSaving}
            onClick={() => void handleSave()}
            className="px-4 h-10 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Save Brand Kit
          </button>
        </div>
      </aside>
    </div>
  );
};
