/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import { POST } from '../contact/route'

const PII_MARKERS = ['SYNTH-NAME-1', 'synth-1@example.com', 'SYNTH-MSG-1', 'test-turnstile-secret']

function captureLogs() {
  const lines: string[] = []
  const origLog = console.log
  const origInfo = console.info
  const origWarn = console.warn
  const origErr = console.error
  const push = (...args: unknown[]) =>
    lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
  console.log = push
  console.info = push
  console.warn = push
  console.error = push
  return () => {
    console.log = origLog
    console.info = origInfo
    console.warn = origWarn
    console.error = origErr
    return lines.join('\n')
  }
}

function jsonRequest(body: unknown) {
  return new NextRequest('https://www.jvs.org.uk/api/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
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
  name: 'SYNTH-NAME-1',
  email: 'synth-1@example.com',
  subject: 'General Enquiry',
  message: 'SYNTH-MSG-1',
  turnstileToken: 'valid-turnstile-token',
}

describe('Contact API Route', () => {
  const originalFetch = global.fetch
  const origTurnstile = process.env.TURNSTILE_SECRET_KEY
  const origMailgun = process.env.MAILGUN_API_KEY
  const origTo = process.env.CONTACT_EMAIL
  const fetchMock = jest.fn()

  function mockProviders(mailgunResponse: () => Promise<Response> | Response, turnstileBody: Record<string, unknown> = { success: true }) {
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('turnstile')) {
        return Promise.resolve(new Response(JSON.stringify(turnstileBody), { status: 200 }))
      }
      if (url.includes('mailgun')) {
        return Promise.resolve(mailgunResponse())
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
  }

  const mailgunCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('mailgun'))
  const turnstileCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('turnstile'))

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret'
    process.env.MAILGUN_API_KEY = 'test-mailgun-key'
    delete process.env.CONTACT_EMAIL
    mockProviders(() => new Response(JSON.stringify({ id: '<msg-1@jvs.org.uk>' }), { status: 200 }))
  })

  afterAll(() => {
    global.fetch = originalFetch
    if (origTurnstile === undefined) delete process.env.TURNSTILE_SECRET_KEY
    else process.env.TURNSTILE_SECRET_KEY = origTurnstile
    if (origMailgun === undefined) delete process.env.MAILGUN_API_KEY
    else process.env.MAILGUN_API_KEY = origMailgun
    if (origTo === undefined) delete process.env.CONTACT_EMAIL
    else process.env.CONTACT_EMAIL = origTo
  })

  it('verifies Turnstile and returns 200 only after Mailgun accepts a valid JSON submission', async () => {
    const stop = captureLogs()
    const response = await POST(jsonRequest(validPayload))
    const logs = stop()
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data).toMatchObject({ ok: true, outcome: 'accepted', message: 'Message sent successfully' })
    expect(turnstileCalls()).toHaveLength(1)
    expect(mailgunCalls()).toHaveLength(1)
    const sentBody = mailgunCalls()[0][1].body as FormData
    expect(sentBody.get('to')).toBe('info@jvs.org.uk')
    expect(sentBody.get('h:Reply-To')).toBe('synth-1@example.com')
    for (const marker of PII_MARKERS) expect(logs).not.toContain(marker)
  })

  it('redirects with 303 to ?success=true after Mailgun accepts a native form submission', async () => {
    const response = await POST(formRequest(validPayload))
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('https://www.jvs.org.uk/contact?success=true')
    expect(mailgunCalls()).toHaveLength(1)
  })

  it('returns 503 and logs zero PII when MAILGUN_API_KEY is missing', async () => {
    delete process.env.MAILGUN_API_KEY

    const stop = captureLogs()
    const jsonRes = await POST(jsonRequest(validPayload))
    const logs = stop()
    const data = await jsonRes.json()

    expect(jsonRes.status).toBe(503)
    expect(data.outcome).toBe('misconfigured')
    expect(data.error).toContain('info@jvs.org.uk')
    expect(mailgunCalls()).toHaveLength(0)
    for (const marker of PII_MARKERS) expect(logs).not.toContain(marker)

    const formRes = await POST(formRequest(validPayload))
    expect(formRes.status).toBe(303)
    expect(formRes.headers.get('location')).toBe('https://www.jvs.org.uk/contact?error=delivery-failed')
  })

  it('returns 502 on Mailgun rejection and 303 ?error=delivery-failed for native form with zero PII', async () => {
    mockProviders(() => new Response('Rejected SYNTH-MSG-1', { status: 401 }))

    const stop = captureLogs()
    const jsonRes = await POST(jsonRequest(validPayload))
    const logs = stop()
    const data = await jsonRes.json()

    expect(jsonRes.status).toBe(502)
    expect(data.outcome).toBe('rejected')
    expect(mailgunCalls()).toHaveLength(1)
    for (const marker of PII_MARKERS) {
      expect(logs).not.toContain(marker)
      expect(JSON.stringify(data)).not.toContain(marker)
    }

    const formRes = await POST(formRequest(validPayload))
    expect(formRes.status).toBe(303)
    const loc = formRes.headers.get('location') || ''
    expect(loc).toBe('https://www.jvs.org.uk/contact?error=delivery-failed')
    for (const marker of PII_MARKERS) expect(loc).not.toContain(marker)
  })

  it('returns 503 on Mailgun timeout, network error, or malformed 200 response with zero retries', async () => {
    mockProviders(() => Promise.reject(Object.assign(new Error('timeout'), { name: 'AbortError' })))
    const resTimeout = await POST(jsonRequest(validPayload))
    expect(resTimeout.status).toBe(503)
    expect((await resTimeout.json()).outcome).toBe('timeout')
    expect(mailgunCalls()).toHaveLength(1)

    fetchMock.mockClear()
    mockProviders(() => Promise.reject(new Error('ECONNRESET SYNTH-MSG-1')))
    const stop = captureLogs()
    const resNet = await POST(jsonRequest(validPayload))
    for (const marker of PII_MARKERS) expect(stop()).not.toContain(marker)
    expect(resNet.status).toBe(503)
    expect((await resNet.json()).outcome).toBe('unavailable')
    expect(mailgunCalls()).toHaveLength(1)

    fetchMock.mockClear()
    mockProviders(() => new Response('not-json', { status: 200 }))
    const resBad = await POST(jsonRequest(validPayload))
    expect(resBad.status).toBe(503)
    expect(mailgunCalls()).toHaveLength(1)
  })

  it('rejects missing required fields and missing Turnstile token without calling providers', async () => {
    const jsonRes = await POST(jsonRequest({ name: '', email: '', subject: '', message: '', turnstileToken: 'tok' }))
    expect(jsonRes.status).toBe(400)
    expect(turnstileCalls()).toHaveLength(0)
    expect(mailgunCalls()).toHaveLength(0)

    const { turnstileToken: _omit, ...withoutToken } = validPayload
    void _omit
    const noTokRes = await POST(jsonRequest(withoutToken))
    expect(noTokRes.status).toBe(400)
    expect(turnstileCalls()).toHaveLength(0)
    expect(mailgunCalls()).toHaveLength(0)

    const formRes = await POST(formRequest(withoutToken as Record<string, string>))
    expect(formRes.status).toBe(303)
    expect(formRes.headers.get('location')).toBe('https://www.jvs.org.uk/contact?error=verification-required')
  })

  it('fails closed without calling Cloudflare or Mailgun when TURNSTILE_SECRET_KEY is missing', async () => {
    delete process.env.TURNSTILE_SECRET_KEY

    const jsonRes = await POST(jsonRequest(validPayload))
    expect(jsonRes.status).toBe(500)
    expect(turnstileCalls()).toHaveLength(0)
    expect(mailgunCalls()).toHaveLength(0)

    const formRes = await POST(formRequest(validPayload))
    expect(formRes.status).toBe(303)
    expect(formRes.headers.get('location')).toBe('https://www.jvs.org.uk/contact?error=server-error')
  })

  it('rejects failed or unavailable Turnstile verification without calling Mailgun', async () => {
    mockProviders(() => new Response(JSON.stringify({ id: 'x' }), { status: 200 }), { success: false })
    const rejRes = await POST(jsonRequest(validPayload))
    expect(rejRes.status).toBe(400)
    expect(mailgunCalls()).toHaveLength(0)

    const formRej = await POST(formRequest(validPayload))
    expect(formRej.status).toBe(303)
    expect(formRej.headers.get('location')).toBe('https://www.jvs.org.uk/contact?error=verification-failed')

    fetchMock.mockImplementation(() => Promise.reject(new Error('cf down')))
    const unavailRes = await POST(jsonRequest(validPayload))
    expect(unavailRes.status).toBe(503)
    expect(mailgunCalls()).toHaveLength(0)
  })

  it('returns 503 and redirects native form to delivery-failed when CONTACT_EMAIL is invalid, vs 400 for invalid visitor email', async () => {
    const badVisitor = await POST(jsonRequest({ ...validPayload, email: 'not-an-email' }))
    expect(badVisitor.status).toBe(400)
    expect((await badVisitor.json()).outcome).toBe('invalid_input')
    expect(mailgunCalls()).toHaveLength(0)

    process.env.CONTACT_EMAIL = 'bad-configured-contact'
    const stop = captureLogs()
    const badDest = await POST(jsonRequest(validPayload))
    const logs = stop()
    expect(badDest.status).toBe(503)
    const badDestData = await badDest.json()
    expect(badDestData.outcome).toBe('misconfigured')
    expect(JSON.stringify(badDestData)).not.toContain('bad-configured-contact')
    expect(logs).not.toContain('bad-configured-contact')
    expect(mailgunCalls()).toHaveLength(0)

    const badDestForm = await POST(formRequest(validPayload))
    expect(badDestForm.status).toBe(303)
    expect(badDestForm.headers.get('location')).toBe('https://www.jvs.org.uk/contact?error=delivery-failed')
    expect(mailgunCalls()).toHaveLength(0)
  })

  it('rejects contradictory Turnstile success with non-empty error-codes without calling Mailgun', async () => {
    mockProviders(
      () => new Response(JSON.stringify({ id: 'x' }), { status: 200 }),
      { success: true, 'error-codes': ['timeout-or-duplicate'] },
    )
    const res = await POST(jsonRequest(validPayload))
    expect(res.status).toBe(400)
    expect(mailgunCalls()).toHaveLength(0)
  })

  it('returns 400 for malformed JSON and unsupported content types', async () => {
    const badJson = await POST(jsonRequest('{broken'))
    expect(badJson.status).toBe(400)

    const badType = await POST(
      new NextRequest('https://www.jvs.org.uk/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'raw body',
      }),
    )
    expect(badType.status).toBe(400)
    expect(mailgunCalls()).toHaveLength(0)
  })
})
