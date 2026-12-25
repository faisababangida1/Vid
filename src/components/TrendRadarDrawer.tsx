import React, { useState } from 'react';
import { ExternalLink, Loader2, Radar, Sparkles, X } from 'lucide-react';
import type {
  DistilledTrendStyle,
  ProductEntity,
  TrendItem,
  VaultHierarchy,
} from '../types/trailer';
import { safeFetchJson } from '../utils/safeFetchJson';

interface TrendRadarDrawerProps {
  open: boolean;
  onClose: () => void;
  activeProduct: ProductEntity;
  onVaultUpdated: (vault: VaultHierarchy) => void;
  onApplyHookToChat: (hookPrompt: string) => void;
}

export const TrendRadarDrawer: React.FC<TrendRadarDrawerProps> = ({
  open,
  onClose,
  activeProduct,
  onVaultUpdated,
  onApplyHookToChat,
}) => {
  const [nicheInput, setNicheInput] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [trends, setTrends] = useState<TrendItem[]>([]);
  const [providerLabel, setProviderLabel] = useState<string>('');
  const [referenceUrl, setReferenceUrl] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [distilled, setDistilled] = useState<DistilledTrendStyle | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  if (!open) return null;

  const handleDiscover = async () => {
    setDiscovering(true);
    setErrorMsg(null);
    try {
      const res = await safeFetchJson<{
        ok?: boolean;
        provider?: string;
        items?: TrendItem[];
        error?: string;
      }>('/api/trends/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: activeProduct.id,
          nicheOverride: nicheInput.trim() || undefined,
        }),
      });
      if (res.ok && res.data?.items) {
        setTrends(res.data.items);
        setProviderLabel(
          res.data.provider === 'nimble_live' ? 'Nimble Live Signal' : 'Niche Benchmark Signal'
        );
      } else {
        setErrorMsg(res.error || res.data?.error || 'Could not fetch niche trends.');
      }
    } finally {
      setDiscovering(false);
    }
  };

  const handleAnalyzeReference = async (targetUrl: string, hookHint?: string, saveToStyleBible = true) => {
    const cleanUrl = targetUrl.trim();
    if (!cleanUrl) return;
    setAnalyzing(true);
    setErrorMsg(null);
    setSavedNotice(null);
    try {
      const res = await safeFetchJson<{
        ok?: boolean;
        distilled?: DistilledTrendStyle;
        savedToVault?: boolean;
        vault?: VaultHierarchy;
        error?: string;
      }>('/api/trends/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: cleanUrl,
          hookHint,
          productId: activeProduct.id,
          saveToStyleBible,
        }),
      });
      if (res.ok && res.data?.distilled) {
        setDistilled(res.data.distilled);
        if (res.data.vault) {
          onVaultUpdated(res.data.vault);
          setSavedNotice(`Saved pacing & retention rules into ${activeProduct.name} StyleBible.`);
        }
      } else {
        setErrorMsg(res.error || res.data?.error || 'Reference extraction failed.');
      }
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="trend-radar-title"
      data-testid="trend-radar-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex justify-end"
    >
      <div className="w-full max-w-xl h-full bg-[#182023] border-l border-[#BFC9C1]/14 flex flex-col overflow-hidden text-[#BFC9C1]">
        <div className="px-5 py-4 border-b border-[#BFC9C1]/10 bg-[#111618] flex items-center justify-between gap-3">
          <div>
            <h2 id="trend-radar-title" className="font-display text-base font-semibold text-[#E6EDE8] flex items-center gap-2">
              <Radar className="w-4 h-4 text-[#FF9E6D]" />
              Trend Radar &amp; Style Distillation
            </h2>
            <p className="text-xs text-[#6E7E7B] mt-0.5">
              Nimble discovery · E2B pacing extraction · Isolated to {activeProduct.name}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close Trend Radar"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#6E7E7B] hover:text-[#E6EDE8] hover:bg-[#1E282C] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Section 1: Nimble Niche Trend Discovery */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[#E6EDE8]">
                1. Discover Trending Niche Hooks
              </h3>
              {providerLabel && <span className="text-[11px] text-[#6E7E7B]">{providerLabel}</span>}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={nicheInput}
                onChange={(e) => setNicheInput(e.target.value)}
                placeholder={`Niche (default: ${activeProduct.tagline.slice(0, 40)}...)`}
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#111618] border border-[#BFC9C1]/14 text-xs text-[#E6EDE8] placeholder:text-[#6E7E7B] focus:outline-none focus:border-[#F4835B]"
              />
              <button
                type="button"
                data-testid="trend-discover-btn"
                disabled={discovering}
                onClick={handleDiscover}
                className="px-3.5 py-2 rounded-lg btn-ember disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {discovering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radar className="w-3.5 h-3.5" />}
                Discover Trends
              </button>
            </div>

            {trends.length > 0 && (
              <div className="space-y-2.5">
                {trends.map((item) => (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-xl bg-[#111618] border border-[#BFC9C1]/12 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#6E7E7B] font-mono tabular-nums">
                      <span>
                        {item.platform.replace('_', ' ')} · {item.viewsLabel} · {item.engagementRate}
                      </span>
                      <span>{item.avgCutSec.toFixed(1)}s avg cut</span>
                    </div>
                    <div className="text-sm font-medium text-[#E6EDE8]">{item.title}</div>
                    <p className="text-xs text-[#BFC9C1] leading-relaxed">“{item.hookText}”</p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        data-testid={`trend-distill-${item.id}`}
                        disabled={analyzing}
                        onClick={() => handleAnalyzeReference(item.url, item.hookText, true)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#182023] hover:bg-[#1E282C] border border-[#F4835B]/35 text-xs text-[#FFF1DC] font-medium cursor-pointer whitespace-nowrap"
                      >
                        Distill into StyleBible
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onApplyHookToChat(
                            `Direct a 25s vertical video for ${activeProduct.name} using this winning hook rhythm (${item.avgCutSec.toFixed(1)}s cuts, ${item.dominantRenderMode}): "${item.hookText}"`
                          );
                          onClose();
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-[#BFC9C1]/14 hover:bg-[#1E282C] text-xs text-[#BFC9C1] cursor-pointer whitespace-nowrap"
                      >
                        Use Hook in Chat
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Section 2: E2B Reference Video URL Extractor */}
          <section className="space-y-3 pt-4 border-t border-[#BFC9C1]/10">
            <h3 className="text-xs font-semibold text-[#E6EDE8]">
              2. Extract Pacing from Any Public Reference URL
            </h3>
            <p className="text-xs text-[#6E7E7B]">
              Paste a public TikTok, Instagram Reel, or YouTube Shorts link. E2B extracts cut cadence and silence drops safely so Gemini updates {activeProduct.name}&apos;s StyleBible.
            </p>
            <div className="flex gap-2">
              <input
                type="url"
                value={referenceUrl}
                onChange={(e) => setReferenceUrl(e.target.value)}
                placeholder="https://www.tiktok.com/@creator/video/..."
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#111618] border border-[#BFC9C1]/14 text-xs text-[#E6EDE8] placeholder:text-[#6E7E7B] focus:outline-none focus:border-[#F4835B]"
              />
              <button
                type="button"
                data-testid="trend-analyze-url-btn"
                disabled={analyzing || !referenceUrl.trim()}
                onClick={() => handleAnalyzeReference(referenceUrl, undefined, true)}
                className="px-3.5 py-2 rounded-lg btn-ember disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                Distill StyleBible
              </button>
            </div>
          </section>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-[#2A1916] border border-[#F4835B]/45 text-xs text-[#FFF1DC]">
              {errorMsg}
            </div>
          )}

          {savedNotice && (
            <div
              data-testid="trend-saved-notice"
              className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200"
            >
              {savedNotice}
            </div>
          )}

          {distilled && (
            <section
              data-testid="trend-distilled-result"
              className="p-4 rounded-xl bg-[#111618] border border-[#BFC9C1]/12 space-y-3"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#E6EDE8]">
                  Distilled StyleBible ({distilled.platform})
                </span>
                <span className="font-mono text-[11px] text-[#6E7E7B] tabular-nums">
                  {distilled.avgCutSec.toFixed(1)}s cuts · {distilled.silenceDropMs}ms silence drop
                </span>
              </div>
              <p className="text-xs text-[#BFC9C1] leading-relaxed">{distilled.hookFormula}</p>
              <div className="space-y-1.5">
                {distilled.retentionRules.map((r, i) => (
                  <div key={i} className="text-xs text-[#BFC9C1] flex items-start gap-2">
                    <span
                      className={`font-mono font-semibold shrink-0 ${
                        r.polarity === 'M+' ? 'text-[#FF9E6D]' : 'text-[#6E7E7B]'
                      }`}
                    >
                      {r.polarity}
                    </span>
                    <span>{r.rule}</span>
                  </div>
                ))}
              </div>
              <div className="text-[11px] text-[#6E7E7B] flex items-center gap-1">
                <ExternalLink className="w-3 h-3" />
                <span className="truncate">{distilled.sourceUrl}</span>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
