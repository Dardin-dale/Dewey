import { simpleParseTitles, looksLikeTitleList, parseTitles, synopsisFor, discussionFor, contentWarningsFor, recommendationsFor } from '../src/features';
import * as books from '../src/books';
import { resetProviderManager } from '../src/llm/provider';

jest.mock('../src/books', () => ({
  ...jest.requireActual('../src/books'),
  lookupBook: jest.fn(),
}));

const lookupBook = books.lookupBook as jest.Mock;

const dune: books.BookInfo = {
  title: 'Dune',
  authors: ['Frank Herbert'],
  description: 'Paul Atreides goes to Arrakis.',
  coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg',
  year: 1965,
  pageCount: 412,
  rating: 4.2,
  ratingsCount: 300,
  url: 'https://openlibrary.org/works/OL1W',
  source: 'Open Library',
};

describe('title parsing', () => {
  test('splits on commas, then newlines', () => {
    expect(simpleParseTitles('Dune, Emma')).toEqual(['Dune', 'Emma']);
    expect(simpleParseTitles('Dune\nEmma\n')).toEqual(['Dune', 'Emma']);
    expect(simpleParseTitles('Dune')).toEqual(['Dune']);
  });
  test('keeps an author with its title', () => {
    expect(simpleParseTitles('Dune, by Frank Herbert, Emma - Jane Austen')).toEqual(['Dune, by Frank Herbert', 'Emma - Jane Austen']);
    expect(simpleParseTitles('Dune, Frank Herbert\nEmma, Jane Austen')).toEqual(['Dune, Frank Herbert', 'Emma, Jane Austen']);
    expect(simpleParseTitles('Dune - Herbert; Emma - Austen')).toEqual(['Dune - Herbert', 'Emma - Austen']);
  });
  test('detects conversational input', () => {
    expect(looksLikeTitleList(['Dune', 'Emma'])).toBe(true);
    expect(looksLikeTitleList(['we should read Dune or Emma'])).toBe(false);
  });
});

