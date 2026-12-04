/**
 * Thin Discord REST helpers: follow-ups, threads, polls.
 * All senders accept a BotMessage so features can return embeds.
 */
import {
  APIChatInputApplicationCommandInteraction,
  APIMessageApplicationCommandInteraction,
} from 'discord-api-types/v10';
import { BotMessage } from './messages';

type AnyCommandInteraction =
  | APIChatInputApplicationCommandInteraction
  | APIMessageApplicationCommandInteraction;

const API = 'https://discord.com/api/v10';
const EPHEMERAL = 64;

function botHeaders(): Record<string, string> | null {
  const token = process.env.DISCORD_BOT_SECRET_TOKEN;
  if (!token) {
    console.error('DISCORD_BOT_SECRET_TOKEN not set');
    return null;
  }
  return { 'Content-Type': 'application/json', Authorization: `Bot ${token}` };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Split content into chunks that fit Discord's 2000 char limit,
 * preferring paragraph, then line, then word boundaries.
 */
export function splitContent(content: string, maxLength: number = 1900): string[] {
  if (content.length <= maxLength) return [content];

  const chunks: string[] = [];
  let remaining = content;
  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      chunks.push(remaining);
      break;
    }
    let splitIndex = remaining.lastIndexOf('\n\n', maxLength);
    if (splitIndex === -1 || splitIndex < maxLength / 2) splitIndex = remaining.lastIndexOf('\n', maxLength);
    if (splitIndex === -1 || splitIndex < maxLength / 2) splitIndex = remaining.lastIndexOf(' ', maxLength);
    if (splitIndex === -1 || splitIndex < maxLength / 2) splitIndex = maxLength;
    chunks.push(remaining.substring(0, splitIndex).trim());
    remaining = remaining.substring(splitIndex).trim();
  }
  return chunks;
}

/**
 * Turn one BotMessage into the sequence of Discord message bodies needed to
 * post it. Embeds ride on the first body; long content spills into more.
 */
export function toBodies(message: BotMessage, flags?: number): Record<string, unknown>[] {
  const chunks = message.content ? splitContent(message.content) : [];
  const bodies: Record<string, unknown>[] = chunks.map((content) => ({ content }));
  if (message.embeds?.length) {
    if (bodies.length === 0) bodies.push({});
    bodies[0].embeds = message.embeds;
  }
  if (flags) bodies.forEach((b) => (b.flags = flags));
  return bodies;
}

async function postAll(
  url: string,
  headers: Record<string, string>,
  bodies: Record<string, unknown>[],
  delayMs: number = 250
): Promise<boolean> {
  for (let i = 0; i < bodies.length; i++) {
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(bodies[i]) });
    if (!response.ok) {
      console.error('Discord API error:', response.status, await response.text());
      return false;
    }
    if (i < bodies.length - 1) await sleep(delayMs);
  }
  return true;
}

function asMessage(message: BotMessage | string): BotMessage {
  return typeof message === 'string' ? { content: message } : message;
}

/** Follow up on a deferred interaction. */
export async function sendFollowUp(
  interaction: AnyCommandInteraction,
  message: BotMessage | string,
  ephemeral: boolean = false
): Promise<void> {
  const url = `${API}/webhooks/${interaction.application_id}/${interaction.token}`;
  const bodies = toBodies(asMessage(message), ephemeral ? EPHEMERAL : undefined);
  try {
    await postAll(url, { 'Content-Type': 'application/json' }, bodies);
  } catch (error) {
    console.error('Error sending follow-up:', error);
  }
}

/**
 * Answer a publicly deferred interaction. A private message cannot simply be
 * flagged: the first follow-up takes the place of the public "thinking..."
 * reply and inherits its visibility. So that reply is deleted first, and the
 * follow-up is then a new message that only the invoker sees.
 */
export async function sendReply(interaction: AnyCommandInteraction, message: BotMessage): Promise<void> {
  if (message.private) await deleteOriginalResponse(interaction);
  await sendFollowUp(interaction, message, !!message.private);
}

