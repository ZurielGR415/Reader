import React, { useState } from 'react';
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
        <div className="flex items-center gap-2 animate-fade-in h-8">
          <div className="relative flex-1">
            <div
              style={{ color: 'var(--text-muted)' }}
              className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none"
            >
              <Search size={14} />
            </div>
            <input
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
              className="w-full pl-8 pr-7 py-1.5 border rounded-lg text-xs placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition"
            />
            {searchQuery && (
              <button
                onClick={() => onSearchChange('')}
                style={{ color: 'var(--text-muted)' }}
                className="absolute inset-y-0 right-0 pr-2.5 flex items-center hover:opacity-100"
              >
                <X size={13} />
              </button>
            )}
          </div>
          <button
            onClick={() => {
              onSearchChange('');
              setIsSearchOpen(false);
            }}
            style={{ color: 'var(--text-secondary)' }}
            className="text-xs font-medium px-2 py-1 hover:text-[var(--text-primary)] transition active:scale-95 flex-shrink-0"
          >
            Cancelar
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between h-8">
          {/* Brand & Collection Count */}
          <div className="flex items-baseline gap-2">
            <h1
              style={{
                color: 'var(--text-primary)',
                fontFamily: 'var(--font-serif)',
              }}
              className="text-xl font-medium tracking-tight"
            >
              Lumina
            </h1>
            <span
              style={{ color: 'var(--text-muted)' }}
              className="text-[11px] font-mono tracking-tight"
            >
              {totalBooks} {totalBooks === 1 ? 'título' : 'títulos'}
            </span>
          </div>

          {/* Action Icons */}
          <div className="flex items-center gap-1.5">
            {/* Search Toggle */}
            <button
              onClick={() => setIsSearchOpen(true)}
              aria-label="Buscar en la biblioteca"
              title="Buscar"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="w-8 h-8 rounded-lg border flex items-center justify-center transition active:scale-95 shadow-sm hover:text-[var(--text-primary)]"
            >
              <Search size={14} />
            </button>

            {/* Sort Button */}
            <button
              onClick={() => setShowSortMenu(true)}
              aria-label="Ordenar biblioteca"
              title={`Ordenar por: ${currentSortLabel}`}
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="w-8 h-8 rounded-lg border flex items-center justify-center transition active:scale-95 shadow-sm hover:text-[var(--text-primary)]"
            >
              <ArrowUpDown size={14} />
            </button>

            {/* Toggle Grid/List */}
            <button
              onClick={onViewModeToggle}
              aria-label="Alternar vista cuadrícula o lista"
              title={viewMode === 'grid' ? 'Ver como lista' : 'Ver como cuadrícula'}
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="w-8 h-8 rounded-lg border flex items-center justify-center transition active:scale-95 shadow-sm hover:text-[var(--text-primary)]"
            >
              {viewMode === 'grid' ? <List size={14} /> : <LayoutGrid size={14} />}
            </button>

            {/* Add Book Button */}
            <button
              onClick={onOpenImport}
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-text)',
              }}
              className="h-8 px-2.5 rounded-lg flex items-center gap-1 font-semibold text-xs shadow-sm transition active:scale-95 ml-0.5"
            >
              <Plus size={14} className="stroke-[2.2]" />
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
        onClose={() => setShowSortMenu(false)}
        sortBy={sortBy}
        onSortChange={onSortChange}
      />
    </header>
  );
};
