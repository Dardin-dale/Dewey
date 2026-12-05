/**
 * Book club features. Each one returns a BotMessage and decides, based on
 * the active bot profile, whether an LLM is involved at all.
 *
 *   Dewey  -> Open Library metadata + LLM text, with source links underneath
 *   Marian -> Open Library metadata + publisher description, links only
 *
 * Both show the catalog's cover and details for the book. On Marian a book
 * the catalog cannot find gets a private "did you mean" in place of an answer.
 */
import { getBotProfile, BotProfile } from './bots';
import {
  lookupBook,
  parseBookQuery,
  bookContext,
  openLibrarySearchUrl,
  discussionGuideLinks,
  contentWarningLinks,
  linkLine,
  BookInfo,
  BookLookup,
  BookQuery,
} from './books';
import { getProviderManager } from './llm/provider';
import {
  BotMessage,
  bookMessage,
  sourceLinksMessage,
  notFoundMessage,
  correctionNote,
  textMessage,
} from './discord/messages';
import { BatchResult } from './discord/api';

export type SynopsisResult = BatchResult;

/**
 * /synopsis
 * Dewey writes a spoiler-free synopsis grounded on the catalog record.
 * Marian shows the publisher description verbatim.
 */
export async function synopsisFor(rawTitle: string): Promise<BotMessage> {
  const profile = getBotProfile();
  const query = parseBookQuery(rawTitle);
  const lookup = await lookupBook(rawTitle);
  const { info } = lookup;
  const note = noteFor(lookup);

  if (!profile.ai) {
    if (!info) return notFoundMessage(profile, rawTitle, openLibrarySearchUrl(query), lookup.suggestions);
    const body = info.description || `No description on file. [View on ${info.source}](${info.url}).`;
    return bookMessage(profile, info, rawTitle, body, `Publisher description via ${info.source}`, note);
  }

  const manager = getProviderManager();
  const text = await manager.generateSynopsis(info?.title || query.title, info ? bookContext(info) : undefined);
  const footer = info
    ? `AI synopsis by ${manager.getCurrentProvider()} · details from ${info.source}`
    : `AI synopsis by ${manager.getCurrentProvider()} · no catalog record found`;
  return bookMessage(profile, info, query.title, text, footer, note);
}

/** The "showing results for" line when the match came from a corrected search. */
function noteFor(lookup: BookLookup): string | undefined {
  return lookup.info && lookup.correctedFrom ? correctionNote(lookup.correctedFrom, lookup.info) : undefined;
}

/** Search the guide sites for the catalog title when we have one, else what was typed. */
function linkQuery(info: BookInfo | null, typed: BookQuery): BookQuery {
  return info ? { title: info.title, author: info.authors[0] } : typed;
}

/** Synopses for many titles in parallel; results keep input order. */
export async function batchSynopses(titles: string[]): Promise<SynopsisResult[]> {
  return Promise.all(
    titles.map(async (title): Promise<SynopsisResult> => {
      try {
        return { title, message: await synopsisFor(title) };
      } catch (error) {
        console.error(`Error generating synopsis for ${title}:`, error);
        return {
          title,
          message: textMessage(`## ${title}\n\n❌ Error: ${error instanceof Error ? error.message : 'Unknown error'}`),
          error: true,
        };
      }
    })
  );
}

/**
 * /discussion
 * Dewey generates questions and appends guide links.
 * Marian links to publisher and reading-group guides only.
 */
export async function discussionFor(rawTitle: string): Promise<BotMessage> {
  const profile = getBotProfile();
  const query = parseBookQuery(rawTitle);
  const lookup = await lookupBook(rawTitle);
  const { info } = lookup;
  const links = discussionGuideLinks(linkQuery(info, query));

  if (!profile.ai) {
    if (!info) return notFoundMessage(profile, rawTitle, openLibrarySearchUrl(query), lookup.suggestions);
    return sourceLinksMessage(
      profile,
      rawTitle,
      query,
      'Discussion guides',
      'Here are two good places to find reading guides and discussion questions for this book:',
      links,
      info,
      noteFor(lookup)
    );
  }

  const provider = getProviderManager().getProvider();
  const questions = await provider.generate(info?.title || query.title, info ? bookContext(info) : undefined, 'discussion');
  return withBookCard(
    profile,
    info,
    `# Discussion Questions: ${info?.title || query.title}\n\n${questions}\n\n📎 Human-written guides: ${linkLine(links)}`
  );
}

