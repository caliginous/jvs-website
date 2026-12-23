import { createClient } from '@sanity/client';
import { unstable_cache } from 'next/cache';
import { getSanityApiToken, isPreviewOrRestrictedEnvironment } from '@/lib/envPolicy';

// Sanity client configuration
const sanityToken = getSanityApiToken();
const sanityConfig = {
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || process.env.SANITY_PROJECT_ID || 'lyq4b3pa',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || process.env.SANITY_DATASET || 'production',
  apiVersion: process.env.NEXT_PUBLIC_SANITY_API_VERSION || '2024-01-01',
  useCdn: isPreviewOrRestrictedEnvironment() && !sanityToken, // Keep fresh reads in prod; public CDN in tokenless preview
  // Authenticated queries otherwise include drafts. A draft and its published
  // document would both match and show up as two articles.
  perspective: 'published' as const,
  token: sanityToken,
};

const sanityClient = createClient(sanityConfig);

// TypeScript interfaces for Sanity data
export interface SanityAuthor {
  _id: string;
  name: string;
  slug: { current: string };
  bio?: string;
  avatar?: {
    asset: {
      _ref: string;
    };
  };
  email?: string;
  website?: string;
  social?: {
    twitter?: string;
    linkedin?: string;
    instagram?: string;
    facebook?: string;
  };
  wpRef?: string;
}

export interface SanityCategory {
  _id: string;
  name: string;
  slug: { current: string };
  description?: string;
  color?: string;
  icon?: string;
  featured?: boolean;
  parent?: {
    _ref: string;
  };
  wpRef?: string;
}

export interface SanityArticle {
  _id: string;
  title: string;
  slug: { current: string };
  excerpt?: string;
  content: any[]; // Portable Text blocks
  wordCount?: number;
  featuredImage?: {
    asset: {
      _ref?: string;
      _id?: string;
      url?: string;
    };
    alt?: string;
    caption?: string;
  };
  externalImageUrl?: string;
  author?: SanityAuthor | { _ref: string };
  categories?: Array<SanityCategory | { _ref: string }>;
  tags?: string[];
  publishedAt: string;
  status: 'draft' | 'published' | 'archived';
  seo?: {
    metaTitle?: string;
    metaDescription?: string;
    keywords?: string[];
    ogTitle?: string;
    ogDescription?: string;
    ogImageUrl?: string;
  };
  wpRef?: string;
  _createdAt: string;
  _updatedAt: string;
}

// Fetch all published articles with expanded author and category data
export async function getSanityArticles(): Promise<SanityArticle[]> {
  try {
    const query = `*[_type == "article" && status == "published"] | order(publishedAt desc) {
      _id,
      title,
      slug,
      excerpt,
      content,
      featuredImage {
        asset-> {
          _id,
          url
        },
        alt,
        caption
      },
      externalImageUrl,
      author-> {
        _id,
        name,
        slug,
        bio,
        avatar {
          asset-> {
            _id,
            url
          }
        },
        email,
        website,
        social,
        wpRef
      },
      categories[]-> {
        _id,
        name,
        slug,
        description,
        color,
        icon,
        featured,
        wpRef
      },
      tags,
      publishedAt,
      status,
      seo,
      wpRef,
      _createdAt,
      _updatedAt
    }`;

    const articles = await sanityClient.fetch(query);
    return articles;
  } catch (error) {
    console.error('Error fetching Sanity articles:', error);
    return [];
  }
}

async function fetchSanityArticleBySlugOrThrow(slug: string): Promise<SanityArticle | null> {
  const query = `*[_type == "article" && slug.current == $slug && status == "published"][0] {
      _id,
      title,
      slug,
      excerpt,
      content,
      featuredImage {
        asset-> {
          _id,
          url
        },
        alt,
        caption
      },
      externalImageUrl,
      author-> {
        _id,
        name,
        slug,
        bio,
        avatar {
          asset-> {
            _id,
            url
          }
        },
        email,
        website,
        social,
        wpRef
      },
      categories[]-> {
        _id,
        name,
        slug,
        description,
        color,
        icon,
        featured,
        wpRef
      },
      tags,
      publishedAt,
      status,
      seo,
      wpRef,
      _createdAt,
      _updatedAt
    }`;

  return await sanityClient.fetch(query, { slug });
}

// Fetch a single article by slug
export async function getSanityArticleBySlug(slug: string): Promise<SanityArticle | null> {
  try {
    return await fetchSanityArticleBySlugOrThrow(slug);
  } catch (error) {
    console.error(`Error fetching Sanity article with slug ${slug}:`, error);
    return null;
  }
}

/**
 * Shared GROQ word-count expression for Portable Text `content`.
 * Normalises newline, carriage-return, and tab boundaries to spaces and filters
 * empty tokens so paragraph breaks and repeated whitespace are counted accurately
 * without returning article bodies.
 */
export const ARTICLE_LIST_WORD_COUNT_GROQ = `select(
  defined(content) => count(
    string::split(
      array::join(
        string::split(
          array::join(
            string::split(
              array::join(string::split(pt::text(content), "\\n"), " "),
              "\\r"
            ),
            " "
          ),
          "\\t"
        ),
        " "
      ),
      " "
    )[@ != ""]
  ),
  0
)`;

