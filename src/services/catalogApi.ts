import JSZip from 'jszip';
import { Capacitor, CapacitorHttp } from '@capacitor/core';

export type CatalogFormat = 'epub' | 'pdf' | 'cbz' | 'txt' | 'image' | 'unknown';

export interface CatalogDownloadOption {
  format: CatalogFormat;
  label: string;
  url: string;
  mimeType?: string;
}

export interface CatalogItem {
  id: string;
  title: string;
  author: string;
  description?: string;
  coverUrl?: string;
  format: CatalogFormat;
  downloadUrl: string;
  downloads: CatalogDownloadOption[];
  fileSize?: string;
  sourceUrl: string;
  provider?: 'generic' | 'mangadex';
  mangaId?: string;
  languages?: string[];
}

export interface MangaDexChapter {
  id: string;
  chapter: string;
  volume?: string;
  title?: string;
  language: string;
  pages: number;
  scanlationGroup?: string;
  publishedAt?: string;
}

export interface CatalogFetchResult {
  items: CatalogItem[];
  sourceTitle?: string;
  nextUrl?: string | null;
  usedRemoteQuery: boolean;
  detectedKind: 'opds' | 'json' | 'mangadex';
}

const MAX_DOWNLOAD_BYTES = 150 * 1024 * 1024; // 150 MB safety cap for browser IndexedDB

export function validateApiUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Ingresa el enlace de una API o catálogo OPDS.');
  }
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('La URL ingresada no tiene un formato válido.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten enlaces http:// o https://.');
  }
  return parsed;
}

export function buildSearchUrl(
  baseUrl: string,
  query: string
): { url: string; usedRemoteQuery: boolean } {
  const cleanQuery = query.trim();

  if (baseUrl.includes('{query}') || baseUrl.includes('{search}')) {
    const replaced = baseUrl
      .replace(/\{query\}/g, encodeURIComponent(cleanQuery))
      .replace(/\{search\}/g, encodeURIComponent(cleanQuery));
    return { url: replaced, usedRemoteQuery: cleanQuery.length > 0 };
  }

  const parsed = validateApiUrl(baseUrl);
  const host = parsed.hostname.toLowerCase();

  // MangaDex API v5 auto-configuration
  if (host.includes('api.mangadex.org')) {
    if (parsed.pathname === '/' || parsed.pathname === '') {
      parsed.pathname = '/manga';
    }
    if (parsed.pathname.startsWith('/manga')) {
      const includes = parsed.searchParams.getAll('includes[]');
      if (!includes.includes('cover_art')) {
        parsed.searchParams.append('includes[]', 'cover_art');
      }
      if (!includes.includes('author')) {
        parsed.searchParams.append('includes[]', 'author');
      }
      if (!parsed.searchParams.has('limit')) {
        parsed.searchParams.set('limit', '15');
      }
      if (parsed.searchParams.getAll('contentRating[]').length === 0) {
        parsed.searchParams.append('contentRating[]', 'safe');
        parsed.searchParams.append('contentRating[]', 'suggestive');
      }
      if (cleanQuery.length > 0) {
        parsed.searchParams.set('title', cleanQuery);
        parsed.searchParams.set('offset', '0');
        return { url: parsed.toString(), usedRemoteQuery: true };
      }
      if (
        !parsed.searchParams.has('order[followedCount]') &&
        !parsed.searchParams.has('order[latestUploadedChapter]') &&
        !parsed.searchParams.has('order[relevance]')
      ) {
        parsed.searchParams.set('order[followedCount]', 'desc');
      }
    }
    return { url: parsed.toString(), usedRemoteQuery: false };
  }

  if (cleanQuery.length > 0) {
    if (host.includes('gutendex.com')) {
      parsed.searchParams.set('search', cleanQuery);
      return { url: parsed.toString(), usedRemoteQuery: true };
    }
    if (parsed.searchParams.has('search')) {
      parsed.searchParams.set('search', cleanQuery);
      return { url: parsed.toString(), usedRemoteQuery: true };
    }
    if (parsed.searchParams.has('q')) {
      parsed.searchParams.set('q', cleanQuery);
      return { url: parsed.toString(), usedRemoteQuery: true };
    }
  }

  return { url: parsed.toString(), usedRemoteQuery: false };
}

export function inferFormatFromHint(
  urlOrName?: string | null,
  mimeType?: string | null
): CatalogFormat {
  const mime = (mimeType || '').toLowerCase();
  const target = (urlOrName || '').toLowerCase().split('?')[0].split('#')[0];

  if (mime.includes('epub') || target.endsWith('.epub') || target.includes('.epub.')) {
    return 'epub';
  }
  if (mime.includes('pdf') || target.endsWith('.pdf')) {
    return 'pdf';
  }
  if (
    mime.includes('cbz') ||
    mime.includes('cbr') ||
    mime.includes('comicbook') ||
    mime.includes('zip') ||
    target.endsWith('.cbz') ||
    target.endsWith('.cbr') ||
    target.endsWith('.zip')
  ) {
    return 'cbz';
  }
  if (mime.startsWith('text/plain') || target.endsWith('.txt') || target.endsWith('.md')) {
    return 'txt';
  }
  if (
    mime.startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|avif)$/i.test(target)
  ) {
    return 'image';
  }
  return 'unknown';
}

