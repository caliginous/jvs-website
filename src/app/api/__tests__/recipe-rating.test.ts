/**
 * @jest-environment node
 */
jest.mock('@/lib/recipes/publishedRecipe', () => {
  class RecipeCatalogueError extends Error {
    constructor() {
      super('Recipe catalogue unavailable')
      this.name = 'RecipeCatalogueError'
    }
  }
  return {
    RecipeCatalogueError,
    getPublishedRecipeById: jest.fn(),
  }
})

jest.mock('@/lib/recipes/ratingStore', () => ({
  readRecipeRating: jest.fn(),
  writeRecipeRating: jest.fn(),
}))

jest.mock('@/lib/turnstile', () => ({
  verifyTurnstile: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { GET, POST } from '../recipes/[id]/rating/route'
import { RecipeCatalogueError, getPublishedRecipeById } from '@/lib/recipes/publishedRecipe'
import { readRecipeRating, writeRecipeRating } from '@/lib/recipes/ratingStore'
import { verifyTurnstile } from '@/lib/turnstile'
import { ratingVoterKey } from '@/lib/recipes/ratings'

const published = getPublishedRecipeById as jest.Mock
const readRating = readRecipeRating as jest.Mock
const writeRating = writeRecipeRating as jest.Mock
const turnstile = verifyTurnstile as jest.Mock

const recipeId = 'd623ad58-c55e-4525-9b49-46552207aa31'

function context(id: string) {
  return { params: Promise.resolve({ id }) }
}

function getRequest(id: string, cookie?: string) {
  return new NextRequest(`https://www.jvs.org.uk/api/recipes/${id}/rating`, {
    headers: cookie ? { cookie: `jvs_rating=${cookie}` } : {},
  })
}

function postRequest(id: string, body: unknown, cookie?: string) {
  return new NextRequest(`https://www.jvs.org.uk/api/recipes/${id}/rating`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie: `jvs_rating=${cookie}` } : {}),
    },
    body: JSON.stringify(body),
  })
}

