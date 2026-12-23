/**
 * Central, server-controlled deployment environment policy.
 *
 * Combines immutable compile-time build identity (substituted by Next.js via
 * `next.config.js` `env`) with runtime deployment identity. Client-supplied
 * headers, cookies, query parameters, and request body fields are never consulted.
 */

export type DeploymentEnvironment =
  | 'production'
  | 'preview'
  | 'development'
  | 'local'
  | 'unknown'

type KnownTier = 'production' | 'preview' | 'development'

const KNOWN_VERCEL_ENVS = new Set<string>(['production', 'preview', 'development'])

const PROD_DB_URL_ENV_KEYS = [
  'POSTGRES_URL',
  'DATABASE_URL',
  'POSTGRES_URL_NON_POOLING',
  'POSTGRES_PRISMA_URL',
  'POSTGRES_URL_NO_SSL',
] as const

const PROD_DB_HOST_ENV_KEYS = [
  'PGHOST',
  'PGHOST_UNPOOLED',
  'POSTGRES_HOST',
  'NEON_HOST',
] as const

const CLOUDFLARE_TEST_SECRET_KEYS = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
])

function normalizeTier(raw: string | undefined): KnownTier | '' | 'unknown' {
  const value = (raw || '').trim().toLowerCase()
  if (!value) return ''
  if (KNOWN_VERCEL_ENVS.has(value)) return value as KnownTier
  return 'unknown'
}

function readRaw(name: string): string {
  return (process.env[name] || '').trim()
}

function resolveRuntimeTier(): KnownTier | '' | 'unknown' {
  // Direct static accesses keep Next.js/bundler env handling explicit.
  const vercelEnv = normalizeTier(process.env.VERCEL_ENV)
  const publicVercelEnv = normalizeTier(process.env.NEXT_PUBLIC_VERCEL_ENV)

  if (vercelEnv === 'unknown' || publicVercelEnv === 'unknown') {
    return 'unknown'
  }
  if (vercelEnv && publicVercelEnv && vercelEnv !== publicVercelEnv) {
    return 'unknown'
  }
  return vercelEnv || publicVercelEnv
}

export function getDeploymentEnvironment(): DeploymentEnvironment {
  // Direct static accesses enable Next.js DefinePlugin compile-time substitution
  // so preview-built artefacts retain their identity regardless of runtime env.
  const buildTier = normalizeTier(process.env.JVS_BUILD_VERCEL_ENV)
  const buildIsHosted = process.env.JVS_BUILD_IS_HOSTED === '1'
  const runtimeIsHosted = process.env.VERCEL === '1'
  const isHosted = buildIsHosted || runtimeIsHosted
  const runtimeTier = resolveRuntimeTier()

  if (buildTier === 'unknown' || runtimeTier === 'unknown') {
    return 'unknown'
  }
  if (buildTier === 'preview' || runtimeTier === 'preview') {
    return 'preview'
  }
  if (buildTier === 'production') {
    if (runtimeTier === 'development') return 'unknown'
    return 'production'
  }
  if (buildTier === 'development') {
    if (runtimeTier === 'production') return 'unknown'
    return 'development'
  }

  // No build-time tier was recorded.
  if (isHosted) {
    if (runtimeTier === 'production' || runtimeTier === 'development') {
      return runtimeTier
    }
    return 'unknown'
  }

  if (runtimeTier === 'production' || runtimeTier === 'development') {
    return runtimeTier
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

export interface CanonicalPostgresDestination {
  rawHost: string
  canonicalHost: string
  port: string
  database: string
  isPooledOrLocalhost: boolean
}

export function canonicalizePostgresHost(hostname: string): string {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, '')
  // Treat Neon pooled and direct endpoint aliases as the same logical database endpoint.
  const neonPoolerMatch = normalized.match(/^(.+)-pooler\.(.+\.neon\.tech)$/)
  if (neonPoolerMatch) {
    return `${neonPoolerMatch[1]}.${neonPoolerMatch[2]}`
  }
  return normalized
}

export function parsePostgresDestination(
  connectionString: string,
): CanonicalPostgresDestination | null {
  try {
    const parsed = new URL(connectionString)
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      return null
    }
    const rawHost = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '')
    if (!rawHost) return null

    const port = parsed.port || '5432'
    const decodedPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, '').replace(/\/+$/, '')
    if (!decodedPath) return null

    const canonicalHost = canonicalizePostgresHost(rawHost)
    // Match @vercel/postgres createPool() requirements without inspecting query/auth strings.
    const isPooledOrLocalhost = rawHost === 'localhost' || rawHost.includes('-pooler.')

    return {
      rawHost,
      canonicalHost,
      port,
      database: decodedPath,
      isPooledOrLocalhost,
    }
  } catch {
    return null
  }
}

