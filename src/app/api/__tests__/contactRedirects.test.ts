/** @jest-environment node */
import { NextRequest } from 'next/server'

jest.mock('@/lib/email', () => ({
  sendEmailViaMailgun: jest.fn().mockResolvedValue({ success: true, outcome: 'accepted' }),
}))

import { sendEmailViaMailgun } from '@/lib/email'
import { POST as contactPost } from '@/app/api/contact/route'

const sendEmailMock = sendEmailViaMailgun as jest.MockedFunction<typeof sendEmailViaMailgun>

describe('R1-04 native contact form 303 redirects', () => {
  const originalFetch = global.fetch
  const origTurnstile = process.env.TURNSTILE_SECRET_KEY

  beforeEach(() => {
    jest.clearAllMocks()
    sendEmailMock.mockResolvedValue({ success: true, outcome: 'accepted' })
    process.env.TURNSTILE_SECRET_KEY = 'secret-test'
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  afterAll(() => {
    process.env.TURNSTILE_SECRET_KEY = origTurnstile
  })

  function nativeContact(fields: Record<string, string>) {
    return new NextRequest('https://www.jvs.org.uk/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    })
  }

  it('redirects native contact missing token with 303 to verification-required', async () => {
    const res = await contactPost(
      nativeContact({ name: 'Dan', email: 'dan@example.com', subject: 'general', message: 'Hi' }),
    )
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe(
      'https://www.jvs.org.uk/contact?error=verification-required',
    )
  })

  it('redirects native contact failed verification with 303 to verification-failed', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: false }),
    }) as typeof fetch

    const res = await contactPost(
      nativeContact({
        name: 'Dan',
        email: 'dan@example.com',
        subject: 'general',
        message: 'Hi',
        turnstileToken: 'bad-tok',
      }),
    )
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe(
      'https://www.jvs.org.uk/contact?error=verification-failed',
    )
  })

  it('redirects valid native contact submission with 303 to success', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    }) as typeof fetch

    const res = await contactPost(
      nativeContact({
        name: 'Dan',
        email: 'dan@example.com',
        subject: 'general',
        message: 'Hi',
        turnstileToken: 'tok-ok',
      }),
    )
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('https://www.jvs.org.uk/contact?success=true')
  })

  it('redirects native contact delivery failure with 303 to delivery-failed without PII', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    }) as typeof fetch
    sendEmailMock.mockResolvedValue({ success: false, outcome: 'rejected', httpStatus: 502 })

    const res = await contactPost(
      nativeContact({
        name: 'SYNTH-PERSON',
        email: 'synth-person@example.com',
        subject: 'general',
        message: 'SYNTH-BODY',
        turnstileToken: 'tok-ok',
      }),
    )
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe(
      'https://www.jvs.org.uk/contact?error=delivery-failed',
    )
  })

  it('preserves JSON API 400 response when verification token is missing', async () => {
    const res = await contactPost(
      new NextRequest('https://www.jvs.org.uk/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Dan',
          email: 'dan@example.com',
          subject: 'general',
          message: 'Hi',
        }),
      }),
    )
    expect(res.status).toBe(400)
    const data = (await res.json()) as { error: string }
    expect(data.error).toMatch(/security verification/i)
  })
})
