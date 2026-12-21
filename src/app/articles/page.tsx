import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import ArticlesClient from './ArticlesClient';
import { getSanityArticlesCached, getSanityArticlesByCategory, getSanityArticlesByTag, searchSanityArticles } from '@/lib/articles/clients/sanity';
import { normalizeSanityArticle, type UnifiedArticle } from '@/lib/articles/dedupe';
import type { Post } from '@/lib/types';

// Fetch all articles from Sanity at build time
async function getArticles(params?: { q?: string; category?: string; tag?: string }): Promise<Post[]> {
  const search = params?.q || '';

  // Let transient CMS failures propagate to the error boundary instead of
  // rendering a misleading empty articles listing.
  let sanityArticles: Awaited<ReturnType<typeof getSanityArticlesCached>> = [];
  if (search) {
    sanityArticles = await searchSanityArticles(search);
  } else {
    sanityArticles = await getSanityArticlesCached();
  }
  const unified: UnifiedArticle[] = sanityArticles.map(normalizeSanityArticle);
  const mapped: Post[] = unified.map((a) => ({
    id: a.id,
    title: a.title,
    slug: a.slug,
    excerpt: a.excerpt,
    content: a.content,
    readingTimeMinutes: a.readingTimeMinutes,
    date: a.date,
    author: a.author,
    featuredImage: a.featuredImage,
    categories: a.categories,
    tags: a.tags,
  }));

  return mapped;
}

export const revalidate = 3600; // 1 hour

export default async function ArticlesPage({ searchParams }: { searchParams?: { q?: string; category?: string; tag?: string } }) {
  const articles = await getArticles({
    q: searchParams?.q,
    category: searchParams?.category,
    tag: searchParams?.tag,
  });

  return (
    <div className="min-h-screen bg-neutral-50">
      <Navbar />
      <ArticlesClient initialArticles={articles} />
      <Footer />
    </div>
  );
}