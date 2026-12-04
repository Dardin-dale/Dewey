import { splitContent, toBodies, sendReply, sendBatchToThread, sendBatchResults } from '../src/discord/api';

describe('toBodies', () => {
  test('embeds ride on the first body', () => {
    const bodies = toBodies({ content: 'hi', embeds: [{ title: 'x' }] });
    expect(bodies).toEqual([{ content: 'hi', embeds: [{ title: 'x' }] }]);
  });
  test('embeds alone become one body', () => {
    expect(toBodies({ embeds: [{ title: 'x' }] })).toEqual([{ embeds: [{ title: 'x' }] }]);
  });
  test('long content splits and only the first chunk carries embeds', () => {
    const bodies = toBodies({ content: 'a'.repeat(3000), embeds: [{ title: 'x' }] }, 64);
    expect(bodies.length).toBe(2);
    expect(bodies[0].embeds).toBeDefined();
    expect(bodies[1].embeds).toBeUndefined();
    expect(bodies.every((b) => b.flags === 64)).toBe(true);
  });
});

describe('splitContent', () => {
  test('prefers paragraph boundaries', () => {
    const text = `${'a'.repeat(1000)}\n\n${'b'.repeat(1000)}`;
    expect(splitContent(text)).toEqual(['a'.repeat(1000), 'b'.repeat(1000)]);
  });
});

describe('private messages', () => {
  const realFetch = global.fetch;
  const interaction = { application_id: 'app', token: 'tok' } as any;
  let calls: { method: string; url: string; body: any }[];
  beforeEach(() => {
    calls = [];
    process.env.DISCORD_BOT_SECRET_TOKEN = 'secret';
    global.fetch = jest.fn(async (url: any, init: any) => {
      calls.push({ method: init?.method || 'GET', url: String(url), body: init?.body ? JSON.parse(init.body) : undefined });
      return { ok: true, json: async () => ({}), text: async () => '' } as any;
    }) as any;
  });
  afterEach(() => {
    global.fetch = realFetch;
  });

  test('a private reply replaces the public "thinking" message with an ephemeral one', async () => {
    await sendReply(interaction, { content: 'did you mean', private: true });
    expect(calls.map((c) => c.method)).toEqual(['DELETE', 'POST']);
    expect(calls[0].url).toMatch(/\/webhooks\/app\/tok\/messages\/@original$/);
    expect(calls[1].body).toEqual({ content: 'did you mean', flags: 64 });
  });

  test('a public reply is a plain follow-up', async () => {
    await sendReply(interaction, { content: 'found it' });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({ content: 'found it' });
  });

  test('a thread gets only the public results; private ones are handed back', async () => {
    const results = [
      { title: 'Dune', message: { content: 'Dune card' } },
      { title: 'Nope', message: { content: 'did you mean', private: true } },
    ];
    const held = await sendBatchToThread('thread', results);
    expect(calls.map((c) => c.body.content)).toEqual(['Dune card']);
    expect(held.map((r) => r.title)).toEqual(['Nope']);
  });

  test('batch follow-ups flag only the private results', async () => {
    await sendBatchResults(interaction, [
      { title: 'Nope', message: { content: 'did you mean', private: true } },
    ]);
    expect(calls[0].body.flags).toBe(64);
  });
});
