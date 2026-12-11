import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Compass,
  Search,
  Download,
  BookmarkPlus,
  X,
  Loader2,
  BookOpen,
  AlertCircle,
  CheckCircle2,
  Link2,
  RefreshCw,
  Globe,
  List,
} from 'lucide-react';
import type { Book } from '../types/reader';
import { db, type ApiSource } from '../db/readerDb';
import {
  downloadCatalogFile,
  downloadMangaDexChapterAsCbz,
  fetchCatalogFromApi,
  fetchMangaDexChapters,
  fetchNativeCoverUrl,
  getCachedCoverUrl,
  isNativePlatform,
  shouldUseNativeCoverFetch,
  validateApiUrl,
  type CatalogDownloadOption,
  type CatalogFormat,
  type CatalogItem,
  type MangaDexChapter,
} from '../services/catalogApi';
import { processLocalFile } from '../services/fileProcessor';
import { pushNavigationEntry, registerBackHandler } from '../services/backButtonManager';

interface ExploreViewProps {
  existingBooks: Book[];
  onImportBook: (book: Book) => Promise<void> | void;
  onOpenBook: (book: Book) => void;
}

type ItemImportState =
  | { status: 'idle' }
  | { status: 'downloading'; progress: number | null; detail?: string }
  | { status: 'processing' }
  | { status: 'done'; book: Book }
  | { status: 'error'; message: string };

