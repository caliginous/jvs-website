/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'

const mockDefaultSql = jest.fn()
const mockDefaultConnect = jest.fn()
const mockPoolSql = jest.fn()
const mockPoolConnect = jest.fn()
const mockPoolInstance = {
  connectionString: 'pool-receiver-check',
  sql: function (this: unknown, ...args: unknown[]) {
    if (this !== mockPoolInstance) {
      throw new TypeError("Cannot read properties of undefined (reading 'connectionString')")
    }
    return mockPoolSql(...args)
  },
  connect: function (this: unknown, ...args: unknown[]) {
    if (this !== mockPoolInstance) {
      throw new TypeError('Pool receiver lost on connect()')
    }
    return mockPoolConnect(...args)
  },
}
const mockCreatePool = jest.fn(() => mockPoolInstance)

jest.mock('@vercel/postgres', () => ({
  sql: (...args: unknown[]) => mockDefaultSql(...args),
  db: { connect: (...args: unknown[]) => mockDefaultConnect(...args) },
  createPool: (...args: unknown[]) => mockCreatePool(...args),
}))

const mockOpenAiCreate = jest.fn()
jest.mock('openai', () => {
  return jest.fn().mockImplementation(() => ({
    chat: { completions: { create: (...args: unknown[]) => mockOpenAiCreate(...args) } },
  }))
})

const mockSanityCreate = jest.fn()
const mockSanityPatch = jest.fn()
const mockSanityDelete = jest.fn()
jest.mock('@sanity/client', () => ({
  createClient: () => ({
    create: (...args: unknown[]) => mockSanityCreate(...args),
    patch: (...args: unknown[]) => mockSanityPatch(...args),
    delete: (...args: unknown[]) => mockSanityDelete(...args),
    fetch: jest.fn().mockResolvedValue([]),
  }),
}))

jest.mock('node:dns/promises', () => ({
  lookup: jest.fn(),
}))

const mockRevalidatePath = jest.fn()
const mockRevalidateTag = jest.fn()

jest.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
  revalidateTag: (...args: unknown[]) => mockRevalidateTag(...args),
  unstable_cache: (fn: unknown) => fn,
}))

import { lookup } from 'node:dns/promises'
import { resetPreviewPoolCacheForTests } from '@/lib/postgresClient'
import { DatabaseUnavailableError, readRecipeRating, writeRecipeRating } from '@/lib/recipes/ratingStore'
import { GET as getArticleBySlug } from '@/app/api/articles/[slug]/route'
import { POST as postContact } from '@/app/api/contact/route'
import { POST as postContactZoe } from '@/app/api/contact-zoe/route'
import { POST as postVenueHire } from '@/app/api/venue-hire/route'
import { POST as postNewsletter } from '@/app/api/newsletter/route'
import { POST as postTicketPurchase } from '@/app/api/newsletter/ticket-purchase/route'
import { POST as postRevalidateArticles } from '@/app/api/revalidate-articles/route'
import { POST as postRevalidateEvents } from '@/app/api/revalidate-events/route'
import { POST as postRevalidateRecipes } from '@/app/api/revalidate-recipes/route'
import { POST as postRevalidateMagazines } from '@/app/api/revalidate-magazines/route'
import { POST as postRevalidateStatic } from '@/app/api/revalidate-static/route'
import { importRecipe } from '@/lib/recipes/importRecipe'
import {
  createSanityRecipe,
  deleteSanityRecipe,
  updateSanityRecipe,
} from '@/lib/recipes/clients/sanity'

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
  'MAILGUN_API_KEY',
  'MAILCHIMP_API_KEY',
  'MAILCHIMP_SERVER_PREFIX',
  'OPENAI_API_KEY',
  'SANITY_PROJECT_ID',
  'SANITY_DATASET',
  'SANITY_API_TOKEN',
  'TURNSTILE_SECRET_KEY',
  'PREVIEW_TURNSTILE_SECRET_KEY',
  'REVALIDATION_SECRET',
  'REVALIDATE_ARTICLES_SECRET',
  'REVALIDATE_RECIPES_SECRET',
  'REVALIDATE_MAGAZINES_SECRET',
  'REVALIDATE_STATIC_SECRET',
] as const

