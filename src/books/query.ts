import { BookQuery } from './types';

/**
 * Normalize a user-typed book reference into a title and optional author.
 * This is the one reading to show or link with when no lookup has settled
 * the matter: it splits off an author only where the text marks one clearly.
 * See bookQueryCandidates for every reading the lookup tries.
 */
export function parseBookQuery(raw: string): BookQuery {
  const readings = bookQueryCandidates(raw);
  const whole = readings.find((q) => !q.author && q.title === wholeTitle(raw));
  return isAmbiguous(raw) && whole ? whole : readings[0];
}

/** Lowercase "x by y", "x: y", and "x, y" are as likely to be all title as title and author. */
function isAmbiguous(raw: string): boolean {
  const text = wholeTitle(raw);
  if (SEPARATOR.test(text)) return false;
  const by = text.match(BY);
  if (by) return !isMarkedBy(text, by);
  return !/[(\[][^()\[\]]+[)\]]?$/.test(text) && !QUOTED_THEN_NAME.test(raw.trim());
}

/**
 * Every plausible reading of a user-typed book reference, most likely first.
 * People write the author a dozen ways, and some are ambiguous on their face
 * ("A - B" could be title-author, author-title, or a title with a dash in
 * it), so the lookup tries each reading in turn until the catalog has a hit.
 *
 * Understood: "Title by Author", "Title, by Author", "Title (Author)",
 * "Title [Author]", "Title - Author" with any dash (-, --, en, em) or | / ~,
 * "Author - Title", "Title: Author", "Title, Author", and a quoted title
 * followed by the author. List markers, emoji bullets, quotes, and markdown
 * emphasis are stripped first.
 */
export function bookQueryCandidates(raw: string): BookQuery[] {
  const text = wholeTitle(raw);
  const whole: BookQuery = { title: text };
  const out: BookQuery[] = [];
  const add = (title: string, author?: string) => {
    const q = makeQuery(title, author);
    if (q && !out.some((o) => o.title === q.title && o.author === q.author)) out.push(q);
  };

  // "Title by Author", "Title, by Author", "Title (by Author)", "Title written by Author"
  const by = text.match(BY);
  if (by) {
    const title = by[1].replace(/\s+written$/i, '');
    if (isMarkedBy(text, by)) {
      add(title, by[2]);
      add(whole.title);
      add(title);
    } else if (looksLikeName(by[2])) {
      // "death by chocolate" is a title; "dune by frank herbert" is not. The catalog decides.
      add(title, by[2]);
      add(whole.title);
    }
    if (out.length) return out;
  }

  // "Title - Author" / "Author - Title", with any dash or bar
  const parts = text.split(SEPARATOR).map((p) => p.trim());
  if (parts.length > 1 && parts.every((p) => p.length > 0)) {
    const last = parts.length - 1;
    add(parts.slice(0, last).join(' - '), parts[last]);
    add(parts.slice(1).join(' - '), parts[0]);
    add(whole.title);
    add(parts.slice(0, last).join(' - '));
    return out;
  }

  // "Title (Author)" / "Title [Author]", but not "Title (Book 2)" or "Title (1965)"
  // The closing bracket is optional: pasted text is often cut off mid-way.
  const paren = text.match(/^(.+?)\s*[(\[]([^()\[\]]+)[)\]]?$/);
  if (paren && looksLikeName(paren[2]) && !EDITION_NOTE.test(paren[2].trim())) {
    add(paren[1], paren[2]);
    add(whole.title);
    add(paren[1]);
    return out;
  }

  // "Title" Author
  const quoted = raw.trim().match(QUOTED_THEN_NAME);
  if (quoted && looksLikeName(quoted[2])) {
    add(quoted[1], quoted[2]);
    add(quoted[1]);
    return out;
  }

  // "Title, Author": only reaches here when each line is one book
  const comma = text.match(/^(.+),\s*([^,]+)$/);
  if (comma && looksLikeFullName(comma[2])) {
    add(comma[1], comma[2]);
    add(whole.title);
    return out;
  }

  // "Title: Author" / "Author: Title". Usually a colon is a subtitle; the catalog decides.
  const colon = text.match(/^(.+?):\s+(.+)$/);
  if (colon) {
    if (looksLikeFullName(colon[2])) add(colon[1], colon[2]);
    // The catalog files a subtitle separately, so "Sapiens: A Brief History of
    // Humankind" is found as "Sapiens" and confirmed by its subtitle.
    const head = makeQuery(colon[1]);
    const subtitle = stripWrapping(colon[2]);
    if (head && subtitle) out.push({ ...head, subtitle });
    add(whole.title);
    if (looksLikeFullName(colon[1])) add(colon[2], colon[1]);
    return out;
  }

  return [whole];
}