function createApiSourceRecord(name: string, url: string): ApiSource {
  const now = Date.now();
  return {
    id: `src-${now}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    url,
    createdAt: now,
  };
}

function deriveSourceName(rawUrl: string, fallbackTitle?: string): string {
  if (fallbackTitle && fallbackTitle.trim()) {
    return fallbackTitle.trim().slice(0, 32);
  }
  try {
    const parsed = validateApiUrl(rawUrl);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return 'API Personalizada';
  }
}

interface CatalogCoverProps {
  src?: string;
  alt: string;
  iconSize?: number;
  eager?: boolean;
}

const CatalogCoverInner: React.FC<CatalogCoverProps> = ({
  src,
  alt,
  iconSize = 20,
  eager = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cachedInitial = getCachedCoverUrl(src);
  const needsProactiveNative =
    Boolean(src) && !cachedInitial && shouldUseNativeCoverFetch(src);

  const [isNearViewport, setIsNearViewport] = useState<boolean>(
    eager ||
      Boolean(cachedInitial) ||
      !needsProactiveNative ||
      typeof IntersectionObserver === 'undefined'
  );
  const [nativeState, setNativeState] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'loaded'; url: string }
    | { status: 'failed' }
  >(() => (cachedInitial ? { status: 'loaded', url: cachedInitial } : { status: 'idle' }));
  const [directFailed, setDirectFailed] = useState<boolean>(false);

  // Lazy-trigger native cover loads only when card approaches the viewport
  useEffect(() => {
    if (!needsProactiveNative || isNearViewport) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: '220px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [needsProactiveNative, isNearViewport]);

  // Proactive native fetch for hosts that block Android WebView User-Agent
  useEffect(() => {
    if (!src || !needsProactiveNative || !isNearViewport) return;
    if (nativeState.status !== 'idle') return;

    let cancelled = false;
    void fetchNativeCoverUrl(src).then((blobUrl) => {
      if (cancelled) return;
      if (blobUrl) {
        setNativeState({ status: 'loaded', url: blobUrl });
      } else {
        setNativeState({ status: 'failed' });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [src, needsProactiveNative, isNearViewport, nativeState.status]);

  const handleImgError = () => {
    if (src && isNativePlatform() && nativeState.status === 'idle') {
      setNativeState({ status: 'loading' });
      void fetchNativeCoverUrl(src).then((blobUrl) => {
        if (blobUrl) {
          setNativeState({ status: 'loaded', url: blobUrl });
        } else {
          setNativeState({ status: 'failed' });
        }
      });
      return;
    }
    setDirectFailed(true);
  };

  const activeSrc =
    nativeState.status === 'loaded'
      ? nativeState.url
      : !needsProactiveNative && !directFailed && nativeState.status === 'idle'
        ? src || null
        : null;

  const showSkeleton =
    Boolean(src) &&
    !activeSrc &&
    (nativeState.status === 'loading' ||
      (needsProactiveNative && nativeState.status === 'idle'));

  return (
    <div ref={containerRef} className="w-full h-full flex items-center justify-center">
      {activeSrc ? (
        <img
          src={activeSrc}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          referrerPolicy="no-referrer"
          onError={handleImgError}
          className="w-full h-full object-cover"
        />
      ) : showSkeleton ? (
        <div
          style={{ backgroundColor: 'var(--bg-elevated)' }}
          className="w-full h-full animate-pulse flex items-center justify-center"
        >
          <BookOpen
            size={iconSize}
            style={{ color: 'var(--text-muted)' }}
            className="opacity-40"
          />
        </div>
      ) : (
        <BookOpen size={iconSize} style={{ color: 'var(--text-muted)' }} />
      )}
    </div>
  );
};

const CatalogCover: React.FC<CatalogCoverProps> = (props) => (
  <CatalogCoverInner key={props.src || 'no-cover'} {...props} />
);

export const ExploreView: React.FC<ExploreViewProps> = ({
  existingBooks,
  onImportBook,
  onOpenBook,
}) => {
  const [apiUrlInput, setApiUrlInput] = useState<string>('');
  const [connectedUrl, setConnectedUrl] = useState<string>('');
  const [sourceTitle, setSourceTitle] = useState<string>('');
  const [detectedKind, setDetectedKind] = useState<'opds' | 'json' | 'mangadex' | null>(null);
  const [savedSources, setSavedSources] = useState<ApiSource[]>([]);

  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [nextUrl, setNextUrl] = useState<string | null>(null);
  const [usedRemoteQuery, setUsedRemoteQuery] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedFormat, setSelectedFormat] = useState<'all' | CatalogFormat>('all');

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [importStates, setImportStates] = useState<Record<string, ItemImportState>>({});
  const [selectedOptions, setSelectedOptions] = useState<Record<string, number>>({});
  const [toast, setToast] = useState<string | null>(null);

  // MangaDex Chapter Picker Modal state
  const [activeManga, setActiveManga] = useState<CatalogItem | null>(null);
  const [mangaChapters, setMangaChapters] = useState<MangaDexChapter[]>([]);
  const [chaptersLoading, setChaptersLoading] = useState<boolean>(false);
  const [chaptersError, setChaptersError] = useState<string | null>(null);
  const [chaptersHasMore, setChaptersHasMore] = useState<boolean>(false);
  const [chaptersOffset, setChaptersOffset] = useState<number>(0);
  const [chapterLangFilter, setChapterLangFilter] = useState<'es' | 'en' | 'all'>('es');
  const [chapterImportStates, setChapterImportStates] = useState<Record<string, ItemImportState>>({});

  const fetchAbortRef = useRef<AbortController | null>(null);
  const chapterAbortRef = useRef<AbortController | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2600);
  };

  // Load saved API sources from Dexie on mount
  useEffect(() => {
    let mounted = true;
    db.apiSources
      .orderBy('createdAt')
      .reverse()
      .toArray()
      .then((list) => {
        if (mounted) setSavedSources(list);
      })
      .catch((err) => console.error('Error loading API sources:', err));

    return () => {
      mounted = false;
      fetchAbortRef.current?.abort();
      chapterAbortRef.current?.abort();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Lock background scroll & close MangaDex Chapter Picker Modal on Android Back button / gesture
  useEffect(() => {
    if (!activeManga) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    pushNavigationEntry();
    const unregister = registerBackHandler(() => {
      chapterAbortRef.current?.abort();
      setActiveManga(null);
      return true;
    });
    return () => {
      document.body.style.overflow = originalOverflow;
      unregister();
    };
  }, [activeManga]);

  const loadMangaChapters = async (
    manga: CatalogItem,
    langMode: 'es' | 'en' | 'all',
    offset: number = 0,
    append: boolean = false
  ) => {
    if (!manga.mangaId) return;
    chapterAbortRef.current?.abort();
    const controller = new AbortController();
    chapterAbortRef.current = controller;

    setChaptersLoading(true);
    setChaptersError(null);
    if (!append) {
      setMangaChapters([]);
    }

    const langs =
      langMode === 'es'
        ? ['es', 'es-la']
        : langMode === 'en'
          ? ['en']
          : ['es', 'es-la', 'en'];

    try {
      const res = await fetchMangaDexChapters(
        manga.mangaId,
        langs,
        offset,
        50,
        controller.signal
      );
      if (controller.signal.aborted) return;

      setMangaChapters((prev) => (append ? [...prev, ...res.chapters] : res.chapters));
      setChaptersHasMore(res.hasMore);
      setChaptersOffset(offset + 50);

      if (!append && res.chapters.length === 0) {
        setChaptersError(
          langMode === 'es'
            ? 'No hay capítulos descargables en español para este manga. Prueba cambiando el idioma a "Inglés" o "Todos".'
            : 'No se encontraron capítulos descargables en MangaDex para este manga.'
        );
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setChaptersError(
        err instanceof Error ? err.message : 'Error al cargar la lista de capítulos.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setChaptersLoading(false);
      }
    }
  };

  const handleOpenMangaChapters = (item: CatalogItem) => {
    setActiveManga(item);
    setChapterLangFilter('es');
    setChaptersOffset(0);
    setChaptersHasMore(false);
    void loadMangaChapters(item, 'es', 0, false);
  };

  const handleImportMangaChapter = async (
    manga: CatalogItem,
    chapter: MangaDexChapter
  ) => {
    const currentState = chapterImportStates[chapter.id];
    if (
      currentState?.status === 'downloading' ||
      currentState?.status === 'processing'
    ) {
      return;
    }

    setChapterImportStates((prev) => ({
      ...prev,
      [chapter.id]: { status: 'downloading', progress: 0, detail: 'Iniciando...' },
    }));

    try {
      const cbzFile = await downloadMangaDexChapterAsCbz(
        manga.title,
        chapter,
        (pct, detail) => {
          setChapterImportStates((prev) => ({
            ...prev,
            [chapter.id]: { status: 'downloading', progress: pct, detail },
          }));
        }
      );

      setChapterImportStates((prev) => ({
        ...prev,
        [chapter.id]: { status: 'processing' },
      }));

      const processed = await processLocalFile(cbzFile);
      const chapterTag =
        chapter.chapter === 'Único' ? 'Oneshot' : `Cap. ${chapter.chapter}`;
      const finalBook: Book = {
        ...processed,
        title: `${manga.title} — ${chapterTag}`,
        author:
          manga.author && manga.author !== 'Autor Desconocido'
            ? manga.author
            : processed.author,
        format: 'manga',
        readingMode: 'rtl',
        category: 'Manga Importado',
        description:
          chapter.title || manga.description || `${manga.title} (${chapterTag})`,
      };

      await onImportBook(finalBook);

      setChapterImportStates((prev) => ({
        ...prev,
        [chapter.id]: { status: 'done', book: finalBook },
      }));
      showToast(`"${finalBook.title}" guardado en tu biblioteca`);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Error al descargar el capítulo.';
      setChapterImportStates((prev) => ({
        ...prev,
        [chapter.id]: { status: 'error', message: msg },
      }));
      showToast(msg);
    }
  };

  const loadCatalog = async (
    targetUrl: string,
    query: string = '',
    bypassCache: boolean = false
  ) => {
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    setIsLoading(true);
    setIsLoadingMore(false);
    setErrorMessage(null);

    try {
      const normalized = validateApiUrl(targetUrl).toString();
      const result = await fetchCatalogFromApi(
        normalized,
        query,
        controller.signal,
        bypassCache
      );

      if (controller.signal.aborted) return;

      setConnectedUrl(normalized);
      setApiUrlInput(normalized);
      setSourceTitle(result.sourceTitle || deriveSourceName(normalized));
      setDetectedKind(result.detectedKind);
      setCatalogItems(result.items);
      setNextUrl(result.nextUrl || null);
      setUsedRemoteQuery(result.usedRemoteQuery);
      setSelectedFormat('all');
      setSelectedOptions({});

      if (result.items.length === 0) {
        setErrorMessage(
          query
            ? `No se encontraron archivos descargables para "${query}" en esta API.`
            : 'La API respondió correctamente, pero no se detectaron archivos descargables (EPUB, PDF, CBZ, TXT).'
        );
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setErrorMessage(
        err instanceof Error ? err.message : 'No se pudo cargar el catálogo desde la API.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  };

  const handleConnectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiUrlInput.trim()) return;
    setSearchQuery('');
    void loadCatalog(apiUrlInput, '');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectedUrl) return;
    void loadCatalog(connectedUrl, searchQuery);
  };

  const handleLoadMore = async () => {
    if (!nextUrl || isLoadingMore || isLoading) return;
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    setIsLoadingMore(true);
    try {
      const result = await fetchCatalogFromApi(nextUrl, '', controller.signal);
      if (controller.signal.aborted) return;
      setCatalogItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const merged = [...prev];
        for (const item of result.items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
      setNextUrl(result.nextUrl || null);
    } catch (err) {
      if (controller.signal.aborted) return;
      showToast(
        err instanceof Error ? err.message : 'No se pudieron cargar más resultados.'
      );
    } finally {
      if (fetchAbortRef.current === controller) {
        setIsLoadingMore(false);
      }
    }
  };

  const handleSaveSource = async () => {
    const raw = (apiUrlInput.trim() || connectedUrl).trim();
    if (!raw) return;

    try {
      const normalized = validateApiUrl(raw).toString();
      const exists = savedSources.some((s) => s.url === normalized);
      if (exists) {
        showToast('Esta fuente ya está guardada');
        return;
      }

      const newSource = createApiSourceRecord(
        deriveSourceName(
          normalized,
          connectedUrl === normalized ? sourceTitle : undefined
        ),
        normalized
      );

      await db.apiSources.put(newSource);
      setSavedSources((prev) => [newSource, ...prev]);
      showToast(`Fuente "${newSource.name}" guardada`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'URL inválida');
    }
  };

  const handleDeleteSource = async (sourceId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await db.apiSources.delete(sourceId);
      setSavedSources((prev) => prev.filter((s) => s.id !== sourceId));
    } catch (err) {
      console.error('Error removing API source:', err);
    }
  };

  const handleImportItem = async (
    item: CatalogItem,
    option?: CatalogDownloadOption
  ) => {
    const currentState = importStates[item.id];
    if (
      currentState?.status === 'downloading' ||
      currentState?.status === 'processing'
    ) {
      return;
    }

    setImportStates((prev) => ({
      ...prev,
      [item.id]: { status: 'downloading', progress: null },
    }));

    try {
      const file = await downloadCatalogFile(item, option, (pct) => {
        setImportStates((prev) => ({
          ...prev,
          [item.id]: { status: 'downloading', progress: pct },
        }));
      });

      setImportStates((prev) => ({
        ...prev,
        [item.id]: { status: 'processing' },
      }));

      const processed = await processLocalFile(file);
      const finalBook: Book = {
        ...processed,
        title: item.title || processed.title,
        author:
          item.author && item.author !== 'Autor Desconocido'
            ? item.author
            : processed.author,
        description: item.description || processed.description,
      };

      await onImportBook(finalBook);

      setImportStates((prev) => ({
        ...prev,
        [item.id]: { status: 'done', book: finalBook },
      }));
      showToast(`"${finalBook.title}" añadido a tu biblioteca`);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Error al descargar o importar el archivo.';
      setImportStates((prev) => ({
        ...prev,
        [item.id]: { status: 'error', message: msg },
      }));
      showToast(msg);
    }
  };

  const openLiveBook = (snapshot: Book) => {
    const live = existingBooks.find((b) => b.id === snapshot.id) || snapshot;
    onOpenBook(live);
  };

  // Match already-imported books by normalized title
  const existingByTitle = useMemo(() => {
    const map = new Map<string, Book>();
    for (const b of existingBooks) {
      map.set(b.title.trim().toLowerCase(), b);
    }
    return map;
  }, [existingBooks]);

  // Client-side filtering by search query (if API didn't handle remote query) and format
  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalogItems.filter((item) => {
      if (selectedFormat !== 'all') {
        const hasFormat = item.downloads.some((d) => d.format === selectedFormat);
        if (!hasFormat) return false;
      }
      if (q && !usedRemoteQuery) {
        const matchTitle = item.title.toLowerCase().includes(q);
        const matchAuthor = item.author.toLowerCase().includes(q);
        if (!matchTitle && !matchAuthor) return false;
      }
      return true;
    });
  }, [catalogItems, searchQuery, selectedFormat, usedRemoteQuery]);

  const availableFormats = useMemo(() => {
    const set = new Set<CatalogFormat>();
    for (const item of catalogItems) {
      for (const dl of item.downloads) {
        if (dl.format !== 'unknown') set.add(dl.format);
      }
    }
    return Array.from(set);
  }, [catalogItems]);

  const isCurrentSourceSaved = useMemo(() => {
    const raw = (apiUrlInput.trim() || connectedUrl).trim();
    if (!raw) return false;
    try {
      const norm = validateApiUrl(raw).toString();
      return savedSources.some((s) => s.url === norm);
    } catch {
      return false;
    }
  }, [connectedUrl, apiUrlInput, savedSources]);

  return (
    <div
      style={{
        paddingTop: 'max(2rem, calc(env(safe-area-inset-top, 0px) + 0.75rem))',
      }}
      className="w-full min-w-0 max-w-2xl mx-auto pb-28 px-4 space-y-4 overflow-x-clip animate-fade-in text-xs transition-colors duration-200"
    >
      {/* Floating Toast */}
      {toast && (
        <div
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-card)',
            color: 'var(--text-primary)',
          }}
          className="fixed top-5 left-1/2 -translate-x-1/2 z-50 border text-xs px-4 py-2 rounded-full shadow-2xl backdrop-blur-md flex items-center gap-2 animate-fade-in pointer-events-none max-w-[90vw]"
        >
          <Compass size={14} style={{ color: 'var(--accent)' }} className="flex-shrink-0" />
          <span className="font-medium truncate">{toast}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            style={{
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-serif)',
            }}
            className="text-xl font-medium tracking-tight flex items-center gap-2"
          >
            <Compass size={20} style={{ color: 'var(--accent)' }} />
            Explorar Catálogos
          </h2>
          <p style={{ color: 'var(--text-muted)' }} className="text-[11px] mt-0.5">
            Ingresa el enlace de cualquier API JSON o catálogo OPDS para importar libros
          </p>
        </div>
      </div>

      {/* API URL Form Card */}
      <form
        onSubmit={handleConnectSubmit}
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
        className="border rounded-2xl p-3.5 space-y-3 shadow-sm transition-colors"
      >
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Link2
              size={14}
              style={{ color: 'var(--text-muted)' }}
              className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              inputMode="url"
              value={apiUrlInput}
              onChange={(e) => setApiUrlInput(e.target.value)}
              placeholder="https://api.ejemplo.com/books o feed OPDS..."
              aria-label="Enlace de API o catálogo"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full pl-8 pr-10 py-2.5 min-h-[40px] border rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
            />
            {apiUrlInput && (
              <button
                type="button"
                onClick={() => setApiUrlInput('')}
                aria-label="Limpiar URL"
                style={{ color: 'var(--text-muted)' }}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg flex items-center justify-center hover:opacity-100"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={isLoading || !apiUrlInput.trim()}
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-text)',
            }}
            className="px-3.5 py-2.5 min-h-[40px] rounded-xl font-bold text-xs shadow-sm transition active:scale-95 disabled:opacity-40 flex items-center gap-1.5 flex-shrink-0"
          >
            {isLoading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Globe size={14} />
            )}
            <span>Conectar</span>
          </button>
        </div>

        {/* Save source action */}
        {apiUrlInput.trim() && !isCurrentSourceSaved && (
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={handleSaveSource}
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--accent)',
              }}
              className="px-3 py-1.5 min-h-[36px] rounded-xl border text-[11px] font-semibold flex items-center gap-1.5 transition active:scale-95"
            >
              <BookmarkPlus size={13} />
              <span>Guardar API</span>
            </button>
          </div>
        )}
      </form>

      {/* Saved API Sources Strip */}
      {savedSources.length > 0 && (
        <div className="w-full min-w-0 space-y-1.5">
          <span
            style={{ color: 'var(--text-muted)' }}
            className="text-[10px] font-semibold uppercase tracking-wider"
          >
            Fuentes guardadas
          </span>
          <div className="w-full max-w-full flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {savedSources.map((src) => {
              const isSelected = connectedUrl === src.url;
              return (
                <div
                  key={src.id}
                  onClick={() => {
                    setSearchQuery('');
                    void loadCatalog(src.url, '');
                  }}
                  style={{
                    backgroundColor: isSelected
                      ? 'var(--bg-elevated)'
                      : 'var(--bg-card)',
                    borderColor: isSelected
                      ? 'var(--accent)'
                      : 'var(--border-subtle)',
                    color: isSelected ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                  className="flex items-center gap-1.5 pl-3 pr-1 py-0.5 min-h-[40px] rounded-xl border text-[11px] font-medium cursor-pointer flex-shrink-0 transition active:scale-95"
                >
                  <Globe size={13} className="flex-shrink-0" />
                  <span className="max-w-[140px] truncate">{src.name}</span>
                  <button
                    type="button"
                    onClick={(e) => handleDeleteSource(src.id, e)}
                    aria-label={`Eliminar ${src.name}`}
                    style={{ color: 'var(--text-muted)' }}
                    className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 hover:text-red-400 transition"
                  >
                    <X size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Search & Format Filter Bar (visible once connected) */}
      {connectedUrl && (
        <div className="w-full min-w-0 space-y-2.5 pt-1">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="min-w-0 flex-1">
              <p
                style={{ color: 'var(--text-primary)' }}
                className="text-xs font-bold flex items-center gap-1.5 min-w-0"
              >
                <span className="truncate">{sourceTitle}</span>
                {detectedKind && (
                  <span
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      color: 'var(--accent)',
                      borderColor: 'var(--border-subtle)',
                    }}
                    className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded border flex-shrink-0"
                  >
                    {detectedKind}
                  </span>
                )}
              </p>
              <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                {visibleItems.length}{' '}
                {visibleItems.length === 1 ? 'obra disponible' : 'obras disponibles'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void loadCatalog(connectedUrl, searchQuery, true)}
              disabled={isLoading}
              aria-label="Recargar catálogo"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="w-10 h-10 rounded-xl border flex items-center justify-center flex-shrink-0 transition active:scale-90 disabled:opacity-40"
              title="Recargar catálogo"
            >
              <RefreshCw size={15} className={isLoading ? 'animate-spin' : ''} />
            </button>
          </div>

          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search
                size={14}
                style={{ color: 'var(--text-muted)' }}
                className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar título o autor en el catálogo..."
                aria-label="Buscar en catálogo"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
                className="w-full pl-8 pr-10 py-2 min-h-[40px] border rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    if (usedRemoteQuery) {
                      void loadCatalog(connectedUrl, '');
                    }
                  }}
                  aria-label="Limpiar búsqueda"
                  style={{ color: 'var(--text-muted)' }}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg flex items-center justify-center"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={isLoading}
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="px-3.5 py-2 min-h-[40px] border rounded-xl font-semibold text-xs flex-shrink-0 transition active:scale-95"
            >
              Buscar
            </button>
          </form>

          {availableFormats.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setSelectedFormat('all')}
                style={
                  selectedFormat === 'all'
                    ? {
                        backgroundColor: 'var(--accent)',
                        color: 'var(--accent-text)',
                        borderColor: 'var(--accent)',
                      }
                    : {
                        backgroundColor: 'var(--chip-bg)',
                        color: 'var(--text-secondary)',
                        borderColor: 'var(--border-subtle)',
                      }
                }
                className="px-3 py-1.5 min-h-[36px] rounded-full border text-[11px] font-semibold transition flex-shrink-0"
              >
                Todos
              </button>
              {availableFormats.map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setSelectedFormat(fmt)}
                  style={
                    selectedFormat === fmt
                      ? {
                          backgroundColor: 'var(--accent)',
                          color: 'var(--accent-text)',
                          borderColor: 'var(--accent)',
                        }
                      : {
                          backgroundColor: 'var(--chip-bg)',
                          color: 'var(--text-secondary)',
                          borderColor: 'var(--border-subtle)',
                        }
                  }
                  className="px-3 py-1.5 min-h-[36px] rounded-full border text-[11px] font-semibold uppercase transition flex-shrink-0"
                >
                  {fmt}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Error Banner */}
      {errorMessage && !isLoading && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'rgba(239, 68, 68, 0.35)',
            color: 'var(--text-primary)',
          }}
          className="border rounded-2xl p-4 flex items-start gap-3"
        >
          <AlertCircle size={18} className="text-red-400 flex-shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0 flex-1">
            <p className="text-xs font-semibold">No se pudo mostrar el catálogo</p>
            <p style={{ color: 'var(--text-muted)' }} className="text-[11px] leading-relaxed">
              {errorMessage}
            </p>
          </div>
        </div>
      )}

      {/* Initial Empty State */}
      {!connectedUrl && !isLoading && !errorMessage && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
          className="border rounded-2xl p-6 text-center space-y-3"
        >
          <div
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--accent)',
            }}
            className="w-12 h-12 rounded-2xl border flex items-center justify-center mx-auto"
          >
            <Compass size={24} strokeWidth={1.8} />
          </div>
          <div className="space-y-1.5 max-w-xs mx-auto">
            <h3
              style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-serif)' }}
              className="text-sm font-semibold"
            >
              Conecta tu primera fuente
            </h3>
            <p style={{ color: 'var(--text-muted)' }} className="text-[11px] leading-relaxed">
              Pega el enlace de tu API JSON o catálogo OPDS para explorar e importar archivos. Si tu servidor soporta búsqueda remota, incluye <code className="px-1 py-0.5 rounded bg-black/20">{'{query}'}</code> en la URL:
            </p>
            <code
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="block px-2.5 py-1.5 rounded-xl border text-[10px] font-mono break-all"
            >
              https://tu-servidor.com/catalogo?q={'{query}'}
            </code>
          </div>
        </div>
      )}

      {/* Loading Skeleton */}
      {isLoading && (
        <div className="space-y-2.5">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
              className="border rounded-2xl p-3 flex gap-3 animate-pulse"
            >
              <div
                style={{ backgroundColor: 'var(--bg-elevated)' }}
                className="w-14 h-20 rounded-xl flex-shrink-0"
              />
              <div className="flex-1 space-y-2 py-1">
                <div
                  style={{ backgroundColor: 'var(--bg-elevated)' }}
                  className="h-3.5 w-3/4 rounded"
                />
                <div
                  style={{ backgroundColor: 'var(--bg-elevated)' }}
                  className="h-2.5 w-1/2 rounded"
                />
                <div
                  style={{ backgroundColor: 'var(--bg-elevated)' }}
                  className="h-6 w-24 rounded-lg mt-2"
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Catalog List */}
      {!isLoading && visibleItems.length > 0 && (
        <div className="w-full min-w-0 space-y-2.5">
          {visibleItems.map((item) => {
            const importState = importStates[item.id] || { status: 'idle' };
            const existingMatch = existingByTitle.get(item.title.trim().toLowerCase());
            const selectedIdx = selectedOptions[item.id] ?? 0;
            const activeOption = item.downloads[selectedIdx] || item.downloads[0];

            return (
              <div
                key={item.id}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="w-full min-w-0 max-w-full overflow-hidden border rounded-2xl p-3 flex gap-3 shadow-sm transition hover:border-[var(--border-card)]"
              >
                {/* Cover Thumbnail */}
                <div
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                  className="book-spine relative w-16 h-24 rounded-xl overflow-hidden flex-shrink-0 border book-shadow flex items-center justify-center"
                >
                  <CatalogCover src={item.coverUrl} alt={item.title} iconSize={20} />
                </div>

                {/* Metadata + Actions */}
                <div className="flex-1 min-w-0 overflow-hidden flex flex-col justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <h3
                      style={{
                        color: 'var(--text-primary)',
                        fontFamily: 'var(--font-serif)',
                      }}
                      className="text-sm font-medium leading-snug line-clamp-2 break-words [overflow-wrap:anywhere]"
                    >
                      {item.title}
                    </h3>
                    <p
                      style={{ color: 'var(--text-secondary)' }}
                      className="text-[11px] truncate block max-w-full"
                    >
                      {item.author}
                    </p>
                    {item.description && (
                      <p
                        style={{ color: 'var(--text-muted)' }}
                        className="text-[10px] line-clamp-2 leading-relaxed pt-0.5 break-words [overflow-wrap:anywhere]"
                      >
                        {item.description}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap min-w-0">
                    {/* Format selector pills if multiple formats available */}
                    <div className="flex items-center gap-1 flex-wrap min-w-0 max-w-full">
                      {item.downloads.slice(0, 3).map((opt, idx) => {
                        const isPicked = idx === selectedIdx;
                        return (
                          <button
                            key={`${item.id}-${opt.url}`}
                            type="button"
                            onClick={() =>
                              setSelectedOptions((prev) => ({
                                ...prev,
                                [item.id]: idx,
                              }))
                            }
                            style={
                              isPicked
                                ? {
                                    backgroundColor: 'var(--bg-elevated)',
                                    borderColor: 'var(--accent)',
                                    color: 'var(--accent)',
                                  }
                                : {
                                    backgroundColor: 'var(--bg-input)',
                                    borderColor: 'var(--border-subtle)',
                                    color: 'var(--text-muted)',
                                  }
                            }
                            className="px-1.5 py-0.5 rounded-md border text-[9px] font-bold uppercase transition"
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                      {item.fileSize && (
                        <span
                          style={{ color: 'var(--text-muted)' }}
                          className="text-[10px] ml-0.5"
                        >
                          {item.fileSize}
                        </span>
                      )}
                    </div>

                    {/* Action Button */}
                    {item.provider === 'mangadex' ? (
                      <button
                        type="button"
                        onClick={() => handleOpenMangaChapters(item)}
                        style={{
                          backgroundColor: 'var(--accent)',
                          color: 'var(--accent-text)',
                        }}
                        className="px-3 py-2 min-h-[38px] rounded-xl font-bold text-[11px] flex items-center gap-1.5 shadow-sm transition active:scale-95"
                      >
                        <List size={13} />
                        <span>Ver capítulos</span>
                      </button>
                    ) : importState.status === 'done' ? (
                      <button
                        type="button"
                        onClick={() => openLiveBook(importState.book)}
                        style={{
                          backgroundColor: 'var(--accent)',
                          color: 'var(--accent-text)',
                        }}
                        className="px-3 py-2 min-h-[38px] rounded-xl font-bold text-[11px] flex items-center gap-1.5 shadow-sm transition active:scale-95"
                      >
                        <CheckCircle2 size={13} />
                        <span>Leer ahora</span>
                      </button>
                    ) : existingMatch && importState.status === 'idle' ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openLiveBook(existingMatch)}
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--accent)',
                            color: 'var(--accent)',
                          }}
                          className="px-3 py-2 min-h-[38px] rounded-xl border font-semibold text-[11px] flex items-center gap-1.5 transition active:scale-95"
                        >
                          <BookOpen size={13} />
                          <span>En biblioteca</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={
                          importState.status === 'downloading' ||
                          importState.status === 'processing'
                        }
                        onClick={() => void handleImportItem(item, activeOption)}
                        style={{
                          backgroundColor: 'var(--accent)',
                          color: 'var(--accent-text)',
                        }}
                        className="px-3 py-2 min-h-[38px] rounded-xl font-bold text-[11px] flex items-center gap-1.5 shadow-sm transition active:scale-95 disabled:opacity-70"
                      >
                        {importState.status === 'downloading' ? (
                          <>
                            <Loader2 size={12} className="animate-spin" />
                            <span>
                              {importState.progress !== null
                                ? `${importState.progress}%`
                                : 'Descargando...'}
                            </span>
                          </>
                        ) : importState.status === 'processing' ? (
                          <>
                            <Loader2 size={12} className="animate-spin" />
                            <span>Procesando...</span>
                          </>
                        ) : (
                          <>
                            <Download size={12} />
                            <span>
                              {importState.status === 'error' ? 'Reintentar' : 'Importar'}
                            </span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {nextUrl && (
            <button
              type="button"
              disabled={isLoadingMore}
              onClick={() => void handleLoadMore()}
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full py-2.5 min-h-[42px] border rounded-2xl font-semibold text-xs flex items-center justify-center gap-2 transition active:scale-[0.99] disabled:opacity-50"
            >
              {isLoadingMore && <Loader2 size={14} className="animate-spin" />}
              <span>{isLoadingMore ? 'Cargando más...' : 'Cargar más resultados'}</span>
            </button>
          )}
        </div>
      )}

      {/* Empty State when filters or local search match 0 items */}
      {!isLoading && !errorMessage && catalogItems.length > 0 && visibleItems.length === 0 && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
          className="border rounded-2xl p-6 text-center space-y-2.5"
        >
          <Search size={22} style={{ color: 'var(--text-muted)' }} className="mx-auto opacity-70" />
          <div className="space-y-1 max-w-xs mx-auto">
            <p style={{ color: 'var(--text-primary)' }} className="text-xs font-semibold">
              Sin coincidencias en los resultados cargados
            </p>
            <p style={{ color: 'var(--text-muted)' }} className="text-[11px] leading-relaxed">
              {searchQuery.trim()
                ? `No hay obras visibles para "${searchQuery.trim()}". Pulsa "Buscar" para consultar el servidor o limpia los filtros.`
                : 'No hay obras disponibles con el formato seleccionado.'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
            {selectedFormat !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedFormat('all')}
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
                className="px-3 py-2 min-h-[38px] rounded-xl border text-[11px] font-semibold transition active:scale-95"
              >
                Ver todos los formatos
              </button>
            )}
            {searchQuery.trim() && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  if (usedRemoteQuery && connectedUrl) {
                    void loadCatalog(connectedUrl, '');
                  }
                }}
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--accent)',
                }}
                className="px-3 py-2 min-h-[38px] rounded-xl border text-[11px] font-semibold transition active:scale-95"
              >
                Limpiar búsqueda
              </button>
            )}
          </div>
        </div>
      )}

      {/* MANGADEX CHAPTER PICKER MODAL */}
      {activeManga &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => {
              chapterAbortRef.current?.abort();
              setActiveManga(null);
            }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overscroll-none select-none animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full max-w-md min-w-0 overflow-hidden border-t sm:border rounded-t-3xl sm:rounded-3xl px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl animate-modal-pop max-h-[85vh] flex flex-col space-y-3"
            >
              {/* Modal Header */}
              <div
                style={{ borderColor: 'var(--border-subtle)' }}
                className="flex items-start justify-between gap-3 border-b pb-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                    className="w-11 h-16 rounded-xl overflow-hidden border flex-shrink-0 flex items-center justify-center"
                  >
                    <CatalogCover
                      src={activeManga.coverUrl}
                      alt={activeManga.title}
                      iconSize={16}
                      eager
                    />
                  </div>
                  <div className="min-w-0">
                    <h3
                      style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-serif)' }}
                      className="text-sm font-semibold leading-snug line-clamp-2 break-words [overflow-wrap:anywhere]"
                    >
                      {activeManga.title}
                    </h3>
                    <p style={{ color: 'var(--text-muted)' }} className="text-[11px] truncate mt-0.5">
                      {activeManga.author} • MangaDex
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    chapterAbortRef.current?.abort();
                    setActiveManga(null);
                  }}
                  aria-label="Cerrar capítulos"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                  className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition active:scale-90"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Language Filter */}
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--text-muted)' }} className="text-[10px] font-semibold uppercase tracking-wider">
                  Idioma de capítulos
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'es', label: 'Español' },
                      { id: 'en', label: 'Inglés' },
                      { id: 'all', label: 'Todos' },
                    ] as const
                  ).map((lang) => {
                    const active = chapterLangFilter === lang.id;
                    return (
                      <button
                        key={lang.id}
                        type="button"
                        onClick={() => {
                          setChapterLangFilter(lang.id);
                          setChaptersOffset(0);
                          void loadMangaChapters(activeManga, lang.id, 0, false);
                        }}
                        style={
                          active
                            ? {
                                backgroundColor: 'var(--accent)',
                                color: 'var(--accent-text)',
                                borderColor: 'var(--accent)',
                              }
                            : {
                                backgroundColor: 'var(--bg-input)',
                                color: 'var(--text-secondary)',
                                borderColor: 'var(--border-subtle)',
                              }
                        }
                        className="px-2.5 py-1.5 min-h-[36px] rounded-xl border text-[11px] font-semibold transition"
                      >
                        {lang.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Chapters List */}
              <div className="flex-1 overflow-y-auto no-scrollbar space-y-2 py-1 pr-0.5">
                {chaptersLoading && mangaChapters.length === 0 && (
                  <div className="py-10 flex flex-col items-center gap-2 text-center">
                    <Loader2 size={22} className="animate-spin text-[var(--accent)]" />
                    <p style={{ color: 'var(--text-muted)' }} className="text-xs">
                      Cargando capítulos de MangaDex...
                    </p>
                  </div>
                )}

                {chaptersError && !chaptersLoading && (
                  <div
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                    }}
                    className="p-4 rounded-2xl border text-center space-y-1.5"
                  >
                    <AlertCircle size={18} className="text-amber-400 mx-auto" />
                    <p style={{ color: 'var(--text-secondary)' }} className="text-[11px] leading-relaxed">
                      {chaptersError}
                    </p>
                  </div>
                )}

                {mangaChapters.map((ch) => {
                  const st = chapterImportStates[ch.id] || { status: 'idle' };
                  const chapterTitle =
                    ch.chapter === 'Único'
                      ? 'Capítulo Único'
                      : `Capítulo ${ch.chapter}`;
                  const chapterTag =
                    ch.chapter === 'Único' ? 'Oneshot' : `Cap. ${ch.chapter}`;
                  const existingChapterBook = existingByTitle.get(
                    `${activeManga.title} — ${chapterTag}`.trim().toLowerCase()
                  );

                  return (
                    <div
                      key={ch.id}
                      style={{
                        backgroundColor: 'var(--bg-input)',
                        borderColor: 'var(--border-subtle)',
                      }}
                      className="w-full min-w-0 overflow-hidden p-2.5 rounded-2xl border flex items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p
                            style={{ color: 'var(--text-primary)' }}
                            className="text-xs font-bold truncate"
                          >
                            {ch.volume ? `Vol. ${ch.volume} • ` : ''}
                            {chapterTitle}
                          </p>
                          <span
                            style={{
                              backgroundColor: 'var(--bg-elevated)',
                              color: 'var(--accent)',
                            }}
                            className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded flex-shrink-0"
                          >
                            {ch.language}
                          </span>
                        </div>
                        <p
                          style={{ color: 'var(--text-muted)' }}
                          className="text-[10px] truncate mt-0.5"
                        >
                          {ch.title ? `${ch.title} • ` : ''}
                          {ch.pages} págs.
                          {ch.scanlationGroup ? ` • ${ch.scanlationGroup}` : ''}
                        </p>
                      </div>

                      {st.status === 'done' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveManga(null);
                            openLiveBook(st.book);
                          }}
                          style={{
                            backgroundColor: 'var(--accent)',
                            color: 'var(--accent-text)',
                          }}
                          className="px-3 py-2 min-h-[38px] rounded-xl font-bold text-[11px] flex items-center gap-1.5 flex-shrink-0 active:scale-95 transition"
                        >
                          <CheckCircle2 size={13} />
                          <span>Leer</span>
                        </button>
                      ) : existingChapterBook && st.status === 'idle' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveManga(null);
                            openLiveBook(existingChapterBook);
                          }}
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--accent)',
                            color: 'var(--accent)',
                          }}
                          className="px-3 py-2 min-h-[38px] rounded-xl border font-semibold text-[11px] flex items-center gap-1.5 flex-shrink-0 active:scale-95 transition"
                        >
                          <BookOpen size={13} />
                          <span>En biblioteca</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            st.status === 'downloading' || st.status === 'processing'
                          }
                          onClick={() => void handleImportMangaChapter(activeManga, ch)}
                          style={{
                            backgroundColor: 'var(--accent)',
                            color: 'var(--accent-text)',
                          }}
                          className="px-3 py-2 min-h-[38px] rounded-xl font-bold text-[11px] flex items-center gap-1.5 flex-shrink-0 active:scale-95 transition disabled:opacity-70"
                        >
                          {st.status === 'downloading' ? (
                            <>
                              <Loader2 size={12} className="animate-spin" />
                              <span>{st.detail || `${st.progress ?? 0}%`}</span>
                            </>
                          ) : st.status === 'processing' ? (
                            <>
                              <Loader2 size={12} className="animate-spin" />
                              <span>CBZ...</span>
                            </>
                          ) : (
                            <>
                              <Download size={12} />
                              <span>{st.status === 'error' ? 'Reintentar' : 'Importar'}</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}

                {chaptersHasMore && !chaptersLoading && (
                  <button
                    type="button"
                    onClick={() =>
                      void loadMangaChapters(
                        activeManga,
                        chapterLangFilter,
                        chaptersOffset,
                        true
                      )
                    }
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full py-2.5 min-h-[42px] rounded-xl border text-[11px] font-semibold transition active:scale-95"
                  >
                    Cargar más capítulos
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default ExploreView;
