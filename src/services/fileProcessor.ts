import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { StoredBook } from '../db/readerDb';
import { getPdfDocumentOptions } from './documentReader';

// Configure offline worker for PDF.js
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

/**
 * Natural sort helper so that page_1, page_2, page_10 sort in correct order
 */
function naturalSort(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Formats byte size into human readable string (e.g. 14.2 MB)
 */
function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Processes a real file uploaded from the user's mobile device / PC
 */
export async function processLocalFile(file: File): Promise<StoredBook> {
  const extension = file.name.split('.').pop()?.toLowerCase() || '';
  const cleanTitle = file.name.replace(/\.[^/.]+$/, '');
  const fileSize = formatFileSize(file.size);
  const now = Date.now();

  // Inspect file magic bytes to determine true container type regardless of file extension
  let isPdfMagic = false;
  let isZipMagic = false;
  let isRarMagic = false;
  try {
    const slice = file.slice(0, 8);
    const buf = await slice.arrayBuffer();
    const bytes = new Uint8Array(buf);
    isPdfMagic =
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46; // %PDF
    isZipMagic = bytes[0] === 0x50 && bytes[1] === 0x4B; // PK..
    isRarMagic =
      bytes[0] === 0x52 &&
      bytes[1] === 0x61 &&
      bytes[2] === 0x72 &&
      bytes[3] === 0x21; // Rar!
  } catch {
    // ignore
  }

  // Reject native RAR/CBR archives explicitly (JSZip only supports ZIP/CBZ)
  if (isRarMagic || extension === 'rar') {
    throw new Error(
      'Los archivos RAR/CBR nativos no están soportados; conviértelo a CBZ/ZIP.'
    );
  }

  // 1. EPUB Document (must be checked BEFORE generic ZIP/CBZ since EPUB is a ZIP container)
  if (extension === 'epub') {
    return await processEpubDocument(file, cleanTitle, fileSize, now);
  }

  // 2. PDF Document (by magic bytes or extension)
  if (isPdfMagic || extension === 'pdf') {
    try {
      return await processPdfDocument(file, cleanTitle, fileSize, now);
    } catch {
      if (isZipMagic) {
        return await processComicArchive(file, cleanTitle, fileSize, now);
      }
      throw new Error(
        `El archivo PDF "${file.name}" está dañado o no es un PDF válido.`
      );
    }
  }

  // 3. Comic / Manga Archive (CBZ / ZIP / CBR or zip magic bytes)
  if (isZipMagic || extension === 'cbz' || extension === 'zip' || extension === 'cbr') {
    try {
      return await processComicArchive(file, cleanTitle, fileSize, now);
    } catch (zipErr) {
      console.warn('Comic archive processing failed, checking PDF fallback:', zipErr);
      try {
        return await processPdfDocument(file, cleanTitle, fileSize, now);
      } catch {
        if (extension === 'cbr') {
          throw new Error(
            'Los archivos RAR/CBR nativos no están soportados; conviértelo a CBZ/ZIP.'
          );
        }
        throw new Error(
          `No se pudo abrir el archivo comprimido "${file.name}". Verifica que sea un CBZ/ZIP válido con imágenes.`
        );
      }
    }
  }

  // 4. Text / Markdown
  if (extension === 'txt' || extension === 'md') {
    return await processTextDocument(file, cleanTitle, fileSize, now);
  }

  // 5. Direct single image
  if (['jpg', 'jpeg', 'png', 'webp', 'avif'].includes(extension)) {
    return await processSingleImage(file, cleanTitle, fileSize, now);
  }

  throw new Error(
    `Formato no compatible ("${extension || 'desconocido'}"). Usa PDF, EPUB, CBZ, ZIP, TXT o imágenes.`
  );
}

function buildOfflineCoverDataUrl(accent: string, badge: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="460" viewBox="0 0 320 460"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#24221f"/><stop offset="100%" stop-color="#141311"/></linearGradient></defs><rect width="320" height="460" fill="url(#bg)"/><rect x="18" y="18" width="284" height="424" rx="18" fill="none" stroke="${accent}" stroke-opacity="0.35" stroke-width="2"/><rect x="44" y="150" width="232" height="2" fill="${accent}" fill-opacity="0.3"/><text x="160" y="218" text-anchor="middle" font-family="Georgia,serif" font-size="26" fill="#f5f0e6" opacity="0.9">Lumina</text><rect x="112" y="246" width="96" height="28" rx="14" fill="${accent}" fill-opacity="0.18" stroke="${accent}" stroke-opacity="0.5"/><text x="160" y="265" text-anchor="middle" font-family="system-ui,sans-serif" font-size="13" font-weight="700" fill="${accent}">${badge}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const DEFAULT_COMIC_COVER = buildOfflineCoverDataUrl('#cfa070', 'CÓMIC');
export const DEFAULT_BOOK_COVER = buildOfflineCoverDataUrl('#cfa070', 'LIBRO');
const DEFAULT_PDF_COVER = buildOfflineCoverDataUrl('#e0a86e', 'PDF');

/**
 * Converts an image Blob into a compact, persistent JPEG Data URL for IndexedDB covers
 * without leaking temporary blob: URLs.
 */
async function blobToPersistentCoverDataUrl(
  blob: Blob,
  maxWidth: number = 480,
  quality: number = 0.82,
  fallbackUrl: string = DEFAULT_COMIC_COVER
): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return fallbackUrl;
  }

  const tempUrl = URL.createObjectURL(blob);
  const canvas = document.createElement('canvas');

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode cover image'));
      el.src = tempUrl;
    });

    const srcW = Math.max(1, img.naturalWidth || img.width || 480);
    const srcH = Math.max(1, img.naturalHeight || img.height || 640);
    const scale = srcW > maxWidth ? maxWidth / srcW : 1;

    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } catch (err) {
    console.warn('Could not compress cover to JPEG data URL, trying FileReader fallback:', err);
    if (blob.size <= 512 * 1024 && typeof FileReader !== 'undefined') {
      try {
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () =>
            resolve(typeof reader.result === 'string' ? reader.result : fallbackUrl);
          reader.onerror = () => reject(new Error('FileReader failed'));
          reader.readAsDataURL(blob);
        });
      } catch {
        return fallbackUrl;
      }
    }
    return fallbackUrl;
  } finally {
    URL.revokeObjectURL(tempUrl);
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Extracts cover thumbnail from CBZ / ZIP; pages are loaded on demand via documentReader
 */
async function processComicArchive(
  file: File,
  title: string,
  fileSize: string,
  addedAt: number
): Promise<StoredBook> {
  const zip = await JSZip.loadAsync(file);
  const imageExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'];

  // Filter only image files inside archive (ignore folders, __MACOSX, or AppleDouble ._ files)
  const imageFileNames = Object.keys(zip.files).filter((name) => {
    const lower = name.toLowerCase();
    const isImage = imageExtensions.some((ext) => lower.endsWith(ext));
    const isHidden =
      name.startsWith('__MACOSX') ||
      name.startsWith('.') ||
      /(^|\/)\._/.test(name);
    return isImage && !isHidden && !zip.files[name].dir;
  });

  // Sort natural (page 1, 2, ..., 10, 11)
  imageFileNames.sort(naturalSort);

  if (imageFileNames.length === 0) {
    throw new Error(`El archivo "${file.name}" no contiene imágenes válidas.`);
  }

  const totalPages = imageFileNames.length;
  let coverUrl = DEFAULT_COMIC_COVER;

  if (imageFileNames.length > 0) {
    const firstEntry = zip.file(imageFileNames[0]);
    if (firstEntry) {
      const blob = await firstEntry.async('blob');
      coverUrl = await blobToPersistentCoverDataUrl(blob, 480, 0.82, DEFAULT_COMIC_COVER);
    }
  }

  // Manga title detection heuristics
  const isLikelyManga =
    title.toLowerCase().includes('manga') ||
    title.toLowerCase().includes('vol') ||
    title.toLowerCase().includes('tomo') ||
    title.toLowerCase().includes('ch.') ||
    title.toLowerCase().includes('cap.');

  return {
    id: `cbz-${addedAt}-${Math.random().toString(36).substring(2, 7)}`,
    title,
    author: 'Cómic Local',
    format: isLikelyManga ? 'manga' : 'comic',
    readingMode: isLikelyManga ? 'rtl' : 'ltr',
    coverUrl,
    totalPages,
    currentPage: 1,
    category: isLikelyManga ? 'Manga Importado' : 'Cómic Occidental',
    isFavorite: false,
    fileSize,
    lastReadDate: 'Recién añadido',
    pages: [],
    fileData: file,
    addedAt,
    description: `Archivo ${file.name} con ${totalPages} páginas listas para lectura bajo demanda.`,
  };
}

/**
 * Extracts first page of PDF as high quality cover thumbnail and retrieves page count
 */
async function processPdfDocument(
  file: File,
  title: string,
  fileSize: string,
  addedAt: number
): Promise<StoredBook> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument(getPdfDocumentOptions(arrayBuffer));
  const pdf = await loadingTask.promise;
  const totalPages = Math.max(1, pdf.numPages);

  let detectedTitle = title;
  let detectedAuthor = 'Documento PDF';
  try {
    const meta = await pdf.getMetadata();
    const info = (meta?.info || {}) as Record<string, unknown>;
    if (typeof info.Title === 'string' && info.Title.trim().length > 1) {
      detectedTitle = info.Title.trim();
    }
    if (typeof info.Author === 'string' && info.Author.trim().length > 1) {
      detectedAuthor = info.Author.trim();
    }
  } catch {
    // Metadata is optional
  }

  let coverUrl = DEFAULT_PDF_COVER;
  const canvas = document.createElement('canvas');

  try {
    // Render first page to offscreen canvas for compact persistent cover
    const page = await pdf.getPage(1);
    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const coverScale = Math.min(1.2, 480 / Math.max(1, baseViewport.width));
      const viewport = page.getViewport({ scale: coverScale });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });

      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, canvas, viewport } as any).promise;
        coverUrl = canvas.toDataURL('image/jpeg', 0.84);
      }
    } finally {
      try {
        page.cleanup();
      } catch {
        // ignore
      }
    }
  } catch (err) {
    console.warn('Could not extract PDF cover page, using default:', err);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    const destroyFn = (pdf as unknown as { destroy?: () => Promise<void> }).destroy;
    if (typeof destroyFn === 'function') {
      await destroyFn.call(pdf).catch(() => {});
    }
  }

  return {
    id: `pdf-${addedAt}-${Math.random().toString(36).substring(2, 7)}`,
    title: detectedTitle,
    author: detectedAuthor,
    format: 'pdf',
    readingMode: 'ltr',
    coverUrl,
    totalPages,
    currentPage: 1,
    category: 'Documentos PDF',
    isFavorite: false,
    fileSize,
    lastReadDate: 'Recién añadido',
    pages: [],
    fileData: file,
    addedAt,
    description: `Documento PDF procesado localmente en tu teléfono (${totalPages} páginas).`,
  };
}

