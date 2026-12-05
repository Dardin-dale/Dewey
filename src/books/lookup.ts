/**
 * Book lookup: turn whatever someone typed into a catalog record.
 *
 * Open Library is the catalog of record (no key needed) but its search is
 * literal, so a miss walks a chain of progressively looser steps. Google
 * Books, when a key is configured, is the forgiving search of last resort.
 */
import { BookInfo, BookLookup, BookQuery } from './types';
import { bookQueryCandidates, compactTitle, expandAbbreviations, parseBookQuery, titleSimilarity } from './query';
import { enrichFromWork, searchOpenLibrary, searchOpenLibraryByAuthor, searchOpenLibraryCandidates } from './open-library';
import { searchGoogleBooks } from './google-books';
import { suggestSpelling } from './wikipedia';
import { mergeBookInfo } from './record';

/** Similarity at or above which a corrected or relaxed match is shown as the answer. */
export const CONFIDENT_MATCH = 0.8;
/** Similarity at or above which a match is shown as the answer when its author is the one typed. */
const AUTHOR_VOUCHED_MATCH = 0.65;
/** Similarity at or above which a near miss is worth offering as "did you mean". */
const SUGGESTION_MIN = 0.5;
const MAX_SUGGESTIONS = 3;

export interface LookupOptions {
  /** Receives a line for each thing the lookup tries, for `cli lookup`. */
  trace?: (line: string) => void;
}

interface ScoredCandidate {
  info: BookInfo;
  similarity: number;
}

/** What a step found, and the reading of the typed text that found it. */
interface Found {
  info: BookInfo;
  reading: BookQuery;
  /** Set when the match is not literally what was typed, so the reply can say so. */
  correctedFrom?: string;
}

/** State the steps share: the typed text's readings, and near misses collected along the way. */
interface Search {
  /** Every reading of the typed text, most likely first. */
  readings: BookQuery[];
  /** The one reading to show and to run title-only steps on. */
  query: BookQuery;
  /** Readings tried up front. */
  first: BookQuery[];
  /**
   * Readings that are another one minus its author ("Hail Mary" out of
   * "Hail Mary - Andy Weir"). A last resort: they wait until the author's own
   * works have been checked, or they would find some other "Hail Mary".
   */
  bare: BookQuery[];
  /** A plain-title hit that did not resemble what was typed, kept in case nothing better turns up. */
  unconvincing: BookInfo | null;
  /** Near misses, best first; the "did you mean" list if every step fails. */
  near: ScoredCandidate[];
  note: (line: string) => void;
}

type Step = (search: Search) => Promise<Found | null>;

/**
 * The chain, in order. The first step to return a book ends the lookup.
 *
 *   as-typed       Open Library, each reading of what was typed ("A - B" may
 *                  be title-author, author-title, or one long title).
 *   abbreviations  The same with "Mt", "St", "&" spelled out, since the
 *                  catalog matches whole words.
 *   author-works   When an author was given: that author's works, ranked by
 *                  similarity to the typed title.
 *   title-only     The title without the author, in case the author is
 *                  misspelled.
 *   spelling       The title after Wikipedia's spelling suggestion
 *                  ("brighthaven" -> "bright haven").
 *   relaxed        The title minus its longest word, ranked by similarity.
 *                  Catches joined/split words and one bad word.
 *   google-books   Google's forgiving search, swapped for the Open Library
 *                  record when the catalog has the book.
 *   last-resort    An unconvincing first hit, if there is nothing to suggest.
 *
 * Every step after the first must find something that looks like the typed
 * title to return it; anything close but not convincing is a suggestion.
 */
const STEPS: Array<[name: string, run: Step]> = [
  ['as-typed', asTyped],
  ['abbreviations', abbreviationsSpelledOut],
  ['author-works', authorWorks],
  ['title-only', titleOnly],
  ['spelling', spellingCorrected],
  ['relaxed', relaxedTitle],
  ['google-books', googleBooks],
  ['last-resort', lastResort],
];

export async function lookupBook(raw: string, options: LookupOptions = {}): Promise<BookLookup> {
  const readings = bookQueryCandidates(raw);
  const isBare = (r: BookQuery) => !r.author && !r.subtitle && readings.some((o) => o.author && o.title === r.title);
  const search: Search = {
    readings,
    query: parseBookQuery(raw),
    first: readings.filter((r) => !isBare(r)),
    bare: readings.filter(isBare),
    unconvincing: null,
    near: [],
    note: options.trace || (() => {}),
  };
  search.note(`readings: ${readings.map(describeQuery).join('  |  ')}`);

  for (const [step, run] of STEPS) {
    search.note(`[${step}]`);
    const found = await run(search);
    if (!found) continue;
    const info = await withDescription(found);
    logLookup(raw, step, info);
    return { info, correctedFrom: found.correctedFrom, matchedBy: step, suggestions: [] };
  }

  const suggestions = search.near.slice(0, MAX_SUGGESTIONS).map((c) => c.info);
  logLookup(raw, 'miss', null, suggestions);
  return { info: null, suggestions };
}

