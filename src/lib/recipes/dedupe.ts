import type { SanityRecipe } from './clients/sanity';

// Unified recipe interface backed by Sanity CMS (retains optional historical wpRef)
export interface UnifiedRecipe {
  id: string;
  title: string;
  slug: string;
  content: string;
  ingredients: string[];
  instructions: string[];
  servings?: number;
  preparationTime?: number;
  cookTime?: number;
  difficulty?: string;
  categories?: string[];
  tags?: string[];
  featuredImage?: string;
  source: 'sanity';
  wpRef?: string; // Historical WordPress migration reference ID
  createdAt: string;
  updatedAt: string;
}

// Convert Sanity recipe to unified format
export function normalizeSanityRecipe(sanityRecipe: SanityRecipe): UnifiedRecipe {
  const projectId = process.env.SANITY_PROJECT_ID;
  const dataset = process.env.SANITY_DATASET || 'production';
  const featuredImageAsset = sanityRecipe.featuredImage?.asset as
    | { url?: string; _ref?: string }
    | undefined;
  const assetUrl = featuredImageAsset?.url;
  const assetRef = featuredImageAsset?._ref;
  let cdnUrl: string | undefined;
  if (assetRef && projectId && dataset) {
    // assetRef format: image-<id>-<dims>-<format>
    const file = assetRef
      .replace('image-', '')
      .replace('-jpg', '.jpg')
      .replace('-png', '.png')
      .replace('-webp', '.webp');
    cdnUrl = `https://cdn.sanity.io/images/${projectId}/${dataset}/${file}`;
  }
  const finalImage = sanityRecipe.externalImageUrl || assetUrl || cdnUrl;
  return {
    id: sanityRecipe._id,
    title: sanityRecipe.title,
    slug: sanityRecipe.slug.current,
    content: sanityRecipe.content ? JSON.stringify(sanityRecipe.content) : '',
    ingredients: sanityRecipe.ingredients || [],
    instructions: sanityRecipe.instructions || [],
    servings: sanityRecipe.servings,
    preparationTime: sanityRecipe.preparationTime,
    cookTime: sanityRecipe.cookTime,
    difficulty: sanityRecipe.difficulty,
    categories: sanityRecipe.categories || [],
    tags: sanityRecipe.tags || [],
    featuredImage: finalImage,
    source: 'sanity',
    wpRef: sanityRecipe.wpRef,
    createdAt: sanityRecipe.publishedAt || sanityRecipe._createdAt,
    updatedAt: sanityRecipe._updatedAt,
  };
}

// Check if a recipe exists in Sanity by slug
export function findSanityRecipeBySlug(
  sanityRecipes: SanityRecipe[],
  slug: string,
): SanityRecipe | null {
  return sanityRecipes.find((recipe) => recipe.slug.current === slug) || null;
}

// Check if a recipe exists in Sanity by historical WordPress reference
export function findSanityRecipeByWpRef(
  sanityRecipes: SanityRecipe[],
  wpRef: string,
): SanityRecipe | null {
  return sanityRecipes.find((recipe) => recipe.wpRef === wpRef) || null;
}
