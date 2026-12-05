import {
  parseBookQuery,
  normalizeTitle,
  compactTitle,
  titleSimilarity,
  stripHtml,
  mergeBookInfo,
  bookContext,
  lookupBook,
  relaxedQuery,
  bookQueryCandidates,
  plausibleFor,
  expandAbbreviations,
  BookInfo,
} from '../src/books';
import { suggestSpelling } from '../src/books/wikipedia';
import { pickBestDoc, docToBookInfo, descriptionFromWork, searchOpenLibrary, cleanTitle, dedupeSubjects } from '../src/books/open-library';
import { volumeToBookInfo, pickBestVolume, searchGoogleBooks } from '../src/books/google-books';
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

  const dune = { title: 'Dune', author: 'Frank Herbert' };
  test.each([
    'Dune - Frank Herbert',
    'Dune -- Frank Herbert',
    'Dune – Frank Herbert',
    'Dune — Frank Herbert',
    'Dune—Frank Herbert',
    'Dune- Frank Herbert',
    'Dune -Frank Herbert',
    'Dune | Frank Herbert',
    'Dune / Frank Herbert',
    'Dune ~ Frank Herbert',
    'Dune (Frank Herbert)',
    'Dune [Frank Herbert]',
    'Dune, by Frank Herbert',
    'Dune (by Frank Herbert)',
    'Dune - by Frank Herbert',
    'Dune written by Frank Herbert',
    'Dune BY Frank Herbert',
    '"Dune" Frank Herbert',
    '“Dune” by Frank Herbert',
    '**Dune** - *Frank Herbert*',
    '_Dune_ by Frank Herbert',
    '1. Dune - Frank Herbert',
    '2) Dune - Frank Herbert',
    '1️⃣ Dune - Frank Herbert',
    '📚 Dune - Frank Herbert',
    '• Dune - Frank Herbert',
    'Dune - Frank Herbert (1965)',
  ])('reads %s as title and author', (typed) => {
    expect(parseBookQuery(typed)).toEqual(dune);
  });

  test('copes with text cut off mid-way', () => {
    expect(parseBookQuery('Dune - Frank Herbert (')).toEqual({ title: 'Dune', author: 'Frank Herbert' });
    expect(parseBookQuery('Dune - Frank Herbert (Paperback, 4')).toEqual({ title: 'Dune', author: 'Frank Herbert' });
    expect(parseBookQuery('Dune (Frank Herbert')).toEqual({ title: 'Dune', author: 'Frank Herbert' });
  });

  test('keeps hyphens, slashes, and numbers that belong to the title', () => {
    expect(bookQueryCandidates('Catch-22')).toEqual([{ title: 'Catch-22' }]);
    expect(bookQueryCandidates('11/22/63')).toEqual([{ title: '11/22/63' }]);
    expect(bookQueryCandidates('1984')).toEqual([{ title: '1984' }]);
    expect(bookQueryCandidates('Dune (Book 1)')).toEqual([{ title: 'Dune (Book 1)' }]);
    expect(parseBookQuery('Catch-22 - Joseph Heller')).toEqual({ title: 'Catch-22', author: 'Joseph Heller' });
    expect(parseBookQuery('11/22/63 - Stephen King')).toEqual({ title: '11/22/63', author: 'Stephen King' });
  });

  test('searches by the first of several authors', () => {
    expect(parseBookQuery('Good Omens by Terry Pratchett & Neil Gaiman')).toEqual({ title: 'Good Omens', author: 'Terry Pratchett' });
  });

  test('offers both orders of a dash, then the whole text, then the bare title', () => {
    expect(bookQueryCandidates('Frank Herbert - Dune')).toEqual([
      { title: 'Frank Herbert', author: 'Dune' },
      { title: 'Dune', author: 'Frank Herbert' },
      { title: 'Frank Herbert - Dune' },
      { title: 'Frank Herbert' },
    ]);
  });

  test('ambiguous forms try the author reading but display as typed', () => {
    expect(bookQueryCandidates('dune by frank herbert')).toEqual([
      { title: 'dune', author: 'frank herbert' },
      { title: 'dune by frank herbert' },
    ]);
    expect(parseBookQuery('dune by frank herbert')).toEqual({ title: 'dune by frank herbert' });
    expect(bookQueryCandidates('Circe: Madeline Miller')[0]).toEqual({ title: 'Circe', author: 'Madeline Miller' });
    expect(parseBookQuery('Circe: Madeline Miller')).toEqual({ title: 'Circe: Madeline Miller' });
    expect(bookQueryCandidates('Babel, R.F. Kuang')[0]).toEqual({ title: 'Babel', author: 'R.F. Kuang' });
    expect(bookQueryCandidates('Sapiens: A Brief History of Humankind')).toEqual([
      { title: 'Sapiens', subtitle: 'A Brief History of Humankind' },
      { title: 'Sapiens: A Brief History of Humankind' },
    ]);
    expect(bookQueryCandidates('Spider-Man: Blue').some((q) => q.author)).toBe(false);
    expect(bookQueryCandidates('Tinker, Tailor, Soldier, Spy')).toEqual([{ title: 'Tinker, Tailor, Soldier, Spy' }]);
    expect(parseBookQuery('Sapiens: A Brief History of Humankind')).toEqual({ title: 'Sapiens: A Brief History of Humankind' });
    expect(bookQueryCandidates('The Lion, the Witch and the Wardrobe')).toEqual([{ title: 'The Lion, the Witch and the Wardrobe' }]);
  });
});

