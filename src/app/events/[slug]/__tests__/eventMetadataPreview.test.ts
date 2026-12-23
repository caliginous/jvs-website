/**
 * @jest-environment node
 */
const mockResolveTesseraEventTarget = jest.fn()

jest.mock('next/navigation', () => ({ notFound: jest.fn() }))
jest.mock('next/link', () => () => null)
jest.mock('@/components/Navbar', () => () => null)
jest.mock('@/components/Footer', () => () => null)
jest.mock('@/lib/tessera-api', () => {
  const actual = jest.requireActual('@/lib/tessera-api')
  return {
    ...actual,
    fetchTesseraEvents: jest.fn().mockResolvedValue([]),
    resolveTesseraEventTargetFromPathSegment: (...args: unknown[]) =>
      mockResolveTesseraEventTarget(...args),
  }
})
jest.mock('@/lib/articles/clients/sanity', () => ({
  getSanityArticleBySlugCached: jest.fn().mockResolvedValue({
    title: 'Sample Article',
    excerpt: 'Excerpt',
    seo: { metaTitle: 'Sample Article', metaDescription: 'Excerpt' },
  }),
}))

import { generateMetadata as generateEventMetadata } from '@/app/events/[slug]/page'
import { generateMetadata as generateArticleMetadata } from '@/app/articles/[slug]/page'

const ENV_KEYS = [
  'VERCEL',
  'VERCEL_ENV',
  'NEXT_PUBLIC_VERCEL_ENV',
  'JVS_BUILD_VERCEL_ENV',
  'JVS_BUILD_IS_HOSTED',
  'NEXT_PUBLIC_SITE_URL',
  'NEXT_PUBLIC_VERCEL_URL',
] as const

