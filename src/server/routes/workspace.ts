import { Router, type Request, type Response } from 'express';
import { workspaceToBrandProfile } from '../../engine/workspaceStore';
import { NGURU_WORKSPACE_PRESET } from '../../presets/nguruPreset';
import type { CompanyWorkspace } from '../../types/trailer';
import {
  normalizeWorkspaceRecord,
  readPersistedWorkspaces,
  writePersistedBrandKit,
  writePersistedWorkspaces,
} from '../dataStore';

export function createWorkspaceRouter(): Router {
  const router = Router();

  router.get('/api/workspaces', (_req: Request, res: Response) => {
    try {
      const store = readPersistedWorkspaces();
      res.json({ ok: true, ...store });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load company workspaces.',
      });
    }
  });

  router.post('/api/workspaces', (req: Request, res: Response) => {
    try {
      const store = readPersistedWorkspaces();
      const incoming = (req.body?.workspace || req.body || {}) as Partial<CompanyWorkspace>;
      const newId =
        String(incoming.id || `ws-${Date.now()}`)
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '') || `ws-${Date.now()}`;
      const existingIdx = store.workspaces.findIndex((w) => w.id === newId);
      const created = normalizeWorkspaceRecord(
        {
          ...incoming,
          id: existingIdx >= 0 ? `ws-${Date.now()}` : newId,
          updatedAt: new Date().toISOString(),
        },
        {
          ...NGURU_WORKSPACE_PRESET,
          companyName: incoming.companyName || 'New Company',
          productName: incoming.productName || 'New Product',
          spokenPronunciation: incoming.spokenPronunciation || '',
          domain: incoming.domain || 'example.com',
          url: incoming.url || 'https://example.com',
          logoUrl: '',
          cleanedLogoDataUrl: undefined,
          taggedUIScreenshots: [],
        }
      );
      store.workspaces.push(created);
      if (req.body?.activate !== false) {
        store.activeWorkspaceId = created.id;
      }
      const saved = writePersistedWorkspaces(store);
      res.status(201).json({ ok: true, workspace: created, ...saved });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create company workspace.',
      });
    }
  });

  router.put('/api/workspaces/:id', (req: Request, res: Response) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const store = readPersistedWorkspaces();
      const idx = store.workspaces.findIndex((w) => w.id === targetId);
      if (idx < 0) {
        res.status(404).json({ error: 'Workspace not found.' });
        return;
      }
      const incoming = (req.body?.workspace || req.body || {}) as Partial<CompanyWorkspace>;
      const updated = normalizeWorkspaceRecord(
        { ...store.workspaces[idx], ...incoming, id: targetId, updatedAt: new Date().toISOString() },
        store.workspaces[idx]
      );
      store.workspaces[idx] = updated;
      if (req.body?.activate === true) {
        store.activeWorkspaceId = targetId;
      }
      const saved = writePersistedWorkspaces(store);
      if (saved.activeWorkspaceId === targetId) {
        try {
          writePersistedBrandKit(workspaceToBrandProfile(updated), targetId);
        } catch {
          // Non-fatal mirror
        }
      }
      res.json({ ok: true, workspace: updated, ...saved });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update company workspace.',
      });
    }
  });

  router.post('/api/workspaces/:id/duplicate', (req: Request, res: Response) => {
    try {
      const sourceId = String(req.params.id || '').trim();
      const store = readPersistedWorkspaces();
      const source = store.workspaces.find((w) => w.id === sourceId);
      if (!source) {
        res.status(404).json({ error: 'Source workspace not found.' });
        return;
      }
      const copy: CompanyWorkspace = {
        ...source,
        id: `ws-${Date.now()}`,
        companyName: `${source.companyName} Copy`,
        productName: `${source.productName} Copy`,
        updatedAt: new Date().toISOString(),
      };
      store.workspaces.push(copy);
      store.activeWorkspaceId = copy.id;
      const saved = writePersistedWorkspaces(store);
      res.status(201).json({ ok: true, workspace: copy, ...saved });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to duplicate workspace.',
      });
    }
  });

  router.delete('/api/workspaces/:id', (req: Request, res: Response) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const store = readPersistedWorkspaces();
      if (store.workspaces.length <= 1) {
        res.status(400).json({ error: 'At least one company workspace must remain active.' });
        return;
      }
      const nextList = store.workspaces.filter((w) => w.id !== targetId);
      if (nextList.length === store.workspaces.length) {
        res.status(404).json({ error: 'Workspace not found.' });
        return;
      }
      store.workspaces = nextList;
      if (store.activeWorkspaceId === targetId) {
        store.activeWorkspaceId = nextList[0].id;
      }
      const saved = writePersistedWorkspaces(store);
      res.json({ ok: true, ...saved });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete workspace.',
      });
    }
  });

  return router;
}