/**
 * One structured line per lookup, so misses and the steps that earn their
 * keep can be found in the logs:
 *   fields @timestamp, typed, step, title | filter event = "lookup" and step = "miss"
 */
function logLookup(typed: string, step: string, info: BookInfo | null, suggestions: BookInfo[] = []): void {
  console.log(
    JSON.stringify({
      event: 'lookup',
      typed,
      step,
      title: info?.title,
      author: info?.authors[0],
      source: info?.source,
      suggestions: info ? undefined : suggestions.map((s) => s.title),
    })
  );
}

function describeQuery(q: BookQuery): string {
  const title = q.subtitle ? `${q.title}: ${q.subtitle}` : q.title;
  return q.author ? `"${title}" by "${q.author}"` : `"${title}"`;
}

function describeBook(info: BookInfo): string {
  return `"${info.title}"${info.authors.length ? ` by ${info.authors.join(', ')}` : ''} (${info.source})`;
}

// ---------------------------------------------------------------- steps

/**
 * The catalog search is loose, so a hit must resemble what was typed. For a
 * lone plain title, one that doesn't is kept as the answer of last resort:
 * the later steps often find the real book ("tomorow and tomorow and
 * tomorow" first hits "Yesterday, Today and Tomorow").
 */
async function asTyped(search: Search): Promise<Found | null> {
  const sole = search.readings.length === 1;
  for (const reading of search.first) {
    const hit = await tryOpenLibrary(reading, search);
    if (!hit) continue;
    if (sole ? resembles(reading.title, hit.title) : plausibleFor(reading, hit)) return { info: hit, reading };
    search.note(`  rejected: does not resemble ${describeQuery(reading)}`);
    if (sole) search.unconvincing = hit;
  }
  return null;
}

async function abbreviationsSpelledOut(search: Search): Promise<Found | null> {
  for (const reading of search.first) {
    const expanded = expandAbbreviations(reading.title);
    if (!expanded) continue;
    const spelledOut = { ...reading, title: expanded };
    const hit = await tryOpenLibrary(spelledOut, search);
    if (hit && plausibleFor(spelledOut, hit)) return { info: hit, reading: spelledOut };
  }
  return null;
}

/**
 * For readings that name an author: that author's works whose titles resemble
 * the typed one. Finds a book whose catalog title differs from what was typed
 * in a way a title search cannot bridge.
 */
async function authorWorks(search: Search): Promise<Found | null> {
  for (const reading of search.readings.filter((r) => r.author).slice(0, 2)) {
    let works: BookInfo[] = [];
    try {
      works = await searchOpenLibraryByAuthor(reading.author!);
    } catch (error) {
      console.warn('Open Library author lookup failed:', error);
    }
    search.note(`  works by "${reading.author}": ${works.length}`);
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
    search.near = mergeCandidates(search.near, matches);
    if (search.near[0]?.similarity >= CONFIDENT_MATCH) break;
  }
  return confidentNearMiss(search);
}

async function titleOnly(search: Search): Promise<Found | null> {
  for (const reading of search.bare) {
    const hit = await tryOpenLibrary(reading, search);
    if (hit && plausibleFor(reading, hit)) return { info: hit, reading };
  }
  return null;
}

async function spellingCorrected(search: Search): Promise<Found | null> {
  const { query } = search;
  let suggestion: string | null = null;
  try {
    suggestion = await suggestSpelling(query.title);
  } catch (error) {
    console.warn('Wikipedia suggestion failed:', error);
  }
  search.note(`  wikipedia suggests: ${suggestion ? `"${suggestion}"` : 'nothing'}`);
  if (!suggestion) return null;

  const corrected = { ...query, title: suggestion };
  const info = await tryOpenLibrary(corrected, search);
  if (!info || titleSimilarity(suggestion, info.title) < CONFIDENT_MATCH) return null;
  return { info, reading: corrected, correctedFrom: query.title };
}

async function relaxedTitle(search: Search): Promise<Found | null> {
  const relaxed = relaxedQuery(search.query);
  if (!relaxed) return null;
  let candidates: BookInfo[] = [];
  try {
    candidates = await searchOpenLibraryCandidates(relaxed);
  } catch (error) {
    console.warn('Open Library relaxed lookup failed:', error);
  }
  search.note(`  open library ${describeQuery(relaxed)}: ${candidates.length} candidates`);
  const scored = candidates
    .map((info) => ({ info, similarity: titleSimilarity(search.query.title, info.title) }))
    .filter((c) => c.similarity >= SUGGESTION_MIN);
  search.near = mergeCandidates(search.near, scored);
  return confidentNearMiss(search);
}

