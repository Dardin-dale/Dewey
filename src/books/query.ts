import { BookQuery } from './types';

/**
 * Normalize a user-typed book reference into a title and optional author.
 * Handles "1. Title", quotes, and "Title by Author".
 */
export function parseBookQuery(raw: string): BookQuery {
  let text = raw.trim();
  text = text.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, ''); // list markers
  text = text.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim(); // wrapping quotes

  const byMatch = text.match(/^(.+?)\s+by\s+([A-Z][^,()]+)$/);
  if (byMatch) {
    return { title: byMatch[1].trim(), author: byMatch[2].trim() };
  }
  return { title: text };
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