/** The typed text as one title: list marker, quotes, and markdown emphasis removed. */
function wholeTitle(raw: string): string {
  return stripWrapping(
    stripListMarker(raw)
      .replace(/[*`"“”«»]+|~~|__+/g, '')
      .replace(/(^|\s)_(?=\S)|(?<=\S)_(?=\s|$)/g, '$1')
  );
}

/** "Title by Author", "Title, by Author", "Title (by Author)", "Title written by Author" */
const BY = /^(.+)(?:\s+|\s*[,(\[–—-]\s*)(?:written\s+)?by[:\s]\s*(.+)$/i;

const QUOTED_THEN_NAME = /^[^\p{L}\p{N}]*["“«]([^"“”«»]+)["”»][\s,:]*(.+)$/u;

/** A "by" that is clearly an author credit: set off by punctuation, or followed by a capitalized name. */
function isMarkedBy(text: string, by: RegExpMatchArray): boolean {
  const setOff = /^\s*[,(\[–—-]/.test(text.slice(by[1].length));
  return setOff || /^\p{Lu}/u.test(stripWrapping(by[2]));
}

/**
 * What separates a title from an author: a spaced hyphen or en dash (so
 * "Catch-22" and "1914–1918" survive), a hyphen with a space on one side, a
 * double hyphen or em dash with or without spaces, a bar, or a spaced slash,
 * tilde, or bullet.
 */
const SEPARATOR = /\s+[-–]+\s+|\s*(?:--+|[—―]+)\s*|\s+[-–](?=[^\s\d-])|(?<=[^\s-])[-–]\s+|\s*\|+\s*|\s+[/~•·]+\s+|\t+/u;

const EDITION_NOTE = /^(?:book|vol|volume|part|series|a novel|novel|novella|paperback|hardcover|hardback|audiobook|audio|kindle|ebook|e-book|reread|re-read|fiction|nonfiction|non-fiction|memoir|ya|classic|standalone|trilogy|duology|unabridged|abridged|illustrated|translated|new|used)\b/i;

const NOT_NAME_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'on', 'to', 'for', 'with', 'from', 'at', 'is', 'my', 'or']);

/** One to five words of letters, no digits, no articles or prepositions. */
function looksLikeName(text: string): boolean {
  const words = firstAuthor(stripWrapping(text)).split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 5) return false;
  return words.every((w) => /^[\p{L}][\p{L}.'’-]*$/u.test(w) && !NOT_NAME_WORDS.has(w.toLowerCase()));
}

/**
 * A name of at least two words. A colon or comma is weak evidence of an
 * author, and a lone word after one ("Spider-Man: Blue", "Tinker, Tailor,
 * Soldier, Spy") is nearly always more title.
 */
function looksLikeFullName(text: string): boolean {
  return looksLikeName(text) && firstAuthor(stripWrapping(text)).split(/\s+/).length >= 2;
}

/** "1. ", "2) ", "- ", "• ", "[ ] ", keycap and other emoji bullets. */
function stripListMarker(text: string): string {
  return text
    .trim()
    .replace(
      /^(?:(?:\d+[.)](?=\s)|#\d+[.:)]?(?=\s)|\d️?⃣|\[[ xX✓✔]?\]|[-*•·▪◦‣–—>]+(?=\s)|[\u{1F1E6}-\u{1F1FF}]|\p{Extended_Pictographic}[️‍\u{1F3FB}-\u{1F3FF}]*)\s*)+/u,
      ''
    );
}

/** Trim quotes, markdown emphasis, and stray punctuation from around a title or name. */
function stripWrapping(text: string): string {
  let t = text.trim();
  for (let i = 0; i < 3; i++) {
    const before = t;
    t = t.replace(/^(?:\*+|_+|`+|~~)|(?:\*+|_+|`+|~~)$/g, '').trim();
    t = t.replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/g, '').trim();
    t = t.replace(/^[,;:]+|[,;:]+$/g, '').trim();
    if (t === before) break;
  }
  return t;
}

/** "Terry Pratchett & Neil Gaiman (1990)" -> "Terry Pratchett": what a catalog author search wants. */
function firstAuthor(author: string): string {
  const name = author
    .replace(/\s*[(\[][^()\[\]]*[)\]]?\s*$/, '')
    .replace(/[)\]]+$/, '')
    .split(/\s*(?:[,;&+/]|\band\b|\bwith\b)\s*/i)[0];
  return stripWrapping(name);
}

function makeQuery(title: string, author?: string): BookQuery | null {
  const t = stripWrapping(title.replace(/[\s,(\[|/~–—-]+$/, ''));
  if (!t) return null;
  const a = author ? firstAuthor(stripWrapping(author)) : '';
  return a ? { title: t, author: a } : { title: t };
}

const ABBREVIATIONS: Array<[RegExp, string]> = [
  [/\bmt\b\.?/gi, 'Mount'],
  [/\bst\b\.?/gi, 'Saint'],
  [/\bdr\b\.?/gi, 'Doctor'],
  [/\bft\b\.?/gi, 'Fort'],
  [/\bvs\b\.?/gi, 'versus'],
  [/\s*&\s*/g, ' and '],
];

/** The title with "Mt", "St", "&" and the like spelled out, or null if it has none. */
export function expandAbbreviations(title: string): string | null {
  let out = title;
  for (const [pattern, word] of ABBREVIATIONS) out = out.replace(pattern, word);
  out = out.replace(/\s+/g, ' ').trim();
  return out !== title.trim() ? out : null;
}

/** Lowercase, strip punctuation, collapse whitespace, for fuzzy title equality. */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Strip HTML tags and decode the handful of entities catalog blurbs use. */
export function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** normalizeTitle with whitespace removed, so "bright haven" equals "brighthaven". */
export function compactTitle(title: string): string {
  return normalizeTitle(title).replace(/\s+/g, '');
}

/**
 * How alike two titles are, 0..1, ignoring case, punctuation, and word
 * boundaries. 1 is an exact match; a subtitle-only difference scores 0.9;
 * anything else is the Sørensen-Dice coefficient of character bigrams.
 */
export function titleSimilarity(a: string, b: string): number {
  const ca = compactTitle(a);
  const cb = compactTitle(b);
  if (!ca || !cb) return 0;
  if (ca === cb) return 1;
  const [short, long] = ca.length <= cb.length ? [ca, cb] : [cb, ca];
  if (short.length >= 4 && long.startsWith(short) && short.length / long.length >= 0.5) return 0.9;
  return dice(ca, cb);
}

function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    out.set(g, (out.get(g) || 0) + 1);
  }
  return out;
}

function dice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let overlap = 0;
  for (const [g, n] of ga) overlap += Math.min(n, gb.get(g) || 0);
  return (2 * overlap) / (a.length - 1 + b.length - 1);
}
