import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import JSZip from 'jszip';

// Configure offline worker for PDF.js
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

/**
 * Natural sort helper for file names in archives (page_1, page_2, page_10)
 */
function naturalSort(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * PDF Document Cache to avoid reloading the same array buffer repeatedly
 */
const pdfDocCache = new Map<string, pdfjsLib.PDFDocumentProxy>();
const pdfPageUrlCache = new Map<string, string>();
const containerTypeCache = new Map<string, 'pdf' | 'zip' | 'unknown'>();

/**
 * Loads a PDF document from File, Blob or ArrayBuffer
 */
export async function loadPdfDocument(
  bookId: string,
  fileData: Blob | ArrayBuffer | File
): Promise<pdfjsLib.PDFDocumentProxy> {
  const cached = pdfDocCache.get(bookId);
  if (cached) return cached;

  let buffer: ArrayBuffer;
  if (fileData instanceof ArrayBuffer) {
    buffer = fileData;
  } else if (fileData instanceof Blob) {
    buffer = await fileData.arrayBuffer();
  } else {
    throw new Error('Unsupported file data format for PDF');
  }

  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdfDoc = await loadingTask.promise;
  pdfDocCache.set(bookId, pdfDoc);
  return pdfDoc;
}

/**
 * Renders a specific page of a PDF document into an image blob URL with high DPI sharpness
 * Uses asynchronous canvas.toBlob to avoid blocking the JavaScript main thread.
 */
export async function renderPdfPageToDataUrl(
  bookId: string,
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale: number = 1.5
): Promise<string> {
  const cacheKey = `${bookId}-p${pageNumber}-s${scale}`;
  const cached = pdfPageUrlCache.get(cacheKey);
  if (cached) return cached;

  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  await page.render({
    canvasContext: ctx,
    canvas,
    viewport,
  } as any).promise;

  return new Promise<string>((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          const url = URL.createObjectURL(blob);
          pdfPageUrlCache.set(cacheKey, url);
          resolve(url);
        } else {
          const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
          pdfPageUrlCache.set(cacheKey, dataUrl);
          resolve(dataUrl);
        }
      },
      'image/jpeg',
      0.88
    );
  });
}

/**
 * Handles CBZ / ZIP / CBR archives on demand
 */
export interface ComicArchiveReader {
  totalPages: number;
  getPageUrl: (pageNumber: number) => Promise<string | null>;
  destroy: () => void;
}

const comicArchiveCache = new Map<string, ComicArchiveReader>();

export async function loadComicArchive(
  bookId: string,
  fileData: Blob | ArrayBuffer | File
): Promise<ComicArchiveReader> {
  const cached = comicArchiveCache.get(bookId);
  if (cached) return cached;

  const zip = await JSZip.loadAsync(fileData);
  const imageExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'];

  // Filter out system files or directories
  const imageFiles = Object.keys(zip.files).filter((name) => {
    const lower = name.toLowerCase();
    const isImage = imageExtensions.some((ext) => lower.endsWith(ext));
    const isHidden = name.startsWith('__MACOSX') || name.startsWith('.');
    return isImage && !isHidden && !zip.files[name].dir;
  });

  imageFiles.sort(naturalSort);
  const totalPages = imageFiles.length;

  const pageUrlCache = new Map<number, string>();

  const getPageUrl = async (pageNumber: number): Promise<string | null> => {
    if (pageNumber < 1 || pageNumber > totalPages) return null;
    const existing = pageUrlCache.get(pageNumber);
    if (existing) return existing;

    const fileName = imageFiles[pageNumber - 1];
    const zipEntry = zip.file(fileName);
    if (!zipEntry) return null;

    const blob = await zipEntry.async('blob');
    const url = URL.createObjectURL(blob);
    pageUrlCache.set(pageNumber, url);
    return url;
  };

  const destroy = () => {
    pageUrlCache.forEach((url) => {
      URL.revokeObjectURL(url);
    });
    pageUrlCache.clear();
    comicArchiveCache.delete(bookId);
  };

  const reader: ComicArchiveReader = {
    totalPages,
    getPageUrl,
    destroy,
  };

  comicArchiveCache.set(bookId, reader);
  return reader;
}

