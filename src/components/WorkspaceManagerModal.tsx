import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  Download,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CompanyWorkspace, WorkspaceFeaturePillar } from '../types/trailer';
import { exportWorkspaceJson, parseImportedWorkspaceJson } from '../engine/workspaceStore';
import { cleanPublicDomain } from '../engine/brandUtils';

interface WorkspaceManagerModalProps {
  isOpen: boolean;
  workspaces: CompanyWorkspace[];
  activeWorkspaceId: string;
  onClose: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: (ws: CompanyWorkspace) => Promise<void>;
  onUpdateWorkspace: (ws: CompanyWorkspace) => Promise<void>;
  onDuplicateWorkspace: (workspaceId: string) => Promise<void>;
  onDeleteWorkspace: (workspaceId: string) => Promise<void>;
}

function listToLines(items: string[]): string {
  return (items || []).join('\n');
}

function linesToList(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

function createBlankWorkspace(): CompanyWorkspace {
  const id = `ws-${Date.now().toString(36)}`;
  return {
    id,
    companyName: 'New Startup Ltd',
    productName: 'New Product',
    spokenPronunciation: '',
    domain: 'example.com',
    url: 'https://example.com',
    tagline: 'Simple, connected operations without the manual chaos.',
    primaryHex: '#10B981',
    secondaryHex: '#0B3061',
    accentHex: '#38BDF8',
    backgroundHex: '#0A1128',
    fontVibe: 'geometric_sans',
    audienceProfile: 'Founders and operations leads',
    visualCastingAndSetting:
      'Authentic modern business founders and team operators in realistic sunlit local offices, natural candid documentary framing, warm daylight, 35mm cinema lens, zero generic Western stock poses, zero on-screen text.',
    corePainPoints: [
      'Teams waste hours chasing manual updates across spreadsheets and chat groups',
      'Critical handoffs slip through the cracks every week',
    ],
    connectedFeaturesList: [
      {
        id: 'feat-1',
        tag: 'core_workflow',
        title: 'Automated Core Workflow',
        summary: 'Replaces scattered manual steps with one timestamped live record.',
      },
      {
        id: 'feat-2',
        tag: 'live_alerts',
        title: 'Instant Verified Alerts',
        summary: 'Notifies every stakeholder automatically with zero manual follow-up.',
      },
    ],
    realBenefits: ['Save 6+ hours weekly', 'Zero dropped handoffs', 'Full live visibility'],
    forbiddenClaims: ['Do not invent unverified client counts or false certifications'],
    logoUrl: '',
    taggedUIScreenshots: [],
    defaultCTAs: {
      organicCommentCta: 'Comment "PLAYBOOK" below and I will send the exact workflow checklist.',
      commentKeyword: 'PLAYBOOK',
      directProductCta: 'Start your free trial at example.com',
    },
    updatedAt: new Date().toISOString(),
  };
}

export const WorkspaceManagerModal: React.FC<WorkspaceManagerModalProps> = ({
  isOpen,
  workspaces,
  activeWorkspaceId,
  onClose,
  onSelectWorkspace,
  onCreateWorkspace,
  onUpdateWorkspace,
  onDuplicateWorkspace,
  onDeleteWorkspace,
}) => {
  const activeWs =
    workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;

  const [draft, setDraft] = useState<CompanyWorkspace | null>(activeWs);
  const [painsText, setPainsText] = useState('');
  const [benefitsText, setBenefitsText] = useState('');
  const [forbiddenText, setForbiddenText] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen || !activeWs) return;
    setDraft(activeWs);
    setPainsText(listToLines(activeWs.corePainPoints));
    setBenefitsText(listToLines(activeWs.realBenefits));
    setForbiddenText(listToLines(activeWs.forbiddenClaims));
    setStatusMessage(null);
    setErrorMessage(null);
  }, [isOpen, activeWs]);

  if (!isOpen || !draft) return null;

  const handleSaveChanges = async () => {
    setIsSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const cleanDom = cleanPublicDomain(draft.domain || draft.url, 'example.com');
      const updated: CompanyWorkspace = {
        ...draft,
        domain: cleanDom,
        url: `https://${cleanDom}`,
        corePainPoints: linesToList(painsText),
        realBenefits: linesToList(benefitsText),
        forbiddenClaims: linesToList(forbiddenText),
        connectedFeaturesList: draft.connectedFeaturesList
          .map((f, idx) => ({
            ...f,
            tag:
              f.tag
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9_]+/g, '_') || `feature_${idx + 1}`,
            title: f.title.trim() || `Feature ${idx + 1}`,
            summary: f.summary.trim(),
          }))
          .filter((f) => f.title),
        updatedAt: new Date().toISOString(),
      };
      await onUpdateWorkspace(updated);
      setStatusMessage(`Saved "${updated.productName}" profile.`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save workspace.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateNew = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const blank = createBlankWorkspace();
    await onCreateWorkspace(blank);
    setStatusMessage(`Created "${blank.productName}". Customize its details below.`);
  };

  const handleExportJson = () => {
    const json = exportWorkspaceJson({
      ...draft,
      corePainPoints: linesToList(painsText),
      realBenefits: linesToList(benefitsText),
      forbiddenClaims: linesToList(forbiddenText),
    });
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = (draft.productName || 'workspace')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    a.href = url;
    a.download = `${slug}-workspace-profile.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setStatusMessage('Exported workspace profile JSON.');
  };

  const handleImportFile = async (file: File) => {
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const raw = await file.text();
      const imported = parseImportedWorkspaceJson(raw);
      const uniqueImported: CompanyWorkspace = {
        ...imported,
        id: workspaces.some((w) => w.id === imported.id)
          ? `${imported.id}-${Date.now().toString(36).slice(-4)}`
          : imported.id,
      };
      await onCreateWorkspace(uniqueImported);
      setStatusMessage(`Imported workspace "${uniqueImported.productName}".`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Invalid workspace JSON file.');
    }
  };

  const updatePillar = (idx: number, patch: Partial<WorkspaceFeaturePillar>) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            connectedFeaturesList: prev.connectedFeaturesList.map((f, i) =>
              i === idx ? { ...f, ...patch } : f
            ),
          }
        : prev
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Company Workspaces & Brand Database"
      data-testid="workspace-manager-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
    >
      <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl bg-[#111618] border border-[#BFC9C1]/15 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#182023] border-b border-[#BFC9C1]/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Building2 className="w-4 h-4 text-[#F4835B] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#E6EDE8] truncate">
                Company Workspaces &amp; Brand Database
              </h2>
              <p className="text-[11px] text-[#6E7E7B] truncate">
                Switch brands, lock product truths, or export/import reusable startup profiles
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="px-2.5 py-1.5 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-[11px] font-medium text-[#BFC9C1] flex items-center gap-1 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[#F4835B]" />
              <span className="hidden sm:inline">Import JSON</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="px-2.5 py-1.5 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-[11px] font-medium text-[#BFC9C1] flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">Export JSON</span>
            </button>
            <button
              type="button"
              aria-label="Close workspace manager"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#6E7E7B] hover:text-[#E6EDE8] hover:bg-[#1E282C] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body: Left Workspace List + Right Editor */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden">
          {/* Saved Workspaces Rail */}
          <div className="w-full md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-[#BFC9C1]/10 bg-[#141B1E] p-3 space-y-2.5 md:overflow-y-auto">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[#9EB0AA] uppercase tracking-wider">
                Profiles ({workspaces.length})
              </span>
              <button
                type="button"
                data-testid="create-workspace-btn"
                onClick={() => void handleCreateNew()}
                className="px-2 py-1 rounded-md btn-ember text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                New Brand
              </button>
            </div>

            <div className="space-y-1.5">
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspaceId;
                return (
                  <div
                    key={ws.id}
                    className={`rounded-lg border p-2.5 transition-colors ${
                      isActive
                        ? 'bg-[#F4835B]/15 border-[#F4835B]/60 text-[#E6EDE8]'
                        : 'bg-[#111618] border-[#BFC9C1]/10 text-[#BFC9C1] hover:border-[#BFC9C1]/25'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectWorkspace(ws.id)}
                      className="w-full text-left cursor-pointer space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/30"
                            style={{ backgroundColor: ws.primaryHex || '#F4835B' }}
                          />
                          <span className="text-xs font-semibold truncate">{ws.productName}</span>
                        </div>
                        {isActive && <Check className="w-3.5 h-3.5 text-[#F4835B] shrink-0" />}
                      </div>
                      <div className="text-[10px] font-mono text-[#6E7E7B] truncate">
                        {ws.domain} · {ws.connectedFeaturesList.length} workflows
                      </div>
                    </button>

                    <div className="flex items-center justify-end gap-1.5 mt-2 pt-1.5 border-t border-[#BFC9C1]/10">
                      <button
                        type="button"
                        onClick={() => void onDuplicateWorkspace(ws.id)}
                        className="px-1.5 py-0.5 rounded bg-[#182023] hover:bg-[#1E282C] text-[10px] text-[#BFC9C1] flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-2.5 h-2.5" />
                        Duplicate
                      </button>
                      {workspaces.length > 1 && (
                        <button
                          type="button"
                          onClick={() => void onDeleteWorkspace(ws.id)}
                          className="px-1.5 py-0.5 rounded bg-red-950/40 hover:bg-red-900/50 text-[10px] text-red-300 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Active Workspace Editor */}
          <div className="flex-1 p-4 sm:p-5 space-y-4 md:overflow-y-auto">
            {statusMessage && (
              <div className="px-3 py-2 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-200">
                {statusMessage}
              </div>
            )}
            {errorMessage && (
              <div className="px-3 py-2 rounded-lg bg-red-950/40 border border-red-500/40 text-xs text-red-200">
                {errorMessage}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  Company Name
                </label>
                <input
                  type="text"
                  value={draft.companyName}
                  onChange={(e) => setDraft({ ...draft, companyName: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/60"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  Product / Brand Name
                </label>
                <input
                  type="text"
                  data-testid="workspace-product-name-input"
                  value={draft.productName}
                  onChange={(e) => setDraft({ ...draft, productName: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/60"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  Public Website Domain
                </label>
                <input
                  type="text"
                  value={draft.domain}
                  onChange={(e) => setDraft({ ...draft, domain: e.target.value })}
                  placeholder="nguru.org"
                  className="w-full px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-xs font-mono text-emerald-300 focus:outline-none focus:border-[#F4835B]/60"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  TTS Pronunciation Guide (optional)
                </label>
                <input
                  type="text"
                  value={draft.spokenPronunciation}
                  onChange={(e) => setDraft({ ...draft, spokenPronunciation: e.target.value })}
                  placeholder='e.g. "En-goo-roo" (kept off-screen)'
                  className="w-full px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/60"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  Tagline / Positioning
                </label>
                <input
                  type="text"
                  value={draft.tagline}
                  onChange={(e) => setDraft({ ...draft, tagline: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/60"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  Target Audience Profile
                </label>
                <input
                  type="text"
                  value={draft.audienceProfile}
                  onChange={(e) => setDraft({ ...draft, audienceProfile: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/60"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-emerald-300 mb-1">
                Visual Casting &amp; Setting (Injected into Every Omni &amp; Nano Banana Prompt)
              </label>
              <textarea
                rows={3}
                data-testid="workspace-casting-textarea"
                value={draft.visualCastingAndSetting || ''}
                onChange={(e) =>
                  setDraft({ ...draft, visualCastingAndSetting: e.target.value })
                }
                placeholder="Describe exact local people, uniforms/attire, realistic settings, and what to strictly forbid..."
                className="w-full p-2.5 rounded-lg bg-[#182023] border border-emerald-500/35 text-[11px] text-[#E6EDE8] focus:outline-none focus:border-emerald-400 resize-none"
              />
            </div>

            {/* Brand Colors */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {(
                [
                  { key: 'backgroundHex', label: 'Deep Base' },
                  { key: 'secondaryHex', label: 'Brand Navy' },
                  { key: 'primaryHex', label: 'Primary Accent' },
                  { key: 'accentHex', label: 'Highlight' },
                ] as const
              ).map(({ key, label }) => (
                <div
                  key={key}
                  className="p-2 rounded-lg bg-[#182023] border border-[#BFC9C1]/12 flex items-center gap-2"
                >
                  <input
                    type="color"
                    value={draft[key] || '#10B981'}
                    onChange={(e) =>
                      setDraft({ ...draft, [key]: e.target.value.toUpperCase() })
                    }
                    className="w-7 h-7 rounded border border-[#BFC9C1]/20 bg-transparent cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-[10px] text-[#6E7E7B]">{label}</div>
                    <div className="text-[10px] font-mono text-[#E6EDE8] truncate">
                      {draft[key]}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Connected Features / Workflows */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#E6EDE8]">
                  Connected Workflows &amp; Feature Pillars ({draft.connectedFeaturesList.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      connectedFeaturesList: [
                        ...draft.connectedFeaturesList,
                        {
                          id: `feat-${Date.now().toString(36)}`,
                          tag: `feature_${draft.connectedFeaturesList.length + 1}`,
                          title: 'New Connected Workflow',
                          summary: 'Describe what this workflow automates accurately.',
                        },
                      ],
                    })
                  }
                  className="px-2 py-1 rounded bg-[#182023] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-[11px] text-[#F4835B] flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  Add Pillar
                </button>
              </div>
              <div className="space-y-2">
                {draft.connectedFeaturesList.map((feat, idx) => (
                  <div
                    key={feat.id || idx}
                    className="p-2.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/12 grid grid-cols-1 sm:grid-cols-12 gap-2 items-start"
                  >
                    <input
                      type="text"
                      value={feat.tag}
                      onChange={(e) => updatePillar(idx, { tag: e.target.value })}
                      placeholder="feature_tag"
                      className="sm:col-span-3 px-2 py-1 rounded bg-[#111618] border border-[#BFC9C1]/15 text-[11px] font-mono text-emerald-300 focus:outline-none focus:border-[#F4835B]/60"
                    />
                    <input
                      type="text"
                      value={feat.title}
                      onChange={(e) => updatePillar(idx, { title: e.target.value })}
                      placeholder="Workflow title"
                      className="sm:col-span-4 px-2 py-1 rounded bg-[#111618] border border-[#BFC9C1]/15 text-[11px] text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/60"
                    />
                    <div className="sm:col-span-5 flex items-center gap-1.5">
                      <input
                        type="text"
                        value={feat.summary}
                        onChange={(e) => updatePillar(idx, { summary: e.target.value })}
                        placeholder="Verified summary..."
                        className="flex-1 px-2 py-1 rounded bg-[#111618] border border-[#BFC9C1]/15 text-[11px] text-[#BFC9C1] focus:outline-none focus:border-[#F4835B]/60"
                      />
                      {draft.connectedFeaturesList.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Remove workflow ${feat.title}`}
                          onClick={() =>
                            setDraft({
                              ...draft,
                              connectedFeaturesList: draft.connectedFeaturesList.filter(
                                (_, i) => i !== idx
                              ),
                            })
                          }
                          className="p-1 text-[#6E7E7B] hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Pains, Benefits, Forbidden Claims */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  Core Pain Points (1 per line)
                </label>
                <textarea
                  rows={4}
                  value={painsText}
                  onChange={(e) => setPainsText(e.target.value)}
                  className="w-full p-2.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-[11px] text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/60 resize-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  Real Benefits (1 per line)
                </label>
                <textarea
                  rows={4}
                  value={benefitsText}
                  onChange={(e) => setBenefitsText(e.target.value)}
                  className="w-full p-2.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-[11px] text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/60 resize-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-amber-300 mb-1">
                  Forbidden Claims / Guardrails
                </label>
                <textarea
                  rows={4}
                  value={forbiddenText}
                  onChange={(e) => setForbiddenText(e.target.value)}
                  className="w-full p-2.5 rounded-lg bg-[#182023] border border-amber-500/35 text-[11px] text-amber-100 focus:outline-none focus:border-amber-400 resize-none"
                />
              </div>
            </div>

            {/* Default CTAs */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  Organic Comment Keyword
                </label>
                <input
                  type="text"
                  value={draft.defaultCTAs.commentKeyword}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      defaultCTAs: { ...draft.defaultCTAs, commentKeyword: e.target.value },
                    })
                  }
                  placeholder="PLAYBOOK"
                  className="w-full px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-xs font-mono text-emerald-300 focus:outline-none focus:border-[#F4835B]/60"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  Organic Story Ending CTA
                </label>
                <input
                  type="text"
                  value={draft.defaultCTAs.organicCommentCta}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      defaultCTAs: { ...draft.defaultCTAs, organicCommentCta: e.target.value },
                    })
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/60"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#9EB0AA] mb-1">
                  Direct Product Ad CTA
                </label>
                <input
                  type="text"
                  value={draft.defaultCTAs.directProductCta}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      defaultCTAs: { ...draft.defaultCTAs, directProductCta: e.target.value },
                    })
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/60"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-[#182023] border-t border-[#BFC9C1]/10 flex items-center justify-between gap-3">
          <span className="text-[11px] text-[#6E7E7B]">
            Active Brand: <strong className="text-[#E6EDE8]">{draft.productName}</strong> ({draft.domain})
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-xs font-medium text-[#BFC9C1] cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              data-testid="save-workspace-btn"
              disabled={isSaving}
              onClick={() => void handleSaveChanges()}
              className="px-4 py-1.5 rounded-lg btn-ember disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {isSaving ? 'Saving...' : 'Save Workspace'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
