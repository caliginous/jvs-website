/**
 * Central, server-controlled deployment environment policy.
 *
 * Keeps immutable compile-time build identity (substituted by Next.js via
 * `next.config.js` `env`) strictly separate from authoritative server runtime
 * identity (`VERCEL_ENV` / `VERCEL`). `NEXT_PUBLIC_VERCEL_ENV` may only tighten
 * restrictions and can never grant production permissions. Client-supplied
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

const ALLOWED_SSLMODES = new Set(['require', 'verify-full', 'verify-ca'])

const ALLOWED_PREVIEW_QUERY_PARAMS = new Set(['sslmode', 'connect_timeout'])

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

function readRuntimeServerEnv(name: 'VERCEL_ENV' | 'VERCEL' | 'NEXT_PUBLIC_VERCEL_ENV'): string | undefined {
  // Dynamic bracket access ensures Next.js DefinePlugin does not substitute
  // runtime server environment lookups with build-time constants.
  return process.env[name]
}

export function getDeploymentEnvironment(): DeploymentEnvironment {
  // Direct static accesses enable Next.js DefinePlugin compile-time substitution
  // so preview-built artefacts retain their identity regardless of runtime env.
  const buildTier = normalizeTier(process.env.JVS_BUILD_VERCEL_ENV)
  const buildIsHosted = process.env.JVS_BUILD_IS_HOSTED === '1'
  const runtimeIsHosted = (readRuntimeServerEnv('VERCEL') || '').trim() === '1'
  const isHosted = buildIsHosted || runtimeIsHosted

  const runtimeServerTier = normalizeTier(readRuntimeServerEnv('VERCEL_ENV'))
  const runtimePublicTier = normalizeTier(readRuntimeServerEnv('NEXT_PUBLIC_VERCEL_ENV'))

  if (
    buildTier === 'unknown' ||
    runtimeServerTier === 'unknown' ||
    runtimePublicTier === 'unknown'
  ) {
    return 'unknown'
  }
  // Contradictory runtime server/public envs always fail closed to 'unknown'.
  if (runtimeServerTier && runtimePublicTier && runtimeServerTier !== runtimePublicTier) {
    return 'unknown'
  }
  if (
    buildTier === 'preview' ||
    runtimeServerTier === 'preview' ||
    runtimePublicTier === 'preview'
  ) {
    return 'preview'
  }

  if (buildTier === 'production') {
    if (isHosted) {
      // Hosted production builds require explicit positive server runtime identification.
      return runtimeServerTier === 'production' ? 'production' : 'unknown'
    }
    if (runtimeServerTier === 'development') return 'unknown'
    return 'production'
  }

  if (buildTier === 'development') {
    if (isHosted) {
      // Hosted development builds require explicit positive server runtime identification.
      return runtimeServerTier === 'development' ? 'development' : 'unknown'
    }
    if (runtimeServerTier === 'production') return 'unknown'
    return 'development'
  }

  // No authoritative build-time tier was recorded.
  if (isHosted) {
    // Never grant production solely from NEXT_PUBLIC_VERCEL_ENV or missing runtime VERCEL_ENV.
    return 'unknown'
  }

  if (runtimeServerTier === 'production' || runtimeServerTier === 'development') {
    return runtimeServerTier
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

export interface CanonicalPreviewPoolConfig {
  connectionString: string
  host: string
  port: number
  database: string
  user: string
  password: string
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

function safeDecodeComponent(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

function parseStrictPreviewConfig(
  connectionString: string,
):
  | { ok: true; destination: CanonicalPostgresDestination; poolConfig: CanonicalPreviewPoolConfig }
  | { ok: false; reason: 'invalid_preview_database_url' | 'unsupported_preview_database_url' } {
  if (/[\s\0\\#]/.test(connectionString)) {
    return { ok: false, reason: 'invalid_preview_database_url' }
  }

  let parsed: URL
  try {
    parsed = new URL(connectionString)
  } catch {
    return { ok: false, reason: 'invalid_preview_database_url' }
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    return { ok: false, reason: 'invalid_preview_database_url' }
  }

  const rawHost = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '')
  if (!rawHost) {
    return { ok: false, reason: 'invalid_preview_database_url' }
  }

  const portStr = parsed.port || '5432'
  const portNum = Number(portStr)
  if (!/^\d+$/.test(portStr) || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return { ok: false, reason: 'invalid_preview_database_url' }
  }

  // Require explicit non-empty credentials so the driver never inherits PGUSER / PGPASSWORD.
  if (!parsed.username || !parsed.password) {
    return { ok: false, reason: 'invalid_preview_database_url' }
  }
  const user = safeDecodeComponent(parsed.username)
  const password = safeDecodeComponent(parsed.password)
  if (!user || !password || /[\0\r\n]/.test(user) || /[\0\r\n]/.test(password)) {
    return { ok: false, reason: 'invalid_preview_database_url' }
  }

  const strippedPath = parsed.pathname.replace(/^\/+/, '')
  if (!strippedPath || strippedPath.includes('/')) {
    return { ok: false, reason: 'invalid_preview_database_url' }
  }
  const database = safeDecodeComponent(strippedPath)
  if (!database || database.includes('/') || /[\0\r\n]/.test(database)) {
    return { ok: false, reason: 'invalid_preview_database_url' }
  }

  // Strictly validate query parameters and reject duplicates or overrides (host, user, options, etc.).
  const validatedParams = new Map<string, string>()
  for (const [rawKey, rawValue] of parsed.searchParams.entries()) {
    const key = rawKey.trim().toLowerCase()
    if (!ALLOWED_PREVIEW_QUERY_PARAMS.has(key)) {
      return { ok: false, reason: 'unsupported_preview_database_url' }
    }
    if (validatedParams.has(key)) {
      return { ok: false, reason: 'unsupported_preview_database_url' }
    }
    const value = rawValue.trim()
    if (key === 'sslmode') {
      const normalizedSsl = value.toLowerCase()
      if (!ALLOWED_SSLMODES.has(normalizedSsl)) {
        return { ok: false, reason: 'unsupported_preview_database_url' }
      }
      validatedParams.set(key, normalizedSsl)
    } else if (key === 'connect_timeout') {
      const timeout = Number(value)
      if (!/^\d+$/.test(value) || !Number.isInteger(timeout) || timeout < 1 || timeout > 120) {
        return { ok: false, reason: 'unsupported_preview_database_url' }
      }
      validatedParams.set(key, String(timeout))
    }
  }

  const isPooledOrLocalhost = rawHost === 'localhost' || rawHost.includes('-pooler.')
  if (!isPooledOrLocalhost) {
    return { ok: false, reason: 'unsupported_preview_database_url' }
  }

  // Rebuild a fresh self-contained canonical connection string rather than forwarding raw input.
  const canonicalQuery = new URLSearchParams()
  const sortedKeys = Array.from(validatedParams.keys()).sort()
  for (const key of sortedKeys) {
    canonicalQuery.set(key, validatedParams.get(key) as string)
  }
  const canonicalConnectionString =
    `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}` +
    `@${rawHost}:${portNum}/${encodeURIComponent(database)}` +
    (sortedKeys.length > 0 ? `?${canonicalQuery.toString()}` : '')

  return {
    ok: true,
    destination: {
      rawHost,
      canonicalHost: canonicalizePostgresHost(rawHost),
      port: String(portNum),
      database,
      isPooledOrLocalhost,
    },
    poolConfig: {
      connectionString: canonicalConnectionString,
      host: rawHost,
      port: portNum,
      database,
      user,
      password,
    },
  }
}

function parseAllowlistedPreviewHosts(): Set<string> {
  const raw = readRaw('PREVIEW_ALLOWED_DATABASE_HOSTS')
  const hosts = new Set<string>()
  if (!raw) return hosts
  for (const part of raw.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    if (trimmed.includes('://') || trimmed.includes('/') || trimmed.includes('@') || /\s/.test(trimmed)) {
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
      try {
        const fallback = new URL(value)
        if (fallback.hostname) {
          hosts.add(canonicalizePostgresHost(fallback.hostname))
        }
      } catch {
        // Ignore unparseable inherited value here; allowlist still gates preview.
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
  | { allowed: true; source: 'preview'; connectionString: string; poolConfig: CanonicalPreviewPoolConfig }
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

  const parsedDatabase = previewDatabaseUrl ? parseStrictPreviewConfig(previewDatabaseUrl) : null
  const parsedPostgres = previewPostgresUrl ? parseStrictPreviewConfig(previewPostgresUrl) : null

  if (parsedDatabase && !parsedDatabase.ok) {
    return { allowed: false, reason: parsedDatabase.reason }
  }
  if (parsedPostgres && !parsedPostgres.ok) {
    return { allowed: false, reason: parsedPostgres.reason }
  }

  if (parsedDatabase?.ok && parsedPostgres?.ok) {
    if (parsedDatabase.poolConfig.connectionString !== parsedPostgres.poolConfig.connectionString) {
      return { allowed: false, reason: 'contradictory_preview_database_config' }
    }
  }

  const chosen = (parsedDatabase?.ok ? parsedDatabase : parsedPostgres) as Extract<
    ReturnType<typeof parseStrictPreviewConfig>,
    { ok: true }
  >

  // Reject if destination matches any inherited production database host/alias.
  const inheritedHosts = collectInheritedProductionHosts()
  if (inheritedHosts.has(chosen.destination.canonicalHost)) {
    return { allowed: false, reason: 'preview_database_matches_production' }
  }

  // Require explicit independently configured preview endpoint allowlist so
  // isolation does not rely solely on inherited production vars remaining present.
  const allowlistedHosts = parseAllowlistedPreviewHosts()
  if (allowlistedHosts.size === 0 || !allowlistedHosts.has(chosen.destination.canonicalHost)) {
    return { allowed: false, reason: 'preview_database_not_allowlisted' }
  }

  return {
    allowed: true,
    source: 'preview',
    connectionString: chosen.poolConfig.connectionString,
    poolConfig: chosen.poolConfig,
  }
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
