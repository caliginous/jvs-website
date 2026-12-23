/** @jest-environment node */

const mockFetch = jest.fn();
const cacheStore = new Map<string, { value: unknown; tags: string[] }>();

jest.mock('@sanity/client', () => ({
  createClient: () => ({ fetch: (...args: unknown[]) => mockFetch(...args) }),
}));

jest.mock('next/cache', () => ({
  unstable_cache: (
    fn: (...args: unknown[]) => Promise<unknown>,
    keyParts: string[],
    opts?: { tags?: string[] },
  ) => {
    const tags = opts?.tags ?? [];
    return async (...args: unknown[]) => {
      const key = `${keyParts.join(':')}:${JSON.stringify(args)}`;
      const cached = cacheStore.get(key);
      if (cached) return cached.value;
      const value = await fn(...args);
      cacheStore.set(key, { value, tags });
      return value;
    };
  },
  revalidateTag: (tag: string) => {
    for (const [k, entry] of cacheStore.entries()) {
      if (entry.tags.includes(tag)) cacheStore.delete(k);
    }
  },
}));

import {
  getSanityArticlesCached,
  getSanityArticleBySlugCached,
} from '@/lib/articles/clients/sanity';
import { revalidateTag } from 'next/cache';

describe('R1-02 Sanity articles cache error propagation', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    cacheStore.clear();
  });

  it('rejects on cold failure instead of caching an empty list, then recovers immediately', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Sanity outage'));

    await expect(getSanityArticlesCached()).rejects.toThrow('Sanity outage');
    expect(cacheStore.size).toBe(0);

    const sample = [{ _id: 'a1', title: 'Recovered', slug: { current: 'recovered' } }];
    mockFetch.mockResolvedValueOnce(sample);
    await expect(getSanityArticlesCached()).resolves.toEqual(sample);
  });

  it('rejects on cold article failure instead of caching null, then recovers immediately', async () => {
    mockFetch.mockRejectedValueOnce(new Error('CMS timeout'));

    await expect(getSanityArticleBySlugCached('hello')).rejects.toThrow('CMS timeout');
    expect(cacheStore.size).toBe(0);

    const article = { _id: 'a2', title: 'Hello', slug: { current: 'hello' } };
    mockFetch.mockResolvedValueOnce(article);
    await expect(getSanityArticleBySlugCached('hello')).resolves.toEqual(article);
  });

  it('caches genuine absence (null) and clears it on tag invalidation', async () => {
    mockFetch.mockResolvedValueOnce(null);
    await expect(getSanityArticleBySlugCached('missing')).resolves.toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Cached null served without re-querying
    await expect(getSanityArticleBySlugCached('missing')).resolves.toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Tag invalidation allows newly published article to appear
    revalidateTag('articles');
    const published = { _id: 'a3', title: 'Now Live', slug: { current: 'missing' } };
    mockFetch.mockResolvedValueOnce(published);
    await expect(getSanityArticleBySlugCached('missing')).resolves.toEqual(published);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
