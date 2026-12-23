import { NextRequest, NextResponse } from 'next/server'
import { sendEmailViaMailgun } from '@/lib/email'
import { createRequestId, logOperationalEvent } from '@/lib/safeLog'
import { verifyTurnstile } from '@/lib/turnstile'

export const runtime = 'edge'

const ROUTE = '/api/venue-hire'
const DELIVERY_FAILURE_MESSAGE =
  "We couldn't confirm that your message was sent. Please try again or email info@jvs.org.uk."

function readStringField(body: Record<string, unknown>, key: string): string {
  const value = body[key]
  return typeof value === 'string' ? value.trim() : ''
}

export async function POST(request: NextRequest, _context?: { params?: unknown }) {
  void _context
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
      return NextResponse.json(
        { outcome: 'invalid_input', error: 'Invalid request body' },
        { status: 400 },
      )
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json(
        { outcome: 'invalid_input', error: 'Invalid request body' },
        { status: 400 },
      )
    }

    const body = parsed as Record<string, unknown>
    const name = readStringField(body, 'name')
    const organization = readStringField(body, 'organization')
    const mobile = readStringField(body, 'mobile')
    const email = readStringField(body, 'email')
    const spaces = readStringField(body, 'spaces')
    const dates = readStringField(body, 'dates')
    const times = readStringField(body, 'times')
    const message = readStringField(body, 'message')
    const turnstileToken = readStringField(body, 'turnstileToken')

    if (!name || !email || !mobile || !spaces || !dates || !times || !message) {
      return NextResponse.json(
        { outcome: 'invalid_input', error: 'Missing required fields' },
        { status: 400 },
      )
    }

    if (!turnstileToken) {
      return NextResponse.json(
        { outcome: 'invalid_input', error: 'Please complete the security verification' },
        { status: 400 },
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
        return NextResponse.json(
          { outcome: 'misconfigured', error: 'Server misconfigured' },
          { status: 500 },
        )
      }
      if (turnstileVerdict === 'unavailable') {
        return NextResponse.json(
          {
            outcome: 'unavailable',
            error: 'Security verification is temporarily unavailable. Please try again.',
          },
          { status: 503 },
        )
      }
      return NextResponse.json(
        { outcome: 'rejected', error: 'Security verification failed. Please try again.' },
        { status: 400 },
      )
    }

    const emailContent = `
New Venue Hire Quote Request

Name: ${name}
Organization: ${organization || 'Not specified'}
Email: ${email}
Mobile: ${mobile}

Requested Spaces: ${spaces}
Preferred Dates: ${dates}
Preferred Times: ${times}

Event Details:
${message}

---
This enquiry was submitted via the JVS website venue hire form.
Please respond within 2 working days.
    `

    const env = (request as { cf?: { env?: { JVS_SECRETS?: { get: (key: string) => Promise<string | null> } } } }).cf?.env
      || (globalThis as { env?: { JVS_SECRETS?: { get: (key: string) => Promise<string | null> } } }).env

    const emailResult = await sendEmailViaMailgun(
      {
        from: name,
        fromEmail: email,
        to: process.env.VENUE_HIRE_EMAIL ? process.env.VENUE_HIRE_EMAIL.trim() : 'info@jvs.org.uk',
        subject: 'New Venue Hire Quote Request',
        text: emailContent,
      },
      env,
      { route: ROUTE, requestId },
    )

    if (!emailResult.success) {
      if (emailResult.outcome === 'invalid_input') {
        return NextResponse.json(
          { outcome: 'invalid_input', error: 'Please check your email address and try again.' },
          { status: 400 },
        )
      }
      const status = emailResult.outcome === 'rejected' ? 502 : 503
      return NextResponse.json(
        { outcome: emailResult.outcome, error: DELIVERY_FAILURE_MESSAGE },
        { status },
      )
    }

    return NextResponse.json(
      { ok: true, outcome: 'accepted', message: 'Quote request submitted successfully' },
      { status: 200 },
    )
  } catch {
    logOperationalEvent({
      route: ROUTE,
      operation: 'handler',
      outcome: 'internal_error',
      requestId,
    })
    return NextResponse.json(
      { outcome: 'internal_error', error: 'Internal server error' },
      { status: 500 },
    )
  }
}
