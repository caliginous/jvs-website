/** @jest-environment node */
import { evaluate, parse } from 'groq-js';

const mockFetch = jest.fn();

jest.mock('@sanity/client', () => ({
  createClient: () => ({ fetch: (...args: unknown[]) => mockFetch(...args) }),
}));

jest.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => Promise<unknown>) => fn,
  revalidateTag: jest.fn(),
}));

import * as sanityModule from '@/lib/articles/clients/sanity';
import { GET as articlesApiGet } from '@/app/api/articles/route';

function makeBlock(text: string) {
  return {
    _type: 'block',
    _key: Math.random().toString(36).slice(2),
    children: [{ _type: 'span', _key: 's1', text }],
  };
}

describe('R1-02a searchSanityArticles & /api/articles error/source handling', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('uses parameterised GROQ without interpolating search terms and rejects on outage', async () => {
    const sample = [{ _id: 'a1', title: "O'Brien's \"Vegan\" Guide", slug: { current: 'obrien' } }];
    mockFetch.mockResolvedValueOnce(sample);

    const results = await sanityModule.searchSanityArticles(`O'Brien "vegan" *`);
    expect(results).toEqual(sample);

    const [query, params] = mockFetch.mock.calls[0] as [string, Record<string, unknown>];
    expect(query).toContain('$pattern');
    expect(query).not.toContain("O'Brien");
    expect(params).toEqual({ pattern: `*O'Brien "vegan" **`.trim() });

    // Genuine empty search returns []
    mockFetch.mockResolvedValueOnce([]);
    await expect(sanityModule.searchSanityArticles('nonexistent')).resolves.toEqual([]);

    // Transient Sanity failure rejects instead of returning []
    mockFetch.mockRejectedValueOnce(new Error('Sanity search outage'));
    await expect(sanityModule.searchSanityArticles('dinner')).rejects.toThrow('Sanity search outage');

    // Recovery works immediately
    mockFetch.mockResolvedValueOnce(sample);
    await expect(sanityModule.searchSanityArticles('dinner')).resolves.toEqual(sample);
  });

  it('uses lightweight list projection (no full content body) in searchSanityArticles', async () => {
    mockFetch.mockResolvedValueOnce([]);
    await sanityModule.searchSanityArticles('soup');
    const [query] = mockFetch.mock.calls[0] as [string];
    expect(query).not.toMatch(/^\s*content,$/m);
    expect(query).toContain('"wordCount"');
  });

  it('returns source=sanity and HTTP 500 on provider failure from GET /api/articles', async () => {
    mockFetch.mockResolvedValueOnce([
      {
        _id: 'a1',
        title: 'Sanity Post',
        slug: { current: 'sanity-post' },
        publishedAt: '2026-12-01T12:00:00Z',
        _createdAt: '2026-12-01T12:00:00Z',
      },
    ]);

    const okRes = await articlesApiGet(new Request('https://www.jvs.org.uk/api/articles') as never);
    expect(okRes.status).toBe(200);
    const okData = (await okRes.json()) as Array<{ source: string }>;
    expect(okData[0].source).toBe('sanity');

    mockFetch.mockRejectedValueOnce(new Error('Sanity down'));
    const failRes = await articlesApiGet(new Request('https://www.jvs.org.uk/api/articles') as never);
    expect(failRes.status).toBe(500);
  });
});

describe('R1-06a actual GROQ wordCount projection', () => {
  async function evalWordCount(content: unknown) {
    const expr = (sanityModule as unknown as { ARTICLE_LIST_WORD_COUNT_GROQ?: string })
      .ARTICLE_LIST_WORD_COUNT_GROQ;
    expect(typeof expr).toBe('string');
    const tree = parse(`*[_type == "article"]{ "wordCount": ${expr} }`);
    const dataset = [{ _type: 'article', content }];
    const value = (await (await evaluate(tree, { dataset })).get()) as Array<{ wordCount: number }>;
    return value[0].wordCount;
  }

  it('counts words accurately across paragraphs, whitespace, empty/non-text blocks, and boundaries', async () => {
    expect(await evalWordCount([makeBlock('Hello vegan world')])).toBe(3);
    expect(await evalWordCount([makeBlock('One two'), makeBlock('three four')])).toBe(4);
    expect(await evalWordCount([makeBlock(''), makeBlock('   ')])).toBe(0);
    expect(await evalWordCount([makeBlock('   \t  \n  ')])).toBe(0);
    expect(await evalWordCount(undefined)).toBe(0);
    expect(await evalWordCount([makeBlock(Array(200).fill('word').join(' '))])).toBe(200);
    expect(
      await evalWordCount([
        makeBlock(Array(100).fill('word').join(' ')),
        makeBlock(Array(101).fill('word').join(' ')),
      ]),
    ).toBe(201);
    expect(await evalWordCount([makeBlock(Array(1400).fill('word').join(' '))])).toBe(1400);
    expect(await evalWordCount([{ _type: 'image', _key: 'img1' }, makeBlock('hello world')])).toBe(2);
    expect(await evalWordCount([makeBlock('a    b\t\tc'), makeBlock('  d  ')])).toBe(4);
  });
});
