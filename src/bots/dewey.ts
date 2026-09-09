import { BotProfile } from './types';

/**
 * Dewey: the AI-assisted librarian. Book metadata comes from Open Library,
 * and an LLM writes synopses, discussion questions, warnings, and recs on top.
 */
export const dewey: BotProfile = {
  id: 'dewey',
  name: 'Dewey',
  stackName: 'DeweyStack',
  description: 'Dewey Discord Bot - AI-powered book club assistant',
  ai: true,
  emoji: '📚',
  color: 0x5865f2,
  intro:
    "Hi! I'm Dewey, your friendly neighborhood librarian bot. I pull book details from Open Library and use AI with web search to write spoiler-free synopses, discussion questions, and recommendations.",
  footer: 'Book data from Open Library · text by Gemini or Claude with web search',
  commands: [
    'help',
    'ping',
    'synopsis',
    'synopsis-batch',
    'discussion',
    'content-warnings',
    'poll',
    'recommend',
    'provider',
  ],
  messageCommands: ['Generate Synopses'],
};
