/**
 * Discord command definitions, filtered per bot profile.
 */
import { SlashCommandBuilder } from '@discordjs/builders';
import { REST } from '@discordjs/rest';
import {
  Routes,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
  ApplicationCommandType,
} from 'discord-api-types/v10';
import { BotProfile } from '../bots';

type MessageCommand = { name: string; type: ApplicationCommandType.Message };
export type CommandDefinition = RESTPostAPIChatInputApplicationCommandsJSONBody | MessageCommand;

/** Every command either bot could register, keyed by name. */
export function allCommands(profile: BotProfile): Record<string, CommandDefinition> {
  const synopsisDescription = profile.ai
    ? 'Get a spoiler-free book synopsis'
    : 'Get the publisher description and details for a book';
  const discussionDescription = profile.ai
    ? 'Generate discussion questions for a book'
    : 'Find discussion guides for a book';
  const warningsDescription = profile.ai
    ? 'Get content/trigger warnings for a book'
    : 'Find content warnings for a book';
  const titlesDescription = profile.ai
    ? 'Book titles (comma-separated or freeform text)'
    : 'Book titles (comma or newline separated)';

  const slash = [
    new SlashCommandBuilder()
      .setName('help')
      .setDescription(`Learn about ${profile.name} and available commands`),
    new SlashCommandBuilder().setName('ping').setDescription(`Check if ${profile.name} is awake`),
    new SlashCommandBuilder()
      .setName('synopsis')
      .setDescription(synopsisDescription)
      .addStringOption((o) => o.setName('title').setDescription('The book title (optionally "Title by Author" or "Title - Author")').setRequired(true)),
    new SlashCommandBuilder()
      .setName('synopsis-batch')
      .setDescription('Get synopses for multiple books')
      .addStringOption((o) => o.setName('titles').setDescription(titlesDescription).setRequired(true))
      .addBooleanOption((o) => o.setName('thread').setDescription('Create a thread for the synopses').setRequired(false)),
    new SlashCommandBuilder()
      .setName('discussion')
      .setDescription(discussionDescription)
      .addStringOption((o) => o.setName('title').setDescription('The book title').setRequired(true)),
    new SlashCommandBuilder()
      .setName('content-warnings')
      .setDescription(warningsDescription)
      .addStringOption((o) => o.setName('title').setDescription('The book title').setRequired(true)),
    new SlashCommandBuilder()
      .setName('poll')
      .setDescription('Create a book poll with synopses thread')
      .addStringOption((o) => o.setName('books').setDescription('Book titles (comma-separated, max 10)').setRequired(true))
      .addStringOption((o) => o.setName('instructions').setDescription('Instructions to append to poll title (e.g., "Vote for up to 3!")').setRequired(false))
      .addIntegerOption((o) => o.setName('duration').setDescription('Poll duration in hours (default: 24, max: 168)').setRequired(false).setMinValue(1).setMaxValue(168))
      .addBooleanOption((o) => o.setName('multiple').setDescription('Allow voting for multiple books (default: false)').setRequired(false)),
    new SlashCommandBuilder()
      .setName('recommend')
      .setDescription('Get book recommendations based on your favorites')
      .addStringOption((o) => o.setName('based_on').setDescription('Book title(s) or description (e.g., "1984" or "dystopian sci-fi")').setRequired(true)),
    new SlashCommandBuilder()
      .setName('provider')
      .setDescription('Manage LLM provider settings')
      .addSubcommand((s) => s.setName('status').setDescription('Check current provider and available options'))
      .addSubcommand((s) =>
        s
          .setName('set')
          .setDescription('Set the LLM provider')
          .addStringOption((o) =>
            o
              .setName('name')
              .setDescription('Provider name')
              .setRequired(true)
              .addChoices({ name: 'Gemini (Free)', value: 'gemini' }, { name: 'Claude (Premium)', value: 'claude' })
          )
      ),
  ];

  const commands: Record<string, CommandDefinition> = {};
  for (const builder of slash) {
    const json = builder.toJSON();
    commands[json.name] = json;
  }
  commands['Generate Synopses'] = { name: 'Generate Synopses', type: ApplicationCommandType.Message };
  return commands;
}

/** The commands a given bot registers, in profile order. */
export function commandsFor(profile: BotProfile): CommandDefinition[] {
  const all = allCommands(profile);
  const names = [...profile.commands, ...profile.messageCommands];
  const missing = names.filter((n) => !all[n]);
  if (missing.length) {
    throw new Error(`Profile ${profile.id} lists unknown commands: ${missing.join(', ')}`);
  }
  return names.map((n) => all[n]);
}

/** Overwrite the bot's registered commands with this profile's set. */
export async function registerCommands(
  profile: BotProfile,
  appId: string,
  token: string,
  guildId?: string
): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(token);
  const body = commandsFor(profile);
  console.log(`Registering ${body.length} commands for ${profile.name}: ${body.map((c) => c.name).join(', ')}`);

  if (guildId) {
    await rest.put(Routes.applicationGuildCommands(appId, guildId), { body });
    console.log(`Registered guild commands for ${guildId}`);
  } else {
    await rest.put(Routes.applicationCommands(appId), { body });
    console.log('Registered global commands');
  }
}
