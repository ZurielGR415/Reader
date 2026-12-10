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
import { BookOpen, Plus, Trash2 } from 'lucide-react';
import { registerBackHandler, pushNavigationEntry } from './services/backButtonManager';

export function App() {
  const [books, setBooks] = useState<Book[]>([]);
  const [activeTab, setActiveTab] = useState<NavTab>('library');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState('all');
  const [sortBy, setSortBy] = useState<SortOption>('recent');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [activeReadingBook, setActiveReadingBook] = useState<Book | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [bookToDelete, setBookToDelete] = useState<Book | null>(null);
  const [tabHistory, setTabHistory] = useState<NavTab[]>([]);

  // Root Level Mobile Back Button / Gesture Navigation
  useEffect(() => {
    const unregister = registerBackHandler(() => {
      // 1. Cancel book deletion confirmation modal
      if (bookToDelete) {
        setBookToDelete(null);
        return true;
      }
      // 2. Close book import modal
      if (isImportOpen) {
        setIsImportOpen(false);
        return true;
      }
      // 3. Fallback: Close reader view if active
      if (activeReadingBook) {
        setActiveReadingBook(null);
        return true;
      }
      // 4. Clear active search input
      if (searchQuery) {
        setSearchQuery('');
        return true;
      }
      // 5. Reset category filter to 'all'
      if (selectedFilter !== 'all') {
        setSelectedFilter('all');
        return true;
      }
      // 6. Navigate back in tab history
      if (tabHistory.length > 0) {
        const previousTab = tabHistory[tabHistory.length - 1];
        setTabHistory((prev) => prev.slice(0, -1));
        setActiveTab(previousTab);
        return true;
      }
      if (activeTab !== 'library') {
        setActiveTab('library');
        return true;
      }
      // 7. On root screen (Library) with nothing open: prompt double-back to exit
      return false;
    });

    return () => unregister();
  }, [bookToDelete, isImportOpen, activeReadingBook, searchQuery, selectedFilter, tabHistory, activeTab]);

  // Load books from local device database on startup
  useEffect(() => {
    initLocalDatabase()
      .then((storedBooks) => {
        setBooks(storedBooks);
      })
      .catch((err) => {
        console.error('Failed to load local books from IndexedDB:', err);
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
    const query = searchQuery.toLowerCase();
    return books
      .filter((book) => {
        const matchesSearch =
          book.title.toLowerCase().includes(query) ||
          book.author.toLowerCase().includes(query) ||
          book.category.toLowerCase().includes(query);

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
            return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
          case 'title_za':
            return b.title.localeCompare(a.title, undefined, { sensitivity: 'base' });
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
    setBooks((prev) => {
      let changed = false;
      const next = prev.map((b) => {
        if (b.id === bookId) {
          if (b.currentPage === page && b.lastReadDate === 'Hace un momento') {
            return b;
          }
          changed = true;
          return {
            ...b,
            currentPage: page,
            lastReadDate: 'Hace un momento',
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
      setBooks((prev) => prev.filter((b) => b.id !== id));
      // Remove from any custom collections
      const cols = await db.collections.toArray();
      for (const col of cols) {
        if (col.bookIds.includes(id)) {
          await db.collections.update(col.id, {
            bookIds: col.bookIds.filter((bId) => bId !== id),
          });
        }
      }
    } catch (err) {
      console.error('Error deleting book from DB:', err);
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
    }
    setBooks((prev) => [stored, ...prev]);
    setActiveTab('library');
    setSelectedFilter('all');
  };

  const handleImportFromExplore = useCallback(async (newBook: Book) => {
    const stored: StoredBook = {
      ...newBook,
      addedAt: newBook.addedAt || Date.now(),
    };
    try {
      await db.books.put(stored);
    } catch (err) {
      console.error('Failed to save catalog book to IndexedDB:', err);
    }
    setBooks((prev) => [stored, ...prev]);
  }, []);

  const handleTabChange = (newTab: NavTab) => {
    if (newTab !== activeTab) {
      setTabHistory((prev) => [...prev, activeTab]);
      setActiveTab(newTab);
    }
  };

  const handleOpenReader = (book: Book) => {
    pushNavigationEntry();
    setActiveReadingBook(book);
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

  const recentCount = books.filter((b) => b.currentPage > 1).length;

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
              {filteredBooks.length === 0 ? (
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
                        ? 'Comienza importando tus obras y documentos en formato PDF, CBZ, CBR, ZIP o EPUB desde tu dispositivo.'
                        : `No hay coincidencias con "${searchQuery}". Intenta con otro término o limpia los filtros.`}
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
