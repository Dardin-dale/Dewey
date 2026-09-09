import { parseBookQuery, normalizeTitle, stripHtml, mergeBookInfo, bookContext, BookInfo } from '../src/books';
import { pickBestDoc, docToBookInfo, descriptionFromWork, searchOpenLibrary, cleanTitle, dedupeSubjects } from '../src/books/open-library';
import { volumeToBookInfo } from '../src/books/google-books';
import { storyGraphSearchUrl, readingGroupGuidesSearchUrl, linkLine, discussionGuideLinks } from '../src/books/links';

describe('parseBookQuery', () => {
  test('splits "Title by Author"', () => {
    expect(parseBookQuery('Project Hail Mary by Andy Weir')).toEqual({ title: 'Project Hail Mary', author: 'Andy Weir' });
  });
  test('strips list markers and quotes', () => {
    expect(parseBookQuery('3. "Dune"')).toEqual({ title: 'Dune' });
    expect(parseBookQuery('- Emma')).toEqual({ title: 'Emma' });
  });
  test('leaves lowercase "by" phrases inside titles alone', () => {
    expect(parseBookQuery('Death by chocolate')).toEqual({ title: 'Death by chocolate' });
  });
});

describe('normalizeTitle / stripHtml', () => {
  test('normalizes punctuation, case, and parentheticals', () => {
    expect(normalizeTitle('The Great Gatsby (Published In 1925)')).toBe('the great gatsby');
    expect(normalizeTitle("Harry Potter & the Sorcerer's Stone")).toBe('harry potter the sorcerers stone');
  });
  test('strips tags and decodes entities', () => {
    expect(stripHtml('<p>A &amp; B</p><p>C<br/>D</p>')).toBe('A & B\n\nC\nD');
  });
});

describe('Open Library parsing', () => {
  const docs = [
    { key: '/works/OL2W', title: 'Project Hail Mary: A Novel Study Guide', ratings_count: 900, edition_count: 1 },
    { key: '/works/OL1W', title: 'Project Hail Mary', author_name: ['Andy Weir'], first_publish_year: 2021, cover_i: 11200092, ratings_count: 178, ratings_average: 4.53, number_of_pages_median: 496, subject: ['sci-fi', 'nyt:hardcover-fiction=2021-05-23'], isbn: ['147358258X', '9780593135204'] },
  ];

  test('prefers an exact title match over a more-rated near miss', () => {
    expect(pickBestDoc(docs, { title: 'project hail mary' })?.key).toBe('/works/OL1W');
  });

  test('maps a doc to BookInfo with cover, ISBN-13, and filtered subjects', () => {
    const info = docToBookInfo(docs[1]);
    expect(info.coverUrl).toBe('https://covers.openlibrary.org/b/id/11200092-M.jpg');
    expect(info.isbn).toBe('9780593135204');
    expect(info.subjects).toEqual(['sci-fi']);
    expect(info.rating).toBe(4.5);
    expect(info.url).toBe('https://openlibrary.org/works/OL1W');
  });

  test('cleans cataloguer notes out of titles', () => {
    expect(cleanTitle('The Great Gatsby(Published In 1925)')).toBe('The Great Gatsby');
    expect(cleanTitle('Dune (Dune, #1)')).toBe('Dune');
    expect(cleanTitle('(untitled)')).toBe('(untitled)');
  });

  test('retries a failed fetch once', async () => {
    let calls = 0;
    global.fetch = jest.fn(async () => {
      calls++;
      if (calls === 1) throw new Error('timeout');
      return { ok: true, json: async () => ({ docs: [] }) } as any;
    }) as any;
    await expect(searchOpenLibrary({ title: 'x' })).resolves.toBeNull();
    expect(calls).toBe(2);
  });

  test('reads both description shapes and strips trailing link refs', () => {
    expect(descriptionFromWork({ description: 'Plain' })).toBe('Plain');
    expect(descriptionFromWork({ description: { value: 'Rich <b>text</b>\n\n[1]: https://example.com' } })).toBe('Rich text');
    expect(descriptionFromWork({})).toBeUndefined();
  });

  test('cuts cataloguer appendices and unescapes markdown', () => {
    const raw = 'A magical book.\n\n\\--first edition jacket\n\n---\n\nAlso contained in:\n\n- [Reader](https://openlibrary.org/works/OL1W)';
    expect(descriptionFromWork({ description: raw })).toBe('A magical book.\n\n--first edition jacket');
    expect(descriptionFromWork({ description: 'Blurb.\n\nContains: Book A, Book B' })).toBe('Blurb.');
  });

  test('dedupes subjects case-insensitively and drops machine tags', () => {
    expect(dedupeSubjects(['Fiction', 'fiction', 'nyt:x=1', 'Sci-fi', 'Sci fi'])).toEqual(['Fiction', 'Sci-fi']);
  });

  test('searchOpenLibrary fetches search then work', async () => {
    const calls: string[] = [];
    global.fetch = jest.fn(async (url: any) => {
      calls.push(String(url));
      const body = String(url).includes('search.json') ? { docs: [docs[1]] } : { description: 'From the work' };
      return { ok: true, json: async () => body } as any;
    }) as any;

    const info = await searchOpenLibrary({ title: 'Project Hail Mary', author: 'Andy Weir' });
    expect(info?.description).toBe('From the work');
    expect(calls[0]).toContain('title=Project+Hail+Mary');
    expect(calls[0]).toContain('author=Andy+Weir');
    expect(calls[1]).toBe('https://openlibrary.org/works/OL1W.json');
  });
});

