/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import { POST } from '../venue-hire/route'

const PII_MARKERS = ['SYNTH-VH-NAME', 'SYNTH-VH-ORG', 'SYNTH-VH-PHONE', 'synth-vh@example.com', 'SYNTH-VH-MSG']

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

const routeContext = { params: {} }

function jsonRequest(body: unknown) {
  return new NextRequest('https://www.jvs.org.uk/api/venue-hire', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const validPayload = {
  name: 'SYNTH-VH-NAME',
  organization: 'SYNTH-VH-ORG',
  mobile: 'SYNTH-VH-PHONE',
  email: 'synth-vh@example.com',
  spaces: 'Main Hall',
  dates: '2027-03-15',
  times: '19:00-22:00',
  message: 'SYNTH-VH-MSG',
  turnstileToken: 'valid-turnstile-token',
}

describe('Venue Hire API Route', () => {
  const originalFetch = global.fetch
  const origTurnstile = process.env.TURNSTILE_SECRET_KEY
  const origMailgun = process.env.MAILGUN_API_KEY
  const fetchMock = jest.fn()

  const mailgunCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('mailgun'))
  const turnstileCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('turnstile'))

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret'
    process.env.MAILGUN_API_KEY = 'test-mailgun-key'
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('turnstile')) return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      if (url.includes('mailgun')) return Promise.resolve(new Response(JSON.stringify({ id: 'vh-1' }), { status: 200 }))
      throw new Error(`Unexpected fetch: ${url}`)
    })
  })

  afterAll(() => {
    global.fetch = originalFetch
    if (origTurnstile === undefined) delete process.env.TURNSTILE_SECRET_KEY
    else process.env.TURNSTILE_SECRET_KEY = origTurnstile
    if (origMailgun === undefined) delete process.env.MAILGUN_API_KEY
    else process.env.MAILGUN_API_KEY = origMailgun
  })

  it('verifies Turnstile and returns 200 only after Mailgun accepts a venue hire request', async () => {
    const stop = captureLogs()
    const response = await POST(jsonRequest(validPayload), routeContext)
    const logs = stop()
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data).toMatchObject({ ok: true, outcome: 'accepted', message: 'Quote request submitted successfully' })
    expect(turnstileCalls()).toHaveLength(1)
    expect(mailgunCalls()).toHaveLength(1)
    for (const marker of PII_MARKERS) expect(logs).not.toContain(marker)
  })

  it('rejects missing required fields and missing Turnstile token before calling providers', async () => {
    const missing = await POST(jsonRequest({ name: 'Test User', email: 'test@example.com' }), routeContext)
    expect(missing.status).toBe(400)
    expect(turnstileCalls()).toHaveLength(0)
    expect(mailgunCalls()).toHaveLength(0)

    const { turnstileToken: _omit, ...withoutToken } = validPayload
    void _omit
    const noTok = await POST(jsonRequest(withoutToken), routeContext)
    expect(noTok.status).toBe(400)
    expect(turnstileCalls()).toHaveLength(0)
    expect(mailgunCalls()).toHaveLength(0)
  })

  it('fails closed with 500 without calling Cloudflare or Mailgun when TURNSTILE_SECRET_KEY is missing', async () => {
    delete process.env.TURNSTILE_SECRET_KEY
    const response = await POST(jsonRequest(validPayload), routeContext)
    expect(response.status).toBe(500)
    expect(turnstileCalls()).toHaveLength(0)
    expect(mailgunCalls()).toHaveLength(0)
  })

  it('rejects failed Turnstile verification without calling Mailgun', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ success: false }), { status: 200 })))
    const response = await POST(jsonRequest(validPayload), routeContext)
    expect(response.status).toBe(400)
    expect(mailgunCalls()).toHaveLength(0)
  })

  it('returns 503 when Mailgun is unconfigured and 502 on Mailgun rejection with zero PII', async () => {
    delete process.env.MAILGUN_API_KEY
    const stop1 = captureLogs()
    const unconf = await POST(jsonRequest(validPayload), routeContext)
    const logs1 = stop1()
    expect(unconf.status).toBe(503)
    expect(mailgunCalls()).toHaveLength(0)
    for (const marker of PII_MARKERS) expect(logs1).not.toContain(marker)

    process.env.MAILGUN_API_KEY = 'test-mailgun-key'
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('turnstile')) {
        return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      }
      return Promise.resolve(new Response('Rejected SYNTH-VH-MSG', { status: 400 }))
    })
    const stop2 = captureLogs()
    const rej = await POST(jsonRequest(validPayload), routeContext)
    const logs2 = stop2()
    expect(rej.status).toBe(502)
    expect((await rej.json()).outcome).toBe('rejected')
    expect(mailgunCalls()).toHaveLength(1)
    for (const marker of PII_MARKERS) expect(logs2).not.toContain(marker)
  })

  it('returns 503 on Mailgun timeout or network failure with zero retries', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('turnstile')) {
        return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      }
      return Promise.reject(Object.assign(new Error('timeout'), { name: 'AbortError' }))
    })
    const res = await POST(jsonRequest(validPayload), routeContext)
    expect(res.status).toBe(503)
    expect((await res.json()).outcome).toBe('timeout')
    expect(mailgunCalls()).toHaveLength(1)
  })

  it('returns 503 for invalid VENUE_HIRE_EMAIL and 400 for invalid visitor email without calling Mailgun', async () => {
    const badVisitor = await POST(jsonRequest({ ...validPayload, email: 'not-an-email' }), routeContext)
    expect(badVisitor.status).toBe(400)
    expect((await badVisitor.json()).outcome).toBe('invalid_input')
    expect(mailgunCalls()).toHaveLength(0)

    const origVhTo = process.env.VENUE_HIRE_EMAIL
    process.env.VENUE_HIRE_EMAIL = 'invalid-venue-dest'
    try {
      const stop = captureLogs()
      const badDest = await POST(jsonRequest(validPayload), routeContext)
      const logs = stop()
      expect(badDest.status).toBe(503)
      const data = await badDest.json()
      expect(data.outcome).toBe('misconfigured')
      expect(JSON.stringify(data)).not.toContain('invalid-venue-dest')
      expect(logs).not.toContain('invalid-venue-dest')
      expect(mailgunCalls()).toHaveLength(0)
    } finally {
      if (origVhTo === undefined) delete process.env.VENUE_HIRE_EMAIL
      else process.env.VENUE_HIRE_EMAIL = origVhTo
    }
  })

  it('rejects contradictory Turnstile success with non-empty error-codes without calling Mailgun', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('turnstile')) {
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, 'error-codes': ['timeout-or-duplicate'] }), { status: 200 }),
        )
      }
      throw new Error('Mailgun must not be called')
    })
    const res = await POST(jsonRequest(validPayload), routeContext)
    expect(res.status).toBe(400)
    expect(mailgunCalls()).toHaveLength(0)
  })

  it('returns 400 for malformed JSON bodies', async () => {
    const response = await POST(jsonRequest('{not-valid-json'), routeContext)
    expect(response.status).toBe(400)
    expect(mailgunCalls()).toHaveLength(0)
  })
})
