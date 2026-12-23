import { NextResponse } from 'next/server';
import { getSanityArticlesForListOrThrow } from '@/lib/articles/clients/sanity';
import {
  mapSafeSanityAuthor,
  mapSafeSanityCategories,
  mapSafeSanityFeaturedImage,
  mapSafeSanityTags,
} from '@/lib/articles/dedupe';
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
      author: mapSafeSanityAuthor(a.author),
      featuredImage: mapSafeSanityFeaturedImage(a),
      categories: mapSafeSanityCategories(a.categories),
      tags: mapSafeSanityTags(a.tags),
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