describe('features on Marian (AI-free)', () => {
  const originalEnv = process.env;
  beforeEach(() => {
    process.env = { ...originalEnv, BOT: 'marian' };
    delete process.env.GEMINI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    resetProviderManager();
    lookupBook.mockReset();
  });
  afterAll(() => {
    process.env = originalEnv;
  });

  test('freeform input never reaches an LLM', async () => {
    await expect(parseTitles('we should read Dune or Emma')).resolves.toEqual(['we should read Dune or Emma']);
  });

  test('synopsis is the publisher description with cover and attribution', async () => {
    lookupBook.mockResolvedValue({ info: dune, suggestions: [] });
    const message = await synopsisFor('Dune');
    const embed = message.embeds![0];
    expect(embed.title).toBe('Dune');
    expect(embed.description).toBe('Paul Atreides goes to Arrakis.');
    expect(embed.thumbnail?.url).toBe(dune.coverUrl);
    expect(embed.author?.name).toBe('by Frank Herbert');
    expect(embed.footer?.text).toBe('Publisher description via Open Library');
    expect(embed.fields?.map((f) => f.name)).toEqual(['Published', 'Pages', 'Rating']);
    expect(message.content).toBeUndefined();
  });

  test('synopsis for an unknown book links to an Open Library search', async () => {
    lookupBook.mockResolvedValue({ info: null, suggestions: [] });
    const message = await synopsisFor('Nonexistent Book');
    expect(message.content).toContain("couldn't find **Nonexistent Book**");
    expect(message.private).toBe(true);
    expect(message.content).toContain('https://openlibrary.org/search?title=Nonexistent%20Book');
  });

  test('a corrected match says what it searched for, and links use the catalog title', async () => {
    lookupBook.mockResolvedValue({ info: dune, correctedFrom: 'dnue', suggestions: [] });
    const message = await synopsisFor('dnue');
    expect(message.content).toContain('Showing results for **Dune** (searched for "dnue")');
    expect(message.embeds![0].title).toBe('Dune');

    const warnings = await contentWarningsFor('dnue');
    expect(warnings.content).toContain('Showing results for **Dune**');
    expect(warnings.embeds![0].fields![0].value).toContain('search_term=Dune%20Frank%20Herbert');
  });

  test('a miss with near misses offers "did you mean"', async () => {
    lookupBook.mockResolvedValue({ info: null, suggestions: [{ ...dune, title: 'Dune Messiah' }] });
    const message = await synopsisFor('Dune Mesiah');
    expect(message.content).toContain("couldn't find **Dune Mesiah**");
    expect(message.content).toContain('Did you mean:');
    expect(message.content).toContain('[Dune Messiah](https://openlibrary.org/works/OL1W) by Frank Herbert (1965)');
  });

  test('discussion and content warnings are link cards', async () => {
    lookupBook.mockResolvedValue({ info: dune, suggestions: [] });
    const discussion = await discussionFor('Dune');
    expect(discussion.embeds![0].fields?.map((f) => f.name)).toEqual(['ReadingGroupGuides', 'LitLovers']);
    const warnings = await contentWarningsFor('Dune');
    expect(warnings.embeds![0].fields?.map((f) => f.name)).toEqual(['The StoryGraph', 'Book Trigger Warnings']);
    expect(warnings.embeds![0].fields![0].value).toContain('search_term=Dune');
  });

  test('a miss on discussion or content warnings is a private "did you mean", not a card of guesses', async () => {
    lookupBook.mockResolvedValue({ info: null, suggestions: [{ ...dune, title: 'Dune Messiah' }] });
    for (const message of [await discussionFor('Dune Mesiah'), await contentWarningsFor('Dune Mesiah')]) {
      expect(message.private).toBe(true);
      expect(message.embeds).toBeUndefined();
      expect(message.content).toContain("couldn't find **Dune Mesiah**");
      expect(message.content).toContain('[Dune Messiah](https://openlibrary.org/works/OL1W)');
    }
  });

  test('recommendations are declined without touching a provider', async () => {
    const message = await recommendationsFor('Dune');
    expect(message.content).toMatch(/aren't available on Marian/);
  });
});

describe('features on Dewey (AI)', () => {
  const originalEnv = process.env;
  beforeEach(() => {
    process.env = { ...originalEnv, BOT: 'dewey', GEMINI_API_KEY: 'test' };
    resetProviderManager();
    lookupBook.mockReset();
  });
  afterAll(() => {
    process.env = originalEnv;
  });

  test('synopsis grounds the model on the catalog record and keeps the card', async () => {
    lookupBook.mockResolvedValue({ info: dune, suggestions: [] });
    const { getProviderManager } = require('../src/llm/provider');
    const generateSynopsis = jest.fn().mockResolvedValue('An AI synopsis.');
    jest.spyOn(getProviderManager(), 'generateSynopsis').mockImplementation(generateSynopsis);

    const message = await synopsisFor('Dune by Frank Herbert');
    expect(generateSynopsis).toHaveBeenCalledWith('Dune', expect.stringContaining('Author: Frank Herbert'));
    const embed = message.embeds![0];
    expect(embed.description).toBe('An AI synopsis.');
    expect(embed.thumbnail?.url).toBe(dune.coverUrl);
    expect(embed.footer?.text).toBe('AI synopsis by gemini · details from Open Library');
  });

  test('very long AI text moves to content so nothing is truncated', async () => {
    lookupBook.mockResolvedValue({ info: dune, suggestions: [] });
    const { getProviderManager } = require('../src/llm/provider');
    jest.spyOn(getProviderManager(), 'generateSynopsis').mockResolvedValue('x'.repeat(5000));
    const message = await synopsisFor('Dune');
    expect(message.embeds![0].description).toBeUndefined();
    expect(message.content?.length).toBe(5000);
  });

  test('discussion appends human-written guide links', async () => {
    lookupBook.mockResolvedValue({ info: dune, suggestions: [] });
    const { getProviderManager } = require('../src/llm/provider');
    jest.spyOn(getProviderManager(), 'getProvider').mockReturnValue({
      name: 'gemini',
      generate: jest.fn().mockResolvedValue('1. Why sand?'),
      generateSynopsis: jest.fn(),
      extractTitles: jest.fn(),
    });
    const message = await discussionFor('Dune');
    expect(message.content).toContain('1. Why sand?');
    expect(message.content).toContain('[ReadingGroupGuides](');
    const card = message.embeds![0];
    expect(card.title).toBe('Dune');
    expect(card.thumbnail?.url).toBe(dune.coverUrl);
    expect(card.fields?.map((f) => f.name)).toEqual(['Published', 'Pages', 'Rating']);
    expect(card.footer?.text).toBe('Details from Open Library');
  });

  test('generated text for a book the catalog lacks has no card', async () => {
    lookupBook.mockResolvedValue({ info: null, suggestions: [] });
    const { getProviderManager } = require('../src/llm/provider');
    jest.spyOn(getProviderManager(), 'getProvider').mockReturnValue({
      name: 'gemini',
      generate: jest.fn().mockResolvedValue('Mild peril.'),
      generateSynopsis: jest.fn(),
      extractTitles: jest.fn(),
    });
    const message = await contentWarningsFor('Some Zine');
    expect(message.content).toContain('Mild peril.');
    expect(message.embeds).toBeUndefined();
  });
});
