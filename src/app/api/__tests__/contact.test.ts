/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import { POST } from '../contact/route'

jest.mock('@/lib/email', () => ({
  sendEmailViaMailgun: jest.fn(),
}))

import { sendEmailViaMailgun } from '@/lib/email'

const sendEmailMock = sendEmailViaMailgun as jest.MockedFunction<typeof sendEmailViaMailgun>
const originalFetch = global.fetch
const originalTurnstileSecret = process.env.TURNSTILE_SECRET_KEY

function jsonRequest(body: Record<string, unknown>) {
  return new NextRequest('https://www.jvs.org.uk/api/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function formRequest(fields: Record<string, string>) {
  return new NextRequest('https://www.jvs.org.uk/api/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  })
}

const validPayload = {
  name: 'Test User',
  email: 'test@example.com',
  subject: 'General Enquiry',
  message: 'Hello JVS team',
  turnstileToken: 'valid-turnstile-token',
}

describe('Contact API Route', () => {
  const fetchMock = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret'
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    )
    sendEmailMock.mockResolvedValue({ success: true, message: 'Email sent successfully' })
  })

  afterAll(() => {
    global.fetch = originalFetch
    if (originalTurnstileSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY
    else process.env.TURNSTILE_SECRET_KEY = originalTurnstileSecret
  })

  it('verifies Turnstile and sends email for a valid JSON submission', async () => {
    const response = await POST(jsonRequest(validPayload))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.message).toBe('Message sent successfully')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          secret: 'test-turnstile-secret',
          response: 'valid-turnstile-token',
        }),
      }),
    )
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Test User',
        fromEmail: 'test@example.com',
        subject: 'JVS Contact Form: General Enquiry',
      }),
      undefined,
    )
  })

  it('redirects with 303 on successful form-urlencoded submission', async () => {
    const response = await POST(formRequest(validPayload))

    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('https://www.jvs.org.uk/contact?success=true')
  })

  it('rejects missing required fields for JSON and form submissions', async () => {
    const jsonRes = await POST(
      jsonRequest({ name: '', email: '', subject: '', message: '', turnstileToken: 'tok' }),
    )
    expect(jsonRes.status).toBe(400)
    expect((await jsonRes.json()).error).toBe('Missing required fields')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sendEmailMock).not.toHaveBeenCalled()

    const formRes = await POST(formRequest({ name: 'Only Name' }))
    expect(formRes.status).toBe(303)
    expect(formRes.headers.get('location')).toBe(
      'https://www.jvs.org.uk/contact?error=missing-fields',
    )
  })

  it('requires a Turnstile token for both JSON and form submissions', async () => {
    const { turnstileToken: _omit, ...withoutToken } = validPayload
    void _omit

    const jsonRes = await POST(jsonRequest(withoutToken))
    expect(jsonRes.status).toBe(400)
    expect((await jsonRes.json()).error).toMatch(/security verification/i)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sendEmailMock).not.toHaveBeenCalled()

    const formRes = await POST(formRequest(withoutToken as Record<string, string>))
    expect(formRes.status).toBe(303)
    expect(formRes.headers.get('location')).toBe(
      'https://www.jvs.org.uk/contact?error=verification-required',
    )
  })

  it('fails closed when TURNSTILE_SECRET_KEY is missing', async () => {
    delete process.env.TURNSTILE_SECRET_KEY

    const jsonRes = await POST(jsonRequest(validPayload))
    expect(jsonRes.status).toBe(500)
    expect((await jsonRes.json()).error).toBe('Server misconfigured')
    expect(sendEmailMock).not.toHaveBeenCalled()

    const formRes = await POST(formRequest(validPayload))
    expect(formRes.status).toBe(303)
    expect(formRes.headers.get('location')).toBe(
      'https://www.jvs.org.uk/contact?error=server-error',
    )
  })

  it('rejects failed Turnstile verification without sending email', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ success: false }), { status: 200 })),
    )

    const jsonRes = await POST(jsonRequest(validPayload))
    expect(jsonRes.status).toBe(400)
    expect((await jsonRes.json()).error).toMatch(/verification failed/i)
    expect(sendEmailMock).not.toHaveBeenCalled()

    const formRes = await POST(formRequest(validPayload))
    expect(formRes.status).toBe(303)
    expect(formRes.headers.get('location')).toBe(
      'https://www.jvs.org.uk/contact?error=verification-failed',
    )
  })

  it('returns success with fallback logging when Mailgun returns failure', async () => {
    sendEmailMock.mockResolvedValue({ success: false, error: 'HTTP 502' })

    const response = await POST(jsonRequest(validPayload))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.message).toBe('Message sent successfully')
  })

  it('returns 500 when email sending throws unexpectedly', async () => {
    sendEmailMock.mockRejectedValue(new Error('Network error'))

    const response = await POST(jsonRequest(validPayload))
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.error).toBe('Internal server error')
  })

  it('returns 500 for unsupported content types', async () => {
    const request = new NextRequest('https://www.jvs.org.uk/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'raw body',
    })

    const response = await POST(request)
    expect(response.status).toBe(500)
    expect((await response.json()).error).toBe('Internal server error')
    expect(sendEmailMock).not.toHaveBeenCalled()
  })
})
