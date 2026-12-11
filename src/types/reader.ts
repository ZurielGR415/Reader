export type BookFormat = 'manga' | 'comic' | 'epub' | 'pdf' | 'webtoon';

export type ReadingMode = 'rtl' | 'ltr' | 'vertical'; // RTL for manga, LTR for western comics, vertical for webtoon

export type ReaderTheme = 'amoled' | 'dark' | 'sepia' | 'light';

export type SortOption =
  | 'recent' // Añadido recientemente
  | 'oldest' // Más antiguo
  | 'longest' // Más largo (más páginas)
  | 'shortest' // Más corto (menos páginas)
  | 'progress_desc' // Mayor progreso
  | 'title_az' // Alfabético (A - Z)
  | 'title_za'; // Alfabético (Z - A)

export interface Book {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  coverUrl: string;
  totalPages: number;
  currentPage: number;
  readingMode: ReadingMode;
  category: string;
  isFavorite: boolean;
  lastReadDate?: string;
  lastReadAt?: number;
  fileSize?: string;
  description?: string;
  addedAt?: number;
  // Sample content for the interactive reader
  pages?: string[]; // image URLs for comics/manga
  textContent?: string[]; // text chapters for epub/books
}

export interface ReaderSettings {
  defaultTheme: ReaderTheme;
  fontSize: number; // For text books (14 - 28)
  fontFamily: 'sans' | 'serif' | 'mono';
  invertTapZones: boolean; // Left handed mode
  showPageNumbers: boolean;
  brightness: number; // 0 - 100
  keepScreenAwake: boolean;
  eyeComfortFilter?: boolean; // Warm night light / blue light protector
  eyeComfortWarmth?: number; // 10 - 50%
}

export interface Collection {
  id: string;
  name: string;
  description?: string;
  coverUrl?: string;
  bookIds: string[];
  createdAt: number;
  updatedAt: number;
}
