import React, { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Book, ReadingMode, ReaderSettings, ReaderTheme, SortOption } from './types/reader';
import { db, initLocalDatabase, type StoredBook } from './db/readerDb';
import { TopBar } from './components/layout/TopBar';
import { BottomNav } from './components/layout/BottomNav';
import type { NavTab } from './components/layout/BottomNav';
import { BookCard } from './components/library/BookCard';
import { ImportModal } from './components/modals/ImportModal';
import { MobileFrame } from './components/layout/MobileFrame';
import { ReaderView } from './views/ReaderView';
import { SettingsView } from './views/SettingsView';
import { RecentView } from './views/RecentView';
import { CollectionsView } from './views/CollectionsView';
import { ExploreView } from './views/ExploreView';
import { AlertCircle, BookOpen, Plus, Trash2, X } from 'lucide-react';
import { registerBackHandler, pushNavigationEntry } from './services/backButtonManager';

export function App() {
  const [books, setBooks] = useState<Book[]>([]);
  const [isLoadingBooks, setIsLoadingBooks] = useState(true);
  const [activeTab, setActiveTab] = useState<NavTab>('library');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState('all');
  const [sortBy, setSortBy] = useState<SortOption>('recent');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [activeReadingBook, setActiveReadingBook] = useState<Book | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [bookToDelete, setBookToDelete] = useState<Book | null>(null);
  const [tabHistory, setTabHistory] = useState<NavTab[]>([]);
  const [storageError, setStorageError] = useState<string | null>(null);
  const storageErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showStorageError = useCallback((err: unknown, fallbackMessage?: string) => {
    const isQuota =
      err instanceof DOMException
        ? err.name === 'QuotaExceededError'
        : typeof err === 'object' &&
          err !== null &&
          'name' in err &&
          (err as { name?: unknown }).name === 'QuotaExceededError';

    const message = isQuota
      ? 'Espacio de almacenamiento lleno. Elimina libros antiguos para liberar espacio.'
      : fallbackMessage || 'No se pudo guardar el libro en el dispositivo. Verifica el espacio disponible.';

    setStorageError(message);
    if (storageErrorTimerRef.current) clearTimeout(storageErrorTimerRef.current);
    storageErrorTimerRef.current = setTimeout(() => {
      setStorageError(null);
      storageErrorTimerRef.current = null;
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (storageErrorTimerRef.current) clearTimeout(storageErrorTimerRef.current);
    };
  }, []);

  // Load books from local device database on startup
  useEffect(() => {
    initLocalDatabase()
      .then((storedBooks) => {
        setBooks(storedBooks);
      })
      .catch((err) => {
        console.error('Failed to load local books from IndexedDB:', err);
      })
      .finally(() => {
        setIsLoadingBooks(false);
      });
  }, []);

  const [settings, setSettings] = useState<ReaderSettings>(() => {
    const defaultSettings: ReaderSettings = {
      defaultTheme: 'dark',
      fontSize: 18,
      fontFamily: 'serif',
      invertTapZones: false,
      showPageNumbers: true,
      brightness: 100,
      keepScreenAwake: true,
      eyeComfortFilter: false,
      eyeComfortWarmth: 25,
    };
    if (typeof window !== 'undefined') {
      try {
        const savedTheme = localStorage.getItem('lumina_theme') as ReaderTheme;
        const savedSettings = localStorage.getItem('lumina_settings');
        if (savedSettings) {
          const parsed = JSON.parse(savedSettings);
          const activeTheme = savedTheme || parsed.defaultTheme || 'dark';
          document.documentElement.setAttribute('data-theme', activeTheme);
          return { ...defaultSettings, ...parsed, defaultTheme: activeTheme };
        }
        if (savedTheme) {
          document.documentElement.setAttribute('data-theme', savedTheme);
          return { ...defaultSettings, defaultTheme: savedTheme };
        }
      } catch (err) {
        console.error('Error loading saved settings:', err);
      }
    }
    return defaultSettings;
  });

  // Apply theme synchronously before paint and persist settings changes to localStorage
  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.defaultTheme);
    try {
      localStorage.setItem('lumina_theme', settings.defaultTheme);
      localStorage.setItem('lumina_settings', JSON.stringify(settings));

      const themeColors: Record<string, string> = {
        dark: '#151413',
        amoled: '#000000',
        sepia: '#f6f1e7',
        light: '#f8f7f5',
      };
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta && themeColors[settings.defaultTheme]) {
        meta.setAttribute('content', themeColors[settings.defaultTheme]);
      }
    } catch {
      // ignore
    }
  }, [settings.defaultTheme, settings]);

  // Filtered and Sorted books (memoized so page turns do not re-sort library)
  const filteredBooks = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return books
      .filter((book) => {
        const matchesSearch =
          !query ||
          book.title.toLowerCase().includes(query) ||
          book.author.toLowerCase().includes(query) ||
          book.category.toLowerCase().includes(query) ||
          book.format.toLowerCase().includes(query);

        if (!matchesSearch) return false;

        if (selectedFilter === 'all') return true;
        if (selectedFilter === 'favorite') return book.isFavorite;
        return book.format === selectedFilter;
      })
      .sort((a, b) => {
        switch (sortBy) {
          case 'recent':
            return (b.addedAt || 0) - (a.addedAt || 0);
          case 'oldest':
            return (a.addedAt || 0) - (b.addedAt || 0);
          case 'longest':
            return b.totalPages - a.totalPages;
          case 'shortest':
            return a.totalPages - b.totalPages;
          case 'progress_desc': {
            const progA = a.totalPages > 0 ? a.currentPage / a.totalPages : 0;
            const progB = b.totalPages > 0 ? b.currentPage / b.totalPages : 0;
            return progB - progA;
          }
          case 'title_az':
            return a.title.localeCompare(b.title, undefined, {
              numeric: true,
              sensitivity: 'base',
            });
          case 'title_za':
            return b.title.localeCompare(a.title, undefined, {
              numeric: true,
              sensitivity: 'base',
            });
          default:
            return 0;
        }
      });
  }, [books, searchQuery, selectedFilter, sortBy]);

  // Debounced IndexedDB persistence for page turns
  const progressTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingProgressRef = useRef<Map<string, number>>(new Map());

  const flushPendingProgress = useCallback((targetBookId?: string) => {
    const ids = targetBookId
      ? [targetBookId]
      : Array.from(pendingProgressRef.current.keys());

    for (const id of ids) {
      const timer = progressTimersRef.current.get(id);
      if (timer) {
        clearTimeout(timer);
        progressTimersRef.current.delete(id);
      }

      const pendingPage = pendingProgressRef.current.get(id);
      if (pendingPage !== undefined) {
        pendingProgressRef.current.delete(id);
        db.books
          .update(id, {
            currentPage: pendingPage,
            lastReadDate: 'Hace un momento',
            lastReadAt: Date.now(),
          })
          .catch(console.error);
      }
    }
  }, []);

  useEffect(() => {
    const handleVisibilityOrHide = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingProgress();
      }
    };
    const handlePageHide = () => flushPendingProgress();

    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityOrHide);
      flushPendingProgress();
    };
  }, [flushPendingProgress]);

  // Handlers with IndexedDB local persistence
  const handleToggleFavorite = (bookId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setBooks((prev) =>
      prev.map((b) => {
        if (b.id === bookId) {
          const updated = { ...b, isFavorite: !b.isFavorite };
          db.books.update(bookId, { isFavorite: updated.isFavorite }).catch(console.error);
          return updated;
        }
        return b;
      })
    );
  };

  const handleUpdateProgress = useCallback((bookId: string, page: number) => {
    const now = Date.now();
    setBooks((prev) => {
      let changed = false;
      const next = prev.map((b) => {
        if (b.id === bookId) {
          if (b.currentPage === page && b.lastReadDate === 'Hace un momento' && b.lastReadAt) {
            return b;
          }
          changed = true;
          return {
            ...b,
            currentPage: page,
            lastReadDate: 'Hace un momento',
            lastReadAt: now,
          };
        }
        return b;
      });
      return changed ? next : prev;
    });

    pendingProgressRef.current.set(bookId, page);
    const existingTimer = progressTimersRef.current.get(bookId);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      progressTimersRef.current.delete(bookId);
      const latestPage = pendingProgressRef.current.get(bookId);
      if (latestPage !== undefined) {
        pendingProgressRef.current.delete(bookId);
        db.books
          .update(bookId, {
            currentPage: latestPage,
            lastReadDate: 'Hace un momento',
            lastReadAt: Date.now(),
          })
          .catch(console.error);
      }
    }, 250);

    progressTimersRef.current.set(bookId, timer);
  }, []);

  const handleUpdateReadingMode = useCallback((bookId: string, newMode: ReadingMode) => {
    setBooks((prev) =>
      prev.map((b) => (b.id === bookId ? { ...b, readingMode: newMode } : b))
    );
    setActiveReadingBook((prev) =>
      prev && prev.id === bookId ? { ...prev, readingMode: newMode } : prev
    );
    db.books.update(bookId, { readingMode: newMode }).catch(console.error);
  }, []);

  const handleRequestDeleteBook = (book: Book, e: React.MouseEvent) => {
    e.stopPropagation();
    pushNavigationEntry();
    setBookToDelete(book);
  };

  const handleConfirmDeleteBook = async () => {
    if (!bookToDelete) return;
    const id = bookToDelete.id;

    // Cancel any pending debounced progress save for this book
    const pendingTimer = progressTimersRef.current.get(id);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      progressTimersRef.current.delete(id);
    }
    pendingProgressRef.current.delete(id);

    try {
      await db.books.delete(id);
      await db.bookmarks.where('bookId').equals(id).delete();
      // Remove from any custom collections before updating state
      const cols = await db.collections.toArray();
      for (const col of cols) {
        if (col.bookIds.includes(id)) {
          await db.collections.update(col.id, {
            bookIds: col.bookIds.filter((bId) => bId !== id),
          });
        }
      }
      setBooks((prev) => prev.filter((b) => b.id !== id));
    } catch (err) {
      console.error('Error deleting book from DB:', err);
      showStorageError(err, 'No se pudo eliminar el libro del dispositivo.');
    } finally {
      setBookToDelete(null);
    }
  };

  const handleReloadDatabase = async () => {
    try {
      const stored = await initLocalDatabase();
      setBooks(stored);
    } catch (err) {
      console.error('Failed to reload books from IndexedDB:', err);
    }
  };

  const handleAddBook = async (newBook: Book) => {
    const stored: StoredBook = {
      ...newBook,
      addedAt: Date.now(),
    };
    try {
      await db.books.put(stored);
    } catch (err) {
      console.error('Failed to save imported book to IndexedDB:', err);
      showStorageError(err);
      return;
    }
    setBooks((prev) => [stored, ...prev]);
    setActiveTab('library');
    setSelectedFilter('all');
    setSearchQuery('');
  };

  const handleImportFromExplore = useCallback(
    async (newBook: Book) => {
      const stored: StoredBook = {
        ...newBook,
        addedAt: newBook.addedAt || Date.now(),
      };
      try {
        await db.books.put(stored);
      } catch (err) {
        console.error('Failed to save catalog book to IndexedDB:', err);
        showStorageError(err);
        return;
      }
      setBooks((prev) => [stored, ...prev]);
    },
    [showStorageError]
  );

  const handleTabChange = (newTab: NavTab) => {
    if (newTab !== activeTab) {
      setTabHistory((prev) => {
        const deduped = prev.filter((t) => t !== activeTab && t !== newTab);
        return [...deduped, activeTab].slice(-5);
      });
      setActiveTab(newTab);
    }
  };

  const handleOpenReader = (book: Book) => {
    const now = Date.now();
    const updatedBook: Book = { ...book, lastReadAt: now };
    setBooks((prev) =>
      prev.map((b) => (b.id === book.id ? { ...b, lastReadAt: now } : b))
    );
    db.books.update(book.id, { lastReadAt: now }).catch(console.error);
    setActiveReadingBook(updatedBook);
  };

  const handleOpenImport = () => {
    setIsImportOpen(true);
  };

  const handleSelectCollection = (format: string) => {
    setSelectedFilter(format);
    handleTabChange('library');
  };

  const handleCloseReader = useCallback(() => {
    flushPendingProgress();
    setActiveReadingBook(null);
  }, [flushPendingProgress]);

  const handleUpdateSettings = useCallback((newSettings: Partial<ReaderSettings>) => {
    setSettings((prev) => ({ ...prev, ...newSettings }));
  }, []);

  // Keep latest state in a ref so the root back handler registers ONCE on mount
  // and always stays at the bottom of the LIFO stack (priority 0).
  const backStateRef = useRef({
    bookToDelete,
    isImportOpen,
    activeReadingBook,
    searchQuery,
    selectedFilter,
    tabHistory,
    activeTab,
    handleCloseReader,
  });

  useEffect(() => {
    backStateRef.current = {
      bookToDelete,
      isImportOpen,
      activeReadingBook,
      searchQuery,
      selectedFilter,
      tabHistory,
      activeTab,
      handleCloseReader,
    };
  }, [
    bookToDelete,
    isImportOpen,
    activeReadingBook,
    searchQuery,
    selectedFilter,
    tabHistory,
    activeTab,
    handleCloseReader,
  ]);

  useEffect(() => {
    const unregister = registerBackHandler(() => {
      const state = backStateRef.current;
      // 1. Cancel book deletion confirmation modal
      if (state.bookToDelete) {
        setBookToDelete(null);
        return true;
      }
      // 2. Close book import modal
      if (state.isImportOpen) {
        setIsImportOpen(false);
        return true;
      }
      // 3. Fallback: Close reader view if active (flushing pending progress)
      if (state.activeReadingBook) {
        state.handleCloseReader();
        return true;
      }
      // 4. Clear active search input (only while on Library tab)
      if (state.activeTab === 'library' && state.searchQuery) {
        setSearchQuery('');
        return true;
      }
      // 5. Reset category filter to 'all' (only while on Library tab)
      if (state.activeTab === 'library' && state.selectedFilter !== 'all') {
        setSelectedFilter('all');
        return true;
      }
      // 6. Navigate back in deduplicated tab history
      if (state.tabHistory.length > 0) {
        const previousTab = state.tabHistory[state.tabHistory.length - 1];
        setTabHistory((prev) => prev.slice(0, -1));
        setActiveTab(previousTab);
        return true;
      }
      if (state.activeTab !== 'library') {
        setActiveTab('library');
        return true;
      }
      // 7. On root screen (Library) with nothing open: prompt double-back to exit
      return false;
    }, 0);

    return () => unregister();
  }, []);

  const recentCount = books.filter((b) => {
    const safeTotal = Math.max(1, b.totalPages || 1);
    return b.currentPage > 1 && b.currentPage < safeTotal;
  }).length;

  return (
    <MobileFrame>
      <div
        style={{
          backgroundColor: 'var(--bg-primary)',
          color: 'var(--text-primary)',
        }}
        className="w-full min-w-0 min-h-full flex flex-col overflow-x-clip transition-colors duration-200"
      >
        {/* Render Tab Content */}
        {activeTab === 'library' && (
          <div className="flex-1 flex flex-col">
            <TopBar
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              selectedFilter={selectedFilter}
              onFilterChange={setSelectedFilter}
              sortBy={sortBy}
              onSortChange={setSortBy}
              viewMode={viewMode}
              onViewModeToggle={() =>
                setViewMode((v) => (v === 'grid' ? 'list' : 'grid'))
              }
              onOpenImport={handleOpenImport}
              totalBooks={filteredBooks.length}
            />

            {/* Books Shelf Grid / List */}
            <main className="flex-1 px-4 pt-4 pb-28">
              {isLoadingBooks ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5 animate-pulse">
                  {[1, 2, 3, 4].map((n) => (
                    <div key={n} className="space-y-2">
                      <div
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          borderColor: 'var(--border-subtle)',
                        }}
                        className="aspect-[3/4.4] w-full rounded-xl border"
                      />
                      <div
                        style={{ backgroundColor: 'var(--bg-elevated)' }}
                        className="h-3 w-3/4 rounded"
                      />
                      <div
                        style={{ backgroundColor: 'var(--bg-elevated)' }}
                        className="h-2.5 w-1/2 rounded opacity-70"
                      />
                    </div>
                  ))}
                </div>
              ) : filteredBooks.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 text-center space-y-4 animate-fade-in">
                  <div
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--accent)',
                    }}
                    className="w-16 h-16 rounded-3xl border flex items-center justify-center shadow-inner"
                  >
                    <BookOpen size={28} strokeWidth={1.8} />
                  </div>
                  <div className="space-y-1">
                    <h3
                      style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-serif)' }}
                      className="text-base font-semibold"
                    >
                      {books.length === 0
                        ? 'Tu biblioteca está vacía'
                        : 'No se encontraron libros'}
                    </h3>
                    <p
                      style={{ color: 'var(--text-muted)' }}
                      className="text-xs max-w-xs leading-relaxed"
                    >
                      {books.length === 0
                        ? 'Comienza importando tus obras y documentos en formato PDF, CBZ, ZIP, EPUB, TXT o imágenes desde tu dispositivo.'
                        : searchQuery.trim()
                          ? `No hay coincidencias con "${searchQuery.trim()}". Intenta con otro término o limpia los filtros.`
                          : 'No hay títulos en esta categoría o filtro. Prueba seleccionando otra pestaña o restablece los filtros.'}
                    </p>
                  </div>
                  {books.length === 0 ? (
                    <button
                      onClick={handleOpenImport}
                      style={{
                        backgroundColor: 'var(--accent)',
                        color: 'var(--accent-text)',
                      }}
                      className="px-4 py-2.5 text-xs font-semibold rounded-2xl shadow-md transition active:scale-95 flex items-center gap-2"
                    >
                      <Plus size={15} />
                      Añadir primer libro
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedFilter('all');
                      }}
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-primary)',
                        borderColor: 'var(--border-subtle)',
                      }}
                      className="px-3.5 py-1.5 text-xs rounded-xl border transition hover:opacity-90 active:scale-95"
                    >
                      Restablecer Filtros
                    </button>
                  )}
                </div>
              ) : viewMode === 'grid' ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
                  {filteredBooks.map((book) => (
                    <BookCard
                      key={book.id}
                      book={book}
                      viewMode="grid"
                      onSelect={(b) => handleOpenReader(b)}
                      onToggleFavorite={handleToggleFavorite}
                      onDeleteBook={handleRequestDeleteBook}
                    />
                  ))}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredBooks.map((book) => (
                    <BookCard
                      key={book.id}
                      book={book}
                      viewMode="list"
                      onSelect={(b) => handleOpenReader(b)}
                      onToggleFavorite={handleToggleFavorite}
                      onDeleteBook={handleRequestDeleteBook}
                    />
                  ))}
                </div>
              )}
            </main>
          </div>
        )}

        {activeTab === 'recent' && (
          <RecentView
            books={books}
            onSelect={(b) => handleOpenReader(b)}
          />
        )}

        {activeTab === 'explore' && (
          <ExploreView
            existingBooks={books}
            onImportBook={handleImportFromExplore}
            onOpenBook={handleOpenReader}
          />
        )}

        {activeTab === 'collections' && (
          <CollectionsView
            books={books}
            onSelectCollection={handleSelectCollection}
            onSelectBook={(b) => handleOpenReader(b)}
            onToggleFavorite={handleToggleFavorite}
            onDeleteBook={handleRequestDeleteBook}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            totalBooks={books.length}
            onReloadDatabase={handleReloadDatabase}
          />
        )}

        {/* BOTTOM NAVIGATION BAR */}
        <BottomNav
          activeTab={activeTab}
          onTabChange={handleTabChange}
          recentCount={recentCount}
        />

        {/* INTERACTIVE READER VIEW MODAL */}
        {activeReadingBook && (
          <ReaderView
            book={activeReadingBook}
            settings={settings}
            onClose={handleCloseReader}
            onUpdateProgress={handleUpdateProgress}
            onUpdateSettings={handleUpdateSettings}
            onUpdateReadingMode={handleUpdateReadingMode}
          />
        )}

        {/* IMPORT FILE MODAL */}
        <ImportModal
          isOpen={isImportOpen}
          onClose={() => setIsImportOpen(false)}
          onAddBook={handleAddBook}
        />

        {/* STORAGE ERROR TOAST */}
        {storageError &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="alert"
              className="fixed top-5 left-1/2 -translate-x-1/2 z-[60] bg-slate-900/95 border border-red-500/50 text-red-200 text-xs px-3.5 py-2.5 rounded-2xl shadow-2xl backdrop-blur-md flex items-center gap-2 animate-fade-in max-w-[92vw]"
            >
              <AlertCircle size={16} className="text-red-400 flex-shrink-0" />
              <span className="font-medium leading-snug">{storageError}</span>
              <button
                type="button"
                onClick={() => setStorageError(null)}
                aria-label="Cerrar aviso"
                className="w-7 h-7 rounded-full flex items-center justify-center text-red-300/80 hover:text-white flex-shrink-0"
              >
                <X size={14} />
              </button>
            </div>,
            document.body
          )}

        {/* CONFIRM DELETE BOOK MODAL */}
        {bookToDelete &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              onClick={() => setBookToDelete(null)}
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overscroll-none select-none animate-fade-in"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
                className="w-full max-w-xs border rounded-3xl p-5 shadow-2xl animate-modal-pop text-center space-y-3.5"
              >
                <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 mx-auto flex items-center justify-center">
                  <Trash2 size={24} />
                </div>

                {/* Book Preview card */}
                <div
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                  }}
                  className="flex items-center gap-2.5 p-2 rounded-2xl border text-left"
                >
                  <img
                    src={bookToDelete.coverUrl}
                    alt={bookToDelete.title}
                    className="w-10 h-14 rounded-xl object-cover flex-shrink-0 shadow-sm border border-white/5"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold truncate leading-tight">
                      {bookToDelete.title}
                    </p>
                    <p style={{ color: 'var(--text-muted)' }} className="text-[10px] truncate mt-0.5">
                      {bookToDelete.author} • {bookToDelete.totalPages} págs.
                    </p>
                    <span
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
                      }}
                      className="inline-block mt-1 text-[9px] font-mono px-1.5 py-0.2 rounded uppercase"
                    >
                      {bookToDelete.format}
                    </span>
                  </div>
                </div>

                <div>
                  <h3
                    style={{ color: 'var(--text-primary)' }}
                    className="font-bold text-sm"
                  >
                    ¿Eliminar este libro?
                  </h3>
                  <p style={{ color: 'var(--text-muted)' }} className="text-xs mt-1 leading-relaxed">
                    Se borrará de forma permanente de tu dispositivo y de cualquier colección asociada.
                  </p>
                </div>

                <div className="pt-1 flex gap-2">
                  <button
                    onClick={() => setBookToDelete(null)}
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                    className="flex-1 py-2.5 rounded-xl border font-medium text-xs active:scale-95 transition"
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={handleConfirmDeleteBook}
                    className="flex-1 py-2.5 rounded-xl bg-red-500 hover:bg-red-600 text-white font-bold text-xs shadow-md active:scale-95 transition"
                  >
                    Eliminar
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
    </MobileFrame>
  );
}

export default App;
