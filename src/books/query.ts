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