describe('API & store preview isolation (zero unintended provider/DB invocations)', () => {
  const saved: Record<string, string | undefined> = {}
  const origFetch = global.fetch

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key]
      delete process.env[key]
    }
    process.env.VERCEL_ENV = 'preview'
    process.env.POSTGRES_URL =
      'postgresql://prod-user:pw@ep-prod-123-pooler.eu-west-2.aws.neon.tech/jvs_prod?sslmode=require'
    process.env.DATABASE_URL = process.env.POSTGRES_URL
    process.env.MAILGUN_API_KEY = 'prod-mg-synthetic'
    process.env.MAILCHIMP_API_KEY = 'prod-mc-synthetic'
    process.env.MAILCHIMP_SERVER_PREFIX = 'us4'
    process.env.OPENAI_API_KEY = 'prod-openai-synthetic'
    process.env.SANITY_PROJECT_ID = 'lyq4b3pa'
    process.env.SANITY_DATASET = 'production'
    process.env.SANITY_API_TOKEN = 'prod-sanity-synthetic'
    process.env.TURNSTILE_SECRET_KEY = 'prod-ts-synthetic'
    process.env.REVALIDATION_SECRET = 'prod-reval-synthetic'
    process.env.REVALIDATE_ARTICLES_SECRET = 'prod-articles-reval-synthetic'
    process.env.REVALIDATE_RECIPES_SECRET = 'prod-recipes-reval-synthetic'
    process.env.REVALIDATE_MAGAZINES_SECRET = 'prod-mag-reval-synthetic'
    process.env.REVALIDATE_STATIC_SECRET = 'prod-static-reval-synthetic'

    resetPreviewPoolCacheForTests()
    mockRevalidatePath.mockReset()
    mockRevalidateTag.mockReset()
    mockDefaultSql.mockReset()
    mockDefaultConnect.mockReset()
    mockPoolSql.mockReset()
    mockPoolConnect.mockReset()
    mockCreatePool.mockClear()
    mockOpenAiCreate.mockReset()
    mockSanityCreate.mockReset()
    mockSanityPatch.mockReset()
    mockSanityDelete.mockReset()
    global.fetch = jest.fn()
  })

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    global.fetch = origFetch
  })

  it('blocks recipe rating reads/writes before any database connection when preview DB is absent', async () => {
    await expect(readRecipeRating('recipe-1', 'voter-1')).rejects.toBeInstanceOf(
      DatabaseUnavailableError,
    )
    await expect(writeRecipeRating('recipe-1', 'voter-1', 5)).rejects.toBeInstanceOf(
      DatabaseUnavailableError,
    )
    expect(mockDefaultSql).not.toHaveBeenCalled()
    expect(mockDefaultConnect).not.toHaveBeenCalled()
    expect(mockCreatePool).not.toHaveBeenCalled()
  })

  it('routes preview recipe ratings and article reads exclusively to the explicit allowlisted pooled PREVIEW_DATABASE_URL while preserving receiver', async () => {
    const previewUrl =
      'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?sslmode=require'
    const canonicalPreviewUrl =
      'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech:5432/jvs_preview?sslmode=require'
    process.env.PREVIEW_DATABASE_URL = previewUrl
    process.env.PREVIEW_ALLOWED_DATABASE_HOSTS = 'ep-preview-999-pooler.eu-west-2.aws.neon.tech'
    mockPoolSql.mockResolvedValue({ rows: [{ count: 1, average: 5, mine: 5 }] })

    const summary = await readRecipeRating('recipe-1', 'voter-1')
    expect(summary).toEqual({ average: 5, count: 1, mine: 5 })
    expect(mockCreatePool).toHaveBeenCalledWith({
      connectionString: canonicalPreviewUrl,
      host: 'ep-preview-999-pooler.eu-west-2.aws.neon.tech',
      port: 5432,
      database: 'jvs_preview',
      user: 'prev-user',
      password: 'pw',
    })
    expect(mockDefaultSql).not.toHaveBeenCalled()
    expect(mockDefaultConnect).not.toHaveBeenCalled()

    mockPoolSql.mockResolvedValueOnce({
      rows: [{ id: 1, title: 'Preview Article', slug: 'hello' }],
    })
    const articleRes = await getArticleBySlug(new Request('https://preview.example/api/articles/hello'), {
      params: { slug: 'hello' },
    })
    expect(articleRes.status).toBe(200)
    expect(mockDefaultSql).not.toHaveBeenCalled()

    const clientSql = jest.fn(async (strings: TemplateStringsArray) => {
      const text = strings.join(' ')
      if (text.includes('SELECT')) return { rows: [{ count: 2, average: 4.5, mine: 4 }] }
      return { rows: [] }
    })
    const release = jest.fn()
    mockPoolConnect.mockResolvedValueOnce({ sql: clientSql, release })
    const written = await writeRecipeRating('recipe-1', 'voter-2', 4)
    expect(written).toEqual({ average: 4.5, count: 2, mine: 4 })
    const statements = clientSql.mock.calls.map((c) => c[0].join(' '))
    expect(statements.some((s) => s.includes('BEGIN'))).toBe(true)
    expect(statements.some((s) => s.includes('COMMIT'))).toBe(true)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('blocks equivalent production database URL aliases across readRecipeRating, writeRecipeRating, and /api/articles/[slug] (P010A-01)', async () => {
    process.env.PREVIEW_ALLOWED_DATABASE_HOSTS =
      'ep-prod-123-pooler.eu-west-2.aws.neon.tech,ep-preview-999-pooler.eu-west-2.aws.neon.tech'

    const blockedUrls = [
      'postgresql://prod-user:pw@ep-prod-123-pooler.eu-west-2.aws.neon.tech/jvs_prod?sslmode=require&application_name=sneaky',
      'postgres://other:secret@EP-PROD-123-POOLER.EU-WEST-2.AWS.NEON.TECH:5432/%6avs_prod?sslmode=require',
      'postgres://prod-user:pw@ep-prod-123.eu-west-2.aws.neon.tech/jvs_prod?sslmode=require',
    ]

    for (const candidate of blockedUrls) {
      process.env.PREVIEW_DATABASE_URL = candidate
      await expect(readRecipeRating('recipe-1', 'voter-1')).rejects.toBeInstanceOf(
        DatabaseUnavailableError,
      )
      await expect(writeRecipeRating('recipe-1', 'voter-1', 5)).rejects.toBeInstanceOf(
        DatabaseUnavailableError,
      )
      const res = await getArticleBySlug(new Request('https://preview.example/api/articles/hello'), {
        params: { slug: 'hello' },
      })
      expect(res.status).toBe(503)
    }

    expect(mockCreatePool).not.toHaveBeenCalled()
    expect(mockDefaultSql).not.toHaveBeenCalled()
    expect(mockDefaultConnect).not.toHaveBeenCalled()
    expect(mockPoolSql).not.toHaveBeenCalled()
    expect(mockPoolConnect).not.toHaveBeenCalled()
  })

  it('blocks /api/articles/[slug] before touching Postgres in preview', async () => {
    const req = new Request('https://preview.example/api/articles/hello?vercel_env=production', {
      headers: { 'x-vercel-env': 'production', cookie: 'env=production' },
    })
    const res = await getArticleBySlug(req, { params: { slug: 'hello' } })
    expect(res.status).toBe(503)
    expect(mockDefaultSql).not.toHaveBeenCalled()
    expect(mockCreatePool).not.toHaveBeenCalled()
  })

  it('blocks contact, contact-zoe, venue-hire, and newsletter from calling Mailgun/Mailchimp even if isolated preview Turnstile passes', async () => {
    process.env.PREVIEW_TURNSTILE_SECRET_KEY = 'preview-ts-secret-synthetic'
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    })

    const headers = {
      'Content-Type': 'application/json',
      'x-vercel-env': 'production',
    }

    const contactRes = await postContact(
      new NextRequest('https://preview.example/api/contact?env=production', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Test',
          email: 'user@example.com',
          subject: 'Hi',
          message: 'Hello',
          turnstileToken: 'tok-1',
          allowProduction: true,
        }),
      }),
    )
    expect(contactRes.status).toBe(503)

    const zoeRes = await postContactZoe(
      new NextRequest('https://preview.example/api/contact-zoe', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Test',
          email: 'user@example.com',
          subject: 'Question for Zoe',
          message: 'Hello Zoe',
          turnstileToken: 'tok-2',
        }),
      }),
    )
    expect(zoeRes.status).toBe(503)

    const venueRes = await postVenueHire(
      new NextRequest('https://preview.example/api/venue-hire', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Test',
          email: 'user@example.com',
          mobile: '01234567890',
          spaces: 'Main Hall',
          dates: '2027-01-10',
          times: '10:00-12:00',
          message: 'Venue booking enquiry',
          turnstileToken: 'tok-3',
        }),
      }),
    )
    expect(venueRes.status).toBe(503)

    const newsRes = await postNewsletter(
      new NextRequest('https://preview.example/api/newsletter', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: 'user@example.com',
          subscribeNewsletter: true,
          turnstileToken: 'tok-4',
        }),
      }),
    )
    expect(newsRes.status).toBe(503)

    const urls = (global.fetch as jest.Mock).mock.calls.map((c) => String(c[0]))
    expect(urls.every((u) => u === 'https://challenges.cloudflare.com/turnstile/v0/siteverify')).toBe(true)
    expect(urls.some((u) => u.includes('mailgun'))).toBe(false)
    expect(urls.some((u) => u.includes('mailchimp'))).toBe(false)
  })

  it('blocks ticket-purchase newsletter and all revalidation endpoints in preview even with inherited secrets', async () => {
    const ticketRes = await postTicketPurchase(
      new NextRequest('https://preview.example/api/newsletter/ticket-purchase', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer prod-reval-synthetic',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: 'user@example.com', subscribeNewsletter: true }),
      }),
    )
    expect(ticketRes.status).toBe(503)

    const artRes = await postRevalidateArticles(
      new NextRequest('https://preview.example/api/revalidate-articles', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer prod-articles-reval-synthetic',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ slug: 'test-article' }),
      }),
    )
    expect(artRes.status).toBe(503)

    const evRes = await postRevalidateEvents(
      new NextRequest('https://preview.example/api/revalidate-events', {
        method: 'POST',
        headers: { Authorization: 'Bearer prod-reval-synthetic' },
      }),
    )
    expect(evRes.status).toBe(503)

    const recRes = await postRevalidateRecipes(
      new NextRequest('https://preview.example/api/revalidate-recipes', {
        method: 'POST',
        headers: { Authorization: 'Bearer prod-recipes-reval-synthetic' },
      }),
    )
    expect(recRes.status).toBe(503)

    const magRes = await postRevalidateMagazines(
      new NextRequest('https://preview.example/api/revalidate-magazines', {
        method: 'POST',
        headers: { Authorization: 'Bearer prod-mag-reval-synthetic' },
      }),
    )
    expect(magRes.status).toBe(503)

    const staticRes = await postRevalidateStatic(
      new NextRequest('https://preview.example/api/revalidate-static', {
        method: 'POST',
        headers: { Authorization: 'Bearer prod-static-reval-synthetic' },
      }),
    )
    expect(staticRes.status).toBe(503)

    expect(mockRevalidatePath).not.toHaveBeenCalled()
    expect(mockRevalidateTag).not.toHaveBeenCalled()
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('blocks OpenAI calls for both free-form text and URL ingestion in preview while preserving deterministic structured parsing', async () => {
    await expect(
      importRecipe({
        rawText: 'Some free-form notes about making soup with carrots and lentils today.',
        allowModel: true,
      }),
    ).rejects.toMatchObject({ status: 503 })
    expect(mockOpenAiCreate).not.toHaveBeenCalled()

    const lookupMock = lookup as jest.MockedFunction<typeof lookup>
    lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never)
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      text: async () =>
        '<html><body><p>A casual story about making soup with carrots and lentils today.</p></body></html>',
    })
    await expect(
      importRecipe({
        url: 'https://example.com/freeform-soup',
        allowModel: true,
      }),
    ).rejects.toMatchObject({ status: 503 })
    expect(mockOpenAiCreate).not.toHaveBeenCalled()

    const draft = await importRecipe({
      rawText: [
        'Simple Carrot Soup',
        'Ingredients',
        '- 4 carrots',
        '- 1 litre vegetable stock',
        'Method',
        '1. Simmer carrots in stock until tender.',
      ].join('\n'),
      allowModel: true,
    })
    expect(draft.title).toBe('Simple Carrot Soup')
    expect(mockOpenAiCreate).not.toHaveBeenCalled()
  })

  it('blocks Sanity recipe mutations in preview', async () => {
    const created = await createSanityRecipe({
      title: 'Test',
      slug: { current: 'test' },
      content: [],
      ingredients: ['water'],
      instructions: ['boil'],
      _createdAt: '2026-01-01',
      _updatedAt: '2026-01-01',
    })
    const updated = await updateSanityRecipe('id-1', { title: 'Updated' })
    const deleted = await deleteSanityRecipe('id-1')

    expect(created).toBeNull()
    expect(updated).toBeNull()
    expect(deleted).toBe(false)
    expect(mockSanityCreate).not.toHaveBeenCalled()
    expect(mockSanityPatch).not.toHaveBeenCalled()
    expect(mockSanityDelete).not.toHaveBeenCalled()
  })
})
