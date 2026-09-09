import { BotProfile } from './types';

/**
 * Marian: the catalog librarian. No LLM anywhere in the deployment; every
 * reply is a publisher description, catalog metadata, or a link to a source,
 * with attribution shown on the message. User-facing text should read as a
 * plain helpful assistant, not as a statement about AI.
 */
export const marian: BotProfile = {
  id: 'marian',
  name: 'Marian',
  stackName: 'MarianStack',
  description: 'Marian Discord Bot - book club assistant backed by Open Library (no LLM)',
  ai: false,
  emoji: '📖',
  color: 0x2e8b57,
  intro:
    "Hi! I'm Marian, your book club librarian. I can pull up a book's cover, details, and publisher description from Open Library, and point you to discussion guides and content warnings for your next read.",
  footer: 'Book data from Open Library',
  commands: ['help', 'ping', 'synopsis', 'synopsis-batch', 'discussion', 'content-warnings', 'poll'],
  messageCommands: ['Generate Synopses'],
};
