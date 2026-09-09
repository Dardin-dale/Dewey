import { activeBotId, getBotProfile, assertNoAiKeys, envFileFor, BOTS } from '../src/bots';

describe('bot profiles', () => {
  test('defaults to dewey when BOT is unset', () => {
    expect(activeBotId({})).toBe('dewey');
    expect(getBotProfile({}).ai).toBe(true);
  });

  test('selects marian from BOT', () => {
    expect(activeBotId({ BOT: 'marian' })).toBe('marian');
    expect(activeBotId({ BOT: 'Marian' })).toBe('marian');
    expect(getBotProfile({ BOT: 'marian' }).ai).toBe(false);
  });

  test('rejects unknown bots', () => {
    expect(() => activeBotId({ BOT: 'hal' })).toThrow(/Unknown BOT/);
  });

  test('env file is .env for dewey and .env.<bot> otherwise', () => {
    expect(envFileFor('dewey')).toBe('.env');
    expect(envFileFor('marian')).toBe('.env.marian');
  });

  test('marian refuses AI keys; dewey allows them', () => {
    expect(() => assertNoAiKeys(BOTS.marian, { GEMINI_API_KEY: 'x' })).toThrow(/AI-free/);
    expect(() => assertNoAiKeys(BOTS.marian, { ANTHROPIC_API_KEY: 'x' })).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => assertNoAiKeys(BOTS.marian, { GEMINI_API_KEY: '  ' })).not.toThrow();
    expect(() => assertNoAiKeys(BOTS.dewey, { GEMINI_API_KEY: 'x' })).not.toThrow();
  });

  test('marian never registers AI-only commands', () => {
    expect(BOTS.marian.commands).not.toContain('recommend');
    expect(BOTS.marian.commands).not.toContain('provider');
    expect(BOTS.dewey.commands).toContain('recommend');
  });
});
