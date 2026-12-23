import { getTurnstileSecretKey } from './envPolicy'

export type TurnstileResult = 'ok' | 'rejected' | 'misconfigured' | 'unavailable'

const CREDENTIAL_ERRORS = new Set([
  'missing-input-secret',
  'invalid-input-secret',
  'invalid-widget-id',
  'invalid-parsed-secret',
])

const PROVIDER_ERRORS = new Set(['internal-error', 'bad-request'])
const TURNSTILE_TIMEOUT_MS = 8_000
const TURNSTILE_MAX_TOKEN_LENGTH = 2048

type SiteverifyBody = {
  success?: unknown
  'error-codes'?: unknown
}

export async function verifyTurnstile(token: string): Promise<TurnstileResult> {
  if (typeof token !== 'string') return 'rejected'
  const trimmedToken = token.trim()
  if (!trimmedToken || trimmedToken.length > TURNSTILE_MAX_TOKEN_LENGTH) return 'rejected'

  const secret = getTurnstileSecretKey()
  if (!secret) return 'misconfigured'

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS)

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: trimmedToken }),
      signal: controller.signal,
    })

    let result: SiteverifyBody | null = null
    try {
      const parsed = await response.json()
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        result = parsed as SiteverifyBody
      }
    } catch {
      return 'unavailable'
    }

    if (!result) return 'unavailable'

    const hasErrorCodes =
      Object.prototype.hasOwnProperty.call(result, 'error-codes') &&
      result['error-codes'] !== undefined
    let codes: string[] = []
    if (hasErrorCodes) {
      const rawCodes = result['error-codes']
      if (
        !Array.isArray(rawCodes) ||
        !rawCodes.every((code) => typeof code === 'string' && code.trim().length > 0)
      ) {
        return 'unavailable'
      }
      codes = rawCodes.map((code) => code.trim())
    }

    if (codes.some((code) => CREDENTIAL_ERRORS.has(code))) return 'misconfigured'
    if (!response.ok || codes.some((code) => PROVIDER_ERRORS.has(code))) return 'unavailable'
    if (typeof result.success !== 'boolean') return 'unavailable'
    if (result.success === true) {
      // Reject contradictory success responses that also include non-empty error codes.
      return codes.length === 0 ? 'ok' : 'rejected'
    }
    return 'rejected'
  } catch {
    return 'unavailable'
  } finally {
    clearTimeout(timer)
  }
}
