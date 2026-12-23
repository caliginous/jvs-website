import { isMailgunAllowed } from './envPolicy'
import { logOperationalEvent } from './safeLog'

export interface EmailData {
  from: string
  fromEmail: string
  to: string
  subject: string
  text: string
}

export type EmailOutcome =
  | 'accepted'
  | 'invalid_input'
  | 'misconfigured'
  | 'rejected'
  | 'unavailable'
  | 'timeout'

export interface EmailSendResult {
  success: boolean
  outcome: EmailOutcome
  httpStatus?: number
  message?: string
  error?: string
  messageId?: string
}

interface MailgunEnv {
  JVS_SECRETS?: {
    get: (key: string) => Promise<string | null>
  }
}

interface MailgunResponseBody {
  id?: unknown
}

const MAILGUN_ENDPOINT = 'https://api.eu.mailgun.net/v3/jvs.org.uk/messages'
const MAILGUN_TIMEOUT_MS = 10_000

// Strict RFC 5322-ish email validation sufficient for header fields.
const EMAIL_RE = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/

function stripCrLf(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim()
}

function isValidEmail(value: string): boolean {
  if (typeof value !== 'string') return false
  if (value.length > 254) return false
  if (/[\r\n]/.test(value)) return false
  return EMAIL_RE.test(value)
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  )
}

export async function sendEmailViaMailgun(
  emailData: EmailData,
  env?: MailgunEnv,
  options?: { requestId?: string; route?: string },
): Promise<EmailSendResult> {
  const route = options?.route ?? 'email'
  const requestId = options?.requestId

  // Validate visitor Reply-To and server destination separately so an invalid
  // configured recipient surfaces as service misconfiguration (503), never 400.
  if (!isValidEmail(emailData.fromEmail)) {
    logOperationalEvent({ route, operation: 'mailgun_send', outcome: 'invalid_input', requestId })
    return { success: false, outcome: 'invalid_input', error: 'Invalid email address' }
  }
  if (!isValidEmail(emailData.to)) {
    logOperationalEvent({ route, operation: 'mailgun_config', outcome: 'misconfigured', requestId })
    return {
      success: false,
      outcome: 'misconfigured',
      error: 'Email service not configured',
    }
  }
  const safeFromName = stripCrLf(emailData.from || 'Contact Form').slice(0, 100)
  const safeSubject = stripCrLf(emailData.subject || '(no subject)').slice(0, 200)

  if (!isMailgunAllowed()) {
    logOperationalEvent({ route, operation: 'mailgun_config', outcome: 'misconfigured', requestId })
    return {
      success: false,
      outcome: 'misconfigured',
      error: 'Email service disabled in this environment',
    }
  }

  let mailgunApiKey: string | null = null
  if (env?.JVS_SECRETS) {
    try {
      mailgunApiKey = await env.JVS_SECRETS.get('MAILGUN_API_KEY')
    } catch {
      logOperationalEvent({ route, operation: 'mailgun_config', outcome: 'misconfigured', requestId })
      return {
        success: false,
        outcome: 'misconfigured',
        error: 'Email service unavailable',
      }
    }
  } else {
    mailgunApiKey = (process.env.MAILGUN_API_KEY || '').trim() || null
  }

  if (!mailgunApiKey) {
    logOperationalEvent({ route, operation: 'mailgun_config', outcome: 'misconfigured', requestId })
    return {
      success: false,
      outcome: 'misconfigured',
      error: 'Email service not configured',
    }
  }

  // Create form data using Web API FormData (works in Edge Runtime). Always send
  // From as a fixed on-domain address; put the untrusted sender email in Reply-To.
  const configuredFrom = (process.env.MAILGUN_FROM_ADDRESS || 'noreply@jvs.org.uk').trim()
  const fromHeader = isValidEmail(configuredFrom)
    ? `${safeFromName} <${configuredFrom}>`
    : 'JVS Website <noreply@jvs.org.uk>'

  const formData = new FormData()
  formData.append('from', fromHeader)
  formData.append('to', emailData.to)
  formData.append('subject', safeSubject)
  formData.append('text', emailData.text)
  formData.append('h:Reply-To', emailData.fromEmail)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MAILGUN_TIMEOUT_MS)

  try {
    const response = await fetch(MAILGUN_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`api:${mailgunApiKey}`)}`,
      },
      body: formData,
      signal: controller.signal,
    })

    if (!response.ok) {
      const outcome: EmailOutcome =
        response.status === 408 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504
          ? 'unavailable'
          : 'rejected'
      logOperationalEvent({
        route,
        operation: 'mailgun_send',
        outcome,
        status: response.status,
        requestId,
      })
      return {
        success: false,
        outcome,
        httpStatus: response.status,
        error: `HTTP ${response.status}`,
      }
    }

    let responseData: MailgunResponseBody | null = null
    try {
      const parsed = await response.json()
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        responseData = parsed as MailgunResponseBody
      }
    } catch {
      responseData = null
    }

    if (!responseData || typeof responseData.id !== 'string' || !responseData.id.trim()) {
      logOperationalEvent({
        route,
        operation: 'mailgun_send',
        outcome: 'unavailable',
        status: response.status,
        requestId,
      })
      return {
        success: false,
        outcome: 'unavailable',
        httpStatus: response.status,
        error: 'Unconfirmed provider response',
      }
    }

    logOperationalEvent({
      route,
      operation: 'mailgun_send',
      outcome: 'accepted',
      status: response.status,
      requestId,
    })

    return {
      success: true,
      outcome: 'accepted',
      httpStatus: response.status,
      message: 'Email accepted for delivery',
      messageId: responseData.id,
    }
  } catch (error) {
    const outcome: EmailOutcome = isAbortError(error) ? 'timeout' : 'unavailable'
    logOperationalEvent({ route, operation: 'mailgun_send', outcome, requestId })
    return {
      success: false,
      outcome,
      error: outcome === 'timeout' ? 'Provider request timed out' : 'Provider unavailable',
    }
  } finally {
    clearTimeout(timer)
  }
}
