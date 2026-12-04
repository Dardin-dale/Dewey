/**
 * Discord interaction routing.
 *
 * This runs inside Discord's 3-second window, so it only validates input and
 * returns either an immediate reply or a deferred acknowledgement. The real
 * work happens in processDeferred (src/index.ts).
 */
import {
  InteractionType,
  InteractionResponseType,
  APIInteraction,
  APIChatInputApplicationCommandInteraction,
  APIMessageApplicationCommandInteraction,
  ApplicationCommandType,
} from 'discord-api-types/v10';
import { getBotProfile, BotProfile } from '../bots';
import { getProviderManager } from '../llm/provider';
import { simpleParseTitles } from '../features';

export interface InteractionResponse {
  type: number;
  data?: any;
}

const EPHEMERAL = 64;

export async function handleInteraction(interaction: APIInteraction): Promise<InteractionResponse> {
  if (interaction.type === InteractionType.Ping) {
    return { type: InteractionResponseType.Pong };
  }

  if (interaction.type !== InteractionType.ApplicationCommand) {
    return errorResponse('Unknown interaction type');
  }

  const profile = getBotProfile();

  if (interaction.data.type === ApplicationCommandType.Message) {
    const messageInteraction = interaction as APIMessageApplicationCommandInteraction;
    if (!profile.messageCommands.includes(messageInteraction.data.name)) {
      return unavailableResponse(profile, messageInteraction.data.name);
    }
    return handleMessageCommand(messageInteraction);
  }

  const commandInteraction = interaction as APIChatInputApplicationCommandInteraction;
  const { name } = commandInteraction.data;

  if (!profile.commands.includes(name)) {
    return unavailableResponse(profile, `/${name}`);
  }

  switch (name) {
    case 'help':
      return helpResponse(profile);
    case 'ping':
      return reply(`${profile.emoji} ${profile.name} is here and ready to help with your book club!`);
    case 'synopsis':
    case 'discussion':
    case 'content-warnings':
      return requireString(commandInteraction, 'title', 'Please provide a book title') || defer();
    case 'recommend':
      return requireString(commandInteraction, 'based_on', 'Please provide a book title or description') || defer();
    case 'synopsis-batch':
      return requireString(commandInteraction, 'titles', 'Please provide at least one book title') || defer();
    case 'poll':
      return handlePollCommand(commandInteraction);
    case 'provider':
      return handleProviderCommand(commandInteraction);
    default:
      return errorResponse(`Unknown command: ${name}`);
  }
}

function reply(content: string, ephemeral: boolean = false): InteractionResponse {
  return {
    type: InteractionResponseType.ChannelMessageWithSource,
    data: ephemeral ? { content, flags: EPHEMERAL } : { content },
  };
}

function defer(ephemeral: boolean = false): InteractionResponse {
  return {
    type: InteractionResponseType.DeferredChannelMessageWithSource,
    ...(ephemeral ? { data: { flags: EPHEMERAL } } : {}),
  };
}

function errorResponse(message: string): InteractionResponse {
  return reply(`❌ ${message}`, true);
}

function unavailableResponse(profile: BotProfile, command: string): InteractionResponse {
  return errorResponse(`${command} isn't available on ${profile.name}.`);
}

/** Returns an error response if the named string option is missing or blank. */
function requireString(
  interaction: APIChatInputApplicationCommandInteraction,
  option: string,
  message: string
): InteractionResponse | null {
  const found = interaction.data.options?.find((o) => o.name === option);
  if (!found || found.type !== 3 || found.value.trim().length === 0) {
    return errorResponse(message);
  }
  return null;
}

export function getStringOption(interaction: APIChatInputApplicationCommandInteraction, name: string): string {
  const option = interaction.data.options?.find((o) => o.name === name);
  return option && option.type === 3 ? option.value.trim() : '';
}

