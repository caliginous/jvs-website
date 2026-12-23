import { NextRequest, NextResponse } from 'next/server'
import { sendEmailViaMailgun } from '@/lib/email'
import { createRequestId, logOperationalEvent } from '@/lib/safeLog'
import { verifyTurnstile } from '@/lib/turnstile'

export const runtime = 'edge'

const ROUTE = '/api/contact-zoe'
const DELIVERY_FAILURE_MESSAGE =
  "We couldn't confirm that your message was sent. Please try again or email zoe@jvs.org.uk."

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
    const email = readStringField(body, 'email')
    const subject = readStringField(body, 'subject')
    const message = readStringField(body, 'message')
    const turnstileToken = readStringField(body, 'turnstileToken')

    if (!name || !email || !subject || !message) {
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
New Contact Form Submission for Zoe

Name: ${name}
Email: ${email}
Subject: ${subject}

Message:
${message}

---
This message was submitted via the JVS Contact Zoe form.
    `

    const env = (request as { cf?: { env?: { JVS_SECRETS?: { get: (key: string) => Promise<string | null> } } } }).cf?.env
      || (globalThis as { env?: { JVS_SECRETS?: { get: (key: string) => Promise<string | null> } } }).env

    const emailResult = await sendEmailViaMailgun(
      {
        from: name,
        fromEmail: email,
        to: 'zoe@jvs.org.uk',
        subject: `JVS Contact Zoe: ${subject}`,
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
      { ok: true, outcome: 'accepted', message: 'Message sent successfully to Zoe' },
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
