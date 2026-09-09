/**
 * Bot profile: the single description of a deployable bot identity.
 *
 * One codebase deploys as two bots. The profile drives the CDK stack name,
 * which Discord commands get registered, how the bot introduces itself, and
 * whether the LLM code paths are allowed to run at all.
 */
export type BotId = 'dewey' | 'marian';

export interface BotProfile {
  /** Short id, also the value of the BOT env var */
  id: BotId;
  /** Display name used in Discord messages */
  name: string;
  /** CloudFormation stack name */
  stackName: string;
  /** Stack description shown in CloudFormation */
  description: string;
  /**
   * Whether this bot may call an LLM. When false the provider manager refuses
   * to initialize and the stack refuses to synthesize if AI keys are present.
   */
  ai: boolean;
  /** Emoji prefix used in casual replies */
  emoji: string;
  /** Embed accent color */
  color: number;
  /** One-paragraph self-introduction for /help */
  intro: string;
  /** Footer line for /help */
  footer: string;
  /** Slash command names this bot registers */
  commands: string[];
  /** Message (right-click) command names this bot registers */
  messageCommands: string[];
}
