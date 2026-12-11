import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  FolderArchive,
  FolderX,
  Plus,
  Pencil,
  Trash2,
  ArrowLeft,
  BookOpen,
  Search,
  Check,
  X,
  Layers,
  Sparkles,
  Image as ImageIcon,
  CheckSquare,
  Square,
  Heart,
} from 'lucide-react';
import type { Book, Collection } from '../types/reader';
import { db, getLocalCollections } from '../db/readerDb';
import { BookCard } from '../components/library/BookCard';
import { registerBackHandler, pushNavigationEntry } from '../services/backButtonManager';

interface CollectionsViewProps {
  books: Book[];
  onSelectCollection?: (format: string) => void;
  onSelectBook?: (book: Book) => void;
  onToggleFavorite?: (bookId: string, e: React.MouseEvent) => void;
  onDeleteBook?: (book: Book, e: React.MouseEvent) => void;
}

const FAVORITES_COLLECTION_ID = 'permanent-favorites';

export const CollectionsView: React.FC<CollectionsViewProps> = ({
  books,
  onSelectBook,
  onToggleFavorite,
  onDeleteBook,
}) => {
  const [collections, setCollections] = useState<Collection[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCollection, setEditingCollection] = useState<Collection | null>(null);
  const [collectionToDelete, setCollectionToDelete] = useState<Collection | null>(null);

  // Form states for Create/Edit Modal
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formCoverUrl, setFormCoverUrl] = useState('');
  const [formSelectedBookIds, setFormSelectedBookIds] = useState<string[]>([]);
  const [formBookSearch, setFormBookSearch] = useState('');

  // Load collections from IndexedDB (and re-sync when books change, e.g. deletions or restores)
  useEffect(() => {
    let active = true;
    getLocalCollections().then(async (cols) => {
      // Filter out old hardcoded sample collections if they were in DB
      const valid = cols.filter(
        (c) => c.id !== 'col-manga-favorites' && c.id !== 'col-comics-superheroes'
      );
      if (valid.length !== cols.length) {
        try {
          await db.collections.delete('col-manga-favorites');
          await db.collections.delete('col-comics-superheroes');
        } catch {
          // ignore
        }
      }
      if (active) {
        setCollections(valid);
      }
    });
    return () => {
      active = false;
    };
  }, [books]);

  const validBookIds = useMemo(() => new Set(books.map((b) => b.id)), [books]);

  // Derive pruned collections during render so deleted book IDs never leak into counts or modals
  const syncedCollections = useMemo(
    () =>
      collections.map((col) => {
        const prunedIds = col.bookIds.filter((id) => validBookIds.has(id));
        return prunedIds.length === col.bookIds.length
          ? col
          : { ...col, bookIds: prunedIds };
      }),
    [collections, validBookIds]
  );

  // Mobile Back Button / Gesture Navigation for Collections
  useEffect(() => {
    if (isModalOpen || collectionToDelete || selectedCollectionId) {
      pushNavigationEntry();
      const unregister = registerBackHandler(() => {
        if (isModalOpen) {
          setIsModalOpen(false);
          return true;
        }
        if (collectionToDelete) {
          setCollectionToDelete(null);
          return true;
        }
        if (selectedCollectionId) {
          setSelectedCollectionId(null);
          return true;
        }
        return false;
      });
      return () => unregister();
    }
  }, [isModalOpen, collectionToDelete, selectedCollectionId]);

  const favoriteBooks = books.filter((b) => b.isFavorite);

  // Determine active collection being viewed in detail
  const isViewingFavorites = selectedCollectionId === FAVORITES_COLLECTION_ID;
  const activeCustomCollection =
    syncedCollections.find((c) => c.id === selectedCollectionId) || null;

  // Filter custom collections by search query
  const filteredCollections = syncedCollections.filter(
    (col) =>
      col.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (col.description && col.description.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  // Open modal for creation
  const handleOpenCreate = () => {
    setEditingCollection(null);
    setFormName('');
    setFormDescription('');
    setFormCoverUrl('');
    setFormSelectedBookIds([]);
    setFormBookSearch('');
    setIsModalOpen(true);
  };

  // Open modal for editing
  const handleOpenEdit = (col: Collection, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const validIds = new Set(books.map((b) => b.id));
    setEditingCollection(col);
    setFormName(col.name);
    setFormDescription(col.description || '');
    setFormCoverUrl(col.coverUrl || '');
    setFormSelectedBookIds(col.bookIds.filter((id) => validIds.has(id)));
    setFormBookSearch('');
    setIsModalOpen(true);
  };

  // Save collection (Create or Update)
  const handleSaveCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) return;

    // Default cover: if none provided, use the first selected book's cover
    let finalCover = formCoverUrl.trim();
    if (!finalCover && formSelectedBookIds.length > 0) {
      const firstBook = books.find((b) => b.id === formSelectedBookIds[0]);
      if (firstBook) finalCover = firstBook.coverUrl;
    }

    const now = Date.now();

    if (editingCollection) {
      // Update
      const updated: Collection = {
        ...editingCollection,
        name: formName.trim(),
        description: formDescription.trim(),
        coverUrl: finalCover,
        bookIds: formSelectedBookIds,
        updatedAt: now,
      };

      try {
        await db.collections.put(updated);
        setCollections((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      } catch (err) {
        console.error('Error updating collection:', err);
      }
    } else {
      // Create new
      const newCol: Collection = {
        id: `col-${now}-${Math.random().toString(36).substring(2, 6)}`,
        name: formName.trim(),
        description: formDescription.trim(),
        coverUrl: finalCover,
        bookIds: formSelectedBookIds,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await db.collections.put(newCol);
        setCollections((prev) => [newCol, ...prev]);
        setSelectedCollectionId(newCol.id);
      } catch (err) {
        console.error('Error creating collection:', err);
      }
    }

    setIsModalOpen(false);
  };

  // Delete collection
  const handleConfirmDeleteCollection = async () => {
    if (!collectionToDelete) return;
    const colId = collectionToDelete.id;
    try {
      await db.collections.delete(colId);
      setCollections((prev) => prev.filter((c) => c.id !== colId));
      if (selectedCollectionId === colId) {
        setSelectedCollectionId(null);
      }
    } catch (err) {
      console.error('Error deleting collection:', err);
    } finally {
      setCollectionToDelete(null);
    }
  };

  // Toggle book in modal
  const toggleBookSelection = (bookId: string) => {
    setFormSelectedBookIds((prev) =>
      prev.includes(bookId) ? prev.filter((id) => id !== bookId) : [...prev, bookId]
    );
  };

  // Filter books in the modal selector
  const modalAvailableBooks = books.filter(
    (b) =>
      b.title.toLowerCase().includes(formBookSearch.toLowerCase()) ||
      b.author.toLowerCase().includes(formBookSearch.toLowerCase())
  );

  return (
    <div
      style={{
        paddingTop: 'max(2rem, calc(env(safe-area-inset-top, 0px) + 0.75rem))',
      }}
      className="w-full min-w-0 pb-28 px-4 max-w-2xl mx-auto space-y-4 animate-fade-in text-xs transition-colors duration-200"
    >
      {/* ============================================================== */}
      {/* CASE A: DETALLE DE UNA COLECCIÓN (FAVORITOS O PERSONALIZADA)  */}
      {/* ============================================================== */}
      {selectedCollectionId ? (
        <div className="space-y-4 animate-fade-in">
          {/* Header Barra Superior */}
          <div className="flex items-center justify-between">
            <button
              onClick={() => setSelectedCollectionId(null)}
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="px-3 py-1.5 rounded-xl border flex items-center gap-1.5 font-semibold text-xs active:scale-95 transition shadow-sm"
            >
              <ArrowLeft size={15} />
              <span>Colecciones</span>
            </button>

            {/* Actions for custom collections (hidden for permanent Favorites) */}
            {!isViewingFavorites && activeCustomCollection && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={(e) => handleOpenEdit(activeCustomCollection, e)}
                  aria-label="Editar colección"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--accent)',
                  }}
                  className="w-10 h-10 rounded-xl border flex items-center justify-center transition active:scale-95"
                  title="Editar colección"
                >
                  <Pencil size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => setCollectionToDelete(activeCustomCollection)}
                  aria-label="Eliminar colección"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                    color: '#ef4444',
                  }}
                  className="w-10 h-10 rounded-xl border flex items-center justify-center transition active:scale-95"
                  title="Eliminar colección"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            )}
          </div>

          {/* Hero Banner de la Colección */}
          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
            }}
            className="p-4 rounded-3xl border shadow-lg relative overflow-hidden flex gap-4 items-center"
          >
            {/* Cover */}
            <div className="w-20 h-28 rounded-2xl overflow-hidden shadow-md flex-shrink-0 relative border border-white/10 bg-black/40">
              {isViewingFavorites ? (
                favoriteBooks.length > 0 ? (
                  <img
                    src={favoriteBooks[0].coverUrl}
                    alt="Favoritos"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-rose-400 p-2 bg-stone-900/60">
                    <Heart size={30} className="fill-rose-500/80 text-rose-400" />
                  </div>
                )
              ) : activeCustomCollection?.coverUrl ? (
                <img
                  src={activeCustomCollection.coverUrl}
                  alt={activeCustomCollection.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center text-[var(--accent)]/60 p-2">
                  <FolderArchive size={28} />
                </div>
              )}
            </div>

            {/* Info */}
            <div className="flex-1 min-w-0 space-y-1">
              <span
                style={
                  isViewingFavorites
                    ? {
                        backgroundColor: 'rgba(244, 63, 94, 0.15)',
                        color: '#fb7185',
                        borderColor: 'rgba(244, 63, 94, 0.3)',
                      }
                    : {
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--accent)',
                        borderColor: 'var(--border-subtle)',
                      }
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border"
              >
                {isViewingFavorites ? <Heart size={11} className="fill-rose-400 text-rose-400" /> : <Layers size={11} />}
                {isViewingFavorites ? 'Colección Permanente' : 'Colección Personalizada'}
              </span>

              <h2
                style={{
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-serif)',
                }}
                className="text-lg font-medium truncate leading-snug"
              >
                {isViewingFavorites ? 'Favoritos' : activeCustomCollection?.name}
              </h2>

              <p
                style={{ color: 'var(--text-secondary)' }}
                className="text-[11px] line-clamp-2 leading-relaxed"
              >
                {isViewingFavorites
                  ? 'Todos los títulos marcados con corazón en tu biblioteca.'
                  : activeCustomCollection?.description || 'Sin descripción.'}
              </p>

              <div className="pt-1 flex items-center gap-2">
                <span
                  style={{ color: 'var(--text-muted)' }}
                  className="text-[11px] font-medium"
                >
                  {(() => {
                    const count = isViewingFavorites
                      ? favoriteBooks.length
                      : activeCustomCollection
                        ? books.filter((b) => activeCustomCollection.bookIds.includes(b.id)).length
                        : 0;
                    return `${count} ${count === 1 ? 'título' : 'títulos'}`;
                  })()}
                </span>
                {!isViewingFavorites && activeCustomCollection && (
                  <button
                    onClick={() => handleOpenEdit(activeCustomCollection)}
                    style={{ color: 'var(--accent)' }}
                    className="text-[11px] font-bold hover:underline"
                  >
                    + Añadir / Quitar
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Grid de Libros de la Colección */}
          <div className="space-y-3 pt-1">
            <h3
              style={{ color: 'var(--text-primary)' }}
              className="text-xs font-bold uppercase tracking-wider"
            >
              Contenido (
              {isViewingFavorites
                ? favoriteBooks.length
                : activeCustomCollection
                ? books.filter((b) => activeCustomCollection.bookIds.includes(b.id)).length
                : 0}
              )
            </h3>

            {(isViewingFavorites
              ? favoriteBooks
              : books.filter((b) => activeCustomCollection?.bookIds.includes(b.id))
            ).length === 0 ? (
              <div
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="py-12 px-6 rounded-2xl border text-center space-y-3"
              >
                <div
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: isViewingFavorites ? '#fb7185' : 'var(--accent)',
                  }}
                  className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center font-bold"
                >
                  {isViewingFavorites ? <Heart size={22} className="fill-rose-400" /> : <BookOpen size={22} />}
                </div>
                <div>
                  <h4 style={{ color: 'var(--text-primary)' }} className="font-bold text-xs">
                    {isViewingFavorites
                      ? 'Aún no tienes libros en Favoritos'
                      : 'Esta colección no tiene libros todavía'}
                  </h4>
                  <p style={{ color: 'var(--text-muted)' }} className="text-[11px] mt-1">
                    {isViewingFavorites
                      ? 'Toca el icono de corazón en cualquier libro para añadirlo automáticamente aquí.'
                      : 'Pulsa el botón para seleccionar títulos de tu biblioteca.'}
                  </p>
                </div>
                {!isViewingFavorites && activeCustomCollection && (
                  <button
                    onClick={() => handleOpenEdit(activeCustomCollection)}
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-text)',
                    }}
                    className="px-4 py-2 rounded-xl font-bold text-xs shadow-md transition active:scale-95"
                  >
                    Añadir Libros a la Colección
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3.5">
                {(isViewingFavorites
                  ? favoriteBooks
                  : books.filter((b) => activeCustomCollection?.bookIds.includes(b.id))
                ).map((book) => (
                  <BookCard
                    key={book.id}
                    book={book}
                    viewMode="grid"
                    onSelect={(b) => onSelectBook && onSelectBook(b)}
                    onToggleFavorite={
                      onToggleFavorite ||
                      ((_, e) => {
                        e.stopPropagation();
                      })
                    }
                    onDeleteBook={onDeleteBook}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ============================================================== */
        /* CASE B: LISTA PRINCIPAL (FAVORITOS PERMANENTE + PERSONALIZADAS)*/
        /* ============================================================== */
        <div className="space-y-4">
          {/* Header Principal */}
          <div className="flex items-center justify-between">
            <div>
              <h2
                style={{ color: 'var(--text-primary)' }}
                className="text-base font-bold flex items-center gap-2"
              >
                <FolderArchive size={18} style={{ color: 'var(--accent)' }} />
                Mis Colecciones
              </h2>
              <p style={{ color: 'var(--text-muted)' }} className="text-[11px]">
                Organiza tus lecturas en listas personalizadas
              </p>
            </div>

            <button
              onClick={handleOpenCreate}
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-text)',
              }}
              className="flex items-center gap-1.5 font-bold text-xs px-3 py-1.5 rounded-xl shadow-md transition active:scale-95"
            >
              <Plus size={15} strokeWidth={2.5} />
              <span>Nueva</span>
            </button>
          </div>

          {/* Search Bar de Colecciones */}
          <div className="relative">
            <div
              style={{ color: 'var(--text-muted)' }}
              className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none"
            >
              <Search size={15} />
            </div>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar entre tus colecciones..."
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full pl-9 pr-8 py-2 border rounded-xl text-xs placeholder:opacity-50 focus:outline-none focus:ring-1 focus:ring-[var(--accent)] shadow-inner"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                style={{ color: 'var(--text-muted)' }}
                className="absolute inset-y-0 right-0 pr-3 flex items-center"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* 1. COLECCIÓN PERMANENTE: FAVORITOS (NO SE PUEDE ELIMINAR) */}
          <div
            onClick={() => setSelectedCollectionId(FAVORITES_COLLECTION_ID)}
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'rgba(244, 63, 94, 0.35)',
            }}
            className="group p-3.5 rounded-2xl border shadow-md cursor-pointer transition-all duration-200 active:scale-[0.99] flex items-center justify-between gap-3 hover:opacity-95 bg-gradient-to-r from-rose-950/20 via-transparent to-transparent"
          >
            {/* Visual Cover Album Stack */}
            <div className="relative w-16 h-22 flex-shrink-0">
              <div
                style={{ backgroundColor: 'rgba(244, 63, 94, 0.2)' }}
                className="absolute inset-0 translate-x-1.5 -translate-y-1 rounded-xl border border-rose-500/20"
              />
              <div className="relative w-full h-full rounded-xl overflow-hidden shadow-md border border-rose-500/30 bg-black/50">
                {favoriteBooks.length > 0 ? (
                  <img
                    src={favoriteBooks[0].coverUrl}
                    alt="Favoritos"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-rose-400 bg-rose-950/40">
                    <Heart size={24} className="fill-rose-500" />
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
              </div>
            </div>

            {/* Text Details */}
            <div className="flex-1 min-w-0 space-y-1">
              <h3
                style={{ color: 'var(--text-primary)' }}
                className="text-sm font-bold truncate group-hover:opacity-85 transition-colors"
              >
                Favoritos
              </h3>
              <p
                style={{ color: 'var(--text-secondary)' }}
                className="text-[11px] line-clamp-2 leading-relaxed"
              >
                Tus títulos preferidos marcados con corazón en la biblioteca.
              </p>
              <div className="flex items-center gap-2 pt-0.5">
                <span
                  style={{
                    backgroundColor: 'rgba(244, 63, 94, 0.15)',
                    color: '#fb7185',
                    borderColor: 'rgba(244, 63, 94, 0.3)',
                  }}
                  className="px-2 py-0.5 rounded-md text-[10px] font-bold border flex items-center gap-1"
                >
                  <Heart size={10} className="fill-rose-400" />
                  {favoriteBooks.length} {favoriteBooks.length === 1 ? 'título' : 'títulos'}
                </span>
                <span
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-muted)',
                    borderColor: 'var(--border-subtle)',
                  }}
                  className="px-1.5 py-0.5 rounded text-[9px] font-mono border"
                >
                  Fija
                </span>
              </div>
            </div>
          </div>

          {/* 2. SECCIÓN: COLECCIONES PERSONALIZADAS CREADAS POR EL USUARIO */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <h3
                style={{ color: 'var(--text-secondary)' }}
                className="text-[11px] font-bold uppercase tracking-wider"
              >
                Colecciones Creadas ({filteredCollections.length})
              </h3>
            </div>

            {filteredCollections.length === 0 ? (
              <div
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="py-10 px-5 rounded-3xl border text-center space-y-3 shadow-sm"
              >
                <div
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--accent)',
                  }}
                  className="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center font-bold"
                >
                  <Plus size={20} />
                </div>
                <div>
                  <h4 style={{ color: 'var(--text-primary)' }} className="font-bold text-xs">
                    {searchQuery ? 'Sin coincidencias' : 'Crea tu primera lista'}
                  </h4>
                  <p style={{ color: 'var(--text-muted)' }} className="text-[11px] mt-0.5 max-w-xs mx-auto">
                    {searchQuery
                      ? `No hay colecciones que coincidan con "${searchQuery}".`
                      : 'Agrupa sagas, mangas Shonen, cómics de superhéroes o lecturas de fin de semana.'}
                  </p>
                </div>
                <button
                  onClick={handleOpenCreate}
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-text)',
                  }}
                  className="px-3.5 py-1.5 rounded-xl font-bold text-xs shadow-md transition active:scale-95 inline-flex items-center gap-1.5"
                >
                  <Plus size={14} />
                  <span>Crear Colección</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {filteredCollections.map((col) => {
                  const colBooks = books.filter((b) => col.bookIds.includes(b.id));
                  const cover =
                    col.coverUrl ||
                    (colBooks.length > 0 ? colBooks[0].coverUrl : '');

                  return (
                    <div
                      key={col.id}
                      onClick={() => setSelectedCollectionId(col.id)}
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        borderColor: 'var(--border-subtle)',
                      }}
                      className="group p-3.5 rounded-2xl border shadow-md cursor-pointer transition-all duration-200 active:scale-[0.99] flex items-center justify-between gap-3 hover:opacity-95"
                    >
                      {/* Visual Cover Album Stack */}
                      <div className="relative w-16 h-22 flex-shrink-0">
                        <div
                          style={{ backgroundColor: 'var(--bg-elevated)' }}
                          className="absolute inset-0 translate-x-1.5 -translate-y-1 rounded-xl opacity-60 border border-white/5"
                        />
                        <div className="relative w-full h-full rounded-xl overflow-hidden shadow-md border border-white/10 bg-black/40">
                          {cover ? (
                            <img
                              src={cover}
                              alt={col.name}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[var(--accent)]/60">
                              <FolderArchive size={22} />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
                        </div>
                      </div>

                      {/* Text Details */}
                      <div className="flex-1 min-w-0 space-y-1">
                        <h3
                          style={{ color: 'var(--text-primary)' }}
                          className="text-sm font-bold truncate group-hover:opacity-85 transition-colors"
                        >
                          {col.name}
                        </h3>
                        <p
                          style={{ color: 'var(--text-secondary)' }}
                          className="text-[11px] line-clamp-2 leading-relaxed"
                        >
                          {col.description || 'Colección personalizada'}
                        </p>
                        <div className="flex items-center gap-2 pt-0.5">
                          <span
                            style={{
                              backgroundColor: 'var(--bg-elevated)',
                              color: 'var(--accent)',
                              borderColor: 'var(--border-subtle)',
                            }}
                            className="px-2 py-0.5 rounded-md text-[10px] font-bold border"
                          >
                            {colBooks.length} {colBooks.length === 1 ? 'título' : 'títulos'}
                          </span>
                        </div>
                      </div>

                      {/* Action buttons */}
                      <div className="flex flex-col gap-1.5 flex-shrink-0">
                        <button
                          type="button"
                          onClick={(e) => handleOpenEdit(col, e)}
                          aria-label={`Editar ${col.name}`}
                          style={{
                            backgroundColor: 'var(--bg-input)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-secondary)',
                          }}
                          className="w-10 h-10 rounded-xl border flex items-center justify-center hover:opacity-100 transition active:scale-90"
                          title="Editar colección"
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCollectionToDelete(col);
                          }}
                          aria-label={`Eliminar ${col.name}`}
                          style={{
                            backgroundColor: 'var(--bg-input)',
                            borderColor: 'var(--border-subtle)',
                            color: '#ef4444',
                          }}
                          className="w-10 h-10 rounded-xl border flex items-center justify-center hover:opacity-100 transition active:scale-90"
                          title="Eliminar colección"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: CREAR / EDITAR COLECCIÓN                                */}
      {/* ============================================================== */}
      {isModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setIsModalOpen(false)}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overscroll-none select-none animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full max-w-md border rounded-3xl p-5 shadow-2xl animate-modal-pop max-h-[90vh] flex flex-col space-y-4 transition-colors"
            >
              {/* Header Modal */}
              <div
                style={{ borderColor: 'var(--border-subtle)' }}
                className="flex items-center justify-between border-b pb-3"
              >
                <div className="flex items-center gap-2">
                  <div
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      color: 'var(--accent)',
                    }}
                    className="w-8 h-8 rounded-xl flex items-center justify-center font-bold"
                  >
                    <FolderArchive size={17} />
                  </div>
                  <div>
                    <h3
                      style={{ color: 'var(--text-primary)' }}
                      className="text-sm font-bold"
                    >
                      {editingCollection ? 'Editar Colección' : 'Nueva Colección'}
                    </h3>
                    <p style={{ color: 'var(--text-muted)' }} className="text-[11px]">
                      {editingCollection
                        ? 'Modifica los datos y títulos asociados'
                        : 'Organiza tus títulos a tu gusto'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  aria-label="Cerrar ventana"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                  className="w-10 h-10 rounded-full flex items-center justify-center hover:opacity-100 transition active:scale-90 flex-shrink-0"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Form Scrollable Content */}
              <form
                onSubmit={handleSaveCollection}
                className="flex-1 overflow-y-auto no-scrollbar space-y-4 pr-0.5 text-xs"
              >
                {/* 1. Nombre */}
                <div>
                  <label
                    style={{ color: 'var(--text-secondary)' }}
                    className="font-medium block mb-1"
                  >
                    Nombre de la Colección <span className="text-[var(--accent)]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Ej. Favoritos Shonen, Lecturas 2026..."
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full px-3 py-2 border rounded-xl focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                  />
                </div>

                {/* 2. Descripción */}
                <div>
                  <label
                    style={{ color: 'var(--text-secondary)' }}
                    className="font-medium block mb-1"
                  >
                    Descripción (opcional)
                  </label>
                  <input
                    type="text"
                    value={formDescription}
                    onChange={(e) => setFormDescription(e.target.value)}
                    placeholder="Ej. Mis historias preferidas de misterio y acción"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full px-3 py-2 border rounded-xl focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                  />
                </div>

                {/* 3. Portada de la Colección */}
                <div>
                  <label
                    style={{ color: 'var(--text-secondary)' }}
                    className="font-medium block mb-1"
                  >
                    Portada de la Colección
                  </label>
                  <div className="flex items-center gap-3">
                    {/* Preview actual */}
                    <div className="w-14 h-18 rounded-xl overflow-hidden border border-white/10 bg-black/40 flex-shrink-0 relative">
                      {formCoverUrl ? (
                        <img
                          src={formCoverUrl}
                          alt="Portada elegida"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[var(--accent)]/60">
                          <ImageIcon size={20} />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 space-y-1.5">
                      <input
                        type="url"
                        value={formCoverUrl}
                        onChange={(e) => setFormCoverUrl(e.target.value)}
                        placeholder="URL de imagen o elige abajo..."
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                        className="w-full px-2.5 py-1.5 border rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                      />
                      <p style={{ color: 'var(--text-muted)' }} className="text-[10px]">
                        Puedes pegar una URL o pulsar una portada de los libros seleccionados:
                      </p>
                    </div>
                  </div>

                  {/* Selector rápido de portadas de los libros elegidos */}
                  {formSelectedBookIds.length > 0 && (
                    <div className="pt-2">
                      <p
                        style={{ color: 'var(--text-muted)' }}
                        className="text-[10px] mb-1 font-semibold flex items-center gap-1"
                      >
                        <Sparkles size={11} className="text-[var(--accent)]" />
                        Toca una portada de tus libros seleccionados:
                      </p>
                      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
                        {formSelectedBookIds.map((bId) => {
                          const bk = books.find((b) => b.id === bId);
                          if (!bk) return null;
                          const isSelectedCover = formCoverUrl === bk.coverUrl;
                          return (
                            <button
                              key={bId}
                              type="button"
                              onClick={() => setFormCoverUrl(bk.coverUrl)}
                              style={{
                                borderColor: isSelectedCover
                                  ? 'var(--accent)'
                                  : 'var(--border-subtle)',
                              }}
                              className={`relative w-11 h-15 rounded-lg overflow-hidden flex-shrink-0 border-2 transition active:scale-95 shadow-sm ${
                                isSelectedCover ? 'ring-2 ring-[var(--accent)]' : 'opacity-70 hover:opacity-100'
                              }`}
                            >
                              <img
                                src={bk.coverUrl}
                                alt={bk.title}
                                className="w-full h-full object-cover"
                              />
                              {isSelectedCover && (
                                <div className="absolute inset-0 bg-stone-900/40 flex items-center justify-center">
                                  <Check
                                    size={14}
                                    className="text-white drop-shadow"
                                    strokeWidth={3}
                                  />
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* 4. Selección de Libros */}
                <div className="space-y-2 pt-2 border-t border-white/5">
                  <div className="flex items-center justify-between">
                    <label
                      style={{ color: 'var(--text-secondary)' }}
                      className="font-bold flex items-center gap-1.5"
                    >
                      <BookOpen size={14} style={{ color: 'var(--accent)' }} />
                      <span>Seleccionar Libros</span>
                      <span
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          color: 'var(--accent)',
                        }}
                        className="px-1.5 py-0.2 rounded text-[10px] font-bold"
                      >
                        {formSelectedBookIds.length}
                      </span>
                    </label>

                    <div className="flex items-center gap-2 text-[10px]">
                      <button
                        type="button"
                        onClick={() =>
                          setFormSelectedBookIds((prev) => {
                            const merged = new Set(prev);
                            for (const b of modalAvailableBooks) {
                              merged.add(b.id);
                            }
                            return Array.from(merged);
                          })
                        }
                        style={{ color: 'var(--accent)' }}
                        className="hover:underline font-semibold"
                      >
                        Todos
                      </button>
                      <span style={{ color: 'var(--text-muted)' }}>•</span>
                      <button
                        type="button"
                        onClick={() => setFormSelectedBookIds([])}
                        style={{ color: 'var(--text-muted)' }}
                        className="hover:underline"
                      >
                        Ninguno
                      </button>
                    </div>
                  </div>

                  {/* Buscador dentro del selector de libros */}
                  <input
                    type="text"
                    value={formBookSearch}
                    onChange={(e) => setFormBookSearch(e.target.value)}
                    placeholder="Filtrar títulos..."
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full px-2.5 py-1.5 border rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                  />

                  {/* Lista de Libros con Checkboxes */}
                  <div
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                    }}
                    className="border rounded-2xl p-1.5 max-h-48 overflow-y-auto no-scrollbar space-y-1"
                  >
                    {modalAvailableBooks.length === 0 ? (
                      <p
                        style={{ color: 'var(--text-muted)' }}
                        className="text-center py-4 text-[11px]"
                      >
                        No se encontraron libros
                      </p>
                    ) : (
                      modalAvailableBooks.map((book) => {
                        const isChecked = formSelectedBookIds.includes(book.id);
                        return (
                          <div
                            key={book.id}
                            onClick={() => toggleBookSelection(book.id)}
                            style={
                              isChecked
                                ? {
                                    backgroundColor: 'var(--bg-elevated)',
                                    borderColor: 'var(--accent)',
                                  }
                                : {
                                    backgroundColor: 'transparent',
                                    borderColor: 'transparent',
                                  }
                            }
                            className="flex items-center justify-between p-2 rounded-xl border cursor-pointer transition hover:bg-white/5 active:scale-[0.99]"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 pr-2">
                              {/* Thumbnail */}
                              <img
                                src={book.coverUrl}
                                alt={book.title}
                                className="w-8 h-11 rounded-lg object-cover flex-shrink-0 shadow-sm"
                              />
                              <div className="truncate">
                                <p
                                  style={{
                                    color: isChecked
                                      ? 'var(--accent)'
                                      : 'var(--text-primary)',
                                    fontWeight: isChecked ? 'bold' : '500',
                                  }}
                                  className="text-xs truncate"
                                >
                                  {book.title}
                                </p>
                                <p
                                  style={{ color: 'var(--text-muted)' }}
                                  className="text-[10px] truncate"
                                >
                                  {book.author} • {book.format.toUpperCase()}
                                </p>
                              </div>
                            </div>

                            {/* Checkbox visual */}
                            <div className="flex-shrink-0">
                              {isChecked ? (
                                <CheckSquare
                                  size={18}
                                  style={{ color: 'var(--accent)' }}
                                />
                              ) : (
                                <Square
                                  size={18}
                                  style={{ color: 'var(--text-muted)' }}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Footer Buttons */}
                <div className="pt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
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
                    disabled={!formName.trim()}
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-text)',
                    }}
                    className="flex-1 py-2.5 rounded-xl font-bold transition shadow-md active:scale-95 disabled:opacity-50"
                  >
                    {editingCollection ? 'Guardar Cambios' : 'Crear Colección'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* ============================================================== */}
      {/* DIÁLOGO MEJORADO DE CONFIRMACIÓN DE ELIMINACIÓN DE COLECCIÓN   */}
      {/* ============================================================== */}
      {collectionToDelete &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setCollectionToDelete(null)}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overscroll-none select-none animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="w-full max-w-sm border rounded-3xl p-5 shadow-2xl animate-modal-pop text-center space-y-4"
            >
              <div className="w-14 h-14 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 mx-auto flex items-center justify-center">
                <FolderX size={28} />
              </div>

              {/* Preview de la colección a eliminar */}
              <div
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="p-3 rounded-2xl border flex items-center gap-3 text-left"
              >
                <div className="w-10 h-14 rounded-lg overflow-hidden bg-black/40 flex-shrink-0 border border-white/10">
                  {collectionToDelete.coverUrl ? (
                    <img
                      src={collectionToDelete.coverUrl}
                      alt={collectionToDelete.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[var(--accent)]/60">
                      <FolderArchive size={18} />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="font-bold text-xs truncate" style={{ color: 'var(--text-primary)' }}>
                    {collectionToDelete.name}
                  </h4>
                  <p style={{ color: 'var(--text-muted)' }} className="text-[11px] truncate">
                    {(() => {
                      const activeCount = collectionToDelete.bookIds.filter((id) =>
                        validBookIds.has(id)
                      ).length;
                      return `${activeCount} ${
                        activeCount === 1 ? 'título asignado' : 'títulos asignados'
                      }`;
                    })()}
                  </p>
                </div>
              </div>

              <div>
                <h3
                  style={{ color: 'var(--text-primary)' }}
                  className="font-bold text-sm"
                >
                  ¿Eliminar esta colección?
                </h3>
                <p style={{ color: 'var(--text-muted)' }} className="text-xs mt-1.5 leading-relaxed">
                  Los libros y mangas dentro de esta lista{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>NO se borrarán</strong> de tu
                  biblioteca, solo se eliminará esta agrupación.
                </p>
              </div>

              <div className="pt-1 flex gap-2">
                <button
                  onClick={() => setCollectionToDelete(null)}
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                  className="flex-1 py-2.5 rounded-xl border font-medium text-xs active:scale-95 transition hover:opacity-100"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleConfirmDeleteCollection}
                  className="flex-1 py-2.5 rounded-xl bg-red-500 hover:bg-red-600 text-white font-bold text-xs shadow-md active:scale-95 transition"
                >
                  Sí, Eliminar Colección
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default CollectionsView;
