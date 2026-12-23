import type { SanityArticle } from './clients/sanity';

// Unified article interface backed by Sanity CMS
export interface UnifiedArticle {
  id: string;
  title: string;
  slug: string;
  excerpt?: string;
  content?: string;
  readingTimeMinutes?: number;
  date: string;
  author?: {
    node: {
      name: string;
    };
  };
  featuredImage?: {
    node: {
      sourceUrl: string;
      altText: string;
    };
  };
  categories?: {
    nodes: Array<{
      name: string;
      slug: string;
    }>;
  };
  tags?: {
    nodes: Array<{
      name: string;
      slug: string;
    }>;
  };
  source: 'sanity';
  createdAt?: string;
  updatedAt?: string;
}

/** Safely extract valid category `{ name, slug }` nodes from GROQ results (skips null/incomplete refs). */
export function mapSafeSanityCategories(
  categories: unknown,
): UnifiedArticle['categories'] | undefined {
  if (!Array.isArray(categories)) return undefined;
  const nodes: Array<{ name: string; slug: string }> = [];
  for (const cat of categories) {
    if (!cat || typeof cat !== 'object') continue;
    const rec = cat as { name?: unknown; slug?: unknown };
    if (typeof rec.name !== 'string' || !rec.name.trim()) continue;
    const rawSlug =
      rec.slug && typeof rec.slug === 'object'
        ? (rec.slug as { current?: unknown }).current
        : rec.slug;
    if (typeof rawSlug !== 'string' || !rawSlug.trim()) continue;
    nodes.push({ name: rec.name, slug: rawSlug });
  }
  return nodes.length > 0 ? { nodes } : undefined;
}

/** Safely extract valid tag nodes from GROQ results (skips null/empty values). */
export function mapSafeSanityTags(tags: unknown): UnifiedArticle['tags'] | undefined {
  if (!Array.isArray(tags)) return undefined;
  const nodes = tags
    .filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
    .map((tag) => ({
      name: tag,
      slug: tag.toLowerCase().replace(/\s+/g, '-'),
    }));
  return nodes.length > 0 ? { nodes } : undefined;
}

/** Safely extract optional author name from GROQ results. */
export function mapSafeSanityAuthor(author: unknown): UnifiedArticle['author'] | undefined {
  if (!author || typeof author !== 'object') return undefined;
  const name = (author as { name?: unknown }).name;
  if (typeof name !== 'string' || !name.trim()) return undefined;
  return { node: { name } };
}

/** Safely extract optional featured image URL from externalImageUrl or expanded asset. */
export function mapSafeSanityFeaturedImage(
  sanityArticle: Pick<SanityArticle, 'title' | 'featuredImage' | 'externalImageUrl'>,
): UnifiedArticle['featuredImage'] | undefined {
  const externalUrl =
    typeof sanityArticle.externalImageUrl === 'string' && sanityArticle.externalImageUrl.trim()
      ? sanityArticle.externalImageUrl
      : undefined;
  const assetUrl =
    sanityArticle.featuredImage &&
    typeof sanityArticle.featuredImage === 'object' &&
    sanityArticle.featuredImage.asset &&
    typeof sanityArticle.featuredImage.asset === 'object' &&
    typeof sanityArticle.featuredImage.asset.url === 'string' &&
    sanityArticle.featuredImage.asset.url.trim()
      ? sanityArticle.featuredImage.asset.url
      : undefined;
  const sourceUrl = externalUrl || assetUrl;
  if (!sourceUrl) return undefined;
  const altText =
    sanityArticle.featuredImage &&
    typeof sanityArticle.featuredImage === 'object' &&
    typeof sanityArticle.featuredImage.alt === 'string' &&
    sanityArticle.featuredImage.alt.trim()
      ? sanityArticle.featuredImage.alt
      : sanityArticle.title;
  return { node: { sourceUrl, altText } };
}