function formatLabel(fmt: CatalogFormat): string {
  switch (fmt) {
    case 'epub':
      return 'EPUB';
    case 'pdf':
      return 'PDF';
    case 'cbz':
      return 'CBZ / ZIP';
    case 'txt':
      return 'TXT';
    case 'image':
      return 'IMG';
    default:
      return 'ARCHIVO';
  }
}

function extensionForFormat(fmt: CatalogFormat): string {
  switch (fmt) {
    case 'epub':
      return '.epub';
    case 'pdf':
      return '.pdf';
    case 'cbz':
      return '.cbz';
    case 'txt':
      return '.txt';
    case 'image':
      return '.jpg';
    default:
      return '.pdf';
  }
}

function resolveMaybeRelativeUrl(href: string | null | undefined, baseUrl: string): string | undefined {
  if (!href) return undefined;
  const trimmed = href.trim();
  if (!trimmed) return undefined;
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return undefined;
  }
}

function isDevProxyAvailable(): boolean {
  try {
    return Boolean(import.meta.env?.DEV) && typeof window !== 'undefined';
  } catch {
    return false;
  }
}

const CATALOG_CACHE_TTL_MS = 60_000;
const catalogResponseCache = new Map<
  string,
  { timestamp: number; result: CatalogFetchResult }
>();

function isExternalHost(targetUrl: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const parsed = new URL(targetUrl, window.location.href);
    return parsed.origin !== window.location.origin;
  } catch {
    return false;
  }
}

