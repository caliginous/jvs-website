/**
 * Central, server-controlled deployment environment policy.
 *
 * Distinguishes Vercel production, Vercel preview, development, local, and
 * malformed/contradictory ('unknown') configurations. Client-supplied headers,
 * cookies, query parameters, and request body fields are never consulted.
 */

export type DeploymentEnvironment =
  | 'production'
  | 'preview'
  | 'development'
  | 'local'
  | 'unknown'

const KNOWN_VERCEL_ENVS = new Set(['production', 'preview', 'development'])

const PROD_DB_ENV_KEYS = [
  'POSTGRES_URL',
  'DATABASE_URL',
  'POSTGRES_URL_NON_POOLING',
  'POSTGRES_PRISMA_URL',
  'POSTGRES_URL_NO_SSL',
] as const

const CLOUDFLARE_TEST_SECRET_KEYS = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
])

function readNormalized(name: string): string {
  return (process.env[name] || '').trim().toLowerCase()
}

function readRaw(name: string): string {
  return (process.env[name] || '').trim()
}

export function getDeploymentEnvironment(): DeploymentEnvironment {
  const vercelEnv = readNormalized('VERCEL_ENV')
  const publicVercelEnv = readNormalized('NEXT_PUBLIC_VERCEL_ENV')

  if (vercelEnv && !KNOWN_VERCEL_ENVS.has(vercelEnv)) {
    return 'unknown'
  }
  if (publicVercelEnv && !KNOWN_VERCEL_ENVS.has(publicVercelEnv)) {
    return 'unknown'
  }
  if (vercelEnv && publicVercelEnv && vercelEnv !== publicVercelEnv) {
    return 'unknown'
  }

  const resolved = vercelEnv || publicVercelEnv
  if (resolved === 'production' || resolved === 'preview' || resolved === 'development') {
    return resolved
  }

  return 'local'
}

export function isPreviewOrRestrictedEnvironment(): boolean {
  const env = getDeploymentEnvironment()
  return env === 'preview' || env === 'unknown'
}

export function isProductionEnvironment(): boolean {
  return getDeploymentEnvironment() === 'production'
}

export function shouldSuppressAnalytics(): boolean {
  return isPreviewOrRestrictedEnvironment()
}

export function shouldBlockIndexing(): boolean {
  return isPreviewOrRestrictedEnvironment()
}

export type DatabaseResolution =
  | { allowed: true; source: 'default' }
  | { allowed: true; source: 'preview'; connectionString: string }
  | {
      allowed: false
      reason:
        | 'preview_database_not_configured'
        | 'invalid_preview_database_url'
        | 'contradictory_preview_database_config'
        | 'preview_database_matches_production'
    }

function isValidPostgresUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return (
      (parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:') &&
      parsed.hostname.length > 0
    )
  } catch {
    return false
  }
}

export function getResolvedDatabaseUrl(): DatabaseResolution {
  if (!isPreviewOrRestrictedEnvironment()) {
    return { allowed: true, source: 'default' }
  }

  const env = getDeploymentEnvironment()
  if (env === 'unknown') {
    return { allowed: false, reason: 'contradictory_preview_database_config' }
  }

  const previewDatabaseUrl = readRaw('PREVIEW_DATABASE_URL')
  const previewPostgresUrl = readRaw('PREVIEW_POSTGRES_URL')

  if (!previewDatabaseUrl && !previewPostgresUrl) {
    return { allowed: false, reason: 'preview_database_not_configured' }
  }
  if (previewDatabaseUrl && previewPostgresUrl && previewDatabaseUrl !== previewPostgresUrl) {
    return { allowed: false, reason: 'contradictory_preview_database_config' }
  }

  const connectionString = previewDatabaseUrl || previewPostgresUrl
  if (!isValidPostgresUrl(connectionString)) {
    return { allowed: false, reason: 'invalid_preview_database_url' }
  }

  for (const key of PROD_DB_ENV_KEYS) {
    const inherited = readRaw(key)
    if (inherited && inherited === connectionString) {
      return { allowed: false, reason: 'preview_database_matches_production' }
    }
  }

  return { allowed: true, source: 'preview', connectionString }
}

export function isMailgunAllowed(): boolean {
  return !isPreviewOrRestrictedEnvironment()
}

export function isMailchimpAllowed(): boolean {
  return !isPreviewOrRestrictedEnvironment()
}

export function isOpenAiAllowed(): boolean {
  return !isPreviewOrRestrictedEnvironment()
}

export function getSanityApiToken(): string | undefined {
  if (isPreviewOrRestrictedEnvironment()) {
    const env = getDeploymentEnvironment()
    if (env === 'unknown') return undefined
    const previewToken = readRaw('PREVIEW_SANITY_READ_TOKEN')
    if (!previewToken) return undefined
    const sharedToken = readRaw('SANITY_API_TOKEN')
    if (sharedToken && previewToken === sharedToken) return undefined
    return previewToken
  }
  return readRaw('SANITY_API_TOKEN') || undefined
}

export function isSanityMutationAllowed(): boolean {
  return !isPreviewOrRestrictedEnvironment()
}

export function getTurnstileSecretKey(): string | null {
  const env = getDeploymentEnvironment()
  if (env === 'unknown') return null

  if (env === 'preview') {
    const previewSecret = readRaw('PREVIEW_TURNSTILE_SECRET_KEY')
    if (!previewSecret) return null
    const prodSecret = readRaw('TURNSTILE_SECRET_KEY')
    if (prodSecret && previewSecret === prodSecret) return null
    return previewSecret
  }

  const secret = readRaw('TURNSTILE_SECRET_KEY')
  if (!secret) return null
  if (env === 'production' && CLOUDFLARE_TEST_SECRET_KEYS.has(secret)) {
    return null
  }
  return secret
}

export function isRevalidationAllowed(): boolean {
  return !isPreviewOrRestrictedEnvironment()
}