const ARTICLE_LIST_PROJECTION = `{
      _id,
      title,
      slug,
      excerpt,
      "wordCount": ${ARTICLE_LIST_WORD_COUNT_GROQ},
      featuredImage { asset-> { _id, url }, alt },
      externalImageUrl,
      author-> { _id, name, slug },
      categories[]-> { _id, name, slug, color, icon },
      tags,
      publishedAt,
      status,
      _createdAt,
      _updatedAt
    }`;

// Minimal list projection — omits the full `content`, heavy author metadata, and
// seo/wpRef blobs so list pages don't ship full article bodies through RSC
// serialisation to the client. Projects a lightweight `wordCount` scalar for
// reading-time estimates without returning article bodies.
export async function getSanityArticlesForListOrThrow(): Promise<SanityArticle[]> {
  const query = `*[_type == "article" && status == "published"] | order(publishedAt desc) ${ARTICLE_LIST_PROJECTION}`;
  return await sanityClient.fetch(query);
}

// Cached wrappers backed by unstable_cache with tags for on-demand revalidation.
// Callers throw on transient Sanity errors so unstable_cache never caches `[]` or
// `null` in place of valid content (or turns outages into 404s).
// `/api/revalidate-articles` calls revalidateTag('articles') / revalidateTag(`article:${slug}`).
export const getSanityArticlesCached = unstable_cache(
  async () => getSanityArticlesForListOrThrow(),
  ['sanity-articles-list'],
  { tags: ['articles'], revalidate: 3600 }
);

export const getSanityArticleBySlugCached = unstable_cache(
  async (slug: string) => fetchSanityArticleBySlugOrThrow(slug),
  ['sanity-article-by-slug'],
  { tags: ['articles'], revalidate: 3600 }
);

// Fetch all authors
export async function getSanityAuthors(): Promise<SanityAuthor[]> {
  try {
    const query = `*[_type == "author"] | order(name asc) {
      _id,
      name,
      slug,
      bio,
      avatar {
        asset-> {
          _id,
          url
        }
      },
      email,
      website,
      social,
      wpRef
    }`;

    const authors = await sanityClient.fetch(query);
    return authors;
  } catch (error) {
    console.error('Error fetching Sanity authors:', error);
    return [];
  }
}

// Fetch all categories
export async function getSanityCategories(): Promise<SanityCategory[]> {
  try {
    const query = `*[_type == "category"] | order(name asc) {
      _id,
      name,
      slug,
      description,
      color,
      icon,
      featured,
      parent-> {
        _id,
        name,
        slug
      },
      wpRef
    }`;

    const categories = await sanityClient.fetch(query);
    return categories;
  } catch (error) {
    console.error('Error fetching Sanity categories:', error);
    return [];
  }
}

// Fetch articles by category
export async function getSanityArticlesByCategory(categorySlug: string): Promise<SanityArticle[]> {
  try {
    const query = `*[_type == "article" && status == "published" && $categorySlug in categories[]->slug.current] | order(publishedAt desc) {
      _id,
      title,
      slug,
      excerpt,
      content,
      featuredImage {
        asset-> {
          _id,
          url
        },
        alt,
        caption
      },
      author-> {
        _id,
        name,
        slug,
        bio,
        avatar {
          asset-> {
            _id,
            url
          }
        },
        email,
        website,
        social,
        wpRef
      },
      categories[]-> {
        _id,
        name,
        slug,
        description,
        color,
        icon,
        featured,
        wpRef
      },
      tags,
      publishedAt,
      status,
      seo,
      wpRef,
      _createdAt,
      _updatedAt
    }`;

    const articles = await sanityClient.fetch(query, { categorySlug });
    return articles;
  } catch (error) {
    console.error(`Error fetching Sanity articles for category ${categorySlug}:`, error);
    return [];
  }
}

// Fetch articles by tag (string tag match)
export async function getSanityArticlesByTag(tag: string): Promise<SanityArticle[]> {
  try {
    const query = `*[_type == "article" && status == "published" && $tag in tags] | order(publishedAt desc) {
      _id,
      title,
      slug,
      excerpt,
      content,
      featuredImage { asset-> { _id, url }, alt, caption },
      externalImageUrl,
      author-> { _id, name, slug },
      categories[]-> { _id, name, slug },
      tags,
      publishedAt,
      status,
      seo,
      wpRef,
      _createdAt,
      _updatedAt
    }`;
    return await sanityClient.fetch(query as string, { tag } as Record<string, unknown>);
  } catch (error) {
    console.error(`Error fetching Sanity articles for tag ${tag}:`, error);
    return [];
  }
}

// Search articles by title or excerpt using parameterised GROQ and a lightweight
// list projection. Lets transient Sanity failures propagate so callers never
// show an outage as a genuine empty search result.
export async function searchSanityArticles(searchTerm: string): Promise<SanityArticle[]> {
  const trimmed = searchTerm.trim();
  if (!trimmed) {
    return [];
  }
  const query = `*[_type == "article" && status == "published" && (title match $pattern || excerpt match $pattern)] | order(publishedAt desc) ${ARTICLE_LIST_PROJECTION}`;
  return await sanityClient.fetch(query, { pattern: `*${trimmed}*` });
}
