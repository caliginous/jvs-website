/**
 * Client-safe Cloudflare Turnstile site-key policy.
 *
 * Never imports server modules or references server secret environment variables.
 * Production uses its real site key and rejects Cloudflare test dummy keys.
 * Preview/unknown environments use only NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY
 * and never fall back to the production key.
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

function resolveClientEnvironment(): 'production' | 'preview' | 'development' | 'local' | 'unknown' {
  const publicVercelEnv = (process.env.NEXT_PUBLIC_VERCEL_ENV || '').trim().toLowerCase()
  const domEnv =
    typeof document !== 'undefined'
      ? (document.documentElement?.dataset?.jvsEnv || '').trim().toLowerCase()
      : ''

  if (publicVercelEnv && !KNOWN_ENVS.has(publicVercelEnv)) {
    return 'unknown'
  }
  if (domEnv === 'preview' || publicVercelEnv === 'preview') {
    return 'preview'
  }
  if (publicVercelEnv === 'production' || publicVercelEnv === 'development') {
    return publicVercelEnv
  }
  return 'local'
}

export function getClientTurnstileSiteKey(): string {
  const env = resolveClientEnvironment()
  if (env === 'unknown') return ''

  if (env === 'preview') {
    const previewKey = (process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY || '').trim()
    if (!previewKey || previewKey === PRODUCTION_TURNSTILE_SITE_KEY) return ''
    return previewKey
  }

  const configuredKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim()
  const effectiveKey = configuredKey || PRODUCTION_TURNSTILE_SITE_KEY
  if (env === 'production' && CLOUDFLARE_TEST_SITE_KEYS.has(effectiveKey)) {
    return ''
  }
  return effectiveKey
}
