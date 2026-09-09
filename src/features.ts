/**
 * Book club features. Each one returns a BotMessage and decides, based on
 * the active bot profile, whether an LLM is involved at all.
 *
 *   Dewey  -> Open Library metadata + LLM text, with source links underneath
 *   Marian -> Open Library metadata + publisher description, links only
 */
import { getBotProfile } from './bots';
import {
  lookupBook,
  parseBookQuery,
  bookContext,
  openLibrarySearchUrl,
  discussionGuideLinks,
  contentWarningLinks,
  linkLine,
  BookInfo,
} from './books';
import { getProviderManager } from './llm/provider';
import { BotMessage, bookMessage, sourceLinksMessage, notFoundMessage, textMessage } from './discord/messages';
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
  const info = await lookupBook(rawTitle);

  if (!profile.ai) {
    if (!info) return notFoundMessage(profile, rawTitle, openLibrarySearchUrl(query));
    const body = info.description || `No description on file. [View on ${info.source}](${info.url}).`;
    return bookMessage(profile, info, rawTitle, body, `Publisher description via ${info.source}`);
  }

  const manager = getProviderManager();
  const text = await manager.generateSynopsis(query.title, info ? bookContext(info) : undefined);
  const footer = info
    ? `AI synopsis by ${manager.getCurrentProvider()} · details from ${info.source}`
    : `AI synopsis by ${manager.getCurrentProvider()} · no catalog record found`;
  return bookMessage(profile, info, query.title, text, footer);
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
  const info = await lookupBook(rawTitle);
  const links = discussionGuideLinks(query);

  if (!profile.ai) {
    return sourceLinksMessage(
      profile,
      rawTitle,
      query,
      'Discussion guides',
      "I don't write discussion questions, but people do. These sites collect publisher and editor-written reading guides:",
      links,
      info
    );
  }

  const provider = getProviderManager().getProvider();
  const questions = await provider.generate(query.title, info ? bookContext(info) : undefined, 'discussion');
  return textMessage(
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
  const links = contentWarningLinks(query);

  if (!profile.ai) {
    const info = await lookupBook(rawTitle);
    return sourceLinksMessage(
      profile,
      rawTitle,
      query,
      'Content warnings',
      'Content warnings are best sourced from readers. Both of these are community-maintained and spoiler-conscious:',
      links,
      info
    );
  }

  const provider = getProviderManager().getProvider();
  const warnings = await provider.generate(query.title, undefined, 'content-warnings');
  return textMessage(`${warnings}\n\n📎 Reader-sourced warnings: ${linkLine(links)}`);
}

/** /recommend (Dewey only) */
export async function recommendationsFor(basedOn: string): Promise<BotMessage> {
  const profile = getBotProfile();
  if (!profile.ai) {
    return textMessage(`${profile.emoji} ${profile.name} doesn't make recommendations. Ask your book club!`);
  }
  const provider = getProviderManager().getProvider();
  const recommendations = await provider.generate(basedOn, undefined, 'recommendations', basedOn);
  return textMessage(
    `# Book Recommendations\n\nBased on: **${basedOn}**\n\n${recommendations}\n\n_💡 Tip: Recommendations are AI-generated and may vary. Always check reviews!_`
  );
}

/**
 * Parse book titles from user input.
 * Comma or newline separated input is split directly. Freeform text falls
 * back to LLM extraction on Dewey; Marian uses the simple split as-is.
 */
export async function parseTitles(input: string): Promise<string[]> {
  const simple = simpleParseTitles(input);
  if (looksLikeTitleList(simple)) {
    return simple;
  }

  const profile = getBotProfile();
  if (!profile.ai) {
    console.log('Freeform input on an AI-free bot; using simple parse');
    return simple;
  }

  console.log('Simple parse looked conversational, using LLM extraction');
  const extracted = await getProviderManager().getProvider().extractTitles(input);
  return extracted.length > 0 ? extracted : simple;
}

export function simpleParseTitles(input: string): string[] {
  const separator = input.includes(',') ? ',' : input.includes('\n') ? '\n' : null;
  const parts = separator ? input.split(separator) : [input];
  return parts.map((t) => t.trim()).filter((t) => t.length > 0);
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
