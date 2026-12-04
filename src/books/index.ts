/**
 * Book lookup: Open Library first (no key), with spelling correction and a
 * relaxed retry on a miss; Google Books as an optional enhancement when a key
 * is configured.
 */
import { BookInfo, BookLookup, BookQuery } from './types';
import { bookQueryCandidates, compactTitle, expandAbbreviations, parseBookQuery, titleSimilarity } from './query';
import { enrichFromWork, searchOpenLibrary, searchOpenLibraryByAuthor, searchOpenLibraryCandidates } from './open-library';
import { searchGoogleBooks } from './google-books';
import { suggestSpelling } from './wikipedia';

export * from './types';
export * from './query';
export * from './links';

/** Similarity at or above which a corrected or relaxed match is shown as the answer. */
export const CONFIDENT_MATCH = 0.8;
/** Similarity at or above which a match is shown as the answer when its author is the one typed. */
const AUTHOR_VOUCHED_MATCH = 0.65;
/** Similarity at or above which a near miss is worth offering as "did you mean". */
const SUGGESTION_MIN = 0.5;
const MAX_SUGGESTIONS = 3;

/**
 * Look a title up, trying progressively looser searches on a miss:
 *
 *   1. Open Library, each way of reading what was typed ("A - B" may be
 *      title-author, author-title, or one long title), most likely first.
 *   2. Open Library, each reading with abbreviations spelled out
 *      ("Mt Char" -> "Mount Char"), since the catalog matches whole words.
 *   3. When an author was given, that author's works, ranked by similarity
 *      to the typed title.
 *   Then, for the title alone:
 *   2. Open Library, the title after Wikipedia's spelling suggestion
 *      ("blood over brighthaven" -> "blood over bright haven").
 *   3. Open Library, the title minus its longest word, ranked by similarity
 *      to what was typed. Catches joined/split words and one bad word.
 *   4. Google Books, when a key is configured: exact title phrase, then a
 *      loose search of the words. A match there is swapped for its Open
 *      Library record when the catalog has one under Google's spelling.
 *
 * A match from steps 2 to 4 must look like the typed title to be returned as
 * `info`; anything close but not convincing comes back as `suggestions`.
 */
export async function lookupBook(raw: string): Promise<BookLookup> {
  const readings = bookQueryCandidates(raw);
  const query = parseBookQuery(raw);

  // A reading that is another one minus its author ("Hail Mary" out of
  // "Hail Mary - Andy Weir") is a last resort: it waits until the author's
  // own works have been checked, or it would find some other "Hail Mary".
  const isBare = (r: BookQuery) => !r.author && readings.some((o) => o.author && o.title === r.title);
  const bare = readings.filter(isBare);
  const first = readings.filter((r) => !isBare(r));

  // The catalog search is loose, so a hit must resemble what was typed. For
  // a plain title, one that doesn't is kept as the answer of last resort:
  // the later steps often find the real book ("tomorow and tomorow and
  // tomorow" first hits "Yesterday, Today and Tomorow").
  let unconvincing: BookInfo | null = null;
  for (const reading of first) {
    const exact = await tryOpenLibrary(reading);
    if (!exact) continue;
    if (readings.length === 1 ? resembles(reading.title, exact.title) : plausibleFor(reading, exact)) {
      return finish(reading, exact);
    }
    if (readings.length === 1) unconvincing = exact;
  }

  for (const reading of first) {
    const expanded = expandAbbreviations(reading.title);
    if (!expanded) continue;
    const spelledOut = { ...reading, title: expanded };
    const hit = await tryOpenLibrary(spelledOut);
    if (hit && plausibleFor(spelledOut, hit)) return finish(spelledOut, hit);
  }

  const byAuthor = await authorCandidates(readings);
  if (byAuthor[0] && byAuthor[0].similarity >= CONFIDENT_MATCH) {
    return finish(query, await enrichFromWork(byAuthor[0].info), query.title);
  }

  for (const reading of bare) {
    const hit = await tryOpenLibrary(reading);
    if (hit && plausibleFor(reading, hit)) return finish(reading, hit);
  }

  const corrected = await trySpellingCorrection(query);
  if (corrected) return finish(corrected.query, corrected.info, query.title);

  const near = mergeCandidates(byAuthor, await relaxedCandidates(query));
  const best = near[0];
  if (best && best.similarity >= CONFIDENT_MATCH) {
    return finish(query, await enrichFromWork(best.info), query.title);
  }

  const suggestions = near.map((c) => c.info);
  const google = await tryGoogleBooks(query);
  if (google) {
    const similarity = titleSimilarity(query.title, google.title);
    // A matching author vouches for a title that is close but not near-exact.
    const vouched = !!query.author && plausibleAuthor(query.author, google) && similarity >= AUTHOR_VOUCHED_MATCH;
    if (similarity >= CONFIDENT_MATCH || vouched) {
      const correctedFrom = compactTitle(query.title) === compactTitle(google.title) ? undefined : query.title;
      const catalog = await openLibraryRecordFor(google);
      return catalog ? finish(query, catalog, correctedFrom) : { info: google, correctedFrom, suggestions: [] };
    }
    if (similarity >= SUGGESTION_MIN && !suggestions.some((s) => sameBook(s, google))) {
      suggestions.push(google);
    }
  }
  if (unconvincing && suggestions.length === 0) return finish(query, unconvincing);
  return { info: null, suggestions: suggestions.slice(0, MAX_SUGGESTIONS) };
}

