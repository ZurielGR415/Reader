import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import JSZip from 'jszip';
import {
  LruPageCache,
  PageRenderQueue,
  computeOptimalPdfScale,
  isSessionBlobUrl,
} from './pageCache.ts';

// Configure offline worker for PDF.js
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export type ContainerType = 'pdf' | 'zip' | 'image' | 'unknown';

export interface ComicArchiveReader {
  totalPages: number;
  getPageUrl: (pageNumber: number) => Promise<string | null>;
  destroy: () => void;
}

/**
 * Natural sort helper for file names in archives (page_1, page_2, page_10)
 */
function naturalSort(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'];

const pdfDocCache = new Map<string, pdfjsLib.PDFDocumentProxy>();
const pdfDocPromises = new Map<string, Promise<pdfjsLib.PDFDocumentProxy>>();

const comicArchiveCache = new Map<string, ComicArchiveReader>();
const comicArchivePromises = new Map<string, Promise<ComicArchiveReader>>();

const containerTypeCache = new Map<string, ContainerType>();
const containerTypePromises = new Map<string, Promise<ContainerType>>();

const bookCaches = new Map<string, LruPageCache>();
const bookQueues = new Map<string, PageRenderQueue>();
const bookCacheListeners = new Map<string, Set<() => void>>();
const bookGenerations = new Map<string, number>();
const bookPageErrors = new Map<string, Map<number, string>>();

function setPageRenderError(bookId: string, pageNumber: number, message: string): void {
  let errors = bookPageErrors.get(bookId);
  if (!errors) {
    errors = new Map();
    bookPageErrors.set(bookId, errors);
  }
  if (errors.get(pageNumber) !== message) {
    errors.set(pageNumber, message);
    notifyBookCacheListeners(bookId);
  }
}

export function getPageRenderError(bookId: string, pageNumber: number): string | null {
  return bookPageErrors.get(bookId)?.get(pageNumber) ?? null;
}

export function markPageRenderError(
  bookId: string,
  pageNumber: number,
  message: string = 'No se pudo mostrar esta página.'
): void {
  setPageRenderError(bookId, pageNumber, message);
}

export function clearPageRenderError(bookId: string, pageNumber?: number): void {
  const errors = bookPageErrors.get(bookId);
  if (!errors) return;

  if (pageNumber === undefined) {
    if (errors.size === 0) return;
    bookPageErrors.delete(bookId);
    notifyBookCacheListeners(bookId);
    return;
  }

  if (errors.delete(pageNumber)) {
    if (errors.size === 0) {
      bookPageErrors.delete(bookId);
    }
    notifyBookCacheListeners(bookId);
  }
}

function getGeneration(bookId: string): number {
  return bookGenerations.get(bookId) ?? 0;
}

function notifyBookCacheListeners(bookId: string): void {
  const listeners = bookCacheListeners.get(bookId);
  if (!listeners) return;
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (err) {
      console.warn('Book cache listener error:', err);
    }
  });
}

function getBookCache(bookId: string): LruPageCache {
  let cache = bookCaches.get(bookId);
  if (!cache) {
    cache = new LruPageCache(16, (_page, url) => {
      if (isSessionBlobUrl(url)) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }
      notifyBookCacheListeners(bookId);
    });
    bookCaches.set(bookId, cache);
  }
  return cache;
}

function getBookQueue(bookId: string): PageRenderQueue {
  let queue = bookQueues.get(bookId);
  if (!queue) {
    queue = new PageRenderQueue(2);
    bookQueues.set(bookId, queue);
  }
  return queue;
}

function predecodeImageUrl(url: string): void {
  if (typeof Image === 'undefined') return;
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    if (typeof img.decode === 'function') {
      img.decode().catch(() => {});
    }
  } catch {
    // ignore
  }
}

export function getCachedPageUrl(bookId: string, pageNumber: number): string | null {
  return bookCaches.get(bookId)?.get(pageNumber) ?? null;
}

export function subscribeToBookCache(
  bookId: string,
  listener: () => void
): () => void {
  let listeners = bookCacheListeners.get(bookId);
  if (!listeners) {
    listeners = new Set();
    bookCacheListeners.set(bookId, listeners);
  }
  listeners.add(listener);

  return () => {
    const current = bookCacheListeners.get(bookId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      bookCacheListeners.delete(bookId);
    }
  };
}

