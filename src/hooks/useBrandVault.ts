import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BrandOnboardingSubmission } from '../components/BrandOnboardingModal';
import { cleanPublicDomain } from '../engine/brandUtils';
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
import {
  loadOnboardingMeta,
  loadVaultFromBrowserPersistence,
  resolvePersistentVaultState,
  saveOnboardingMeta,
  saveVaultToBrowserPersistence,
  type OnboardingMetaRecord,
} from '../utils/brandVaultIdb';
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

function parseKnowledgeText(
  rawKnowledge: string,
  fallbackProduct: ProductEntity
): { tagline: string; corePainPoints: string[]; realBenefits: string[] } {
  const lines = rawKnowledge
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return {
      tagline: fallbackProduct.tagline,
      corePainPoints: fallbackProduct.corePainPoints,
      realBenefits: fallbackProduct.realBenefits,
    };
  }

  const tagline = lines[0].slice(0, 220);
  const rest = lines.slice(1);
  const pains: string[] = [];
  const benefits: string[] = [];

  for (const line of rest) {
    if (/^(pain|problem|challenge|stops|fixes)\s*:/i.test(line)) {
      pains.push(line.replace(/^(pain|problem|challenge|stops|fixes)\s*:/i, '').trim());
    } else if (/^(benefit|value|result|outcome|advantage)\s*:/i.test(line)) {
      benefits.push(line.replace(/^(benefit|value|result|outcome|advantage)\s*:/i, '').trim());
    } else if (benefits.length < 4) {
      benefits.push(line);
    } else {
      pains.push(line);
    }
  }

  return {
    tagline,
    corePainPoints: pains.length > 0 ? pains.slice(0, 5) : fallbackProduct.corePainPoints,
    realBenefits: benefits.length > 0 ? benefits.slice(0, 5) : [tagline, ...fallbackProduct.realBenefits.slice(0, 2)],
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
  const [onboardingReady, setOnboardingReady] = useState(false);
  const [onboardingMeta, setOnboardingMeta] = useState<OnboardingMetaRecord>({
    completed: false,
    dismissed: false,
    updatedAt: '',
  });

  const switchCallbackRef = useRef(onActiveWorkspaceSwitched);
  switchCallbackRef.current = onActiveWorkspaceSwitched;

  const derived = useMemo(() => deriveWorkspaceFromVault(vault), [vault]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const [localRecord, savedMeta, serverRes] = await Promise.all([
        loadVaultFromBrowserPersistence(),
        loadOnboardingMeta(),
        safeFetchJson<{
          ok?: boolean;
          vault?: VaultHierarchy;
          storage?: { dbProvider: string; vectorProvider: string; objectStorage: string };
        }>('/api/vault', { method: 'GET' }),
      ]);
      if (!active) return;

      const serverStorage = serverRes.ok ? serverRes.data?.storage : undefined;
      if (serverStorage) {
        setStorageInfo(serverStorage);
      }
      const serverVault =
        serverRes.ok && serverRes.data?.vault && serverRes.data.vault.products.length > 0
          ? serverRes.data.vault
          : null;

      const resolved = resolvePersistentVaultState(
        localRecord,
        serverVault,
        serverStorage?.dbProvider || 'local_json'
      );

      if (resolved.chosenVault) {
        setVault(resolved.chosenVault);
        if (switchCallbackRef.current) {
          switchCallbackRef.current(deriveWorkspaceFromVault(resolved.chosenVault).activeWorkspace);
        }

        if (resolved.shouldPushLocalToServer) {
          // Re-hydrate fresh serverless runtime from IndexedDB without wiping user setup
          void safeFetchJson('/api/vault', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(resolved.chosenVault),
          });
        } else if (resolved.source === 'server_db') {
          void saveVaultToBrowserPersistence(resolved.chosenVault, Boolean(localRecord?.userCustomized));
        }
      }

      if (savedMeta) {
        setOnboardingMeta(savedMeta);
      } else if (localRecord?.userCustomized) {
        setOnboardingMeta({
          completed: true,
          dismissed: false,
          updatedAt: localRecord.savedAt,
        });
      }

      setLoading(false);
      setOnboardingReady(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  const persistVault = useCallback(
    async (
      nextVault: VaultHierarchy,
      notifySwitch = false
    ): Promise<{ ok: boolean; persistedToPostgres: boolean; storedInIdb: boolean; error?: string }> => {
      setVault(nextVault);
      if (notifySwitch && switchCallbackRef.current) {
        switchCallbackRef.current(deriveWorkspaceFromVault(nextVault).activeWorkspace);
      }

      const { storedInIdb } = await saveVaultToBrowserPersistence(nextVault, true);

      const res = await safeFetchJson<{
        ok?: boolean;
        vault?: VaultHierarchy;
        persistedToPostgres?: boolean;
        storage?: { dbProvider: string; vectorProvider: string; objectStorage: string };
      }>('/api/vault', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextVault),
      });

      if (res.ok && res.data?.vault) {
        setVault(res.data.vault);
        if (res.data.storage) {
          setStorageInfo(res.data.storage);
        }
        await saveVaultToBrowserPersistence(res.data.vault, true);
        return {
          ok: true,
          persistedToPostgres: Boolean(res.data.persistedToPostgres),
          storedInIdb,
        };
      }

      return {
        ok: storedInIdb,
        persistedToPostgres: false,
        storedInIdb,
        error: res.ok ? undefined : res.error,
      };
    },
    []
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
        void saveVaultToBrowserPersistence(res.data.vault, true);
        return true;
      }
      return false;
    },
    [derived.activeCompany.id, derived.activeSubBrand.id, derived.activeProduct.id]
  );

  const applyServerVault = useCallback((nextVault: VaultHierarchy) => {
    setVault(nextVault);
    void saveVaultToBrowserPersistence(nextVault, true);
    if (switchCallbackRef.current) {
      switchCallbackRef.current(deriveWorkspaceFromVault(nextVault).activeWorkspace);
    }
  }, []);

  const saveOnboarding = useCallback(
    async (
      submission: BrandOnboardingSubmission
    ): Promise<{ ok: boolean; persistedToPostgres: boolean; storedInIdb: boolean; error?: string }> => {
      let resolvedLogoUrl = submission.logoUrl || derived.activeSubBrand.logoUrl || '';
      let resolvedCleanedLogo = derived.activeSubBrand.cleanedLogoDataUrl || '';

      if (submission.logoDataUrl && submission.logoDataUrl.startsWith('data:image/')) {
        const uploadRes = await safeFetchJson<{ ok?: boolean; assetUrl?: string }>(
          '/api/vault/assets',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              dataUrl: submission.logoDataUrl,
              prefix: 'logo',
              productId: derived.activeProduct.id,
            }),
          }
        );
        if (uploadRes.ok && uploadRes.data?.assetUrl) {
          resolvedLogoUrl = uploadRes.data.assetUrl;
          resolvedCleanedLogo = submission.logoDataUrl;
        } else {
          // Keep data URL safely in IndexedDB even if remote asset upload is temporarily unavailable
          resolvedLogoUrl = submission.logoDataUrl;
          resolvedCleanedLogo = submission.logoDataUrl;
        }
      }

      const cleanDom = cleanPublicDomain(
        submission.url,
        derived.activeProduct.domain || 'nguru.org'
      );
      const cleanFullUrl = submission.url.trim()
        ? /^https?:\/\//i.test(submission.url.trim())
          ? submission.url.trim()
          : `https://${cleanDom}`
        : `https://${cleanDom}`;
      const parsedKnowledge = parseKnowledgeText(submission.knowledge, derived.activeProduct);
      const nowIso = new Date().toISOString();

      const nextVault: VaultHierarchy = {
        ...vault,
        companies: vault.companies.map((c) =>
          c.id === derived.activeCompany.id
            ? { ...c, name: submission.companyName.trim() || c.name }
            : c
        ),
        subBrands: vault.subBrands.map((sb) =>
          sb.id === derived.activeSubBrand.id
            ? {
                ...sb,
                logoUrl: resolvedLogoUrl,
                cleanedLogoDataUrl: resolvedCleanedLogo,
              }
            : sb
        ),
        products: vault.products.map((p) =>
          p.id === derived.activeProduct.id
            ? {
                ...p,
                name: submission.productName.trim() || p.name,
                domain: cleanDom,
                url: cleanFullUrl,
                tagline: parsedKnowledge.tagline,
                audienceProfile: submission.audienceProfile.trim() || p.audienceProfile,
                corePainPoints: parsedKnowledge.corePainPoints,
                realBenefits: parsedKnowledge.realBenefits,
                defaultCTAs: {
                  ...p.defaultCTAs,
                  directProductCta: `Explore ${submission.productName.trim() || p.name} at ${cleanDom}`,
                },
                updatedAt: nowIso,
              }
            : p
        ),
      };

      const saveResult = await persistVault(nextVault, true);
      const nextMeta: OnboardingMetaRecord = {
        completed: true,
        dismissed: false,
        updatedAt: nowIso,
      };
      setOnboardingMeta(nextMeta);
      await saveOnboardingMeta({ completed: true, dismissed: false });
      return saveResult;
    },
    [vault, derived.activeCompany.id, derived.activeSubBrand, derived.activeProduct, persistVault]
  );

  const dismissOnboarding = useCallback(async () => {
    const nextMeta: OnboardingMetaRecord = {
      ...onboardingMeta,
      dismissed: true,
      updatedAt: new Date().toISOString(),
    };
    setOnboardingMeta(nextMeta);
    await saveOnboardingMeta({ completed: onboardingMeta.completed, dismissed: true });
  }, [onboardingMeta]);

  return {
    vault,
    loading,
    onboardingReady,
    onboardingMeta,
    storageInfo,
    ...derived,
    persistVault,
    selectProduct,
    recordTasteLesson,
    applyServerVault,
    saveOnboarding,
    dismissOnboarding,
  };
}

