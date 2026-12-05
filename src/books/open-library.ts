/**
 * Open Library lookup. No API key required.
 * https://openlibrary.org/dev/docs/api/search
 */
import { BookInfo, BookQuery } from './types';
import { compactTitle, stripHtml } from './query';

const USER_AGENT = 'Dewey-BookBot/1.0 (https://github.com/logancrecraft/dewey)';
const TIMEOUT_MS = 15000;
const ATTEMPTS = 2;

const SEARCH_FIELDS = [
  'key',
  'title',
  'subtitle',
  'author_name',
  'first_publish_year',
  'cover_i',
  'isbn',
  'number_of_pages_median',
  'ratings_average',
  'ratings_count',
  'subject',
  'edition_count',
].join(',');

interface SearchDoc {
  key: string;
  title: string;
  subtitle?: string;
  author_name?: string[];
  first_publish_year?: number;
  cover_i?: number;
  isbn?: string[];
  number_of_pages_median?: number;
  ratings_average?: number;
  ratings_count?: number;
  subject?: string[];
  edition_count?: number;
}

interface WorkRecord {
  description?: string | { value: string };
  covers?: number[];
}

/** GET JSON with one retry; Open Library is occasionally slow to connect. */
async function getJson<T>(url: string): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`Open Library ${response.status} for ${url}`);
      }
      return (await response.json()) as T;
    } catch (error) {
      lastError = error;
      console.warn(`Open Library attempt ${attempt}/${ATTEMPTS} failed:`, error instanceof Error ? error.message : error);
    }
  }
  throw lastError;
}

/**
 * Open Library titles sometimes carry cataloguer notes like
 * "The Great Gatsby(Published In 1925)". Drop a trailing parenthetical.
 */
export function cleanTitle(title: string): string {
  const cleaned = title.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return cleaned.length > 0 ? cleaned : title.trim();
}

export function coverUrl(coverId: number, size: 'S' | 'M' | 'L' = 'M'): string {
  return `https://covers.openlibrary.org/b/id/${coverId}-${size}.jpg`;
}

/**
 * Pick the best of several search hits. Titles are compared ignoring case,
 * punctuation, and word boundaries, and ranked in tiers:
 *
 *   3  the title and subtitle both match what was typed
 *   2  the title matches (alone, or with its subtitle, as the catalog files
 *      "Sapiens" / "A Brief History of Humankind" separately)
 *   1  the title starts with what was typed
 *   0  anything else
 *
 * A record that is probably not the book itself drops out of its tier: a
 * study guide or summary when none was asked for, a record with no author,
 * or a title with stray leading punctuation. Within a tier the most-rated,
 * then most-published, wins.
 */
