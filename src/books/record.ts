/**
 * Helpers for working with a catalog record once it has been found.
 */
import { BookInfo } from './types';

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
