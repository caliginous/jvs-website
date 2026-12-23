import { createHash, randomBytes } from 'crypto'
import { formatPublicResult } from './ratingDisplay'

export { formatPublicResult }

export const RATING_COOKIE = 'jvs_rating'
export const RATING_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

const COOKIE_PATTERN = /^[A-Za-z0-9_-]{22,128}$/
const RECIPE_ID_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/

export function ratingCookieOptions(secure: boolean) {
  return {
    httpOnly: true as const,
    secure,
    sameSite: 'lax' as const,
    path: '/api/recipes',
    maxAge: RATING_COOKIE_MAX_AGE,
  }
}

/** One-way key for a single recipe. The same cookie produces a different key on every recipe. */
export function ratingVoterKey(cookieValue: string, recipeId: string): string {
  return createHash('sha256').update(cookieValue).update('\0').update(recipeId).digest('hex')
}

export function newRatingCookie(): string {
  return randomBytes(32).toString('base64url')
}

export function readRatingCookieValue(value: string | undefined): string | null {
  if (!value || !COOKIE_PATTERN.test(value)) return null
  return value
}

export function wholeStarRating(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) return null
  return value
}

export function isRecipeDocumentId(id: string): boolean {
  if (!RECIPE_ID_PATTERN.test(id)) return false
  if (id.startsWith('drafts.') || id.startsWith('versions.')) return false
  return true
}
