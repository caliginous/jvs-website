export type TurnstileResult = 'ok' | 'rejected' | 'misconfigured' | 'unavailable'

const CREDENTIAL_ERRORS = new Set([
  'missing-input-secret',
  'invalid-input-secret',
  'invalid-widget-id',
  'invalid-parsed-secret',
])

const PROVIDER_ERRORS = new Set(['internal-error', 'bad-request'])

type SiteverifyBody = {
  success?: boolean
  'error-codes'?: string[]
}

export async function verifyTurnstile(token: string): Promise<TurnstileResult> {
  if (!token) return 'rejected'
  const secret = process.env.TURNSTILE_SECRET_KEY
  if (!secret) return 'misconfigured'
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: token }),
    })
    let result: SiteverifyBody = {}
    try {
      result = (await response.json()) as SiteverifyBody
    } catch {
      return 'unavailable'
    }
    const codes = Array.isArray(result['error-codes']) ? result['error-codes'] : []
    if (codes.some((code) => CREDENTIAL_ERRORS.has(code))) return 'misconfigured'
    if (!response.ok || codes.some((code) => PROVIDER_ERRORS.has(code))) return 'unavailable'
    return result.success === true ? 'ok' : 'rejected'
  } catch {
    return 'unavailable'
  }
}
