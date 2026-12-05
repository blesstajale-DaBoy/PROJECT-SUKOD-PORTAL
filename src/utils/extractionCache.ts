import type { ExamQuestion, TOSEntry } from '../types/assessment';

export type ExtractionCacheKind = 'questionnaire' | 'tos';

export interface CachedQuestionnaireResult {
  questions: ExamQuestion[];
  sourceName: string;
  cachedAt: number;
}

export interface CachedTOSResult {
  entries: TOSEntry[];
  sourceName: string;
  cachedAt: number;
}

type CacheValue = CachedQuestionnaireResult | CachedTOSResult;

const STORAGE_KEY = 'sukod_extraction_cache_v2_verbatim';
const MAX_ENTRIES = 20;
const TTL_MS = 1000 * 60 * 60 * 6; // 6 hours

const memoryCache = new Map<string, CacheValue>();
let storageHydrated = false;

function hydrateFromSessionStorage(): void {
  if (storageHydrated || typeof window === 'undefined') return;
  storageHydrated = true;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CacheValue>;
    const now = Date.now();
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.cachedAt === 'number' && now - v.cachedAt < TTL_MS) {
        memoryCache.set(k, v);
      }
    }
  } catch {
    // Ignore sessionStorage errors in restricted iframes
  }
}

function persistToSessionStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    const obj: Record<string, CacheValue> = {};
    for (const [k, v] of memoryCache.entries()) {
      obj[k] = v;
    }
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Quota exceeded or storage blocked — keep in-memory cache working cleanly
  }
}

function fnv1aHex(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= b ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0') +
    '-' +
    bytes.length.toString(16)
  );
}

/**
 * Produces a deterministic fingerprint for any uploaded file buffer so repeated
 * uploads of the same file resolve instantaneously from cache.
 */
export async function hashArrayBuffer(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hashBytes = new Uint8Array(digest);
      let hex = '';
      for (let i = 0; i < hashBytes.length; i++) {
        hex += hashBytes[i].toString(16).padStart(2, '0');
      }
      return `sha256:${hex}`;
    }
  } catch {
    // Fallback below
  }
  return `fnv:${fnv1aHex(bytes)}`;
}

/**
 * Normalizes a Google Docs / Sheets / Slides / Drive link to a stable cache key
 * based on file ID + optional sheet gid so different sharing query strings hit cache.
 */
export function buildGoogleLinkCacheKey(
  kind: ExtractionCacheKind,
  rawUrl: string
): string {
  const trimmed = rawUrl.trim();
  const idMatch =
    trimmed.match(/\/d\/([a-zA-Z0-9_-]{15,})/) ||
    trimmed.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
  const gidMatch = trimmed.match(/[?#&]gid=(\d+)/);
  if (idMatch?.[1]) {
    return `${kind}:glink:${idMatch[1]}${gidMatch?.[1] ? `:gid=${gidMatch[1]}` : ''}`;
  }
  return `${kind}:url:${trimmed.toLowerCase()}`;
}

export function buildFileCacheKey(
  kind: ExtractionCacheKind,
  contentHash: string
): string {
  return `${kind}:file:${contentHash}`;
}

export function getCachedQuestionnaire(key: string): CachedQuestionnaireResult | null {
  hydrateFromSessionStorage();
  const hit = memoryCache.get(key) as CachedQuestionnaireResult | undefined;
  if (!hit || !Array.isArray(hit.questions) || hit.questions.length === 0) {
    return null;
  }
  if (Date.now() - hit.cachedAt > TTL_MS) {
    memoryCache.delete(key);
    return null;
  }
  // Refresh LRU recency
  memoryCache.delete(key);
  memoryCache.set(key, hit);
  return {
    ...hit,
    questions: hit.questions.map((q) => ({ ...q, choices: { ...q.choices } })),
  };
}

export function setCachedQuestionnaire(
  key: string,
  questions: ExamQuestion[],
  sourceName: string
): void {
  if (!key || questions.length === 0) return;
  hydrateFromSessionStorage();
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  }
  memoryCache.set(key, {
    questions: questions.map((q) => ({ ...q, choices: { ...q.choices } })),
    sourceName,
    cachedAt: Date.now(),
  });
  while (memoryCache.size > MAX_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
    else break;
  }
  persistToSessionStorage();
}

export function getCachedTOS(key: string): CachedTOSResult | null {
  hydrateFromSessionStorage();
  const hit = memoryCache.get(key) as CachedTOSResult | undefined;
  if (!hit || !Array.isArray(hit.entries) || hit.entries.length === 0) {
    return null;
  }
  if (Date.now() - hit.cachedAt > TTL_MS) {
    memoryCache.delete(key);
    return null;
  }
  memoryCache.delete(key);
  memoryCache.set(key, hit);
  return {
    ...hit,
    entries: hit.entries.map((e) => ({ ...e, itemNumbers: [...e.itemNumbers] })),
  };
}

export function setCachedTOS(
  key: string,
  entries: TOSEntry[],
  sourceName: string
): void {
  if (!key || entries.length === 0) return;
  hydrateFromSessionStorage();
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  }
  memoryCache.set(key, {
    entries: entries.map((e) => ({ ...e, itemNumbers: [...e.itemNumbers] })),
    sourceName,
    cachedAt: Date.now(),
  });
  while (memoryCache.size > MAX_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
    else break;
  }
  persistToSessionStorage();
}
