import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Settings2,
  ArrowLeftRight,
  ArrowDown,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  Info,
  Eye,
  Bookmark,
  Trash2,
  X,
  RotateCcw,
} from 'lucide-react';
import type { Book, ReadingMode, ReaderTheme, ReaderSettings } from '../types/reader';
import { db, type ReadingBookmark, type StoredBook } from '../db/readerDb';
import {
  cleanupBookResources,
  getCachedPageUrl,
  preloadBookPages,
  subscribeToBookCache,
} from '../services/documentReader';
import { registerBackHandler, pushNavigationEntry } from '../services/backButtonManager';
import {
  clampPage,
  computeRubberBandOffset,
  computeSettleDurationMs,
  computeTransitionStartTrackX,
  evaluateSwipeRelease,
  getPanelSlotPercent,
  getVisiblePages,
  lockGestureAxis,
  resolveTapAction,
  shouldIgnoreSyntheticClick,
  type GestureAxis,
} from '../services/paginationEngine';
import { isSessionBlobUrl } from '../services/pageCache';

interface ReaderViewProps {
  book: Book;
  settings: ReaderSettings;
  onClose: () => void;
  onUpdateProgress: (bookId: string, page: number) => void;
  onUpdateSettings: (newSettings: Partial<ReaderSettings>) => void;
  onUpdateReadingMode?: (bookId: string, mode: ReadingMode) => void;
}

function parseTranslateXFromTransform(transform: string): number {
  if (!transform || transform === 'none') return 0;

  if (typeof DOMMatrix !== 'undefined') {
    try {
      const matrix = new DOMMatrix(transform);
      return Number.isFinite(matrix.m41) ? matrix.m41 : 0;
    } catch {
      // fallback to regex
    }
  }

  const matrix3dMatch = transform.match(/^matrix3d\((.+)\)$/);
  if (matrix3dMatch) {
    const parts = matrix3dMatch[1].split(',').map((v) => parseFloat(v.trim()));
    if (parts.length === 16 && Number.isFinite(parts[12])) return parts[12];
  }

  const matrix2dMatch = transform.match(/^matrix\((.+)\)$/);
  if (matrix2dMatch) {
    const parts = matrix2dMatch[1].split(',').map((v) => parseFloat(v.trim()));
    if (parts.length === 6 && Number.isFinite(parts[4])) return parts[4];
  }

  return 0;
}

