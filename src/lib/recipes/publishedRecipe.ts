import { createClient } from '@sanity/client'

export class RecipeCatalogueError extends Error {
  constructor() {
    super('Recipe catalogue unavailable')
    this.name = 'RecipeCatalogueError'
  }
}

export async function getPublishedRecipeById(id: string): Promise<string | null> {
  const projectId = process.env.SANITY_PROJECT_ID
  const dataset = process.env.SANITY_DATASET || 'production'
  if (!projectId) throw new RecipeCatalogueError()

  const client = createClient({
    projectId,
    dataset,
    apiVersion: '2024-01-01',
    useCdn: false,
    perspective: 'published',
    token: process.env.SANITY_API_TOKEN || undefined,
  })

  try {
    const recipe = await client.fetch<{ _id?: string } | null>(
      `*[_id == $id && _type == "recipe"][0]{ _id }`,
      { id },
    )
    if (!recipe?._id || recipe._id !== id) return null
    return recipe._id
  } catch (error) {
    if (error instanceof RecipeCatalogueError) throw error
    throw new RecipeCatalogueError()
  }
}