function parseAllowlistedPreviewHosts(): Set<string> {
  const raw = readRaw('PREVIEW_ALLOWED_DATABASE_HOSTS')
  const hosts = new Set<string>()
  if (!raw) return hosts
  for (const part of raw.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    if (trimmed.includes('://') || trimmed.includes('/') || trimmed.includes('@')) {
      return new Set()
    }
    hosts.add(canonicalizePostgresHost(trimmed))
  }
  return hosts
}

function collectInheritedProductionHosts(): Set<string> {
  const hosts = new Set<string>()

  for (const key of PROD_DB_URL_ENV_KEYS) {
    const value = readRaw(key)
    if (!value) continue
    const parsed = parsePostgresDestination(value)
    if (parsed) {
      hosts.add(parsed.canonicalHost)
    } else {
      // Malformed inherited DB URL cannot be trusted as safe for comparison.
      try {
        const fallback = new URL(value)
        if (fallback.hostname) {
          hosts.add(canonicalizePostgresHost(fallback.hostname))
        }
      } catch {
        // Handled separately when enforcing preview DB isolation.
      }
    }
  }

  for (const key of PROD_DB_HOST_ENV_KEYS) {
    const value = readRaw(key)
    if (!value) continue
    hosts.add(canonicalizePostgresHost(value))
  }

  return hosts
}

export type DatabaseResolution =
  | { allowed: true; source: 'default' }
  | { allowed: true; source: 'preview'; connectionString: string }
  | {
      allowed: false
      reason:
        | 'preview_database_not_configured'
        | 'invalid_preview_database_url'
        | 'unsupported_preview_database_url'
        | 'contradictory_preview_database_config'
        | 'preview_database_matches_production'
        | 'preview_database_not_allowlisted'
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

  const destDatabase = previewDatabaseUrl ? parsePostgresDestination(previewDatabaseUrl) : null
  const destPostgres = previewPostgresUrl ? parsePostgresDestination(previewPostgresUrl) : null

  if ((previewDatabaseUrl && !destDatabase) || (previewPostgresUrl && !destPostgres)) {
    return { allowed: false, reason: 'invalid_preview_database_url' }
  }

  if (destDatabase && destPostgres) {
    if (
      destDatabase.canonicalHost !== destPostgres.canonicalHost ||
      destDatabase.port !== destPostgres.port ||
      destDatabase.database !== destPostgres.database
    ) {
      return { allowed: false, reason: 'contradictory_preview_database_config' }
    }
  }

  const connectionString = previewDatabaseUrl || previewPostgresUrl
  const destination = (destDatabase || destPostgres) as CanonicalPostgresDestination

  if (!destination.isPooledOrLocalhost) {
    return { allowed: false, reason: 'unsupported_preview_database_url' }
  }

  // Reject if destination matches any inherited production database host/alias.
  const inheritedHosts = collectInheritedProductionHosts()
  if (inheritedHosts.has(destination.canonicalHost)) {
    return { allowed: false, reason: 'preview_database_matches_production' }
  }

  // Require explicit independently configured preview endpoint allowlist so
  // isolation does not rely solely on inherited production vars remaining present.
  const allowlistedHosts = parseAllowlistedPreviewHosts()
  if (allowlistedHosts.size === 0 || !allowlistedHosts.has(destination.canonicalHost)) {
    return { allowed: false, reason: 'preview_database_not_allowlisted' }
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
