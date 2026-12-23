/**
 * @jest-environment node
 */
import {
  getDeploymentEnvironment,
  getResolvedDatabaseUrl,
  getSanityApiToken,
  getTurnstileSecretKey,
  isMailchimpAllowed,
  isMailgunAllowed,
  isOpenAiAllowed,
  isPreviewOrRestrictedEnvironment,
  isProductionEnvironment,
  isRevalidationAllowed,
  isSanityMutationAllowed,
  shouldBlockIndexing,
  shouldSuppressAnalytics,
} from '../envPolicy'
import {
  getClientTurnstileSiteKey,
  PRODUCTION_TURNSTILE_SITE_KEY,
} from '../turnstileConfig'
import { sendEmailViaMailgun } from '../email'
import { isMailchimpConfigured, subscribeToMailchimpList, NEWSLETTER_AUDIENCE_ID } from '../mailchimp'
import { verifyTurnstile } from '../turnstile'
import robots from '@/app/robots'
import sitemap from '@/app/sitemap'
import RootLayout, { generateMetadata as generateRootMetadata } from '@/app/layout'

jest.mock('@vercel/speed-insights/next', () => ({
  SpeedInsights: () => null,
}))

const mockGetSanityArticles = jest.fn()
const mockGetSanityRecipes = jest.fn()
const mockSanityFetch = jest.fn()

jest.mock('@/lib/articles/clients/sanity', () => ({
  getSanityArticles: (...args: unknown[]) => mockGetSanityArticles(...args),
}))
jest.mock('@/lib/recipes/clients/sanity', () => ({
  getSanityRecipes: (...args: unknown[]) => mockGetSanityRecipes(...args),
}))
jest.mock('@sanity/client', () => ({
  createClient: () => ({ fetch: (...args: unknown[]) => mockSanityFetch(...args) }),
}))

const ENV_KEYS = [
  'VERCEL_ENV',
  'NEXT_PUBLIC_VERCEL_ENV',
  'POSTGRES_URL',
  'DATABASE_URL',
  'POSTGRES_URL_NON_POOLING',
  'POSTGRES_PRISMA_URL',
  'POSTGRES_URL_NO_SSL',
  'PREVIEW_DATABASE_URL',
  'PREVIEW_POSTGRES_URL',
  'MAILGUN_API_KEY',
  'MAILCHIMP_API_KEY',
  'MAILCHIMP_SERVER_PREFIX',
  'OPENAI_API_KEY',
  'SANITY_API_TOKEN',
  'PREVIEW_SANITY_READ_TOKEN',
  'TURNSTILE_SECRET_KEY',
  'PREVIEW_TURNSTILE_SECRET_KEY',
  'NEXT_PUBLIC_TURNSTILE_SITE_KEY',
  'NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY',
  'NEXT_PUBLIC_SITE_URL',
  'REVALIDATION_SECRET',
] as const

