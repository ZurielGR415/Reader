import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Upload,
  FolderArchive,
  Loader2,
  Sparkles,
  CheckCircle,
  Lock,
  ChevronDown,
  ChevronUp,
  Layers,
  Compass,
  Check,
  BookOpen,
  FileText,
  Smartphone,
  FileCheck,
  AlertCircle,
} from 'lucide-react';
import type { Book, BookFormat, ReadingMode } from '../../types/reader';
import { DEFAULT_BOOK_COVER, processLocalFile } from '../../services/fileProcessor';
import type { StoredBook } from '../../db/readerDb';
import { pushNavigationEntry, registerBackHandler } from '../../services/backButtonManager';

interface ImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddBook: (newBook: Book) => void;
}

interface FormatDefinition {
  id: BookFormat;
  title: string;
  subtitle: string;
  tag: string;
  readingMode: ReadingMode;
  readingModeLabel: string;
  icon: React.ElementType;
}

const formatDefinitions: FormatDefinition[] = [
  {
    id: 'manga',
    title: 'Manga Japonés',
    subtitle: 'Lectura tradicional de derecha a izquierda',
    tag: 'CBZ / ZIP',
    readingMode: 'rtl',
    readingModeLabel: 'Derecha a Izquierda (RTL)',
    icon: BookOpen,
  },
  {
    id: 'comic',
    title: 'Cómic Occidental',
    subtitle: 'Estándar occidental de izquierda a derecha',
    tag: 'CBR / CBZ / ZIP',
    readingMode: 'ltr',
    readingModeLabel: 'Izquierda a Derecha (LTR)',
    icon: BookOpen,
  },
  {
    id: 'webtoon',
    title: 'Webtoon / Manhwa',
    subtitle: 'Tira continua de desplazamiento vertical',
    tag: 'Imágenes / Tira',
    readingMode: 'vertical',
    readingModeLabel: 'Scroll Vertical Continuo',
    icon: Smartphone,
  },
  {
    id: 'pdf',
    title: 'Documento PDF',
    subtitle: 'Paginado vectorial de alta fidelidad',
    tag: '.PDF',
    readingMode: 'ltr',
    readingModeLabel: 'Paginado Estándar (LTR)',
    icon: FileText,
  },
  {
    id: 'epub',
    title: 'Libro / Novela / TXT',
    subtitle: 'EPUB y documentos de texto adaptable',
    tag: 'EPUB / TXT',
    readingMode: 'ltr',
    readingModeLabel: 'Texto Adaptable (LTR)',
    icon: BookOpen,
  },
];

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  onClose,
  onAddBook,
}) => {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [format, setFormat] = useState<BookFormat>('manga');
  const [readingMode, setReadingMode] = useState<ReadingMode>('rtl');
  const [totalPages, setTotalPages] = useState<number>(0);
  const [coverUrl, setCoverUrl] = useState<string>('');
  const [fileName, setFileName] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [processedBook, setProcessedBook] = useState<StoredBook | null>(null);
  const [isFormatMenuOpen, setIsFormatMenuOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const formatDropdownRef = useRef<HTMLDivElement>(null);

  // Complete reset of modal state so no previous file lingers
  const resetForm = () => {
    setTitle('');
    setAuthor('');
    setFormat('manga');
    setReadingMode('rtl');
    setTotalPages(0);
    setCoverUrl('');
    setFileName('');
    setIsProcessing(false);
    setImportError(null);
    setProcessedBook(null);
    setIsFormatMenuOpen(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Block background scroll and close dropdown/modal on mobile Back
  useEffect(() => {
    if (!isOpen) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    pushNavigationEntry();
    const unregister = registerBackHandler(() => {
      onClose();
      return true;
    });
    return () => {
      document.body.style.overflow = originalOverflow;
      unregister();
    };
  }, [isOpen, onClose]);

  // Close format dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        formatDropdownRef.current &&
        !formatDropdownRef.current.contains(event.target as Node)
      ) {
        setIsFormatMenuOpen(false);
      }
    };
    if (isFormatMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isFormatMenuOpen]);

  if (!isOpen) return null;

  const handleClose = () => {
    resetForm();
    onClose();
  };

  // Helper to change format and automatically enforce its locked reading mode
  const handleSelectFormat = (selectedFormat: BookFormat) => {
    setFormat(selectedFormat);
    const matched = formatDefinitions.find((def) => def.id === selectedFormat);
    if (matched) {
      setReadingMode(matched.readingMode);
    }
    setIsFormatMenuOpen(false);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset previous selection completely so only ONE file is handled at a time
    setProcessedBook(null);
    setImportError(null);
    setCoverUrl('');
    setTitle('');
    setAuthor('');
    setTotalPages(0);

    setFileName(file.name);
    setIsProcessing(true);

    try {
      const result = await processLocalFile(file);
      setProcessedBook(result);
      setTitle(result.title);
      setAuthor(
        result.author &&
          result.author !== 'Autor Desconocido' &&
          result.author !== 'Documento PDF' &&
          result.author !== 'Texto Local' &&
          result.author !== 'Cómic Local'
          ? result.author
          : ''
      );
      setFormat(result.format);
      setReadingMode(result.readingMode);
      setTotalPages(result.totalPages);
      setCoverUrl(result.coverUrl);
    } catch (err) {
      console.error('Error processing local file:', err);
      setFileName('');
      setImportError(
        err instanceof Error
          ? err.message
          : 'No se pudo leer este archivo. Verifica que no esté dañado.'
      );
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!processedBook || !title.trim() || isProcessing) return;

    const newBook: Book = {
      ...processedBook,
      id: processedBook.id || `local-${Date.now()}`,
      title: title.trim(),
      author: author.trim() || processedBook.author || 'Autor Desconocido',
      format,
      readingMode,
      coverUrl: coverUrl || processedBook.coverUrl || DEFAULT_BOOK_COVER,
      totalPages: Math.max(1, processedBook.totalPages || totalPages || 1),
      currentPage: 1,
      category:
        format === 'manga'
          ? 'Manga Importado'
          : format === 'comic'
          ? 'Cómic Occidental'
          : format === 'webtoon'
          ? 'Webtoon'
          : format === 'pdf'
          ? 'Documentos PDF'
          : 'Novela / Texto',
      isFavorite: false,
      lastReadDate: 'Recién añadido',
      fileSize: processedBook.fileSize || 'Local',
      description: processedBook.description || `Archivo procesado localmente en tu teléfono.`,
      pages: processedBook.pages || [],
      textContent: processedBook.textContent || [],
    };

    onAddBook(newBook);
    resetForm();
    onClose();
  };

  const currentFormatDef =
    formatDefinitions.find((def) => def.id === format) || formatDefinitions[0];
  const CurrentIcon = currentFormatDef.icon;

  const modalContent = (
    <div
      onClick={handleClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overscroll-none select-none animate-fade-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
        className="w-full max-w-md border rounded-3xl p-5 space-y-4 shadow-2xl animate-modal-pop max-h-[90vh] overflow-y-auto no-scrollbar transition-colors"
      >
        {/* Header */}
        <div style={{ borderColor: 'var(--border-subtle)' }} className="flex items-center justify-between border-b pb-3">
          <div className="flex items-center gap-2">
            <div
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--accent)',
              }}
              className="w-8 h-8 rounded-xl flex items-center justify-center font-bold"
            >
              <Upload size={17} />
            </div>
            <div>
              <h3 style={{ color: 'var(--text-primary)' }} className="text-sm font-bold">
                Importar Documento o Cómic
              </h3>
              <p style={{ color: 'var(--text-muted)' }} className="text-[11px]">
                1 archivo a la vez • Memoria local
              </p>
            </div>
          </div>
          <button
            onClick={handleClose}
            aria-label="Cerrar modal"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-secondary)',
            }}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:opacity-100 transition active:scale-90"
          >
            <X size={15} />
          </button>
        </div>

        {/* Drag / File zone */}
        <label
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-input)',
          }}
          className="border-2 border-dashed rounded-2xl p-4 flex flex-col items-center justify-center gap-2 text-center cursor-pointer hover:opacity-90 transition relative"
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple={false}
            accept=".pdf,.epub,.cbz,.cbr,.zip,.txt,.md,image/*"
            onChange={handleFileSelect}
            className="hidden"
          />

          {isProcessing ? (
            <div className="flex flex-col items-center gap-2 py-2">
              <Loader2 size={28} className="animate-spin text-[var(--accent)]" />
              <p className="text-xs font-semibold text-[var(--accent)]">
                Procesando archivo y extrayendo páginas...
              </p>
            </div>
          ) : (
            <>
              <FolderArchive size={26} style={{ color: 'var(--accent)' }} />
              <div>
                <p style={{ color: 'var(--text-primary)' }} className="text-xs font-semibold">
                  {fileName ? (
                    <span className="flex items-center justify-center gap-1.5 text-emerald-400">
                      <CheckCircle size={14} /> {fileName}
                    </span>
                  ) : (
                    'Toca para seleccionar archivo del dispositivo'
                  )}
                </p>
                <p style={{ color: 'var(--text-muted)' }} className="text-[10px] mt-0.5">
                  PDF, CBZ, ZIP, CBR, TXT o Imágenes
                </p>
              </div>
            </>
          )}
        </label>

        {/* File Processing Error Banner */}
        {importError && !isProcessing && (
          <div
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.1)',
              borderColor: 'rgba(239, 68, 68, 0.35)',
              color: 'var(--text-primary)',
            }}
            className="flex items-start gap-2.5 p-3 rounded-2xl border text-[11px]"
          >
            <AlertCircle size={16} className="text-red-400 flex-shrink-0 mt-0.5" />
            <p className="leading-relaxed">{importError}</p>
          </div>
        )}

        {/* Extracted Cover Preview Thumbnail */}
        {coverUrl && !isProcessing && (
          <div
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
            }}
            className="flex items-center gap-3 p-2.5 rounded-2xl border"
          >
            <img
              src={coverUrl}
              alt="Portada detectada"
              className="w-12 h-16 rounded-xl object-cover shadow-md flex-shrink-0"
            />
            <div className="text-[11px] min-w-0">
              <p
                style={{ color: 'var(--text-primary)' }}
                className="font-bold flex items-center gap-1"
              >
                <Sparkles size={12} className="text-[var(--accent)]" />
                Portada extraída con éxito
              </p>
              <p style={{ color: 'var(--text-muted)' }} className="truncate mt-0.5">
                {totalPages} {totalPages === 1 ? 'página detectada' : 'páginas detectadas'} • {processedBook?.fileSize || 'Local'}
              </p>
            </div>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label style={{ color: 'var(--text-secondary)' }} className="font-medium block mb-1">
              Título de la Obra
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Mi Obra Favorita - Vol. 1"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full px-3 py-2 border rounded-xl focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
            />
          </div>

          <div>
            <label style={{ color: 'var(--text-secondary)' }} className="font-medium block mb-1">
              Autor o Creador
            </label>
            <input
              type="text"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="Ej. Autor o ilustrador"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full px-3 py-2 border rounded-xl focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
            />
          </div>

          {/* DESPLEGABLE MEJORADO DE FORMATO */}
          <div className="relative" ref={formatDropdownRef}>
            <label style={{ color: 'var(--text-secondary)' }} className="font-medium block mb-1">
              Formato de Lectura
            </label>
            <button
              type="button"
              onClick={() => setIsFormatMenuOpen((prev) => !prev)}
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full px-3 py-2.5 border rounded-xl flex items-center justify-between transition focus:outline-none focus:ring-1 focus:ring-[var(--accent)] shadow-sm active:scale-[0.99]"
            >
              <div className="flex items-center gap-2.5">
                <div
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--accent)',
                  }}
                  className="w-7 h-7 rounded-lg flex items-center justify-center font-bold"
                >
                  <CurrentIcon size={15} />
                </div>
                <div className="text-left">
                  <p className="font-bold text-xs leading-none">{currentFormatDef.title}</p>
                  <p style={{ color: 'var(--text-muted)' }} className="text-[10px] mt-0.5 leading-none">
                    {currentFormatDef.tag}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--accent)',
                    borderColor: 'var(--border-subtle)',
                  }}
                  className="px-2 py-0.5 rounded-md text-[10px] font-bold border uppercase tracking-wider"
                >
                  {currentFormatDef.readingMode.toUpperCase()}
                </span>
                {isFormatMenuOpen ? (
                  <ChevronUp size={16} style={{ color: 'var(--text-secondary)' }} />
                ) : (
                  <ChevronDown size={16} style={{ color: 'var(--text-secondary)' }} />
                )}
              </div>
            </button>

            {/* Menu Desplegable de Formatos */}
            {isFormatMenuOpen && (
              <div
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
                className="absolute left-0 right-0 top-full mt-1.5 z-40 border rounded-2xl p-1.5 shadow-2xl backdrop-blur-xl space-y-1 max-h-56 overflow-y-auto no-scrollbar animate-modal-pop"
              >
                {formatDefinitions.map((item) => {
                  const isSelected = format === item.id;
                  const ItemIcon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectFormat(item.id)}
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
                      className="w-full flex items-center justify-between p-2 rounded-xl border text-left transition hover:bg-white/5 active:scale-[0.98]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          style={{
                            backgroundColor: isSelected ? 'var(--accent)' : 'var(--bg-input)',
                            color: isSelected ? 'var(--accent-text)' : 'var(--text-secondary)',
                          }}
                          className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 transition"
                        >
                          <ItemIcon size={14} />
                        </div>
                        <div className="truncate">
                          <p
                            style={{
                              color: isSelected ? 'var(--accent)' : 'var(--text-primary)',
                              fontWeight: isSelected ? 'bold' : '500',
                            }}
                            className="text-xs truncate"
                          >
                            {item.title}
                          </p>
                          <p style={{ color: 'var(--text-muted)' }} className="text-[10px] truncate">
                            {item.subtitle}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-shrink-0 pl-2">
                        <span
                          style={{
                            backgroundColor: 'var(--bg-input)',
                            color: 'var(--text-muted)',
                          }}
                          className="px-1.5 py-0.5 rounded text-[9px] font-mono"
                        >
                          {item.tag}
                        </span>
                        {isSelected && (
                          <Check size={14} style={{ color: 'var(--accent)' }} strokeWidth={2.5} />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* SENTIDO DE LECTURA (BLOQUEADO: DEPENDE DEL FORMATO) */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label style={{ color: 'var(--text-secondary)' }} className="font-medium flex items-center gap-1.5">
                <Lock size={12} style={{ color: 'var(--accent)' }} />
                Sentido de Lectura
              </label>
              <span className="text-[10px] text-[var(--accent)] font-medium">Definido por el formato</span>
            </div>
            <div
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
              }}
              className="w-full px-3 py-2 border rounded-xl flex items-center justify-between opacity-85 cursor-not-allowed select-none"
            >
              <div className="flex items-center gap-2">
                <Compass size={15} style={{ color: 'var(--accent)' }} />
                <span style={{ color: 'var(--text-primary)' }} className="font-semibold text-xs">
                  {currentFormatDef.readingModeLabel}
                </span>
              </div>
              <span
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--accent)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="px-2 py-0.5 rounded-md text-[10px] font-bold border uppercase tracking-wider"
              >
                {currentFormatDef.readingMode.toUpperCase()}
              </span>
            </div>
            <p style={{ color: 'var(--text-muted)' }} className="text-[10px] mt-1">
              Se ajusta de forma automática para {currentFormatDef.title}
            </p>
          </div>

          {/* NÚMERO DE PÁGINAS (BLOQUEADO: DEFINIDO POR EL DOCUMENTO) */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label style={{ color: 'var(--text-secondary)' }} className="font-medium flex items-center gap-1.5">
                <Layers size={12} style={{ color: 'var(--accent)' }} />
                Páginas del Documento
              </label>
              <span className="text-[10px] text-[var(--accent)] font-medium">Detectado en el archivo</span>
            </div>
            <div
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
              }}
              className="w-full px-3 py-2 border rounded-xl flex items-center justify-between opacity-85 cursor-not-allowed select-none"
            >
              <div className="flex items-center gap-2">
                <FileCheck
                  size={15}
                  style={{ color: totalPages > 0 && fileName ? '#10b981' : 'var(--text-muted)' }}
                />
                <span style={{ color: 'var(--text-primary)' }} className="font-semibold text-xs">
                  {fileName ? `${totalPages} ${totalPages === 1 ? 'página extraída' : 'páginas extraídas'}` : '-- páginas'}
                </span>
              </div>
              <span
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  color: fileName ? '#10b981' : 'var(--text-muted)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="px-2 py-0.5 rounded-md text-[10px] font-bold border"
              >
                {fileName ? 'Automático' : 'Pendiente'}
              </span>
            </div>
            <p style={{ color: 'var(--text-muted)' }} className="text-[10px] mt-1">
              {fileName
                ? `Total verificado directamente del archivo.`
                : 'Se calculará automáticamente al cargar el documento.'}
            </p>
          </div>

          {/* Botones de Acción */}
          <div className="pt-2 flex gap-2">
            <button
              type="button"
              onClick={handleClose}
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="flex-1 py-2.5 rounded-xl border hover:opacity-100 font-medium transition active:scale-95"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isProcessing || !processedBook || !title.trim()}
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-text)',
              }}
              className="flex-1 py-2.5 rounded-xl font-bold transition shadow-md active:scale-95 disabled:opacity-40"
            >
              Guardar en Teléfono
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : null;
};

export default ImportModal;
