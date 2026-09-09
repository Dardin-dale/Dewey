/**
 * Book lookup: Open Library first (no key), with spelling correction and a
 * relaxed retry on a miss; Google Books as an optional enhancement when a key
 * is configured.
 */
import { BookInfo, BookLookup, BookQuery } from './types';
import { compactTitle, parseBookQuery, titleSimilarity } from './query';
import { enrichFromWork, searchOpenLibrary, searchOpenLibraryCandidates } from './open-library';
import { searchGoogleBooks } from './google-books';
import { suggestSpelling } from './wikipedia';

export * from './types';
export * from './query';
export * from './links';

/** Similarity at or above which a corrected or relaxed match is shown as the answer. */
export const CONFIDENT_MATCH = 0.8;
/** Similarity at or above which a near miss is worth offering as "did you mean". */
const SUGGESTION_MIN = 0.5;
const MAX_SUGGESTIONS = 3;

/**
 * Look a title up, trying progressively looser searches on a miss:
 *
 *   1. Open Library, the title as typed.
 *   2. Open Library, the title after Wikipedia's spelling suggestion
 *      ("blood over brighthaven" -> "blood over bright haven").
 *   3. Open Library, the title minus its longest word, ranked by similarity
 *      to what was typed. Catches joined/split words and one bad word.
 *   4. Google Books, when a key is configured.
 *
 * A match from steps 2 to 4 must look like the typed title to be returned as
 * `info`; anything close but not convincing comes back as `suggestions`.
 */
export async function lookupBook(raw: string): Promise<BookLookup> {
  const query = parseBookQuery(raw);

  const exact = await tryOpenLibrary(query);
  if (exact) return finish(query, exact);

  const corrected = await trySpellingCorrection(query);
  if (corrected) return finish(corrected.query, corrected.info, query.title);

  const near = await relaxedCandidates(query);
  const best = near[0];
  if (best && best.similarity >= CONFIDENT_MATCH) {
    return finish(query, await enrichFromWork(best.info), query.title);
  }

  const suggestions = near.map((c) => c.info);
  const google = await tryGoogleBooks(query);
  if (google) {
    const similarity = titleSimilarity(query.title, google.title);
    if (similarity >= CONFIDENT_MATCH) return { info: google, suggestions: [] };
    if (similarity >= SUGGESTION_MIN && !suggestions.some((s) => sameBook(s, google))) {
      suggestions.push(google);
    }
  }
  return { info: null, suggestions: suggestions.slice(0, MAX_SUGGESTIONS) };
}

async function tryOpenLibrary(query: BookQuery): Promise<BookInfo | null> {
  try {
    return await searchOpenLibrary(query);
  } catch (error) {
    console.warn('Open Library lookup failed:', error);
    return null;
  }
}

async function trySpellingCorrection(query: BookQuery): Promise<{ query: BookQuery; info: BookInfo } | null> {
  let suggestion: string | null = null;
  try {
    suggestion = await suggestSpelling(query.title);
  } catch (error) {
    console.warn('Wikipedia suggestion failed:', error);
  }
  if (!suggestion) return null;

  const correctedQuery = { ...query, title: suggestion };
  const info = await tryOpenLibrary(correctedQuery);
  if (!info || titleSimilarity(suggestion, info.title) < CONFIDENT_MATCH) return null;
  console.log(`Spelling correction: "${query.title}" -> "${suggestion}"`);
  return { query: correctedQuery, info };
}

/** The query minus its longest word, or null if too little would be left. */
export function relaxedQuery(query: BookQuery): BookQuery | null {
  const words = query.title.split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  let longest = 0;
  words.forEach((w, i) => {
    if (w.length >= words[longest].length) longest = i;
  });
  const rest = words.filter((_, i) => i !== longest);
  if (rest.length === 1 && (rest[0].length < 4 || STOPWORDS.has(rest[0].toLowerCase()))) return null;
  return { ...query, title: rest.join(' ') };
}

const STOPWORDS = new Set(['the', 'and', 'of', 'a', 'an', 'in', 'on', 'to', 'for', 'with', 'from', 'book', 'novel']);

interface ScoredCandidate {
  info: BookInfo;
  similarity: number;
}

/** Near misses from the relaxed search, deduped, most similar first. */
async function relaxedCandidates(query: BookQuery): Promise<ScoredCandidate[]> {
  const relaxed = relaxedQuery(query);
  if (!relaxed) return [];
  let candidates: BookInfo[] = [];
  try {
    candidates = await searchOpenLibraryCandidates(relaxed);
  } catch (error) {
    console.warn('Open Library relaxed lookup failed:', error);
    return [];
  }
  const scored: ScoredCandidate[] = [];
  for (const info of candidates) {
    if (scored.some((c) => sameBook(c.info, info))) continue;
    const similarity = titleSimilarity(query.title, info.title);
    if (similarity >= SUGGESTION_MIN) scored.push({ info, similarity });
  }
  return scored.sort((a, b) => b.similarity - a.similarity || (b.info.ratingsCount || 0) - (a.info.ratingsCount || 0));
}

async function tryGoogleBooks(query: BookQuery): Promise<BookInfo | null> {
  const key = process.env.GOOGLE_BOOKS_API_KEY;
  if (!key) return null;
  try {
    return await searchGoogleBooks(query, key);
  } catch (error) {
    console.warn('Google Books lookup failed:', error);
    return null;
  }
}

/** Same work: same title ignoring case/punctuation/spacing, and same first author. */
function sameBook(a: BookInfo, b: BookInfo): boolean {
  return (
    compactTitle(a.title) === compactTitle(b.title) &&
    (a.authors[0] || '').toLowerCase() === (b.authors[0] || '').toLowerCase()
  );
}

/**
 * Wrap a confident Open Library match. If it has no description and Google
 * Books is configured, borrow one, but only from a volume with the same title.
 */
async function finish(query: BookQuery, info: BookInfo, correctedFrom?: string): Promise<BookLookup> {
  if (!info.description) {
    const google = await tryGoogleBooks(query);
    if (google && titleSimilarity(info.title, google.title) >= CONFIDENT_MATCH) {
      info = mergeBookInfo(info, google);
    }
  }
  return { info, correctedFrom, suggestions: [] };
}

/** Fill gaps in `primary` from `secondary` without overriding what it has. */
export function mergeBookInfo(primary: BookInfo, secondary: BookInfo): BookInfo {
  return {
    ...primary,
    description: primary.description || secondary.description,
    coverUrl: primary.coverUrl || secondary.coverUrl,
    year: primary.year || secondary.year,
    pageCount: primary.pageCount || secondary.pageCount,
    rating: primary.rating || secondary.rating,
    ratingsCount: primary.ratingsCount || secondary.ratingsCount,
    subjects: primary.subjects?.length ? primary.subjects : secondary.subjects,
    isbn: primary.isbn || secondary.isbn,
    source: primary.description ? primary.source : secondary.source,
  };
}

/** Compact plain-text summary of a book for use as LLM grounding context. */
export function bookContext(info: BookInfo): string {
  const lines = [`Title: ${info.title}`];
  if (info.authors.length) lines.push(`Author: ${info.authors.join(', ')}`);
  if (info.year) lines.push(`First published: ${info.year}`);
  if (info.subjects?.length) lines.push(`Subjects: ${info.subjects.join(', ')}`);
  if (info.description) lines.push(`Publisher description: ${info.description.slice(0, 1500)}`);
  lines.push(`Source: ${info.source} (${info.url})`);
  return lines.join('\n');
}