// Normalize Sanity article to unified format
export function normalizeSanityArticle(sanityArticle: SanityArticle): UnifiedArticle {
  // Convert Portable Text content to HTML string
  const contentHtml = sanityArticle.content ? convertPortableTextToHtml(sanityArticle.content) : '';
  const categories = mapSafeSanityCategories(sanityArticle.categories);
  const tags = mapSafeSanityTags(sanityArticle.tags);
  const author = mapSafeSanityAuthor(sanityArticle.author);
  const featuredImage = mapSafeSanityFeaturedImage(sanityArticle);

  const readingTimeMinutes =
    typeof sanityArticle.wordCount === 'number' && sanityArticle.wordCount > 0
      ? Math.max(1, Math.ceil(sanityArticle.wordCount / 200))
      : undefined;

  return {
    id: sanityArticle._id,
    title: sanityArticle.title,
    slug: sanityArticle.slug.current,
    excerpt: sanityArticle.excerpt,
    content: contentHtml,
    readingTimeMinutes,
    date: sanityArticle.publishedAt,
    author,
    featuredImage,
    categories,
    tags,
    source: 'sanity',
    createdAt: sanityArticle.publishedAt || sanityArticle._createdAt,
    updatedAt: sanityArticle._updatedAt,
  };
}

// Convert Sanity Portable Text to HTML
export function convertPortableTextToHtml(blocks: any[]): string {
  if (!Array.isArray(blocks)) return '';
  
  return blocks.map(block => {
    // Handle different block types
    if (block._type === 'block') {
      const text = block.children?.map((child: any) => {
        let textContent = child.text || '';
        
        // Apply marks (bold, italic, etc.)
        if (child.marks) {
          child.marks.forEach((mark: string) => {
            switch (mark) {
              case 'strong':
                textContent = `<strong>${textContent}</strong>`;
                break;
              case 'em':
                textContent = `<em>${textContent}</em>`;
                break;
              case 'code':
                textContent = `<code>${textContent}</code>`;
                break;
            }
          });
        }
        
        // Handle links
        if (block.markDefs) {
          block.markDefs.forEach((markDef: any) => {
            if (markDef._type === 'link' && child.marks?.includes(markDef._key)) {
              textContent = `<a href="${markDef.href}" target="_blank" rel="noopener noreferrer">${textContent}</a>`;
            }
          });
        }
        
        return textContent;
      }).join('') || '';
      
      // Wrap in appropriate HTML tag based on style
      switch (block.style) {
        case 'h1':
          return `<h1>${text}</h1>`;
        case 'h2':
          return `<h2>${text}</h2>`;
        case 'h3':
          return `<h3>${text}</h3>`;
        case 'h4':
          return `<h4>${text}</h4>`;
        case 'blockquote':
          return `<blockquote>${text}</blockquote>`;
        default:
          return `<p>${text}</p>`;
      }
    }
    
    // Handle images
    if (block._type === 'image') {
      const src = block.asset?.url || '';
      const alt = block.alt || '';
      const caption = block.caption ? `<figcaption>${block.caption}</figcaption>` : '';
      return `<figure><img src="${src}" alt="${alt}" />${caption}</figure>`;
    }
    
    // Handle code blocks
    if (block._type === 'code') {
      const code = block.code || '';
      const language = block.language || '';
      return `<pre><code class="language-${language}">${code}</code></pre>`;
    }
    
    return '';
  }).join('');
}

// Get unique categories from all articles
export function getUniqueCategories(articles: UnifiedArticle[]): string[] {
  const categorySet = new Set<string>();
  
  articles.forEach(article => {
    if (article.categories?.nodes) {
      article.categories.nodes.forEach(category => {
        categorySet.add(category.name);
      });
    }
  });
  
  return Array.from(categorySet).sort();
}

// Filter articles by category
export function filterArticlesByCategory(articles: UnifiedArticle[], categoryName: string): UnifiedArticle[] {
  return articles.filter(article => 
    article.categories?.nodes?.some(category => 
      category.name.toLowerCase() === categoryName.toLowerCase()
    )
  );
}

// Search articles by title or excerpt
export function searchArticles(articles: UnifiedArticle[], searchTerm: string): UnifiedArticle[] {
  const term = searchTerm.toLowerCase();
  
  return articles.filter(article => 
    article.title.toLowerCase().includes(term) ||
    (article.excerpt && article.excerpt.toLowerCase().includes(term))
  );
}
