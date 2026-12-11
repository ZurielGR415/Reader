import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Smartphone,
  Eye,
  Database,
  ShieldCheck,
  Check,
  Download,
  Upload,
  FileJson,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import type { ReaderSettings, ReaderTheme } from '../types/reader';
import { db, type ApiSource, type StoredBook } from '../db/readerDb';
import { pushNavigationEntry, registerBackHandler } from '../services/backButtonManager';

interface SettingsViewProps {
  settings: ReaderSettings;
  onUpdateSettings: (newSettings: Partial<ReaderSettings>) => void;
  totalBooks: number;
  onReloadDatabase?: () => Promise<void> | void;
}

interface BackupPayload {
  version: number;
  exportDate: string;
  appName: string;
  settings?: ReaderSettings;
  books?: Array<Omit<StoredBook, 'fileData'> & { fileData?: unknown }>;
  collections?: any[];
  bookmarks?: any[];
  apiSources?: ApiSource[];
}

function isBinaryFileData(value: unknown): value is Blob | ArrayBuffer {
  if (!value || typeof value !== 'object') return false;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return true;
  if (value instanceof ArrayBuffer) return true;
  return false;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  totalBooks,
  onReloadDatabase,
}) => {
  const [backupToast, setBackupToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const [pendingBackup, setPendingBackup] = useState<BackupPayload | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreSuccess, setRestoreSuccess] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showBackupToast = (text: string, isError: boolean = false) => {
    setBackupToast({ text, isError });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setBackupToast(null), 3500);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Close Restore Modal on Android Back button / gesture
  useEffect(() => {
    if (!pendingBackup) return;
    pushNavigationEntry();
    const unregister = registerBackHandler(() => {
      if (!isRestoring) {
        setPendingBackup(null);
      }
      return true;
    });
    return () => unregister();
  }, [pendingBackup, isRestoring]);

  // EXPORT BACKUP TO JSON FILE (strips non-serializable binary fileData cleanly)
  const handleExportBackup = async () => {
    try {
      const allBooks = await db.books.toArray();
      const allCollections = await db.collections.toArray();
      const allBookmarks = await db.bookmarks.toArray();
      const allApiSources = await db.apiSources.toArray();

      const sanitizedBooks = allBooks.map((book) => {
        const copy: Partial<StoredBook> = { ...book };
        delete copy.fileData;
        return copy as Omit<StoredBook, 'fileData'>;
      });

      const backupData: BackupPayload = {
        version: 2,
        exportDate: new Date().toISOString(),
        appName: 'Lumina Reader',
        settings,
        books: sanitizedBooks,
        collections: allCollections,
        bookmarks: allBookmarks,
        apiSources: allApiSources,
      };

      const jsonStr = JSON.stringify(backupData, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `lumina-reader-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      showBackupToast('Copia de seguridad exportada con éxito');
    } catch (err) {
      console.error('Error generating backup:', err);
      showBackupToast('Error al exportar la copia de seguridad.', true);
    }
  };

  // TRIGGER RESTORE FILE PICKER
  const handleTriggerRestore = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  // READ AND PARSE RESTORE FILE
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed: BackupPayload = JSON.parse(text);

      if (!parsed.books && !parsed.collections && !parsed.apiSources) {
        showBackupToast(
          'El archivo no es una copia de seguridad válida de Lumina Reader.',
          true
        );
        return;
      }

      setPendingBackup(parsed);
      setRestoreMode('merge');
      setRestoreSuccess(false);
    } catch (err) {
      console.error('Error parsing backup JSON:', err);
      showBackupToast('El archivo seleccionado no tiene un formato JSON válido.', true);
    }
  };

  // EXECUTE RESTORE (preserves local binary fileData in both merge and replace modes)
  const handleExecuteRestore = async () => {
    if (!pendingBackup) return;
    setIsRestoring(true);

    try {
      // Always snapshot existing books first so local binary fileData is never wiped on restore
      const existingBooksMap = new Map<string, StoredBook>();
      const existingBooks = await db.books.toArray();
      for (const b of existingBooks) {
        existingBooksMap.set(b.id, b);
      }

      const existingBookmarkKeys = new Set<string>();
      if (restoreMode === 'merge') {
        const existingBookmarks = await db.bookmarks.toArray();
        for (const bm of existingBookmarks) {
          existingBookmarkKeys.add(`${bm.bookId}:${bm.page}`);
        }
      } else {
        await db.books.clear();
        await db.collections.clear();
        await db.bookmarks.clear();
        await db.apiSources.clear();
      }

      // Restore Books safely without overwriting local binary fileData with `{}` or undefined
      if (pendingBackup.books && pendingBackup.books.length > 0) {
        const safeBooks: StoredBook[] = pendingBackup.books.map((rawBook) => {
          const { fileData: rawFileData, ...rest } = rawBook;
          const localMatch = existingBooksMap.get(rest.id);
          const preservedFileData = isBinaryFileData(rawFileData)
            ? rawFileData
            : localMatch?.fileData;
          return {
            ...rest,
            addedAt: typeof rest.addedAt === 'number' ? rest.addedAt : Date.now(),
            ...(preservedFileData ? { fileData: preservedFileData } : {}),
          } as StoredBook;
        });
        await db.books.bulkPut(safeBooks);
      }

      // Restore Collections
      if (pendingBackup.collections && pendingBackup.collections.length > 0) {
        await db.collections.bulkPut(pendingBackup.collections);
      }

      // Restore Bookmarks (deduplicate by bookId:page and omit ++id in merge mode to avoid collisions)
      if (pendingBackup.bookmarks && pendingBackup.bookmarks.length > 0) {
        if (restoreMode === 'merge') {
          const bookmarksToAdd = [];
          for (const rawBm of pendingBackup.bookmarks) {
            if (
              !rawBm ||
              typeof rawBm.bookId !== 'string' ||
              typeof rawBm.page !== 'number'
            ) {
              continue;
            }
            const key = `${rawBm.bookId}:${rawBm.page}`;
            if (existingBookmarkKeys.has(key)) continue;
            existingBookmarkKeys.add(key);
            const bmCopy = { ...rawBm };
            delete bmCopy.id;
            bookmarksToAdd.push(bmCopy);
          }
          if (bookmarksToAdd.length > 0) {
            await db.bookmarks.bulkAdd(bookmarksToAdd);
          }
        } else {
          await db.bookmarks.bulkPut(pendingBackup.bookmarks);
        }
      }

      // Restore saved Explore API sources
      if (pendingBackup.apiSources && pendingBackup.apiSources.length > 0) {
        await db.apiSources.bulkPut(pendingBackup.apiSources);
      }

      // Restore Settings if present
      if (pendingBackup.settings) {
        onUpdateSettings(pendingBackup.settings);
      }

      // Notify App to refresh state from Dexie
      if (onReloadDatabase) {
        await onReloadDatabase();
      }

      setRestoreSuccess(true);
      setTimeout(() => {
        setPendingBackup(null);
        setIsRestoring(false);
        setRestoreSuccess(false);
      }, 2000);
    } catch (err) {
      console.error('Error restoring backup:', err);
      showBackupToast('Ocurrió un error al restaurar los datos en el dispositivo.', true);
      setIsRestoring(false);
    }
  };

  return (
    <div
      style={{
        paddingTop: 'max(2rem, calc(env(safe-area-inset-top, 0px) + 0.75rem))',
      }}
      className="w-full min-w-0 pb-28 px-4 max-w-2xl mx-auto space-y-5 animate-fade-in text-xs transition-colors duration-200"
    >
      {/* Toast Alert */}
      {backupToast && (
        <div
          className={`fixed top-5 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 border text-xs px-4 py-2 rounded-full shadow-2xl backdrop-blur-md flex items-center gap-2 animate-fade-in pointer-events-none max-w-[90vw] ${
            backupToast.isError
              ? 'border-red-500/50 text-red-300'
              : 'border-emerald-500/50 text-emerald-300'
          }`}
        >
          {backupToast.isError ? (
            <AlertCircle size={15} className="text-red-400 flex-shrink-0" />
          ) : (
            <CheckCircle2 size={15} className="text-emerald-400 flex-shrink-0" />
          )}
          <span className="font-semibold truncate">{backupToast.text}</span>
        </div>
      )}

      {/* Hidden file input for restore */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Title */}
      <div>
        <h2 style={{ color: 'var(--text-primary)' }} className="text-base font-bold">
          Ajustes & Ergonomía Móvil
        </h2>
        <p style={{ color: 'var(--text-muted)' }} className="text-[11px]">
          Personaliza la apariencia y el comportamiento según tus hábitos de lectura.
        </p>
      </div>

      {/* Group 1: Visual y Temas */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
        className="border rounded-2xl p-4 space-y-3.5 shadow-sm transition-colors"
      >
        <h3
          style={{ color: 'var(--accent)' }}
          className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5"
        >
          <Eye size={14} />
          Tema Visual & Cuidado Ocular
        </h3>

        <div>
          <p style={{ color: 'var(--text-primary)' }} className="font-semibold mb-2">
            Selecciona el Tema de la Aplicación
          </p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              {
                id: 'dark' as ReaderTheme,
                label: 'Sumi Ink',
                desc: 'Carbón cálido',
                bgPreview: '#151413',
                borderPreview: '#2d2b27',
                textColor: '#f5f0e6',
              },
              {
                id: 'amoled' as ReaderTheme,
                label: 'Tinta Pura',
                desc: 'OLED absoluto',
                bgPreview: '#000000',
                borderPreview: '#242220',
                textColor: '#f5f0e6',
              },
              {
                id: 'sepia' as ReaderTheme,
                label: 'Papel Washi',
                desc: 'Taller artesanal',
                bgPreview: '#f6f1e7',
                borderPreview: '#ded3bf',
                textColor: '#2d261e',
              },
              {
                id: 'light' as ReaderTheme,
                label: 'Lino & Algodón',
                desc: 'Papel claro',
                bgPreview: '#faf8f5',
                borderPreview: '#e4ddd2',
                textColor: '#1e1b18',
              },
            ].map((t) => {
              const isSelected = settings.defaultTheme === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => onUpdateSettings({ defaultTheme: t.id })}
                  style={{
                    backgroundColor: t.bgPreview,
                    borderColor: isSelected ? 'var(--accent)' : t.borderPreview,
                    color: t.textColor,
                  }}
                  className={`p-3 rounded-xl border text-left transition-all duration-150 active:scale-95 shadow-sm relative flex flex-col justify-between h-20 ${
                    isSelected ? 'ring-2 ring-[var(--accent)] font-bold scale-[1.02]' : 'hover:opacity-90'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold">{t.label}</span>
                    {isSelected && (
                      <span
                        style={{
                          backgroundColor: 'var(--accent)',
                          color: 'var(--accent-text)',
                        }}
                        className="w-4 h-4 rounded-full flex items-center justify-center text-[10px]"
                      >
                        <Check size={11} strokeWidth={3} />
                      </span>
                    )}
                  </div>
                  <div className="text-[9px] opacity-70 mt-1">{t.desc}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Group 2: Ergonomía y Gestos */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
        className="border rounded-2xl p-4 space-y-3.5 shadow-sm transition-colors"
      >
        <h3
          style={{ color: 'var(--accent)' }}
          className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5"
        >
          <Smartphone size={14} />
          Ergonomía y Zonas de Toque
        </h3>

        {/* Left-handed mode */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p style={{ color: 'var(--text-primary)' }} className="font-semibold text-xs">
                Modo para Zurdos
              </p>
              <p style={{ color: 'var(--text-muted)' }} className="text-[11px]">
                Invierte las zonas táctiles para avanzar con el pulgar izquierdo y reubica los controles inferiores.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.invertTapZones}
              onClick={() =>
                onUpdateSettings({ invertTapZones: !settings.invertTapZones })
              }
              style={{
                backgroundColor: settings.invertTapZones ? 'var(--accent)' : 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
              className="w-11 h-6 rounded-full transition-colors relative border shadow-sm flex-shrink-0"
              aria-label="Alternar modo para zurdos"
            >
              <div
                className={`w-4 h-4 rounded-full bg-white transition-transform absolute top-0.5 ${
                  settings.invertTapZones ? 'right-0.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <div
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
            }}
            className="p-2 rounded-xl border text-[11px] flex items-center justify-between"
          >
            <span style={{ color: 'var(--text-secondary)' }}>Mapeo activo:</span>
            <span
              style={{ color: settings.invertTapZones ? 'var(--accent)' : 'var(--text-muted)' }}
              className="font-medium text-[10px]"
            >
              {settings.invertTapZones
                ? 'Izquierda = Avanzar | Derecha = Atrás'
                : 'Izquierda = Atrás | Derecha = Avanzar'}
            </span>
          </div>
        </div>

        {/* Keep screen awake */}
        <div
          style={{ borderColor: 'var(--border-subtle)' }}
          className="flex items-center justify-between gap-3 border-t pt-3"
        >
          <div className="min-w-0">
            <p style={{ color: 'var(--text-primary)' }} className="font-semibold">
              Mantener Pantalla Activa
            </p>
            <p style={{ color: 'var(--text-muted)' }} className="text-[11px]">
              Evita que el teléfono se bloquee durante la lectura.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.keepScreenAwake}
            aria-label="Alternar mantener pantalla activa"
            onClick={() =>
              onUpdateSettings({ keepScreenAwake: !settings.keepScreenAwake })
            }
            style={{
              backgroundColor: settings.keepScreenAwake ? 'var(--accent)' : 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
            className="w-11 h-6 rounded-full transition-colors relative border shadow-sm flex-shrink-0"
          >
            <div
              className={`w-4 h-4 rounded-full bg-white transition-transform absolute top-0.5 ${
                settings.keepScreenAwake ? 'right-0.5' : 'left-0.5'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Group 3: Copia de Seguridad y Restauración (BACKUP & RESTORE) */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
        className="border rounded-2xl p-4 space-y-3.5 shadow-sm transition-colors"
      >
        <div>
          <h3
            style={{ color: 'var(--accent)' }}
            className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5"
          >
            <Database size={14} />
            Copia de Seguridad y Datos Locales
          </h3>
          <p style={{ color: 'var(--text-muted)' }} className="text-[11px] mt-0.5 leading-relaxed">
            Respalda en <code className="font-mono">.json</code> tus metadatos, progreso, colecciones,
            marcadores, fuentes API y ajustes. Los archivos binarios (PDF/CBZ) permanecen en el
            almacenamiento local del dispositivo.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          {/* Exportar */}
          <button
            onClick={handleExportBackup}
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            className="p-3 rounded-2xl border text-left transition hover:border-[var(--accent)]/50 active:scale-95 space-y-1.5 group"
          >
            <div
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--accent)',
              }}
              className="w-8 h-8 rounded-xl flex items-center justify-center font-bold"
            >
              <Download size={16} />
            </div>
            <div>
              <p className="font-bold text-xs">Exportar Backup</p>
              <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                Descargar archivo .json
              </p>
            </div>
          </button>

          {/* Restaurar */}
          <button
            onClick={handleTriggerRestore}
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            className="p-3 rounded-2xl border text-left transition hover:border-[var(--accent)]/50 active:scale-95 space-y-1.5 group"
          >
            <div
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: '#34d399',
              }}
              className="w-8 h-8 rounded-xl flex items-center justify-center font-bold"
            >
              <Upload size={16} />
            </div>
            <div>
              <p className="font-bold text-xs">Restaurar Backup</p>
              <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                Cargar desde .json
              </p>
            </div>
          </button>
        </div>

        <div
          style={{ borderColor: 'var(--border-subtle)' }}
          className="border-t pt-3 flex items-center justify-between text-[11px]"
        >
          <span style={{ color: 'var(--text-secondary)' }}>Títulos en tu dispositivo</span>
          <span style={{ color: 'var(--text-primary)' }} className="font-bold">
            {totalBooks} {totalBooks === 1 ? 'obra' : 'obras'}
          </span>
        </div>
      </div>

      {/* Group 4: Privacidad y Arquitectura */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
        className="p-4 border rounded-2xl space-y-2 transition-colors"
      >
        <div style={{ color: 'var(--accent)' }} className="flex items-center gap-2 font-bold">
          <ShieldCheck size={16} />
          <span>Privacidad Absoluta (Offline-First)</span>
        </div>
        <p style={{ color: 'var(--text-muted)' }} className="text-[11px] leading-relaxed">
          Lumina Reader almacena todos tus libros, cómics y documentos exclusivamente
          dentro del almacenamiento de tu dispositivo. No requiere conexión a internet
          ni envía datos a servidores externos.
        </p>
      </div>

      {/* MODAL DE CONFIRMACIÓN DE RESTAURACIÓN */}
      {pendingBackup &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => !isRestoring && setPendingBackup(null)}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overscroll-none select-none animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full max-w-sm border rounded-3xl p-5 shadow-2xl animate-modal-pop space-y-4"
            >
              {restoreSuccess ? (
                <div className="py-6 text-center space-y-2 animate-fade-in">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 mx-auto flex items-center justify-center">
                    <CheckCircle2 size={32} />
                  </div>
                  <h3 className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                    ¡Restauración Completada!
                  </h3>
                  <p style={{ color: 'var(--text-muted)' }} className="text-xs">
                    Tu biblioteca y colecciones se han actualizado con éxito.
                  </p>
                </div>
              ) : (
                <>
                  <div
                    style={{ borderColor: 'var(--border-subtle)' }}
                    className="flex items-center justify-between border-b pb-3"
                  >
                    <div className="flex items-center gap-2">
                      <div
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          color: '#34d399',
                        }}
                        className="w-8 h-8 rounded-xl flex items-center justify-center font-bold"
                      >
                        <FileJson size={18} />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                          Restaurar Copia
                        </h3>
                        <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                          {pendingBackup.exportDate
                            ? `Respaldo del ${new Date(pendingBackup.exportDate).toLocaleDateString()}`
                            : 'Respaldo verificado'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingBackup(null)}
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

                  {/* Resumen del contenido detectado en el archivo */}
                  <div
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                    }}
                    className="p-3 rounded-2xl border space-y-2 text-xs"
                  >
                    <p style={{ color: 'var(--text-secondary)' }} className="font-semibold text-[11px]">
                      Contenido encontrado en el archivo:
                    </p>
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="p-2 rounded-xl bg-black/20 border border-white/5">
                        <p className="font-bold text-sm text-[var(--accent)]">
                          {pendingBackup.books?.length || 0}
                        </p>
                        <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                          Libros
                        </p>
                      </div>
                      <div className="p-2 rounded-xl bg-black/20 border border-white/5">
                        <p className="font-bold text-sm" style={{ color: 'var(--text-secondary)' }}>
                          {pendingBackup.collections?.length || 0}
                        </p>
                        <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                          Colecciones
                        </p>
                      </div>
                      <div className="p-2 rounded-xl bg-black/20 border border-white/5">
                        <p className="font-bold text-sm text-amber-400">
                          {pendingBackup.bookmarks?.length || 0}
                        </p>
                        <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                          Marcadores
                        </p>
                      </div>
                    </div>
                    <p
                      style={{ color: 'var(--text-muted)' }}
                      className="text-[10px] leading-relaxed pt-1"
                    >
                      Este archivo <code className="font-mono">.json</code> restaura metadatos,
                      progreso, colecciones, marcadores, fuentes API y ajustes. Los binarios
                      PDF/CBZ locales existentes en este dispositivo se conservan, pero no se
                      incluyen dentro del <code className="font-mono">.json</code>.
                    </p>
                  </div>

                  {/* Selector de modo de restauración */}
                  <div className="space-y-1.5">
                    <label style={{ color: 'var(--text-secondary)' }} className="text-[11px] font-semibold">
                      Modo de Restauración:
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setRestoreMode('merge')}
                        style={
                          restoreMode === 'merge'
                            ? {
                                backgroundColor: 'var(--bg-elevated)',
                                borderColor: 'var(--accent)',
                                color: 'var(--accent)',
                              }
                            : {
                                backgroundColor: 'var(--bg-input)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-secondary)',
                              }
                        }
                        className="p-2.5 rounded-xl border text-left transition text-xs font-semibold"
                      >
                        <div className="flex items-center justify-between">
                          <span>Combinar</span>
                          {restoreMode === 'merge' && <Check size={14} />}
                        </div>
                        <p style={{ color: 'var(--text-muted)' }} className="text-[10px] font-normal mt-0.5">
                          Conserva tus datos actuales y suma los del archivo sin duplicar marcadores
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setRestoreMode('replace')}
                        style={
                          restoreMode === 'replace'
                            ? {
                                backgroundColor: 'var(--bg-elevated)',
                                borderColor: '#ef4444',
                                color: '#ef4444',
                              }
                            : {
                                backgroundColor: 'var(--bg-input)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-secondary)',
                              }
                        }
                        className="p-2.5 rounded-xl border text-left transition text-xs font-semibold"
                      >
                        <div className="flex items-center justify-between">
                          <span>Reemplazar</span>
                          {restoreMode === 'replace' && <Check size={14} />}
                        </div>
                        <p style={{ color: 'var(--text-muted)' }} className="text-[10px] font-normal mt-0.5">
                          Sustituye catálogo y listas por la copia (conserva archivos locales coincidentes)
                        </p>
                      </button>
                    </div>
                  </div>

                  {/* Buttons */}
                  <div className="pt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={isRestoring}
                      onClick={() => setPendingBackup(null)}
                      style={{
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                      className="flex-1 py-2.5 rounded-xl border font-medium text-xs active:scale-95 transition"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={isRestoring}
                      onClick={handleExecuteRestore}
                      style={{
                        backgroundColor: 'var(--accent)',
                        color: 'var(--accent-text)',
                      }}
                      className="flex-1 py-2.5 rounded-xl font-bold text-xs shadow-md active:scale-95 transition disabled:opacity-50"
                    >
                      {isRestoring ? 'Restaurando...' : 'Confirmar'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default SettingsView;
