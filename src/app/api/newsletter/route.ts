import { NextRequest, NextResponse } from 'next/server'
import {
  EVENTS_AUDIENCE_ID,
  isMailchimpConfigured,
  MailchimpSubscriptionResult,
  NEWSLETTER_AUDIENCE_ID,
  subscribeToMailchimpList,
} from '@/lib/mailchimp'
import {
  formatPartialNewsletterMessage,
  NEWSLETTER_ACCEPTED_MESSAGE,
  NEWSLETTER_FAILURE_MESSAGE,
  NEWSLETTER_UNCERTAIN_MESSAGE,
  NEWSLETTER_VERIFICATION_FAILURE_MESSAGE,
  NewsletterApiResponse,
  NewsletterAudienceKey,
} from '@/lib/newsletterOutcome'
import { createRequestId, logOperationalEvent } from '@/lib/safeLog'
import { verifyTurnstile } from '@/lib/turnstile'

export const runtime = 'edge'

const ROUTE = '/api/newsletter'
const EMAIL_RE = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/

function isValidEmail(value: string): boolean {
  if (!value || value.length > 254 || /[\r\n]/.test(value)) return false
  return EMAIL_RE.test(value)
}

function respond(payload: NewsletterApiResponse, status: number) {
  return NextResponse.json(payload, { status })
}

