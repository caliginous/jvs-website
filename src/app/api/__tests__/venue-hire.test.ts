/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import { POST } from '../venue-hire/route'

jest.mock('@/lib/email', () => ({
  sendEmailViaMailgun: jest.fn(),
}))

import { sendEmailViaMailgun } from '@/lib/email'

const sendEmailMock = sendEmailViaMailgun as jest.MockedFunction<typeof sendEmailViaMailgun>
const originalFetch = global.fetch
const originalTurnstileSecret = process.env.TURNSTILE_SECRET_KEY

const routeContext = { params: {} }

function jsonRequest(body: unknown) {
  return new NextRequest('https://www.jvs.org.uk/api/venue-hire', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const validPayload = {
  name: 'Test User',
  organization: 'Test Organization',
  mobile: '07700900123',
  email: 'test@example.com',
  spaces: 'Main Hall',
  dates: '2027-03-15',
  times: '19:00-22:00',
  message: 'Community dinner for 50 guests',
  turnstileToken: 'valid-turnstile-token',
}

describe('Venue Hire API Route', () => {
  const fetchMock = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret'
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    sendEmailMock.mockResolvedValue({ success: true, message: 'Email sent successfully' })
  })

  afterAll(() => {
    global.fetch = originalFetch
    if (originalTurnstileSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY
    else process.env.TURNSTILE_SECRET_KEY = originalTurnstileSecret
  })

  it('verifies Turnstile and submits a valid venue hire quote request', async () => {
    const response = await POST(jsonRequest(validPayload), routeContext)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.message).toBe('Quote request submitted successfully')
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
        subject: 'New Venue Hire Quote Request',
      }),
      undefined,
    )
  })

  it('rejects missing required fields before calling Turnstile or email', async () => {
    const response = await POST(
      jsonRequest({ name: 'Test User', email: 'test@example.com' }),
      routeContext,
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('Missing required fields')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sendEmailMock).not.toHaveBeenCalled()
  })

  it('requires a Turnstile token', async () => {
    const { turnstileToken: _omit, ...withoutToken } = validPayload
    void _omit

    const response = await POST(jsonRequest(withoutToken), routeContext)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toMatch(/security verification/i)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sendEmailMock).not.toHaveBeenCalled()
  })

  it('rejects failed Turnstile verification without sending email', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ success: false }), { status: 200 }),
    )

    const response = await POST(jsonRequest(validPayload), routeContext)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toMatch(/verification failed/i)
    expect(sendEmailMock).not.toHaveBeenCalled()
  })

  it('returns 200 with fallback logging when email delivery returns failure', async () => {
    sendEmailMock.mockResolvedValue({ success: false, error: 'HTTP 502' })

    const response = await POST(jsonRequest(validPayload), routeContext)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.message).toBe('Quote request submitted successfully')
  })

  it('returns 500 when email sending throws unexpectedly', async () => {
    sendEmailMock.mockRejectedValue(new Error('Network error'))

    const response = await POST(jsonRequest(validPayload), routeContext)
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.error).toBe('Internal server error')
  })

  it('returns 500 for malformed JSON bodies', async () => {
    const response = await POST(jsonRequest('{not-valid-json'), routeContext)
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.error).toBe('Internal server error')
    expect(sendEmailMock).not.toHaveBeenCalled()
  })
})