export const ReaderView: React.FC<ReaderViewProps> = ({
  book,
  settings,
  onClose,
  onUpdateProgress,
  onUpdateSettings,
  onUpdateReadingMode,
}) => {
  const safeTotalPages = Math.max(1, book.totalPages || 1);
  const initialMode: ReadingMode =
    book.format === 'epub' && book.readingMode === 'vertical'
      ? 'ltr'
      : book.readingMode;

  const [currentPage, setCurrentPage] = useState<number>(() =>
    clampPage(book.currentPage || 1, safeTotalPages)
  );
  const [readingMode, setReadingMode] = useState<ReadingMode>(initialMode);
  const [showHUD, setShowHUD] = useState<boolean>(true);
  const [showControlsModal, setShowControlsModal] = useState<boolean>(false);
  const [theme, setTheme] = useState<ReaderTheme>(
    () => settings.defaultTheme || (localStorage.getItem('lumina_theme') as ReaderTheme) || 'dark'
  );
  const [fontSize, setFontSize] = useState<number>(settings.fontSize || 18);
  const [fontFamily, setFontFamily] = useState<'sans' | 'serif' | 'mono'>(
    settings.fontFamily || 'serif'
  );
  const [zoomLevel, setZoomLevel] = useState<number>(100);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showTapHint, setShowTapHint] = useState<boolean>(true);

  const [fileDataReady, setFileDataReady] = useState<number>(() =>
    (book as StoredBook).fileData ? 1 : 0
  );
  const [, setCacheVersion] = useState<number>(0);

  // Refs for zero-rerender GPU track manipulation and async safety
  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const zoomWrapperRef = useRef<HTMLDivElement>(null);
  const epubScrollRef = useRef<HTMLDivElement>(null);
  const verticalScrollRef = useRef<HTMLDivElement>(null);
  const verticalPageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const fileDataRef = useRef<Blob | ArrayBuffer | File | null>(
    (book as StoredBook).fileData || null
  );
  const currentPageRef = useRef<number>(clampPage(book.currentPage || 1, safeTotalPages));
  const pendingSlideRef = useRef<{ startX: number; durationMs: number } | null>(null);
  const rafId = useRef<number | null>(null);
  const zoomLevelRef = useRef<number>(100);
  const panOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const isPanningRef = useRef<boolean>(false);
  const isDraggingRef = useRef<boolean>(false);
  const dragBaseOffsetRef = useRef<number>(0);
  const currentDragOffsetRef = useRef<number>(0);
  const gestureAxisRef = useRef<GestureAxis>('none');
  const programmaticScrollRef = useRef<boolean>(false);
  const programmaticScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Eye comfort blue light filter
  const [eyeComfort, setEyeComfort] = useState<boolean>(settings.eyeComfortFilter || false);
  const [eyeComfortWarmth, setEyeComfortWarmth] = useState<number>(settings.eyeComfortWarmth || 25);
  const [filterToast, setFilterToast] = useState<string | null>(null);

  // Bookmarks (Marcadores de Página)
  const [bookmarks, setBookmarks] = useState<ReadingBookmark[]>([]);
  const [showBookmarksModal, setShowBookmarksModal] = useState<boolean>(false);
  const [bookmarkToast, setBookmarkToast] = useState<string | null>(null);

  // Left-handed mode toast notification
  const [leftHandedToast, setLeftHandedToast] = useState<string | null>(null);

  // Timers
  const filterToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bookmarkToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leftHandedToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const centerTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Touch Gestures: Pinch-to-zoom, Pan, Double-tap, and Fluid Swipe
  const touchStartX = useRef<number>(0);
  const touchStartY = useRef<number>(0);
  const touchStartTime = useRef<number>(0);
  const lastTouchEndTimeRef = useRef<number>(0);
  const isSwiping = useRef<boolean>(false);
  const isPinching = useRef<boolean>(false);
  const initialPinchDist = useRef<number>(0);
  const initialPinchZoom = useRef<number>(100);
  const lastTapTime = useRef<number>(0);
  const lastPanStart = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const panStartOffset = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    zoomLevelRef.current = zoomLevel;
  }, [zoomLevel]);

  useEffect(() => {
    panOffsetRef.current = panOffset;
  }, [panOffset]);

  const effectiveReadingMode: ReadingMode =
    book.format === 'epub' && readingMode === 'vertical' ? 'ltr' : readingMode;

  const getViewportWidth = useCallback((): number => {
    return (
      containerRef.current?.clientWidth ||
      (typeof window !== 'undefined' ? window.innerWidth : 390)
    );
  }, []);

  const prefersReducedMotion = useCallback((): boolean => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const applyTrackTransform = useCallback((xPx: number, transitionCss: string) => {
    currentDragOffsetRef.current = xPx;
    const el = trackRef.current;
    if (!el) return;
    el.style.transition = transitionCss;
    el.style.transform = `translate3d(${xPx}px, 0px, 0px)`;
  }, []);

  const readLiveTrackX = useCallback((): number => {
    const el = trackRef.current;
    if (!el || typeof window === 'undefined') return currentDragOffsetRef.current;
    const computed = window.getComputedStyle(el).transform;
    return parseTranslateXFromTransform(computed);
  }, []);

  const resetZoom = useCallback(() => {
    setZoomLevel(100);
    zoomLevelRef.current = 100;
    const zero = { x: 0, y: 0 };
    setPanOffset(zero);
    panOffsetRef.current = zero;
    isPanningRef.current = false;
  }, []);

  // Synchronous page URL lookup from shared LRU cache (ignoring stale blob: URLs)
  const getPageUrl = (p: number): string | null => {
    if (p < 1 || p > safeTotalPages) return null;
    const cached = getCachedPageUrl(book.id, p);
    if (cached) return cached;

    const inlinePage = book.pages?.[p - 1];
    if (inlinePage && !isSessionBlobUrl(inlinePage)) {
      return inlinePage;
    }

    if (
      p === 1 &&
      book.coverUrl &&
      !isSessionBlobUrl(book.coverUrl) &&
      !book.coverUrl.includes('images.unsplash.com')
    ) {
      return book.coverUrl;
    }

    return null;
  };

  // Load book state and bookmarks when book.id changes
  useEffect(() => {
    let isMounted = true;
    const clampedStart = clampPage(book.currentPage || 1, safeTotalPages);
    currentPageRef.current = clampedStart;
    setCurrentPage(clampedStart);
    setReadingMode(
      book.format === 'epub' && book.readingMode === 'vertical' ? 'ltr' : book.readingMode
    );
    resetZoom();
    pendingSlideRef.current = null;
    applyTrackTransform(0, 'none');

    const initialData = (book as StoredBook).fileData || null;
    fileDataRef.current = initialData;
    setFileDataReady(initialData ? 1 : 0);

    if (!initialData) {
      db.books
        .get(book.id)
        .then((stored) => {
          if (isMounted && stored?.fileData) {
            fileDataRef.current = stored.fileData;
            setFileDataReady((v) => v + 1);
          }
        })
        .catch((err) => console.error('Error loading fileData from IndexedDB:', err));
    }

    db.bookmarks
      .where('bookId')
      .equals(book.id)
      .toArray()
      .then((items) => {
        if (isMounted) {
          setBookmarks(items.sort((a, b) => a.page - b.page));
        }
      })
      .catch((err) => console.error('Error loading bookmarks:', err));

    return () => {
      isMounted = false;
    };
  }, [book.id]);

  // Subscribe to LRU cache notifications for this book
  useEffect(() => {
    return subscribeToBookCache(book.id, () => {
      setCacheVersion((v) => v + 1);
    });
  }, [book.id]);

  // Mobile Back Button / Gesture Navigation Handler (registered ONCE per mount — no history leak!)
  const backStateRef = useRef({
    showControlsModal,
    showBookmarksModal,
    showTapHint,
    zoomLevel,
    onClose,
    resetZoom,
  });
  backStateRef.current = {
    showControlsModal,
    showBookmarksModal,
    showTapHint,
    zoomLevel,
    onClose,
    resetZoom,
  };

  useEffect(() => {
    pushNavigationEntry();
    const unregister = registerBackHandler(() => {
      const state = backStateRef.current;
      if (state.showControlsModal) {
        setShowControlsModal(false);
        return true;
      }
      if (state.showBookmarksModal) {
        setShowBookmarksModal(false);
        return true;
      }
      if (state.showTapHint) {
        setShowTapHint(false);
        return true;
      }
      if (state.zoomLevel > 100) {
        state.resetZoom();
        return true;
      }
      state.onClose();
      return true;
    });

    return () => unregister();
  }, []);

  // Prioritized non-blocking background page preloader
  useEffect(() => {
    if (book.format === 'epub') return;
    const fileData = fileDataRef.current;
    if (!fileData) return;

    const preferredType = book.format === 'pdf' ? 'pdf' : undefined;
    const radius = effectiveReadingMode === 'vertical' ? 3 : 2;
    preloadBookPages(book.id, fileData, currentPage, safeTotalPages, preferredType, radius);
  }, [book.id, currentPage, book.format, safeTotalPages, fileDataReady, effectiveReadingMode]);

  // Clean up cached resources and timers on unmount / book switch
  useEffect(() => {
    return () => {
      if (rafId.current) cancelAnimationFrame(rafId.current);
      if (filterToastTimerRef.current) clearTimeout(filterToastTimerRef.current);
      if (bookmarkToastTimerRef.current) clearTimeout(bookmarkToastTimerRef.current);
      if (leftHandedToastTimerRef.current) clearTimeout(leftHandedToastTimerRef.current);
      if (centerTapTimerRef.current) clearTimeout(centerTapTimerRef.current);
      if (programmaticScrollTimerRef.current) clearTimeout(programmaticScrollTimerRef.current);
      cleanupBookResources(book.id);
    };
  }, [book.id]);

  // Keep theme in sync with settings
  useEffect(() => {
    if (settings.defaultTheme && settings.defaultTheme !== theme) {
      setTheme(settings.defaultTheme);
    }
  }, [settings.defaultTheme]);

  // Screen Wake Lock when "Mantener Pantalla Activa" is enabled
  useEffect(() => {
    if (!settings.keepScreenAwake) return;
    if (typeof navigator === 'undefined') return;
    const wakeLockApi = (
      navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      }
    ).wakeLock;
    if (!wakeLockApi) return;

    let active = true;
    let sentinel: { release: () => Promise<void> } | null = null;

    const acquire = async () => {
      try {
        const lock = await wakeLockApi.request('screen');
        if (!active) {
          void lock.release().catch(() => {});
          return;
        }
        sentinel = lock;
      } catch {
        // Ignore when browser/WebView denies wake lock (e.g. low battery)
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && active) {
        void acquire();
      }
    };

    void acquire();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (sentinel) {
        void sentinel.release().catch(() => {});
        sentinel = null;
      }
    };
  }, [settings.keepScreenAwake]);

  // Synchronously position carousel track on page change and animate smoothly on GPU
  useLayoutEffect(() => {
    if (book.format === 'epub' || effectiveReadingMode === 'vertical') {
      pendingSlideRef.current = null;
      return;
    }

    const slide = pendingSlideRef.current;
    pendingSlideRef.current = null;

    if (!slide || slide.startX === 0 || slide.durationMs <= 0) {
      applyTrackTransform(0, 'none');
      return;
    }

    const el = trackRef.current;
    if (!el) return;

    applyTrackTransform(slide.startX, 'none');
    void el.offsetWidth;
    applyTrackTransform(
      0,
      `transform ${slide.durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`
    );
  }, [currentPage, effectiveReadingMode, book.format, applyTrackTransform]);

  const scrollToVerticalPage = useCallback((targetPage: number) => {
    const pageEl = verticalPageRefs.current.get(targetPage);
    if (!pageEl) return;

    programmaticScrollRef.current = true;
    if (programmaticScrollTimerRef.current) {
      clearTimeout(programmaticScrollTimerRef.current);
    }
    pageEl.scrollIntoView({ behavior: 'auto', block: 'start' });
    programmaticScrollTimerRef.current = setTimeout(() => {
      programmaticScrollRef.current = false;
    }, 180);
  }, []);

  // Track visible page automatically while scrolling in vertical Webtoon mode
  useEffect(() => {
    if (book.format === 'epub' || effectiveReadingMode !== 'vertical') return;
    const root = verticalScrollRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;

    const visibleRatios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        if (programmaticScrollRef.current) return;

        for (const entry of entries) {
          const pageAttr = (entry.target as HTMLElement).dataset.page;
          const pageNum = pageAttr ? Number(pageAttr) : NaN;
          if (!Number.isFinite(pageNum)) continue;
          if (entry.isIntersecting) {
            visibleRatios.set(pageNum, entry.intersectionRatio);
          } else {
            visibleRatios.delete(pageNum);
          }
        }

        if (visibleRatios.size === 0) return;

        let bestPage = currentPageRef.current;
        let bestRatio = -1;
        for (const [pageNum, ratio] of visibleRatios.entries()) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = pageNum;
          }
        }

        if (bestPage !== currentPageRef.current) {
          currentPageRef.current = bestPage;
          setCurrentPage(bestPage);
          onUpdateProgress(book.id, bestPage);
        }
      },
      {
        root,
        threshold: [0.15, 0.35, 0.6, 0.85],
      }
    );

    verticalPageRefs.current.forEach((el) => observer.observe(el));

    return () => {
      observer.disconnect();
    };
  }, [book.id, book.format, effectiveReadingMode, safeTotalPages, onUpdateProgress]);

  // Unified page turn / jump handler
  const commitPageChange = useCallback(
    (
      targetPage: number,
      options?: {
        animate?: boolean;
        liveTrackX?: number;
        releaseVelocity?: number;
        scrollVertical?: boolean;
      }
    ) => {
      const next = clampPage(targetPage, safeTotalPages);
      const prev = currentPageRef.current;
      const viewportWidth = getViewportWidth();
      const reduced = prefersReducedMotion();

      if (next === prev) {
        if (book.format !== 'epub' && effectiveReadingMode !== 'vertical') {
          applyTrackTransform(
            0,
            reduced ? 'none' : 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)'
          );
        }
        return;
      }

      if (zoomLevelRef.current > 100) {
        resetZoom();
      }

      if (book.format === 'epub') {
        pendingSlideRef.current = null;
        currentPageRef.current = next;
        setCurrentPage(next);
        onUpdateProgress(book.id, next);
        if (epubScrollRef.current) {
          epubScrollRef.current.scrollTop = 0;
        }
        return;
      }

      if (effectiveReadingMode === 'vertical') {
        pendingSlideRef.current = null;
        currentPageRef.current = next;
        setCurrentPage(next);
        onUpdateProgress(book.id, next);
        if (options?.scrollVertical !== false) {
          requestAnimationFrame(() => scrollToVerticalPage(next));
        }
        return;
      }

      const isAdjacent = Math.abs(next - prev) === 1;
      if (options?.animate && isAdjacent && !reduced) {
        const liveX =
          options.liveTrackX !== undefined ? options.liveTrackX : readLiveTrackX();
        const startX = computeTransitionStartTrackX(
          effectiveReadingMode,
          prev,
          next,
          viewportWidth,
          liveX
        );
        const remaining =
          Math.abs(startX) > 0 ? Math.abs(startX) : viewportWidth;
        const durationMs = computeSettleDurationMs(
          remaining,
          viewportWidth,
          options.releaseVelocity ?? 0,
          reduced
        );
        pendingSlideRef.current = { startX, durationMs };
      } else {
        pendingSlideRef.current = { startX: 0, durationMs: 0 };
      }

      currentPageRef.current = next;
      setCurrentPage(next);
      onUpdateProgress(book.id, next);
    },
    [
      safeTotalPages,
      getViewportWidth,
      prefersReducedMotion,
      book.format,
      book.id,
      effectiveReadingMode,
      applyTrackTransform,
      resetZoom,
      onUpdateProgress,
      scrollToVerticalPage,
      readLiveTrackX,
    ]
  );

  const handleReadingModeChange = (newMode: ReadingMode) => {
    const normalizedMode: ReadingMode =
      book.format === 'epub' && newMode === 'vertical' ? 'ltr' : newMode;
    setReadingMode(normalizedMode);
    pendingSlideRef.current = null;
    applyTrackTransform(0, 'none');
    if (onUpdateReadingMode) {
      onUpdateReadingMode(book.id, normalizedMode);
    } else {
      db.books.update(book.id, { readingMode: normalizedMode }).catch(console.error);
    }
  };

  const isCurrentPageBookmarked = bookmarks.some((b) => b.page === currentPage);

  const handleToggleBookmark = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const existing = bookmarks.find((b) => b.page === currentPage);
    if (existing && existing.id) {
      try {
        await db.bookmarks.delete(existing.id);
        setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
        setBookmarkToast(`Marcador de pág. ${currentPage} eliminado`);
      } catch (err) {
        console.error('Error removing bookmark:', err);
      }
    } else {
      const newBm: ReadingBookmark = {
        bookId: book.id,
        page: currentPage,
        createdAt: Date.now(),
      };
      try {
        const id = await db.bookmarks.add(newBm);
        setBookmarks((prev) => [...prev, { ...newBm, id }].sort((a, b) => a.page - b.page));
        setBookmarkToast(`Página ${currentPage} guardada en marcadores`);
      } catch (err) {
        console.error('Error adding bookmark:', err);
      }
    }
    if (bookmarkToastTimerRef.current) clearTimeout(bookmarkToastTimerRef.current);
    bookmarkToastTimerRef.current = setTimeout(() => setBookmarkToast(null), 2000);
  };

  const handleDeleteBookmark = async (bmId?: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!bmId) return;
    try {
      await db.bookmarks.delete(bmId);
      setBookmarks((prev) => prev.filter((b) => b.id !== bmId));
    } catch (err) {
      console.error('Error deleting bookmark:', err);
    }
  };

  // Touch Gestures: Pinch-to-zoom, 1:1 GPU Pan & Swipe, and Non-colliding Tap Navigation
  const handleTouchStart = (e: React.TouchEvent) => {
    if (showTapHint || showControlsModal || showBookmarksModal) return;

    const target = e.target as HTMLElement;
    if (target.closest('.hud-element')) return;

    if (rafId.current) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
    }

    // 1. Two-finger Pinch to Zoom
    if (e.touches.length === 2) {
      isPinching.current = true;
      isSwiping.current = false;
      isDraggingRef.current = false;
      isPanningRef.current = false;
      gestureAxisRef.current = 'none';

      if (centerTapTimerRef.current) {
        clearTimeout(centerTapTimerRef.current);
        centerTapTimerRef.current = null;
      }

      if (book.format !== 'epub' && effectiveReadingMode !== 'vertical') {
        applyTrackTransform(0, 'none');
      }

      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      initialPinchDist.current = dist;
      initialPinchZoom.current = zoomLevelRef.current;
      return;
    }

    // 2. Single finger Touch Start
    if (e.touches.length === 1) {
      isPinching.current = false;
      touchStartX.current = e.touches[0].clientX;
      touchStartY.current = e.touches[0].clientY;
      touchStartTime.current = Date.now();
      isSwiping.current = false;
      gestureAxisRef.current = 'none';

      if (zoomLevelRef.current > 100) {
        isPanningRef.current = true;
        lastPanStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        panStartOffset.current = { ...panOffsetRef.current };
      } else if (book.format !== 'epub' && effectiveReadingMode !== 'vertical') {
        // Catch any in-flight track animation seamlessly at its exact current pixel
        const liveX = readLiveTrackX();
        applyTrackTransform(liveX, 'none');
        dragBaseOffsetRef.current = liveX;
        isDraggingRef.current = true;
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (showTapHint || showControlsModal || showBookmarksModal) return;

    // 1. PINCH TO ZOOM (2 fingers)
    if (e.touches.length === 2 && isPinching.current && initialPinchDist.current > 0) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const scale = dist / initialPinchDist.current;
      const rawZoom = initialPinchZoom.current * scale;
      const clampedZoom = Math.min(Math.max(100, Math.round(rawZoom)), 350);
      zoomLevelRef.current = clampedZoom;
      setZoomLevel(clampedZoom);
      if (clampedZoom === 100) {
        const zero = { x: 0, y: 0 };
        panOffsetRef.current = zero;
        setPanOffset(zero);
      }
      return;
    }

    // 2. SINGLE FINGER MOVE
    if (e.touches.length === 1) {
      const clientX = e.touches[0].clientX;
      const clientY = e.touches[0].clientY;
      const diffX = clientX - touchStartX.current;
      const diffY = clientY - touchStartY.current;

      // When zoomed in: pan smoothly via DOM ref without per-frame React re-render
      if (zoomLevelRef.current > 100) {
        if (Math.abs(diffX) > 4 || Math.abs(diffY) > 4) {
          isSwiping.current = true;
          const deltaX = clientX - lastPanStart.current.x;
          const deltaY = clientY - lastPanStart.current.y;
          const vpW = typeof window !== 'undefined' ? window.innerWidth : 390;
          const vpH = typeof window !== 'undefined' ? window.innerHeight : 844;
          const maxPanX = (vpW * (zoomLevelRef.current / 100 - 1)) / 1.5;
          const maxPanY = (vpH * (zoomLevelRef.current / 100 - 1)) / 1.5;

          const newX = Math.min(Math.max(-maxPanX, panStartOffset.current.x + deltaX), maxPanX);
          const newY = Math.min(Math.max(-maxPanY, panStartOffset.current.y + deltaY), maxPanY);
          panOffsetRef.current = { x: newX, y: newY };

          if (zoomWrapperRef.current) {
            zoomWrapperRef.current.style.transition = 'none';
            zoomWrapperRef.current.style.transform = `translate3d(${newX}px, ${newY}px, 0px) scale(${zoomLevelRef.current / 100})`;
          }
        }
        return;
      }

      // When normal zoom (100%): 1:1 GPU drag on paginated track
      if (book.format !== 'epub' && effectiveReadingMode !== 'vertical' && isDraggingRef.current) {
        const nextAxis = lockGestureAxis(diffX, diffY, gestureAxisRef.current);
        gestureAxisRef.current = nextAxis;

        if (nextAxis === 'horizontal') {
          isSwiping.current = true;
          const viewportWidth = getViewportWidth();
          const damped = computeRubberBandOffset(
            diffX,
            currentPageRef.current,
            safeTotalPages,
            effectiveReadingMode,
            viewportWidth
          );
          const nextOffset = dragBaseOffsetRef.current + damped;

          if (rafId.current) cancelAnimationFrame(rafId.current);
          rafId.current = requestAnimationFrame(() => {
            rafId.current = null;
            applyTrackTransform(nextOffset, 'none');
          });
        }
      } else if (Math.abs(diffX) > 15 || Math.abs(diffY) > 15) {
        isSwiping.current = true;
      }
    }
  };

  const finishTouchInteraction = (e: React.TouchEvent, isCancelled: boolean) => {
    // Always cancel pending rAF so it can never overwrite release transform
    if (rafId.current) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
    }

    isDraggingRef.current = false;
    lastTouchEndTimeRef.current = Date.now();

    if (showTapHint || showControlsModal || showBookmarksModal) return;

    // Handle transition from 2-finger pinch to 1-finger pan or release
    if (isPinching.current) {
      if (e.touches.length === 1 && !isCancelled) {
        isPinching.current = false;
        initialPinchDist.current = 0;
        if (zoomLevelRef.current < 115) {
          resetZoom();
        } else {
          // Re-sync pan baseline to the remaining finger to avoid pan jump
          const rem = e.touches[0];
          touchStartX.current = rem.clientX;
          touchStartY.current = rem.clientY;
          lastPanStart.current = { x: rem.clientX, y: rem.clientY };
          panStartOffset.current = { ...panOffsetRef.current };
          isPanningRef.current = true;
        }
        return;
      }

      if (e.touches.length < 2) {
        isPinching.current = false;
        initialPinchDist.current = 0;
        if (zoomLevelRef.current < 115) {
          resetZoom();
        }
      }
      return;
    }

    const target = e.target as HTMLElement;
    if (target.closest('.hud-element')) {
      if (book.format !== 'epub' && effectiveReadingMode !== 'vertical') {
        applyTrackTransform(0, 'none');
      }
      return;
    }

    if (isCancelled) {
      isPanningRef.current = false;
      isSwiping.current = false;
      gestureAxisRef.current = 'none';
      if (book.format !== 'epub' && effectiveReadingMode !== 'vertical') {
        applyTrackTransform(
          0,
          prefersReducedMotion() ? 'none' : 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)'
        );
      }
      return;
    }

    if (e.changedTouches.length === 1) {
      const endX = e.changedTouches[0].clientX;
      const endY = e.changedTouches[0].clientY;
      const deltaX = endX - touchStartX.current;
      const deltaY = endY - touchStartY.current;
      const elapsed = Math.max(1, Date.now() - touchStartTime.current);
      const moveDist = Math.hypot(deltaX, deltaY);
      const now = Date.now();
      const viewportWidth = getViewportWidth();
      const rectLeft = containerRef.current?.getBoundingClientRect().left ?? 0;
      const relativeX = (endX - rectLeft) / Math.max(1, viewportWidth);

      // Commit zoom pan offset once at gesture end
      if (zoomLevelRef.current > 100 && isSwiping.current) {
        isPanningRef.current = false;
        setPanOffset(panOffsetRef.current);
        setTimeout(() => {
          isSwiping.current = false;
        }, 60);
        return;
      }
      isPanningRef.current = false;

      // Tap handling (zero collision between rapid lateral page turns & center double-tap zoom)
      if (moveDist < 12 && elapsed < 280 && gestureAxisRef.current !== 'horizontal') {
        const isCenterTap =
          zoomLevelRef.current > 100 ||
          effectiveReadingMode === 'vertical' ||
          book.format === 'epub' ||
          (relativeX > 0.3 && relativeX < 0.7);

        if (!isCenterTap) {
          // Lateral tap: never delay or trigger zoom, even on rapid double/triple taps
          lastTapTime.current = 0;
          if (centerTapTimerRef.current) {
            clearTimeout(centerTapTimerRef.current);
            centerTapTimerRef.current = null;
          }

          const action = resolveTapAction({
            relativeX,
            readingMode: effectiveReadingMode,
            invertTapZones: Boolean(settings.invertTapZones),
            zoomLevel: zoomLevelRef.current,
            currentPage: currentPageRef.current,
            totalPages: safeTotalPages,
            isDoubleTap: false,
          });

          if (action.type === 'turn-page' && action.targetPage !== undefined) {
            commitPageChange(action.targetPage, {
              animate: true,
              liveTrackX: currentDragOffsetRef.current,
            });
          } else {
            applyTrackTransform(
              0,
              prefersReducedMotion() ? 'none' : 'transform 150ms cubic-bezier(0.22, 1, 0.36, 1)'
            );
          }
          return;
        }

        // Center zone (or zoomed / vertical / epub): double-tap zooms, single-tap toggles HUD
        const isDoubleTap = now - lastTapTime.current < 260;
        if (isDoubleTap) {
          lastTapTime.current = 0;
          if (centerTapTimerRef.current) {
            clearTimeout(centerTapTimerRef.current);
            centerTapTimerRef.current = null;
          }

          if (book.format !== 'epub') {
            if (zoomLevelRef.current > 100) {
              resetZoom();
            } else {
              zoomLevelRef.current = 200;
              setZoomLevel(200);
              const zero = { x: 0, y: 0 };
              panOffsetRef.current = zero;
              setPanOffset(zero);
            }
          } else {
            setShowHUD((prev) => !prev);
          }
          return;
        }

        lastTapTime.current = now;
        if (centerTapTimerRef.current) {
          clearTimeout(centerTapTimerRef.current);
        }
        if (book.format === 'epub') {
          setShowHUD((prev) => !prev);
        } else {
          centerTapTimerRef.current = setTimeout(() => {
            centerTapTimerRef.current = null;
            setShowHUD((prev) => !prev);
          }, 220);
        }
        return;
      }

      // Swipe evaluation for paginated modes
      if (book.format !== 'epub' && effectiveReadingMode !== 'vertical') {
        const decision = evaluateSwipeRelease({
          deltaX,
          deltaY,
          elapsedMs: elapsed,
          viewportWidth,
          currentPage: currentPageRef.current,
          totalPages: safeTotalPages,
          readingMode: effectiveReadingMode,
          axis: gestureAxisRef.current,
          reducedMotion: prefersReducedMotion(),
        });

        gestureAxisRef.current = 'none';

        if (decision.shouldTurn) {
          const releaseVelocity = deltaX / elapsed;
          commitPageChange(decision.targetPage, {
            animate: true,
            liveTrackX: currentDragOffsetRef.current,
            releaseVelocity,
          });
          isSwiping.current = false;
          return;
        }

        applyTrackTransform(
          0,
          decision.durationMs === 0
            ? 'none'
            : `transform ${decision.durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`
        );
      } else if (book.format === 'epub' && Math.abs(deltaX) > 45 && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) {
        const deltaPage =
          effectiveReadingMode === 'rtl' ? (deltaX > 0 ? 1 : -1) : deltaX < 0 ? 1 : -1;
        commitPageChange(currentPageRef.current + deltaPage);
      }

      gestureAxisRef.current = 'none';
      setTimeout(() => {
        isSwiping.current = false;
      }, 60);
    } else if (book.format !== 'epub' && effectiveReadingMode !== 'vertical') {
      applyTrackTransform(0, 'none');
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => finishTouchInteraction(e, false);
  const handleTouchCancel = (e: React.TouchEvent) => finishTouchInteraction(e, true);

  const handleThemeSelect = (newTheme: ReaderTheme) => {
    setTheme(newTheme);
    onUpdateSettings({ defaultTheme: newTheme });
  };

  const toggleEyeComfort = () => {
    const nextState = !eyeComfort;
    setEyeComfort(nextState);
    onUpdateSettings({ eyeComfortFilter: nextState });
    setFilterToast(
      nextState
        ? 'Filtro protector activado (Luz cálida)'
        : 'Filtro protector desactivado'
    );
    if (filterToastTimerRef.current) clearTimeout(filterToastTimerRef.current);
    filterToastTimerRef.current = setTimeout(() => {
      setFilterToast(null);
    }, 2200);
  };

  // Mouse click tap handler for desktop (ignores synthetic clicks after touch)
  const handleTapZone = (e: React.MouseEvent<HTMLDivElement>) => {
    if (showTapHint || showControlsModal || showBookmarksModal) return;

    const target = e.target as HTMLElement;
    if (target.closest('.hud-element')) return;

    if (shouldIgnoreSyntheticClick(lastTouchEndTimeRef.current, Date.now())) {
      return;
    }

    if (isSwiping.current) return;

    const viewportWidth = getViewportWidth();
    const rectLeft = containerRef.current?.getBoundingClientRect().left ?? 0;
    const relativeX = (e.clientX - rectLeft) / Math.max(1, viewportWidth);

    const action = resolveTapAction({
      relativeX,
      readingMode: effectiveReadingMode,
      invertTapZones: Boolean(settings.invertTapZones),
      zoomLevel: zoomLevelRef.current,
      currentPage: currentPageRef.current,
      totalPages: safeTotalPages,
      isDoubleTap: false,
    });

    if (action.type === 'toggle-hud') {
      setShowHUD((prev) => !prev);
    } else if (action.type === 'turn-page' && action.targetPage !== undefined) {
      commitPageChange(action.targetPage, { animate: true });
    }
  };

  // Keyboard navigation respecting modals and inputs
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (showControlsModal || showBookmarksModal || showTapHint) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (showControlsModal) setShowControlsModal(false);
          else if (showBookmarksModal) setShowBookmarksModal(false);
          else if (showTapHint) setShowTapHint(false);
        }
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        const delta = effectiveReadingMode === 'rtl' ? -1 : 1;
        commitPageChange(currentPageRef.current + delta, {
          animate: book.format !== 'epub' && effectiveReadingMode !== 'vertical',
        });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const delta = effectiveReadingMode === 'rtl' ? 1 : -1;
        commitPageChange(currentPageRef.current + delta, {
          animate: book.format !== 'epub' && effectiveReadingMode !== 'vertical',
        });
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (zoomLevelRef.current > 100) {
          resetZoom();
        } else {
          onClose();
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        setShowHUD((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    effectiveReadingMode,
    book.format,
    showControlsModal,
    showBookmarksModal,
    showTapHint,
    commitPageChange,
    resetZoom,
    onClose,
  ]);

  // Text content for EPUB/TXT
  const currentChapterText =
    book.textContent && book.textContent.length > 0
      ? book.textContent[(currentPage - 1) % book.textContent.length]
      : `Página ${currentPage} de ${book.title}. El contenido de este formato se adapta dinámicamente al tamaño de pantalla móvil, permitiendo una lectura cómoda con reflow de texto y sin cansar la vista.`;

  // Visible pages for the interactive 3-panel sliding carousel
  const visiblePages = useMemo(
    () => getVisiblePages(currentPage, safeTotalPages, effectiveReadingMode),
    [currentPage, safeTotalPages, effectiveReadingMode]
  );

  const verticalPageNumbers = useMemo(
    () => Array.from({ length: safeTotalPages }, (_, idx) => idx + 1),
    [safeTotalPages]
  );

  const progressPercent = Math.min(
    100,
    Math.max(0, Math.round((currentPage / safeTotalPages) * 100))
  );

  return (
    <div
      onClick={handleTapZone}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      data-theme={theme}
      style={{
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-primary)',
      }}
      className="fixed inset-0 z-50 flex flex-col select-none overflow-hidden transition-colors duration-200"
    >
      {/* EYE COMFORT BLUE LIGHT WARM FILTER OVERLAY (mounted only when active) */}
      {eyeComfort && (
        <div
          className="pointer-events-none fixed inset-0 z-20 transition-opacity duration-300 ease-in-out"
          style={{
            opacity: 1,
            backgroundColor: `rgba(245, 158, 11, ${eyeComfortWarmth * 0.006})`,
            backdropFilter: `sepia(${eyeComfortWarmth * 1.3}%) brightness(${100 - eyeComfortWarmth * 0.25}%)`,
            mixBlendMode: 'multiply',
          }}
        />
      )}

      {/* Toast Alert for Filter Toggle */}
      {filterToast && (
        <div className="hud-element absolute top-16 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 border border-amber-500/50 text-amber-300 text-xs px-3.5 py-1.5 rounded-full shadow-2xl backdrop-blur-md flex items-center gap-2 animate-fade-in pointer-events-none">
          <Eye size={14} className="text-amber-400" />
          <span className="font-semibold">{filterToast}</span>
        </div>
      )}

      {/* Toast Alert for Bookmark Toggle */}
      {bookmarkToast && (
        <div className="hud-element absolute top-16 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 border border-amber-500/50 text-amber-300 text-xs px-3.5 py-1.5 rounded-full shadow-2xl backdrop-blur-md flex items-center gap-2 animate-fade-in pointer-events-none">
          <Bookmark size={14} className="fill-amber-400 text-amber-400" />
          <span className="font-semibold">{bookmarkToast}</span>
        </div>
      )}

      {/* Toast Alert for Left-Handed Mode Toggle */}
      {leftHandedToast && (
        <div className="hud-element absolute top-16 left-1/2 -translate-x-1/2 z-50 bg-stone-900/95 border border-[var(--accent)] text-[var(--accent)] text-xs px-3.5 py-1.5 rounded-full shadow-2xl backdrop-blur-md flex items-center gap-2 animate-fade-in pointer-events-none">
          <span className="font-medium">{leftHandedToast}</span>
        </div>
      )}

      {/* Floating Zoom Indicator (Double-tap active) */}
      {zoomLevel > 100 && (
        <div
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
          className="hud-element absolute bottom-24 left-1/2 -translate-x-1/2 z-40 backdrop-blur-md border text-xs px-3.5 py-1.5 rounded-full shadow-2xl flex items-center gap-2 animate-modal-pop"
        >
          <span className="font-bold text-[var(--accent)]">Zoom {zoomLevel}%</span>
          <span style={{ color: 'var(--text-muted)' }} className="text-[10px]">• 2 toques para restaurar</span>
          <button
            onClick={(e) => {
              e.stopPropagation();
              resetZoom();
            }}
            className="w-5 h-5 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-xs ml-0.5 active:scale-90"
            title="Restablecer zoom normal"
          >
            <RotateCcw size={11} />
          </button>
        </div>
      )}

      {/* Tap hint overlay for first-time orientation */}
      {showTapHint && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setShowTapHint(false);
          }}
          className="hud-element absolute inset-0 z-50 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center animate-fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            className="max-w-xs border p-5 rounded-3xl shadow-2xl space-y-4"
          >
            <div
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--accent)',
              }}
              className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto"
            >
              <Info size={24} />
            </div>
            <div className="space-y-1">
              <h4 className="text-base font-medium" style={{ fontFamily: 'var(--font-serif)' }}>
                {effectiveReadingMode === 'rtl' ? 'Modo Manga (Derecha a Izquierda)' : 'Controles de Lectura'}
              </h4>
              {settings.invertTapZones && (
                <div className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/30">
                  Modo para zurdos activo
                </div>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-[11px] py-2">
              <div
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="p-2 rounded-xl border"
              >
                <p style={{ color: 'var(--accent)' }} className="font-bold">
                  {(effectiveReadingMode === 'rtl' ? !settings.invertTapZones : settings.invertTapZones)
                    ? 'Avanzar ➔'
                    : '◀ Atrás'}
                </p>
                <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                  Toque Izquierdo
                </p>
              </div>
              <div
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="p-2 rounded-xl border"
              >
                <p style={{ color: 'var(--accent)' }} className="font-bold">
                  Menú ≡
                </p>
                <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                  Toque Central
                </p>
              </div>
              <div
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="p-2 rounded-xl border"
              >
                <p style={{ color: 'var(--accent)' }} className="font-bold">
                  {(effectiveReadingMode === 'rtl' ? !settings.invertTapZones : settings.invertTapZones)
                    ? '◀ Atrás'
                    : 'Avanzar ➔'}
                </p>
                <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                  Toque Derecho
                </p>
              </div>
            </div>
            <button
              onClick={() => setShowTapHint(false)}
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-text)',
              }}
              className="w-full py-2.5 font-bold text-xs rounded-xl shadow-md transition active:scale-95"
            >
              ¡Entendido, Comenzar a Leer!
            </button>
          </div>
        </div>
      )}

      {/* TOP HUD BAR */}
      <div
        style={{
          backgroundColor: 'var(--nav-bg)',
          borderColor: 'var(--border-subtle)',
          paddingTop: 'max(2rem, calc(env(safe-area-inset-top, 0px) + 0.625rem))',
        }}
        className={`hud-element absolute top-0 left-0 right-0 z-40 backdrop-blur-xl border-b px-3.5 pb-2.5 flex items-center justify-between gap-2 transition-transform duration-300 ${
          showHUD ? 'translate-y-0' : '-translate-y-full'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <button
            onClick={onClose}
            aria-label="Volver a la biblioteca"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition active:scale-90 flex-shrink-0"
          >
            <ArrowLeft size={17} />
          </button>
          <div className="min-w-0 flex-1">
            <h2 style={{ color: 'var(--text-primary)' }} className="text-xs sm:text-sm font-bold truncate">
              {book.title}
            </h2>
            <p style={{ color: 'var(--text-muted)' }} className="text-[10px] truncate">
              {book.format.toUpperCase()} • {book.author}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          {/* Eye Comfort Filter: Compact round icon button */}
          <button
            onClick={toggleEyeComfort}
            aria-label="Activar o desactivar filtro protector de vista"
            style={
              eyeComfort
                ? {
                    backgroundColor: 'rgba(245, 158, 11, 0.22)',
                    borderColor: '#f59e0b',
                    color: '#fbbf24',
                    boxShadow: '0 0 10px rgba(245, 158, 11, 0.35)',
                  }
                : {
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }
            }
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition active:scale-90 shadow-sm"
            title={eyeComfort ? 'Filtro protector activo (Luz cálida)' : 'Activar filtro protector'}
          >
            <Eye
              size={15}
              className={eyeComfort ? 'stroke-[2.2] text-amber-400' : ''}
            />
          </button>

          {/* Bookmark Button: Compact round icon button */}
          <button
            onClick={handleToggleBookmark}
            aria-label={isCurrentPageBookmarked ? 'Quitar marcador' : 'Guardar marcador de página'}
            style={
              isCurrentPageBookmarked
                ? {
                    backgroundColor: 'rgba(234, 179, 8, 0.22)',
                    borderColor: '#eab308',
                    color: '#facc15',
                  }
                : {
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }
            }
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition active:scale-90 shadow-sm"
            title={isCurrentPageBookmarked ? 'Página marcada' : 'Marcar página actual'}
          >
            <Bookmark
              size={15}
              className={isCurrentPageBookmarked ? 'fill-amber-400 text-amber-400' : ''}
            />
          </button>

          {/* Reader Settings / Options Button */}
          <button
            onClick={() => setShowControlsModal(true)}
            aria-label="Ajustes de visualización y opciones"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center transition active:scale-90 shadow-sm"
            title="Ajustes de lectura"
          >
            <Settings2 size={15} />
          </button>
        </div>
      </div>

      {/* READING VIEWPORT CANVAS */}
      <div
        ref={book.format === 'epub' ? epubScrollRef : undefined}
        className={`flex-1 flex items-center justify-center relative w-full h-full ${
          book.format === 'epub' ? 'overflow-y-auto no-scrollbar items-start' : 'overflow-hidden'
        }`}
      >
        {/* TEXT BOOK / EPUB MODE */}
        {book.format === 'epub' && (
          <div
            className="w-full max-w-2xl px-6 py-20 min-h-full flex flex-col justify-between"
            style={{
              fontSize: `${fontSize}px`,
              fontFamily:
                fontFamily === 'serif'
                  ? 'var(--font-serif)'
                  : fontFamily === 'mono'
                  ? 'monospace'
                  : 'var(--font-sans)',
              lineHeight: '1.75',
              color: 'var(--text-primary)',
            }}
          >
            <div className="space-y-4">
              {currentChapterText.split('\n\n').map((paragraph, idx) => (
                <p key={idx} className="text-justify leading-relaxed indent-4">
                  {paragraph}
                </p>
              ))}
            </div>

            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="mt-12 pt-4 border-t flex items-center justify-between text-xs opacity-60"
            >
              <span>{book.title}</span>
              <span>Pág. {currentPage} de {safeTotalPages}</span>
            </div>
          </div>
        )}

        {/* WEBTOON / VERTICAL CONTINUOUS SCROLL MODE (only for visual formats) */}
        {book.format !== 'epub' && effectiveReadingMode === 'vertical' && (
          <div
            ref={verticalScrollRef}
            className="w-full h-full overflow-y-auto no-scrollbar flex flex-col items-center"
          >
            <div
              ref={zoomWrapperRef}
              className="w-full max-w-lg py-16 flex flex-col items-center"
              style={{
                transform:
                  zoomLevel > 100
                    ? `translate3d(${panOffset.x}px, ${panOffset.y}px, 0px) scale(${zoomLevel / 100})`
                    : 'none',
                transformOrigin: 'center top',
              }}
            >
              {verticalPageNumbers.map((pageNum) => {
                const url = getPageUrl(pageNum);
                return (
                  <div
                    key={pageNum}
                    data-page={pageNum}
                    ref={(el) => {
                      if (el) {
                        verticalPageRefs.current.set(pageNum, el);
                      } else {
                        verticalPageRefs.current.delete(pageNum);
                      }
                    }}
                    className="w-full flex items-center justify-center"
                  >
                    {url ? (
                      <img
                        src={url}
                        alt={`Panel ${pageNum}`}
                        draggable={false}
                        decoding="async"
                        className="w-full object-contain block shadow-lg"
                      />
                    ) : (
                      <div className="w-full min-h-[70vh] bg-stone-900/40 border-y border-white/5 flex flex-col items-center justify-center gap-2 text-stone-500">
                        <div className="w-6 h-6 border-2 border-stone-700 border-t-[var(--accent)] rounded-full animate-spin" />
                        <span className="text-xs font-medium">Página {pageNum}</span>
                      </div>
                    )}
                  </div>
                );
              })}
              <div className="py-8 text-center text-xs opacity-60">
                Fin del documento ({safeTotalPages} págs.)
              </div>
            </div>
          </div>
        )}

        {/* MANGA / COMIC / PDF / WEBTOON INTERACTIVE 3-PANEL GPU SLIDING CAROUSEL */}
        {book.format !== 'epub' && effectiveReadingMode !== 'vertical' && (
          <div
            ref={containerRef}
            className="relative w-full h-full flex items-center justify-center select-none touch-none overflow-hidden"
            style={{ touchAction: 'none' }}
          >
            <div
              ref={trackRef}
              className="absolute inset-0"
              style={{
                willChange: 'transform',
                transform: 'translate3d(0px, 0px, 0px)',
              }}
            >
              {visiblePages.map((pageNum: number) => {
                const url = getPageUrl(pageNum);
                const slotPercent = getPanelSlotPercent(
                  pageNum,
                  currentPage,
                  effectiveReadingMode
                );
                const isCurrent = pageNum === currentPage;

                return (
                  <div
                    key={pageNum}
                    className="absolute inset-0 flex items-center justify-center pointer-events-none select-none"
                    style={{
                      transform: `translate3d(${slotPercent}%, 0px, 0px)`,
                    }}
                  >
                    {isCurrent ? (
                      <div
                        ref={zoomWrapperRef}
                        className="w-full h-full flex items-center justify-center"
                        style={{
                          transform:
                            zoomLevel > 100
                              ? `translate3d(${panOffset.x}px, ${panOffset.y}px, 0px) scale(${zoomLevel / 100})`
                              : 'none',
                          transition: isPanningRef.current ? 'none' : 'transform 160ms ease-out',
                          willChange: zoomLevel > 100 ? 'transform' : 'auto',
                        }}
                      >
                        {url ? (
                          <img
                            src={url}
                            alt={`Página ${pageNum}`}
                            draggable={false}
                            loading="eager"
                            decoding="async"
                            className="max-h-full max-w-full p-2 sm:p-4 object-contain rounded-lg shadow-2xl select-none"
                          />
                        ) : (
                          <div className="w-full h-full max-w-lg max-h-[85vh] m-4 rounded-xl bg-stone-900/40 border border-white/5 flex flex-col items-center justify-center gap-2 text-stone-500 shadow-xl">
                            <div className="w-7 h-7 border-2 border-stone-700 border-t-[var(--accent)] rounded-full animate-spin" />
                            <span className="text-xs font-medium">Página {pageNum}</span>
                          </div>
                        )}
                      </div>
                    ) : url ? (
                      <img
                        src={url}
                        alt={`Página ${pageNum}`}
                        draggable={false}
                        loading="eager"
                        decoding="async"
                        className="max-h-full max-w-full p-2 sm:p-4 object-contain rounded-lg shadow-2xl select-none"
                      />
                    ) : (
                      <div className="w-full h-full max-w-lg max-h-[85vh] m-4 rounded-xl bg-stone-900/40 border border-white/5 flex flex-col items-center justify-center gap-2 text-stone-500 shadow-xl">
                        <div className="w-7 h-7 border-2 border-stone-700 border-t-[var(--accent)] rounded-full animate-spin" />
                        <span className="text-xs font-medium">Página {pageNum}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Discreet page indicator in reading corner */}
            <div
              className={`absolute bottom-4 ${
                settings.invertTapZones ? 'left-4' : 'right-4'
              } bg-black/60 backdrop-blur-md text-white text-[10px] font-semibold px-2 py-1 rounded-md border border-white/10 pointer-events-none z-20`}
            >
              {currentPage} / {safeTotalPages}
            </div>
          </div>
        )}
      </div>

      {/* BOTTOM HUD CONTROLS */}
      <div
        style={{
          backgroundColor: 'var(--nav-bg)',
          borderColor: 'var(--border-subtle)',
          paddingBottom: 'max(0.85rem, calc(env(safe-area-inset-bottom, 0px) + 0.5rem))',
        }}
        className={`hud-element absolute bottom-0 left-0 right-0 z-40 backdrop-blur-xl border-t px-5 pt-3 space-y-2.5 transition-transform duration-300 ${
          showHUD ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        {/* Slider & Page Jump (Inverted for Manga RTL) */}
        <div className="flex items-center gap-3">
          {effectiveReadingMode === 'rtl' ? (
            <button
              onClick={() => commitPageChange(currentPage + 1, { animate: true })}
              disabled={currentPage >= safeTotalPages}
              style={{ color: 'var(--text-secondary)' }}
              className="p-1 rounded hover:opacity-100 disabled:opacity-30 disabled:pointer-events-none transition active:scale-90"
              title="Avanzar (Manga RTL)"
            >
              <ChevronLeft size={20} />
            </button>
          ) : (
            <button
              onClick={() => commitPageChange(currentPage - 1, { animate: true })}
              disabled={currentPage <= 1}
              style={{ color: 'var(--text-secondary)' }}
              className="p-1 rounded hover:opacity-100 disabled:opacity-30 disabled:pointer-events-none transition active:scale-90"
              title="Página anterior"
            >
              <ChevronLeft size={20} />
            </button>
          )}

          <div className="flex-1 relative flex items-center">
            <input
              type="range"
              dir={effectiveReadingMode === 'rtl' ? 'rtl' : 'ltr'}
              min={1}
              max={safeTotalPages}
              value={currentPage}
              onChange={(e) => commitPageChange(Number(e.target.value), { animate: false })}
              style={{
                accentColor: 'var(--accent)',
                direction: effectiveReadingMode === 'rtl' ? 'rtl' : 'ltr',
              }}
              className="w-full h-1.5 rounded-lg cursor-pointer bg-slate-700/40"
            />
          </div>

          {effectiveReadingMode === 'rtl' ? (
            <button
              onClick={() => commitPageChange(currentPage - 1, { animate: true })}
              disabled={currentPage <= 1}
              style={{ color: 'var(--text-secondary)' }}
              className="p-1 rounded hover:opacity-100 disabled:opacity-30 disabled:pointer-events-none transition active:scale-90"
              title="Retroceder (Manga RTL)"
            >
              <ChevronRight size={20} />
            </button>
          ) : (
            <button
              onClick={() => commitPageChange(currentPage + 1, { animate: true })}
              disabled={currentPage >= safeTotalPages}
              style={{ color: 'var(--text-secondary)' }}
              className="p-1 rounded hover:opacity-100 disabled:opacity-30 disabled:pointer-events-none transition active:scale-90"
              title="Página siguiente"
            >
              <ChevronRight size={20} />
            </button>
          )}
        </div>

        {/* Bottom Status bar & Quick Thumb Controls (Inverted for Left-Handed Mode) */}
        <div className={`flex items-center justify-between text-xs pt-0.5 ${settings.invertTapZones ? 'flex-row-reverse' : ''}`}>
          {/* Progress / Page Counter */}
          <div className="flex items-center gap-1.5">
            <span style={{ color: 'var(--text-primary)' }} className="font-semibold text-xs">
              {currentPage}/{safeTotalPages}
            </span>
            <span style={{ color: 'var(--text-muted)' }}>•</span>
            <span style={{ color: 'var(--accent)' }} className="text-[11px] font-bold">
              {progressPercent}%
            </span>
          </div>

          {/* Thumb Controls: Reading Direction Pill + Bookmarks Drawer Pill + Zoom */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                const nextMode: ReadingMode =
                  book.format === 'epub'
                    ? effectiveReadingMode === 'rtl'
                      ? 'ltr'
                      : 'rtl'
                    : effectiveReadingMode === 'rtl'
                    ? 'ltr'
                    : effectiveReadingMode === 'ltr'
                    ? 'vertical'
                    : 'rtl';
                handleReadingModeChange(nextMode);
              }}
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="flex items-center gap-1 px-2 py-1 rounded-lg border font-bold text-[10px] transition active:scale-95 shadow-sm"
              title="Alternar sentido de lectura"
            >
              {effectiveReadingMode === 'rtl' ? (
                <>
                  <ArrowLeftRight size={11} style={{ color: 'var(--accent)' }} />
                  <span>RTL</span>
                </>
              ) : effectiveReadingMode === 'vertical' ? (
                <>
                  <ArrowDown size={11} style={{ color: 'var(--accent)' }} />
                  <span>Scroll</span>
                </>
              ) : (
                <>
                  <ArrowLeftRight size={11} style={{ color: 'var(--accent)' }} />
                  <span>LTR</span>
                </>
              )}
            </button>

            {bookmarks.length > 0 && (
              <button
                onClick={() => setShowBookmarksModal(true)}
                aria-label="Ver marcadores guardados"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
                className="h-6 px-2 rounded-lg border flex items-center gap-1 font-bold text-[10px] transition active:scale-95 shadow-sm"
                title="Ver lista de marcadores guardados"
              >
                <Bookmark size={11} className="fill-amber-400 text-amber-400" />
                <span>{bookmarks.length}</span>
              </button>
            )}

            {book.format !== 'epub' && (
              <div
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
                className="flex items-center gap-0.5 border rounded-lg px-1.5 py-0.5"
              >
                <button
                  onClick={() =>
                    setZoomLevel((z) => {
                      const next = Math.max(100, z - 25);
                      zoomLevelRef.current = next;
                      if (next === 100) {
                        const zero = { x: 0, y: 0 };
                        panOffsetRef.current = zero;
                        setPanOffset(zero);
                      }
                      return next;
                    })
                  }
                  className="p-0.5 hover:opacity-100"
                >
                  <ZoomOut size={12} />
                </button>
                <span className="text-[10px] font-mono px-0.5">{zoomLevel}%</span>
                <button
                  onClick={() =>
                    setZoomLevel((z) => {
                      const next = Math.min(300, z + 25);
                      zoomLevelRef.current = next;
                      return next;
                    })
                  }
                  className="p-0.5 hover:opacity-100"
                >
                  <ZoomIn size={12} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* QUICK SETTINGS MODAL */}
      {showControlsModal && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setShowControlsModal(false);
          }}
          className="hud-element absolute inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            className="w-full max-w-sm border-t sm:border rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl transition-colors"
          >
            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="flex items-center justify-between border-b pb-3"
            >
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Settings2 size={16} style={{ color: 'var(--accent)' }} />
                Ajustes de Lectura
              </h3>
              <button
                onClick={() => setShowControlsModal(false)}
                style={{ color: 'var(--text-muted)' }}
                className="text-xs hover:opacity-100"
              >
                Cerrar
              </button>
            </div>

            {/* Reading Direction */}
            <div className="space-y-1.5">
              <label style={{ color: 'var(--text-secondary)' }} className="text-[11px] font-semibold uppercase tracking-wider">
                Sentido de Lectura
              </label>
              <div className={`grid ${book.format === 'epub' ? 'grid-cols-2' : 'grid-cols-3'} gap-1.5 text-xs`}>
                <button
                  onClick={() => handleReadingModeChange('rtl')}
                  style={
                    effectiveReadingMode === 'rtl'
                      ? {
                          backgroundColor: 'var(--accent)',
                          color: 'var(--accent-text)',
                          borderColor: 'var(--accent)',
                          fontWeight: 'bold',
                        }
                      : {
                          backgroundColor: 'var(--bg-elevated)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }
                  }
                  className="py-2 px-1 rounded-xl border text-center transition shadow-sm"
                >
                  Manga (RTL)
                </button>
                <button
                  onClick={() => handleReadingModeChange('ltr')}
                  style={
                    effectiveReadingMode === 'ltr'
                      ? {
                          backgroundColor: 'var(--accent)',
                          color: 'var(--accent-text)',
                          borderColor: 'var(--accent)',
                          fontWeight: 'bold',
                        }
                      : {
                          backgroundColor: 'var(--bg-elevated)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }
                  }
                  className="py-2 px-1 rounded-xl border text-center transition shadow-sm"
                >
                  Cómic (LTR)
                </button>
                {book.format !== 'epub' && (
                  <button
                    onClick={() => handleReadingModeChange('vertical')}
                    style={
                      effectiveReadingMode === 'vertical'
                        ? {
                            backgroundColor: 'var(--accent)',
                            color: 'var(--accent-text)',
                            borderColor: 'var(--accent)',
                            fontWeight: 'bold',
                          }
                        : {
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }
                    }
                    className="py-2 px-1 rounded-xl border text-center transition shadow-sm"
                  >
                    Webtoon
                  </button>
                )}
              </div>
            </div>

            {/* Eye Comfort Warmth Control inside Modal */}
            <div style={{ borderColor: 'var(--border-subtle)' }} className="space-y-2 pt-2 border-t">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold flex items-center gap-1.5">
                  <Eye size={14} className="text-amber-400" />
                  Filtro Protector de Vista
                </span>
                <button
                  onClick={toggleEyeComfort}
                  style={
                    eyeComfort
                      ? { backgroundColor: '#f59e0b', color: '#000000' }
                      : { backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }
                  }
                  className="px-2.5 py-1 rounded-lg text-[10px] font-bold transition shadow-sm"
                >
                  {eyeComfort ? 'Activado' : 'Desactivado'}
                </button>
              </div>

              {eyeComfort && (
                <div className="space-y-1 pt-1">
                  <div className="flex items-center justify-between text-[10px] opacity-75">
                    <span>Intensidad de luz cálida</span>
                    <span className="font-bold text-amber-400">{eyeComfortWarmth}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={50}
                    value={eyeComfortWarmth}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setEyeComfortWarmth(val);
                      onUpdateSettings({ eyeComfortWarmth: val });
                    }}
                    style={{ accentColor: '#f59e0b' }}
                    className="w-full h-1.5 rounded-lg cursor-pointer bg-slate-700/40"
                  />
                </div>
              )}
            </div>

            {/* Reader Themes */}
            <div className="space-y-1.5 pt-1">
              <label style={{ color: 'var(--text-secondary)' }} className="text-[11px] font-semibold uppercase tracking-wider">
                Tema de Fondo
              </label>
              <div className="grid grid-cols-4 gap-1.5 text-xs">
                {[
                  { id: 'dark' as ReaderTheme, label: 'Sumi', bg: '#151413', text: '#edebe8' },
                  { id: 'amoled' as ReaderTheme, label: 'OLED', bg: '#000000', text: '#ffffff' },
                  { id: 'sepia' as ReaderTheme, label: 'Washi', bg: '#f6f1e7', text: '#2b2621' },
                  { id: 'light' as ReaderTheme, label: 'Lino', bg: '#faf8f5', text: '#151413' },
                ].map((t) => {
                  const isSelected = theme === t.id;
                  return (
                    <button
                      key={t.id}
                      onClick={() => handleThemeSelect(t.id)}
                      style={{
                        backgroundColor: t.bg,
                        color: t.text,
                        borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)',
                      }}
                      className={`py-2 rounded-xl border text-center transition relative ${
                        isSelected ? 'ring-2 ring-[var(--accent)] font-bold scale-105 shadow-md' : 'opacity-80 hover:opacity-100'
                      }`}
                    >
                      {t.label}
                      {isSelected && (
                        <span className="block text-[8px] opacity-70">✓</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Font settings for EPUB */}
            {book.format === 'epub' && (
              <div style={{ borderColor: 'var(--border-subtle)' }} className="space-y-3 pt-2 border-t">
                <div className="flex items-center justify-between">
                  <span style={{ color: 'var(--text-secondary)' }} className="text-xs">
                    Tamaño de Fuente
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        const next = Math.max(14, fontSize - 2);
                        setFontSize(next);
                        onUpdateSettings({ fontSize: next });
                      }}
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                      className="w-7 h-7 border rounded-lg flex items-center justify-center font-bold"
                    >
                      A-
                    </button>
                    <span className="text-xs font-mono w-6 text-center">{fontSize}</span>
                    <button
                      onClick={() => {
                        const next = Math.min(28, fontSize + 2);
                        setFontSize(next);
                        onUpdateSettings({ fontSize: next });
                      }}
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                      className="w-7 h-7 border rounded-lg flex items-center justify-center font-bold"
                    >
                      A+
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <span style={{ color: 'var(--text-secondary)' }} className="text-xs">
                    Tipografía
                  </span>
                  <div className="flex gap-1">
                    <button
                      onClick={() => {
                        setFontFamily('serif');
                        onUpdateSettings({ fontFamily: 'serif' });
                      }}
                      style={
                        fontFamily === 'serif'
                          ? {
                              backgroundColor: 'var(--accent)',
                              color: 'var(--accent-text)',
                              fontWeight: 'bold',
                            }
                          : {
                              backgroundColor: 'var(--bg-elevated)',
                              color: 'var(--text-secondary)',
                            }
                      }
                      className="px-2.5 py-1 rounded-lg text-xs transition"
                    >
                      Serif
                    </button>
                    <button
                      onClick={() => {
                        setFontFamily('sans');
                        onUpdateSettings({ fontFamily: 'sans' });
                      }}
                      style={
                        fontFamily === 'sans'
                          ? {
                              backgroundColor: 'var(--accent)',
                              color: 'var(--accent-text)',
                              fontWeight: 'bold',
                            }
                          : {
                              backgroundColor: 'var(--bg-elevated)',
                              color: 'var(--text-secondary)',
                            }
                      }
                      className="px-2.5 py-1 rounded-lg text-xs transition"
                    >
                      Sans
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Modo para Zurdos (Ergonomía de lectura) */}
            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="flex items-center justify-between border-t pt-3"
            >
              <div>
                <span
                  className="text-xs font-medium flex items-center gap-1.5"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Modo para Zurdos
                </span>
                <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                  {settings.invertTapZones
                    ? 'Activado: Toque izquierdo avanza página'
                    : 'Desactivado: Toque derecho avanza página'}
                </p>
              </div>
              <button
                onClick={() => {
                  const nextState = !settings.invertTapZones;
                  onUpdateSettings({ invertTapZones: nextState });
                  setLeftHandedToast(
                    nextState
                      ? 'Modo zurdos activado: toque izquierdo avanza'
                      : 'Modo para diestros activado'
                  );
                  if (leftHandedToastTimerRef.current) clearTimeout(leftHandedToastTimerRef.current);
                  leftHandedToastTimerRef.current = setTimeout(() => setLeftHandedToast(null), 2400);
                }}
                style={{
                  backgroundColor: settings.invertTapZones
                    ? 'var(--accent)'
                    : 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="w-11 h-6 rounded-full transition-colors relative border shadow-sm"
                aria-label="Alternar modo para zurdos"
                title="Invertir zonas de avance y retroceso para zurdos"
              >
                <div
                  className={`w-4 h-4 rounded-full bg-white transition-transform absolute top-0.5 ${
                    settings.invertTapZones ? 'right-1' : 'left-1'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BOOKMARKS LIST MODAL */}
      {showBookmarksModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setShowBookmarksModal(false)}
            className="hud-element fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overscroll-none select-none animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full max-w-sm border rounded-3xl p-5 shadow-2xl animate-modal-pop max-h-[80vh] flex flex-col space-y-3"
            >
              <div
                style={{ borderColor: 'var(--border-subtle)' }}
                className="flex items-center justify-between border-b pb-3"
              >
                <div className="flex items-center gap-2">
                  <div
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      color: '#facc15',
                    }}
                    className="w-8 h-8 rounded-xl flex items-center justify-center font-bold"
                  >
                    <Bookmark size={16} className="fill-amber-400" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                      Marcadores Guardados
                    </h3>
                    <p style={{ color: 'var(--text-muted)' }} className="text-[11px]">
                      {bookmarks.length} {bookmarks.length === 1 ? 'página guardada' : 'páginas guardadas'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowBookmarksModal(false)}
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                  className="w-7 h-7 rounded-full border flex items-center justify-center hover:opacity-100 transition active:scale-90"
                >
                  <X size={15} />
                </button>
              </div>

              {/* Lista de Marcadores */}
              <div className="flex-1 overflow-y-auto no-scrollbar space-y-2 py-1 pr-0.5">
                {bookmarks.map((bm) => (
                  <div
                    key={bm.id || bm.page}
                    onClick={() => {
                      commitPageChange(bm.page, { animate: false });
                      setShowBookmarksModal(false);
                    }}
                    style={{
                      backgroundColor: bm.page === currentPage ? 'var(--bg-elevated)' : 'var(--bg-input)',
                      borderColor: bm.page === currentPage ? 'var(--accent)' : 'var(--border-subtle)',
                    }}
                    className="p-2.5 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition hover:opacity-95 active:scale-[0.98]"
                  >
                    <div className="flex items-center gap-2.5">
                      <div
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          color: '#facc15',
                        }}
                        className="w-8 h-8 rounded-xl border border-white/5 flex items-center justify-center font-bold text-xs"
                      >
                        {bm.page}
                      </div>
                      <div>
                        <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                          Página {bm.page}
                        </p>
                        <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                          {new Date(bm.createdAt).toLocaleDateString()} • {new Date(bm.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {bm.page === currentPage && (
                        <span className="text-[10px] font-bold text-[var(--accent)] px-2 py-0.5 rounded-md bg-[var(--accent)]/10 border border-[var(--accent)]/30">
                          Actual
                        </span>
                      )}
                      <button
                        onClick={(e) => handleDeleteBookmark(bm.id, e)}
                        className="w-7 h-7 rounded-lg border border-transparent hover:border-red-500/30 text-slate-400 hover:text-red-400 flex items-center justify-center transition active:scale-90"
                        title="Eliminar marcador"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
