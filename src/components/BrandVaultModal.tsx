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
  onSaveVault: (next: VaultHierarchy, notifySwitch?: boolean) => Promise<void>;
  onRecordMemory: (polarity: 'M+' | 'M-', lesson: string) => Promise<boolean>;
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
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-4xl max-h-[88vh] bg-[#0D111A] border border-[#1E2636] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1A2232] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 id="brand-vault-title" className="text-base font-semibold text-slate-100">
              Multi-Brand Vault
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Strict Company → Sub-Brand → Product isolation · {storageInfo.dbProvider === 'yandex_postgres' ? 'Yandex PostgreSQL' : 'Local Vault'} · {storageInfo.objectStorage === 's3_yandex' ? 'Yandex S3' : 'Local Assets'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="vault-new-product-toggle"
              onClick={() => setShowCreateForm((v) => !v)}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Brand / Product
            </button>
            <button
              type="button"
              aria-label="Close Brand Vault"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#171E2C] cursor-pointer"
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
              className="p-4 rounded-xl bg-[#111724] border border-[#222C40] space-y-3"
            >
              <div className="text-xs font-semibold text-slate-200">
                Add Isolated Company › Sub-Brand › Product
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">Company</span>
                  <input
                    type="text"
                    value={newCompanyName}
                    onChange={(e) => setNewCompanyName(e.target.value)}
                    placeholder="e.g. Horizon Health Ltd"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0E16] border border-[#232D42] text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">Sub-Brand</span>
                  <input
                    type="text"
                    value={newSubBrandName}
                    onChange={(e) => setNewSubBrandName(e.target.value)}
                    placeholder="e.g. Horizon Clinics"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0E16] border border-[#232D42] text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">Product Name *</span>
                  <input
                    type="text"
                    required
                    value={newProductName}
                    onChange={(e) => setNewProductName(e.target.value)}
                    placeholder="e.g. CareFlow Desk"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0E16] border border-[#232D42] text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">Public Domain</span>
                  <input
                    type="text"
                    value={newDomain}
                    onChange={(e) => setNewDomain(e.target.value)}
                    placeholder="careflow.example"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0E16] border border-[#232D42] text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">One-Line Tagline</span>
                  <input
                    type="text"
                    value={newTagline}
                    onChange={(e) => setNewTagline(e.target.value)}
                    placeholder="Patient triage & WhatsApp follow-ups."
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0E16] border border-[#232D42] text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">Brand Primary Color</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={newPrimaryHex}
                      onChange={(e) => setNewPrimaryHex(e.target.value)}
                      className="h-9 w-10 rounded bg-transparent border border-[#232D42] cursor-pointer"
                    />
                    <span className="font-mono text-xs text-slate-300 tabular-nums">
                      {newPrimaryHex.toUpperCase()}
                    </span>
                  </div>
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !newProductName.trim()}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
                >
                  Save Isolated Product
                </button>
              </div>
            </form>
          )}

          {/* Hierarchy Tree List */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-slate-300">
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
                          ? 'bg-[#131B2C] border-blue-500/70'
                          : 'bg-[#101520] border-[#1D2536] hover:border-[#2C374F]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: sb?.primaryHex || '#10B981' }}
                          />
                          <span className="text-sm font-semibold text-slate-100 truncate">
                            {prod.name}
                          </span>
                        </div>
                        {isActive && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
                        <Building2 className="w-3 h-3 shrink-0" />
                        <span className="truncate">{co?.name}</span>
                        <span aria-hidden="true">/</span>
                        <Layers className="w-3 h-3 shrink-0" />
                        <span className="truncate">{sb?.name}</span>
                      </div>
                      <div className="mt-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
                        {prod.domain} · {prod.styleBible.lensFovDeg}° lens · {memCount} taste rules
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active Product Isolated Context & M+/M- Memory */}
            <div className="space-y-4 p-4 rounded-xl bg-[#101520] border border-[#1D2536]">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <Package className="w-3.5 h-3.5 text-blue-400" />
                    <span>{activeCompany.name}</span>
                    <span aria-hidden="true">/</span>
                    <span>{activeSubBrand.name}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-100 mt-1">
                    {activeProduct.name} — Isolated Context
                  </h3>
                </div>
                <span className="text-[11px] text-emerald-400 flex items-center gap-1 shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Zero Cross-Leak
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs border-t border-b border-[#1A2232] py-3">
                <div>
                  <div className="text-[11px] text-slate-500">Palette</div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-slate-300">
                    <span
                      className="w-3 h-3 rounded-sm border border-white/15"
                      style={{ backgroundColor: activeSubBrand.primaryHex }}
                    />
                    {activeSubBrand.primaryHex}
                    <span
                      className="w-3 h-3 rounded-sm border border-white/15 ml-1"
                      style={{ backgroundColor: activeSubBrand.accentHex }}
                    />
                    {activeSubBrand.accentHex}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">StyleBible Optics</div>
                  <div className="mt-1 font-mono text-[11px] text-slate-300 tabular-nums">
                    {activeProduct.styleBible.lensFovDeg}° · {activeProduct.styleBible.shutterAngleDeg}° · {activeProduct.styleBible.silenceDropMs}ms
                  </div>
                </div>
              </div>

              {/* Isolated M+/M- Vector Taste Memory */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">
                    Product Taste Memory ({activeMemory.length})
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {storageInfo.vectorProvider === 'voyage_ai' ? 'Voyage AI Vector' : 'Cosine Vector'}
                  </span>
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                  {activeMemory.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No product-specific M+/M− lessons yet. Approve or reject edits in chat to train this product&apos;s taste memory.
                    </p>
                  ) : (
                    activeMemory.map((m) => (
                      <div
                        key={m.id}
                        className="text-xs text-slate-300 py-1.5 border-b border-[#192131] last:border-0 flex items-start gap-2"
                      >
                        <span
                          className={`font-mono font-semibold shrink-0 ${
                            m.polarity === 'M+' ? 'text-emerald-400' : 'text-amber-400'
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
                    className="px-2 py-1.5 rounded-lg bg-[#0A0E16] border border-[#232D42] text-xs font-mono text-slate-200"
                  >
                    <option value="M+">M+</option>
                    <option value="M-">M-</option>
                  </select>
                  <input
                    type="text"
                    value={newRuleText}
                    onChange={(e) => setNewRuleText(e.target.value)}
                    placeholder={`Add permanent lesson for ${activeProduct.name}...`}
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#0A0E16] border border-[#232D42] text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={saving || !newRuleText.trim()}
                    className="px-3 py-1.5 rounded-lg bg-[#1A2334] hover:bg-[#233047] disabled:opacity-40 text-xs text-slate-100 font-medium cursor-pointer whitespace-nowrap"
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
