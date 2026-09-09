/**
 * Google Books lookup. Optional: only used when GOOGLE_BOOKS_API_KEY is set.
 * Unkeyed requests share a public quota that is usually exhausted, so this is
 * an enhancement rather than a dependency.
 */
import { BookInfo, BookQuery } from './types';
import { stripHtml, titleSimilarity } from './query';

const TIMEOUT_MS = 10000;

interface Volume {
  volumeInfo: {
    title: string;
    authors?: string[];
    description?: string;
    publishedDate?: string;
    pageCount?: number;
    categories?: string[];
    averageRating?: number;
    ratingsCount?: number;
    imageLinks?: { thumbnail?: string; smallThumbnail?: string };
    infoLink?: string;
    industryIdentifiers?: { type: string; identifier: string }[];
  };
}

export function volumeToBookInfo(volume: Volume): BookInfo {
  const v = volume.volumeInfo;
  const year = v.publishedDate ? parseInt(v.publishedDate.slice(0, 4), 10) : undefined;
  const thumb = v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail;
  return {
    title: v.title,
    authors: v.authors || [],
    description: v.description ? stripHtml(v.description) : undefined,
    coverUrl: thumb ? thumb.replace(/^http:/, 'https:') : undefined,
    year: year && !Number.isNaN(year) ? year : undefined,
    pageCount: v.pageCount,
    rating: v.averageRating,
    ratingsCount: v.ratingsCount,
    subjects: v.categories,
    isbn: v.industryIdentifiers?.find((i) => i.type === 'ISBN_13')?.identifier,
    url: v.infoLink || 'https://books.google.com',
    source: 'Google Books',
  };
}

export async function searchGoogleBooks(query: BookQuery, apiKey: string): Promise<BookInfo | null> {
  let q = `intitle:"${query.title}"`;
  if (query.author) q += ` inauthor:"${query.author}"`;
  const params = new URLSearchParams({
    q,
    maxResults: '5',
    printType: 'books',
    key: apiKey,
  });
  const response = await fetch(`https://www.googleapis.com/books/v1/volumes?${params.toString()}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Google Books ${response.status}`);
  }
  const data = (await response.json()) as { items?: Volume[] };
  return pickBestVolume(data.items || [], query);
}

/**
 * The volume whose title is closest to the query; among equally close
 * titles, one with a description wins.
 */
export function pickBestVolume(items: Volume[], query: BookQuery): BookInfo | null {
  if (items.length === 0) return null;
  const score = (v: Volume): number =>
    titleSimilarity(query.title, v.volumeInfo.title) + (v.volumeInfo.description ? 0.01 : 0);
  const best = [...items].sort((a, b) => score(b) - score(a))[0];
  return volumeToBookInfo(best);
}