describe('/api/recipes/[id]/rating', () => {
  beforeEach(() => {
    published.mockReset()
    readRating.mockReset()
    writeRating.mockReset()
    turnstile.mockReset()
    published.mockResolvedValue(recipeId)
    readRating.mockResolvedValue({ average: null, count: 0, mine: null })
    writeRating.mockResolvedValue({ average: 4, count: 1, mine: 4 })
    turnstile.mockResolvedValue('ok')
  })

  it('returns the public average, the count, and this browser vote', async () => {
    const cookie = 'a'.repeat(32)
    readRating.mockResolvedValue({ average: 3.5, count: 2, mine: 2 })

    const response = await GET(getRequest(recipeId, cookie), context(recipeId))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(body).toEqual({ average: 3.5, count: 2, mine: 2 })
    expect(readRating).toHaveBeenCalledWith(recipeId, ratingVoterKey(cookie, recipeId))
  })

  it('does not set a cookie when a visitor only reads the rating', async () => {
    const response = await GET(getRequest(recipeId), context(recipeId))
    const body = await response.json()

    expect(body).toEqual({ average: null, count: 0, mine: null })
    expect(readRating).toHaveBeenCalledWith(recipeId, null)
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it('checks the star is a whole number before Turnstile or the catalogue', async () => {
    const response = await POST(postRequest(recipeId, { rating: 4.5, turnstileToken: 'token' }), context(recipeId))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body.error).toMatch(/1 to 5/i)
    expect(published).not.toHaveBeenCalled()
    expect(turnstile).not.toHaveBeenCalled()
    expect(writeRating).not.toHaveBeenCalled()
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it('requires a Turnstile token before writing', async () => {
    const response = await POST(postRequest(recipeId, { rating: 4 }), context(recipeId))

    expect(response.status).toBe(400)
    expect(turnstile).not.toHaveBeenCalled()
    expect(writeRating).not.toHaveBeenCalled()
  })

  it('returns 404 for a draft, unknown, or unpublished recipe and does not write', async () => {
    published.mockResolvedValue(null)
    const draft = await POST(
      postRequest('drafts.d623ad58-c55e-4525-9b49-46552207aa31', { rating: 4, turnstileToken: 'token' }),
      context('drafts.d623ad58-c55e-4525-9b49-46552207aa31'),
    )
    expect(draft.status).toBe(404)
    expect(published).not.toHaveBeenCalled()

    const missing = await POST(
      postRequest(recipeId, { rating: 4, turnstileToken: 'token' }),
      context(recipeId),
    )
    expect(missing.status).toBe(404)
    expect(turnstile).not.toHaveBeenCalled()
    expect(writeRating).not.toHaveBeenCalled()

    const read = await GET(getRequest(recipeId), context(recipeId))
    expect(read.status).toBe(404)
    expect(readRating).not.toHaveBeenCalled()
  })

  it('returns 503 when Sanity cannot confirm the recipe', async () => {
    published.mockRejectedValue(new RecipeCatalogueError())
    const response = await GET(getRequest(recipeId), context(recipeId))
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(readRating).not.toHaveBeenCalled()
  })

  it('asks Sanity about a custom document id', async () => {
    published.mockResolvedValue('_latkes')
    const response = await POST(
      postRequest('_latkes', { rating: 4, turnstileToken: 'token' }),
      context('_latkes'),
    )
    expect(response.status).toBe(200)
    expect(published).toHaveBeenCalledWith('_latkes')

    published.mockClear()
    published.mockResolvedValue('my.recipe')
    const dotted = await POST(
      postRequest('my.recipe', { rating: 4, turnstileToken: 'token' }),
      context('my.recipe'),
    )
    expect(dotted.status).toBe(200)
    expect(published).toHaveBeenCalledWith('my.recipe')
  })

  it('returns 404 for a content-release id without asking Sanity', async () => {
    const response = await POST(
      postRequest('versions.summer.latkes', { rating: 4, turnstileToken: 'token' }),
      context('versions.summer.latkes'),
    )
    expect(response.status).toBe(404)
    expect(published).not.toHaveBeenCalled()
    expect(writeRating).not.toHaveBeenCalled()
  })

  it('returns 503 when Turnstile cannot complete the check', async () => {
    turnstile.mockResolvedValue('unavailable')
    const response = await POST(
      postRequest(recipeId, { rating: 4, turnstileToken: 'token' }),
      context(recipeId),
    )
    expect(response.status).toBe(503)
    expect(writeRating).not.toHaveBeenCalled()
  })

  it('returns 500 when Turnstile credentials are rejected', async () => {
    turnstile.mockResolvedValue('misconfigured')
    const response = await POST(
      postRequest(recipeId, { rating: 4, turnstileToken: 'token' }),
      context(recipeId),
    )
    expect(response.status).toBe(500)
    expect(writeRating).not.toHaveBeenCalled()
  })

  it('rejects a failed Turnstile check before writing', async () => {
    turnstile.mockResolvedValue('rejected')
    const response = await POST(
      postRequest(recipeId, { rating: 4, turnstileToken: 'token' }),
      context(recipeId),
    )
    expect(response.status).toBe(400)
    expect(writeRating).not.toHaveBeenCalled()
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it('saves a first vote and sets the ratings cookie', async () => {
    writeRating.mockResolvedValue({ average: 4, count: 1, mine: 4 })
    const response = await POST(
      postRequest(recipeId, { rating: 4, turnstileToken: 'fresh-token' }),
      context(recipeId),
    )
    const body = await response.json()
    const cookie = response.headers.get('set-cookie') ?? ''
    const value = cookie.match(/jvs_rating=([^;]+)/)?.[1]

    expect(response.status).toBe(200)
    expect(body).toEqual({ average: 4, count: 1, mine: 4 })
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(turnstile).toHaveBeenCalledWith('fresh-token')
    expect(value).toMatch(/^[A-Za-z0-9_-]{22,128}$/)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/Path=\/api\/recipes/i)
    expect(cookie).toMatch(/SameSite=Lax/i)
    expect(cookie).toMatch(/Max-Age=31536000/i)
    expect(writeRating).toHaveBeenCalledWith(recipeId, ratingVoterKey(value as string, recipeId), 4)
    expect(JSON.stringify(body)).not.toContain(value as string)
  })

  it('updates the same browser vote without replacing the cookie', async () => {
    const cookie = 'b'.repeat(32)
    writeRating.mockResolvedValue({ average: 3.5, count: 2, mine: 2 })

    const response = await POST(
      postRequest(recipeId, { rating: 2, turnstileToken: 'token' }, cookie),
      context(recipeId),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ average: 3.5, count: 2, mine: 2 })
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(writeRating).toHaveBeenCalledWith(recipeId, ratingVoterKey(cookie, recipeId), 2)
  })

  it('returns 503 and sets no cookie when the database write fails', async () => {
    writeRating.mockRejectedValue(new Error('postgres down'))
    const response = await POST(
      postRequest(recipeId, { rating: 4, turnstileToken: 'token' }),
      context(recipeId),
    )
    expect(response.status).toBe(503)
    expect(response.headers.get('set-cookie')).toBeNull()
  })
})
