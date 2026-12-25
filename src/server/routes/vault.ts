import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { appendStyleBibleRule } from '../../engine/visualDirection';
import type { TasteMemoryItem, VaultHierarchy } from '../../types/trailer';
import { createOptionalAuth0OrgMiddleware } from '../adapters/auth0OrgAdapter';
import {
  embedTasteText,
  isVoyageConfigured,
  isYandexPostgresConfigured,
  normalizeVaultHierarchy,
  queryIsolatedTasteMemory,
  readVaultHierarchy,
  sanitizeEntityId,
  syncVaultToYandexPostgres,
  vaultSelectionToCompanyWorkspace,
  writeVaultHierarchy,
} from '../adapters/vaultStoreAdapter';
import { getS3StorageConfig, storeVaultAssetObject } from '../adapters/storageAdapter';
import { createIpRateLimiter } from '../security';

export function createVaultRouter(): Router {
  const router = Router();
  const vaultRateLimit = createIpRateLimiter({
    maxRequests: 80,
    windowMs: 60_000,
    label: 'vault',
  });
  const optionalAuth = createOptionalAuth0OrgMiddleware();

  router.get('/api/vault', (_req: Request, res: Response) => {
    const vault = readVaultHierarchy();
    const active = vaultSelectionToCompanyWorkspace(vault);
    res.json({
      ok: true,
      vault,
      active,
      storage: {
        dbProvider: isYandexPostgresConfigured() ? 'yandex_postgres' : 'local_json',
        vectorProvider: isVoyageConfigured() ? 'voyage_ai' : 'local_cosine',
        objectStorage: getS3StorageConfig().configured ? 's3_yandex' : 'local_disk',
      },
    });
  });

  router.put('/api/vault', vaultRateLimit, optionalAuth, async (req: Request, res: Response) => {
    try {
      const body = req.body as Partial<VaultHierarchy>;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Invalid vault payload.' });
        return;
      }
      const saved = writeVaultHierarchy(normalizeVaultHierarchy(body));
      const persistedToPostgres = await syncVaultToYandexPostgres(saved);
      const active = vaultSelectionToCompanyWorkspace(saved);
      res.json({
        ok: true,
        vault: saved,
        active,
        persistedToPostgres,
        storage: {
          dbProvider: persistedToPostgres
            ? 'yandex_postgres'
            : isYandexPostgresConfigured()
              ? 'yandex_postgres_fallback'
              : 'local_json',
          vectorProvider: isVoyageConfigured() ? 'voyage_ai' : 'local_cosine',
          objectStorage: getS3StorageConfig().configured ? 's3_yandex' : 'local_disk',
        },
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save multi-brand vault.',
      });
    }
  });

  /**
   * Records an M+ or M- feedback lesson strictly scoped to `(companyId, subBrandId, productId)`.
   * Embeds via Voyage AI (or local cosine fallback) and mirrors into the Product's StyleBible.
   */
  router.post('/api/vault/memory', vaultRateLimit, optionalAuth, async (req: Request, res: Response) => {
    try {
      const { companyId, subBrandId, productId, polarity, lesson, source } = (req.body || {}) as {
        companyId?: string;
        subBrandId?: string;
        productId?: string;
        polarity?: 'M+' | 'M-';
        lesson?: string;
        source?: TasteMemoryItem['source'];
      };
      const cleanLesson = String(lesson || '').trim().slice(0, 320);
      if (!cleanLesson) {
        res.status(400).json({ error: 'Feedback lesson text is required.' });
        return;
      }

      const vault = readVaultHierarchy();
      const targetProduct =
        vault.products.find(
          (p) =>
            p.id === (productId || vault.activeProductId) &&
            (!companyId || p.companyId === companyId) &&
            (!subBrandId || p.subBrandId === subBrandId)
        ) || vault.products.find((p) => p.id === vault.activeProductId);

      if (!targetProduct) {
        res.status(404).json({ error: 'Active product not found in vault.' });
        return;
      }

      const { vector, provider } = await embedTasteText(cleanLesson);
      const item: TasteMemoryItem = {
        id: sanitizeEntityId(`mem-${crypto.randomBytes(5).toString('hex')}`, 'mem'),
        companyId: targetProduct.companyId,
        subBrandId: targetProduct.subBrandId,
        productId: targetProduct.id,
        polarity: polarity === 'M-' ? 'M-' : 'M+',
        lesson: cleanLesson,
        source: source || 'director_feedback',
        embedding: vector,
        createdAt: new Date().toISOString(),
      };

      const nextVault: VaultHierarchy = {
        ...vault,
        products: vault.products.map((p) =>
          p.id === targetProduct.id
            ? {
                ...p,
                styleBible: appendStyleBibleRule(p.styleBible, item.polarity, cleanLesson),
                updatedAt: new Date().toISOString(),
              }
            : p
        ),
        tasteMemory: [item, ...vault.tasteMemory].slice(0, 200),
      };

      const saved = writeVaultHierarchy(nextVault);
      const persistedToPostgres = await syncVaultToYandexPostgres(saved);
      const active = vaultSelectionToCompanyWorkspace(saved, targetProduct.id);
      res.json({
        ok: true,
        item,
        vectorProvider: provider,
        persistedToPostgres,
        vault: saved,
        active,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to store taste memory lesson.',
      });
    }
  });

  router.post('/api/vault/memory/query', vaultRateLimit, async (req: Request, res: Response) => {
    try {
      const { productId, query, limit } = (req.body || {}) as {
        productId?: string;
        query?: string;
        limit?: number;
      };
      const vault = readVaultHierarchy();
      const active = vaultSelectionToCompanyWorkspace(vault, productId);
      const matches = await queryIsolatedTasteMemory({
        vault,
        companyId: active.company.id,
        subBrandId: active.subBrand.id,
        productId: active.product.id,
        queryText: String(query || active.product.name),
        limit: Number(limit) || 6,
      });
      res.json({
        ok: true,
        productId: active.product.id,
        companyId: active.company.id,
        subBrandId: active.subBrand.id,
        matches,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query isolated taste memory.',
      });
    }
  });

  router.post('/api/vault/assets', vaultRateLimit, optionalAuth, async (req: Request, res: Response) => {
    try {
      const { dataUrl, prefix, productId } = (req.body || {}) as {
        dataUrl?: string;
        prefix?: 'logo' | 'logo-clean' | 'shot';
        productId?: string;
      };
      const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(
        String(dataUrl || '').trim()
      );
      if (!m) {
        res.status(400).json({ error: 'Valid base64 image dataUrl is required.' });
        return;
      }
      const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
      const mimeType = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
      if (buf.byteLength < 16 || buf.byteLength > 8 * 1024 * 1024) {
        res.status(400).json({ error: 'Image size must be between 16 bytes and 8 MB.' });
        return;
      }

      const vault = readVaultHierarchy();
      const active = vaultSelectionToCompanyWorkspace(vault, productId);
      const stored = await storeVaultAssetObject({
        companyId: active.company.id,
        subBrandId: active.subBrand.id,
        productId: active.product.id,
        prefix: prefix || 'shot',
        buffer: buf,
        mimeType,
        ext,
      });
      res.json({ ok: true, ...stored });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to store vault asset.',
      });
    }
  });

  return router;
}
