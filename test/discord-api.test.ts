import { splitContent, toBodies } from '../src/discord/api';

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
