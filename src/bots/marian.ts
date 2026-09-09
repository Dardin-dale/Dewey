import { BotProfile } from './types';

/**
 * Marian: the sourced librarian. No LLM anywhere in the deployment.
 * Every reply is a publisher description, catalog metadata, or a link to a
 * human-written source, with attribution shown on the message.
 */
export const marian: BotProfile = {
  id: 'marian',
  name: 'Marian',
  stackName: 'MarianStack',
  description: 'Marian Discord Bot - AI-free book club assistant (Open Library + human-written guides)',
  ai: false,
  emoji: '📖',
  color: 0x2e8b57,
  intro:
    "Hi! I'm Marian, the librarian. I don't use AI. Synopses are publisher descriptions from Open Library, and for discussion guides and content warnings I point you to human-written sources.",
  footer: 'No AI. Book data from Open Library; guides and warnings link to human-written sources.',
  commands: ['help', 'ping', 'synopsis', 'synopsis-batch', 'discussion', 'content-warnings', 'poll'],
  messageCommands: ['Generate Synopses'],
};