/**
 * Clears cached resources for a specific book to prevent memory buildup
 */
export function cleanupBookResources(bookId: string) {
  const comicReader = comicArchiveCache.get(bookId);
  if (comicReader) {
    comicReader.destroy();
  }
  pdfDocCache.delete(bookId);
  containerTypeCache.delete(bookId);

  // Revoke cached PDF blob URLs to free native memory
  pdfPageUrlCache.forEach((url, key) => {
    if (key.startsWith(bookId)) {
      if (url.startsWith('blob:')) {
        URL.revokeObjectURL(url);
      }
      pdfPageUrlCache.delete(key);
    }
  });
}

/**
 * Detects whether the underlying binary data is a PDF (%PDF-), a ZIP/CBZ (PK..), or unknown
 */
export async function detectFileContainerType(
  fileData: Blob | ArrayBuffer | File
): Promise<'pdf' | 'zip' | 'unknown'> {
  try {
    let header: Uint8Array;
    if (fileData instanceof ArrayBuffer) {
      header = new Uint8Array(fileData.slice(0, 8));
    } else if (fileData instanceof Blob) {
      const slice = fileData.slice(0, 8);
      const buf = await slice.arrayBuffer();
      header = new Uint8Array(buf);
    } else {
      return 'unknown';
    }

    // %PDF-
    if (
      header[0] === 0x25 &&
      header[1] === 0x50 &&
      header[2] === 0x44 &&
      header[3] === 0x46
    ) {
      return 'pdf';
    }

    // PK\x03\x04 or PK\x05\x06 (ZIP / CBZ)
    if (header[0] === 0x50 && header[1] === 0x4B) {
      return 'zip';
    }
  } catch (err) {
    console.warn('Could not inspect file magic bytes:', err);
  }
  return 'unknown';
}

/**
 * Universal page renderer: Automatically inspects container type (PDF vs CBZ/ZIP)
 * and renders the requested page number, with memoized container type caching.
 */
export async function renderDocumentPage(
  bookId: string,
  fileData: Blob | ArrayBuffer | File,
  pageNumber: number,
  preferredType?: 'pdf' | 'zip'
): Promise<string | null> {
  // Use cached container type to avoid repeated slice/arrayBuffer on every page
  let detectedType = containerTypeCache.get(bookId);
  if (!detectedType) {
    detectedType = await detectFileContainerType(fileData);
    if (detectedType === 'unknown' && preferredType) {
      detectedType = preferredType;
    }
    if (detectedType !== 'unknown') {
      containerTypeCache.set(bookId, detectedType);
    }
  }

  // 1. Try PDF if detected as PDF
  if (detectedType === 'pdf') {
    try {
      const pdfDoc = await loadPdfDocument(bookId, fileData);
      return await renderPdfPageToDataUrl(bookId, pdfDoc, pageNumber);
    } catch (pdfErr) {
      console.warn('PDF rendering attempt failed, attempting fallback to ZIP:', pdfErr);
    }
  }

  // 2. Try ZIP / CBZ if detected as ZIP
  if (detectedType === 'zip') {
    try {
      const comicReader = await loadComicArchive(bookId, fileData);
      const url = await comicReader.getPageUrl(pageNumber);
      if (url) return url;
    } catch (zipErr) {
      console.warn('ZIP rendering attempt failed, attempting fallback to PDF:', zipErr);
    }
  }

  // 3. Fallbacks if detection was ambiguous or failed:
  // Try PDF first
  try {
    const pdfDoc = await loadPdfDocument(bookId, fileData);
    return await renderPdfPageToDataUrl(bookId, pdfDoc, pageNumber);
  } catch {
    // Try ZIP second
    try {
      const comicReader = await loadComicArchive(bookId, fileData);
      return await comicReader.getPageUrl(pageNumber);
    } catch {
      return null;
    }
  }
}