/**
 * /content-warnings
 * Dewey generates a severity-grouped list and appends community sources.
 * Marian links to community-sourced warnings only.
 */
export async function contentWarningsFor(rawTitle: string): Promise<BotMessage> {
  const profile = getBotProfile();
  const query = parseBookQuery(rawTitle);
  const lookup = await lookupBook(rawTitle);
  const { info } = lookup;
  const links = contentWarningLinks(linkQuery(info, query));

  if (!profile.ai) {
    if (!info) return notFoundMessage(profile, rawTitle, openLibrarySearchUrl(query), lookup.suggestions);
    return sourceLinksMessage(
      profile,
      rawTitle,
      query,
      'Content warnings',
      'Here are two places to check for content warnings on this book:',
      links,
      info,
      noteFor(lookup)
    );
  }

  const provider = getProviderManager().getProvider();
  const warnings = await provider.generate(info?.title || query.title, undefined, 'content-warnings');
  return withBookCard(profile, info, `${warnings}\n\n📎 Reader-sourced warnings: ${linkLine(links)}`);
}

/** Generated text with the catalog's cover and details for the book attached, when it was found. */
function withBookCard(profile: BotProfile, info: BookInfo | null, text: string): BotMessage {
  if (!info) return textMessage(text);
  const card = bookMessage(profile, info, info.title, undefined, `Details from ${info.source}`);
  return { content: text, embeds: card.embeds };
}

/** /recommend (Dewey only) */
export async function recommendationsFor(basedOn: string): Promise<BotMessage> {
  const profile = getBotProfile();
  if (!profile.ai) {
    return textMessage(`${profile.emoji} Recommendations aren't available on ${profile.name}.`);
  }
  const provider = getProviderManager().getProvider();
  const recommendations = await provider.generate(basedOn, undefined, 'recommendations', basedOn);
  return textMessage(
    `# Book Recommendations\n\nBased on: **${basedOn}**\n\n${recommendations}\n\n_💡 Tip: Recommendations are AI-generated and may vary. Always check reviews!_`
  );
}

/**
 * Parse book titles from user input.
 * Newline, semicolon, or comma separated input is split directly. Freeform text falls
 * back to LLM extraction on Dewey; Marian uses the simple split as-is.
 */
export async function parseTitles(input: string): Promise<string[]> {
  const simple = simpleParseTitles(input);
  if (looksLikeTitleList(simple)) {
    return simple;
  }

  const profile = getBotProfile();
  if (!profile.ai) {
    console.log('Freeform input with no LLM extraction available; using simple parse');
    return simple;
  }

  console.log('Simple parse looked conversational, using LLM extraction');
  const extracted = await getProviderManager().getProvider().extractTitles(input);
  return extracted.length > 0 ? extracted : simple;
}

/**
 * Split a list of books into one entry each. With several lines, each line is
 * a book and its commas are its own ("Dune, Frank Herbert"). On one line,
 * semicolons separate books if there are any, otherwise commas do, except
 * that ", by Author" stays with its title.
 */
export function simpleParseTitles(input: string): string[] {
  const clean = (parts: string[]) => parts.map((t) => t.trim()).filter((t) => t.length > 0);
  const lines = clean(input.split(/\r?\n/));
  if (lines.length > 1) return lines;

  const line = lines[0] || '';
  if (line.includes(';')) return clean(line.split(';'));
  const titles: string[] = [];
  for (const part of clean(line.split(','))) {
    if (titles.length && /^(?:written\s+)?by\s/i.test(part)) titles[titles.length - 1] += `, ${part}`;
    else titles.push(part);
  }
  return titles;
}

export function looksLikeTitleList(titles: string[]): boolean {
  if (titles.length === 0) return false;
  return titles.every(
    (title) =>
      title.length <= 100 &&
      !/\bor\b/i.test(title) &&
      !/\b(we|you|should|talked|about|add|any|others|thinking)\b/i.test(title) &&
      !/[….]$/.test(title)
  );
}

export type { BookInfo };
