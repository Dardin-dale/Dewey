import { commandsFor } from '../src/discord/commands';
import { BOTS } from '../src/bots';

describe('command registration per bot', () => {
  test('dewey registers every command including the message command', () => {
    const names = commandsFor(BOTS.dewey).map((c) => c.name);
    expect(names).toEqual([...BOTS.dewey.commands, 'Generate Synopses']);
  });

  test('marian registers a subset with no AI commands', () => {
    const names = commandsFor(BOTS.marian).map((c) => c.name);
    expect(names).toEqual([...BOTS.marian.commands, 'Generate Synopses']);
    expect(names).not.toContain('recommend');
    expect(names).not.toContain('provider');
  });

  test('descriptions use the bot name', () => {
    const help = commandsFor(BOTS.marian).find((c) => c.name === 'help') as any;
    expect(help.description).toContain('Marian');
  });

  test('unknown commands in a profile are an error', () => {
    expect(() => commandsFor({ ...BOTS.dewey, commands: ['nope'] })).toThrow(/unknown commands: nope/);
  });
});