export async function POST(request: NextRequest) {
  const requestId = createRequestId()

  try {
    let parsed: unknown
    try {
      parsed = await request.json()
    } catch {
      logOperationalEvent({
        route: ROUTE,
        operation: 'parse_request',
        outcome: 'invalid_input',
        requestId,
      })
      return respond(
        {
          outcome: 'invalid_input',
          acceptedAudiences: [],
          failedAudiences: [],
          error: 'Invalid request body',
        },
        400,
      )
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return respond(
        {
          outcome: 'invalid_input',
          acceptedAudiences: [],
          failedAudiences: [],
          error: 'Invalid request body',
        },
        400,
      )
    }

    const body = parsed as Record<string, unknown>
    const email = typeof body.email === 'string' ? body.email.trim() : ''
    const turnstileToken = typeof body.turnstileToken === 'string' ? body.turnstileToken.trim() : ''

    if (!isValidEmail(email)) {
      return respond(
        {
          outcome: 'invalid_input',
          acceptedAudiences: [],
          failedAudiences: [],
          error: 'Valid email address is required',
        },
        400,
      )
    }

    // Validate audience flags strictly as booleans. Never treat strings like "false" as consent.
    const hasNewsletterFlag = Object.prototype.hasOwnProperty.call(body, 'subscribeNewsletter')
    const hasEventsFlag = Object.prototype.hasOwnProperty.call(body, 'subscribeEvents')
    if (
      (hasNewsletterFlag && typeof body.subscribeNewsletter !== 'boolean') ||
      (hasEventsFlag && typeof body.subscribeEvents !== 'boolean')
    ) {
      return respond(
        {
          outcome: 'invalid_input',
          acceptedAudiences: [],
          failedAudiences: [],
          error: 'Invalid subscription selection',
        },
        400,
      )
    }

    const subscribeNewsletter = body.subscribeNewsletter === true
    const subscribeEvents = body.subscribeEvents === true

    if (!subscribeNewsletter && !subscribeEvents) {
      return respond(
        {
          outcome: 'invalid_input',
          acceptedAudiences: [],
          failedAudiences: [],
          error: 'Please select at least one subscription option',
        },
        400,
      )
    }

    if (!turnstileToken) {
      return respond(
        {
          outcome: 'invalid_input',
          acceptedAudiences: [],
          failedAudiences: [],
          error: 'Please complete the security verification',
        },
        400,
      )
    }

    const turnstileVerdict = await verifyTurnstile(turnstileToken)
    if (turnstileVerdict !== 'ok') {
      logOperationalEvent({
        route: ROUTE,
        operation: 'turnstile_verify',
        outcome: turnstileVerdict,
        requestId,
      })
      if (turnstileVerdict === 'misconfigured') {
        return respond(
          {
            outcome: 'misconfigured',
            acceptedAudiences: [],
            failedAudiences: [],
            uncertain: false,
            phase: 'config',
            error: 'Server misconfigured',
          },
          500,
        )
      }
      if (turnstileVerdict === 'unavailable') {
        return respond(
          {
            outcome: 'unavailable',
            acceptedAudiences: [],
            failedAudiences: [],
            uncertain: false,
            phase: 'verification',
            error: NEWSLETTER_VERIFICATION_FAILURE_MESSAGE,
          },
          503,
        )
      }
      return respond(
        {
          outcome: 'rejected',
          acceptedAudiences: [],
          failedAudiences: [],
          uncertain: false,
          phase: 'verification',
          error: NEWSLETTER_VERIFICATION_FAILURE_MESSAGE,
        },
        400,
      )
    }

    // Fail closed with 503 before issuing any Mailchimp request when unconfigured.
    if (!isMailchimpConfigured()) {
      logOperationalEvent({
        route: ROUTE,
        operation: 'mailchimp_config',
        outcome: 'misconfigured',
        requestId,
      })
      return respond(
        {
          outcome: 'misconfigured',
          acceptedAudiences: [],
          failedAudiences: [],
          uncertain: false,
          phase: 'config',
          error: NEWSLETTER_FAILURE_MESSAGE,
        },
        503,
      )
    }

    const tasks: Array<{
      key: NewsletterAudienceKey
      promise: Promise<MailchimpSubscriptionResult>
    }> = []

    if (subscribeNewsletter) {
      tasks.push({
        key: 'newsletter',
        promise: subscribeToMailchimpList({
          email,
          listId: NEWSLETTER_AUDIENCE_ID,
          listName: 'Newsletter',
          source: 'Website Footer',
          tags: ['website', 'footer-signup'],
          route: ROUTE,
          requestId,
        }),
      })
    }

    if (subscribeEvents) {
      tasks.push({
        key: 'events',
        promise: subscribeToMailchimpList({
          email,
          listId: EVENTS_AUDIENCE_ID,
          listName: 'Events',
          source: 'Website Footer',
          tags: ['website', 'footer-signup'],
          route: ROUTE,
          requestId,
        }),
      })
    }

    const settled = await Promise.all(
      tasks.map(async (task) => ({ key: task.key, result: await task.promise })),
    )

    const acceptedAudiences: NewsletterAudienceKey[] = []
    const failedAudiences: NewsletterAudienceKey[] = []
    const uncertainAudiences: NewsletterAudienceKey[] = []
    let hasTimeout = false
    let hasUnavailable = false

    for (const entry of settled) {
      if (entry.result.success) {
        acceptedAudiences.push(entry.key)
      } else {
        failedAudiences.push(entry.key)
        if (entry.result.outcome === 'timeout') {
          hasTimeout = true
          uncertainAudiences.push(entry.key)
        } else if (entry.result.outcome === 'unavailable') {
          hasUnavailable = true
          uncertainAudiences.push(entry.key)
        }
      }
    }

    if (failedAudiences.length === 0) {
      return respond(
        {
          outcome: 'accepted',
          acceptedAudiences,
          failedAudiences: [],
          uncertainAudiences: [],
          uncertain: false,
          phase: 'provider',
          message: NEWSLETTER_ACCEPTED_MESSAGE,
        },
        200,
      )
    }

    const uncertain = uncertainAudiences.length > 0

    if (acceptedAudiences.length > 0) {
      return respond(
        {
          outcome: 'partial',
          acceptedAudiences,
          failedAudiences,
          uncertainAudiences,
          uncertain,
          phase: 'provider',
          message: formatPartialNewsletterMessage(failedAudiences, uncertain),
        },
        207,
      )
    }

    const overallOutcome = hasTimeout ? 'timeout' : hasUnavailable ? 'unavailable' : 'rejected'
    const status = uncertain ? 503 : 502
    return respond(
      {
        outcome: overallOutcome,
        acceptedAudiences: [],
        failedAudiences,
        uncertainAudiences,
        uncertain,
        phase: 'provider',
        error: uncertain ? NEWSLETTER_UNCERTAIN_MESSAGE : NEWSLETTER_FAILURE_MESSAGE,
      },
      status,
    )
  } catch {
    logOperationalEvent({
      route: ROUTE,
      operation: 'handler',
      outcome: 'internal_error',
      requestId,
    })
    return respond(
      {
        outcome: 'unavailable',
        acceptedAudiences: [],
        failedAudiences: [],
        error: NEWSLETTER_FAILURE_MESSAGE,
      },
      500,
    )
  }
}