async function fetchWithCorsFallback(
  targetUrl: string,
  signal?: AbortSignal,
  timeoutMs: number = 15000
): Promise<Response> {
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs);
  const onExternalAbort = () => timeoutController.abort();

  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      throw new DOMException('Aborted', 'AbortError');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    // In Vite dev, use /__api_proxy directly for external origins to avoid wasted CORS preflights/timeouts
    if (isDevProxyAvailable() && isExternalHost(targetUrl)) {
      return await fetch(`/__api_proxy?url=${encodeURIComponent(targetUrl)}`, {
        signal: timeoutController.signal,
      });
    }

    return await fetch(targetUrl, {
      signal: timeoutController.signal,
      headers: {
        Accept: 'application/json, application/atom+xml, application/xml, text/xml, */*',
      },
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    if (timeoutController.signal.aborted) {
      throw new Error(
        'La API tardó demasiado en responder (timeout de 15s). Intenta de nuevo o prueba otra fuente.'
      );
    }
    throw new Error(
      'No se pudo conectar a la API (posible bloqueo CORS o servidor inaccesible).'
    );
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

function priorityForFormat(fmt: CatalogFormat): number {
  switch (fmt) {
    case 'epub':
      return 0;
    case 'pdf':
      return 1;
    case 'cbz':
      return 2;
    case 'txt':
      return 3;
    case 'image':
      return 4;
    default:
      return 5;
  }
}

function deduplicateDownloads(options: CatalogDownloadOption[]): CatalogDownloadOption[] {
  const seen = new Set<string>();
  const clean: CatalogDownloadOption[] = [];
  for (const opt of options) {
    if (!opt.url || seen.has(opt.url)) continue;
    seen.add(opt.url);
    clean.push(opt);
  }
  clean.sort((a, b) => priorityForFormat(a.format) - priorityForFormat(b.format));
  return clean;
}

export function parseOpdsXml(xmlText: string, baseUrl: string): CatalogFetchResult {
  if (typeof DOMParser === 'undefined') {
    throw new Error('DOMParser no está disponible para leer catálogos OPDS.');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('La respuesta XML/OPDS no tiene un formato válido.');
  }

  const feedTitle =
    doc.querySelector('feed > title')?.textContent?.trim() || undefined;

  let nextUrl: string | null = null;
  const feedLinks = Array.from(doc.querySelectorAll('feed > link'));
  for (const link of feedLinks) {
    if (link.getAttribute('rel') === 'next') {
      nextUrl = resolveMaybeRelativeUrl(link.getAttribute('href'), baseUrl) ?? null;
      break;
    }
  }

  const entries = Array.from(doc.querySelectorAll('entry'));
  const items: CatalogItem[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const title = entry.querySelector('title')?.textContent?.trim();
    if (!title) continue;

    const id =
      entry.querySelector('id')?.textContent?.trim() ||
      `opds-${i}-${title.slice(0, 16)}`;
    const author =
      Array.from(entry.querySelectorAll('author > name'))
        .map((n) => n.textContent?.trim())
        .filter(Boolean)
        .join(', ') || 'Autor Desconocido';
    const description =
      entry.querySelector('summary')?.textContent?.trim() ||
      entry.querySelector('content')?.textContent?.trim() ||
      undefined;

    let coverUrl: string | undefined;
    const downloads: CatalogDownloadOption[] = [];

    const links = Array.from(entry.querySelectorAll('link'));
    for (const link of links) {
      const rel = (link.getAttribute('rel') || '').toLowerCase();
      const type = (link.getAttribute('type') || '').toLowerCase();
      const href = resolveMaybeRelativeUrl(link.getAttribute('href'), baseUrl);
      if (!href) continue;

      if (
        !coverUrl &&
        (rel.includes('opds-spec.org/image') ||
          rel.includes('thumbnail') ||
          rel === 'cover')
      ) {
        coverUrl = href;
        continue;
      }

      if (rel.includes('acquisition') || rel === 'enclosure') {
        const fmt = inferFormatFromHint(href, type);
        if (fmt !== 'unknown' && fmt !== 'image') {
          downloads.push({
            format: fmt,
            label: formatLabel(fmt),
            url: href,
            mimeType: type || undefined,
          });
        }
      }
    }

    const deduped = deduplicateDownloads(downloads);
    if (deduped.length === 0) continue;

    items.push({
      id,
      title,
      author,
      description,
      coverUrl,
      format: deduped[0].format,
      downloadUrl: deduped[0].url,
      downloads: deduped,
      sourceUrl: baseUrl,
    });
  }

  return {
    items,
    sourceTitle: feedTitle,
    nextUrl,
    usedRemoteQuery: false,
    detectedKind: 'opds',
  };
}

function extractAuthorName(raw: unknown): string {
  if (!raw) return 'Autor Desconocido';
  if (typeof raw === 'string') return raw.trim() || 'Autor Desconocido';
  if (Array.isArray(raw)) {
    const names = raw
      .map((entry) => {
        if (typeof entry === 'string') return entry.trim();
        if (entry && typeof entry === 'object') {
          const obj = entry as Record<string, unknown>;
          return String(obj.name || obj.author || obj.title || '').trim();
        }
        return '';
      })
      .filter(Boolean);
    return names.length > 0 ? names.join(', ') : 'Autor Desconocido';
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return String(obj.name || obj.author || '').trim() || 'Autor Desconocido';
  }
  return 'Autor Desconocido';
}

export function parseJsonCatalog(payload: unknown, baseUrl: string): CatalogFetchResult {
  let rawList: unknown[] = [];
  let sourceTitle: string | undefined;
  let nextUrl: string | null = null;

  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    sourceTitle =
      typeof obj.title === 'string'
        ? obj.title
        : typeof obj.name === 'string'
          ? obj.name
          : undefined;
    nextUrl =
      typeof obj.next === 'string'
        ? resolveMaybeRelativeUrl(obj.next, baseUrl) ?? null
        : typeof obj.nextPage === 'string'
          ? resolveMaybeRelativeUrl(obj.nextPage, baseUrl) ?? null
          : null;

    const candidates = [
      obj.results,
      obj.items,
      obj.books,
      obj.docs,
      obj.data,
      obj.entries,
      obj.content,
      (obj.response as Record<string, unknown> | undefined)?.docs,
    ];
    for (const candidate of candidates) {
      if (Array.isArray(candidate)) {
        rawList = candidate;
        break;
      }
    }
  }

  const items: CatalogItem[] = [];

  for (let i = 0; i < rawList.length; i++) {
    const entry = rawList[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;

    const title = String(obj.title || obj.name || '').trim();
    if (!title) continue;

    const id = String(obj.id || obj.identifier || obj.slug || `json-${i}`);
    const author = extractAuthorName(
      obj.authors || obj.author || obj.creator || obj.creators
    );
    const description =
      typeof obj.description === 'string'
        ? obj.description
        : typeof obj.summary === 'string'
          ? obj.summary
          : Array.isArray(obj.summaries) && typeof obj.summaries[0] === 'string'
            ? obj.summaries[0]
            : undefined;
    const fileSize =
      typeof obj.fileSize === 'string'
        ? obj.fileSize
        : typeof obj.size === 'string'
          ? obj.size
          : undefined;

    let coverUrl = resolveMaybeRelativeUrl(
      typeof obj.coverUrl === 'string'
        ? obj.coverUrl
        : typeof obj.cover === 'string'
          ? obj.cover
          : typeof obj.thumbnail === 'string'
            ? obj.thumbnail
            : typeof obj.image === 'string'
              ? obj.image
              : undefined,
      baseUrl
    );

    const downloads: CatalogDownloadOption[] = [];

    // 1. Gutendex-style `formats` map: { "application/epub+zip": "https://...", "image/jpeg": "..." }
    if (obj.formats && typeof obj.formats === 'object' && !Array.isArray(obj.formats)) {
      const formatsMap = obj.formats as Record<string, unknown>;
      for (const [mime, rawHref] of Object.entries(formatsMap)) {
        if (typeof rawHref !== 'string') continue;
        const resolved = resolveMaybeRelativeUrl(rawHref, baseUrl);
        if (!resolved) continue;
        const lowerMime = mime.toLowerCase();

        if (lowerMime.startsWith('image/') && !coverUrl) {
          coverUrl = resolved;
          continue;
        }
        if (lowerMime.includes('octet-stream') || lowerMime.includes('html')) {
          continue;
        }
        const fmt = inferFormatFromHint(resolved, lowerMime);
        if (fmt !== 'unknown' && fmt !== 'image') {
          downloads.push({
            format: fmt,
            label: formatLabel(fmt),
            url: resolved,
            mimeType: lowerMime,
          });
        }
      }
    }

    // 2. Custom `downloads` / `files` array
    const filesArray = Array.isArray(obj.downloads)
      ? obj.downloads
      : Array.isArray(obj.files)
        ? obj.files
        : null;
    if (filesArray) {
      for (const f of filesArray) {
        if (!f || typeof f !== 'object') continue;
        const fObj = f as Record<string, unknown>;
        const rawHref = String(fObj.url || fObj.downloadUrl || fObj.href || '');
        const resolved = resolveMaybeRelativeUrl(rawHref, baseUrl);
        if (!resolved) continue;
        const explicitFmt =
          typeof fObj.format === 'string'
            ? inferFormatFromHint(`.${fObj.format}`, String(fObj.mimeType || ''))
            : inferFormatFromHint(resolved, String(fObj.mimeType || ''));
        if (explicitFmt !== 'unknown') {
          downloads.push({
            format: explicitFmt,
            label: formatLabel(explicitFmt),
            url: resolved,
            mimeType: typeof fObj.mimeType === 'string' ? fObj.mimeType : undefined,
          });
        }
      }
    }

    // 3. Single direct URL fields (`downloadUrl`, `fileUrl`, `download_url`, `pdfUrl`, `epubUrl`, `url`)
    const directCandidates: Array<{ url: unknown; hint?: string }> = [
      { url: obj.downloadUrl, hint: typeof obj.format === 'string' ? `.${obj.format}` : undefined },
      { url: obj.download_url, hint: typeof obj.format === 'string' ? `.${obj.format}` : undefined },
      { url: obj.fileUrl, hint: typeof obj.format === 'string' ? `.${obj.format}` : undefined },
      { url: obj.epubUrl, hint: '.epub' },
      { url: obj.pdfUrl, hint: '.pdf' },
      { url: obj.cbzUrl, hint: '.cbz' },
      { url: obj.url, hint: typeof obj.format === 'string' ? `.${obj.format}` : undefined },
    ];

    for (const candidate of directCandidates) {
      if (typeof candidate.url !== 'string') continue;
      const resolved = resolveMaybeRelativeUrl(candidate.url, baseUrl);
      if (!resolved) continue;
      const fmt = inferFormatFromHint(
        candidate.hint || resolved,
        typeof obj.mimeType === 'string' ? obj.mimeType : undefined
      );
      downloads.push({
        format: fmt,
        label: formatLabel(fmt),
        url: resolved,
      });
    }

    const deduped = deduplicateDownloads(downloads);
    if (deduped.length === 0) continue;

    items.push({
      id,
      title,
      author,
      description,
      coverUrl,
      format: deduped[0].format,
      downloadUrl: deduped[0].url,
      downloads: deduped,
      fileSize,
      sourceUrl: baseUrl,
    });
  }

  return {
    items,
    sourceTitle,
    nextUrl,
    usedRemoteQuery: false,
    detectedKind: 'json',
  };
}

function pickLocalizedText(
  map: Record<string, string> | undefined,
  altMaps?: Array<Record<string, string>>
): string {
  const preferredLangs = ['es', 'es-la', 'en'];
  if (map) {
    for (const lang of preferredLangs) {
      if (map[lang] && map[lang].trim()) return map[lang].trim();
    }
  }
  if (altMaps) {
    for (const lang of preferredLangs) {
      for (const alt of altMaps) {
        if (alt[lang] && alt[lang].trim()) return alt[lang].trim();
      }
    }
  }
  if (map) {
    for (const lang of ['ja-ro', 'ko-ro', 'ja']) {
      if (map[lang] && map[lang].trim()) return map[lang].trim();
    }
    const first = Object.values(map).find((v) => typeof v === 'string' && v.trim());
    if (first) return first.trim();
  }
  return '';
}

const COVER_CACHE_LIMIT = 150;
const MAX_CONCURRENT_COVER_FETCHES = 4;
const coverBlobUrlCache = new Map<string, string>();
const inFlightCoverFetches = new Map<string, Promise<string | null>>();
let activeCoverFetches = 0;
const pendingCoverQueue: Array<() => void> = [];

function detectImageMime(bytes: Uint8Array, headerMime: string): string | null {
  if (bytes.byteLength < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  const cleanHeader = headerMime.split(';')[0].trim().toLowerCase();
  if (cleanHeader.startsWith('image/')) return cleanHeader;
  return null;
}

function storeCoverInCache(sourceUrl: string, blobUrl: string): void {
  if (coverBlobUrlCache.has(sourceUrl)) {
    coverBlobUrlCache.delete(sourceUrl);
  }
  coverBlobUrlCache.set(sourceUrl, blobUrl);
  if (coverBlobUrlCache.size > COVER_CACHE_LIMIT) {
    const oldestKey = coverBlobUrlCache.keys().next().value;
    if (oldestKey) {
      const oldestUrl = coverBlobUrlCache.get(oldestKey);
      coverBlobUrlCache.delete(oldestKey);
      if (oldestUrl && oldestUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(oldestUrl);
        } catch {
          // Ignore revoke errors
        }
      }
    }
  }
}

export function getCachedCoverUrl(sourceUrl?: string): string | null {
  if (!sourceUrl) return null;
  const cached = coverBlobUrlCache.get(sourceUrl);
  if (!cached) return null;
  // Refresh LRU recency
  coverBlobUrlCache.delete(sourceUrl);
  coverBlobUrlCache.set(sourceUrl, cached);
  return cached;
}

export function shouldUseNativeCoverFetch(sourceUrl?: string): boolean {
  if (!sourceUrl || !Capacitor.isNativePlatform()) return false;
  return sourceUrl.includes('uploads.mangadex.org');
}

export function isNativePlatform(): boolean {
  return Capacitor.isNativePlatform();
}

export async function fetchNativeCoverUrl(
  sourceUrl: string
): Promise<string | null> {
  if (!sourceUrl || !Capacitor.isNativePlatform()) return null;

  const cached = getCachedCoverUrl(sourceUrl);
  if (cached) return cached;

  const existing = inFlightCoverFetches.get(sourceUrl);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    if (activeCoverFetches >= MAX_CONCURRENT_COVER_FETCHES) {
      await new Promise<void>((resolve) => {
        pendingCoverQueue.push(resolve);
      });
    }
    activeCoverFetches += 1;
    try {
      const res = await CapacitorHttp.get({
        url: sourceUrl,
        headers: {
          'User-Agent': 'LuminaReader/1.0',
          Accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8',
        },
        responseType: 'arraybuffer',
        connectTimeout: 12000,
        readTimeout: 12000,
      });

      const status = Number(res.status || 0);
      if (status < 200 || status >= 300 || typeof res.data !== 'string' || !res.data) {
        return null;
      }

      const bytes = base64ToUint8Array(res.data);
      const headerMime = getHeaderCaseInsensitive(res.headers, 'content-type');
      const imageMime = detectImageMime(bytes, headerMime);
      if (!imageMime) {
        return null;
      }

      const blobUrl = URL.createObjectURL(new Blob([bytes], { type: imageMime }));
      storeCoverInCache(sourceUrl, blobUrl);
      return blobUrl;
    } catch {
      return null;
    } finally {
      activeCoverFetches = Math.max(0, activeCoverFetches - 1);
      const next = pendingCoverQueue.shift();
      if (next) next();
    }
  })();

  inFlightCoverFetches.set(sourceUrl, task);
  try {
    return await task;
  } finally {
    inFlightCoverFetches.delete(sourceUrl);
  }
}

