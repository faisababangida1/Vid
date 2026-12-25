import React, { useState } from 'react';
import { Building2, Check, Layers, Package, Plus, ShieldCheck, X } from 'lucide-react';
import {
  DEFAULT_STYLE_BIBLE,
  type CompanyEntity,
  type ProductEntity,
  type SubBrandEntity,
  type TasteMemoryItem,
  type VaultHierarchy,
} from '../types/trailer';

interface BrandVaultModalProps {
  open: boolean;
  onClose: () => void;
  vault: VaultHierarchy;
  activeCompany: CompanyEntity;
  activeSubBrand: SubBrandEntity;
  activeProduct: ProductEntity;
  activeMemory: TasteMemoryItem[];
  storageInfo: { dbProvider: string; vectorProvider: string; objectStorage: string };
  onSelectProduct: (productId: string) => void;
  onSaveVault: (next: VaultHierarchy, notifySwitch?: boolean) => Promise<unknown>;
  onRecordMemory: (polarity: 'M+' | 'M-', lesson: string) => Promise<boolean>;
  onOpenOnboarding?: () => void;
}

export const BrandVaultModal: React.FC<BrandVaultModalProps> = ({
  open,
  onClose,
  vault,
  activeCompany,
  activeSubBrand,
  activeProduct,
  activeMemory,
  storageInfo,
  onSelectProduct,
  onSaveVault,
  onRecordMemory,
  onOpenOnboarding,
}) => {
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newSubBrandName, setNewSubBrandName] = useState('');
  const [newProductName, setNewProductName] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [newTagline, setNewTagline] = useState('');
  const [newPrimaryHex, setNewPrimaryHex] = useState('#3B82F6');
  const [newRuleText, setNewRuleText] = useState('');
  const [newRulePolarity, setNewRulePolarity] = useState<'M+' | 'M-'>('M+');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const handleCreateIsolatedProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const companyLabel = newCompanyName.trim() || activeCompany.name;
    const subBrandLabel = newSubBrandName.trim() || `${companyLabel} Studio`;
    const productLabel = newProductName.trim();
    if (!productLabel) return;

    setSaving(true);
    try {
      const slug = productLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 28);
      const stamp = Date.now().toString(36);
      const companyId = `co-${slug}-${stamp}`;
      const subBrandId = `sb-${slug}-${stamp}`;
      const productId = `prod-${slug}-${stamp}`;
      const cleanDom = (newDomain.trim() || `${slug}.example`).replace(/^https?:\/\//i, '');

      const nextVault: VaultHierarchy = {
        activeCompanyId: companyId,
        activeSubBrandId: subBrandId,
        activeProductId: productId,
        companies: [
          ...vault.companies,
          {
            id: companyId,
            name: companyLabel,
            industry: 'Software & Digital Products',
            defaultRegion: 'Global English',
            createdAt: new Date().toISOString(),
          },
        ],
        subBrands: [
          ...vault.subBrands,
          {
            id: subBrandId,
            companyId,
            name: subBrandLabel,
            voiceTone: 'Crisp, grounded, modern clarity',
            primaryHex: newPrimaryHex,
            secondaryHex: '#1E293B',
            accentHex: '#38BDF8',
            backgroundHex: '#090D16',
            fontVibe: 'geometric_sans',
            logoUrl: '',
          },
        ],
        products: [
          ...vault.products,
          {
            id: productId,
            companyId,
            subBrandId,
            workspaceId: `ws-${slug}-${stamp}`,
            name: productLabel,
            domain: cleanDom,
            url: `https://${cleanDom}`,
            tagline: newTagline.trim() || `${productLabel} simplifies daily workflows.`,
            audienceProfile: 'Founders, operators, and modern teams',
            visualCastingAndSetting: 'Clean contemporary studio environment in natural light',
            corePainPoints: ['Manual bottlenecks slowing weekly execution'],
            connectedFeaturesList: [
              {
                id: 'feat-core-1',
                tag: 'core_workflow',
                title: `${productLabel} Live Flow`,
                summary: `Automates key operations inside ${productLabel}.`,
              },
            ],
            realBenefits: ['Faster execution with zero manual handoffs'],
            forbiddenClaims: [],
            assets: [],
            defaultCTAs: {
              organicCommentCta: 'Comment "SYSTEM" for our 1-page playbook.',
              commentKeyword: 'SYSTEM',
              directProductCta: `Explore ${productLabel} at ${cleanDom}`,
            },
            styleBible: { ...DEFAULT_STYLE_BIBLE, learnedRules: [] },
            updatedAt: new Date().toISOString(),
          },
        ],
        tasteMemory: vault.tasteMemory,
      };

      await onSaveVault(nextVault, true);
      setNewCompanyName('');
      setNewSubBrandName('');
      setNewProductName('');
      setNewDomain('');
      setNewTagline('');
      setShowCreateForm(false);
    } finally {
      setSaving(false);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleText.trim()) return;
    setSaving(true);
    try {
      await onRecordMemory(newRulePolarity, newRuleText.trim());
      setNewRuleText('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="brand-vault-title"
      data-testid="brand-vault-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-4xl max-h-[88vh] bg-[#182023] border border-[#BFC9C1]/14 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-[#BFC9C1]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#BFC9C1]/10 bg-[#111618] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 id="brand-vault-title" className="font-display text-base font-semibold text-[#E6EDE8]">
              Multi-Brand Vault
            </h2>
            <p className="text-xs text-[#6E7E7B] mt-0.5">
              Strict Company → Sub-Brand → Product isolation · {storageInfo.dbProvider === 'yandex_postgres' ? 'Yandex PostgreSQL' : 'Local Vault'} · {storageInfo.objectStorage === 's3_yandex' ? 'Yandex S3' : 'Local Assets'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenOnboarding && (
              <button
                type="button"
                data-testid="vault-open-onboarding-btn"
                onClick={onOpenOnboarding}
                className="px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/18 hover:border-[#F4835B]/50 text-xs font-medium text-[#E6EDE8] cursor-pointer whitespace-nowrap"
              >
                Quick Brand Setup
              </button>
            )}
            <button
              type="button"
              data-testid="vault-new-product-toggle"
              onClick={() => setShowCreateForm((v) => !v)}
              className="px-3 py-1.5 rounded-lg btn-ember text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Brand / Product
            </button>
            <button
              type="button"
              aria-label="Close Brand Vault"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#6E7E7B] hover:text-[#E6EDE8] hover:bg-[#1E282C] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {showCreateForm && (
            <form
              onSubmit={handleCreateIsolatedProduct}
              data-testid="vault-create-form"
              className="p-4 rounded-xl bg-[#111618] border border-[#BFC9C1]/12 space-y-3"
            >
              <div className="text-xs font-semibold text-[#E6EDE8]">
                Add Isolated Company › Sub-Brand › Product
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#6E7E7B]">Company</span>
                  <input
                    type="text"
                    value={newCompanyName}
                    onChange={(e) => setNewCompanyName(e.target.value)}
                    placeholder="e.g. Horizon Health Ltd"
                    className="w-full px-3 py-2 rounded-lg bg-[#182023] border border-[#BFC9C1]/14 text-xs text-[#E6EDE8] placeholder:text-[#6E7E7B] focus:outline-none focus:border-[#F4835B]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#6E7E7B]">Sub-Brand</span>
                  <input
                    type="text"
                    value={newSubBrandName}
                    onChange={(e) => setNewSubBrandName(e.target.value)}
                    placeholder="e.g. Horizon Clinics"
                    className="w-full px-3 py-2 rounded-lg bg-[#182023] border border-[#BFC9C1]/14 text-xs text-[#E6EDE8] placeholder:text-[#6E7E7B] focus:outline-none focus:border-[#F4835B]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#6E7E7B]">Product Name *</span>
                  <input
                    type="text"
                    required
                    value={newProductName}
                    onChange={(e) => setNewProductName(e.target.value)}
                    placeholder="e.g. CareFlow Desk"
                    className="w-full px-3 py-2 rounded-lg bg-[#182023] border border-[#BFC9C1]/14 text-xs text-[#E6EDE8] placeholder:text-[#6E7E7B] focus:outline-none focus:border-[#F4835B]"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#6E7E7B]">Public Domain</span>
                  <input
                    type="text"
                    value={newDomain}
                    onChange={(e) => setNewDomain(e.target.value)}
                    placeholder="careflow.example"
                    className="w-full px-3 py-2 rounded-lg bg-[#182023] border border-[#BFC9C1]/14 text-xs text-[#E6EDE8] placeholder:text-[#6E7E7B] focus:outline-none focus:border-[#F4835B]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#6E7E7B]">One-Line Tagline</span>
                  <input
                    type="text"
                    value={newTagline}
                    onChange={(e) => setNewTagline(e.target.value)}
                    placeholder="Patient triage & WhatsApp follow-ups."
                    className="w-full px-3 py-2 rounded-lg bg-[#182023] border border-[#BFC9C1]/14 text-xs text-[#E6EDE8] placeholder:text-[#6E7E7B] focus:outline-none focus:border-[#F4835B]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#6E7E7B]">Brand Primary Color</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={newPrimaryHex}
                      onChange={(e) => setNewPrimaryHex(e.target.value)}
                      className="h-9 w-10 rounded bg-transparent border border-[#BFC9C1]/14 cursor-pointer"
                    />
                    <span className="font-mono text-xs text-[#BFC9C1] tabular-nums">
                      {newPrimaryHex.toUpperCase()}
                    </span>
                  </div>
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-[#6E7E7B] hover:text-[#E6EDE8] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !newProductName.trim()}
                  className="px-4 py-1.5 rounded-lg btn-ember disabled:opacity-40 text-xs font-semibold cursor-pointer"
                >
                  Save Isolated Product
                </button>
              </div>
            </form>
          )}

          {/* Hierarchy Tree List */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-[#E6EDE8]">
                Select Active Product Context ({vault.products.length})
              </div>
              <div className="space-y-2">
                {vault.products.map((prod) => {
                  const co = vault.companies.find((c) => c.id === prod.companyId);
                  const sb = vault.subBrands.find((s) => s.id === prod.subBrandId);
                  const isActive = prod.id === activeProduct.id;
                  const memCount = vault.tasteMemory.filter((m) => m.productId === prod.id).length;
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      data-testid={`vault-product-${prod.id}`}
                      onClick={() => onSelectProduct(prod.id)}
                      className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#111618] border-[#F4835B]/70'
                          : 'bg-[#111618]/70 border-[#BFC9C1]/10 hover:border-[#BFC9C1]/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: sb?.primaryHex || '#F4835B' }}
                          />
                          <span className="text-sm font-semibold text-[#E6EDE8] truncate">
                            {prod.name}
                          </span>
                        </div>
                        {isActive && <Check className="w-4 h-4 text-[#FF9E6D] shrink-0" />}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#6E7E7B] truncate">
                        <Building2 className="w-3 h-3 shrink-0" />
                        <span className="truncate">{co?.name}</span>
                        <span aria-hidden="true">/</span>
                        <Layers className="w-3 h-3 shrink-0" />
                        <span className="truncate">{sb?.name}</span>
                      </div>
                      <div className="mt-1.5 text-[11px] text-[#6E7E7B] font-mono tabular-nums">
                        {prod.domain} · {prod.styleBible.lensFovDeg}° lens · {memCount} taste rules
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active Product Isolated Context & M+/M- Memory */}
            <div className="space-y-4 p-4 rounded-xl bg-[#111618] border border-[#BFC9C1]/10">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs text-[#6E7E7B]">
                    <Package className="w-3.5 h-3.5 text-[#FF9E6D]" />
                    <span>{activeCompany.name}</span>
                    <span aria-hidden="true">/</span>
                    <span>{activeSubBrand.name}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-[#E6EDE8] mt-1">
                    {activeProduct.name} — Isolated Context
                  </h3>
                </div>
                <span className="text-[11px] text-emerald-400 flex items-center gap-1 shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Zero Cross-Leak
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs border-t border-b border-[#BFC9C1]/10 py-3">
                <div>
                  <div className="text-[11px] text-[#6E7E7B]">Palette</div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-[#BFC9C1]">
                    <span
                      className="w-3 h-3 rounded-sm border border-[#BFC9C1]/20"
                      style={{ backgroundColor: activeSubBrand.primaryHex }}
                    />
                    {activeSubBrand.primaryHex}
                    <span
                      className="w-3 h-3 rounded-sm border border-[#BFC9C1]/20 ml-1"
                      style={{ backgroundColor: activeSubBrand.accentHex }}
                    />
                    {activeSubBrand.accentHex}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#6E7E7B]">StyleBible Optics</div>
                  <div className="mt-1 font-mono text-[11px] text-[#BFC9C1] tabular-nums">
                    {activeProduct.styleBible.lensFovDeg}° · {activeProduct.styleBible.shutterAngleDeg}° · {activeProduct.styleBible.silenceDropMs}ms
                  </div>
                </div>
              </div>

              {/* Isolated M+/M- Vector Taste Memory */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#E6EDE8]">
                    Product Taste Memory ({activeMemory.length})
                  </span>
                  <span className="text-[11px] text-[#6E7E7B]">
                    {storageInfo.vectorProvider === 'voyage_ai' ? 'Voyage AI Vector' : 'Cosine Vector'}
                  </span>
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                  {activeMemory.length === 0 ? (
                    <p className="text-xs text-[#6E7E7B]">
                      No product-specific M+/M− lessons yet. Approve or reject edits in chat to train this product&apos;s taste memory.
                    </p>
                  ) : (
                    activeMemory.map((m) => (
                      <div
                        key={m.id}
                        className="text-xs text-[#BFC9C1] py-1.5 border-b border-[#BFC9C1]/8 last:border-0 flex items-start gap-2"
                      >
                        <span
                          className={`font-mono font-semibold shrink-0 ${
                            m.polarity === 'M+' ? 'text-[#FF9E6D]' : 'text-[#6E7E7B]'
                          }`}
                        >
                          {m.polarity}
                        </span>
                        <span className="leading-snug">{m.lesson}</span>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleAddMemory} className="flex items-center gap-2 pt-1">
                  <select
                    aria-label="Lesson polarity"
                    value={newRulePolarity}
                    onChange={(e) => setNewRulePolarity(e.target.value as 'M+' | 'M-')}
                    className="px-2 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/14 text-xs font-mono text-[#E6EDE8]"
                  >
                    <option value="M+">M+</option>
                    <option value="M-">M-</option>
                  </select>
                  <input
                    type="text"
                    value={newRuleText}
                    onChange={(e) => setNewRuleText(e.target.value)}
                    placeholder={`Add permanent lesson for ${activeProduct.name}...`}
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#182023] border border-[#BFC9C1]/14 text-xs text-[#E6EDE8] placeholder:text-[#6E7E7B] focus:outline-none focus:border-[#F4835B]"
                  />
                  <button
                    type="submit"
                    disabled={saving || !newRuleText.trim()}
                    className="px-3 py-1.5 rounded-lg bg-[#1E282C] hover:bg-[#273439] border border-[#BFC9C1]/14 disabled:opacity-40 text-xs text-[#E6EDE8] font-medium cursor-pointer whitespace-nowrap"
                  >
                    Save
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