describe('event and article metadata canonical suppression (P010A-05)', () => {
  const saved: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key]
      delete process.env[key]
    }
    mockResolveTesseraEventTarget.mockReset().mockResolvedValue({
      event: {
        id: 42,
        title: 'Test Event',
        slug: 'test-event',
        description: 'A synthetic community event',
        dates: [],
      },
      requestedDateId: null,
      explicitParentKind: false,
      hasSlugCollision: false,
      ambiguous: false,
    })
  })

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })

  it('preserves production canonical and Open Graph URLs using the real getTesseraShareUrl contract', async () => {
    process.env.JVS_BUILD_VERCEL_ENV = 'production'
    process.env.VERCEL_ENV = 'production'
    process.env.NEXT_PUBLIC_VERCEL_ENV = 'production'
    process.env.NEXT_PUBLIC_SITE_URL = 'https://www.jvs.org.uk'

    // Ordinary parent event
    const parentMeta = await generateEventMetadata({
      params: Promise.resolve({ slug: 'test-event' }),
      searchParams: Promise.resolve({}),
    })
    expect(parentMeta.alternates?.canonical).toBe('https://www.jvs.org.uk/events/test-event')
    expect(parentMeta.openGraph?.url).toBe('https://www.jvs.org.uk/events/test-event')

    // Date-specific event using genuine ?date=7 query contract
    mockResolveTesseraEventTarget.mockResolvedValueOnce({
      event: {
        id: 42,
        title: 'Test Event',
        slug: 'test-event',
        description: 'A synthetic community event',
        dates: [{ id: 7, date: '2027-02-01' }],
      },
      requestedDateId: 7,
      explicitParentKind: false,
      hasSlugCollision: false,
      ambiguous: false,
    })
    const datedMeta = await generateEventMetadata({
      params: Promise.resolve({ slug: 'test-event' }),
      searchParams: Promise.resolve({ date: '7' }),
    })
    expect(datedMeta.alternates?.canonical).toBe('https://www.jvs.org.uk/events/test-event?date=7')
    expect(datedMeta.openGraph?.url).toBe('https://www.jvs.org.uk/events/test-event?date=7')

    // Explicit parent event using genuine ?kind=event query contract
    mockResolveTesseraEventTarget.mockResolvedValueOnce({
      event: {
        id: 42,
        title: 'Test Event',
        slug: 'test-event',
        description: 'A synthetic community event',
        dates: [{ id: 7, date: '2027-02-01' }],
      },
      requestedDateId: null,
      explicitParentKind: true,
      hasSlugCollision: false,
      ambiguous: false,
    })
    const explicitParentMeta = await generateEventMetadata({
      params: Promise.resolve({ slug: 'test-event' }),
      searchParams: Promise.resolve({ kind: 'event' }),
    })
    expect(explicitParentMeta.alternates?.canonical).toBe(
      'https://www.jvs.org.uk/events/test-event?kind=event',
    )
    expect(explicitParentMeta.openGraph?.url).toBe(
      'https://www.jvs.org.uk/events/test-event?kind=event',
    )
  })

  it('suppresses canonical and Open Graph URLs in preview across parent, date-specific, and explicit parent events plus articles', async () => {
    const scenarios: Array<Record<string, string>> = [
      { JVS_BUILD_VERCEL_ENV: 'preview', VERCEL_ENV: 'preview', NEXT_PUBLIC_SITE_URL: 'https://pr-2.example.invalid' },
      { JVS_BUILD_VERCEL_ENV: 'preview', VERCEL_ENV: 'preview', NEXT_PUBLIC_VERCEL_URL: 'pr-2-jvs.vercel.app' },
      { JVS_BUILD_VERCEL_ENV: 'preview', VERCEL_ENV: 'preview' },
      { JVS_BUILD_VERCEL_ENV: 'preview', VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://www.jvs.org.uk' },
      { JVS_BUILD_VERCEL_ENV: 'production', VERCEL_ENV: 'development', NEXT_PUBLIC_SITE_URL: 'https://www.jvs.org.uk' },
      { JVS_BUILD_VERCEL_ENV: 'production', JVS_BUILD_IS_HOSTED: '1', VERCEL: '1', NEXT_PUBLIC_SITE_URL: 'https://www.jvs.org.uk' },
    ]

    for (const env of scenarios) {
      for (const key of ENV_KEYS) delete process.env[key]
      Object.assign(process.env, env)

      const eventMeta = await generateEventMetadata({
        params: Promise.resolve({ slug: 'test-event' }),
        searchParams: Promise.resolve({}),
      })
      expect(eventMeta.robots).toEqual({ index: false, follow: false })
      expect(eventMeta.alternates).toBeUndefined()
      expect(eventMeta.openGraph?.url).toBeUndefined()

      mockResolveTesseraEventTarget.mockResolvedValueOnce({
        event: {
          id: 42,
          title: 'Test Event',
          slug: 'test-event',
          description: 'A synthetic community event',
          dates: [{ id: 7, date: '2027-02-01' }],
        },
        requestedDateId: 7,
        explicitParentKind: false,
        hasSlugCollision: false,
        ambiguous: false,
      })
      const datedMeta = await generateEventMetadata({
        params: Promise.resolve({ slug: 'test-event' }),
        searchParams: Promise.resolve({ date: '7' }),
      })
      expect(datedMeta.robots).toEqual({ index: false, follow: false })
      expect(datedMeta.alternates).toBeUndefined()
      expect(datedMeta.openGraph?.url).toBeUndefined()

      mockResolveTesseraEventTarget.mockResolvedValueOnce({
        event: {
          id: 42,
          title: 'Test Event',
          slug: 'test-event',
          description: 'A synthetic community event',
          dates: [{ id: 7, date: '2027-02-01' }],
        },
        requestedDateId: null,
        explicitParentKind: true,
        hasSlugCollision: false,
        ambiguous: false,
      })
      const explicitParentMeta = await generateEventMetadata({
        params: Promise.resolve({ slug: 'test-event' }),
        searchParams: Promise.resolve({ kind: 'event' }),
      })
      expect(explicitParentMeta.robots).toEqual({ index: false, follow: false })
      expect(explicitParentMeta.alternates).toBeUndefined()
      expect(explicitParentMeta.openGraph?.url).toBeUndefined()

      const articleMeta = await generateArticleMetadata({
        params: Promise.resolve({ slug: 'sample-article' }),
      })
      expect(articleMeta.robots).toEqual({ index: false, follow: false })
      expect(articleMeta.alternates).toBeUndefined()
      expect(articleMeta.openGraph?.url).toBeUndefined()
    }
  })
})
