import React from 'react';
import { BookOpen, Heart, Trash2 } from 'lucide-react';
import type { Book } from '../../types/reader';

interface BookCardProps {
  book: Book;
  viewMode: 'grid' | 'list';
  onSelect: (book: Book) => void;
  onToggleFavorite: (bookId: string, e: React.MouseEvent) => void;
  onDeleteBook?: (book: Book, e: React.MouseEvent) => void;
}

export const BookCard: React.FC<BookCardProps> = ({
  book,
  viewMode,
  onSelect,
  onToggleFavorite,
  onDeleteBook,
}) => {
  const safeTotalPages = Math.max(1, book.totalPages || 1);
  const progressPercent = Math.min(
    100,
    Math.max(0, Math.round((book.currentPage / safeTotalPages) * 100))
  );

  const getFormatLabel = () => {
    switch (book.format) {
      case 'manga':
        return 'Manga';
      case 'comic':
        return 'Cómic';
      case 'webtoon':
        return 'Webtoon';
      case 'epub':
        return 'Libro';
      case 'pdf':
        return 'PDF';
      default:
        return 'Doc';
    }
  };

  const formatLabel = getFormatLabel();

  // List View (Catálogo horizontal con relieve de encuadernación)
  if (viewMode === 'list') {
    return (
      <div
        onClick={() => onSelect(book)}
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
        className="w-full min-w-0 overflow-hidden group flex gap-3.5 p-2.5 border rounded-2xl cursor-pointer transition-all duration-200 active:scale-[0.99] shadow-sm hover:border-[var(--border-card)]"
      >
        {/* Cover thumbnail con lomo táctil */}
        <div className="book-spine relative w-18 h-26 flex-shrink-0 rounded-lg overflow-hidden bg-stone-900 book-shadow flex items-center justify-center">
          {book.coverUrl ? (
            <img
              src={book.coverUrl}
              alt={book.title}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              loading="lazy"
            />
          ) : (
            <BookOpen size={20} style={{ color: 'var(--text-muted)' }} />
          )}
        </div>

        {/* Info */}
        <div className="flex-1 flex flex-col justify-between py-0.5 min-w-0">
          <div>
            <div className="flex items-start justify-between gap-1">
              <h3
                style={{
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-serif)',
                }}
                className="text-sm font-medium truncate min-w-0 pt-1 group-hover:text-[var(--accent)] transition-colors"
              >
                {book.title}
              </h3>
              <div className="flex items-center gap-1 flex-shrink-0 -mr-1.5 -mt-1">
                <button
                  type="button"
                  onClick={(e) => onToggleFavorite(book.id, e)}
                  aria-label="Marcar como favorito"
                  className="w-10 h-10 rounded-xl flex items-center justify-center transition text-[var(--text-muted)] hover:text-rose-500 active:scale-90"
                >
                  <Heart
                    size={16}
                    className={book.isFavorite ? 'fill-rose-500 text-rose-500' : ''}
                  />
                </button>
                {onDeleteBook && (
                  <button
                    type="button"
                    onClick={(e) => onDeleteBook(book, e)}
                    aria-label="Eliminar libro"
                    className="w-10 h-10 rounded-xl flex items-center justify-center transition text-[var(--text-muted)] hover:text-red-400 active:scale-90"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </div>
            <p style={{ color: 'var(--text-secondary)' }} className="text-xs truncate">
              {book.author}
            </p>
            <div className="flex items-center gap-1.5 mt-1">
              <span
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
                className="text-[10px] font-medium px-1.5 py-0.5 rounded border"
              >
                {formatLabel}
              </span>
              <span style={{ color: 'var(--text-muted)' }} className="text-[11px] truncate">
                {book.category}
              </span>
            </div>
          </div>

          {/* Progress */}
          <div className="mt-2 space-y-1">
            <div className="flex items-center justify-between text-[10px]">
              <span style={{ color: 'var(--text-muted)' }}>
                {book.currentPage > 1
                  ? `Pág. ${book.currentPage} de ${book.totalPages}`
                  : `${book.totalPages} páginas`}
              </span>
              {book.currentPage > 1 && (
                <span style={{ color: 'var(--accent)' }} className="font-medium">
                  {progressPercent}%
                </span>
              )}
            </div>
            {book.currentPage > 1 && (
              <div
                style={{ backgroundColor: 'var(--bg-elevated)' }}
                className="w-full h-1 rounded-full overflow-hidden"
              >
                <div
                  style={{
                    width: `${progressPercent}%`,
                    backgroundColor: 'var(--accent)',
                  }}
                  className="h-full rounded-full transition-all duration-300"
                />
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Grid View (Estilo libro físico en estantería)
  return (
    <div
      onClick={() => onSelect(book)}
      className="group relative flex flex-col cursor-pointer transition-all duration-200 active:scale-[0.98]"
    >
      {/* Cover container con relieve de lomo y sombra de papel */}
      <div
        style={{ borderColor: 'var(--border-subtle)' }}
        className="book-spine relative aspect-[3/4.4] w-full rounded-xl overflow-hidden bg-stone-900 border book-shadow transition-all group-hover:border-[var(--border-card)] flex items-center justify-center"
      >
        {book.coverUrl ? (
          <img
            src={book.coverUrl}
            alt={book.title}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            loading="lazy"
          />
        ) : (
          <BookOpen size={28} style={{ color: 'var(--text-muted)' }} />
        )}

        {/* Top Header: Formato sutil en izquierda, favorito y opciones en derecha */}
        <div className="absolute top-1.5 left-2 right-1 flex items-start justify-between z-10 pointer-events-none">
          <span className="mt-1 text-[9px] font-medium tracking-wide uppercase px-1.5 py-0.5 rounded bg-black/60 text-stone-200 backdrop-blur-md border border-white/10">
            {formatLabel}
          </span>

          <div className="flex flex-col items-center gap-1.5 pointer-events-auto">
            <button
              type="button"
              onClick={(e) => onToggleFavorite(book.id, e)}
              aria-label="Marcar como favorito"
              className="w-10 h-10 flex items-center justify-center transition active:scale-90"
            >
              <span className="w-8 h-8 rounded-full bg-black/65 hover:bg-black/85 border border-white/15 flex items-center justify-center text-white/85 hover:text-white backdrop-blur-md shadow-sm">
                <Heart
                  size={14}
                  className={book.isFavorite ? 'fill-rose-500 text-rose-500' : ''}
                />
              </span>
            </button>

            {onDeleteBook && (
              <button
                type="button"
                onClick={(e) => onDeleteBook(book, e)}
                aria-label="Eliminar libro"
                className="w-10 h-10 flex items-center justify-center transition active:scale-90"
              >
                <span className="w-8 h-8 rounded-full bg-black/65 hover:bg-red-950/85 border border-white/15 hover:border-red-500/40 flex items-center justify-center text-white/85 hover:text-red-400 backdrop-blur-md shadow-sm">
                  <Trash2 size={13} />
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Book Metadata below cover */}
      <div className="mt-2 px-0.5 space-y-0.5">
        <h3
          style={{
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-serif)',
          }}
          className="text-xs sm:text-sm font-medium leading-snug line-clamp-2 break-words [overflow-wrap:anywhere] group-hover:text-[var(--accent)] transition-colors"
        >
          {book.title}
        </h3>
        <p style={{ color: 'var(--text-muted)' }} className="text-[11px] truncate">
          {book.author}
        </p>

        {/* Delicate progress indication */}
        {book.currentPage > 1 ? (
          <div className="pt-0.5 space-y-1">
            <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
              <span>Pág. {book.currentPage}</span>
              <span style={{ color: 'var(--accent)' }} className="font-medium">
                {progressPercent}%
              </span>
            </div>
            <div
              style={{ backgroundColor: 'var(--bg-elevated)' }}
              className="w-full h-1 rounded-full overflow-hidden"
            >
              <div
                style={{
                  width: `${progressPercent}%`,
                  backgroundColor: 'var(--accent)',
                }}
                className="h-full rounded-full"
              />
            </div>
          </div>
        ) : (
          <p style={{ color: 'var(--text-muted)' }} className="text-[10px] opacity-75">
            {book.totalPages} págs.
          </p>
        )}
      </div>
    </div>
  );
};
