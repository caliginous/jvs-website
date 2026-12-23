import { isMailchimpAllowed } from './envPolicy'
import { logOperationalEvent } from './safeLog'

export const NEWSLETTER_AUDIENCE_ID = '77ab04b46d'
export const EVENTS_AUDIENCE_ID = '425c97ec23'

export type MailchimpAudienceKey = 'newsletter' | 'events'

export type MailchimpOutcome =
  | 'accepted'
  | 'member_exists'
  | 'misconfigured'
  | 'rejected'
  | 'unavailable'
  | 'timeout'

export interface MailchimpSubscriptionResult {
  success: boolean
  alreadySubscribed: boolean
  outcome: MailchimpOutcome
  httpStatus?: number
  error?: string
}

const MAILCHIMP_TIMEOUT_MS = 10_000
const SERVER_PREFIX_RE = /^[a-z0-9-]+$/i

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  )
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function isConfirmedPendingMemberResponse(
  responseData: Record<string, unknown> | null,
  expectedEmail: string,
  expectedListId: string,
): boolean {
  if (!responseData) return false

  // Validate optional success/ok indicators strictly as boolean true when supplied.
  if (
    hasOwn(responseData, 'success') &&
    responseData.success !== undefined &&
    responseData.success !== true
  ) {
    return false
  }
  if (
    hasOwn(responseData, 'ok') &&
    responseData.ok !== undefined &&
    responseData.ok !== true
  ) {
    return false
  }
  if (
    hasOwn(responseData, 'error') &&
    responseData.error !== undefined &&
    responseData.error !== null &&
    responseData.error !== false
  ) {
    return false
  }
  if (
    hasOwn(responseData, 'errors') &&
    responseData.errors !== undefined &&
    (!Array.isArray(responseData.errors) || responseData.errors.length > 0)
  ) {
    return false
  }

  // Require the documented Mailchimp create-member pending status.
  if (responseData.status !== 'pending') return false

  // Validate supplied identity fields whenever present.
  if (hasOwn(responseData, 'email_address') && responseData.email_address !== undefined) {
    if (
      typeof responseData.email_address !== 'string' ||
      /[\r\n]/.test(responseData.email_address) ||
      normalizeEmail(responseData.email_address) !== normalizeEmail(expectedEmail)
    ) {
      return false
    }
  }

  if (hasOwn(responseData, 'list_id') && responseData.list_id !== undefined) {
    if (typeof responseData.list_id !== 'string' || responseData.list_id !== expectedListId) {
      return false
    }
  }

  return true
}

export function isMailchimpConfigured(): boolean {
  if (!isMailchimpAllowed()) return false
  const apiKey = (process.env.MAILCHIMP_API_KEY || '').trim()
  const serverPrefix = (process.env.MAILCHIMP_SERVER_PREFIX || 'us4').trim()
  return apiKey.length > 0 && SERVER_PREFIX_RE.test(serverPrefix)
}

function audienceFromListId(listId: string): MailchimpAudienceKey | undefined {
  if (listId === NEWSLETTER_AUDIENCE_ID) return 'newsletter'
  if (listId === EVENTS_AUDIENCE_ID) return 'events'
  return undefined
}

export async function subscribeToMailchimpList(options: {
  email: string
  listId: string
  listName: string
  source: string
  tags: string[]
  requestId?: string
  route?: string
}): Promise<MailchimpSubscriptionResult> {
  const route = options.route ?? 'mailchimp'
  const audience = audienceFromListId(options.listId)
  const requestId = options.requestId

  if (!isMailchimpAllowed()) {
    logOperationalEvent({
      route,
      operation: 'mailchimp_subscribe',
      outcome: 'misconfigured',
      audience,
      requestId,
    })
    return {
      success: false,
      alreadySubscribed: false,
      outcome: 'misconfigured',
      error: 'Subscription service disabled in this environment',
    }
  }

  const apiKey = (process.env.MAILCHIMP_API_KEY || '').trim()
  const serverPrefix = (process.env.MAILCHIMP_SERVER_PREFIX || 'us4').trim()

  if (!apiKey || !SERVER_PREFIX_RE.test(serverPrefix)) {
    logOperationalEvent({
      route,
      operation: 'mailchimp_subscribe',
      outcome: 'misconfigured',
      audience,
      requestId,
    })
    return {
      success: false,
      alreadySubscribed: false,
      outcome: 'misconfigured',
      error: 'Subscription service is not configured',
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MAILCHIMP_TIMEOUT_MS)

  try {
    const response = await fetch(
      `https://${serverPrefix}.api.mailchimp.com/3.0/lists/${options.listId}/members`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${btoa(`anystring:${apiKey}`)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email_address: options.email,
          status: 'pending',
          tags: options.tags,
          merge_fields: { SOURCE: options.source },
        }),
        signal: controller.signal,
      },
    )

    let responseData: Record<string, unknown> | null = null
    try {
      const parsed = await response.json()
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        responseData = parsed as Record<string, unknown>
      }
    } catch {
      responseData = null
    }

    if (response.ok) {
      if (!isConfirmedPendingMemberResponse(responseData, options.email, options.listId)) {
        logOperationalEvent({
          route,
          operation: 'mailchimp_subscribe',
          outcome: 'unavailable',
          status: response.status,
          audience,
          requestId,
        })
        return {
          success: false,
          alreadySubscribed: false,
          outcome: 'unavailable',
          httpStatus: response.status,
          error: 'Unconfirmed provider response',
        }
      }

      logOperationalEvent({
        route,
        operation: 'mailchimp_subscribe',
        outcome: 'accepted',
        status: response.status,
        audience,
        requestId,
      })
      return {
        success: true,
        alreadySubscribed: false,
        outcome: 'accepted',
        httpStatus: response.status,
      }
    }

    if (response.status === 400 && responseData?.title === 'Member Exists') {
      // Do not interpret generic "Member Exists" as proof of an active subscription.
      logOperationalEvent({
        route,
        operation: 'mailchimp_subscribe',
        outcome: 'member_exists',
        status: response.status,
        audience,
        requestId,
      })
      return {
        success: true,
        alreadySubscribed: true,
        outcome: 'member_exists',
        httpStatus: response.status,
      }
    }

    const isTemporaryStatus =
      response.status === 408 ||
      response.status === 429 ||
      (response.status >= 500 && response.status <= 599)
    const outcome: MailchimpOutcome = isTemporaryStatus ? 'unavailable' : 'rejected'

    logOperationalEvent({
      route,
      operation: 'mailchimp_subscribe',
      outcome,
      status: response.status,
      audience,
      requestId,
    })

    return {
      success: false,
      alreadySubscribed: false,
      outcome,
      httpStatus: response.status,
      error: outcome === 'unavailable' ? 'Subscription service unavailable' : 'Subscription request rejected',
    }
  } catch (error) {
    const outcome: MailchimpOutcome = isAbortError(error) ? 'timeout' : 'unavailable'
    logOperationalEvent({
      route,
      operation: 'mailchimp_subscribe',
      outcome,
      audience,
      requestId,
    })
    return {
      success: false,
      alreadySubscribed: false,
      outcome,
      error: outcome === 'timeout' ? 'Provider request timed out' : 'Subscription service unavailable',
    }
  } finally {
    clearTimeout(timer)
  }
}
