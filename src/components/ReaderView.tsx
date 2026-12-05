import React, { useState, useEffect, useRef, useMemo } from 'react';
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
import { db, type ReadingBookmark } from '../db/readerDb';
import {
  cleanupBookResources,
  renderDocumentPage,
} from '../services/documentReader';
import { registerBackHandler, pushNavigationEntry } from '../services/backButtonManager';

interface ReaderViewProps {
  book: Book;
  settings: ReaderSettings;
  onClose: () => void;
  onUpdateProgress: (bookId: string, page: number) => void;
  onUpdateSettings: (newSettings: Partial<ReaderSettings>) => void;
}

export const ReaderView: React.FC<ReaderViewProps> = ({
  book,
  settings,
  onClose,
  onUpdateProgress,
  onUpdateSettings,
}) => {
  const [currentPage, setCurrentPage] = useState<number>(book.currentPage || 1);
  const [readingMode, setReadingMode] = useState<ReadingMode>(book.readingMode);
  const [showHUD, setShowHUD] = useState<boolean>(true);
  const [showControlsModal, setShowControlsModal] = useState<boolean>(false);
  const [theme, setTheme] = useState<ReaderTheme>(
    () => settings.defaultTheme || (localStorage.getItem('lumina_theme') as ReaderTheme) || 'dark'
  );
  const [fontSize, setFontSize] = useState<number>(settings.fontSize || 18);
  const [fontFamily, setFontFamily] = useState<'sans' | 'serif' | 'mono'>('serif');
  const [zoomLevel, setZoomLevel] = useState<number>(100);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showTapHint, setShowTapHint] = useState<boolean>(true);

  // Dynamic on-demand page rendering cache & sliding carousel state
  const containerRef = useRef<HTMLDivElement>(null);
  const pageCacheRef = useRef<Map<number, string>>(new Map());
  const activeLoadsRef = useRef<Set<number>>(new Set());
  const fileDataRef = useRef<Blob | ArrayBuffer | File | null>((book as any).fileData || null);
  const pendingTargetPage = useRef<number | null>(null);
  const transitionTimeoutRef = useRef<any>(null);
  const touchTapHandled = useRef<boolean>(false);
  const rafId = useRef<number | null>(null);

  const [, setCacheVersion] = useState<number>(0);
  const [dragOffset, setDragOffset] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isInstantReset, setIsInstantReset] = useState<boolean>(false);
  const isTransitioning = useRef<boolean>(false);

  // Synchronous page URL lookup from memory cache
  const getPageUrl = (p: number): string | null => {
    if (p < 1 || p > book.totalPages) return null;
    const cached = pageCacheRef.current.get(p);
    if (cached) return cached;
    if (book.pages && book.pages[p - 1]) return book.pages[p - 1];
    if (p === 1 && book.coverUrl) return book.coverUrl;
    return null;
  };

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

  // Touch Gestures: Pinch-to-zoom, Pan, Double-tap, and Fluid Swipe
  const touchStartX = useRef<number>(0);
  const touchStartY = useRef<number>(0);
  const touchStartTime = useRef<number>(0);
  const isSwiping = useRef<boolean>(false);
  const isPinching = useRef<boolean>(false);
  const initialPinchDist = useRef<number>(0);
  const initialPinchZoom = useRef<number>(100);
  const lastTapTime = useRef<number>(0);
  const lastPanStart = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const panStartOffset = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // Load bookmarks for this book from IndexedDB
  useEffect(() => {
    setCurrentPage(book.currentPage || 1);
    setReadingMode(book.readingMode);
    setZoomLevel(100);
    setPanOffset({ x: 0, y: 0 });
    setDragOffset(0);
    db.bookmarks
      .where('bookId')
      .equals(book.id)
      .toArray()
      .then((items) => {
        setBookmarks(items.sort((a, b) => a.page - b.page));
      })
      .catch((err) => console.error('Error loading bookmarks:', err));
  }, [book.id]);

  // Mobile Back Button / Gesture Navigation Handler for Reader
  useEffect(() => {
    pushNavigationEntry();
    const unregister = registerBackHandler(() => {
      // 1. Close quick settings modal if open
      if (showControlsModal) {
        setShowControlsModal(false);
        return true;
      }
      // 2. Close bookmarks list modal if open
      if (showBookmarksModal) {
        setShowBookmarksModal(false);
        return true;
      }
      // 3. Dismiss first-time tap hint overlay if visible
      if (showTapHint) {
        setShowTapHint(false);
        return true;
      }
      // 4. Reset zoom to 100% if zoomed in
      if (zoomLevel > 100) {
        setZoomLevel(100);
        setPanOffset({ x: 0, y: 0 });
        return true;
      }
      // 5. Exit reader and return to previous position
      onClose();
      return true;
    });

    return () => unregister();
  }, [showControlsModal, showBookmarksModal, showTapHint, zoomLevel, onClose]);

  // Pre-seed cache with pre-extracted pages if available
  useEffect(() => {
    if (book.pages && book.pages.length > 0) {
      book.pages.forEach((pgUrl, idx) => {
        if (pgUrl) pageCacheRef.current.set(idx + 1, pgUrl);
      });
      setCacheVersion((v) => v + 1);
    }
  }, [book.pages]);

  // Pre-load fileData once to avoid querying IndexedDB on every page turn
  useEffect(() => {
    let isMounted = true;
    if (!fileDataRef.current) {
      db.books.get(book.id).then((stored) => {
        if (isMounted && stored?.fileData) {
          fileDataRef.current = stored.fileData;
          setCacheVersion((v) => v + 1);
        }
      });
    }
    return () => {
      isMounted = false;
    };
  }, [book.id]);

  // Resilient non-blocking background page preloader (5-page warm window)
  useEffect(() => {
    if (book.format === 'epub') return;

    const fileData = fileDataRef.current || (book as any).fileData;
    if (!fileData) {
      db.books.get(book.id).then((stored) => {
        if (stored?.fileData) {
          fileDataRef.current = stored.fileData;
          setCacheVersion((v) => v + 1);
        }
      });
      return;
    }

    // Preload current, adjacent, and 2-step lookaheads (both advancing and going back)
    const pagesToLoad: number[] = [
      currentPage,
      currentPage + 1,
      currentPage - 1,
      currentPage + 2,
      currentPage - 2,
    ].filter((p) => p >= 1 && p <= book.totalPages);

    pagesToLoad.forEach((p) => {
      if (pageCacheRef.current.has(p) || activeLoadsRef.current.has(p)) return;

      activeLoadsRef.current.add(p);
      renderDocumentPage(
        book.id,
        fileData,
        p,
        book.format === 'pdf' ? 'pdf' : undefined
      )
        .then((url) => {
          activeLoadsRef.current.delete(p);
          if (url) {
            pageCacheRef.current.set(p, url);
            setCacheVersion((v) => v + 1);
          }
        })
        .catch((err) => {
          activeLoadsRef.current.delete(p);
          console.warn(`Error rendering page ${p}:`, err);
        });
    });
  }, [book.id, currentPage, book.format, book.totalPages]);

  // Clean up cached resources when unmounting
  useEffect(() => {
    return () => {
      if (transitionTimeoutRef.current) clearTimeout(transitionTimeoutRef.current);
      if (rafId.current) cancelAnimationFrame(rafId.current);
      activeLoadsRef.current.clear();
      pageCacheRef.current.clear();
      cleanupBookResources(book.id);
    };
  }, [book.id]);

  const handleReadingModeChange = (newMode: ReadingMode) => {
    setReadingMode(newMode);
    db.books.update(book.id, { readingMode: newMode }).catch(console.error);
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
    setTimeout(() => setBookmarkToast(null), 2000);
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

  // Touch Gestures: Pinch-to-zoom, Pan, Double-Tap, and Fluid Swipe
  const handleTouchStart = (e: React.TouchEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('.hud-element')) return;

    // 1. Two-finger Pinch to Zoom
    if (e.touches.length === 2) {
      isPinching.current = true;
      isSwiping.current = false;
      setIsDragging(false);
      setDragOffset(0);

      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      initialPinchDist.current = dist;
      initialPinchZoom.current = zoomLevel;
      return;
    }

    // 2. Single finger Touch Start
    if (e.touches.length === 1) {
      isPinching.current = false;
      touchStartX.current = e.touches[0].clientX;
      touchStartY.current = e.touches[0].clientY;
      touchStartTime.current = Date.now();
      isSwiping.current = false;

      if (zoomLevel > 100) {
        lastPanStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        panStartOffset.current = { ...panOffset };
      } else {
        setIsDragging(true);
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    // 1. PINCH TO ZOOM (2 fingers)
    if (e.touches.length === 2 && isPinching.current && initialPinchDist.current > 0) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const scale = dist / initialPinchDist.current;
      const rawZoom = initialPinchZoom.current * scale;
      const clampedZoom = Math.min(Math.max(100, Math.round(rawZoom)), 350);
      setZoomLevel(clampedZoom);
      if (clampedZoom === 100) {
        setPanOffset({ x: 0, y: 0 });
      }
      return;
    }

    // 2. SINGLE FINGER MOVE
    if (e.touches.length === 1) {
      const clientX = e.touches[0].clientX;
      const clientY = e.touches[0].clientY;
      const diffX = clientX - touchStartX.current;
      const diffY = clientY - touchStartY.current;

      // When zoomed in: PAN THE ZOOMED IMAGE
      if (zoomLevel > 100) {
        if (Math.abs(diffX) > 4 || Math.abs(diffY) > 4) {
          isSwiping.current = true;
          const deltaX = clientX - lastPanStart.current.x;
          const deltaY = clientY - lastPanStart.current.y;
          const maxPanX = (window.innerWidth * (zoomLevel / 100 - 1)) / 1.5;
          const maxPanY = (window.innerHeight * (zoomLevel / 100 - 1)) / 1.5;

          const newX = Math.min(Math.max(-maxPanX, panStartOffset.current.x + deltaX), maxPanX);
          const newY = Math.min(Math.max(-maxPanY, panStartOffset.current.y + deltaY), maxPanY);

          setPanOffset({ x: newX, y: newY });
        }
        return;
      }

      // When normal zoom (100%): SLIDE PAGES IN PAGINATED MODE
      if (readingMode !== 'vertical') {
        if (Math.abs(diffX) > 6) {
          isSwiping.current = true;
          // Dampen edge drag
          const atStart = currentPage <= 1 && (readingMode === 'rtl' ? diffX < 0 : diffX > 0);
          const atEnd = currentPage >= book.totalPages && (readingMode === 'rtl' ? diffX > 0 : diffX < 0);
          const dampFactor = atStart || atEnd ? 0.25 : 1;
          const newOffset = diffX * dampFactor;

          if (rafId.current) cancelAnimationFrame(rafId.current);
          rafId.current = requestAnimationFrame(() => {
            setDragOffset(newOffset);
          });
        }
      } else if (Math.abs(diffX) > 15 || Math.abs(diffY) > 15) {
        isSwiping.current = true;
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    setIsDragging(false);

    if (isPinching.current) {
      if (e.touches.length < 2) {
        isPinching.current = false;
        initialPinchDist.current = 0;
        if (zoomLevel < 115) {
          setZoomLevel(100);
          setPanOffset({ x: 0, y: 0 });
        }
      }
      return;
    }

    const target = e.target as HTMLElement;
    if (target.closest('.hud-element')) {
      setDragOffset(0);
      return;
    }

    if (e.changedTouches.length === 1) {
      const endX = e.changedTouches[0].clientX;
      const endY = e.changedTouches[0].clientY;
      const deltaX = endX - touchStartX.current;
      const deltaY = endY - touchStartY.current;
      const elapsed = Date.now() - touchStartTime.current;
      const moveDist = Math.hypot(deltaX, deltaY);
      const now = Date.now();

      // Double-tap to toggle zoom (100% <-> 200%)
      if (moveDist < 15 && elapsed < 280) {
        if (now - lastTapTime.current < 280) {
          lastTapTime.current = 0;
          touchTapHandled.current = true;
          if (zoomLevel > 100) {
            setZoomLevel(100);
            setPanOffset({ x: 0, y: 0 });
          } else {
            setZoomLevel(200);
            setPanOffset({ x: 0, y: 0 });
          }
          setDragOffset(0);
          return;
        }
        lastTapTime.current = now;
      }

      // If zoomed in: do not turn pages; finish panning
      if (zoomLevel > 100) {
        setTimeout(() => {
          isSwiping.current = false;
        }, 80);
        return;
      }

      // Direct Touch Tap Navigation (Zero latency, no dropped taps)
      if (moveDist < 12 && elapsed < 280) {
        touchTapHandled.current = true;
        setDragOffset(0);
        triggerTapNavigation(endX);
        return;
      }

      // Horizontal swipe to turn pages (responsive threshold with fluid glide)
      if (readingMode !== 'vertical') {
        const isHorizontal = Math.abs(deltaX) > Math.abs(deltaY) * 0.8;
        const isFlick = Math.abs(deltaX) > 22 && elapsed < 320;
        const isSwipe = Math.abs(deltaX) > 38;

        if (isHorizontal && (isFlick || isSwipe)) {
          if (readingMode === 'rtl') {
            // Manga RTL: swiping right advances (brings left panel), swiping left goes back (brings right panel)
            if (deltaX > 0 && currentPage < book.totalPages) {
              animatedPageChange(currentPage + 1, 'right');
              return;
            } else if (deltaX < 0 && currentPage > 1) {
              animatedPageChange(currentPage - 1, 'left');
              return;
            }
          } else {
            // LTR / Comic / PDF: swiping left advances (brings right panel), swiping right goes back (brings left panel)
            if (deltaX < 0 && currentPage < book.totalPages) {
              animatedPageChange(currentPage + 1, 'left');
              return;
            } else if (deltaX > 0 && currentPage > 1) {
              animatedPageChange(currentPage - 1, 'right');
              return;
            }
          }
        }
      }

      setDragOffset(0);
      setTimeout(() => {
        isSwiping.current = false;
      }, 60);
    } else {
      setDragOffset(0);
    }
  };

  // Keep theme in sync with settings
  useEffect(() => {
    if (settings.defaultTheme && settings.defaultTheme !== theme) {
      setTheme(settings.defaultTheme);
    }
  }, [settings.defaultTheme]);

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
    setTimeout(() => {
      setFilterToast(null);
    }, 2200);
  };

  // Sync progress back
  const handlePageChange = (newPage: number) => {
    if (newPage < 1 || newPage > book.totalPages) return;
    setCurrentPage(newPage);
    onUpdateProgress(book.id, newPage);
  };

  // Fast completion helper when user triggers rapid successive page flips
  const completeTransitionImmediately = () => {
    if (transitionTimeoutRef.current) {
      clearTimeout(transitionTimeoutRef.current);
      transitionTimeoutRef.current = null;
    }
    if (pendingTargetPage.current !== null) {
      const target = pendingTargetPage.current;
      pendingTargetPage.current = null;
      setIsInstantReset(true);
      handlePageChange(target);
      setDragOffset(0);
      isTransitioning.current = false;
    }
  };

  // Smooth sliding animation for page changes (both on swipe and tap)
  const animatedPageChange = (targetPage: number, direction: 'left' | 'right') => {
    if (targetPage < 1 || targetPage > book.totalPages) return;

    // If an animation is in-flight, immediately commit it and start next turn without dropped taps
    if (isTransitioning.current) {
      completeTransitionImmediately();
    }

    isTransitioning.current = true;
    pendingTargetPage.current = targetPage;
    setIsDragging(false);

    // Exact viewport width from container ref or window
    const viewportWidth = containerRef.current?.clientWidth || window.innerWidth;

    // direction 'right' = pulling content from the left (incoming left panel)
    // direction 'left' = pulling content from the right (incoming right panel)
    const targetOffset = direction === 'right' ? viewportWidth : -viewportWidth;
    setDragOffset(targetOffset);

    transitionTimeoutRef.current = setTimeout(() => {
      completeTransitionImmediately();
      requestAnimationFrame(() => {
        setIsInstantReset(false);
      });
    }, 220);
  };

  // Unified tap navigation logic
  const triggerTapNavigation = (clickX: number) => {
    if (zoomLevel > 100) {
      setShowHUD((prev) => !prev);
      return;
    }

    const width = window.innerWidth;

    // Center zone (middle 40%) toggles HUD
    if (clickX > width * 0.3 && clickX < width * 0.7) {
      setShowHUD((prev) => !prev);
      return;
    }

    // Left or Right tap
    const isLeft = clickX <= width * 0.3;
    const isRight = clickX >= width * 0.7;
    const isLeftHanded = Boolean(settings.invertTapZones);

    if (readingMode === 'rtl') {
      // Manga mode:
      // Normal: Left = Next (Avanzar, brings left panel), Right = Prev (Atrás, brings right panel)
      // Left-Handed (Invertido): Left = Prev, Right = Next
      if (isLeftHanded) {
        if (isLeft) animatedPageChange(currentPage - 1, 'left');
        if (isRight) animatedPageChange(currentPage + 1, 'right');
      } else {
        if (isLeft) animatedPageChange(currentPage + 1, 'right');
        if (isRight) animatedPageChange(currentPage - 1, 'left');
      }
    } else {
      // Standard LTR mode (Libros, Cómics, PDF):
      // Normal: Left = Prev (Atrás, brings left panel), Right = Next (Avanzar, brings right panel)
      // Left-Handed (Invertido): Left = Next, Right = Prev
      if (isLeftHanded) {
        if (isLeft) animatedPageChange(currentPage + 1, 'left');
        if (isRight) animatedPageChange(currentPage - 1, 'right');
      } else {
        if (isLeft) animatedPageChange(currentPage - 1, 'right');
        if (isRight) animatedPageChange(currentPage + 1, 'left');
      }
    }
  };

  // Mouse click tap handler for desktop
  const handleTapZone = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('.hud-element')) return;

    // If already handled by touchEnd, ignore synthetic mouse click
    if (touchTapHandled.current) {
      touchTapHandled.current = false;
      return;
    }

    if (isSwiping.current) return;

    triggerTapNavigation(e.clientX);
  };

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        readingMode === 'rtl'
          ? handlePageChange(currentPage - 1)
          : handlePageChange(currentPage + 1);
      } else if (e.key === 'ArrowLeft') {
        readingMode === 'rtl'
          ? handlePageChange(currentPage + 1)
          : handlePageChange(currentPage - 1);
      } else if (e.key === 'Escape') {
        onClose();
      } else if (e.key === ' ') {
        setShowHUD((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentPage, readingMode]);

  // Mock text for EPUB/TXT
  const currentChapterText =
    book.textContent && book.textContent.length > 0
      ? book.textContent[(currentPage - 1) % book.textContent.length]
      : `Página ${currentPage} de ${book.title}. El contenido de este formato se adapta dinámicamente al tamaño de pantalla móvil, permitiendo una lectura cómoda con reflow de texto y sin cansar la vista.`;

  // Visible pages for the interactive 3-panel sliding carousel (keyed by page number)
  const visiblePages = useMemo(() => {
    const list: number[] = [];
    if (readingMode === 'rtl') {
      if (currentPage < book.totalPages) list.push(currentPage + 1);
      list.push(currentPage);
      if (currentPage > 1) list.push(currentPage - 1);
    } else {
      if (currentPage > 1) list.push(currentPage - 1);
      list.push(currentPage);
      if (currentPage < book.totalPages) list.push(currentPage + 1);
    }
    return list;
  }, [currentPage, book.totalPages, readingMode]);

  const getPanelTransform = (pageNum: number) => {
    let basePercent = 0;

    if (pageNum !== currentPage) {
      if (readingMode === 'rtl') {
        if (pageNum === currentPage + 1) basePercent = -100;
        else if (pageNum === currentPage - 1) basePercent = 100;
      } else {
        if (pageNum === currentPage - 1) basePercent = -100;
        else if (pageNum === currentPage + 1) basePercent = 100;
      }
    }

    if (pageNum === currentPage) {
      if (zoomLevel > 100) {
        return `translate3d(${panOffset.x}px, ${panOffset.y}px, 0px) scale(${zoomLevel / 100})`;
      }
      return `translate3d(${dragOffset}px, 0px, 0px)`;
    }

    return `translate3d(calc(${basePercent}% + ${dragOffset}px), 0px, 0px)`;
  };

  return (
    <div
      onClick={handleTapZone}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      data-theme={theme}
      style={{
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-primary)',
      }}
      className="fixed inset-0 z-50 flex flex-col select-none overflow-hidden transition-colors duration-200"
    >
      {/* EYE COMFORT BLUE LIGHT WARM FILTER OVERLAY */}
      <div
        className="pointer-events-none fixed inset-0 z-20 transition-all duration-300 ease-in-out"
        style={{
          opacity: eyeComfort ? 1 : 0,
          backgroundColor: `rgba(245, 158, 11, ${eyeComfortWarmth * 0.006})`,
          backdropFilter: eyeComfort
            ? `sepia(${eyeComfortWarmth * 1.3}%) brightness(${100 - eyeComfortWarmth * 0.25}%)`
            : 'none',
          mixBlendMode: 'multiply',
        }}
      />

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
              setZoomLevel(100);
              setPanOffset({ x: 0, y: 0 });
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
          className="absolute inset-0 z-50 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center animate-fade-in"
        >
          <div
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
                {readingMode === 'rtl' ? 'Modo Manga (Derecha a Izquierda)' : 'Controles de Lectura'}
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
                  {(readingMode === 'rtl' ? !settings.invertTapZones : settings.invertTapZones)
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
                  {(readingMode === 'rtl' ? !settings.invertTapZones : settings.invertTapZones)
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
      <div className="flex-1 flex items-center justify-center overflow-auto no-scrollbar relative w-full h-full">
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
              <span>Pág. {currentPage} de {book.totalPages}</span>
            </div>
          </div>
        )}

        {/* WEBTOON VERTICAL SCROLL MODE */}
        {readingMode === 'vertical' && (
          <div className="w-full max-w-lg min-h-full py-16 flex flex-col items-center">
            {book.pages?.map((pgUrl, idx) => (
              <img
                key={idx}
                src={pgUrl}
                alt={`Panel ${idx + 1}`}
                className="w-full object-contain block shadow-lg"
                loading="lazy"
              />
            )) || (
              <img
                src={getPageUrl(1) || book.coverUrl}
                alt="Webtoon panel"
                className="w-full object-contain"
              />
            )}
            <div className="py-8 text-center text-xs opacity-60">
              Fin del capítulo cargado • Desliza hacia arriba para continuar
            </div>
          </div>
        )}

        {/* MANGA / COMIC / PDF INTERACTIVE SLIDING CAROUSEL */}
        {(book.format === 'manga' || book.format === 'comic' || book.format === 'pdf') &&
          readingMode !== 'vertical' && (
            <div
              ref={containerRef}
              className="relative w-full h-full flex items-center justify-center select-none touch-none overflow-hidden"
              style={{ touchAction: 'none' }}
            >
              {visiblePages.map((pageNum: number) => {
                const url = getPageUrl(pageNum);
                const transform = getPanelTransform(pageNum);

                return (
                  <div
                    key={pageNum}
                    className="absolute inset-0 flex items-center justify-center pointer-events-none select-none"
                    style={{
                      transform,
                      transition:
                        isInstantReset || isDragging
                          ? 'none'
                          : 'transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1)',
                      willChange: 'transform',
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
                );
              })}

              {/* Discreet page indicator in reading corner */}
              <div
                className={`absolute bottom-4 ${
                  settings.invertTapZones ? 'left-4' : 'right-4'
                } bg-black/60 backdrop-blur-md text-white text-[10px] font-semibold px-2 py-1 rounded-md border border-white/10 pointer-events-none z-20`}
              >
                {currentPage} / {book.totalPages}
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
          {readingMode === 'rtl' ? (
            /* RTL: Left button advances to Next Page */
            <button
              onClick={() => animatedPageChange(currentPage + 1, 'right')}
              disabled={currentPage >= book.totalPages}
              style={{ color: 'var(--text-secondary)' }}
              className="p-1 rounded hover:opacity-100 disabled:opacity-30 disabled:pointer-events-none transition active:scale-90"
              title="Avanzar (Manga RTL)"
            >
              <ChevronLeft size={20} />
            </button>
          ) : (
            /* LTR: Left button goes to Previous Page */
            <button
              onClick={() => animatedPageChange(currentPage - 1, 'right')}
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
              dir={readingMode === 'rtl' ? 'rtl' : 'ltr'}
              min={1}
              max={book.totalPages}
              value={currentPage}
              onChange={(e) => handlePageChange(Number(e.target.value))}
              style={{
                accentColor: 'var(--accent)',
                direction: readingMode === 'rtl' ? 'rtl' : 'ltr',
              }}
              className="w-full h-1.5 rounded-lg cursor-pointer bg-slate-700/40"
            />
          </div>

          {readingMode === 'rtl' ? (
            /* RTL: Right button goes back to Previous Page */
            <button
              onClick={() => animatedPageChange(currentPage - 1, 'left')}
              disabled={currentPage <= 1}
              style={{ color: 'var(--text-secondary)' }}
              className="p-1 rounded hover:opacity-100 disabled:opacity-30 disabled:pointer-events-none transition active:scale-90"
              title="Retroceder (Manga RTL)"
            >
              <ChevronRight size={20} />
            </button>
          ) : (
            /* LTR: Right button advances to Next Page */
            <button
              onClick={() => animatedPageChange(currentPage + 1, 'left')}
              disabled={currentPage >= book.totalPages}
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
              {currentPage}/{book.totalPages}
            </span>
            <span style={{ color: 'var(--text-muted)' }}>•</span>
            <span style={{ color: 'var(--accent)' }} className="text-[11px] font-bold">
              {Math.round((currentPage / book.totalPages) * 100)}%
            </span>
          </div>

          {/* Thumb Controls: Reading Direction Pill + Bookmarks Drawer Pill + Zoom */}
          <div className="flex items-center gap-1.5">
            {/* Quick reading mode switcher (accessible with thumb) */}
            <button
              onClick={() => {
                const nextMode: ReadingMode =
                  readingMode === 'rtl' ? 'ltr' : readingMode === 'ltr' ? 'vertical' : 'rtl';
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
              {readingMode === 'rtl' ? (
                <>
                  <ArrowLeftRight size={11} style={{ color: 'var(--accent)' }} />
                  <span>RTL</span>
                </>
              ) : readingMode === 'vertical' ? (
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

            {/* Bookmarks List Drawer Button (accessible with thumb) */}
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

            {/* Zoom controls for PDF / Images */}
            {(book.format === 'pdf' || book.format === 'manga' || book.format === 'comic') && (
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
                      if (next === 100) setPanOffset({ x: 0, y: 0 });
                      return next;
                    })
                  }
                  className="p-0.5 hover:opacity-100"
                >
                  <ZoomOut size={12} />
                </button>
                <span className="text-[10px] font-mono px-0.5">{zoomLevel}%</span>
                <button
                  onClick={() => setZoomLevel((z) => Math.min(300, z + 25))}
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
          className="absolute inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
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
              <div className="grid grid-cols-3 gap-1.5 text-xs">
                <button
                  onClick={() => handleReadingModeChange('rtl')}
                  style={
                    readingMode === 'rtl'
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
                    readingMode === 'ltr'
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
                <button
                  onClick={() => handleReadingModeChange('vertical')}
                  style={
                    readingMode === 'vertical'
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
                      onClick={() => setFontSize((s) => Math.max(14, s - 2))}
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
                      onClick={() => setFontSize((s) => Math.min(28, s + 2))}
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
                      onClick={() => setFontFamily('serif')}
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
                      onClick={() => setFontFamily('sans')}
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
                  setTimeout(() => setLeftHandedToast(null), 2400);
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
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overscroll-none select-none animate-fade-in"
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
                      handlePageChange(bm.page);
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
