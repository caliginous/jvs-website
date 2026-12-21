import { NextResponse } from 'next/server';
import { getSanityArticlesForListOrThrow } from '@/lib/articles/clients/sanity';
import type { Post } from '@/lib/types';

export async function GET() {
  try {
    const sanityArticles = await getSanityArticlesForListOrThrow();
    const articles: Post[] = sanityArticles.map((a) => ({
      id: a._id,
      title: a.title,
      slug: a.slug?.current,
      excerpt: a.excerpt,
      content: '',
      readingTimeMinutes:
        typeof a.wordCount === 'number' && a.wordCount > 0
          ? Math.max(1, Math.ceil(a.wordCount / 200))
          : undefined,
      date: a.publishedAt || a._createdAt,
      author: a.author && 'name' in a.author ? { node: { name: a.author.name } } : undefined,
      featuredImage:
        a.externalImageUrl || a.featuredImage
          ? {
              node: {
                sourceUrl: a.externalImageUrl || a.featuredImage?.asset?.url || '',
                altText: a.featuredImage?.alt || a.title,
              },
            }
          : undefined,
      categories: Array.isArray(a.categories)
        ? {
            nodes: a.categories
              .filter((c): c is Extract<typeof c, { name: string }> => 'name' in c && 'slug' in c)
              .map((c) => ({ name: c.name, slug: c.slug.current })),
          }
        : undefined,
      tags: Array.isArray(a.tags)
        ? { nodes: a.tags.map((t) => ({ name: t, slug: t.toLowerCase().replace(/\s+/g, '-') })) }
        : undefined,
      source: 'sanity',
    }));

    return NextResponse.json(articles, {
      headers: {
        'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      },
    });
  } catch (error) {
    console.error('❌ [ARTICLES API] Error fetching Sanity articles:', error);

    return NextResponse.json(
      { error: 'Failed to fetch articles' },
      { status: 500 },
    );
  }
}
