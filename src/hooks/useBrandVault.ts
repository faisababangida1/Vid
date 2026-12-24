import { useCallback, useEffect, useMemo, useState } from 'react';
import { NGURU_WORKSPACE_PRESET } from '../presets/nguruPreset';
import {
  DEFAULT_STYLE_BIBLE,
  type CompanyEntity,
  type CompanyWorkspace,
  type ProductEntity,
  type SubBrandEntity,
  type TasteMemoryItem,
  type VaultHierarchy,
} from '../types/trailer';
import { safeFetchJson } from '../utils/safeFetchJson';

function buildInitialLocalVault(): VaultHierarchy {
  const ws = NGURU_WORKSPACE_PRESET;
  return {
    activeCompanyId: 'co-nguru-edtech',
    activeSubBrandId: 'sb-nguru-schools',
    activeProductId: 'prod-nguru-os',
    companies: [
      {
        id: 'co-nguru-edtech',
        name: ws.companyName,
        industry: 'Education Technology',
        defaultRegion: 'West Africa / Global English',
        createdAt: ws.updatedAt || new Date().toISOString(),
      },
    ],
    subBrands: [
      {
        id: 'sb-nguru-schools',
        companyId: 'co-nguru-edtech',
        name: 'Nguru Schools',
        voiceTone: 'Warm, grounded, clear operational authority',
        primaryHex: ws.primaryHex,
        secondaryHex: ws.secondaryHex || '#0B3061',
        accentHex: ws.accentHex,
        backgroundHex: ws.backgroundHex,
        fontVibe: ws.fontVibe,
        logoUrl: ws.logoUrl,
        cleanedLogoDataUrl: ws.cleanedLogoDataUrl,
        logoHasDarkContent: ws.logoHasDarkContent,
      },
    ],
    products: [
      {
        id: 'prod-nguru-os',
        companyId: 'co-nguru-edtech',
        subBrandId: 'sb-nguru-schools',
        workspaceId: ws.id,
        name: ws.productName,
        spokenPronunciation: ws.spokenPronunciation,
        domain: ws.domain,
        url: ws.url,
        tagline: ws.tagline,
        audienceProfile: ws.audienceProfile,
        visualCastingAndSetting: ws.visualCastingAndSetting || '',
        corePainPoints: ws.corePainPoints,
        connectedFeaturesList: ws.connectedFeaturesList,
        realBenefits: ws.realBenefits,
        forbiddenClaims: ws.forbiddenClaims,
        assets: ws.taggedUIScreenshots,
        defaultCTAs: ws.defaultCTAs,
        styleBible: ws.styleBible || DEFAULT_STYLE_BIBLE,
        updatedAt: ws.updatedAt || new Date().toISOString(),
      },
    ],
    tasteMemory: [],
  };
}

export function deriveWorkspaceFromVault(vault: VaultHierarchy): {
  activeCompany: CompanyEntity;
  activeSubBrand: SubBrandEntity;
  activeProduct: ProductEntity;
  activeWorkspace: CompanyWorkspace;
  activeMemory: TasteMemoryItem[];
} {
  const activeProduct =
    vault.products.find((p) => p.id === vault.activeProductId) || vault.products[0];
  const activeSubBrand =
    vault.subBrands.find(
      (sb) => sb.id === activeProduct.subBrandId && sb.companyId === activeProduct.companyId
    ) || vault.subBrands[0];
  const activeCompany =
    vault.companies.find((c) => c.id === activeProduct.companyId) || vault.companies[0];

  const activeMemory = vault.tasteMemory.filter(
    (m) =>
      m.companyId === activeCompany.id &&
      m.subBrandId === activeSubBrand.id &&
      m.productId === activeProduct.id
  );

  const activeWorkspace: CompanyWorkspace = {
    id: activeProduct.workspaceId || activeProduct.id,
    companyName: activeCompany.name,
    productName: activeProduct.name,
    spokenPronunciation: activeProduct.spokenPronunciation || activeProduct.name,
    domain: activeProduct.domain,
    url: activeProduct.url,
    tagline: activeProduct.tagline,
    primaryHex: activeSubBrand.primaryHex,
    secondaryHex: activeSubBrand.secondaryHex,
    accentHex: activeSubBrand.accentHex,
    backgroundHex: activeSubBrand.backgroundHex,
    fontVibe: activeSubBrand.fontVibe,
    audienceProfile: activeProduct.audienceProfile,
    visualCastingAndSetting: activeProduct.visualCastingAndSetting,
    corePainPoints: activeProduct.corePainPoints,
    connectedFeaturesList: activeProduct.connectedFeaturesList,
    realBenefits: activeProduct.realBenefits,
    forbiddenClaims: activeProduct.forbiddenClaims,
    logoUrl: activeSubBrand.logoUrl,
    cleanedLogoDataUrl: activeSubBrand.cleanedLogoDataUrl,
    logoHasDarkContent: activeSubBrand.logoHasDarkContent,
    taggedUIScreenshots: activeProduct.assets,
    defaultCTAs: activeProduct.defaultCTAs,
    styleBible: activeProduct.styleBible,
    updatedAt: activeProduct.updatedAt,
  };

  return {
    activeCompany,
    activeSubBrand,
    activeProduct,
    activeWorkspace,
    activeMemory,
  };
}

