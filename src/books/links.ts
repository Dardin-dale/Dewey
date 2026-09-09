/**
 * Links to human-written sources. These are search pages, since none of the
 * sites expose an API that maps a title to a record.
 */
import { BookQuery } from './types';

function q(query: BookQuery): string {
  return encodeURIComponent(query.author ? `${query.title} ${query.author}` : query.title);
}

export function storyGraphSearchUrl(query: BookQuery): string {
  return `https://app.thestorygraph.com/browse?search_term=${q(query)}`;
}

export function bookTriggerWarningsSearchUrl(query: BookQuery): string {
  return `https://booktriggerwarnings.com/index.php?search=${q(query)}`;
}

export function readingGroupGuidesSearchUrl(query: BookQuery): string {
  return `https://www.readinggroupguides.com/search/google?query=${q(query)}&as_sitesearch=readinggroupguides.com`;
}

export function litLoversSearchUrl(query: BookQuery): string {
  return `https://www.litlovers.com/search?q=${q(query)}`;
}

export function openLibrarySearchUrl(query: BookQuery): string {
  return `https://openlibrary.org/search?title=${encodeURIComponent(query.title)}${
    query.author ? `&author=${encodeURIComponent(query.author)}` : ''
  }`;
}

export interface SourceLink {
  label: string;
  url: string;
  note: string;
}

export function discussionGuideLinks(query: BookQuery): SourceLink[] {
  return [
    {
      label: 'ReadingGroupGuides',
      url: readingGroupGuidesSearchUrl(query),
      note: 'publisher and editor-written discussion guides',
    },
    {
      label: 'LitLovers',
      url: litLoversSearchUrl(query),
      note: 'reading guides with summaries and questions',
    },
  ];
}

export function contentWarningLinks(query: BookQuery): SourceLink[] {
  return [
    {
      label: 'The StoryGraph',
      url: storyGraphSearchUrl(query),
      note: 'reader-submitted content warnings on each book page',
    },
    {
      label: 'Book Trigger Warnings',
      url: bookTriggerWarningsSearchUrl(query),
      note: 'community wiki of trigger warnings',
    },
  ];
}

/** Render links as a single Discord markdown line: [A](u) · [B](u) */
export function linkLine(links: SourceLink[]): string {
  return links.map((l) => `[${l.label}](${l.url})`).join(' · ');
}
