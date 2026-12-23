/**
 * Client-safe Cloudflare Turnstile site-key policy.
 *
 * Never imports server modules or references server secret environment variables.
 * Uses build-time substituted deployment identity alongside runtime/DOM checks.
 * Production uses its real site key and rejects Cloudflare test dummy keys.
 * Preview/unknown environments use only NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY
 * and reject reuse of either the hardcoded default or configured production key.
 */

export const PRODUCTION_TURNSTILE_SITE_KEY = '0x4AAAAAAB3p-V-5tOja4wWN'

const CLOUDFLARE_TEST_SITE_KEYS = new Set([
  '1x00000000000000000000AA',
  '2x00000000000000000000AA',
  '3x00000000000000000000AA',
  '1x00000000000000000000BB',
  '2x00000000000000000000BB',
])

const KNOWN_ENVS = new Set(['production', 'preview', 'development'])

function normalizeTier(raw: string | undefined): 'production' | 'preview' | 'development' | '' | 'unknown' {
  const value = (raw || '').trim().toLowerCase()
  if (!value) return ''
  if (KNOWN_ENVS.has(value)) return value as 'production' | 'preview' | 'development'
  return 'unknown'
}

function resolveClientEnvironment(): 'production' | 'preview' | 'development' | 'local' | 'unknown' {
  const buildTier = normalizeTier(process.env.JVS_BUILD_VERCEL_ENV)
  const buildIsHosted = process.env.JVS_BUILD_IS_HOSTED === '1'
  const publicVercelEnv = normalizeTier(process.env.NEXT_PUBLIC_VERCEL_ENV)
  const domEnv =
    typeof document !== 'undefined'
      ? (document.documentElement?.dataset?.jvsEnv || '').trim().toLowerCase()
      : ''

  if (buildTier === 'unknown' || publicVercelEnv === 'unknown') {
    return 'unknown'
  }
  if (buildTier === 'preview' || publicVercelEnv === 'preview' || domEnv === 'preview') {
    return 'preview'
  }
  if (buildTier === 'production') {
    if (publicVercelEnv === 'development') return 'unknown'
    return 'production'
  }
  if (buildTier === 'development') {
    if (publicVercelEnv === 'production') return 'unknown'
    return 'development'
  }
  if (buildIsHosted) {
    if (publicVercelEnv === 'production' || publicVercelEnv === 'development') {
      return publicVercelEnv
    }
    return 'unknown'
  }
  if (publicVercelEnv === 'production' || publicVercelEnv === 'development') {
    return publicVercelEnv
  }
  return 'local'
}

export function getClientTurnstileSiteKey(): string {
  const env = resolveClientEnvironment()
  if (env === 'unknown') return ''

  const configuredProdKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim()
  const effectiveProdKey = configuredProdKey || PRODUCTION_TURNSTILE_SITE_KEY

  if (env === 'preview') {
    const previewKey = (process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY || '').trim()
    if (
      !previewKey ||
      previewKey === PRODUCTION_TURNSTILE_SITE_KEY ||
      previewKey === effectiveProdKey
    ) {
      return ''
    }
    return previewKey
  }

  if (env === 'production' && CLOUDFLARE_TEST_SITE_KEYS.has(effectiveProdKey)) {
    return ''
  }
  return effectiveProdKey
}
