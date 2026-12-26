import type { Express, Request, Response } from 'express';

let cachedApp: Express | null = null;

export default async function handler(req: Request, res: Response) {
  try {
    if (!cachedApp) {
      const mod = await import('../server');
      cachedApp = (mod.app || mod.default) as Express;
    }
    return cachedApp(req, res);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : String(err || 'Serverless initialization failed.');
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: message });
    }
  }
}