function maybeProxyCoverUrl(url: string): string {
  if (isDevProxyAvailable() && url.includes('uploads.mangadex.org')) {
    return `/__api_proxy?url=${encodeURIComponent(url)}`;
  }
  return url;
}

export function parseMangaDexCatalog(
  payload: unknown,
  requestUrl: string
): CatalogFetchResult | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  if (obj.result !== 'ok' || !Array.isArray(obj.data)) return null;

  const list = obj.data as Array<Record<string, unknown>>;
  const hasMangaItems =
    list.length === 0
      ? requestUrl.includes('api.mangadex.org')
      : list.some((entry) => entry?.type === 'manga');
  if (!hasMangaItems) return null;

  const items: CatalogItem[] = [];

  for (const entry of list) {
    if (entry.type !== 'manga') continue;
    const id = String(entry.id || '');
    const attrs = (entry.attributes || {}) as Record<string, unknown>;
    const rels = Array.isArray(entry.relationships)
      ? (entry.relationships as Array<Record<string, unknown>>)
      : [];

    const titleMap = attrs.title as Record<string, string> | undefined;
    const altTitles = Array.isArray(attrs.altTitles)
      ? (attrs.altTitles as Array<Record<string, string>>)
      : undefined;
    const descMap = attrs.description as Record<string, string> | undefined;

    const title = pickLocalizedText(titleMap, altTitles) || 'Manga sin título';
    const description = pickLocalizedText(descMap) || undefined;

    const authorNames = rels
      .filter((r) => r.type === 'author' || r.type === 'artist')
      .map((r) => {
        const rAttrs = r.attributes as Record<string, unknown> | undefined;
        return typeof rAttrs?.name === 'string' ? rAttrs.name.trim() : '';
      })
      .filter(Boolean);
    const uniqueAuthors = Array.from(new Set(authorNames));
    const author = uniqueAuthors.length > 0 ? uniqueAuthors.join(', ') : 'Autor Desconocido';

    const coverRel = rels.find((r) => r.type === 'cover_art');
    const coverFileName = (coverRel?.attributes as Record<string, unknown> | undefined)
      ?.fileName;
    const coverUrl =
      typeof coverFileName === 'string' && coverFileName
        ? maybeProxyCoverUrl(
            `https://uploads.mangadex.org/covers/${id}/${coverFileName}.256.jpg`
          )
        : undefined;

    const langs = Array.isArray(attrs.availableTranslatedLanguages)
      ? (attrs.availableTranslatedLanguages as string[]).filter(
          (l) => typeof l === 'string'
        )
      : [];

    items.push({
      id: `md-${id}`,
      mangaId: id,
      provider: 'mangadex',
      title,
      author,
      description,
      coverUrl,
      format: 'cbz',
      downloadUrl: '',
      downloads: [
        {
          format: 'cbz',
          label: 'MANGA (CBZ)',
          url: `mangadex://${id}`,
        },
      ],
      languages: langs,
      sourceUrl: requestUrl,
    });
  }

  let nextUrl: string | null = null;
  const limit = Number(obj.limit || 20);
  const offset = Number(obj.offset || 0);
  const total = Number(obj.total || 0);
  if (offset + limit < total) {
    try {
      const next = new URL(requestUrl);
      next.searchParams.set('offset', String(offset + limit));
      next.searchParams.set('limit', String(limit));
      nextUrl = next.toString();
    } catch {
      nextUrl = null;
    }
  }

  return {
    items,
    sourceTitle: 'MangaDex',
    nextUrl,
    usedRemoteQuery: false,
    detectedKind: 'mangadex',
  };
}

function getHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  name: string
): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v || '';
  }
  return '';
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const clean = base64.includes(',') ? base64.split(',').pop() || '' : base64;
  const binary = atob(clean.replace(/\s+/g, ''));
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

interface TextHttpResult {
  status: number;
  ok: boolean;
  contentType: string;
  text: string;
  jsonData?: unknown;
}

async function fetchTextOrJson(
  targetUrl: string,
  signal?: AbortSignal,
  timeoutMs: number = 15000
): Promise<TextHttpResult> {
  if (Capacitor.isNativePlatform()) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const res = await CapacitorHttp.get({
        url: targetUrl,
        headers: {
          'User-Agent': 'LuminaReader/1.0',
          Accept: 'application/json, application/atom+xml, application/xml, text/xml, */*',
        },
        responseType: 'text',
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
      });

      const status = Number(res.status || 0);
      const ok = status >= 200 && status < 300;
      const contentType = getHeaderCaseInsensitive(res.headers, 'content-type').toLowerCase();

      if (res.data !== null && typeof res.data === 'object') {
        return {
          status,
          ok,
          contentType: contentType || 'application/json',
          text: JSON.stringify(res.data),
          jsonData: res.data,
        };
      }

      return {
        status,
        ok,
        contentType,
        text: typeof res.data === 'string' ? res.data : String(res.data ?? ''),
      };
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new Error(
        err instanceof Error && err.message
          ? `Error de red: ${err.message}`
          : 'No se pudo conectar a la API desde el dispositivo.'
      );
    }
  }

  const response = await fetchWithCorsFallback(targetUrl, signal, timeoutMs);
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const text = await response.text();
  return {
    status: response.status,
    ok: response.ok,
    contentType,
    text,
  };
}

