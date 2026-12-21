/** @jest-environment node */

const mockFetch = jest.fn();

jest.mock('@sanity/client', () => ({
  createClient: () => ({ fetch: (...args: unknown[]) => mockFetch(...args) }),
}));

jest.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => Promise<unknown>) => fn,
  revalidateTag: jest.fn(),
}));

import { normalizeSanityArticle } from '@/lib/articles/dedupe';
import { GET as articlesApiGet } from '@/app/api/articles/route';

const brokenArticleFixture = {
  _id: 'broken-refs',
  title: 'Article With Broken Refs',
  slug: { current: 'article-with-broken-refs' },
  excerpt: 'Still renders safely',
  content: [],
  author: null,
  featuredImage: { asset: null, alt: 'Broken image' },
  categories: [
    null,
    { _id: 'c1', name: 'Useful', slug: null },
    { _id: 'c2', name: '', slug: { current: 'empty-name' } },
    { _id: 'c3', name: 'Community', slug: { current: 'community' } },
    { _ref: 'unexpanded-ref' },
  ],
  tags: ['vegan', null, ''],
  publishedAt: '2026-12-01T12:00:00Z',
  status: 'published' as const,
  _createdAt: '2026-12-01T12:00:00Z',
  _updatedAt: '2026-12-01T12:00:00Z',
};

const healthyArticleFixture = {
  _id: 'healthy',
  title: 'Healthy Article',
  slug: { current: 'healthy-article' },
  excerpt: 'Unrelated article',
  content: [],
  author: { _id: 'au1', name: 'Rachel', slug: { current: 'rachel' } },
  featuredImage: { asset: { url: 'https://cdn.sanity.io/images/p/d/pic.jpg' }, alt: 'Pic' },
  categories: [{ _id: 'c9', name: 'Food', slug: { current: 'food' } }],
  tags: ['recipe'],
  publishedAt: '2026-12-02T12:00:00Z',
  status: 'published' as const,
  _createdAt: '2026-12-02T12:00:00Z',
  _updatedAt: '2026-12-02T12:00:00Z',
};

describe('R1-12 safe optional Sanity references', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('normalizes broken category, author, image and tag references without throwing', () => {
    const normalized = normalizeSanityArticle(brokenArticleFixture as never);
    expect(normalized.categories?.nodes).toEqual([{ name: 'Community', slug: 'community' }]);
    expect(normalized.author).toBeUndefined();
    expect(normalized.featuredImage).toBeUndefined();
    expect(normalized.tags?.nodes).toEqual([{ name: 'vegan', slug: 'vegan' }]);
  });

  it('serves healthy articles alongside broken optional references in GET /api/articles', async () => {
    mockFetch.mockResolvedValueOnce([brokenArticleFixture, healthyArticleFixture]);

    const res = await articlesApiGet();
    expect(res.status).toBe(200);
    const data = (await res.json()) as Array<{
      id: string;
      source: string;
      categories?: { nodes: Array<{ name: string; slug: string }> };
      author?: { node: { name: string } };
      featuredImage?: { node: { sourceUrl: string; altText: string } };
    }>;

    expect(data).toHaveLength(2);
    expect(data[0].source).toBe('sanity');
    expect(data[0].categories?.nodes).toEqual([{ name: 'Community', slug: 'community' }]);
    expect(data[0].author).toBeUndefined();
    expect(data[0].featuredImage).toBeUndefined();

    expect(data[1].id).toBe('healthy');
    expect(data[1].author?.node.name).toBe('Rachel');
    expect(data[1].featuredImage?.node.sourceUrl).toBe('https://cdn.sanity.io/images/p/d/pic.jpg');
  });

  it('still propagates genuine Sanity provider failures as HTTP 500', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Sanity outage'));
    const res = await articlesApiGet();
    expect(res.status).toBe(500);
  });
});