async function googleBooks(search: Search): Promise<Found | null> {
  const { query } = search;
  const key = process.env.GOOGLE_BOOKS_API_KEY;
  if (!key) {
    search.note('  no GOOGLE_BOOKS_API_KEY');
    return null;
  }
  const google = await tryGoogleBooks(query);
  search.note(`  google books ${describeQuery(query)}: ${google ? describeBook(google) : 'nothing'}`);
  if (!google) return null;

  const similarity = titleSimilarity(query.title, google.title);
  // A matching author vouches for a title that is close but not near-exact.
  const vouched = !!query.author && plausibleAuthor(query.author, google) && similarity >= AUTHOR_VOUCHED_MATCH;
  if (similarity < CONFIDENT_MATCH && !vouched) {
    if (similarity >= SUGGESTION_MIN) search.near = mergeCandidates(search.near, [{ info: google, similarity }]);
    return null;
  }
  const correctedFrom = compactTitle(query.title) === compactTitle(google.title) ? undefined : query.title;
  const catalog = await openLibraryRecordFor(google, search);
  return { info: catalog || google, reading: query, correctedFrom };
}

async function lastResort(search: Search): Promise<Found | null> {
  if (!search.unconvincing || search.near.length > 0) return null;
  return { info: search.unconvincing, reading: search.query };
}

// -------------------------------------------------------------- helpers

/** The best near miss so far, if it is close enough to show as the answer. */
async function confidentNearMiss(search: Search): Promise<Found | null> {
  const best = search.near[0];
  for (const c of search.near.slice(0, MAX_SUGGESTIONS)) {
    search.note(`  near: ${describeBook(c.info)} similarity ${c.similarity.toFixed(2)}`);
  }
  if (!best || best.similarity < CONFIDENT_MATCH) return null;
  return { info: await enrichFromWork(best.info), reading: search.query, correctedFrom: search.query.title };
}

async function tryOpenLibrary(query: BookQuery, search?: Search): Promise<BookInfo | null> {
  let info: BookInfo | null = null;
  try {
    info = await searchOpenLibrary(query);
  } catch (error) {
    console.warn('Open Library lookup failed:', error);
  }
  search?.note(`  open library ${describeQuery(query)}: ${info ? describeBook(info) : 'nothing'}`);
  return info;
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

/**
 * The Open Library record for a book Google found, looked up by the title
 * and author as Google spells them. Google is the better search; Open
 * Library is the record both bots show and link to. (Google's ISBN is not
 * used for this: it names one edition, which Open Library often lacks.)
 */
async function openLibraryRecordFor(google: BookInfo, search: Search): Promise<BookInfo | null> {
  const asCataloged: BookQuery = {
    title: google.title.replace(/\s*\(.*?\)\s*/g, ' ').trim(),
    author: google.authors[0],
  };
  const info = await tryOpenLibrary(asCataloged, search);
  return info && plausibleFor(asCataloged, info) ? info : null;
}

/**
 * An Open Library match with no description borrows one from Google Books,
 * when configured, but only from a volume with the same title.
 */
async function withDescription(found: Found): Promise<BookInfo> {
  const { info } = found;
  if (info.description || info.source !== 'Open Library') return info;
  const google = await tryGoogleBooks(found.reading);
  return google && titleSimilarity(info.title, google.title) >= CONFIDENT_MATCH ? mergeBookInfo(info, google) : info;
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

/** Two candidate lists as one: deduped by work, most similar first, then most rated. */
function mergeCandidates(a: ScoredCandidate[], b: ScoredCandidate[]): ScoredCandidate[] {
  const out: ScoredCandidate[] = [];
  const sorted = [...a, ...b].sort(
    (x, y) => y.similarity - x.similarity || (y.info.ratingsCount || 0) - (x.info.ratingsCount || 0)
  );
  for (const c of sorted) if (!out.some((o) => sameBook(o.info, c.info))) out.push(c);
  return out;
}

/** Same work: same title ignoring case/punctuation/spacing, and same first author. */
function sameBook(a: BookInfo, b: BookInfo): boolean {
  return (
    compactTitle(a.title) === compactTitle(b.title) &&
    (a.authors[0] || '').toLowerCase() === (b.authors[0] || '').toLowerCase()
  );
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
 * or extends it, a subtitle that matches if the reading has one, and for a
 * reading with an author, a shared name.
 */
export function plausibleFor(reading: BookQuery, info: BookInfo): boolean {
  if (titleSimilarity(reading.title, info.title) < CONFIDENT_MATCH) {
    const typed = compactTitle(reading.title.replace(LEADING_ARTICLE, ''));
    const found = compactTitle(info.title.replace(LEADING_ARTICLE, ''));
    if (!reading.author || !typed || !found.startsWith(typed)) return false;
  }
  if (reading.subtitle && titleSimilarity(reading.subtitle, info.subtitle || '') < CONFIDENT_MATCH) return false;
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
