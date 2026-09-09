/**
 * Bot registry and environment loading.
 *
 * Select the active bot with the BOT env var (default: dewey). It drives the
 * stack name, the .env file that gets loaded, the registered command set,
 * and whether LLM code may run.
 */
import { BotId, BotProfile } from './types';
import { dewey } from './dewey';
import { marian } from './marian';

export { BotProfile, BotId } from './types';

export const BOTS: Record<BotId, BotProfile> = { dewey, marian };

export function isBotId(value: string | undefined): value is BotId {
  return value === 'dewey' || value === 'marian';
}

/** Resolve the active bot id from the environment (defaults to dewey). */
export function activeBotId(env: NodeJS.ProcessEnv = process.env): BotId {
  const raw = (env.BOT || 'dewey').toLowerCase();
  if (!isBotId(raw)) {
    throw new Error(`Unknown BOT "${raw}". Expected one of: ${Object.keys(BOTS).join(', ')}`);
  }
  return raw;
}

export function getBotProfile(env: NodeJS.ProcessEnv = process.env): BotProfile {
  return BOTS[activeBotId(env)];
}

/** Name of the env file for a bot: `.env` for dewey, `.env.<bot>` otherwise. */
export function envFileFor(bot: BotId): string {
  return bot === 'dewey' ? '.env' : `.env.${bot}`;
}

/**
 * Load the env file for the active bot.
 *
 * Each bot has its own file so Marian's environment never contains AI keys.
 * The file is optional: on Lambda the environment comes from the stack.
 */
export function loadBotEnv(): BotProfile {
  const bot = activeBotId();
  const file = envFileFor(bot);
  try {
    process.loadEnvFile(file);
  } catch (error: any) {
    if (error?.code !== 'ENOENT') throw error;
  }
  // BOT may have been set inside the file itself; the file must agree.
  const after = activeBotId();
  if (after !== bot) {
    throw new Error(`${file} sets BOT=${after}, but this process was started as BOT=${bot}`);
  }
  return BOTS[bot];
}

/** Names of env vars that would let this process reach an LLM. */
export const AI_KEY_VARS = ['GEMINI_API_KEY', 'ANTHROPIC_API_KEY'] as const;

/**
 * Throw if an AI-free bot has AI credentials in its environment.
 * Called at synth time and at Lambda cold start.
 */
export function assertNoAiKeys(profile: BotProfile, env: NodeJS.ProcessEnv = process.env): void {
  if (profile.ai) return;
  const present = AI_KEY_VARS.filter((key) => env[key] && env[key]!.trim().length > 0);
  if (present.length > 0) {
    throw new Error(
      `${profile.name} is an AI-free bot but ${present.join(', ')} is set. ` +
        `Remove it from ${envFileFor(profile.id)} (and the shell) before continuing.`
    );
  }
}