function destroyPdfProxy(pdfDoc: pdfjsLib.PDFDocumentProxy): Promise<void> {
  const candidate = pdfDoc as unknown as { destroy?: () => Promise<void> };
  if (typeof candidate.destroy === 'function') {
    return candidate.destroy().catch(() => {});
  }
  return Promise.resolve();
}

export function getPdfDocumentOptions(data: ArrayBuffer) {
  const base =
    typeof window !== 'undefined'
      ? new URL('pdfjs/', window.location.href).href
      : '/pdfjs/';
  return {
    data,
    wasmUrl: `${base}wasm/`,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
  };
}

/**
 * Loads a PDF document from File, Blob or ArrayBuffer (deduplicated)
 */
export async function loadPdfDocument(
  bookId: string,
  fileData: Blob | ArrayBuffer | File
): Promise<pdfjsLib.PDFDocumentProxy> {
  const cached = pdfDocCache.get(bookId);
  if (cached) return cached;

  const inflight = pdfDocPromises.get(bookId);
  if (inflight) return inflight;

  const loadGen = getGeneration(bookId);

  const promise = (async () => {
    let buffer: ArrayBuffer;
    if (fileData instanceof ArrayBuffer) {
      buffer = fileData.slice(0);
    } else if (fileData instanceof Blob) {
      buffer = await fileData.arrayBuffer();
    } else {
      throw new Error('Unsupported file data format for PDF');
    }

    const loadingTask = pdfjsLib.getDocument(getPdfDocumentOptions(buffer));
    const pdfDoc = await loadingTask.promise;

    if (getGeneration(bookId) !== loadGen) {
      void destroyPdfProxy(pdfDoc);
      throw new Error('Book resources cleaned up during PDF load');
    }

    pdfDocCache.set(bookId, pdfDoc);
    return pdfDoc;
  })();

  pdfDocPromises.set(bookId, promise);

  try {
    return await promise;
  } finally {
    if (pdfDocPromises.get(bookId) === promise) {
      pdfDocPromises.delete(bookId);
    }
  }
}

/**
 * Renders a specific page of a PDF document into an image blob URL with optimal viewport DPI
 * and cleans up PDF page resources & canvas backing store immediately.
 */
