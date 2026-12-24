function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface BrandSpeechOptions {
  productName?: string;
  spokenPronunciation?: string;
}

/**
 * Normalizes any brand URL or subdomain into a clean, memorable public root website
 * for closing CTA cards, watermarks, scripts, and social captions.
 * Collapses app/portal subdomains like `app.example.com` or `os.example.org` -> `example.org`.
 */
export function cleanPublicDomain(rawUrlOrDomain: string | undefined, fallback = 'example.com'): string {
  const raw = String(rawUrlOrDomain || '').trim();
  if (!raw) return fallback;

  let host = raw
    .replace(/^https?:\/\//i, '')
    .replace(/^\/+/, '')
    .split(/[/?#]/)[0]
    .trim()
    .toLowerCase();

  host = host.replace(/:\d+$/, '');
  host = host.replace(/^www\./, '');

  // Strip product/app portal prefixes (e.g. os.domain.org, app.acme.com) so viewers remember the main root site
  host = host.replace(/^(?:os|app|portal|dashboard|login)\.(?=[a-z0-9-]+\.[a-z]{2,}$)/i, '');

  if (!host || !host.includes('.')) {
    return fallback;
  }
  return host;
}

function resolvePrimaryBrandToken(cleanDomain: string, productName?: string): string {
  const prodWords = String(productName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (prodWords.length > 0 && prodWords[0].length >= 2) {
    return prodWords[0];
  }
  const hostRoot = cleanDomain.split('.')[0] || '';
  return hostRoot;
}

function resolveEffectivePronunciation(
  cleanDomain: string,
  options?: BrandSpeechOptions
): { token: string; spoken: string } | null {
  const token = resolvePrimaryBrandToken(cleanDomain, options?.productName);
  const explicit = String(options?.spokenPronunciation || '').trim();
  const isNguru = token.toLowerCase() === 'nguru' || cleanDomain.toLowerCase().includes('nguru');
  if (isNguru) {
    // Auto-upgrade legacy "Ngoo-roo" saved profiles to crisp "En-goo-roo" so TTS never drifts to "unguru" or "nigolo"
    const normalizedSpoken =
      !explicit || /^ngoo[\s-]?roo$/i.test(explicit) ? 'En-goo-roo' : explicit;
    return { token: 'Nguru', spoken: normalizedSpoken };
  }
  if (explicit && token) {
    return { token, spoken: explicit };
  }
  return null;
}

/**
 * Converts a clean root domain like `nguru.org` into natural spoken voiceover words (`En-goo-roo dot org`),
 * applying the active workspace's spokenPronunciation when configured.
 */
export function spokenDomainForVoiceover(
  domainOrUrl: string | undefined,
  fallback = 'example.com',
  options?: BrandSpeechOptions
): string {
  const clean = cleanPublicDomain(domainOrUrl, fallback);
  let spoken = clean.replace(/\./g, ' dot ');
  const pron = resolveEffectivePronunciation(clean, options);
  if (pron) {
    spoken = spoken.replace(new RegExp(`\\b${escapeRegExp(pron.token)}\\b`, 'gi'), pron.spoken);
  }
  return spoken;
}

/**
 * Scrubs any accidental app/portal subdomains (`os.domain.org`, `app.domain.com`) out of copy,
 * replacing them with the clean public root domain.
 */
export function sanitizeBrandClosingCopy(
  text: string,
  brandUrlOrDomain?: string,
  options?: BrandSpeechOptions
): string {
  if (!text) return '';
  const cleanDomain = cleanPublicDomain(brandUrlOrDomain, '');
  if (!cleanDomain) return text;
  const spokenClean = spokenDomainForVoiceover(cleanDomain, cleanDomain, options);
  const escapedRoot = escapeRegExp(cleanDomain);
  const escapedSpokenRoot = escapeRegExp(cleanDomain.replace(/\./g, ' dot '));

  return text
    .replace(new RegExp(`https?:\\/\\/(?:os|app|portal|dashboard)\\.${escapedRoot}\\/?`, 'gi'), cleanDomain)
    .replace(new RegExp(`\\b(?:os|app|portal|dashboard)\\.${escapedRoot}\\b`, 'gi'), cleanDomain)
    .replace(new RegExp(`\\b(?:os|app|portal|dashboard)\\s+dot\\s+${escapedSpokenRoot}\\b`, 'gi'), spokenClean);
}

/**
 * Guarantees visual display text rendered on screen NEVER spells out "dot com"/"dot org"
 * or phonetic TTS pronunciation cues ("En-goo-roo Oh-Ess"). Always renders crisp brand spelling & clean domain visually.
 */
export function buildCleanDisplayText(
  text: string,
  brandUrlOrDomain?: string,
  options?: BrandSpeechOptions
): string {
  const cleanDomain = cleanPublicDomain(brandUrlOrDomain, '');
  let out = sanitizeBrandClosingCopy(text || '', cleanDomain, options);
  if (!cleanDomain) {
    return out
      .replace(/\bOh[\s-]Ess\b/gi, 'OS')
      .replace(/\bO\s+S\b/g, 'OS')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const spokenClean = spokenDomainForVoiceover(cleanDomain, cleanDomain, options);
  const plainSpoken = cleanDomain.replace(/\./g, ' dot ');
  const pron = resolveEffectivePronunciation(cleanDomain, options);

  if (spokenClean) {
    out = out.replace(new RegExp(`\\b${escapeRegExp(spokenClean)}\\b`, 'gi'), cleanDomain);
  }
  if (plainSpoken) {
    out = out.replace(new RegExp(`\\b${escapeRegExp(plainSpoken)}\\b`, 'gi'), cleanDomain);
  }

  if (pron) {
    const escapedPron = escapeRegExp(pron.spoken);
    const displayProduct = options?.productName?.trim() || `${pron.token} OS`;
    out = out
      .replace(new RegExp(`\\b${escapedPron}\\s+dot\\s+[a-z]{2,6}\\b`, 'gi'), cleanDomain)
      .replace(new RegExp(`\\b${escapedPron}\\s+(?:oh[\\s-]?ess|o\\s+s|os)\\b`, 'gi'), `${pron.token} OS`)
      .replace(new RegExp(`\\b${escapedPron}\\b`, 'gi'), pron.token);
    if (pron.token.toLowerCase() === 'nguru') {
      out = out
        .replace(/\b(?:en-goo-roo|ngoo-roo|en-guru|naguru)\s+dot\s+org\b/gi, cleanDomain)
        .replace(/\b(?:en-goo-roo|ngoo-roo|en-guru|naguru)\s+(?:oh[\s-]?ess|o\s+s|os)\b/gi, displayProduct)
        .replace(/\b(?:en-goo-roo|ngoo-roo|en-guru|naguru)\b/gi, pron.token);
    }
  }

  // Collapse spelled-out "Oh-Ess" / "O S" back to "OS" visually
  out = out.replace(/\bOh[\s-]Ess\b/gi, 'OS').replace(/\bO\s+S\b/g, 'OS');

  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Produces natural spoken TTS narration text with workspace pronunciation guidance:
 * converts domains to "dot" form and injects the workspace's phonetic `spokenPronunciation`
 * strictly for audio synthesis ("En-goo-roo Oh-Ess" and "En-goo-roo dot org") without ever altering displayText.
 */
export function buildSpokenTtsScript(
  text: string,
  brandUrlOrDomain?: string,
  options?: BrandSpeechOptions
): string {
  const cleanDomain = cleanPublicDomain(brandUrlOrDomain, '');
  let out = sanitizeBrandClosingCopy(text || '', cleanDomain, options);

  if (cleanDomain) {
    const spokenClean = spokenDomainForVoiceover(cleanDomain, cleanDomain, options);
    const escapedDomain = escapeRegExp(cleanDomain);
    out = out
      .replace(new RegExp(`https?:\\/\\/${escapedDomain}\\/?`, 'gi'), spokenClean)
      .replace(new RegExp(`\\b${escapedDomain}\\b`, 'gi'), spokenClean);
  }

  const pron = resolveEffectivePronunciation(cleanDomain, options);
  if (pron) {
    const escapedToken = escapeRegExp(pron.token);
    out = out
      .replace(new RegExp(`\\b${escapedToken}\\s+OS\\b`, 'gi'), `${pron.spoken} Oh-Ess`)
      .replace(new RegExp(`\\b${escapedToken}\\b`, 'gi'), pron.spoken);
    if (pron.token.toLowerCase() === 'nguru') {
      out = out
        .replace(/\b(?:ngoo-roo|en-guru|naguru)\s+(?:o\s+s|os|oh[\s-]?ess)\b/gi, `${pron.spoken} Oh-Ess`)
        .replace(/\b(?:ngoo-roo|en-guru|naguru)\s+dot\s+org\b/gi, `${pron.spoken} dot org`)
        .replace(/\b(?:ngoo-roo|en-guru|naguru)\b/gi, pron.spoken);
    }
  }

  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Generates a short clean filename-safe slug from a story title or headline.
 */
export function buildStorySlug(rawTitle: string | undefined, fallback = 'story'): string {
  const words = String(rawTitle || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  let out = '';
  for (const w of words) {
    const candidate = out ? `${out}-${w}` : w;
    if (candidate.length > 32 && out) break;
    out = candidate.slice(0, 32);
  }
  return out.replace(/^-+|-+$/g, '') || fallback;
}