/** A near-exact title, or one that contains the other ("Sapiens" and its subtitled form). */
function resembles(typed: string, found: string): boolean {
  if (titleSimilarity(typed, found) >= CONFIDENT_MATCH) return true;
  const a = compactTitle(typed);
  const b = compactTitle(found);
  return a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a));
}

/**
 * Whether a hit backs up one of several readings of the typed text. The
 * catalog search is loose (a wrong split like "Stand" by "Me" still finds
 * something), so the hit has to look like the reading: a title that matches
 * or extends it, and for a reading with an author, a shared name.
 */
export function plausibleFor(reading: BookQuery, info: BookInfo): boolean {
  if (titleSimilarity(reading.title, info.title) < CONFIDENT_MATCH) {
    const typed = compactTitle(reading.title.replace(LEADING_ARTICLE, ''));
    const found = compactTitle(info.title.replace(LEADING_ARTICLE, ''));
    if (!reading.author || !typed || !found.startsWith(typed)) return false;
  }
  return !reading.author || plausibleAuthor(reading.author, info);
}

/** The typed author shares a name (accents and initials aside) with one of the book's. */
function plausibleAuthor(author: string, info: BookInfo): boolean {
  const have = new Set(info.authors.flatMap(nameWords));
  return nameWords(author).some((w) => have.has(w));
}

const LEADING_ARTICLE = /^\s*(?:the|an?)\s+/i;

/** Lowercased, accent-free words of a name, initials dropped. */
function nameWords(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length > 1);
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

/**
 * For readings that name an author: that author's works whose titles resemble
 * the typed one, most similar first. Finds a book whose catalog title differs
 * from what was typed in a way a title search cannot bridge.
 */
async function authorCandidates(readings: BookQuery[]): Promise<ScoredCandidate[]> {
  let scored: ScoredCandidate[] = [];
  for (const reading of readings.filter((r) => r.author).slice(0, 2)) {
    let works: BookInfo[] = [];
    try {
      works = await searchOpenLibraryByAuthor(reading.author!);
    } catch (error) {
      console.warn('Open Library author lookup failed:', error);
    }
    const typed = compactTitle(reading.title);
    const matches = works
      .map((info) => {
        // With the author confirmed, one title inside the other is a match. Typed
        // inside cataloged: "Hail Mary" by Andy Weir is "Project Hail Mary". Cataloged
        // opening the typed: "I Know a Place and Other Dark Detours" is filed as
        // "I Know a Place". The longer the shared part, the better the match.
        const found = compactTitle(info.title);
        const partial =
          (typed.length >= 5 && found.includes(typed)) || (found.length >= 6 && typed.startsWith(found));
        const overlap = Math.min(typed.length, found.length) / Math.max(typed.length, found.length, 1);
        const vouched = partial ? CONFIDENT_MATCH + 0.1 * overlap : 0;
        return { info, similarity: Math.max(titleSimilarity(reading.title, info.title), vouched) };
      })
      .filter((c) => c.similarity >= SUGGESTION_MIN && plausibleAuthor(reading.author!, c.info));
    scored = mergeCandidates(scored, matches);
    if (scored[0]?.similarity >= CONFIDENT_MATCH) break;
  }
  return scored;
}

/** Two candidate lists as one: deduped by work, most similar first, then most rated. */
function mergeCandidates(a: ScoredCandidate[], b: ScoredCandidate[]): ScoredCandidate[] {
  const out: ScoredCandidate[] = [];
  const sorted = [...a, ...b].sort(
    (x, y) => y.similarity - x.similarity || (y.info.ratingsCount || 0) - (x.info.ratingsCount || 0)
  );
  for (const c of sorted) if (!out.some((o) => sameBook(o.info, c.info))) out.push(c);
  return out;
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

/**
 * The Open Library record for a book Google found, looked up by the title
 * and author as Google spells them. Google is the better search; Open
 * Library is the record both bots show and link to. (Google's ISBN is not
 * used for this: it names one edition, which Open Library often lacks.)
 */
async function openLibraryRecordFor(google: BookInfo): Promise<BookInfo | null> {
  const asCataloged: BookQuery = {
    title: google.title.replace(/\s*\(.*?\)\s*/g, ' ').trim(),
    author: google.authors[0],
  };
  const info = await tryOpenLibrary(asCataloged);
  return info && plausibleFor(asCataloged, info) ? info : null;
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