async function fetchBinaryBytes(
  targetUrl: string,
  onProgress?: (percent: number | null) => void,
  signal?: AbortSignal,
  timeoutMs: number = 30000
): Promise<{ bytes: Uint8Array<ArrayBuffer>; contentType: string }> {
  if (Capacitor.isNativePlatform()) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const res = await CapacitorHttp.get({
      url: targetUrl,
      headers: {
        'User-Agent': 'LuminaReader/1.0',
      },
      responseType: 'arraybuffer',
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
    const status = Number(res.status || 0);
    if (status < 200 || status >= 300) {
      throw new Error(`Error al descargar archivo (HTTP ${status}).`);
    }
    const contentType =
      getHeaderCaseInsensitive(res.headers, 'content-type') ||
      'application/octet-stream';
    if (typeof res.data !== 'string') {
      throw new Error('Respuesta binaria inválida desde el servidor.');
    }
    const bytes = base64ToUint8Array(res.data);
    if (bytes.byteLength > MAX_DOWNLOAD_BYTES) {
      throw new Error('El archivo supera el límite de 150 MB para almacenamiento local.');
    }
    onProgress?.(100);
    return { bytes, contentType };
  }

  const response = await fetchWithCorsFallback(targetUrl, signal, timeoutMs);
  if (!response.ok) {
    throw new Error(`Error al descargar el archivo (HTTP ${response.status}).`);
  }

  const contentLengthHeader = response.headers.get('content-length');
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;
  if (totalBytes > MAX_DOWNLOAD_BYTES) {
    throw new Error('El archivo supera el límite de 150 MB para almacenamiento local.');
  }

  const contentType =
    response.headers.get('content-type') || 'application/octet-stream';

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let loaded = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        loaded += value.byteLength;
        if (loaded > MAX_DOWNLOAD_BYTES) {
          reader.cancel().catch(() => {});
          throw new Error('El archivo supera el límite de 150 MB para almacenamiento local.');
        }
        chunks.push(new Uint8Array(value));
        if (totalBytes > 0) {
          onProgress?.(Math.min(100, Math.round((loaded / totalBytes) * 100)));
        }
      }
    }

    const merged = new Uint8Array(new ArrayBuffer(loaded));
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes: merged, contentType };
  }

  const buf = await response.arrayBuffer();
  return { bytes: new Uint8Array(buf), contentType };
}