export function pickBestDoc(docs: SearchDoc[], query: BookQuery): SearchDoc | undefined {
  if (docs.length === 0) return undefined;
  const wanted = compactTitle(query.title);
  const wantedFull = query.subtitle ? compactTitle(`${query.title} ${query.subtitle}`) : null;
  const wantsDerivative = DERIVATIVE.test(query.title);

  const tier = (d: SearchDoc): number => {
    const have = compactTitle(d.title);
    const haveFull = compactTitle(`${d.title} ${d.subtitle || ''}`);
    let t = 0;
    if (wantedFull && haveFull === wantedFull) t = 3;
    else if (have === wanted || haveFull === wanted) t = 2;
    else if (have.startsWith(wanted)) t = 1;
    if (!wantsDerivative && DERIVATIVE.test(`${d.title} ${(d.author_name || []).join(' ')}`)) return -1;
    if (!d.author_name?.length || /^[^\p{L}\p{N}"'“‘¿¡(\[]/u.test(d.title.trim())) t -= 1;
    return t;
  };
  const popularity = (d: SearchDoc): number => (d.ratings_count || 0) * 10 + (d.edition_count || 0);
  return [...docs].sort((a, b) => tier(b) - tier(a) || popularity(b) - popularity(a))[0];
}

/** Study guides, summaries, and workbooks about a book, which outnumber the book in title searches. */
const DERIVATIVE = /\b(?:summary|summarized|study guide|workbook|sparknotes|cliffsnotes|book notes|analysis of|instaread|trivia|conversation starters)\b/i;

/** Drop machine tags (nyt:...), collapse case duplicates, keep the first few. */
export function dedupeSubjects(subjects?: string[]): string[] | undefined {
  if (!subjects) return undefined;
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const subject of subjects) {
    if (subject.includes(':')) continue;
    const key = subject.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(subject);
    if (kept.length === 6) break;
  }
  return kept;
}

export function docToBookInfo(doc: SearchDoc): BookInfo {
  return {
    title: cleanTitle(doc.title),
    subtitle: doc.subtitle,
    authors: doc.author_name || [],
    coverUrl: doc.cover_i ? coverUrl(doc.cover_i) : undefined,
    year: doc.first_publish_year,
    pageCount: doc.number_of_pages_median,
    rating: doc.ratings_average ? Math.round(doc.ratings_average * 10) / 10 : undefined,
    ratingsCount: doc.ratings_count,
    subjects: dedupeSubjects(doc.subject),
    isbn: doc.isbn?.find((i) => i.length === 13) || doc.isbn?.[0],
    url: `https://openlibrary.org${doc.key}`,
    source: 'Open Library',
  };
}

export function descriptionFromWork(work: WorkRecord): string | undefined {
  const raw = typeof work.description === 'string' ? work.description : work.description?.value;
  if (!raw) return undefined;
  let cleaned = stripHtml(raw);
  // Cut cataloguer appendices: horizontal rules and "Also contained in:" style lists.
  cleaned = cleaned.split(/\n\s*(?:-{3,}|\*{3,}|_{3,})\s*\n/)[0];
  cleaned = cleaned.replace(/\n+\s*(?:Also contained in|Contains|Contained in|See also|Source)\s*:[\s\S]*$/i, '');
  // Drop "[1]: https://..." link references and unescape markdown-escaped punctuation.
  cleaned = cleaned
    .replace(/^\s*\[\d+\]:\s*\S+.*$/gm, '')
    .replace(/\\([-*_#.])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

/** Raw search hits for a query, without the per-work description fetch. */
export async function searchOpenLibraryDocs(query: BookQuery, limit = 10): Promise<SearchDoc[]> {
  const params = new URLSearchParams({
    title: query.title,
    limit: String(limit),
    fields: SEARCH_FIELDS,
  });
  if (query.author) params.set('author', query.author);

  const result = await getJson<{ docs: SearchDoc[] }>(
    `https://openlibrary.org/search.json?${params.toString()}`
  );
  return result.docs || [];
}

/** An author's works as BookInfo, without descriptions, for matching a title the catalog spells differently. */
export async function searchOpenLibraryByAuthor(author: string, limit = 50): Promise<BookInfo[]> {
  const params = new URLSearchParams({ author, limit: String(limit), fields: SEARCH_FIELDS });
  const result = await getJson<{ docs: SearchDoc[] }>(`https://openlibrary.org/search.json?${params.toString()}`);
  return (result.docs || []).map(docToBookInfo);
}

/** Search hits as BookInfo, in catalog order, without descriptions. */
export async function searchOpenLibraryCandidates(query: BookQuery, limit = 20): Promise<BookInfo[]> {
  const docs = await searchOpenLibraryDocs(query, limit);
  return docs.map(docToBookInfo);
}

/** Fill in the description (and a cover, if missing) from the work record. */
export async function enrichFromWork(info: BookInfo): Promise<BookInfo> {
  const key = info.url.replace('https://openlibrary.org', '');
  if (!key.startsWith('/works/')) return info;
  try {
    const work = await getJson<WorkRecord>(`https://openlibrary.org${key}.json`);
    info.description = descriptionFromWork(work);
    if (!info.coverUrl && work.covers?.length) {
      info.coverUrl = coverUrl(work.covers[0]);
    }
  } catch (error) {
    console.warn('Open Library work fetch failed:', error);
  }
  return info;
}

export async function searchOpenLibrary(query: BookQuery): Promise<BookInfo | null> {
  const doc = pickBestDoc(await searchOpenLibraryDocs(query), query);
  if (!doc) return null;
  return enrichFromWork(docToBookInfo(doc));
}
