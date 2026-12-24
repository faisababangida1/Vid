import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cleanPublicDomain } from '../../engine/brandUtils';
import { normalizeStyleBible } from '../../engine/visualDirection';
import type {
  CompanyEntity,
  CompanyWorkspace,
  ProductEntity,
  SubBrandEntity,
  TasteMemoryItem,
  VaultHierarchy,
} from '../../types/trailer';
import { BRAND_DATA_DIR, readPersistedWorkspaces } from '../dataStore';

export const VAULT_FILE = path.resolve(BRAND_DATA_DIR, 'vault.json');
export const VAULT_EXAMPLE_FILE = path.resolve(BRAND_DATA_DIR, 'vault.example.json');
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{2,64}$/;

export function isMongoConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI?.trim());
}

export function isVoyageConfigured(): boolean {
  return Boolean(process.env.VOYAGE_API_KEY?.trim());
}

export function sanitizeEntityId(raw: unknown, fallbackPrefix: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  if (SAFE_ID_RE.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Deterministic 64-dim character-trigram + word-hash embedding for local fallback
 * vector taste retrieval when VOYAGE_API_KEY is unset.
 */
export function computeDeterministicEmbedding(text: string): number[] {
  const dim = 64;
  const vec = new Array<number>(dim).fill(0);
  const normalized = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return vec;

  const tokens = normalized.split(' ');
  for (const tok of tokens) {
    if (!tok) continue;
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    vec[Math.abs(h) % dim] += 1.5;

    for (let i = 0; i + 3 <= tok.length; i++) {
      const tri = tok.slice(i, i + 3);
      let th = 5381;
      for (let j = 0; j < tri.length; j++) {
        th = (th * 33) ^ tri.charCodeAt(j);
      }
      vec[Math.abs(th) % dim] += 0.6;
    }
  }

  let norm = 0;
  for (let i = 0; i < dim; i++) norm += vec[i] * vec[i];
  const inv = norm > 0 ? 1 / Math.sqrt(norm) : 0;
  return vec.map((v) => Number((v * inv).toFixed(5)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na <= 0 || nb <= 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/**
 * Generates an embedding via Voyage AI when `VOYAGE_API_KEY` is configured,
 * falling back seamlessly to deterministic local cosine embeddings in local dev.
 */
export async function embedTasteText(text: string): Promise<{
  vector: number[];
  provider: 'voyage_ai' | 'local_deterministic';
}> {
  const apiKey = process.env.VOYAGE_API_KEY?.trim();
  if (apiKey) {
    try {
      const model = process.env.VOYAGE_MODEL?.trim() || 'voyage-3-lite';
      const resp = await fetch('https://api.voyageai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          input: [text.slice(0, 1800)],
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { data?: Array<{ embedding?: number[] }> };
        const emb = data.data?.[0]?.embedding;
        if (Array.isArray(emb) && emb.length > 0) {
          return { vector: emb, provider: 'voyage_ai' };
        }
      }
    } catch {
      // Graceful fallback to local deterministic embedding
    }
  }
  return {
    vector: computeDeterministicEmbedding(text),
    provider: 'local_deterministic',
  };
}

function bootstrapVaultFileFromExample(): void {
  try {
    fs.mkdirSync(BRAND_DATA_DIR, { recursive: true });
    if (!fs.existsSync(VAULT_FILE) && fs.existsSync(VAULT_EXAMPLE_FILE)) {
      fs.copyFileSync(VAULT_EXAMPLE_FILE, VAULT_FILE);
    }
  } catch {
    // Non-fatal on read-only layer
  }
}

export function buildDefaultVaultFromWorkspaces(): VaultHierarchy {
  const wsStore = readPersistedWorkspaces();
  const companies: CompanyEntity[] = [];
  const subBrands: SubBrandEntity[] = [];
  const products: ProductEntity[] = [];
  const tasteMemory: TasteMemoryItem[] = [];

  for (const ws of wsStore.workspaces) {
    const companyId = sanitizeEntityId(`co-${ws.id}`, 'co');
    const subBrandId = sanitizeEntityId(`sb-${ws.id}`, 'sb');
    const productId = sanitizeEntityId(`prod-${ws.id}`, 'prod');

    companies.push({
      id: companyId,
      name: ws.companyName || ws.productName,
      industry: 'Software & Digital Products',
      defaultRegion: 'Global',
      createdAt: ws.updatedAt || new Date().toISOString(),
    });
    subBrands.push({
      id: subBrandId,
      companyId,
      name: `${ws.productName} Studio`,
      voiceTone: 'Warm, confident, clear human storyteller',
      primaryHex: ws.primaryHex,
      secondaryHex: ws.secondaryHex || '#0B3061',
      accentHex: ws.accentHex,
      backgroundHex: ws.backgroundHex,
      fontVibe: ws.fontVibe,
      logoUrl: ws.logoUrl || '',
      cleanedLogoDataUrl: ws.cleanedLogoDataUrl,
      logoHasDarkContent: ws.logoHasDarkContent,
    });
    const styleBible = normalizeStyleBible(ws.styleBible);
    products.push({
      id: productId,
      companyId,
      subBrandId,
      workspaceId: ws.id,
      name: ws.productName,
      spokenPronunciation: ws.spokenPronunciation,
      domain: cleanPublicDomain(ws.domain || ws.url, 'nguru.org'),
      url: ws.url,
      tagline: ws.tagline,
      audienceProfile: ws.audienceProfile,
      visualCastingAndSetting: ws.visualCastingAndSetting || '',
      corePainPoints: ws.corePainPoints || [],
      connectedFeaturesList: ws.connectedFeaturesList || [],
      realBenefits: ws.realBenefits || [],
      forbiddenClaims: ws.forbiddenClaims || [],
      assets: ws.taggedUIScreenshots || [],
      defaultCTAs: ws.defaultCTAs,
      styleBible,
      updatedAt: ws.updatedAt || new Date().toISOString(),
    });

    for (const rule of styleBible.learnedRules.slice(0, 6)) {
      tasteMemory.push({
        id: `mem-${rule.id}`,
        companyId,
        subBrandId,
        productId,
        polarity: rule.polarity,
        lesson: rule.rule,
        source: 'seed',
        embedding: computeDeterministicEmbedding(rule.rule),
        createdAt: rule.createdAt,
      });
    }
  }

  return {
    activeCompanyId: companies[0]?.id || 'co-default',
    activeSubBrandId: subBrands[0]?.id || 'sb-default',
    activeProductId: products[0]?.id || 'prod-default',
    companies,
    subBrands,
    products,
    tasteMemory,
  };
}

export function normalizeVaultHierarchy(raw: Partial<VaultHierarchy> | null | undefined): VaultHierarchy {
  const fallback = buildDefaultVaultFromWorkspaces();
  if (!raw || !Array.isArray(raw.companies) || !Array.isArray(raw.products) || raw.products.length === 0) {
    return fallback;
  }

  const companies: CompanyEntity[] = raw.companies.map((c, idx) => ({
    id: sanitizeEntityId(c?.id, `co-${idx + 1}`),
    name: String(c?.name || `Company ${idx + 1}`).trim().slice(0, 80),
    industry: String(c?.industry || 'Technology').trim().slice(0, 80),
    defaultRegion: String(c?.defaultRegion || 'Global').trim().slice(0, 80),
    createdAt: typeof c?.createdAt === 'string' ? c.createdAt : new Date().toISOString(),
  }));

  const companyIds = new Set(companies.map((c) => c.id));
  const rawSubBrands = Array.isArray(raw.subBrands) ? raw.subBrands : [];
  const subBrands: SubBrandEntity[] = rawSubBrands
    .filter((sb) => sb && companyIds.has(String(sb.companyId || '')))
    .map((sb, idx) => ({
      id: sanitizeEntityId(sb.id, `sb-${idx + 1}`),
      companyId: String(sb.companyId),
      name: String(sb.name || `Sub-Brand ${idx + 1}`).trim().slice(0, 80),
      voiceTone: String(sb.voiceTone || 'Warm, crisp, direct').trim().slice(0, 160),
      primaryHex: /^#[0-9A-Fa-f]{6}$/.test(String(sb.primaryHex || ''))
        ? String(sb.primaryHex).toUpperCase()
        : '#10B981',
      secondaryHex: /^#[0-9A-Fa-f]{6}$/.test(String(sb.secondaryHex || ''))
        ? String(sb.secondaryHex).toUpperCase()
        : '#0B3061',
      accentHex: /^#[0-9A-Fa-f]{6}$/.test(String(sb.accentHex || ''))
        ? String(sb.accentHex).toUpperCase()
        : '#38BDF8',
      backgroundHex: /^#[0-9A-Fa-f]{6}$/.test(String(sb.backgroundHex || ''))
        ? String(sb.backgroundHex).toUpperCase()
        : '#0A1128',
      fontVibe:
        sb.fontVibe === 'editorial_serif' || sb.fontVibe === 'technical_mono'
          ? sb.fontVibe
          : 'geometric_sans',
      logoUrl: typeof sb.logoUrl === 'string' ? sb.logoUrl.slice(0, 2048) : '',
      cleanedLogoDataUrl:
        typeof sb.cleanedLogoDataUrl === 'string' ? sb.cleanedLogoDataUrl.slice(0, 2048) : undefined,
      logoHasDarkContent:
        typeof sb.logoHasDarkContent === 'boolean' ? sb.logoHasDarkContent : undefined,
    }));

  if (subBrands.length === 0) return fallback;
  const subBrandById = new Map(subBrands.map((s) => [s.id, s]));

  const products: ProductEntity[] = raw.products
    .filter((p) => {
      if (!p) return false;
      const sb = subBrandById.get(String(p.subBrandId || ''));
      return Boolean(sb && sb.companyId === String(p.companyId || ''));
    })
    .map((p, idx) => {
      const domain = cleanPublicDomain(String(p.domain || p.url || 'example.com'), 'example.com');
      return {
        id: sanitizeEntityId(p.id, `prod-${idx + 1}`),
        companyId: String(p.companyId),
        subBrandId: String(p.subBrandId),
        workspaceId: p.workspaceId ? sanitizeEntityId(p.workspaceId, 'ws') : undefined,
        name: String(p.name || `Product ${idx + 1}`).trim().slice(0, 80),
        spokenPronunciation: p.spokenPronunciation
          ? String(p.spokenPronunciation).trim().slice(0, 60)
          : undefined,
        domain,
        url: String(p.url || `https://${domain}`).trim().slice(0, 256),
        tagline: String(p.tagline || '').trim().slice(0, 240),
        audienceProfile: String(p.audienceProfile || 'Modern customers').trim().slice(0, 260),
        visualCastingAndSetting: String(p.visualCastingAndSetting || '').trim().slice(0, 600),
        corePainPoints: Array.isArray(p.corePainPoints)
          ? p.corePainPoints.map((x) => String(x).trim().slice(0, 200)).filter(Boolean).slice(0, 8)
          : [],
        connectedFeaturesList: Array.isArray(p.connectedFeaturesList)
          ? p.connectedFeaturesList.slice(0, 8)
          : [],
        realBenefits: Array.isArray(p.realBenefits)
          ? p.realBenefits.map((x) => String(x).trim().slice(0, 200)).filter(Boolean).slice(0, 8)
          : [],
        forbiddenClaims: Array.isArray(p.forbiddenClaims)
          ? p.forbiddenClaims.map((x) => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 16)
          : [],
        assets: Array.isArray(p.assets) ? p.assets.slice(0, 6) : [],
        defaultCTAs: p.defaultCTAs || {
          organicCommentCta: 'Comment "SYSTEM" for our 1-page guide.',
          commentKeyword: 'SYSTEM',
          directProductCta: `Try ${p.name || 'this product'} at ${domain}`,
        },
        styleBible: normalizeStyleBible(p.styleBible),
        updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : new Date().toISOString(),
      };
    });

  if (products.length === 0) return fallback;
  const productById = new Map(products.map((p) => [p.id, p]));

  const tasteMemory: TasteMemoryItem[] = (Array.isArray(raw.tasteMemory) ? raw.tasteMemory : [])
    .filter((m) => {
      if (!m || !m.lesson) return false;
      const prod = productById.get(String(m.productId || ''));
      return Boolean(
        prod && prod.companyId === String(m.companyId || '') && prod.subBrandId === String(m.subBrandId || '')
      );
    })
    .map((m, idx) => ({
      id: sanitizeEntityId(m.id, `mem-${idx + 1}`),
      companyId: String(m.companyId),
      subBrandId: String(m.subBrandId),
      productId: String(m.productId),
      polarity: m.polarity === 'M-' ? ('M-' as const) : ('M+' as const),
      lesson: String(m.lesson).trim().slice(0, 320),
      source: (
        m.source === 'vlm_critique' || m.source === 'trend_radar' || m.source === 'seed'
          ? m.source
          : 'director_feedback'
      ) as TasteMemoryItem['source'],
      embedding:
        Array.isArray(m.embedding) && m.embedding.length > 0
          ? m.embedding
          : computeDeterministicEmbedding(String(m.lesson)),
      createdAt: typeof m.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
    }))
    .slice(0, 200);

  const activeProduct =
    productById.get(String(raw.activeProductId || '')) || products[0];

  return {
    activeCompanyId: activeProduct.companyId,
    activeSubBrandId: activeProduct.subBrandId,
    activeProductId: activeProduct.id,
    companies,
    subBrands,
    products,
    tasteMemory,
  };
}

export function readVaultHierarchy(): VaultHierarchy {
  bootstrapVaultFileFromExample();
  if (VAULT_FILE.startsWith(BRAND_DATA_DIR + path.sep) && fs.existsSync(VAULT_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8')) as Partial<VaultHierarchy>;
      return normalizeVaultHierarchy(parsed);
    } catch {
      // Fallback cleanly
    }
  }
  const seeded = buildDefaultVaultFromWorkspaces();
  writeVaultHierarchy(seeded);
  return seeded;
}

export function writeVaultHierarchy(vault: VaultHierarchy): VaultHierarchy {
  if (!VAULT_FILE.startsWith(BRAND_DATA_DIR + path.sep)) {
    throw new Error('Vault path escaped confinement directory.');
  }
  const normalized = normalizeVaultHierarchy(vault);
  fs.mkdirSync(BRAND_DATA_DIR, { recursive: true });
  const tmpPath = path.resolve(BRAND_DATA_DIR, `vault.${process.pid}.tmp.json`);
  if (!tmpPath.startsWith(BRAND_DATA_DIR + path.sep)) {
    throw new Error('Temp vault path escaped confinement directory.');
  }
  fs.writeFileSync(tmpPath, JSON.stringify(normalized, null, 2), 'utf8');
  fs.renameSync(tmpPath, VAULT_FILE);
  return normalized;
}

/**
 * Strictly isolates taste memory retrieval to ONE exact `(companyId, subBrandId, productId)`
 * tuple so learned preferences from Brand A NEVER leak into Brand B or Product B.
 */
export async function queryIsolatedTasteMemory(params: {
  vault: VaultHierarchy;
  companyId: string;
  subBrandId: string;
  productId: string;
  queryText: string;
  limit?: number;
}): Promise<Array<TasteMemoryItem & { similarity: number }>> {
  const scoped = params.vault.tasteMemory.filter(
    (m) =>
      m.companyId === params.companyId &&
      m.subBrandId === params.subBrandId &&
      m.productId === params.productId
  );
  if (scoped.length === 0) return [];

  const queryVec = (await embedTasteText(params.queryText)).vector;
  const scored = scoped.map((item) => {
    const itemVec =
      Array.isArray(item.embedding) && item.embedding.length === queryVec.length
        ? item.embedding
        : computeDeterministicEmbedding(item.lesson);
    const sim =
      itemVec.length === queryVec.length
        ? cosineSimilarity(queryVec, itemVec)
        : cosineSimilarity(computeDeterministicEmbedding(params.queryText), computeDeterministicEmbedding(item.lesson));
    return { ...item, similarity: Number(sim.toFixed(4)) };
  });

  scored.sort((a, b) => b.similarity - a.similarity);
  return scored.slice(0, Math.max(1, Math.min(12, params.limit ?? 6)));
}

/**
 * Converts a strict `(Company, SubBrand, Product)` selection into a compatible `CompanyWorkspace`
 * so all existing timeline, preview, voiceover, and exporter engines keep working seamlessly.
 */
export function vaultSelectionToCompanyWorkspace(
  vault: VaultHierarchy,
  productId?: string
): {
  company: CompanyEntity;
  subBrand: SubBrandEntity;
  product: ProductEntity;
  workspace: CompanyWorkspace;
  isolatedMemory: TasteMemoryItem[];
} {
  const product =
    vault.products.find((p) => p.id === (productId || vault.activeProductId)) ||
    vault.products[0];
  const subBrand =
    vault.subBrands.find((s) => s.id === product.subBrandId && s.companyId === product.companyId) ||
    vault.subBrands[0];
  const company =
    vault.companies.find((c) => c.id === product.companyId) || vault.companies[0];

  const isolatedMemory = vault.tasteMemory.filter(
    (m) =>
      m.companyId === company.id &&
      m.subBrandId === subBrand.id &&
      m.productId === product.id
  );

  const workspace: CompanyWorkspace = {
    id: product.workspaceId || product.id,
    companyName: company.name,
    productName: product.name,
    spokenPronunciation: product.spokenPronunciation || product.name,
    domain: product.domain,
    url: product.url,
    tagline: product.tagline,
    primaryHex: subBrand.primaryHex,
    secondaryHex: subBrand.secondaryHex,
    accentHex: subBrand.accentHex,
    backgroundHex: subBrand.backgroundHex,
    fontVibe: subBrand.fontVibe,
    audienceProfile: product.audienceProfile,
    visualCastingAndSetting: product.visualCastingAndSetting,
    corePainPoints: product.corePainPoints,
    connectedFeaturesList: product.connectedFeaturesList,
    realBenefits: product.realBenefits,
    forbiddenClaims: product.forbiddenClaims,
    logoUrl: subBrand.logoUrl,
    cleanedLogoDataUrl: subBrand.cleanedLogoDataUrl,
    logoHasDarkContent: subBrand.logoHasDarkContent,
    taggedUIScreenshots: product.assets,
    defaultCTAs: product.defaultCTAs,
    styleBible: normalizeStyleBible(product.styleBible),
    updatedAt: product.updatedAt,
  };

  return { company, subBrand, product, workspace, isolatedMemory };
}
