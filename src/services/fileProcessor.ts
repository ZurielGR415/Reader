import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { StoredBook } from '../db/readerDb';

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
  } catch {
    // ignore
  }

  // 1. PDF Document (by magic bytes or extension)
  if (isPdfMagic || extension === 'pdf') {
    try {
      return await processPdfDocument(file, cleanTitle, fileSize, now);
    } catch (pdfErr) {
      console.warn('PDF processing failed, checking archive fallback:', pdfErr);
    }
  }

  // 2. Comic / Manga Archive (CBZ / ZIP / CBR or zip magic bytes)
  if (isZipMagic || extension === 'cbz' || extension === 'zip' || extension === 'cbr') {
    try {
      return await processComicArchive(file, cleanTitle, fileSize, now);
    } catch (zipErr) {
      console.warn('Comic archive processing failed, checking PDF fallback:', zipErr);
      try {
        return await processPdfDocument(file, cleanTitle, fileSize, now);
      } catch {
        // continue to text/image
      }
    }
  }

  // 3. Text / Markdown
  if (extension === 'txt' || extension === 'md') {
    return await processTextDocument(file, cleanTitle, fileSize, now);
  }

  // 4. Direct single image
  if (['jpg', 'jpeg', 'png', 'webp', 'avif'].includes(extension)) {
    return await processSingleImage(file, cleanTitle, fileSize, now);
  }

  // Fallback for generic files
  return {
    id: `file-${now}-${Math.random().toString(36).substring(2, 7)}`,
    title: cleanTitle,
    author: 'Archivo Local',
    format: 'pdf',
    readingMode: 'ltr',
    coverUrl: 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=600&auto=format&fit=crop&q=80',
    totalPages: 1,
    currentPage: 1,
    category: 'Documentos',
    isFavorite: false,
    fileSize,
    lastReadDate: 'Recién añadido',
    fileData: file,
    addedAt: now,
  };
}

/**
 * Extracts images from CBZ / ZIP and generates pages and cover
 */
async function processComicArchive(
  file: File,
  title: string,
  fileSize: string,
  addedAt: number
): Promise<StoredBook> {
  const zip = await JSZip.loadAsync(file);
  const imageExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'];

  // Filter only image files inside archive (ignore folders or __MACOSX)
  const imageFileNames = Object.keys(zip.files).filter((name) => {
    const lower = name.toLowerCase();
    const isImage = imageExtensions.some((ext) => lower.endsWith(ext));
    const isHidden = name.startsWith('__MACOSX') || name.startsWith('.');
    return isImage && !isHidden && !zip.files[name].dir;
  });

  // Sort natural (page 1, 2, ..., 10, 11)
  imageFileNames.sort(naturalSort);

  const totalPages = imageFileNames.length || 1;
  const pageUrls: string[] = [];

  // Extract up to the first 25 pages as immediate blobs, and generate cover
  let coverUrl = 'https://images.unsplash.com/photo-1607604276583-eef5d076aa5f?w=600&auto=format&fit=crop&q=80';

  for (let i = 0; i < Math.min(imageFileNames.length, 30); i++) {
    const filename = imageFileNames[i];
    const zipEntry = zip.file(filename);
    if (zipEntry) {
      const blob = await zipEntry.async('blob');
      const url = URL.createObjectURL(blob);
      pageUrls.push(url);
      if (i === 0) {
        coverUrl = url;
      }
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
    pages: pageUrls,
    fileData: file,
    addedAt,
    description: `Archivo ${file.name} con ${totalPages} páginas extraídas localmente.`,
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
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;

  let coverUrl = 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=600&auto=format&fit=crop&q=80';
  const pageUrls: string[] = [];

  try {
    // Render first page to offscreen canvas for cover
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1.2 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      await page.render({ canvasContext: ctx, canvas, viewport } as any).promise;
      coverUrl = canvas.toDataURL('image/jpeg', 0.85);
      pageUrls.push(coverUrl);
    }
  } catch (err) {
    console.warn('Could not extract PDF cover page, using default:', err);
  }

  return {
    id: `pdf-${addedAt}-${Math.random().toString(36).substring(2, 7)}`,
    title,
    author: 'Documento PDF',
    format: 'pdf',
    readingMode: 'ltr',
    coverUrl,
    totalPages,
    currentPage: 1,
    category: 'Documentos PDF',
    isFavorite: false,
    fileSize,
    lastReadDate: 'Recién añadido',
    pages: pageUrls,
    fileData: file,
    addedAt,
    description: `Documento PDF procesado localmente en tu teléfono (${totalPages} páginas).`,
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
  const paragraphs = text.split('\n\n').filter((p) => p.trim().length > 0);

  // Group ~4 paragraphs per page
  const pages: string[] = [];
  let buffer: string[] = [];

  for (let i = 0; i < paragraphs.length; i++) {
    buffer.push(paragraphs[i]);
    if (buffer.length >= 4 || i === paragraphs.length - 1) {
      pages.push(buffer.join('\n\n'));
      buffer = [];
    }
  }

  const totalPages = Math.max(1, pages.length);

  return {
    id: `txt-${addedAt}-${Math.random().toString(36).substring(2, 7)}`,
    title,
    author: 'Texto Local',
    format: 'epub',
    readingMode: 'ltr',
    coverUrl: 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=600&auto=format&fit=crop&q=80',
    totalPages,
    currentPage: 1,
    category: 'Lectura de Texto',
    isFavorite: false,
    fileSize,
    lastReadDate: 'Recién añadido',
    textContent: pages,
    fileData: file,
    addedAt,
  };
}

/**
 * Handles single image file
 */
async function processSingleImage(
  file: File,
  title: string,
  fileSize: string,
  addedAt: number
): Promise<StoredBook> {
  const url = URL.createObjectURL(file);
  return {
    id: `img-${addedAt}-${Math.random().toString(36).substring(2, 7)}`,
    title,
    author: 'Ilustración / Scan',
    format: 'manga',
    readingMode: 'rtl',
    coverUrl: url,
    totalPages: 1,
    currentPage: 1,
    category: 'Imágenes',
    isFavorite: false,
    fileSize,
    lastReadDate: 'Recién añadido',
    pages: [url],
    fileData: file,
    addedAt,
  };
}
