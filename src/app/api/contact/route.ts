import { NextRequest, NextResponse } from 'next/server'
import { sendEmailViaMailgun } from '@/lib/email'
import { createRequestId, logOperationalEvent } from '@/lib/safeLog'
import { verifyTurnstile } from '@/lib/turnstile'

export const runtime = 'edge'

const ROUTE = '/api/contact'
const DELIVERY_FAILURE_MESSAGE =
  "We couldn't confirm that your message was sent. Please try again or email info@jvs.org.uk."

class BadRequestError extends Error {}

function readStringField(body: Record<string, unknown>, key: string): string {
  const value = body[key]
  return typeof value === 'string' ? value.trim() : ''
}

async function parseRequestBody(request: NextRequest): Promise<Record<string, unknown>> {
  const contentType = request.headers.get('content-type') || ''

  if (contentType.includes('application/json')) {
    let parsed: unknown
    try {
      parsed = await request.json()
    } catch {
      throw new BadRequestError('Invalid JSON body')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BadRequestError('Invalid request body')
    }
    return parsed as Record<string, unknown>
  }

  if (contentType.includes('application/x-www-form-urlencoded')) {
    const formData = await request.formData()
    const body: Record<string, unknown> = {}
    formData.forEach((value, key) => {
      body[key] = value.toString()
    })
    return body
  }

  throw new BadRequestError('Unsupported content type')
}

export async function POST(request: NextRequest) {
  const requestId = createRequestId()
  const isFormSubmission = (request.headers.get('content-type') || '').includes(
    'application/x-www-form-urlencoded',
  )

  try {
    const body = await parseRequestBody(request)
    const name = readStringField(body, 'name')
    const email = readStringField(body, 'email')
    const subject = readStringField(body, 'subject')
    const message = readStringField(body, 'message')
    const turnstileToken = readStringField(body, 'turnstileToken')

    // Validate required fields
    if (!name || !email || !subject || !message) {
      if (isFormSubmission) {
        return NextResponse.redirect(new URL('/contact?error=missing-fields', request.url), 303)
      }
      return NextResponse.json(
        { outcome: 'invalid_input', error: 'Missing required fields' },
        { status: 400 },
      )
    }

    // Always require a valid Turnstile token regardless of content type. Both the JSON
    // fetch path and the plain HTML form path must include the token field.
    if (!turnstileToken) {
      if (isFormSubmission) {
        return NextResponse.redirect(
          new URL('/contact?error=verification-required', request.url),
          303,
        )
      }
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
      if (isFormSubmission) {
        const errorParam =
          turnstileVerdict === 'rejected' ? 'verification-failed' : 'server-error'
        return NextResponse.redirect(
          new URL(`/contact?error=${errorParam}`, request.url),
          303,
        )
      }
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
New Contact Form Submission

Name: ${name}
Email: ${email}
Subject: ${subject}

Message:
${message}

---
This message was submitted via the JVS website contact form.
    `

    const env = (request as { cf?: { env?: { JVS_SECRETS?: { get: (key: string) => Promise<string | null> } } } }).cf?.env
      || (globalThis as { env?: { JVS_SECRETS?: { get: (key: string) => Promise<string | null> } } }).env

    const emailResult = await sendEmailViaMailgun(
      {
        from: name,
        fromEmail: email,
        to: process.env.CONTACT_EMAIL ? process.env.CONTACT_EMAIL.trim() : 'info@jvs.org.uk',
        subject: `JVS Contact Form: ${subject}`,
        text: emailContent,
      },
      env,
      { route: ROUTE, requestId },
    )

    if (!emailResult.success) {
      if (isFormSubmission) {
        const errorParam =
          emailResult.outcome === 'invalid_input' ? 'missing-fields' : 'delivery-failed'
        return NextResponse.redirect(new URL(`/contact?error=${errorParam}`, request.url), 303)
      }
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

    if (isFormSubmission) {
      return NextResponse.redirect(new URL('/contact?success=true', request.url), 303)
    }
    return NextResponse.json(
      { ok: true, outcome: 'accepted', message: 'Message sent successfully' },
      { status: 200 },
    )
  } catch (error) {
    if (error instanceof BadRequestError) {
      logOperationalEvent({
        route: ROUTE,
        operation: 'parse_request',
        outcome: 'invalid_input',
        requestId,
      })
      if (isFormSubmission) {
        return NextResponse.redirect(new URL('/contact?error=server-error', request.url), 303)
      }
      return NextResponse.json(
        { outcome: 'invalid_input', error: 'Invalid request' },
        { status: 400 },
      )
    }

    logOperationalEvent({
      route: ROUTE,
      operation: 'handler',
      outcome: 'internal_error',
      requestId,
    })
    if (isFormSubmission) {
      return NextResponse.redirect(new URL('/contact?error=server-error', request.url), 303)
    }
    return NextResponse.json(
      { outcome: 'internal_error', error: 'Internal server error' },
      { status: 500 },
    )
  }
}
