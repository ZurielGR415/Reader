import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ArrowUpDown,
  Check,
  Clock,
  Hourglass,
  BookOpen,
  FileText,
  TrendingUp,
  ArrowDownAZ,
  ArrowUpAZ,
} from 'lucide-react';
import type { SortOption } from '../../types/reader';
import { pushNavigationEntry, registerBackHandler } from '../../services/backButtonManager';

interface SortModalProps {
  isOpen: boolean;
  onClose: () => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
}

export const SortModal: React.FC<SortModalProps> = ({
  isOpen,
  onClose,
  sortBy,
  onSortChange,
}) => {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Lock background scroll & close on Android Back button when modal is open
  useEffect(() => {
    if (!isOpen) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    pushNavigationEntry();
    const unregister = registerBackHandler(() => {
      onCloseRef.current();
      return true;
    });
    return () => {
      document.body.style.overflow = originalOverflow;
      unregister();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const sortOptions: { id: SortOption; label: string; desc: string; icon: React.ElementType }[] = [
    {
      id: 'recent',
      label: 'Más reciente',
      desc: 'Nuevas incorporaciones primero',
      icon: Clock,
    },
    {
      id: 'oldest',
      label: 'Más antiguo',
      desc: 'Primeros libros añadidos',
      icon: Hourglass,
    },
    {
      id: 'longest',
      label: 'Más largo',
      desc: 'Mayor cantidad de páginas',
      icon: BookOpen,
    },
    {
      id: 'shortest',
      label: 'Más corto',
      desc: 'Menor cantidad de páginas',
      icon: FileText,
    },
    {
      id: 'progress_desc',
      label: 'Mayor progreso',
      desc: 'Más avanzados en la lectura',
      icon: TrendingUp,
    },
    {
      id: 'title_az',
      label: 'Título (A - Z)',
      desc: 'Alfabético ascendente',
      icon: ArrowDownAZ,
    },
    {
      id: 'title_za',
      label: 'Título (Z - A)',
      desc: 'Alfabético descendente',
      icon: ArrowUpAZ,
    },
  ];

  const modalContent = (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overscroll-none select-none animate-fade-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
        className="w-full max-w-sm border rounded-3xl p-5 shadow-2xl transition-colors max-h-[85vh] flex flex-col space-y-3 animate-modal-pop"
      >
        {/* Header de la ventanita */}
        <div
          style={{ borderColor: 'var(--border-subtle)' }}
          className="flex items-center justify-between border-b pb-3"
        >
          <div className="flex items-center gap-2.5">
            <div
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--accent)',
              }}
              className="w-8 h-8 rounded-xl flex items-center justify-center font-bold shadow-sm"
            >
              <ArrowUpDown size={17} />
            </div>
            <div>
              <h3 style={{ color: 'var(--text-primary)' }} className="text-sm font-bold">
                Ordenar Biblioteca
              </h3>
              <p style={{ color: 'var(--text-muted)' }} className="text-[11px]">
                Selecciona cómo listar tus archivos
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Cerrar ventana"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            className="w-10 h-10 rounded-full border flex items-center justify-center hover:opacity-100 transition active:scale-90 flex-shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Lista de Criterios */}
        <div className="flex-1 overflow-y-auto no-scrollbar space-y-1.5 pt-1 pr-0.5">
          {sortOptions.map((opt) => {
            const Icon = opt.icon;
            const isSelected = sortBy === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => {
                  onSortChange(opt.id);
                  onClose();
                }}
                style={
                  isSelected
                    ? {
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--accent)',
                      }
                    : {
                        backgroundColor: 'transparent',
                        borderColor: 'transparent',
                      }
                }
                className="w-full flex items-center justify-between p-2.5 rounded-2xl border text-left transition hover:bg-white/5 active:scale-[0.98]"
              >
                <div className="flex items-center gap-3">
                  <div
                    style={{
                      backgroundColor: isSelected ? 'var(--accent)' : 'var(--bg-input)',
                      color: isSelected ? 'var(--accent-text)' : 'var(--text-secondary)',
                    }}
                    className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 transition shadow-sm"
                  >
                    <Icon size={16} />
                  </div>
                  <div>
                    <p
                      style={{
                        color: isSelected ? 'var(--accent)' : 'var(--text-primary)',
                        fontWeight: isSelected ? 'bold' : '500',
                      }}
                      className="text-xs"
                    >
                      {opt.label}
                    </p>
                    <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                      {opt.desc}
                    </p>
                  </div>
                </div>

                {isSelected && (
                  <span
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-text)',
                    }}
                    className="w-5 h-5 rounded-full flex items-center justify-center text-xs shadow-sm font-bold"
                  >
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : null;
};
