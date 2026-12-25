import type { VaultHierarchy } from '../types/trailer';

const IDB_NAME = 'pulsecut_brand_vault_db';
const IDB_VERSION = 1;
const IDB_STORE = 'vault_state';
const VAULT_RECORD_KEY = 'primary_vault';
const ONBOARDING_RECORD_KEY = 'onboarding_meta';
const LS_FALLBACK_VAULT_KEY = 'pulsecut_idb_fallback_vault_v1';
const LS_FALLBACK_ONBOARDING_KEY = 'pulsecut_idb_fallback_onboarding_v1';

export interface PersistedVaultRecord {
  vault: VaultHierarchy;
  savedAt: string;
  userCustomized: boolean;
}

export interface OnboardingMetaRecord {
  completed: boolean;
  dismissed: boolean;
  updatedAt: string;
}

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openVaultDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      db.close();
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<boolean> {
  const db = await openVaultDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    } finally {
      db.close();
    }
  });
}

export async function saveVaultToBrowserPersistence(
  vault: VaultHierarchy,
  userCustomized = true
): Promise<{ storedInIdb: boolean; record: PersistedVaultRecord }> {
  const record: PersistedVaultRecord = {
    vault,
    savedAt: new Date().toISOString(),
    userCustomized,
  };
  const storedInIdb = await idbSet(VAULT_RECORD_KEY, record);
  if (typeof window !== 'undefined') {
    try {
      // Keep a compact metadata copy in localStorage as secondary safety net
      window.localStorage.setItem(LS_FALLBACK_VAULT_KEY, JSON.stringify(record));
    } catch {
      // Ignore quota errors (IndexedDB holds full logos safely)
    }
  }
  return { storedInIdb, record };
}

export async function loadVaultFromBrowserPersistence(): Promise<PersistedVaultRecord | null> {
  const fromIdb = await idbGet<PersistedVaultRecord>(VAULT_RECORD_KEY);
  if (fromIdb?.vault && Array.isArray(fromIdb.vault.products) && fromIdb.vault.products.length > 0) {
    return fromIdb;
  }
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(LS_FALLBACK_VAULT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PersistedVaultRecord;
        if (parsed?.vault && Array.isArray(parsed.vault.products) && parsed.vault.products.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Ignore corrupt fallback
    }
  }
  return null;
}

export async function loadOnboardingMeta(): Promise<OnboardingMetaRecord> {
  const fromIdb = await idbGet<OnboardingMetaRecord>(ONBOARDING_RECORD_KEY);
  if (fromIdb && typeof fromIdb.completed === 'boolean') {
    return fromIdb;
  }
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(LS_FALLBACK_ONBOARDING_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as OnboardingMetaRecord;
        if (parsed && typeof parsed.completed === 'boolean') {
          return parsed;
        }
      }
    } catch {
      // Ignore
    }
  }
  return { completed: false, dismissed: false, updatedAt: '' };
}

export async function saveOnboardingMeta(patch: {
  completed?: boolean;
  dismissed?: boolean;
}): Promise<OnboardingMetaRecord> {
  const prev = await loadOnboardingMeta();
  const next: OnboardingMetaRecord = {
    completed: patch.completed ?? prev.completed,
    dismissed: patch.dismissed ?? prev.dismissed,
    updatedAt: new Date().toISOString(),
  };
  await idbSet(ONBOARDING_RECORD_KEY, next);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LS_FALLBACK_ONBOARDING_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }
  return next;
}

function getLatestProductTimestampMs(vault: VaultHierarchy | null | undefined): number {
  if (!vault || !Array.isArray(vault.products)) return 0;
  let maxMs = 0;
  for (const prod of vault.products) {
    const ms = Date.parse(prod.updatedAt || '');
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  }
  return maxMs;
}

/**
 * Pure hydration reconciliation between Browser IndexedDB and Server/Yandex PostgreSQL.
 * Guarantees that serverless cold starts (which reset ephemeral /tmp files to example seed data)
 * NEVER wipe out a user's saved Brand & Product setup in IndexedDB.
 */
export function resolvePersistentVaultState(
  localRecord: PersistedVaultRecord | null,
  serverVault: VaultHierarchy | null,
  serverDbProvider: string
): {
  chosenVault: VaultHierarchy | null;
  source: 'browser_idb' | 'server_db' | 'none';
  shouldPushLocalToServer: boolean;
} {
  const hasLocal = Boolean(localRecord?.vault && localRecord.vault.products.length > 0);
  const hasServer = Boolean(serverVault && serverVault.products.length > 0);

  if (!hasLocal && !hasServer) {
    return { chosenVault: null, source: 'none', shouldPushLocalToServer: false };
  }
  if (hasLocal && !hasServer) {
    return {
      chosenVault: localRecord!.vault,
      source: 'browser_idb',
      shouldPushLocalToServer: Boolean(localRecord!.userCustomized),
    };
  }
  if (!hasLocal && hasServer) {
    return { chosenVault: serverVault!, source: 'server_db', shouldPushLocalToServer: false };
  }

  // Both exist: compare timestamps and whether server is backed by Yandex PostgreSQL
  const localTs = Math.max(
    Date.parse(localRecord!.savedAt || '') || 0,
    getLatestProductTimestampMs(localRecord!.vault)
  );
  const serverTs = getLatestProductTimestampMs(serverVault!);
  const serverIsDurableDb = serverDbProvider === 'yandex_postgres';

  if (localRecord!.userCustomized && (!serverIsDurableDb || localTs > serverTs)) {
    return {
      chosenVault: localRecord!.vault,
      source: 'browser_idb',
      shouldPushLocalToServer: true,
    };
  }

  return {
    chosenVault: serverVault!,
    source: 'server_db',
    shouldPushLocalToServer: false,
  };
}