describe('plausibleFor', () => {
  const hit = (title: string, ...authors: string[]) => ({ title, authors, url: '', source: 'Open Library' as const });
  test('needs a matching title and a shared author name', () => {
    expect(plausibleFor({ title: 'Babel', author: 'R.F. Kuang' }, hit('Babel', 'R. F. Kuang'))).toBe(true);
    expect(plausibleFor({ title: 'Martian', author: 'Weir' }, hit('The Martian: A Novel', 'Andy Weir'))).toBe(true);
    expect(plausibleFor({ title: 'Tinker Tailor', author: 'le Carre' }, hit('Tinker Tailor Soldier Spy', 'John le Carré'))).toBe(true);
    expect(plausibleFor({ title: 'Stand', author: 'Me' }, hit('Nothing Stands Between a Girl and Her Vegas', 'Raised Me'))).toBe(false);
    expect(plausibleFor({ title: 'Dune', author: 'Jane Austen' }, hit('Dune', 'Frank Herbert'))).toBe(false);
  });
  test('a reading without an author needs a near-exact title', () => {
    expect(plausibleFor({ title: 'Dune' }, hit('Dune', 'Frank Herbert'))).toBe(true);
    expect(plausibleFor({ title: 'Dune' }, hit('Dune Messiah', 'Frank Herbert'))).toBe(false);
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

  test('a popular book beats obscure records with the same title', () => {
    const hits = [
      { key: '/works/A', title: 'Piranesi', author_name: ['Arthur Samuel'], edition_count: 1 },
      { key: '/works/B', title: 'Piranesi', author_name: ['Susanna Clarke'], ratings_count: 71, edition_count: 23 },
    ];
    expect(pickBestDoc(hits, { title: 'Piranesi' })?.key).toBe('/works/B');
  });

  test('summaries, authorless records, and stray punctuation lose to the book itself', () => {
    const hits = [
      { key: '/works/S', title: 'Sapiens', author_name: ['Book Summary'], ratings_count: 900 },
      { key: '/works/N', title: 'Sapiens', ratings_count: 800 },
      { key: '/works/P', title: ': Sapiens', author_name: ['Someone'], ratings_count: 700 },
      { key: '/works/R', title: 'Sapiens', subtitle: 'A Brief History of Humankind', author_name: ['Yuval Noah Harari'], ratings_count: 5 },
    ];
    expect(pickBestDoc(hits, { title: 'Sapiens' })?.key).toBe('/works/R');
    expect(pickBestDoc(hits, { title: 'Sapiens', subtitle: 'A Brief History of Humankind' })?.key).toBe('/works/R');
    expect(pickBestDoc(hits, { title: 'Sapiens: A Brief History of Humankind' })?.key).toBe('/works/R');
  });

  test('a summary is fine when a summary was asked for', () => {
    const hits = [{ key: '/works/S', title: 'Summary of Sapiens', author_name: ['BookNation'] }];
    expect(pickBestDoc(hits, { title: 'Summary of Sapiens' })?.key).toBe('/works/S');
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

describe('title similarity', () => {
  test('ignores case, punctuation, and word boundaries', () => {
    expect(compactTitle('Blood over Bright Haven')).toBe('bloodoverbrighthaven');
    expect(titleSimilarity('blood over brighthaven', 'Blood over Bright Haven')).toBe(1);
  });
  test('treats a subtitle as a near-exact match, but not a short prefix', () => {
    expect(titleSimilarity('Project Hail Mary', 'Project Hail Mary: A Novel')).toBe(0.9);
    expect(titleSimilarity('the', 'The Martian')).toBeLessThan(0.5);
  });
  test('scores unrelated titles low', () => {
    expect(titleSimilarity('Dune', 'Pride and Prejudice')).toBeLessThan(0.3);
  });
});

describe('relaxedQuery', () => {
  test('drops the longest word', () => {
    expect(relaxedQuery({ title: 'blood over brighthaven' })).toEqual({ title: 'blood over' });
  });
  test('gives up when too little would remain', () => {
    expect(relaxedQuery({ title: 'the martain' })).toBeNull();
    expect(relaxedQuery({ title: 'dune mesiah' })).toEqual({ title: 'dune' });
    expect(relaxedQuery({ title: 'Dune' })).toBeNull();
  });
});

describe('Google Books ranking', () => {
  test('picks the volume whose title matches, not just the first hit', () => {
    const items = [
      { volumeInfo: { title: 'Monte Carlo Simulation of Entry in the Martain [sic] Atmosphere', description: 'x' } },
      { volumeInfo: { title: 'The Martian', authors: ['Andy Weir'] } },
    ];
    expect(pickBestVolume(items, { title: 'The Martian' })?.title).toBe('The Martian');
  });
});

describe('Google Books search', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const vol = (title: string, author: string) => ({ volumeInfo: { title, authors: [author] } });

  test('a weak phrase result triggers a loose search, and the closest title wins', async () => {
    const queries: string[] = [];
    global.fetch = jest.fn(async (url: any) => {
      const q = new URL(String(url)).searchParams.get('q') || '';
      queries.push(q);
      const items = q.startsWith('intitle:') ? [vol('The Land of Scott & Burns', 'Walter Scott')] : [vol('The Library at Mount Char', 'Scott Hawkins')];
      return { ok: true, json: async () => ({ items }) } as any;
    }) as any;
    const found = await searchGoogleBooks({ title: 'The Library at Mt Char', author: 'Scott Hawkins' }, 'key');
    expect(found?.title).toBe('The Library at Mount Char');
    expect(queries).toEqual(['intitle:"The Library at Mt Char" inauthor:"Scott Hawkins"', 'The Library at Mt Char Scott Hawkins']);
  });

  test('a close phrase result needs no second search', async () => {
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ items: [vol('Dune', 'Frank Herbert')] }) })) as any;
    expect((await searchGoogleBooks({ title: 'Dune' }, 'key'))?.title).toBe('Dune');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('lookupBook fallback chain', () => {
  const originalEnv = process.env;
  const brightHaven = { key: '/works/OL9W', title: 'Blood over Bright Haven', author_name: ['M. L. Wang'], ratings_count: 4 };
  const martian = { key: '/works/OL8W', title: 'The Martian', author_name: ['Andy Weir'], ratings_count: 900 };

  /** Route fetches by URL: Open Library search, Open Library work, Wikipedia. */
  function mockFetch(routes: { search: (title: string) => any[]; suggestion?: string | null }) {
    const calls: string[] = [];
    global.fetch = jest.fn(async (url: any) => {
      const u = String(url);
      calls.push(u);
      let body: any;
      if (u.includes('openlibrary.org/search.json')) {
        const title = new URL(u).searchParams.get('title') || '';
        body = { docs: routes.search(title) };
      } else if (u.includes('openlibrary.org/works/')) {
        body = { description: 'A description.' };
      } else if (u.includes('wikipedia.org')) {
        body = { query: { searchinfo: routes.suggestion ? { suggestion: routes.suggestion } : {} } };
      } else {
        throw new Error(`unexpected fetch ${u}`);
      }
      return { ok: true, json: async () => body } as any;
    }) as any;
    return calls;
  }

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.GOOGLE_BOOKS_API_KEY;
  });
  afterAll(() => {
    process.env = originalEnv;
  });

  test('"Author - Title" is found by trying the other order', async () => {
    const calls = mockFetch({ search: (t) => (t === 'The Martian' ? [martian] : []) });
    const result = await lookupBook('Andy Weir -- The Martian');
    expect(result.info?.title).toBe('The Martian');
    expect(result.correctedFrom).toBeUndefined();
    expect(calls.filter((u) => u.includes('search.json'))).toHaveLength(2);
  });

  test('a loose catalog hit for a wrong split is passed over', async () => {
    const junk = { key: '/works/OL7W', title: 'Nothing Stands Between Us', author_name: ['Raised Me'] };
    const standByMe = { key: '/works/OL6W', title: 'Stand by Me', author_name: ['Wendell Berry'] };
    mockFetch({ search: (t) => (t === 'Stand' ? [junk] : t === 'Stand by Me' ? [standByMe] : []) });
    const result = await lookupBook('Stand by Me');
    expect(result.info?.authors).toEqual(['Wendell Berry']);
  });

  test('a misspelled author still finds the title', async () => {
    mockFetch({ search: (t) => (t === 'The Martian' ? [martian] : []) });
    global.fetch = jest.fn(((orig) => async (url: any) => {
      const author = String(url).includes('search.json') ? new URL(String(url)).searchParams.get('author') : null;
      if (author) return { ok: true, json: async () => ({ docs: [] }) } as any;
      return orig(url);
    })(global.fetch as any)) as any;
    const result = await lookupBook('The Martian - Andy Wier');
    expect(result.info?.title).toBe('The Martian');
  });

  test('an abbreviation the catalog spells out is expanded', async () => {
    const mountChar = { key: '/works/OL5W', title: 'The library at Mount Char', author_name: ['Scott Hawkins'] };
    mockFetch({ search: (t) => (t === 'The Library at Mount Char' ? [mountChar] : []) });
    expect(expandAbbreviations('The Library at Mt Char')).toBe('The Library at Mount Char');
    expect(expandAbbreviations('Dune')).toBeNull();
    const result = await lookupBook('The Library at Mt Char - Scott Hawkins');
    expect(result.info?.title).toBe('The library at Mount Char');
  });

  test('a partial title is found among the named author\'s works, not as some other book', async () => {
    const other = { key: '/works/OL4W', title: 'Hail Mary?', author_name: ['Maurice Hamington'] };
    const project = { key: '/works/OL3W', title: 'Project Hail Mary', author_name: ['Andy Weir'] };
    global.fetch = jest.fn(async (url: any) => {
      const u = String(url);
      if (u.includes('/works/')) return { ok: true, json: async () => ({ description: 'A description.' }) } as any;
      if (u.includes('wikipedia.org')) return { ok: true, json: async () => ({ query: { searchinfo: {} } }) } as any;
      const p = new URL(u).searchParams;
      const docs = !p.get('title') && p.get('author') === 'Andy Weir' ? [martian, project] : p.get('title') === 'Hail Mary' && !p.get('author') ? [other] : [];
      return { ok: true, json: async () => ({ docs }) } as any;
    }) as any;
    const result = await lookupBook('Hail Mary - Andy Weir');
    expect(result.info?.title).toBe('Project Hail Mary');
    expect(result.correctedFrom).toBe('Hail Mary');
  });

  test('a Google match is swapped for its Open Library record', async () => {
    process.env.GOOGLE_BOOKS_API_KEY = 'key';
    const creatures = { key: '/works/OL2W', title: 'Remarkably Bright Creatures', author_name: ['Shelby Van Pelt'] };
    global.fetch = jest.fn(async (url: any) => {
      const u = String(url);
      let body: any = { docs: [] };
      if (u.includes('googleapis.com')) body = { items: [{ volumeInfo: { title: 'Remarkably Bright Creatures', authors: ['Shelby Van Pelt'] } }] };
      else if (u.includes('/works/')) body = { description: 'A description.' };
      else if (u.includes('wikipedia.org')) body = { query: { searchinfo: {} } };
      else if (new URL(u).searchParams.get('title') === 'Remarkably Bright Creatures') body = { docs: [creatures] };
      return { ok: true, json: async () => body } as any;
    }) as any;
    const result = await lookupBook('Remarkbly Bright Creatures');
    expect(result.info?.source).toBe('Open Library');
    expect(result.info?.url).toBe('https://openlibrary.org/works/OL2W');
    expect(result.correctedFrom).toBe('Remarkbly Bright Creatures');
  });

  test('a longer typed title is matched to the shorter one the author\'s book is filed under', async () => {
    const place = { key: '/works/OL1P', title: 'I Know A Place', author_name: ['Nat Cassidy'] };
    const mary = { key: '/works/OL2P', title: 'Mary', author_name: ['Nat Cassidy'] };
    global.fetch = jest.fn(async (url: any) => {
      const u = String(url);
      if (u.includes('/works/')) return { ok: true, json: async () => ({ description: 'A description.' }) } as any;
      if (u.includes('wikipedia.org')) return { ok: true, json: async () => ({ query: { searchinfo: {} } }) } as any;
      const p = new URL(u).searchParams;
      const docs = !p.get('title') && p.get('author') === 'Nat Cassidy' ? [mary, place] : [];
      return { ok: true, json: async () => ({ docs }) } as any;
    }) as any;
    const result = await lookupBook('I Know a Place and Other Dark Detours - Nat Cassidy (');
    expect(result.info?.title).toBe('I Know A Place');
    expect(result.correctedFrom).toBe('I Know a Place and Other Dark Detours');
  });

  test('a subtitled title is found under its main title and confirmed by the subtitle', async () => {
    const sapiens = { key: '/works/OL1S', title: 'Sapiens', subtitle: 'A Brief History of Humankind', author_name: ['Yuval Noah Harari'] };
    const dune = { key: '/works/OL1D', title: 'Dune', author_name: ['Frank Herbert'] };
    const messiah = { key: '/works/OL2D', title: 'Dune Messiah', author_name: ['Frank Herbert'] };
    mockFetch({ search: (t) => (t === 'Sapiens' ? [sapiens] : t === 'Dune' ? [dune] : t === 'Dune: Messiah' ? [messiah] : []) });
    expect((await lookupBook('Sapiens: A Brief History of Humankind')).info?.authors).toEqual(['Yuval Noah Harari']);
    expect((await lookupBook('Dune: Messiah')).info?.title).toBe('Dune Messiah');
  });

  test('reports the step that matched, logs one line, and traces what it tried', async () => {
    mockFetch({ search: (t) => (t === 'The Martian' ? [martian] : []) });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const trace: string[] = [];
    const result = await lookupBook('Andy Weir -- The Martian', { trace: (line) => trace.push(line) });
    const logged = log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"event":"lookup"'));
    log.mockRestore();

    expect(result.matchedBy).toBe('as-typed');
    expect(logged).toHaveLength(1);
    expect(JSON.parse(logged[0])).toMatchObject({ typed: 'Andy Weir -- The Martian', step: 'as-typed', title: 'The Martian' });
    expect(trace[0]).toContain('readings: "Andy Weir" by "The Martian"');
    expect(trace).toContain('[as-typed]');
    expect(trace.some((l) => l.includes('open library "The Martian" by "Andy Weir": "The Martian" by Andy Weir'))).toBe(true);
  });

  test('a miss is logged with what it would suggest', async () => {
    mockFetch({ search: () => [] });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const result = await lookupBook('zzqx qqqq');
    const logged = log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"event":"lookup"'));
    log.mockRestore();
    expect(result.info).toBeNull();
    expect(JSON.parse(logged[0])).toMatchObject({ typed: 'zzqx qqqq', step: 'miss', suggestions: [] });
  });

  test('an exact hit needs no correction', async () => {
    const calls = mockFetch({ search: (t) => (t === 'The Martian' ? [martian] : []) });
    const result = await lookupBook('The Martian');
    expect(result.info?.title).toBe('The Martian');
    expect(result.correctedFrom).toBeUndefined();
    expect(calls.some((c) => c.includes('wikipedia'))).toBe(false);
  });

  test('a misspelling is fixed via the spelling suggestion and verified against the catalog', async () => {
    mockFetch({ search: (t) => (t === 'the martian' ? [martian] : []), suggestion: 'the martian' });
    const result = await lookupBook('the martain');
    expect(result.info?.title).toBe('The Martian');
    expect(result.info?.description).toBe('A description.');
    expect(result.correctedFrom).toBe('the martain');
  });

  test('a joined word is found by the relaxed search and space-insensitive match', async () => {
    mockFetch({
      search: (t) => (t === 'blood over' ? [{ key: '/works/OL1W', title: 'Blood over Water' }, brightHaven] : []),
      suggestion: null,
    });
    const result = await lookupBook('blood over brighthaven');
    expect(result.info?.title).toBe('Blood over Bright Haven');
    expect(result.correctedFrom).toBe('blood over brighthaven');
  });

  test('an unconvincing spelling suggestion is not trusted', async () => {
    mockFetch({ search: (t) => (t === 'blood over bright heaven' ? [{ key: '/works/OL2W', title: 'Heaven' }] : []), suggestion: 'blood over bright heaven' });
    const result = await lookupBook('blood over brighthavn');
    expect(result.info).toBeNull();
  });

  test('near misses come back as suggestions, deduped by work', async () => {
    mockFetch({
      search: (t) =>
        t === 'blood over'
          ? [
              { key: '/works/OL1W', title: 'Blood over Water', author_name: ['S. F. Nightingale'], ratings_count: 3 },
              { key: '/works/OL2W', title: 'Blood over Texas', author_name: ['Sanford H. Montaigne'] },
              { key: '/works/OL3W', title: 'Blood Over Water', author_name: ['S. F. Nightingale'] },
              { key: '/works/OL4W', title: 'Blood Pressure Log Book' },
            ]
          : [],
      suggestion: null,
    });
    const result = await lookupBook('blood over brighthaven');
    expect(result.info).toBeNull();
    expect(result.suggestions.map((s) => s.title)).toEqual(['Blood over Water', 'Blood over Texas']);
  });

  test('a close misspelling of a real title is matched, not merely suggested', async () => {
    mockFetch({
      search: (t) => (t === 'dune' ? [{ key: '/works/OL3W', title: 'Dune Messiah', author_name: ['Frank Herbert'] }] : []),
      suggestion: null,
    });
    const result = await lookupBook('dune mesiah');
    expect(result.info?.title).toBe('Dune Messiah');
    expect(result.correctedFrom).toBe('dune mesiah');
  });

  test('suggestSpelling ignores a suggestion equal to the input', async () => {
    mockFetch({ search: () => [], suggestion: 'Dune' });
    await expect(suggestSpelling('dune')).resolves.toBeNull();
  });
});