function helpResponse(profile: BotProfile): InteractionResponse {
  const fields = [
    {
      name: '/synopsis [title]',
      value: profile.ai
        ? 'Get a **spoiler-free** synopsis of any book, with cover and details from Open Library. Add the author to disambiguate: "Emma by Jane Austen".'
        : 'Get the publisher description, cover, and details for a book from Open Library. Add the author to disambiguate: "Emma by Jane Austen".',
    },
    {
      name: '/discussion [title]',
      value: profile.ai
        ? 'Generate discussion questions for your meeting, with links to human-written reading guides.'
        : 'Find discussion guides for your meeting on ReadingGroupGuides and LitLovers.',
    },
    {
      name: '/content-warnings [title]',
      value: profile.ai
        ? 'Get content warnings grouped by severity, with links to reader-sourced lists.'
        : 'Find content warnings on The StoryGraph and Book Trigger Warnings.',
    },
    {
      name: '/poll [books]',
      value: 'Create a book poll with a synopses thread. Comma-separated titles, optional instructions, duration and multi-vote.',
    },
  ];
  if (profile.ai) {
    fields.push({
      name: '/recommend [based_on]',
      value: 'Get personalized book recommendations from a title or a description like "cozy mysteries with cats".',
    });
  }
  const batchFormat = profile.ai ? 'comma-separated, one per line, or freeform text' : 'comma-separated or one per line';
  const other = [`\`/ping\` - Check if I'm awake`, `\`/synopsis-batch\` - Get multiple synopses at once (${batchFormat})`];
  if (profile.ai) other.push(`\`/provider status\` - See which AI is powering responses`);
  fields.push({ name: 'Other Commands', value: other.join('\n') });

  return {
    type: InteractionResponseType.ChannelMessageWithSource,
    data: {
      embeds: [
        {
          title: `${profile.emoji} ${profile.name} - Your Book Club Assistant`,
          description: profile.intro,
          color: profile.color,
          fields,
          footer: { text: profile.footer },
        },
      ],
    },
  };
}

function handleMessageCommand(interaction: APIMessageApplicationCommandInteraction): InteractionResponse {
  if (interaction.data.name === 'Generate Synopses') {
    const targetMessage = interaction.data.resolved?.messages?.[interaction.data.target_id];
    const hasPoll = !!(targetMessage as any)?.poll?.answers?.length;
    if (!targetMessage || (!targetMessage.content && !hasPoll)) {
      return errorResponse('Could not read the message content');
    }
    return defer(true);
  }
  return errorResponse(`Unknown message command: ${interaction.data.name}`);
}

/**
 * Text to parse titles from for a message command: poll answers if the
 * target is a poll, otherwise the message body.
 */
export function getMessageCommandContent(interaction: APIMessageApplicationCommandInteraction): string | null {
  const targetMessage = interaction.data.resolved?.messages?.[interaction.data.target_id];
  if (!targetMessage) return null;

  const poll = (targetMessage as any).poll;
  if (poll?.answers && Array.isArray(poll.answers)) {
    const titles = poll.answers
      .map((answer: any) => answer.poll_media?.text)
      .filter((text: string | undefined) => text && text.length > 0);
    if (titles.length > 1) return titles.join('\n'); // one per line, so an answer keeps its own commas
    if (titles.length === 1) return titles[0];
  }
  return targetMessage.content || null;
}

function handlePollCommand(interaction: APIChatInputApplicationCommandInteraction): InteractionResponse {
  const books = getStringOption(interaction, 'books');
  if (!books) return errorResponse('Please provide book titles');

  const titles = simpleParseTitles(books);
  if (titles.length < 2) return errorResponse('Please provide at least 2 book titles for a poll');
  if (titles.length > 10) return errorResponse('Discord polls support a maximum of 10 options');

  return defer(true);
}

function handleProviderCommand(interaction: APIChatInputApplicationCommandInteraction): InteractionResponse {
  const subcommand = interaction.data.options?.[0];
  if (!subcommand) return errorResponse('Invalid provider command');

  const providerManager = getProviderManager();

  if (subcommand.name === 'status') {
    return {
      type: InteractionResponseType.ChannelMessageWithSource,
      data: {
        embeds: [
          {
            title: 'LLM Provider Status',
            fields: [
              { name: 'Current Provider', value: providerManager.getCurrentProvider().toUpperCase(), inline: true },
              { name: 'Available Providers', value: providerManager.getAvailableProviders().join(', ').toUpperCase(), inline: true },
            ],
            color: 0x00ff00,
          },
        ],
        flags: EPHEMERAL,
      },
    };
  }

  if (subcommand.name === 'set') {
    const nameOption = (subcommand as any).options?.find((opt: any) => opt.name === 'name');
    if (!nameOption || nameOption.type !== 3) return errorResponse('Invalid provider name');
    try {
      providerManager.setCurrentProvider(nameOption.value);
      return reply(`✅ Provider switched to **${String(nameOption.value).toUpperCase()}**`, true);
    } catch (error) {
      return errorResponse(error instanceof Error ? error.message : 'Failed to set provider');
    }
  }

  return errorResponse('Unknown provider subcommand');
}
