import React from 'react'
import { render, screen } from '@testing-library/react'
import { createClient } from '@sanity/client'
import RecipePage from '../page'

jest.mock('next/cache', () => ({
  unstable_cache: (fn: unknown) => fn,
}))

jest.mock('@sanity/client', () => ({
  createClient: jest.fn(),
}))

jest.mock('@/components/Navbar', () => () => null)
jest.mock('@/components/Footer', () => () => null)
jest.mock('../RecipeActionButtons', () => () => null)
jest.mock('../RecipeRating', () => ({
  __esModule: true,
  default: ({ recipeId }: { recipeId: string }) => <p>Rating target {recipeId}</p>,
}))

const createSanityClient = createClient as jest.Mock

describe('published recipe page', () => {
  beforeEach(() => {
    process.env.SANITY_PROJECT_ID = 'project'
    process.env.SANITY_DATASET = 'production'
    createSanityClient.mockReset()
    createSanityClient.mockImplementation((config: { perspective?: string }) => ({
      fetch: async () =>
        config.perspective === 'published'
          ? {
              _id: 'recipe-published',
              _type: 'recipe',
              title: 'Published latkes',
              slug: { current: 'vegan-chanukah-latkes' },
              ingredients: ['Published potato'],
              instructions: ['Fry the published latkes'],
              _createdAt: '2026-01-01T00:00:00Z',
              _updatedAt: '2026-01-01T00:00:00Z',
            }
          : {
              _id: 'drafts.recipe-published',
              _type: 'recipe',
              title: 'Draft latkes',
              slug: { current: 'vegan-chanukah-latkes' },
              ingredients: ['Draft potato'],
              instructions: ['Fry the draft latkes'],
              _createdAt: '2026-01-02T00:00:00Z',
              _updatedAt: '2026-01-02T00:00:00Z',
            },
    }))
  })

  it('renders the published recipe when a same-slug draft also exists', async () => {
    const page = await RecipePage({ params: Promise.resolve({ slug: 'vegan-chanukah-latkes' }) })
    render(page)

    expect(screen.getByRole('heading', { name: 'Published latkes' })).toBeInTheDocument()
    expect(screen.getByText('Published potato')).toBeInTheDocument()
    expect(screen.getByText('Fry the published latkes')).toBeInTheDocument()
    expect(screen.getByText('Rating target recipe-published')).toBeInTheDocument()
    expect(screen.queryByText('Draft latkes')).not.toBeInTheDocument()
    expect(screen.queryByText('Rating target drafts.recipe-published')).not.toBeInTheDocument()
    expect(createSanityClient).toHaveBeenCalledWith(expect.objectContaining({ perspective: 'published' }))
  })
})
