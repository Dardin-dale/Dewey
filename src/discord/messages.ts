/**
 * Message payloads and embed builders shared by both bots.
 */
import { APIEmbed } from 'discord-api-types/v10';
import { BookInfo, BookQuery, SourceLink } from '../books';
import { BotProfile } from '../bots';

/** What a feature hands back to be posted: text, embeds, or both. */
export interface BotMessage {
  content?: string;
  embeds?: APIEmbed[];
  /** Show only to the person who ran the command (a miss or "did you mean" is noise to everyone else). */
  private?: boolean;
}

export const EMBED_DESCRIPTION_MAX = 4096;
/** Leave headroom under the 6000-char total embed budget for fields/footer */
const EMBED_DESCRIPTION_SAFE = 3800;

export function textMessage(content: string): BotMessage {
  return { content };
}

/**
 * Build a book card. If `body` is too long for an embed description it is
 * moved to `content` so nothing gets truncated.
 */
export function bookMessage(
  profile: BotProfile,
  info: BookInfo | null,
  fallbackTitle: string,
  body: string | undefined,
  footer: string,
  note?: string
): BotMessage {
  const embed: APIEmbed = {
    title: info?.title || fallbackTitle,
    color: profile.color,
    footer: { text: footer },
  };
  if (info) {
    embed.url = info.url;
    if (info.authors.length) embed.author = { name: `by ${info.authors.join(', ')}` };
    if (info.coverUrl) embed.thumbnail = { url: info.coverUrl };
    embed.fields = bookFields(info);
  }

  let content: string | undefined;
  if (body && body.length <= EMBED_DESCRIPTION_SAFE) {
    embed.description = body;
  } else if (body) {
    content = body;
  } else if (!info) {
    embed.description = 'No description available.';
  }

  content = [note, content].filter(Boolean).join('\n\n') || undefined;
  return content ? { embeds: [embed], content } : { embeds: [embed] };
}

function bookFields(info: BookInfo): APIEmbed['fields'] {
  const fields: NonNullable<APIEmbed['fields']> = [];
  if (info.year) fields.push({ name: 'Published', value: String(info.year), inline: true });
  if (info.pageCount) fields.push({ name: 'Pages', value: String(info.pageCount), inline: true });
  if (info.rating) {
    const count = info.ratingsCount ? ` (${info.ratingsCount})` : '';
    fields.push({ name: 'Rating', value: `★ ${info.rating.toFixed(1)}${count}`, inline: true });
  }
  if (info.subjects?.length) {
    fields.push({ name: 'Subjects', value: info.subjects.slice(0, 5).join(', ').slice(0, 1024) });
  }
  return fields;
}

/** A card that points at human-written sources instead of generating text. */
export function sourceLinksMessage(
  profile: BotProfile,
  title: string,
  query: BookQuery,
  heading: string,
  lead: string,
  links: SourceLink[],
  info: BookInfo | null,
  note?: string
): BotMessage {
  const embed: APIEmbed = {
    title: `${heading}: ${info?.title || title}`,
    color: profile.color,
    description: lead,
    fields: links.map((l) => ({ name: l.label, value: `[Search ${l.label}](${l.url})\n${l.note}` })),
    footer: { text: profile.footer },
  };
  if (info?.url) embed.url = info.url;
  if (info?.coverUrl) embed.thumbnail = { url: info.coverUrl };
  return note ? { content: note, embeds: [embed] } : { embeds: [embed] };
}

/** "Searched for X, showing Y" line for a corrected match. */
export function correctionNote(typed: string, info: BookInfo): string {
  return `🔎 Showing results for **${info.title}** (searched for "${typed}").`;
}

export function notFoundMessage(
  profile: BotProfile,
  title: string,
  searchUrl: string,
  suggestions: BookInfo[] = []
): BotMessage {
  const lines = [`${profile.emoji} I couldn't find **${title}**.`];
  if (suggestions.length) {
    lines.push('', 'Did you mean:');
    for (const s of suggestions) {
      const by = s.authors.length ? ` by ${s.authors.join(', ')}` : '';
      const year = s.year ? ` (${s.year})` : '';
      lines.push(`• [${s.title}](${s.url})${by}${year}`);
    }
    lines.push('');
  } else {
    lines.push('');
  }
  lines.push(`Try adding the author ("Title by Author" or "Title - Author"), or [search Open Library](${searchUrl}) directly.`);
  return { content: lines.join('\n'), private: true };
}
