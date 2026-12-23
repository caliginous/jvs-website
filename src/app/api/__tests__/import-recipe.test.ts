/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import { OPTIONS, POST } from '../import-recipe/route'
import { RecipeImportError, importRecipe } from '@/lib/recipes/importRecipe'

jest.mock('@/lib/recipes/importRecipe', () => {
  const actual = jest.requireActual('@/lib/recipes/importRecipe')
  return {
    ...actual,
    verifySanityEditor: jest.fn().mockResolvedValue(undefined),
    importRecipe: jest.fn(),
  }
})

const importRecipeMock = importRecipe as jest.MockedFunction<typeof importRecipe>

const studioOrigin = 'https://jvscontent.sanity.studio'

function request(method: string, body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest('https://jvs-vercel.vercel.app/api/import-recipe', {
    method,
    headers: {
      origin: studioOrigin,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

describe('/api/import-recipe', () => {
  beforeEach(() => {
    importRecipeMock.mockReset()
  })

  it('answers the studio preflight with CORS headers', async () => {
    const response = await OPTIONS(request('OPTIONS'))
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe(studioOrigin)
    expect(response.headers.get('access-control-allow-methods')).toContain('POST')
    expect(response.headers.get('access-control-allow-headers')).toMatch(/authorization/i)
    expect(response.headers.get('access-control-allow-headers')).toMatch(/content-type/i)
  })

  it('does not grant CORS to an unknown origin', async () => {
    const response = await OPTIONS(
      request('OPTIONS', undefined, { origin: 'https://evil.example' }),
    )
    expect(response.status).toBe(403)
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('imports pasted text from the current studio without a session token', async () => {
    importRecipeMock.mockResolvedValue({
      title: 'Vegan Chanukah latkes',
      ingredients: ['2 kg potatoes'],
      instructions: ['Fry until golden'],
    })

    const response = await POST(request('POST', { rawText: 'Vegan Chanukah latkes' }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.title).toBe('Vegan Chanukah latkes')
    expect(response.headers.get('access-control-allow-origin')).toBe(studioOrigin)
    expect(importRecipeMock).toHaveBeenCalledWith({
      rawText: 'Vegan Chanukah latkes',
      imageId: undefined,
      url: undefined,
      allowModel: false,
    })
  })

  it('requires a Sanity session before fetching a recipe URL', async () => {
    const response = await POST(request('POST', { url: 'https://example.com/latkes' }))
    const body = await response.json()
    expect(response.status).toBe(401)
    expect(body.message).toMatch(/sign in/i)
    expect(importRecipeMock).not.toHaveBeenCalled()
  })

  it('returns the recipe draft the studio can create', async () => {
    importRecipeMock.mockResolvedValue({
      title: 'Vegan Chanukah latkes',
      ingredients: ['2 kg potatoes'],
      instructions: ['Fry until golden'],
      preparationTime: 25,
      cookTime: 8,
    })

    const response = await POST(
      request(
        'POST',
        {
          rawText: 'Vegan Chanukah latkes',
          imageId: 'image-abc123-1200x800-png',
        },
        { authorization: 'Bearer studio-session-token' },
      ),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.title).toBe('Vegan Chanukah latkes')
    expect(response.headers.get('access-control-allow-origin')).toBe(studioOrigin)
    expect(importRecipeMock).toHaveBeenCalledWith({
      rawText: 'Vegan Chanukah latkes',
      imageId: 'image-abc123-1200x800-png',
      url: undefined,
      allowModel: true,
    })
  })

  it('returns the importer error message as JSON', async () => {
    importRecipeMock.mockRejectedValue(new RecipeImportError('Add at least one ingredient', 400))
    const response = await POST(
      request('POST', { rawText: 'no ingredients' }, { authorization: 'Bearer studio-session-token' }),
    )
    const body = await response.json()
    expect(response.status).toBe(400)
    expect(body.message).toBe('Add at least one ingredient')
  })
})
