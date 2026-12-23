import { NextRequest, NextResponse } from 'next/server'
import { getPublishedRecipeById, RecipeCatalogueError } from '@/lib/recipes/publishedRecipe'
import { RatingSummary } from '@/lib/recipes/ratingDisplay'
import { readRecipeRating, writeRecipeRating } from '@/lib/recipes/ratingStore'
import {
  isRecipeDocumentId,
  newRatingCookie,
  RATING_COOKIE,
  ratingCookieOptions,
  ratingVoterKey,
  readRatingCookieValue,
  wholeStarRating,
} from '@/lib/recipes/ratings'
import { verifyTurnstile } from '@/lib/turnstile'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ id: string }> }

function ratingJson(body: RatingSummary | { error: string }, status = 200) {
  const response = NextResponse.json(body, { status })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

function voterFrom(request: NextRequest, recipeId: string): { cookie: string | null; voterKey: string | null } {
  const cookie = readRatingCookieValue(request.cookies.get(RATING_COOKIE)?.value)
  return { cookie, voterKey: cookie ? ratingVoterKey(cookie, recipeId) : null }
}

async function publishedRecipeResponse(id: string) {
  if (!isRecipeDocumentId(id)) return ratingJson({ error: 'Recipe not found' }, 404)
  try {
    const publishedId = await getPublishedRecipeById(id)
    if (!publishedId) return ratingJson({ error: 'Recipe not found' }, 404)
    return null
  } catch (error) {
    if (!(error instanceof RecipeCatalogueError)) {
      console.error('Recipe rating catalogue check failed')
    }
    return ratingJson({ error: 'Ratings unavailable' }, 503)
  }
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { id } = await context.params
  const unavailable = await publishedRecipeResponse(id)
  if (unavailable) return unavailable

  try {
    const { voterKey } = voterFrom(request, id)
    const summary = await readRecipeRating(id, voterKey)
    return ratingJson(summary)
  } catch (error) {
    console.error('Recipe rating read failed', error instanceof Error ? error.name : 'unknown')
    return ratingJson({ error: 'Ratings unavailable' }, 503)
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params
  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    return ratingJson({ error: 'Request body must be JSON' }, 400)
  }

  const rating = wholeStarRating(
    payload && typeof payload === 'object' ? (payload as { rating?: unknown }).rating : undefined,
  )
  if (rating == null) return ratingJson({ error: 'Choose a whole star from 1 to 5.' }, 400)

  const unavailable = await publishedRecipeResponse(id)
  if (unavailable) return unavailable

  const token =
    payload && typeof payload === 'object' ? (payload as { turnstileToken?: unknown }).turnstileToken : undefined
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    return ratingJson({ error: 'Please complete the security verification' }, 400)
  }

  const verdict = await verifyTurnstile(token)
  if (verdict === 'misconfigured') return ratingJson({ error: 'Server misconfigured' }, 500)
  if (verdict === 'unavailable') return ratingJson({ error: 'Ratings unavailable' }, 503)
  if (verdict !== 'ok') {
    return ratingJson({ error: 'Security verification failed. Please try again.' }, 400)
  }

  const { cookie: existing } = voterFrom(request, id)
  // Set the cookie only after the write succeeds. A lost response can leave this
  // first row unreachable from the browser. That race is accepted.
  const cookie = existing ?? newRatingCookie()

  try {
    const summary = await writeRecipeRating(id, ratingVoterKey(cookie, id), rating)
    const response = ratingJson(summary)
    if (!existing) {
      response.cookies.set(RATING_COOKIE, cookie, ratingCookieOptions(process.env.NODE_ENV === 'production'))
    }
    return response
  } catch (error) {
    console.error('Recipe rating write failed', error instanceof Error ? error.name : 'unknown')
    return ratingJson({ error: 'Ratings unavailable' }, 503)
  }
}
