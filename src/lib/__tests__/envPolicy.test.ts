/**
 * @jest-environment node
 */
import fs from 'node:fs'
import path from 'node:path'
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
  'VERCEL',
  'VERCEL_ENV',
  'NEXT_PUBLIC_VERCEL_ENV',
  'JVS_BUILD_VERCEL_ENV',
  'JVS_BUILD_IS_HOSTED',
  'POSTGRES_URL',
  'DATABASE_URL',
  'POSTGRES_URL_NON_POOLING',
  'POSTGRES_PRISMA_URL',
  'POSTGRES_URL_NO_SSL',
  'PGHOST',
  'PGHOST_UNPOOLED',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
  'PGPORT',
  'POSTGRES_HOST',
  'NEON_HOST',
  'PREVIEW_DATABASE_URL',
  'PREVIEW_POSTGRES_URL',
  'PREVIEW_ALLOWED_DATABASE_HOSTS',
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
      process.env.POSTGRES_URL = 'postgresql://prod-user:pw@ep-prod-123-pooler.eu-west-2.aws.neon.tech/jvs_prod?sslmode=require'
      process.env.SANITY_API_TOKEN = 'prod-sanity-synthetic'
      process.env.TURNSTILE_SECRET_KEY = 'prod-ts-synthetic'
      process.env.PREVIEW_DATABASE_URL = 'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?sslmode=require'
      process.env.PREVIEW_ALLOWED_DATABASE_HOSTS = 'ep-preview-999-pooler.eu-west-2.aws.neon.tech'
      process.env.PREVIEW_SANITY_READ_TOKEN = 'preview-read-token-synthetic'
      process.env.PREVIEW_TURNSTILE_SECRET_KEY = 'preview-ts-secret-synthetic'
      process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY = 'preview-site-key-synthetic'
    })

    it('allows only explicitly isolated preview resources', () => {
      const resolved = getResolvedDatabaseUrl()
      expect(resolved.allowed).toBe(true)
      if (resolved.allowed && resolved.source === 'preview') {
        expect(resolved.poolConfig).toEqual({
          connectionString:
            'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech:5432/jvs_preview?sslmode=require',
          host: 'ep-preview-999-pooler.eu-west-2.aws.neon.tech',
          port: 5432,
          database: 'jvs_preview',
          user: 'prev-user',
          password: 'pw',
        })
      }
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

    it('rejects missing credentials, conflicting options, duplicate params, and ambient overrides (P010A-01)', () => {
      // Ambient PG* variables present must never be inherited or satisfy missing fields.
      process.env.PGUSER = 'ambient-user'
      process.env.PGPASSWORD = 'ambient-password'
      process.env.PGHOST = 'ep-ambient-prod.eu-west-2.aws.neon.tech'

      const invalidCases = [
        // Missing username and password
        'postgresql://ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?sslmode=require',
        // Missing password
        'postgresql://prev-user@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?sslmode=require',
        // Missing username
        'postgresql://:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?sslmode=require',
        // Missing database
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/?sslmode=require',
        // Contradictory query destination override
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?sslmode=require&host=ep-prod-123-pooler.eu-west-2.aws.neon.tech',
        // Contradictory hostaddr / dbname / user / password / options / service
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?hostaddr=127.0.0.1',
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?dbname=jvs_prod',
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?user=prod',
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?password=prod',
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?options=-c%20search_path%3Dprod',
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?service=prod',
        // Unsupported sslmode
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?sslmode=disable',
        // Duplicate conflicting query option
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?sslmode=require&sslmode=verify-full',
        // Fragment or unsupported extra param
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?sslmode=require#frag',
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?application_name=override',
      ]

      for (const candidate of invalidCases) {
        process.env.PREVIEW_DATABASE_URL = candidate
        expect(getResolvedDatabaseUrl().allowed).toBe(false)
      }

      // Valid supported Neon options (sslmode + connect_timeout) succeed with canonical output.
      process.env.PREVIEW_DATABASE_URL =
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?connect_timeout=10&sslmode=verify-full'
      const validWithOptions = getResolvedDatabaseUrl()
      expect(validWithOptions.allowed).toBe(true)
      if (validWithOptions.allowed && validWithOptions.source === 'preview') {
        expect(validWithOptions.connectionString).toBe(
          'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech:5432/jvs_preview?connect_timeout=10&sslmode=verify-full',
        )
      }
    })

    it('rejects all equivalent production database URL aliases and non-allowlisted endpoints (P010A-01)', () => {
      const prodAliases = [
        // Exact match
        process.env.POSTGRES_URL as string,
        // Reordered or extra query parameter
        'postgresql://prod-user:pw@ep-prod-123-pooler.eu-west-2.aws.neon.tech/jvs_prod?sslmode=require&application_name=preview',
        // postgres vs postgresql protocol spelling
        'postgres://prod-user:pw@ep-prod-123-pooler.eu-west-2.aws.neon.tech/jvs_prod?sslmode=require',
        // Explicit default port
        'postgres://prod-user:pw@ep-prod-123-pooler.eu-west-2.aws.neon.tech:5432/jvs_prod?sslmode=require',
        // Uppercase hostname
        'postgres://prod-user:pw@EP-PROD-123-POOLER.EU-WEST-2.AWS.NEON.TECH/jvs_prod?sslmode=require',
        // Different username and password
        'postgres://other:secret@ep-prod-123-pooler.eu-west-2.aws.neon.tech/jvs_prod?sslmode=require',
        // Encoded database name
        'postgres://other:secret@ep-prod-123-pooler.eu-west-2.aws.neon.tech/%6avs_prod?sslmode=require',
      ]

      // Even if someone mistakenly allowlisted the prod endpoint, prod match wins (or strict option check rejects).
      process.env.PREVIEW_ALLOWED_DATABASE_HOSTS =
        'ep-prod-123-pooler.eu-west-2.aws.neon.tech,ep-preview-999-pooler.eu-west-2.aws.neon.tech'

      for (const candidate of prodAliases) {
        process.env.PREVIEW_DATABASE_URL = candidate
        expect(getResolvedDatabaseUrl().allowed).toBe(false)
      }

      // Direct Neon endpoint alias (non-pooled) is rejected as unsupported by createPool.
      process.env.PREVIEW_DATABASE_URL =
        'postgres://prod-user:pw@ep-prod-123.eu-west-2.aws.neon.tech/jvs_prod?sslmode=require'
      expect(getResolvedDatabaseUrl()).toEqual({
        allowed: false,
        reason: 'unsupported_preview_database_url',
      })

      // Inherited PGHOST matches preview host even when POSTGRES_URL is absent.
      delete process.env.POSTGRES_URL
      process.env.PGHOST = 'ep-preview-999.eu-west-2.aws.neon.tech'
      process.env.PREVIEW_DATABASE_URL =
        'postgresql://prev-user:pw@ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview?sslmode=require'
      expect(getResolvedDatabaseUrl()).toEqual({
        allowed: false,
        reason: 'preview_database_matches_production',
      })

      // Missing allowlist fails closed even when no production DB env vars are present.
      delete process.env.PGHOST
      delete process.env.PREVIEW_ALLOWED_DATABASE_HOSTS
      expect(getResolvedDatabaseUrl()).toEqual({
        allowed: false,
        reason: 'preview_database_not_allowlisted',
      })

      // Malformed allowlist entry fails closed.
      process.env.PREVIEW_ALLOWED_DATABASE_HOSTS =
        'postgresql://ep-preview-999-pooler.eu-west-2.aws.neon.tech/jvs_preview'
      expect(getResolvedDatabaseUrl()).toEqual({
        allowed: false,
        reason: 'preview_database_not_allowlisted',
      })
    })

    it('rejects preview credentials that equal inherited production credentials including configured Turnstile site key (P010A-04)', () => {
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

      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'synthetic-configured-prod-site'
      process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY = 'synthetic-configured-prod-site'
      expect(getClientTurnstileSiteKey()).toBe('')
    })
  })

  describe('P010A-02 Build-time vs runtime deployment matrix (hosted & local)', () => {
    const cases: Array<{
      label: string
      build?: string
      buildHosted?: string
      runtime?: string
      publicEnv?: string
      runtimeHosted?: string
      expected: string
      restricted: boolean
    }> = [
      { label: 'preview | preview | hosted', build: 'preview', runtime: 'preview', runtimeHosted: '1', expected: 'preview', restricted: true },
      { label: 'preview | production | hosted', build: 'preview', runtime: 'production', runtimeHosted: '1', expected: 'preview', restricted: true },
      { label: 'preview | missing | hosted', build: 'preview', runtimeHosted: '1', expected: 'preview', restricted: true },
      { label: 'preview | malformed | hosted', build: 'preview', runtime: 'staging', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'production | preview | hosted', build: 'production', runtime: 'preview', runtimeHosted: '1', expected: 'preview', restricted: true },
      { label: 'production | missing | hosted', build: 'production', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'production | blank | hosted', build: 'production', runtime: '   ', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'production | malformed | hosted', build: 'production', runtime: 'staging', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'production | development | hosted', build: 'production', runtime: 'development', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'production | production | hosted', build: 'production', runtime: 'production', runtimeHosted: '1', expected: 'production', restricted: false },
      { label: 'production | missing + public prod | hosted', build: 'production', publicEnv: 'production', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'missing | missing | hosted', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'missing | public prod only | hosted', publicEnv: 'production', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'missing | public preview | hosted', publicEnv: 'preview', runtimeHosted: '1', expected: 'preview', restricted: true },
      { label: 'development | missing | hosted', build: 'development', buildHosted: '1', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'development | blank | hosted', build: 'development', buildHosted: '1', runtime: '   ', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'development | public prod only | hosted', build: 'development', buildHosted: '1', publicEnv: 'production', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'development | public dev only | hosted', build: 'development', buildHosted: '1', publicEnv: 'development', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'development | malformed | hosted', build: 'development', buildHosted: '1', runtime: 'staging', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'development | production | hosted', build: 'development', buildHosted: '1', runtime: 'production', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'development | preview | hosted', build: 'development', buildHosted: '1', runtime: 'preview', runtimeHosted: '1', expected: 'preview', restricted: true },
      { label: 'development | development | hosted', build: 'development', buildHosted: '1', runtime: 'development', runtimeHosted: '1', expected: 'development', restricted: false },
      { label: 'development | development + public prod | hosted', build: 'development', buildHosted: '1', runtime: 'development', publicEnv: 'production', runtimeHosted: '1', expected: 'unknown', restricted: true },
      { label: 'development | missing runtime VERCEL marker | build hosted', build: 'development', buildHosted: '1', expected: 'unknown', restricted: true },
      { label: 'production | missing runtime VERCEL marker | build hosted', build: 'production', buildHosted: '1', expected: 'unknown', restricted: true },
      { label: 'genuine local | local | not hosted', expected: 'local', restricted: false },
    ]

    it.each(cases)('$label', ({ build, buildHosted, runtime, publicEnv, runtimeHosted, expected, restricted }) => {
      if (build !== undefined) process.env.JVS_BUILD_VERCEL_ENV = build
      if (buildHosted !== undefined) process.env.JVS_BUILD_IS_HOSTED = buildHosted
      if (runtime !== undefined) process.env.VERCEL_ENV = runtime
      if (publicEnv !== undefined) process.env.NEXT_PUBLIC_VERCEL_ENV = publicEnv
      if (runtimeHosted !== undefined) process.env.VERCEL = runtimeHosted

      expect(getDeploymentEnvironment()).toBe(expected)
      expect(isPreviewOrRestrictedEnvironment()).toBe(restricted)
      expect(isMailgunAllowed()).toBe(!restricted)
      expect(isMailchimpAllowed()).toBe(!restricted)
      expect(isOpenAiAllowed()).toBe(!restricted)
      expect(isSanityMutationAllowed()).toBe(!restricted)
      expect(isRevalidationAllowed()).toBe(!restricted)
      expect(shouldSuppressAnalytics()).toBe(restricted)
      expect(shouldBlockIndexing()).toBe(restricted)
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

      process.env.PREVIEW_DATABASE_URL = 'postgresql://u:p@a-pooler.neon.tech/db'
      process.env.PREVIEW_POSTGRES_URL = 'postgresql://u:p@b-pooler.neon.tech/db'
      expect(getResolvedDatabaseUrl()).toEqual({
        allowed: false,
        reason: 'contradictory_preview_database_config',
      })
    })

    it('ensures all six Turnstile UI integrations use the shared site-key policy (P010A-04)', () => {
      const components = [
        'src/app/contact/page.tsx',
        'src/app/contactzoe/page.tsx',
        'src/app/venue-hire/page.tsx',
        'src/app/subscribe/page.tsx',
        'src/components/Footer.tsx',
        'src/app/recipes/[slug]/RecipeRating.tsx',
      ]
      for (const rel of components) {
        const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
        expect(content).toContain('getClientTurnstileSiteKey')
        expect(content).not.toContain(PRODUCTION_TURNSTILE_SITE_KEY)
      }
    })
  })
})
