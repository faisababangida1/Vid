import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Database,
  Globe,
  HardDrive,
  ImagePlus,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { cleanPublicDomain } from '../engine/brandUtils';
import type { CompanyEntity, ProductEntity, SubBrandEntity } from '../types/trailer';
import { safeFetchJson } from '../utils/safeFetchJson';

export interface BrandOnboardingSubmission {
  companyName: string;
  productName: string;
  url: string;
  knowledge: string;
  audienceProfile: string;
  logoDataUrl?: string;
  logoUrl?: string;
}

interface BrandOnboardingModalProps {
  open: boolean;
  activeCompany: CompanyEntity;
  activeSubBrand: SubBrandEntity;
  activeProduct: ProductEntity;
  storageInfo: { dbProvider: string; vectorProvider: string; objectStorage: string };
  onSaveOnboarding: (
    submission: BrandOnboardingSubmission
  ) => Promise<{ ok: boolean; persistedToPostgres: boolean; storedInIdb: boolean; error?: string }>;
  onDismiss: () => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read logo file.'));
    reader.readAsDataURL(file);
  });
}

export const BrandOnboardingModal: React.FC<BrandOnboardingModalProps> = ({
  open,
  activeCompany,
  activeSubBrand,
  activeProduct,
  storageInfo,
  onSaveOnboarding,
  onDismiss,
}) => {
  const [companyName, setCompanyName] = useState(activeCompany.name || '');
  const [productName, setProductName] = useState(activeProduct.name || '');
  const [websiteUrl, setWebsiteUrl] = useState(activeProduct.url || `https://${activeProduct.domain}`);
  const [knowledge, setKnowledge] = useState(
    [
      activeProduct.tagline,
      activeProduct.corePainPoints?.[0] ? `Pain solved: ${activeProduct.corePainPoints[0]}` : '',
      activeProduct.realBenefits?.[0] ? `Key benefit: ${activeProduct.realBenefits[0]}` : '',
    ]
      .filter(Boolean)
      .join('\n')
  );
  const [audienceProfile, setAudienceProfile] = useState(activeProduct.audienceProfile || '');
  const [logoPreview, setLogoPreview] = useState(
    activeSubBrand.cleanedLogoDataUrl || activeSubBrand.logoUrl || ''
  );
  const [pendingLogoDataUrl, setPendingLogoDataUrl] = useState<string | undefined>(undefined);

  const [extracting, setExtracting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setCompanyName(activeCompany.name || '');
    setProductName(activeProduct.name || '');
    setWebsiteUrl(activeProduct.url || (activeProduct.domain ? `https://${activeProduct.domain}` : ''));
    setKnowledge(
      [
        activeProduct.tagline,
        activeProduct.corePainPoints?.[0] ? `Pain solved: ${activeProduct.corePainPoints[0]}` : '',
        activeProduct.realBenefits?.[0] ? `Key benefit: ${activeProduct.realBenefits[0]}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    );
    setAudienceProfile(activeProduct.audienceProfile || '');
    setLogoPreview(activeSubBrand.cleanedLogoDataUrl || activeSubBrand.logoUrl || '');
    setPendingLogoDataUrl(undefined);
    setFeedback(null);
  }, [open, activeCompany, activeSubBrand, activeProduct]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onDismiss]);

  if (!open) return null;

  const handleAutoFillFromUrl = async () => {
    const clean = cleanPublicDomain(websiteUrl, '');
    if (!clean) {
      setFeedback({ kind: 'error', text: 'Enter a valid public website URL first (e.g. yourbrand.com).' });
      return;
    }
    setExtracting(true);
    setFeedback(null);
    const res = await safeFetchJson<{
      brand?: { productName?: string; tagline?: string; logoUrl?: string; url?: string };
    }>('/api/extract-brand', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `https://${clean}` }),
    });
    setExtracting(false);
    if (!res.ok || !res.data?.brand) {
      setFeedback({
        kind: 'error',
        text: res.error || 'Could not auto-extract brand details from that URL.',
      });
      return;
    }
    const b = res.data.brand;
    if (b.productName) setProductName(b.productName);
    if (b.tagline) setKnowledge((prev) => (prev.trim() ? `${b.tagline}\n${prev}` : b.tagline || ''));
    if (b.logoUrl) setLogoPreview(b.logoUrl);
    setFeedback({ kind: 'ok', text: `Loaded brand metadata from ${clean}.` });
  };

  const handlePickLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
      setFeedback({ kind: 'error', text: 'Please upload a PNG, JPG, WebP, or GIF logo image.' });
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setFeedback({ kind: 'error', text: 'Logo must be under 6 MB.' });
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setLogoPreview(dataUrl);
      setPendingLogoDataUrl(dataUrl);
      setFeedback(null);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not read logo image.',
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedBrand = companyName.trim();
    const trimmedProduct = productName.trim();
    if (!trimmedBrand || !trimmedProduct) {
      setFeedback({ kind: 'error', text: 'Brand Name and Product Name are required.' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    const result = await onSaveOnboarding({
      companyName: trimmedBrand,
      productName: trimmedProduct,
      url: websiteUrl.trim(),
      knowledge: knowledge.trim(),
      audienceProfile: audienceProfile.trim(),
      logoDataUrl: pendingLogoDataUrl,
      logoUrl: pendingLogoDataUrl ? undefined : logoPreview || undefined,
    });
    setSaving(false);

    if (!result.ok) {
      setFeedback({
        kind: 'error',
        text: result.error || 'Saved locally in IndexedDB, but server sync failed.',
      });
      return;
    }

    const savedTargets: string[] = [];
    if (result.persistedToPostgres) savedTargets.push('Yandex PostgreSQL');
    if (storageInfo.objectStorage === 's3_yandex' && pendingLogoDataUrl) savedTargets.push('Yandex S3');
    if (result.storedInIdb) savedTargets.push('Browser IndexedDB');

    setFeedback({
      kind: 'ok',
      text: `Saved permanently (${savedTargets.join(' + ') || 'Local Vault'}).`,
    });
    setTimeout(() => onDismiss(), 550);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="brand-onboarding-title"
      data-testid="brand-onboarding-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div className="w-full max-w-lg max-h-[92vh] rounded-2xl bg-[#182023] border border-[#BFC9C1]/15 shadow-2xl flex flex-col overflow-hidden text-[#BFC9C1]">
        {/* Header */}
        <div className="px-5 py-4 bg-[#111618] border-b border-[#BFC9C1]/10 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#182023] border border-[#F4835B]/35 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4 text-[#FF9E6D]" />
            </div>
            <div className="min-w-0">
              <h2
                id="brand-onboarding-title"
                className="font-display text-sm font-semibold text-[#E6EDE8] truncate"
              >
                Brand &amp; Knowledge Vault Setup
              </h2>
              <p className="text-[11px] text-[#6E7E7B] truncate">
                Saved permanently across serverless restarts
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="close-onboarding-btn"
            aria-label="Close Brand Setup"
            onClick={onDismiss}
            className="w-8 h-8 rounded-lg text-[#6E7E7B] hover:text-[#E6EDE8] hover:bg-[#1E282C] inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="onboarding-company"
                className="block text-[11px] font-medium text-[#BFC9C1] mb-1"
              >
                Brand / Company Name
              </label>
              <input
                id="onboarding-company"
                data-testid="onboarding-company-input"
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Your Company"
                className="w-full h-9 px-3 rounded-lg bg-[#111618] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/65"
              />
            </div>

            <div>
              <label
                htmlFor="onboarding-product"
                className="block text-[11px] font-medium text-[#BFC9C1] mb-1"
              >
                Product Name
              </label>
              <input
                id="onboarding-product"
                data-testid="onboarding-product-input"
                type="text"
                required
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="e.g. Your Product"
                className="w-full h-9 px-3 rounded-lg bg-[#111618] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/65"
              />
            </div>
          </div>

          {/* Website URL + Optional Auto-Fill */}
          <div>
            <label
              htmlFor="onboarding-url"
              className="block text-[11px] font-medium text-[#BFC9C1] mb-1"
            >
              Website URL
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Globe className="w-3.5 h-3.5 text-[#6E7E7B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="onboarding-url"
                  data-testid="onboarding-url-input"
                  type="text"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://yourbrand.com"
                  className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#111618] border border-[#BFC9C1]/15 text-xs font-mono text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/65"
                />
              </div>
              <button
                type="button"
                disabled={extracting}
                onClick={() => void handleAutoFillFromUrl()}
                className="h-9 px-3 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-[11px] font-medium text-[#FF9E6D] inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
              >
                {extracting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>Auto-Fill</span>
              </button>
            </div>
          </div>

          {/* Brand & Product Knowledge */}
          <div>
            <label
              htmlFor="onboarding-knowledge"
              className="block text-[11px] font-medium text-[#BFC9C1] mb-1"
            >
              Brand &amp; Product Knowledge (what it does, pain points solved, proof)
            </label>
            <textarea
              id="onboarding-knowledge"
              data-testid="onboarding-knowledge-input"
              rows={3}
              value={knowledge}
              onChange={(e) => setKnowledge(e.target.value)}
              placeholder="Describe what your product does, the exact pain points it eliminates, and verified claims the AI Director should stick to..."
              className="w-full p-2.5 rounded-lg bg-[#111618] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/65 resize-none leading-relaxed"
            />
          </div>

          {/* Target Audience + Logo Upload Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
            <div>
              <label
                htmlFor="onboarding-audience"
                className="block text-[11px] font-medium text-[#BFC9C1] mb-1"
              >
                Target Audience
              </label>
              <input
                id="onboarding-audience"
                data-testid="onboarding-audience-input"
                type="text"
                value={audienceProfile}
                onChange={(e) => setAudienceProfile(e.target.value)}
                placeholder="e.g. School founders & bursars"
                className="w-full h-9 px-3 rounded-lg bg-[#111618] border border-[#BFC9C1]/15 text-xs text-[#E6EDE8] focus:outline-none focus:border-[#F4835B]/65"
              />
            </div>

            <div>
              <span className="block text-[11px] font-medium text-[#BFC9C1] mb-1">
                Brand Logo (PNG / WebP / JPG)
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                data-testid="onboarding-logo-file-input"
                onChange={(e) => void handlePickLogo(e)}
                className="hidden"
              />
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-lg bg-[#111618] border border-[#BFC9C1]/15 flex items-center justify-center overflow-hidden shrink-0">
                  {logoPreview ? (
                    <img
                      src={logoPreview}
                      alt="Brand logo preview"
                      className="w-full h-full object-contain p-1"
                    />
                  ) : (
                    <ImagePlus className="w-4 h-4 text-[#6E7E7B]" />
                  )}
                </div>
                <button
                  type="button"
                  data-testid="onboarding-upload-logo-btn"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 h-9 px-3 rounded-lg bg-[#111618] hover:bg-[#1E282C] border border-[#BFC9C1]/15 text-xs font-medium text-[#E6EDE8] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5 text-[#FF9E6D]" />
                  <span>{logoPreview ? 'Change Logo' : 'Upload Logo'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Persistence Summary Strip */}
          <div className="p-3 rounded-xl bg-[#111618] border border-[#BFC9C1]/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-[#BFC9C1]">
              <Database className="w-3.5 h-3.5 text-[#FF9E6D]" />
              <span>
                {storageInfo.dbProvider === 'yandex_postgres'
                  ? 'Yandex PostgreSQL + S3'
                  : 'Server Vault Sync'}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-emerald-300">
              <HardDrive className="w-3.5 h-3.5" />
              <span>Browser IndexedDB Locked</span>
            </span>
          </div>

          {feedback && (
            <div
              data-testid="onboarding-feedback"
              className={`px-3 py-2 rounded-lg border text-xs flex items-start gap-2 ${
                feedback.kind === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                  : 'bg-[#2A1916] border-[#F4835B]/45 text-[#FFF1DC]'
              }`}
            >
              {feedback.kind === 'ok' && (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="pt-2 border-t border-[#BFC9C1]/10 flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="onboarding-skip-btn"
              onClick={onDismiss}
              className="h-9 px-3 rounded-lg text-xs text-[#6E7E7B] hover:text-[#E6EDE8] cursor-pointer"
            >
              Skip for now
            </button>

            <button
              type="submit"
              data-testid="onboarding-save-btn"
              disabled={saving}
              className="h-9 px-4 rounded-lg btn-ember text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving…</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Save Brand Permanently</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