export async function fetchMangaDexChapters(
  mangaId: string,
  languages: string[] = ['es', 'es-la', 'en'],
  offset: number = 0,
  limit: number = 50,
  signal?: AbortSignal
): Promise<{ chapters: MangaDexChapter[]; total: number; hasMore: boolean }> {
  const url = new URL(`https://api.mangadex.org/manga/${encodeURIComponent(mangaId)}/feed`);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('offset', String(offset));
  url.searchParams.set('order[volume]', 'asc');
  url.searchParams.set('order[chapter]', 'asc');
  url.searchParams.append('includes[]', 'scanlation_group');
  url.searchParams.append('contentRating[]', 'safe');
  url.searchParams.append('contentRating[]', 'suggestive');
  url.searchParams.append('contentRating[]', 'erotica');
  for (const lang of languages) {
    url.searchParams.append('translatedLanguage[]', lang);
  }

  const res = await fetchTextOrJson(url.toString(), signal, 15000);
  if (!res.ok) {
    throw new Error(`No se pudieron cargar los capítulos (HTTP ${res.status}).`);
  }

  const json = (res.jsonData ?? JSON.parse(res.text)) as Record<string, unknown>;
  const data = Array.isArray(json.data)
    ? (json.data as Array<Record<string, unknown>>)
    : [];

  const chapters: MangaDexChapter[] = [];
  for (const item of data) {
    const attrs = (item.attributes || {}) as Record<string, unknown>;
    const pages = Number(attrs.pages || 0);
    const externalUrl = attrs.externalUrl;
    if (pages <= 0 || externalUrl) continue;

    const rels = Array.isArray(item.relationships)
      ? (item.relationships as Array<Record<string, unknown>>)
      : [];
    const groupRel = rels.find((r) => r.type === 'scanlation_group');
    const groupName = (groupRel?.attributes as Record<string, unknown> | undefined)?.name;

    chapters.push({
      id: String(item.id || ''),
      chapter: attrs.chapter ? String(attrs.chapter) : 'Único',
      volume: attrs.volume ? String(attrs.volume) : undefined,
      title: typeof attrs.title === 'string' && attrs.title.trim() ? attrs.title.trim() : undefined,
      language: String(attrs.translatedLanguage || 'es'),
      pages,
      scanlationGroup: typeof groupName === 'string' ? groupName : undefined,
      publishedAt: typeof attrs.publishAt === 'string' ? attrs.publishAt : undefined,
    });
  }

  const total = Number(json.total || chapters.length);
  return {
    chapters,
    total,
    hasMore: offset + limit < total,
  };
}

