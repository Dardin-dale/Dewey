/**
 * Core types shared across the bot
 */

export type GenerationType = 'synopsis' | 'discussion' | 'recommendations' | 'content-warnings';

export interface LLMProvider {
  name: string;
  /** Spoiler-free synopsis. `context` is catalog metadata used for grounding. */
  generateSynopsis(bookTitle: string, context?: string): Promise<string>;
  generate(bookTitle: string, context?: string, type?: GenerationType, basedOn?: string): Promise<string>;
  extractTitles(text: string): Promise<string[]>;
}