async function deleteOriginalResponse(interaction: AnyCommandInteraction): Promise<void> {
  const url = `${API}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`;
  try {
    const response = await fetch(url, { method: 'DELETE' });
    if (!response.ok) console.error('Discord API error deleting original response:', response.status, await response.text());
  } catch (error) {
    console.error('Error deleting original response:', error);
  }
}

/** Post a message into a channel or thread with the bot token. */
export async function sendToChannel(channelId: string, message: BotMessage | string): Promise<void> {
  const headers = botHeaders();
  if (!headers) return;
  await postAll(`${API}/channels/${channelId}/messages`, headers, toBodies(asMessage(message)));
}

export const sendToThread = sendToChannel;

export interface BatchResult {
  title: string;
  message: BotMessage;
  error?: boolean;
}

/**
 * Post batch results into a thread, one book per message, in order. Private
 * results cannot go in a thread; they are returned for sendPrivateResults.
 */
export async function sendBatchToThread(threadId: string, results: BatchResult[]): Promise<BatchResult[]> {
  const shown = results.filter((r) => !r.message.private);
  for (let i = 0; i < shown.length; i++) {
    await sendToChannel(threadId, shown[i].message);
    if (i < shown.length - 1) await sleep(500);
  }
  return results.filter((r) => r.message.private);
}

/**
 * Send private results to the invoker alone. Only private once the
 * interaction has had its first follow-up, which takes the deferral's
 * visibility whatever its own flags say.
 */
export async function sendPrivateResults(interaction: AnyCommandInteraction, results: BatchResult[]): Promise<void> {
  for (let i = 0; i < results.length; i++) {
    await sendFollowUp(interaction, results[i].message, true);
    if (i < results.length - 1) await sleep(500);
  }
}

/** Post batch results as interaction follow-ups, in order; private ones to the invoker alone. */
export async function sendBatchResults(
  interaction: AnyCommandInteraction,
  results: BatchResult[]
): Promise<void> {
  for (let i = 0; i < results.length; i++) {
    await sendFollowUp(interaction, results[i].message, !!results[i].message.private);
    if (i < results.length - 1) await sleep(500);
  }
}

async function createThread(url: string, body: Record<string, unknown>): Promise<string | null> {
  const headers = botHeaders();
  if (!headers) return null;
  try {
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!response.ok) {
      console.error('Failed to create thread:', response.status, await response.text());
      return null;
    }
    const thread = (await response.json()) as { id: string; name: string };
    console.log('Created thread:', thread.id, thread.name);
    return thread.id;
  } catch (error) {
    console.error('Error creating thread:', error);
    return null;
  }
}

/** Create a public thread that is not attached to a message. */
export function createStandaloneThread(channelId: string, name: string): Promise<string | null> {
  return createThread(`${API}/channels/${channelId}/threads`, {
    name: name.substring(0, 100),
    type: 11,
    auto_archive_duration: 1440,
  });
}

/** Create a thread hanging off an existing message. */
export function createThreadFromMessage(
  channelId: string,
  messageId: string,
  name: string
): Promise<string | null> {
  return createThread(`${API}/channels/${channelId}/messages/${messageId}/threads`, {
    name: name.substring(0, 100),
    auto_archive_duration: 1440,
  });
}

export interface PollOptions {
  question: string;
  answers: string[];
  durationHours: number;
  allowMultiselect: boolean;
}

/** Create a native Discord poll; returns the poll message id. */
export async function createPoll(channelId: string, poll: PollOptions): Promise<string | null> {
  const headers = botHeaders();
  if (!headers) return null;
  const response = await fetch(`${API}/channels/${channelId}/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      poll: {
        question: { text: poll.question.substring(0, 300) },
        answers: poll.answers.map((text) => ({ poll_media: { text: text.substring(0, 55) } })),
        duration: poll.durationHours,
        allow_multiselect: poll.allowMultiselect,
      },
    }),
  });
  if (!response.ok) {
    console.error('Failed to create poll:', response.status, await response.text());
    return null;
  }
  const message = (await response.json()) as { id: string };
  return message.id;
}
