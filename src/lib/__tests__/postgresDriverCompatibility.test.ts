/**
 * @jest-environment node
 */
const mockNeonQuery = jest.fn()
const mockNeonFactory = jest.fn(() => mockNeonQuery)

jest.mock('@neondatabase/serverless', () => {
  const actual = jest.requireActual('@neondatabase/serverless')
  return {
    ...actual,
    neon: (...args: unknown[]) => mockNeonFactory(...args),
  }
})

import { resetPreviewPoolCacheForTests } from '@/lib/postgresClient'
import { DatabaseUnavailableError, readRecipeRating, writeRecipeRating } from '@/lib/recipes/ratingStore'
import { GET as getArticleBySlug } from '@/app/api/articles/[slug]/route'

const ENV_KEYS = [
  'VERCEL',
  'VERCEL_ENV',
  'NEXT_PUBLIC_VERCEL_ENV',
  'JVS_BUILD_VERCEL_ENV',
  'JVS_BUILD_IS_HOSTED',
  'POSTGRES_URL',
  'DATABASE_URL',
  'PREVIEW_DATABASE_URL',
  'PREVIEW_ALLOWED_DATABASE_HOSTS',
] as const

describe('real @vercel/postgres driver compatibility in preview (P010A-03)', () => {
  const saved: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key]
      delete process.env[key]
    }
    resetPreviewPoolCacheForTests()
    mockNeonQuery.mockReset()
    mockNeonFactory.mockClear()
    process.env.VERCEL_ENV = 'preview'
    process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview'
    process.env.POSTGRES_URL =
      'postgresql://prod:pw@ep-prod-123-pooler.eu-west-2.aws.neon.tech/jvs_prod?sslmode=require'
    process.env.PREVIEW_ALLOWED_DATABASE_HOSTS = 'ep-prev-999-pooler.eu-west-2.aws.neon.tech'
  })

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    resetPreviewPoolCacheForTests()
  })

  it('preserves pool receiver for rating reads and article reads with real VercelPool.sql', async () => {
    const previewUrl =
      'postgresql://prev:pw@ep-prev-999-pooler.eu-west-2.aws.neon.tech/jvs_prev?sslmode=require'
    process.env.PREVIEW_DATABASE_URL = previewUrl

    mockNeonQuery.mockResolvedValueOnce({
      rows: [{ count: 3, average: 4.5, mine: 5 }],
    })
    const summary = await readRecipeRating('recipe-1', 'voter-1')
    expect(summary).toEqual({ average: 4.5, count: 3, mine: 5 })
    expect(mockNeonFactory).toHaveBeenCalledWith(previewUrl, { fullResults: true })

    mockNeonQuery.mockResolvedValueOnce({
      rows: [{ id: 1, title: 'Preview Article', slug: 'preview-article' }],
    })
    const res = await getArticleBySlug(new Request('https://preview.example/api/articles/preview-article'), {
      params: { slug: 'preview-article' },
    })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ slug: 'preview-article' })
    expect(mockNeonFactory).toHaveBeenCalledTimes(2)
    expect(
      mockNeonFactory.mock.calls.every((call) => call[0] === previewUrl),
    ).toBe(true)
  })

  it('fails safely before invoking Neon transport when preview URL is non-pooled or disallowed', async () => {
    process.env.PREVIEW_DATABASE_URL =
      'postgresql://prev:pw@ep-prev-999.eu-west-2.aws.neon.tech/jvs_prev?sslmode=require'

    await expect(readRecipeRating('recipe-1', 'voter-1')).rejects.toBeInstanceOf(
      DatabaseUnavailableError,
    )
    await expect(writeRecipeRating('recipe-1', 'voter-1', 4)).rejects.toBeInstanceOf(
      DatabaseUnavailableError,
    )
    const res = await getArticleBySlug(new Request('https://preview.example/api/articles/x'), {
      params: { slug: 'x' },
    })
    expect(res.status).toBe(503)
    expect(mockNeonFactory).not.toHaveBeenCalled()
    expect(mockNeonQuery).not.toHaveBeenCalled()
  })
})
