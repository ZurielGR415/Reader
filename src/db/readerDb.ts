import Dexie, { type Table } from 'dexie';
import type { Book, Collection } from '../types/reader';

export interface StoredBook extends Book {
  fileData?: Blob | ArrayBuffer;
  addedAt: number;
}

export interface ReadingBookmark {
  id?: number;
  bookId: string;
  page: number;
  note?: string;
  createdAt: number;
}

export interface ApiSource {
  id: string;
  name: string;
  url: string;
  createdAt: number;
}

export const INITIAL_COLLECTIONS: Collection[] = [];

export class LuminaDatabase extends Dexie {
  books!: Table<StoredBook, string>;
  bookmarks!: Table<ReadingBookmark, number>;
  collections!: Table<Collection, string>;
  apiSources!: Table<ApiSource, string>;

  constructor() {
    super('LuminaReaderDB');
    this.version(1).stores({
      books: 'id, title, author, format, isFavorite, currentPage, category, addedAt',
      bookmarks: '++id, bookId, page, createdAt',
    });
    this.version(2).stores({
      collections: 'id, name, createdAt, updatedAt',
    });
    this.version(3).stores({
      apiSources: 'id, name, url, createdAt',
    });
    this.version(4).stores({
      books: 'id, title, author, format, isFavorite, currentPage, category, addedAt, lastReadAt',
    });
  }
}

export const db = new LuminaDatabase();

/**
 * Initializes the database: ensures clean start without legacy sample data
 */
export async function initLocalDatabase(): Promise<StoredBook[]> {
  try {
    // Delete any legacy sample books if they exist from earlier testing
    const demoIds = ['manga-1', 'manga-2', 'webtoon-1', 'comic-1', 'epub-1', 'pdf-1'];
    await db.books.bulkDelete(demoIds);

    return await db.books.orderBy('addedAt').reverse().toArray();
  } catch (error) {
    console.error('Error initializing local IndexedDB on phone:', error);
    return [];
  }
}

/**
 * Fetches collections from IndexedDB or seeds defaults
 */
export async function getLocalCollections(): Promise<Collection[]> {
  try {
    const count = await db.collections.count();
    if (count === 0) {
      await db.collections.bulkAdd(INITIAL_COLLECTIONS);
      return INITIAL_COLLECTIONS;
    }
    return await db.collections.orderBy('updatedAt').reverse().toArray();
  } catch (err) {
    console.error('Error fetching local collections from IndexedDB:', err);
    return INITIAL_COLLECTIONS;
  }
}
