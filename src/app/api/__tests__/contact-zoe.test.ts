/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import { POST } from '../contact-zoe/route'

const PII_MARKERS = ['SYNTH-ZOE-NAME', 'synth-zoe@example.com', 'SYNTH-ZOE-MSG']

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
  return new NextRequest('https://www.jvs.org.uk/api/contact-zoe', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const validPayload = {
  name: 'SYNTH-ZOE-NAME',
  email: 'synth-zoe@example.com',
  subject: 'Event Question',
  message: 'SYNTH-ZOE-MSG',
  turnstileToken: 'valid-token',
}

describe('Contact Zoe API Route', () => {
  const originalFetch = global.fetch
  const origTurnstile = process.env.TURNSTILE_SECRET_KEY
  const origMailgun = process.env.MAILGUN_API_KEY
  const fetchMock = jest.fn()

  const mailgunCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('mailgun'))
  const turnstileCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('turnstile'))

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock
    process.env.TURNSTILE_SECRET_KEY = 'test-ts-secret'
    process.env.MAILGUN_API_KEY = 'test-mg-key'
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('turnstile')) return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      if (url.includes('mailgun')) return Promise.resolve(new Response(JSON.stringify({ id: 'zoe-1' }), { status: 200 }))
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

  it('sends to zoe@jvs.org.uk and returns 200 only after Mailgun accepts', async () => {
    const stop = captureLogs()
    const res = await POST(jsonRequest(validPayload), { params: {} })
    const logs = stop()
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data).toMatchObject({ ok: true, outcome: 'accepted' })
    expect(mailgunCalls()).toHaveLength(1)
    expect((mailgunCalls()[0][1].body as FormData).get('to')).toBe('zoe@jvs.org.uk')
    for (const marker of PII_MARKERS) expect(logs).not.toContain(marker)
  })

  it('fails closed with 500 and zero provider calls when TURNSTILE_SECRET_KEY is missing', async () => {
    delete process.env.TURNSTILE_SECRET_KEY

    const res = await POST(jsonRequest(validPayload), { params: {} })
    expect(res.status).toBe(500)
    expect(turnstileCalls()).toHaveLength(0)
    expect(mailgunCalls()).toHaveLength(0)
  })

  it('returns 503 when Mailgun is unconfigured and 502 on Mailgun rejection with zero PII logs', async () => {
    delete process.env.MAILGUN_API_KEY
    const stop1 = captureLogs()
    const rUnconf = await POST(jsonRequest(validPayload), { params: {} })
    const logs1 = stop1()
    expect(rUnconf.status).toBe(503)
    expect(mailgunCalls()).toHaveLength(0)
    for (const marker of PII_MARKERS) expect(logs1).not.toContain(marker)

    process.env.MAILGUN_API_KEY = 'test-mg-key'
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('turnstile')) {
        return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      }
      return Promise.resolve(new Response('Rejected SYNTH-ZOE-MSG', { status: 400 }))
    })
    const stop2 = captureLogs()
    const rRej = await POST(jsonRequest(validPayload), { params: {} })
    const logs2 = stop2()
    expect(rRej.status).toBe(502)
    expect((await rRej.json()).error).toContain('zoe@jvs.org.uk')
    expect(mailgunCalls()).toHaveLength(1)
    for (const marker of PII_MARKERS) expect(logs2).not.toContain(marker)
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
    const res = await POST(jsonRequest(validPayload), { params: {} })
    expect(res.status).toBe(400)
    expect(mailgunCalls()).toHaveLength(0)
  })

  it('returns 400 for malformed JSON or missing fields', async () => {
    expect((await POST(jsonRequest('{bad'), { params: {} })).status).toBe(400)
    expect((await POST(jsonRequest({ name: 'Only' }), { params: {} })).status).toBe(400)
    expect(turnstileCalls()).toHaveLength(0)
    expect(mailgunCalls()).toHaveLength(0)
  })
})
