/**
 * @jest-environment node
 */
import {
  RATING_COOKIE,
  RATING_COOKIE_MAX_AGE,
  formatPublicResult,
  isRecipeDocumentId,
  newRatingCookie,
  ratingCookieOptions,
  ratingVoterKey,
  readRatingCookieValue,
  wholeStarRating,
} from '../ratings'

describe('recipe rating rules', () => {
  it('names the cookie and keeps it for a year on the ratings API only', () => {
    expect(RATING_COOKIE).toBe('jvs_rating')
    expect(RATING_COOKIE_MAX_AGE).toBe(60 * 60 * 24 * 365)
    expect(ratingCookieOptions(true)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/api/recipes',
      maxAge: RATING_COOKIE_MAX_AGE,
    })
    expect(ratingCookieOptions(false).secure).toBe(false)
  })

  it('hashes the cookie with the recipe id so votes cannot be joined across recipes', () => {
    const first = ratingVoterKey('cookie-a', 'recipe-1')
    expect(first).toMatch(/^[a-f0-9]{64}$/)
    expect(first).toBe(ratingVoterKey('cookie-a', 'recipe-1'))
    expect(first).not.toBe(ratingVoterKey('cookie-b', 'recipe-1'))
    expect(first).not.toBe(ratingVoterKey('cookie-a', 'recipe-2'))
    expect(first).not.toContain('cookie-a')
    expect(first).not.toContain('recipe-1')
  })

  it('issues an opaque cookie and ignores values this site did not create', () => {
    const cookie = newRatingCookie()
    expect(cookie).toMatch(/^[A-Za-z0-9_-]{22,128}$/)
    expect(newRatingCookie()).not.toBe(cookie)
    expect(readRatingCookieValue(cookie)).toBe(cookie)
    expect(readRatingCookieValue('short')).toBeNull()
    expect(readRatingCookieValue('bad value')).toBeNull()
    expect(readRatingCookieValue(undefined)).toBeNull()
  })

  it('accepts only a whole star from 1 to 5', () => {
    expect(wholeStarRating(1)).toBe(1)
    expect(wholeStarRating(5)).toBe(5)
    expect(wholeStarRating(4.0)).toBe(4)
    for (const value of [0, 6, 1.5, '4', null, undefined, true, Number.NaN]) {
      expect(wholeStarRating(value)).toBeNull()
    }
  })

  it('formats the public result as text and leaves zero ratings unnamed as a score', () => {
    expect(formatPublicResult({ average: null, count: 0 })).toBe('No ratings yet')
    expect(formatPublicResult({ average: 4, count: 1 })).toBe('4.0 out of 5 · 1 rating')
    expect(formatPublicResult({ average: 3.5, count: 2 })).toBe('3.5 out of 5 · 2 ratings')
    expect(formatPublicResult({ average: 4.25, count: 12 })).toBe('4.3 out of 5 · 12 ratings')
  })

  it('accepts supported Sanity ids and rejects drafts and content releases', () => {
    expect(isRecipeDocumentId('d623ad58-c55e-4525-9b49-46552207aa31')).toBe(true)
    expect(isRecipeDocumentId('_latkes')).toBe(true)
    expect(isRecipeDocumentId('my.recipe')).toBe(true)
    expect(isRecipeDocumentId('drafts.d623ad58-c55e-4525-9b49-46552207aa31')).toBe(false)
    expect(isRecipeDocumentId('drafts.abc')).toBe(false)
    expect(isRecipeDocumentId('versions.summer.latkes')).toBe(false)
    expect(isRecipeDocumentId('../secret')).toBe(false)
    expect(isRecipeDocumentId('')).toBe(false)
    expect(isRecipeDocumentId('a'.repeat(129))).toBe(false)
  })
})