describe('central environment policy & preview isolation', () => {
  const savedEnv: Record<string, string | undefined> = {}
  const origFetch = global.fetch

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
    mockGetSanityArticles.mockReset().mockResolvedValue([])
    mockGetSanityRecipes.mockReset().mockResolvedValue([])
    mockSanityFetch.mockReset().mockResolvedValue([])
    global.fetch = jest.fn()
  })

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    global.fetch = origFetch
  })

  describe('A. Production configuration', () => {
    beforeEach(() => {
      process.env.VERCEL_ENV = 'production'
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'production'
      process.env.POSTGRES_URL = 'postgresql://prod.example/jvs_prod'
      process.env.MAILGUN_API_KEY = 'prod-mg-synthetic'
      process.env.MAILCHIMP_API_KEY = 'prod-mc-synthetic'
      process.env.MAILCHIMP_SERVER_PREFIX = 'us4'
      process.env.OPENAI_API_KEY = 'prod-openai-synthetic'
      process.env.SANITY_API_TOKEN = 'prod-sanity-synthetic'
      process.env.TURNSTILE_SECRET_KEY = 'prod-ts-synthetic'
      process.env.NEXT_PUBLIC_SITE_URL = 'https://www.jvs.org.uk'
    })

    it('preserves production permissions, secrets, analytics, and indexing', () => {
      expect(getDeploymentEnvironment()).toBe('production')
      expect(isProductionEnvironment()).toBe(true)
      expect(isPreviewOrRestrictedEnvironment()).toBe(false)
      expect(shouldSuppressAnalytics()).toBe(false)
      expect(shouldBlockIndexing()).toBe(false)
      expect(getResolvedDatabaseUrl()).toEqual({ allowed: true, source: 'default' })
      expect(isMailgunAllowed()).toBe(true)
      expect(isMailchimpAllowed()).toBe(true)
      expect(isMailchimpConfigured()).toBe(true)
      expect(isOpenAiAllowed()).toBe(true)
      expect(getSanityApiToken()).toBe('prod-sanity-synthetic')
      expect(isSanityMutationAllowed()).toBe(true)
      expect(getTurnstileSecretKey()).toBe('prod-ts-synthetic')
      expect(isRevalidationAllowed()).toBe(true)
      expect(getClientTurnstileSiteKey()).toBe(PRODUCTION_TURNSTILE_SITE_KEY)
    })

    it('rejects Cloudflare dummy test keys in production', () => {
      process.env.TURNSTILE_SECRET_KEY = '1x0000000000000000000000000000000AA'
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = '1x00000000000000000000AA'
      expect(getTurnstileSecretKey()).toBeNull()
      expect(getClientTurnstileSiteKey()).toBe('')
    })

    it('keeps production robots.txt, sitemap.xml, and layout GTM enabled', async () => {
      expect(robots()).toEqual({
        rules: { userAgent: '*', allow: '/', disallow: [] },
        sitemap: 'https://www.jvs.org.uk/sitemap.xml',
      })
      const entries = await sitemap()
      expect(entries.length).toBeGreaterThan(0)
      expect(entries[0]?.url).toBe('https://www.jvs.org.uk')

      const meta = generateRootMetadata()
      expect(meta.robots).toEqual({ index: true, follow: true })

      const tree = RootLayout({ children: 'content' })
      const html = JSON.stringify(tree)
      expect(html).toContain('GTM-TJT5TZLX')
      expect(html).toContain('"data-jvs-analytics":"enabled"')
    })
  })

  describe('B & C. Preview with no credentials or inherited production credentials', () => {
    beforeEach(() => {
      process.env.VERCEL_ENV = 'preview'
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview'
      process.env.POSTGRES_URL = 'postgresql://prod.example/jvs_prod'
      process.env.DATABASE_URL = 'postgresql://prod.example/jvs_prod'
      process.env.MAILGUN_API_KEY = 'prod-mg-synthetic'
      process.env.MAILCHIMP_API_KEY = 'prod-mc-synthetic'
      process.env.MAILCHIMP_SERVER_PREFIX = 'us4'
      process.env.OPENAI_API_KEY = 'prod-openai-synthetic'
      process.env.SANITY_API_TOKEN = 'prod-sanity-synthetic'
      process.env.TURNSTILE_SECRET_KEY = 'prod-ts-synthetic'
      process.env.REVALIDATION_SECRET = 'prod-reval-synthetic'
    })

    it('blocks all privileged integrations even when production-looking env vars are inherited', () => {
      expect(getDeploymentEnvironment()).toBe('preview')
      expect(isPreviewOrRestrictedEnvironment()).toBe(true)
      expect(shouldSuppressAnalytics()).toBe(true)
      expect(shouldBlockIndexing()).toBe(true)
      expect(getResolvedDatabaseUrl()).toEqual({
        allowed: false,
        reason: 'preview_database_not_configured',
      })
      expect(isMailgunAllowed()).toBe(false)
      expect(isMailchimpAllowed()).toBe(false)
      expect(isMailchimpConfigured()).toBe(false)
      expect(isOpenAiAllowed()).toBe(false)
      expect(getSanityApiToken()).toBeUndefined()
      expect(isSanityMutationAllowed()).toBe(false)
      expect(getTurnstileSecretKey()).toBeNull()
      expect(isRevalidationAllowed()).toBe(false)
      expect(getClientTurnstileSiteKey()).toBe('')
    })

    it('still blocks all server integrations when NEXT_PUBLIC_VERCEL_ENV is absent in preview', () => {
      delete process.env.NEXT_PUBLIC_VERCEL_ENV
      expect(getDeploymentEnvironment()).toBe('preview')
      expect(isPreviewOrRestrictedEnvironment()).toBe(true)
      expect(shouldSuppressAnalytics()).toBe(true)
      expect(shouldBlockIndexing()).toBe(true)
      expect(getResolvedDatabaseUrl().allowed).toBe(false)
      expect(isMailgunAllowed()).toBe(false)
      expect(isMailchimpAllowed()).toBe(false)
      expect(isOpenAiAllowed()).toBe(false)
      expect(getSanityApiToken()).toBeUndefined()
      expect(getTurnstileSecretKey()).toBeNull()
      expect(isRevalidationAllowed()).toBe(false)
    })

    it('makes zero outbound fetches for Mailgun, Mailchimp, and Turnstile in preview', async () => {
      const secretsGet = jest.fn().mockResolvedValue('secret-from-kv')
      const mailResult = await sendEmailViaMailgun(
        {
          from: 'Test User',
          fromEmail: 'user@example.com',
          to: 'info@jvs.org.uk',
          subject: 'Hello',
          text: 'Body',
        },
        { JVS_SECRETS: { get: secretsGet } },
      )
      expect(mailResult.success).toBe(false)
      expect(mailResult.outcome).toBe('misconfigured')
      expect(secretsGet).not.toHaveBeenCalled()

      const mcResult = await subscribeToMailchimpList({
        email: 'user@example.com',
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Test',
        tags: ['test'],
      })
      expect(mcResult.success).toBe(false)
      expect(mcResult.outcome).toBe('misconfigured')

      const tsResult = await verifyTurnstile('some-token')
      expect(tsResult).toBe('misconfigured')

      expect(global.fetch).not.toHaveBeenCalled()
    })

    it('suppresses GTM script, noscript iframe, indexing, and sitemap fetches in preview', async () => {
      expect(robots()).toEqual({
        rules: { userAgent: '*', disallow: '/' },
      })
      const entries = await sitemap()
      expect(entries).toEqual([])
      expect(mockGetSanityArticles).not.toHaveBeenCalled()
      expect(mockGetSanityRecipes).not.toHaveBeenCalled()
      expect(mockSanityFetch).not.toHaveBeenCalled()

      const meta = generateRootMetadata()
      expect(meta.robots).toEqual({ index: false, follow: false })

      const tree = RootLayout({ children: 'preview-content' })
      const html = JSON.stringify(tree)
      expect(html).not.toContain('GTM-TJT5TZLX')
      expect(html).not.toContain('googletagmanager.com')
      expect(html).toContain('"data-jvs-analytics":"disabled"')
      expect(html).toContain('"data-jvs-env":"preview"')
    })
  })

  describe('D. Preview with explicit isolated preview configuration', () => {
    beforeEach(() => {
      process.env.VERCEL_ENV = 'preview'
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview'
      process.env.POSTGRES_URL = 'postgresql://prod.example/jvs_prod'
      process.env.SANITY_API_TOKEN = 'prod-sanity-synthetic'
      process.env.TURNSTILE_SECRET_KEY = 'prod-ts-synthetic'
      process.env.PREVIEW_DATABASE_URL = 'postgresql://preview.example/jvs_preview'
      process.env.PREVIEW_SANITY_READ_TOKEN = 'preview-read-token-synthetic'
      process.env.PREVIEW_TURNSTILE_SECRET_KEY = 'preview-ts-secret-synthetic'
      process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY = 'preview-site-key-synthetic'
    })

    it('allows only explicitly isolated preview resources', () => {
      expect(getResolvedDatabaseUrl()).toEqual({
        allowed: true,
        source: 'preview',
        connectionString: 'postgresql://preview.example/jvs_preview',
      })
      expect(getSanityApiToken()).toBe('preview-read-token-synthetic')
      expect(getTurnstileSecretKey()).toBe('preview-ts-secret-synthetic')
      expect(getClientTurnstileSiteKey()).toBe('preview-site-key-synthetic')
      // Email, Mailchimp, OpenAI, Sanity mutations, and revalidation remain disabled in preview.
      expect(isMailgunAllowed()).toBe(false)
      expect(isMailchimpAllowed()).toBe(false)
      expect(isOpenAiAllowed()).toBe(false)
      expect(isSanityMutationAllowed()).toBe(false)
      expect(isRevalidationAllowed()).toBe(false)
    })

    it('rejects preview credentials that equal inherited production credentials', () => {
      process.env.PREVIEW_DATABASE_URL = process.env.POSTGRES_URL
      process.env.PREVIEW_SANITY_READ_TOKEN = process.env.SANITY_API_TOKEN
      process.env.PREVIEW_TURNSTILE_SECRET_KEY = process.env.TURNSTILE_SECRET_KEY
      process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY = PRODUCTION_TURNSTILE_SITE_KEY

      expect(getResolvedDatabaseUrl()).toEqual({
        allowed: false,
        reason: 'preview_database_matches_production',
      })
      expect(getSanityApiToken()).toBeUndefined()
      expect(getTurnstileSecretKey()).toBeNull()
      expect(getClientTurnstileSiteKey()).toBe('')
    })
  })

  describe('E. Local development and automated tests', () => {
    it('preserves local behaviour when VERCEL_ENV is unset', () => {
      expect(getDeploymentEnvironment()).toBe('local')
      expect(isPreviewOrRestrictedEnvironment()).toBe(false)
      expect(getResolvedDatabaseUrl()).toEqual({ allowed: true, source: 'default' })
      expect(isMailgunAllowed()).toBe(true)
      expect(isMailchimpAllowed()).toBe(true)
      expect(isOpenAiAllowed()).toBe(true)
      expect(getClientTurnstileSiteKey()).toBe(PRODUCTION_TURNSTILE_SITE_KEY)
    })
  })

  describe('F. Malformed and contradictory configurations', () => {
    it('fails closed on unknown VERCEL_ENV values', () => {
      process.env.VERCEL_ENV = 'staging'
      expect(getDeploymentEnvironment()).toBe('unknown')
      expect(isPreviewOrRestrictedEnvironment()).toBe(true)
      expect(shouldSuppressAnalytics()).toBe(true)
      expect(shouldBlockIndexing()).toBe(true)
      expect(isMailgunAllowed()).toBe(false)
      expect(isMailchimpAllowed()).toBe(false)
      expect(isOpenAiAllowed()).toBe(false)
      expect(getTurnstileSecretKey()).toBeNull()
      expect(getSanityApiToken()).toBeUndefined()
      expect(getResolvedDatabaseUrl().allowed).toBe(false)
    })

    it('fails closed when VERCEL_ENV and NEXT_PUBLIC_VERCEL_ENV disagree', () => {
      process.env.VERCEL_ENV = 'preview'
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'production'
      process.env.PREVIEW_DATABASE_URL = 'postgresql://preview.example/jvs_preview'
      process.env.PREVIEW_TURNSTILE_SECRET_KEY = 'preview-ts-secret-synthetic'
      process.env.PREVIEW_SANITY_READ_TOKEN = 'preview-read-token-synthetic'

      expect(getDeploymentEnvironment()).toBe('unknown')
      expect(getResolvedDatabaseUrl().allowed).toBe(false)
      expect(getTurnstileSecretKey()).toBeNull()
      expect(getSanityApiToken()).toBeUndefined()
    })

    it('rejects malformed or contradictory preview database URLs', () => {
      process.env.VERCEL_ENV = 'preview'
      process.env.PREVIEW_DATABASE_URL = 'https://not-postgres.example/db'
      expect(getResolvedDatabaseUrl()).toEqual({
        allowed: false,
        reason: 'invalid_preview_database_url',
      })

      process.env.PREVIEW_DATABASE_URL = 'postgresql://a.example/db'
      process.env.PREVIEW_POSTGRES_URL = 'postgresql://b.example/db'
      expect(getResolvedDatabaseUrl()).toEqual({
        allowed: false,
        reason: 'contradictory_preview_database_config',
      })
    })
  })
})
