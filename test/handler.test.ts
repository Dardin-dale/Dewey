import { InteractionResponseType, InteractionType, ApplicationCommandType } from 'discord-api-types/v10';
import { handleInteraction } from '../src/discord/handler';

function slash(name: string, options: any[] = []): any {
  return {
    type: InteractionType.ApplicationCommand,
    data: { type: ApplicationCommandType.ChatInput, name, options },
  };
}

describe('handleInteraction', () => {
  const originalEnv = process.env;
  beforeEach(() => {
    process.env = { ...originalEnv };
  });
  afterAll(() => {
    process.env = originalEnv;
  });

  test('answers pings', async () => {
    const response = await handleInteraction({ type: InteractionType.Ping } as any);
    expect(response.type).toBe(InteractionResponseType.Pong);
  });

  test('defers synopsis when a title is present', async () => {
    const response = await handleInteraction(slash('synopsis', [{ name: 'title', type: 3, value: 'Dune' }]));
    expect(response.type).toBe(InteractionResponseType.DeferredChannelMessageWithSource);
  });

  test('rejects a blank title without deferring', async () => {
    const response = await handleInteraction(slash('synopsis', [{ name: 'title', type: 3, value: '  ' }]));
    expect(response.type).toBe(InteractionResponseType.ChannelMessageWithSource);
    expect(response.data.flags).toBe(64);
  });

  test('marian refuses AI-only commands ephemerally', async () => {
    process.env.BOT = 'marian';
    const response = await handleInteraction(slash('recommend', [{ name: 'based_on', type: 3, value: 'Dune' }]));
    expect(response.type).toBe(InteractionResponseType.ChannelMessageWithSource);
    expect(response.data.content).toMatch(/isn't available on Marian/);
    expect(response.data.flags).toBe(64);
  });

  test('help introduces the active bot', async () => {
    process.env.BOT = 'marian';
    const response = await handleInteraction(slash('help'));
    const embed = response.data.embeds[0];
    expect(embed.title).toContain('Marian');
    expect(embed.fields.map((f: any) => f.name)).not.toContain('/recommend [based_on]');
  });

  test('poll validates title count before deferring', async () => {
    const one = await handleInteraction(slash('poll', [{ name: 'books', type: 3, value: 'Dune' }]));
    expect(one.data.content).toMatch(/at least 2/);
    const two = await handleInteraction(slash('poll', [{ name: 'books', type: 3, value: 'Dune, Emma' }]));
    expect(two.type).toBe(InteractionResponseType.DeferredChannelMessageWithSource);
  });
});