export async function downloadMangaDexChapterAsCbz(
  mangaTitle: string,
  chapter: MangaDexChapter,
  onProgress?: (percent: number | null, detail?: string) => void,
  signal?: AbortSignal
): Promise<File> {
  onProgress?.(0, 'Conectando al servidor...');

  const atHomeRes = await fetchTextOrJson(
    `https://api.mangadex.org/at-home/server/${encodeURIComponent(chapter.id)}`,
    signal,
    15000
  );
  if (!atHomeRes.ok) {
    throw new Error(`Error al obtener páginas del capítulo (HTTP ${atHomeRes.status}).`);
  }

  const atHome = (atHomeRes.jsonData ?? JSON.parse(atHomeRes.text)) as {
    baseUrl?: string;
    chapter?: { hash?: string; data?: string[]; dataSaver?: string[] };
  };

  const baseUrl = atHome.baseUrl;
  const hash = atHome.chapter?.hash;
  const useDataSaver =
    Array.isArray(atHome.chapter?.dataSaver) && atHome.chapter.dataSaver.length > 0;
  const pageFiles = useDataSaver
    ? atHome.chapter!.dataSaver!
    : atHome.chapter?.data || [];
  const qualityPath = useDataSaver ? 'data-saver' : 'data';

  if (!baseUrl || !hash || pageFiles.length === 0) {
    throw new Error('Este capítulo no tiene páginas descargables en MangaDex.');
  }

  const zip = new JSZip();
  const total = pageFiles.length;
  let completed = 0;

  // Controlled concurrency (3 pages at a time) for speed and rate-limit friendliness
  const CONCURRENCY = 3;
  for (let start = 0; start < total; start += CONCURRENCY) {
    if (signal?.aborted) {
      throw new Error('Descarga cancelada.');
    }

    const batch = pageFiles.slice(start, start + CONCURRENCY);
    await Promise.all(
      batch.map(async (fileName, batchOffset) => {
        const index = start + batchOffset;
        const pageUrl = `${baseUrl}/${qualityPath}/${hash}/${fileName}`;
        const { bytes } = await fetchBinaryBytes(pageUrl, undefined, signal, 25000);
        const extMatch = fileName.match(/\.(jpg|jpeg|png|webp|gif|avif)$/i);
        const ext = extMatch ? extMatch[0].toLowerCase() : '.jpg';
        const padded = String(index + 1).padStart(4, '0');
        zip.file(`${padded}${ext}`, bytes);

        completed += 1;
        onProgress?.(
          Math.min(98, Math.round((completed / total) * 98)),
          `Pág. ${completed}/${total}`
        );
      })
    );
  }

  onProgress?.(99, 'Empaquetando CBZ...');
  const cbzBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'STORE',
  });

  const cleanTitle = mangaTitle
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64) || 'Manga';
  const chapterLabel = chapter.chapter === 'Único' ? 'Oneshot' : `Cap. ${chapter.chapter}`;
  const finalName = `${cleanTitle} - ${chapterLabel}.cbz`;

  return new File([cbzBlob], finalName, { type: 'application/vnd.comicbook+zip' });
}

export async function fetchCatalogFromApi(
  apiUrl: string,
  query: string = '',
  signal?: AbortSignal,
  bypassCache: boolean = false
): Promise<CatalogFetchResult> {
  const { url, usedRemoteQuery } = buildSearchUrl(apiUrl, query);

  if (!bypassCache) {
    const cached = catalogResponseCache.get(url);
    if (cached && Date.now() - cached.timestamp < CATALOG_CACHE_TTL_MS) {
      return cached.result;
    }
  }

  const response = await fetchTextOrJson(url, signal, 15000);

  if (!response.ok) {
    if (response.status === 504) {
      throw new Error('Tiempo de espera agotado: la API externa tardó demasiado en responder.');
    }
    throw new Error(`La API respondió con estado HTTP ${response.status}.`);
  }

  const contentType = response.contentType;
  const trimmed = response.text.trim();

  if (!trimmed && response.jsonData === undefined) {
    throw new Error('La API devolvió una respuesta vacía.');
  }

  const looksLikeXml =
    response.jsonData === undefined &&
    (contentType.includes('xml') ||
      contentType.includes('atom') ||
      trimmed.startsWith('<?xml') ||
      trimmed.startsWith('<feed'));

  if (looksLikeXml) {
    const parsed = { ...parseOpdsXml(trimmed, url), usedRemoteQuery };
    catalogResponseCache.set(url, { timestamp: Date.now(), result: parsed });
    return parsed;
  }

  try {
    const json = response.jsonData !== undefined ? response.jsonData : JSON.parse(trimmed);
    const mangaDexParsed = parseMangaDexCatalog(json, url);
    if (mangaDexParsed) {
      const finalRes = { ...mangaDexParsed, usedRemoteQuery };
      catalogResponseCache.set(url, { timestamp: Date.now(), result: finalRes });
      return finalRes;
    }
    const parsed = { ...parseJsonCatalog(json, url), usedRemoteQuery };
    catalogResponseCache.set(url, { timestamp: Date.now(), result: parsed });
    return parsed;
  } catch {
    throw new Error(
      `Formato no soportado (${contentType || 'desconocido'}). La API debe responder JSON, MangaDex API o un catálogo OPDS.`
    );
  }
}

export async function downloadCatalogFile(
  item: CatalogItem,
  option?: CatalogDownloadOption,
  onProgress?: (percent: number | null) => void,
  signal?: AbortSignal
): Promise<File> {
  const chosen = option || item.downloads[0] || {
    format: item.format,
    label: formatLabel(item.format),
    url: item.downloadUrl,
  };

  onProgress?.(null);
  const { bytes, contentType: detectedMime } = await fetchBinaryBytes(
    chosen.url,
    onProgress,
    signal,
    45000
  );

  const contentType = detectedMime || chosen.mimeType || 'application/octet-stream';
  const blob = new Blob([bytes], { type: contentType });

  const detectedFormat =
    chosen.format !== 'unknown'
      ? chosen.format
      : inferFormatFromHint(chosen.url, contentType);
  const ext = extensionForFormat(detectedFormat);
  const safeBaseName = item.title
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'libro-importado';

  const fileName = safeBaseName.toLowerCase().endsWith(ext)
    ? safeBaseName
    : `${safeBaseName}${ext}`;

  return new File([blob], fileName, { type: contentType });
}