export async function renderPdfPageToDataUrl(
  _bookId: string,
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale?: number,
  signal?: AbortSignal
): Promise<string> {
  if (signal?.aborted) {
    throw new Error('Render aborted');
  }

  const page = await pdfDoc.getPage(pageNumber);
  const canvas = document.createElement('canvas');
  let renderTask: { cancel?: () => void; promise: Promise<unknown> } | null = null;

  const onAbort = () => {
    try {
      renderTask?.cancel?.();
    } catch {
      // ignore
    }
  };

  if (signal) {
    if (signal.aborted) {
      page.cleanup();
      throw new Error('Render aborted');
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const vpWidth = typeof window !== 'undefined' ? window.innerWidth : 390;
    const vpHeight = typeof window !== 'undefined' ? window.innerHeight : 844;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

    const effectiveScale =
      scale ??
      computeOptimalPdfScale(
        baseViewport.width,
        baseViewport.height,
        vpWidth,
        vpHeight,
        dpr
      );

    const viewport = page.getViewport({ scale: effectiveScale });
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });

    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    renderTask = page.render({
      canvasContext: ctx,
      canvas,
      viewport,
    } as any);

    await renderTask.promise;

    if (signal?.aborted) {
      throw new Error('Render aborted');
    }

    return await new Promise<string>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (signal?.aborted) {
            reject(new Error('Render aborted'));
            return;
          }
          if (blob) {
            resolve(URL.createObjectURL(blob));
          } else {
            resolve(canvas.toDataURL('image/jpeg', 0.88));
          }
        },
        'image/jpeg',
        0.88
      );
    });
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try {
      page.cleanup();
    } catch {
      // ignore
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Handles CBZ / ZIP / CBR archives on demand (deduplicated; URL caching handled by LruPageCache)
 */
export async function loadComicArchive(
  bookId: string,
  fileData: Blob | ArrayBuffer | File
): Promise<ComicArchiveReader> {
  const cached = comicArchiveCache.get(bookId);
  if (cached) return cached;

  const inflight = comicArchivePromises.get(bookId);
  if (inflight) return inflight;

  const loadGen = getGeneration(bookId);

  const promise = (async () => {
    const zip = await JSZip.loadAsync(fileData);

    const imageFiles = Object.keys(zip.files).filter((name) => {
      const lower = name.toLowerCase();
      const isImage = IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
      const isHidden = name.startsWith('__MACOSX') || name.startsWith('.');
      return isImage && !isHidden && !zip.files[name].dir;
    });

    imageFiles.sort(naturalSort);
    const totalPages = imageFiles.length;

    const getPageUrl = async (pageNumber: number): Promise<string | null> => {
      if (pageNumber < 1 || pageNumber > totalPages) return null;

      const fileName = imageFiles[pageNumber - 1];
      const zipEntry = zip.file(fileName);
      if (!zipEntry) return null;

      const blob = await zipEntry.async('blob');
      return URL.createObjectURL(blob);
    };

    const destroy = () => {
      comicArchiveCache.delete(bookId);
    };

    const reader: ComicArchiveReader = {
      totalPages,
      getPageUrl,
      destroy,
    };

    if (getGeneration(bookId) !== loadGen) {
      throw new Error('Book resources cleaned up during archive load');
    }

    comicArchiveCache.set(bookId, reader);
    return reader;
  })();

  comicArchivePromises.set(bookId, promise);

  try {
    return await promise;
  } finally {
    if (comicArchivePromises.get(bookId) === promise) {
      comicArchivePromises.delete(bookId);
    }
  }
}

/**
 * Clears cached resources, cancels in-flight renders, and destroys PDF workers for a book
 */
export function cleanupBookResources(bookId: string) {
  bookGenerations.set(bookId, getGeneration(bookId) + 1);

  const queue = bookQueues.get(bookId);
  if (queue) {
    queue.cancelAll();
    bookQueues.delete(bookId);
  }

  const cache = bookCaches.get(bookId);
  if (cache) {
    cache.clear();
    bookCaches.delete(bookId);
  }

  const comicReader = comicArchiveCache.get(bookId);
  if (comicReader) {
    comicReader.destroy();
  }
  comicArchivePromises.delete(bookId);

  const pdfDoc = pdfDocCache.get(bookId);
  if (pdfDoc) {
    pdfDocCache.delete(bookId);
    void destroyPdfProxy(pdfDoc);
  }
  pdfDocPromises.delete(bookId);

  containerTypeCache.delete(bookId);
  containerTypePromises.delete(bookId);
  bookPageErrors.delete(bookId);
  bookCacheListeners.delete(bookId);
}

/**
 * Detects whether the underlying binary data is PDF, ZIP/CBZ, single image, or unknown
 */
export async function detectFileContainerType(
  fileData: Blob | ArrayBuffer | File
): Promise<ContainerType> {
  try {
    let header: Uint8Array;
    if (fileData instanceof ArrayBuffer) {
      header = new Uint8Array(fileData.slice(0, 16));
    } else if (fileData instanceof Blob) {
      const slice = fileData.slice(0, 16);
      const buf = await slice.arrayBuffer();
      header = new Uint8Array(buf);
    } else {
      return 'unknown';
    }

    // %PDF-
    if (
      header.length >= 4 &&
      header[0] === 0x25 &&
      header[1] === 0x50 &&
      header[2] === 0x44 &&
      header[3] === 0x46
    ) {
      return 'pdf';
    }

    // PK (ZIP / CBZ)
    if (header.length >= 2 && header[0] === 0x50 && header[1] === 0x4b) {
      return 'zip';
    }

    // JPEG (FF D8 FF)
    if (
      header.length >= 3 &&
      header[0] === 0xff &&
      header[1] === 0xd8 &&
      header[2] === 0xff
    ) {
      return 'image';
    }

    // PNG (89 50 4E 47)
    if (
      header.length >= 4 &&
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47
    ) {
      return 'image';
    }

    // GIF (47 49 46 38)
    if (
      header.length >= 4 &&
      header[0] === 0x47 &&
      header[1] === 0x49 &&
      header[2] === 0x46 &&
      header[3] === 0x38
    ) {
      return 'image';
    }

    // WebP (RIFF....WEBP)
    if (
      header.length >= 12 &&
      header[0] === 0x52 &&
      header[1] === 0x49 &&
      header[2] === 0x46 &&
      header[3] === 0x46 &&
      header[8] === 0x57 &&
      header[9] === 0x45 &&
      header[10] === 0x42 &&
      header[11] === 0x50
    ) {
      return 'image';
    }

    // AVIF / HEIF (....ftyp)
    if (
      header.length >= 8 &&
      header[4] === 0x66 &&
      header[5] === 0x74 &&
      header[6] === 0x79 &&
      header[7] === 0x70
    ) {
      return 'image';
    }

    if (fileData instanceof Blob && fileData.type.startsWith('image/')) {
      return 'image';
    }
  } catch (err) {
    console.warn('Could not inspect file magic bytes:', err);
  }
  return 'unknown';
}

async function resolveContainerType(
  bookId: string,
  fileData: Blob | ArrayBuffer | File,
  preferredType?: 'pdf' | 'zip' | 'image'
): Promise<ContainerType> {
  const cached = containerTypeCache.get(bookId);
  if (cached) return cached;

  const inflight = containerTypePromises.get(bookId);
  if (inflight) return inflight;

  const promise = (async () => {
    let detected = await detectFileContainerType(fileData);
    if (detected === 'unknown' && preferredType) {
      detected = preferredType;
    }
    if (detected !== 'unknown') {
      containerTypeCache.set(bookId, detected);
    }
    return detected;
  })();

  containerTypePromises.set(bookId, promise);

  try {
    return await promise;
  } finally {
    if (containerTypePromises.get(bookId) === promise) {
      containerTypePromises.delete(bookId);
    }
  }
}

async function renderPageUncached(
  bookId: string,
  fileData: Blob | ArrayBuffer | File,
  pageNumber: number,
  preferredType?: 'pdf' | 'zip' | 'image',
  signal?: AbortSignal
): Promise<string | null> {
  if (signal?.aborted) return null;

  const detectedType = await resolveContainerType(bookId, fileData, preferredType);
  if (signal?.aborted) return null;

  if (detectedType === 'image') {
    if (pageNumber !== 1) return null;
    if (fileData instanceof Blob) {
      return URL.createObjectURL(fileData);
    }
    return URL.createObjectURL(new Blob([fileData]));
  }

  if (detectedType === 'pdf') {
    try {
      const pdfDoc = await loadPdfDocument(bookId, fileData);
      if (signal?.aborted) return null;
      return await renderPdfPageToDataUrl(bookId, pdfDoc, pageNumber, undefined, signal);
    } catch (pdfErr) {
      if (signal?.aborted) return null;
      console.warn('PDF rendering attempt failed, attempting fallback to ZIP:', pdfErr);
    }
  }

  if (detectedType === 'zip') {
    try {
      const comicReader = await loadComicArchive(bookId, fileData);
      if (signal?.aborted) return null;
      const url = await comicReader.getPageUrl(pageNumber);
      if (url) return url;
    } catch (zipErr) {
      if (signal?.aborted) return null;
      console.warn('ZIP rendering attempt failed, attempting fallback to PDF:', zipErr);
    }
  }

  if (signal?.aborted) return null;

  try {
    const pdfDoc = await loadPdfDocument(bookId, fileData);
    if (signal?.aborted) return null;
    return await renderPdfPageToDataUrl(bookId, pdfDoc, pageNumber, undefined, signal);
  } catch {
    if (signal?.aborted) return null;
    try {
      const comicReader = await loadComicArchive(bookId, fileData);
      if (signal?.aborted) return null;
      return await comicReader.getPageUrl(pageNumber);
    } catch {
      return null;
    }
  }
}

/**
 * Prioritized, deduplicated, LRU-bounded preloader around anchorPage
 */
export function preloadBookPages(
  bookId: string,
  fileData: Blob | ArrayBuffer | File,
  anchorPage: number,
  totalPages: number,
  preferredType?: 'pdf' | 'zip' | 'image',
  windowRadius: number = 2
): void {
  const safeTotal = Math.max(1, totalPages);
  const safeAnchor = Math.min(Math.max(1, Math.floor(anchorPage)), safeTotal);
  const cache = getBookCache(bookId);
  const queue = getBookQueue(bookId);
  const preloadGen = getGeneration(bookId);

  const protectedPages = new Set<number>();
  for (let p = safeAnchor - windowRadius; p <= safeAnchor + windowRadius; p++) {
    if (p >= 1 && p <= safeTotal) {
      protectedPages.add(p);
    }
  }

  queue.reprioritize(safeAnchor, windowRadius);

  const offsets: number[] = [0];
  for (let d = 1; d <= windowRadius; d++) {
    offsets.push(d, -d);
  }

  offsets.forEach((offset, priority) => {
    const p = safeAnchor + offset;
    if (p < 1 || p > safeTotal) return;
    if (cache.has(p)) {
      // Refresh LRU recency
      cache.get(p);
      return;
    }
    if (bookPageErrors.get(bookId)?.has(p)) {
      return;
    }

    queue
      .enqueue(p, priority, async (signal) => {
        try {
          const rendered = await renderPageUncached(
            bookId,
            fileData,
            p,
            preferredType,
            signal
          );
          if (signal.aborted || getGeneration(bookId) !== preloadGen) {
            return null;
          }
          if (!rendered) {
            setPageRenderError(
              bookId,
              p,
              'No se pudo renderizar esta página. El archivo podría estar dañado o en un formato no compatible.'
            );
            return null;
          }
          bookPageErrors.get(bookId)?.delete(p);
          return rendered;
        } catch (err) {
          if (signal.aborted || getGeneration(bookId) !== preloadGen) {
            return null;
          }
          console.warn(`Error rendering page ${p}:`, err);
          setPageRenderError(
            bookId,
            p,
            'Ocurrió un error al renderizar esta página.'
          );
          return null;
        }
      })
      .then((url) => {
        if (!url || getGeneration(bookId) !== preloadGen) return;
        cache.set(p, url, protectedPages);
        predecodeImageUrl(url);
        notifyBookCacheListeners(bookId);
      })
      .catch((err) => {
        console.warn(`Error rendering page ${p}:`, err);
      });
  });
}

/**
 * Universal page renderer: checks LRU cache first, then renders via deduplicated queue.
 */
export async function renderDocumentPage(
  bookId: string,
  fileData: Blob | ArrayBuffer | File,
  pageNumber: number,
  preferredType?: 'pdf' | 'zip' | 'image'
): Promise<string | null> {
  const cache = getBookCache(bookId);
  const cached = cache.get(pageNumber);
  if (cached) return cached;

  const queue = getBookQueue(bookId);
  const renderGen = getGeneration(bookId);
  const url = await queue.enqueue(pageNumber, 0, async (signal) => {
    try {
      const rendered = await renderPageUncached(
        bookId,
        fileData,
        pageNumber,
        preferredType,
        signal
      );
      if (signal.aborted || getGeneration(bookId) !== renderGen) {
        return null;
      }
      if (!rendered) {
        setPageRenderError(
          bookId,
          pageNumber,
          'No se pudo renderizar esta página. El archivo podría estar dañado o en un formato no compatible.'
        );
        return null;
      }
      bookPageErrors.get(bookId)?.delete(pageNumber);
      return rendered;
    } catch (err) {
      if (signal.aborted || getGeneration(bookId) !== renderGen) {
        return null;
      }
      console.warn(`Error rendering page ${pageNumber}:`, err);
      setPageRenderError(
        bookId,
        pageNumber,
        'Ocurrió un error al renderizar esta página.'
      );
      return null;
    }
  });

  if (url && getGeneration(bookId) === renderGen) {
    cache.set(pageNumber, url);
    predecodeImageUrl(url);
    notifyBookCacheListeners(bookId);
  }

  return url;
}
