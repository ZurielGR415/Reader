import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Search,
  X,
  LayoutGrid,
  List,
  Plus,
  ArrowUpDown,
  Star,
} from 'lucide-react';
import type { SortOption } from '../../types/reader';
import { SortModal } from '../modals/SortModal';
import { registerBackHandler } from '../../services/backButtonManager';

interface TopBarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  selectedFilter: string;
  onFilterChange: (filter: string) => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  viewMode: 'grid' | 'list';
  onViewModeToggle: () => void;
  onOpenImport: () => void;
  totalBooks: number;
}

const sortLabels: Record<SortOption, string> = {
  recent: 'Reciente',
  oldest: 'Antiguo',
  longest: 'Extenso',
  shortest: 'Breve',
  progress_desc: 'Progreso',
  title_az: 'A - Z',
  title_za: 'Z - A',
};

export const TopBar: React.FC<TopBarProps> = ({
  searchQuery,
  onSearchChange,
  selectedFilter,
  onFilterChange,
  sortBy,
  onSortChange,
  viewMode,
  onViewModeToggle,
  onOpenImport,
  totalBooks,
}) => {
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(Boolean(searchQuery));
  const prevSearchQueryRef = useRef(searchQuery);
  const internalClearRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Sync closing the expanded search bar when searchQuery is cleared externally (e.g. Back button or Reset Filters)
  useEffect(() => {
    if (prevSearchQueryRef.current && !searchQuery) {
      if (internalClearRef.current) {
        internalClearRef.current = false;
      } else {
        setIsSearchOpen(false);
      }
    }
    prevSearchQueryRef.current = searchQuery;
  }, [searchQuery]);

  // Close expanded search bar on Android Back even when query is empty
  useEffect(() => {
    if (!isSearchOpen) return;
    const unregister = registerBackHandler(() => {
      onSearchChange('');
      setIsSearchOpen(false);
      return true;
    });
    return () => unregister();
  }, [isSearchOpen, onSearchChange]);

  const handleCloseSortMenu = useCallback(() => setShowSortMenu(false), []);

  const filterOptions = [
    { id: 'all', label: 'Todos' },
    { id: 'favorite', label: 'Favoritos', icon: Star },
    { id: 'manga', label: 'Manga' },
    { id: 'comic', label: 'Cómic' },
    { id: 'webtoon', label: 'Webtoon' },
    { id: 'epub', label: 'Libros' },
    { id: 'pdf', label: 'PDF' },
  ];

  const currentSortLabel = sortLabels[sortBy] || 'Reciente';
  const isSearching = isSearchOpen || Boolean(searchQuery);

  return (
    <header
      style={{
        backgroundColor: 'var(--nav-bg)',
        borderColor: 'var(--border-subtle)',
        paddingTop: 'max(2rem, calc(env(safe-area-inset-top, 0px) + 0.75rem))',
      }}
      className="sticky top-0 z-30 backdrop-blur-xl border-b px-4 pb-2.5 space-y-2.5 transition-colors duration-200"
    >
      {/* Top row: Masthead or Expanded Search Bar */}
      {isSearching ? (
        <div className="flex items-center gap-2 animate-fade-in h-10">
          <div className="relative flex-1 min-w-0">
            <div
              style={{ color: 'var(--text-muted)' }}
              className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none"
            >
              <Search size={15} />
            </div>
            <input
              ref={searchInputRef}
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Buscar título, autor o formato..."
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full h-10 pl-9 pr-10 border rounded-xl text-xs placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  internalClearRef.current = true;
                  onSearchChange('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Limpiar búsqueda"
                style={{ color: 'var(--text-muted)' }}
                className="absolute inset-y-0 right-0 w-10 flex items-center justify-center hover:opacity-100"
              >
                <X size={15} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              onSearchChange('');
              setIsSearchOpen(false);
            }}
            style={{ color: 'var(--text-secondary)' }}
            className="h-10 text-xs font-medium px-2.5 hover:text-[var(--text-primary)] transition active:scale-95 flex-shrink-0"
          >
            Cancelar
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 min-h-10">
          {/* Brand & Collection Count */}
          <div className="flex flex-col min-w-0 leading-none">
            <h1
              style={{
                color: 'var(--text-primary)',
                fontFamily: 'var(--font-serif)',
              }}
              className="text-xl font-medium tracking-tight leading-tight truncate"
            >
              Lumina
            </h1>
            <span
              style={{ color: 'var(--text-muted)' }}
              className="text-[10px] font-mono tracking-tight mt-0.5 truncate"
            >
              {totalBooks} {totalBooks === 1 ? 'título' : 'títulos'}
            </span>
          </div>

          {/* Action Icons (≥40px touch targets) */}
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {/* Search Toggle */}
            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              aria-label="Buscar en la biblioteca"
              title="Buscar"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="w-10 h-10 rounded-xl border flex items-center justify-center transition active:scale-95 shadow-sm hover:text-[var(--text-primary)]"
            >
              <Search size={16} />
            </button>

            {/* Sort Button */}
            <button
              type="button"
              onClick={() => setShowSortMenu(true)}
              aria-label={`Ordenar biblioteca (${currentSortLabel})`}
              title={`Ordenar por: ${currentSortLabel}`}
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: sortBy !== 'recent' ? 'var(--accent)' : 'var(--border-subtle)',
                color: sortBy !== 'recent' ? 'var(--accent)' : 'var(--text-secondary)',
              }}
              className="relative w-10 h-10 rounded-xl border flex items-center justify-center transition active:scale-95 shadow-sm hover:text-[var(--text-primary)]"
            >
              <ArrowUpDown size={16} />
              {sortBy !== 'recent' && (
                <span
                  style={{ backgroundColor: 'var(--accent)' }}
                  className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full"
                />
              )}
            </button>

            {/* Toggle Grid/List */}
            <button
              type="button"
              onClick={onViewModeToggle}
              aria-label="Alternar vista cuadrícula o lista"
              title={viewMode === 'grid' ? 'Ver como lista' : 'Ver como cuadrícula'}
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="w-10 h-10 rounded-xl border flex items-center justify-center transition active:scale-95 shadow-sm hover:text-[var(--text-primary)]"
            >
              {viewMode === 'grid' ? <List size={16} /> : <LayoutGrid size={16} />}
            </button>

            {/* Add Book Button */}
            <button
              type="button"
              onClick={onOpenImport}
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-text)',
              }}
              className="h-10 px-3 rounded-xl flex items-center gap-1 font-semibold text-xs shadow-sm transition active:scale-95"
            >
              <Plus size={15} className="stroke-[2.2]" />
              <span>Añadir</span>
            </button>
          </div>
        </div>
      )}

      {/* Filter Horizontal Chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1">
        {filterOptions.map((chip) => {
          const isSelected = selectedFilter === chip.id;
          const ChipIcon = chip.icon;
          return (
            <button
              key={chip.id}
              onClick={() => onFilterChange(chip.id)}
              style={
                isSelected
                  ? {
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-text)',
                      fontWeight: '600',
                    }
                  : {
                      backgroundColor: 'var(--chip-bg)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }
              }
              className="flex items-center gap-1 whitespace-nowrap px-2.5 py-1 rounded-full text-[11px] border transition-all duration-150 active:scale-95 shadow-sm"
            >
              {ChipIcon && (
                <ChipIcon
                  size={11}
                  className={isSelected ? 'fill-current' : 'text-amber-500/80'}
                />
              )}
              <span>{chip.label}</span>
            </button>
          );
        })}
      </div>

      {/* SORT WINDOW / MODAL */}
      <SortModal
        isOpen={showSortMenu}
        onClose={handleCloseSortMenu}
        sortBy={sortBy}
        onSortChange={onSortChange}
      />
    </header>
  );
};
