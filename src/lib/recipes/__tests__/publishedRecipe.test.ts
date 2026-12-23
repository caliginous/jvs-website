/**
 * @jest-environment node
 */
jest.mock('@sanity/client', () => ({
  createClient: jest.fn(),
}))

import { createClient } from '@sanity/client'
import { RecipeCatalogueError, getPublishedRecipeById } from '../publishedRecipe'

const createSanityClient = createClient as jest.Mock

describe('published recipe lookup', () => {
  const fetch = jest.fn()

  beforeEach(() => {
    fetch.mockReset()
    createSanityClient.mockReset()
    createSanityClient.mockReturnValue({ fetch })
    process.env.SANITY_PROJECT_ID = 'project'
    process.env.SANITY_DATASET = 'production'
  })

  it('loads a published recipe by exact id and type', async () => {
    fetch.mockResolvedValue({ _id: 'recipe-1' })

    await expect(getPublishedRecipeById('recipe-1')).resolves.toBe('recipe-1')

    expect(createSanityClient).toHaveBeenCalledWith(
      expect.objectContaining({
        perspective: 'published',
        useCdn: false,
      }),
    )
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('_id == $id'),
      { id: 'recipe-1' },
    )
    const query = String(fetch.mock.calls[0][0])
    expect(query).toContain('_type == "recipe"')
  })

  it('returns null when the id is not a published recipe', async () => {
    fetch.mockResolvedValue(null)
    await expect(getPublishedRecipeById('missing')).resolves.toBeNull()
  })

  it('raises a catalogue error when Sanity fails, instead of treating it as missing', async () => {
    fetch.mockRejectedValue(new Error('sanity down'))
    await expect(getPublishedRecipeById('recipe-1')).rejects.toBeInstanceOf(RecipeCatalogueError)
  })

  it('raises a catalogue error when the Sanity project is not configured', async () => {
    delete process.env.SANITY_PROJECT_ID
    await expect(getPublishedRecipeById('recipe-1')).rejects.toBeInstanceOf(RecipeCatalogueError)
    expect(createSanityClient).not.toHaveBeenCalled()
  })
})
