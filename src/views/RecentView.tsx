import React from 'react';
import type { Book } from '../types/reader';
import { BookOpen, Clock, Play } from 'lucide-react';

interface RecentViewProps {
  books: Book[];
  onSelect: (book: Book) => void;
}

function safeProgressPercent(currentPage: number, totalPages: number): number {
  const safeTotal = Math.max(1, totalPages || 1);
  return Math.min(100, Math.max(0, Math.round((currentPage / safeTotal) * 100)));
}

function formatRelativeLastRead(lastReadAt?: number, fallback?: string): string {
  if (!lastReadAt) {
    return fallback || 'En curso';
  }
  const diffMs = Math.max(0, Date.now() - lastReadAt);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'Hace un momento';
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Hace ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Ayer';
  if (diffDays < 7) return `Hace ${diffDays} días`;
  return new Date(lastReadAt).toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
  });
}

export const RecentView: React.FC<RecentViewProps> = ({ books, onSelect }) => {
  // Active readings only: started (> 1) and not yet finished (< totalPages), newest read first
  const inProgressBooks = books
    .filter((b) => {
      const safeTotal = Math.max(1, b.totalPages || 1);
      return b.currentPage > 1 && b.currentPage < safeTotal;
    })
    .sort((a, b) => (b.lastReadAt || b.addedAt || 0) - (a.lastReadAt || a.addedAt || 0));

  const heroBook = inProgressBooks[0];

  if (inProgressBooks.length === 0) {
    return (
      <div
        style={{
          paddingTop: 'max(2.5rem, calc(env(safe-area-inset-top, 0px) + 2rem))',
        }}
        className="w-full min-w-0 pb-28 px-4 max-w-xl mx-auto text-center space-y-4 animate-fade-in text-xs"
      >
        <div
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
          className="w-16 h-16 rounded-3xl border flex items-center justify-center mx-auto shadow-inner"
        >
          <Clock size={28} strokeWidth={1.8} />
        </div>
        <div className="space-y-1">
          <h2
            style={{
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-serif)',
            }}
            className="text-base font-semibold"
          >
            No hay lecturas en curso
          </h2>
          <p style={{ color: 'var(--text-muted)' }} className="text-xs max-w-xs mx-auto leading-relaxed">
            Cuando abras una obra de tu biblioteca, aquí podrás retomar la lectura exactamente en la última página vista.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        paddingTop: 'max(2rem, calc(env(safe-area-inset-top, 0px) + 0.75rem))',
      }}
      className="w-full min-w-0 pb-28 px-4 max-w-2xl mx-auto space-y-5 animate-fade-in text-xs transition-colors duration-200"
    >
      <div>
        <h2
          style={{
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-serif)',
          }}
          className="text-xl font-medium tracking-tight"
        >
          Continuar Lectura
        </h2>
        <p style={{ color: 'var(--text-muted)' }} className="text-[11px] mt-0.5">
          Retoma tus libros y cómics en curso
        </p>
      </div>

      {/* Hero Book Card */}
      {heroBook && (
        <div
          onClick={() => onSelect(heroBook)}
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
          className="group relative overflow-hidden rounded-2xl border p-4 shadow-sm cursor-pointer active:scale-[0.99] transition-all hover:border-[var(--border-card)]"
        >
          <div className="flex gap-4 items-center">
            <div className="book-spine relative w-22 h-34 flex-shrink-0 rounded-xl overflow-hidden book-shadow border border-stone-800/40 bg-stone-900 flex items-center justify-center">
              {heroBook.coverUrl ? (
                <img
                  src={heroBook.coverUrl}
                  alt={heroBook.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              ) : (
                <BookOpen size={22} style={{ color: 'var(--text-muted)' }} />
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-1.5">
              <span
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--accent)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="inline-block text-[9px] font-medium tracking-wide uppercase border px-2 py-0.5 rounded"
              >
                {formatRelativeLastRead(heroBook.lastReadAt, heroBook.lastReadDate)}
              </span>

              <h3
                style={{
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-serif)',
                }}
                className="text-base font-medium leading-snug line-clamp-2 break-words [overflow-wrap:anywhere] group-hover:text-[var(--accent)] transition-colors"
              >
                {heroBook.title}
              </h3>
              <p style={{ color: 'var(--text-secondary)' }} className="text-xs truncate">
                {heroBook.author}
              </p>

              {/* Progress */}
              <div className="space-y-1 pt-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span style={{ color: 'var(--text-muted)' }}>
                    Pág. {heroBook.currentPage} de {Math.max(1, heroBook.totalPages || 1)}
                  </span>
                  <span style={{ color: 'var(--accent)' }} className="font-medium">
                    {safeProgressPercent(heroBook.currentPage, heroBook.totalPages)}%
                  </span>
                </div>
                <div
                  style={{ backgroundColor: 'var(--bg-elevated)' }}
                  className="w-full h-1.5 rounded-full overflow-hidden"
                >
                  <div
                    style={{
                      width: `${safeProgressPercent(heroBook.currentPage, heroBook.totalPages)}%`,
                      backgroundColor: 'var(--accent)',
                    }}
                    className="h-full rounded-full transition-all duration-300"
                  />
                </div>
              </div>

              {/* Resume Button */}
              <button
                type="button"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-text)',
                }}
                className="w-full mt-2.5 py-2 font-medium rounded-xl flex items-center justify-center gap-1.5 shadow-sm text-xs active:scale-95 transition"
              >
                <Play size={13} className="fill-current" />
                <span>Continuar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* List of other ongoing books (only render when there is at least 1 other in-progress book) */}
      {inProgressBooks.length > 1 && (
        <div className="space-y-2 pt-2">
          <h3 style={{ color: 'var(--text-muted)' }} className="text-xs font-medium tracking-wide uppercase">
            Otras lecturas
          </h3>
          <div className="space-y-2">
            {inProgressBooks.slice(1).map((book) => {
              const percent = safeProgressPercent(book.currentPage, book.totalPages);
              return (
                <div
                  key={book.id}
                  onClick={() => onSelect(book)}
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                  className="flex items-center justify-between p-2.5 border rounded-xl cursor-pointer transition active:scale-[0.99] shadow-sm hover:border-[var(--border-card)]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="book-spine relative w-12 h-16 rounded-lg overflow-hidden flex-shrink-0 book-shadow bg-stone-900 flex items-center justify-center">
                      {book.coverUrl ? (
                        <img
                          src={book.coverUrl}
                          alt={book.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <BookOpen size={16} style={{ color: 'var(--text-muted)' }} />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h4
                        style={{
                          color: 'var(--text-primary)',
                          fontFamily: 'var(--font-serif)',
                        }}
                        className="text-xs font-medium truncate"
                      >
                        {book.title}
                      </h4>
                      <p style={{ color: 'var(--text-secondary)' }} className="text-[11px] truncate">
                        {book.author}
                      </p>
                      <p style={{ color: 'var(--accent)' }} className="text-[10px] font-medium mt-0.5">
                        Pág. {book.currentPage} de {Math.max(1, book.totalPages || 1)} ({percent}%)
                        {book.lastReadAt ? ` • ${formatRelativeLastRead(book.lastReadAt)}` : ''}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label={`Continuar ${book.title}`}
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      color: 'var(--accent)',
                    }}
                    className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ml-2"
                  >
                    <Play size={14} className="fill-current ml-0.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