describe('Google Books parsing', () => {
  test('maps a volume to BookInfo', () => {
    const info = volumeToBookInfo({
      volumeInfo: {
        title: 'Dune',
        authors: ['Frank Herbert'],
        description: '<b>Bold</b> blurb',
        publishedDate: '1965-08-01',
        pageCount: 412,
        imageLinks: { thumbnail: 'http://books.google.com/x.jpg' },
        infoLink: 'https://books.google.com/dune',
        industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780441013593' }],
      },
    });
    expect(info).toMatchObject({ title: 'Dune', year: 1965, isbn: '9780441013593', source: 'Google Books' });
    expect(info.description).toBe('Bold blurb');
    expect(info.coverUrl).toBe('https://books.google.com/x.jpg');
  });
});

describe('mergeBookInfo / bookContext', () => {
  const base: BookInfo = { title: 'Dune', authors: ['Frank Herbert'], url: 'u1', source: 'Open Library', year: 1965 };
  test('fills gaps without overriding, and attributes the description source', () => {
    const merged = mergeBookInfo(base, { ...base, url: 'u2', source: 'Google Books', description: 'blurb', year: 1999 });
    expect(merged.year).toBe(1965);
    expect(merged.description).toBe('blurb');
    expect(merged.source).toBe('Google Books');
    expect(merged.url).toBe('u1');
  });
  test('context includes what the model needs', () => {
    const context = bookContext({ ...base, description: 'x'.repeat(2000) });
    expect(context).toContain('Author: Frank Herbert');
    expect(context).toContain('First published: 1965');
    expect(context.length).toBeLessThan(1800);
  });
});

describe('links', () => {
  test('search URLs encode the query and author', () => {
    expect(storyGraphSearchUrl({ title: 'Project Hail Mary', author: 'Andy Weir' })).toBe(
      'https://app.thestorygraph.com/browse?search_term=Project%20Hail%20Mary%20Andy%20Weir'
    );
    expect(readingGroupGuidesSearchUrl({ title: 'Dune' })).toContain('query=Dune&as_sitesearch=readinggroupguides.com');
  });
  test('linkLine renders Discord markdown links', () => {
    expect(linkLine(discussionGuideLinks({ title: 'Dune' }))).toMatch(/^\[ReadingGroupGuides\]\(https:.+\) · \[LitLovers\]\(https:.+\)$/);
  });
});
