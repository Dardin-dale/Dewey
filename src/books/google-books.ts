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

/**
 * Search by title phrase first. If nothing there is a close match, also
 * search the words loosely: Google then forgives abbreviations and typos
 * ("Mt Char" finds "Mount Char"). The closest title across both wins, and
 * the caller checks it resembles what was typed.
 */
export async function searchGoogleBooks(query: BookQuery, apiKey: string): Promise<BookInfo | null> {
  let phrase = `intitle:"${query.title}"`;
  if (query.author) phrase += ` inauthor:"${query.author}"`;
  const loose = query.author ? `${query.title} ${query.author}` : query.title;

  const items = await fetchVolumes(phrase, apiKey);
  const best = pickBestVolume(items, query);
  if (best && titleSimilarity(query.title, best.title) >= CLOSE_MATCH) return best;
  return pickBestVolume([...items, ...(await fetchVolumes(loose, apiKey))], query);
}

/** Title similarity at which the phrase search is trusted without a second, looser search. */
const CLOSE_MATCH = 0.8;

async function fetchVolumes(q: string, apiKey: string): Promise<Volume[]> {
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
  return data.items || [];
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