/**
 * Resolves a relative href inside an EPUB archive against a base directory
 */
function resolveEpubPath(baseDir: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split('#')[0]);
  if (!baseDir) return cleanHref.replace(/^\/+/, '');
  const parts = `${baseDir}/${cleanHref}`.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return resolved.join('/');
}

/**
 * Extracts metadata, cover, and paginated chapter text from an .epub archive
 */
async function processEpubDocument(
  file: File,
  fallbackTitle: string,
  fileSize: string,
  addedAt: number
): Promise<StoredBook> {
  const zip = await JSZip.loadAsync(file);
  const parser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;

  let opfPath = '';
  const containerFile = zip.file('META-INF/container.xml');
  if (containerFile && parser) {
    const containerXml = await containerFile.async('text');
    const doc = parser.parseFromString(containerXml, 'application/xml');
    const rootfile = doc.querySelector('rootfile');
    opfPath = rootfile?.getAttribute('full-path') || '';
  }

  if (!opfPath) {
    opfPath =
      Object.keys(zip.files).find((name) => name.toLowerCase().endsWith('.opf')) || '';
  }

  const opfDir = opfPath.includes('/')
    ? opfPath.slice(0, opfPath.lastIndexOf('/'))
    : '';

  let title = fallbackTitle;
  let author = 'Autor Desconocido';
  let coverUrl = DEFAULT_BOOK_COVER;
  const spinePaths: string[] = [];

  if (opfPath && parser) {
    const opfFile = zip.file(opfPath);
    if (opfFile) {
      const opfXml = await opfFile.async('text');
      const opfDoc = parser.parseFromString(opfXml, 'application/xml');

      const titleEl = opfDoc.getElementsByTagNameNS('*', 'title')[0] || opfDoc.querySelector('title');
      if (titleEl?.textContent?.trim()) {
        title = titleEl.textContent.trim();
      }

      const creatorEl =
        opfDoc.getElementsByTagNameNS('*', 'creator')[0] || opfDoc.querySelector('creator');
      if (creatorEl?.textContent?.trim()) {
        author = creatorEl.textContent.trim();
      }

      const manifestMap = new Map<
        string,
        { href: string; mediaType: string; properties: string }
      >();
      let coverId: string | null = null;

      const metaCover = opfDoc.querySelector('meta[name="cover"]');
      if (metaCover) {
        coverId = metaCover.getAttribute('content');
      }

      const items = Array.from(opfDoc.querySelectorAll('manifest > item'));
      for (const item of items) {
        const id = item.getAttribute('id') || '';
        const href = item.getAttribute('href') || '';
        const mediaType = item.getAttribute('media-type') || '';
        const properties = item.getAttribute('properties') || '';
        if (id && href) {
          manifestMap.set(id, { href, mediaType, properties });
        }
        if (
          !coverId &&
          mediaType.startsWith('image/') &&
          (properties.includes('cover-image') || id.toLowerCase().includes('cover'))
        ) {
          coverId = id;
        }
      }

      if (coverId && manifestMap.has(coverId)) {
        const coverEntry = manifestMap.get(coverId)!;
        const coverPath = resolveEpubPath(opfDir, coverEntry.href);
        const coverZipEntry = zip.file(coverPath);
        if (coverZipEntry) {
          const coverBlob = await coverZipEntry.async('blob');
          coverUrl = await blobToPersistentCoverDataUrl(
            coverBlob,
            480,
            0.82,
            DEFAULT_BOOK_COVER
          );
        }
      }

      const itemRefs = Array.from(opfDoc.querySelectorAll('spine > itemref'));
      for (const ref of itemRefs) {
        const idref = ref.getAttribute('idref');
        if (idref && manifestMap.has(idref)) {
          const item = manifestMap.get(idref)!;
          spinePaths.push(resolveEpubPath(opfDir, item.href));
        }
      }
    }
  }

  if (spinePaths.length === 0) {
    const htmlFiles = Object.keys(zip.files)
      .filter((name) => {
        const lower = name.toLowerCase();
        return (
          (lower.endsWith('.xhtml') || lower.endsWith('.html') || lower.endsWith('.htm')) &&
          !name.startsWith('__MACOSX')
        );
      })
      .sort(naturalSort);
    spinePaths.push(...htmlFiles);
  }

  const pages: string[] = [];
  let pageBuffer: string[] = [];
  let charCount = 0;

  const flushPage = () => {
    if (pageBuffer.length > 0) {
      pages.push(pageBuffer.join('\n\n'));
      pageBuffer = [];
      charCount = 0;
    }
  };

  for (const chapterPath of spinePaths) {
    const entry = zip.file(chapterPath);
    if (!entry) continue;

    const html = await entry.async('text');
    let paragraphs: string[] = [];

    if (parser) {
      const doc = parser.parseFromString(html, 'text/html');
      const blocks = Array.from(
        doc.body?.querySelectorAll('h1, h2, h3, h4, p, blockquote, li') || []
      );
      paragraphs = blocks
        .map((el) => el.textContent?.replace(/\s+/g, ' ').trim() || '')
        .filter((txt) => txt.length > 0);

      if (paragraphs.length === 0 && doc.body?.textContent) {
        paragraphs = doc.body.textContent
          .split(/\n+/)
          .map((s) => s.replace(/\s+/g, ' ').trim())
          .filter((s) => s.length > 0);
      }
    } else {
      paragraphs = html
        .replace(/<[^>]+>/g, '\n')
        .split(/\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    }

    for (const para of paragraphs) {
      pageBuffer.push(para);
      charCount += para.length;
      if (charCount >= 1400 || pageBuffer.length >= 6) {
        flushPage();
      }
    }
    flushPage();
  }

  const totalPages = Math.max(1, pages.length);

  return {
    id: `epub-${addedAt}-${Math.random().toString(36).substring(2, 7)}`,
    title,
    author,
    format: 'epub',
    readingMode: 'ltr',
    coverUrl,
    totalPages,
    currentPage: 1,
    category: 'Libros EPUB',
    isFavorite: false,
    fileSize,
    lastReadDate: 'Recién añadido',
    textContent:
      pages.length > 0
        ? pages
        : [`No se pudo extraer texto legible de ${file.name}.`],
    fileData: file,
    addedAt,
    description: `Libro EPUB procesado localmente (${totalPages} páginas).`,
  };
}

/**
 * Splits TXT files into readable pages
 */
async function processTextDocument(
  file: File,
  title: string,
  fileSize: string,
  addedAt: number
): Promise<StoredBook> {
  const text = await file.text();
  const rawParagraphs = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  // Split single-newline files if no double-newline paragraph breaks exist
  const paragraphs =
    rawParagraphs.length <= 1 && text.length > 1600
      ? text
          .replace(/\r\n/g, '\n')
          .split('\n')
          .map((p) => p.trim())
          .filter((p) => p.length > 0)
      : rawParagraphs;

  const pages: string[] = [];
  let buffer: string[] = [];
  let charCount = 0;

  const flush = () => {
    if (buffer.length > 0) {
      pages.push(buffer.join('\n\n'));
      buffer = [];
      charCount = 0;
    }
  };

  for (const para of paragraphs) {
    buffer.push(para);
    charCount += para.length;
    if (charCount >= 1400 || buffer.length >= 6) {
      flush();
    }
  }
  flush();

  const totalPages = Math.max(1, pages.length);

  return {
    id: `txt-${addedAt}-${Math.random().toString(36).substring(2, 7)}`,
    title,
    author: 'Texto Local',
    format: 'epub',
    readingMode: 'ltr',
    coverUrl: DEFAULT_BOOK_COVER,
    totalPages,
    currentPage: 1,
    category: 'Lectura de Texto',
    isFavorite: false,
    fileSize,
    lastReadDate: 'Recién añadido',
    textContent: pages.length > 0 ? pages : ['Documento de texto vacío.'],
    fileData: file,
    addedAt,
  };
}

/**
 * Handles single image file with persistent cover thumbnail
 */
async function processSingleImage(
  file: File,
  title: string,
  fileSize: string,
  addedAt: number
): Promise<StoredBook> {
  const coverUrl = await blobToPersistentCoverDataUrl(file, 480, 0.84, DEFAULT_BOOK_COVER);
  return {
    id: `img-${addedAt}-${Math.random().toString(36).substring(2, 7)}`,
    title,
    author: 'Ilustración / Scan',
    format: 'manga',
    readingMode: 'rtl',
    coverUrl,
    totalPages: 1,
    currentPage: 1,
    category: 'Imágenes',
    isFavorite: false,
    fileSize,
    lastReadDate: 'Recién añadido',
    pages: [],
    fileData: file,
    addedAt,
  };
}
