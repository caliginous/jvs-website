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

import { Client } from '@neondatabase/serverless'
import { getResolvedDatabaseUrl } from '@/lib/envPolicy'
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
  'PGHOST',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
  'PGPORT',
  'PREVIEW_DATABASE_URL',
  'PREVIEW_ALLOWED_DATABASE_HOSTS',
] as const

describe('real @vercel/postgres driver compatibility and effective config isolation (P010A-01 / P010A-03)', () => {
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
    process.env.PGUSER = 'ambient_prod_user'
    process.env.PGPASSWORD = 'ambient_prod_password'
    process.env.PGDATABASE = 'ambient_prod_db'
    process.env.PGPORT = '5433'
    process.env.PREVIEW_ALLOWED_DATABASE_HOSTS = 'ep-prev-999-pooler.eu-west-2.aws.neon.tech'
  })

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    resetPreviewPoolCacheForTests()
  })

  it('preserves pool receiver for rating reads and article reads with canonical self-contained preview URL', async () => {
    const rawPreviewUrl =
      'postgresql://prev:synth_pw@ep-prev-999-pooler.eu-west-2.aws.neon.tech/jvs_prev?sslmode=require'
    const canonicalPreviewUrl =
      'postgresql://prev:synth_pw@ep-prev-999-pooler.eu-west-2.aws.neon.tech:5432/jvs_prev?sslmode=require'
    process.env.PREVIEW_DATABASE_URL = rawPreviewUrl

    mockNeonQuery.mockResolvedValueOnce({
      rows: [{ count: 3, average: 4.5, mine: 5 }],
    })
    const summary = await readRecipeRating('recipe-1', 'voter-1')
    expect(summary).toEqual({ average: 4.5, count: 3, mine: 5 })
    expect(mockNeonFactory).toHaveBeenCalledWith(canonicalPreviewUrl, { fullResults: true })

    mockNeonQuery.mockResolvedValueOnce({
      rows: [{ id: 1, title: 'Preview Article', slug: 'preview-article' }],
    })
    const res = await getArticleBySlug(new Request('https://preview.example/api/articles/preview-article'), {
      params: { slug: 'preview-article' },
    })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ slug: 'preview-article' })
    expect(mockNeonFactory).toHaveBeenCalledTimes(2)
    expect(mockNeonFactory.mock.calls.every((call) => call[0] === canonicalPreviewUrl)).toBe(true)
  })

  it('resolves exact isolated endpoint and credentials in the underlying driver parser without inheriting ambient PG* env vars', () => {
    process.env.PREVIEW_DATABASE_URL =
      'postgresql://prev_u:prev_p@ep-prev-999-pooler.eu-west-2.aws.neon.tech/jvs_prev?connect_timeout=10&sslmode=verify-full'

    const resolved = getResolvedDatabaseUrl()
    expect(resolved.allowed).toBe(true)
    if (!resolved.allowed || resolved.source !== 'preview') {
      throw new Error('Expected preview config to be allowed')
    }

    // Construct the underlying driver Client without connecting to inspect its effective parsed fields.
    const client = new Client({
      connectionString: resolved.poolConfig.connectionString,
      host: resolved.poolConfig.host,
      port: resolved.poolConfig.port,
      database: resolved.poolConfig.database,
      user: resolved.poolConfig.user,
      password: resolved.poolConfig.password,
    })

    expect(client.host).toBe('ep-prev-999-pooler.eu-west-2.aws.neon.tech')
    expect(client.port).toBe(5432)
    expect(client.database).toBe('jvs_prev')
    expect(client.user).toBe('prev_u')
    expect(client.password).toBe('prev_p')
  })

  it('fails safely before invoking Neon transport for query overrides, missing credentials, or non-pooled URLs', async () => {
    const rejectedUrls = [
      // Direct non-pooled endpoint
      'postgresql://prev:pw@ep-prev-999.eu-west-2.aws.neon.tech/jvs_prev?sslmode=require',
      // Contradictory host override in query params
      'postgresql://prev:pw@ep-prev-999-pooler.eu-west-2.aws.neon.tech/jvs_prev?sslmode=require&host=ep-prod-123-pooler.eu-west-2.aws.neon.tech',
      // Missing credentials (would otherwise inherit PGUSER/PGPASSWORD)
      'postgresql://ep-prev-999-pooler.eu-west-2.aws.neon.tech/jvs_prev?sslmode=require',
      // Missing password (would otherwise inherit PGPASSWORD)
      'postgresql://prev@ep-prev-999-pooler.eu-west-2.aws.neon.tech/jvs_prev?sslmode=require',
    ]

    for (const candidate of rejectedUrls) {
      process.env.PREVIEW_DATABASE_URL = candidate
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
    }

    expect(mockNeonFactory).not.toHaveBeenCalled()
    expect(mockNeonQuery).not.toHaveBeenCalled()
  })
})