export function useBrandVault(onActiveWorkspaceSwitched?: (workspace: CompanyWorkspace) => void) {
  const [vault, setVault] = useState<VaultHierarchy>(() => buildInitialLocalVault());
  const [storageInfo, setStorageInfo] = useState<{
    dbProvider: string;
    vectorProvider: string;
    objectStorage: string;
  }>({
    dbProvider: 'local_json',
    vectorProvider: 'local_cosine',
    objectStorage: 'local_disk',
  });
  const [loading, setLoading] = useState(true);

  const derived = useMemo(() => deriveWorkspaceFromVault(vault), [vault]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const res = await safeFetchJson<{
        ok?: boolean;
        vault?: VaultHierarchy;
        storage?: { dbProvider: string; vectorProvider: string; objectStorage: string };
      }>('/api/vault', { method: 'GET' });
      if (!active) return;
      if (res.ok && res.data?.vault && res.data.vault.products.length > 0) {
        setVault(res.data.vault);
        if (res.data.storage) setStorageInfo(res.data.storage);
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const persistVault = useCallback(
    async (nextVault: VaultHierarchy, notifySwitch = false) => {
      setVault(nextVault);
      if (notifySwitch && onActiveWorkspaceSwitched) {
        onActiveWorkspaceSwitched(deriveWorkspaceFromVault(nextVault).activeWorkspace);
      }
      const res = await safeFetchJson<{ ok?: boolean; vault?: VaultHierarchy }>('/api/vault', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextVault),
      });
      if (res.ok && res.data?.vault) {
        setVault(res.data.vault);
      }
    },
    [onActiveWorkspaceSwitched]
  );

  const selectProduct = useCallback(
    async (productId: string) => {
      const target = vault.products.find((p) => p.id === productId);
      if (!target) return;
      const next: VaultHierarchy = {
        ...vault,
        activeCompanyId: target.companyId,
        activeSubBrandId: target.subBrandId,
        activeProductId: target.id,
      };
      await persistVault(next, true);
    },
    [vault, persistVault]
  );

  const recordTasteLesson = useCallback(
    async (
      polarity: 'M+' | 'M-',
      lesson: string,
      source: TasteMemoryItem['source'] = 'director_feedback'
    ) => {
      const res = await safeFetchJson<{ ok?: boolean; vault?: VaultHierarchy }>(
        '/api/vault/memory',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyId: derived.activeCompany.id,
            subBrandId: derived.activeSubBrand.id,
            productId: derived.activeProduct.id,
            polarity,
            lesson,
            source,
          }),
        }
      );
      if (res.ok && res.data?.vault) {
        setVault(res.data.vault);
        return true;
      }
      return false;
    },
    [derived.activeCompany.id, derived.activeSubBrand.id, derived.activeProduct.id]
  );

  const applyServerVault = useCallback(
    (nextVault: VaultHierarchy) => {
      setVault(nextVault);
      if (onActiveWorkspaceSwitched) {
        onActiveWorkspaceSwitched(deriveWorkspaceFromVault(nextVault).activeWorkspace);
      }
    },
    [onActiveWorkspaceSwitched]
  );

  return {
    vault,
    loading,
    storageInfo,
    ...derived,
    persistVault,
    selectProduct,
    recordTasteLesson,
    applyServerVault,
  };
}
