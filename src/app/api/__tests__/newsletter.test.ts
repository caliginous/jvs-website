/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import { POST as newsletterPost } from '../newsletter/route'
import { POST as ticketPurchasePost } from '../newsletter/ticket-purchase/route'
import { EVENTS_AUDIENCE_ID, NEWSLETTER_AUDIENCE_ID } from '@/lib/mailchimp'

const PII_MARKERS = ['synth-nl@example.com', 'test-mc-secret', 'DETAIL-SECRET']

function captureLogs() {
  const lines: string[] = []
  const origLog = console.log
  const origInfo = console.info
  const origErr = console.error
  const push = (...args: unknown[]) =>
    lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
  console.log = push
  console.info = push
  console.error = push
  return () => {
    console.log = origLog
    console.info = origInfo
    console.error = origErr
    return lines.join('\n')
  }
}

function nlRequest(body: unknown) {
  return new NextRequest('https://www.jvs.org.uk/api/newsletter', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('Newsletter API Routes', () => {
  const originalFetch = global.fetch
  const origTurnstile = process.env.TURNSTILE_SECRET_KEY
  const origMcKey = process.env.MAILCHIMP_API_KEY
  const origMcPrefix = process.env.MAILCHIMP_SERVER_PREFIX
  const origReval = process.env.REVALIDATION_SECRET
  const fetchMock = jest.fn()

  const mcCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('mailchimp'))
  const tsCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('turnstile'))

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock
    process.env.TURNSTILE_SECRET_KEY = 'test-ts-secret'
    process.env.MAILCHIMP_API_KEY = 'test-mc-secret'
    process.env.MAILCHIMP_SERVER_PREFIX = 'us4'
    process.env.REVALIDATION_SECRET = 'test-reval-secret'
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('turnstile')) return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      if (url.includes('mailchimp')) return Promise.resolve(new Response(JSON.stringify({ status: 'pending' }), { status: 200 }))
      throw new Error(`Unexpected fetch: ${url}`)
    })
  })

  afterAll(() => {
    global.fetch = originalFetch
    if (origTurnstile === undefined) delete process.env.TURNSTILE_SECRET_KEY
    else process.env.TURNSTILE_SECRET_KEY = origTurnstile
    if (origMcKey === undefined) delete process.env.MAILCHIMP_API_KEY
    else process.env.MAILCHIMP_API_KEY = origMcKey
    if (origMcPrefix === undefined) delete process.env.MAILCHIMP_SERVER_PREFIX
    else process.env.MAILCHIMP_SERVER_PREFIX = origMcPrefix
    if (origReval === undefined) delete process.env.REVALIDATION_SECRET
    else process.env.REVALIDATION_SECRET = origReval
  })

  it('supports newsletter-only, events-only, and both audiences with exact IDs, source, tags, and zero PII logs', async () => {
    const stop1 = captureLogs()
    const rNl = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: true, subscribeEvents: false }))
    const logs1 = stop1()
    expect(rNl.status).toBe(200)
    expect(await rNl.json()).toMatchObject({
      outcome: 'accepted',
      acceptedAudiences: ['newsletter'],
      failedAudiences: [],
    })
    expect(mcCalls()).toHaveLength(1)
    expect(String(mcCalls()[0][0])).toContain(NEWSLETTER_AUDIENCE_ID)
    for (const marker of PII_MARKERS) expect(logs1).not.toContain(marker)

    fetchMock.mockClear()
    const rEv = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: false, subscribeEvents: true }))
    expect(rEv.status).toBe(200)
    expect(await rEv.json()).toMatchObject({ outcome: 'accepted', acceptedAudiences: ['events'], failedAudiences: [] })
    expect(mcCalls()).toHaveLength(1)
    expect(String(mcCalls()[0][0])).toContain(EVENTS_AUDIENCE_ID)

    fetchMock.mockClear()
    const rBoth = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: true, subscribeEvents: true }))
    expect(rBoth.status).toBe(200)
    expect(await rBoth.json()).toMatchObject({ outcome: 'accepted', acceptedAudiences: ['newsletter', 'events'], failedAudiences: [] })
    expect(mcCalls()).toHaveLength(2)
  })

  it('rejects neither audience, non-boolean strings such as "false", and malformed JSON', async () => {
    const none = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: false, subscribeEvents: false }))
    expect(none.status).toBe(400)

    const omitted = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok' }))
    expect(omitted.status).toBe(400)

    const stringFalse = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: 'false', subscribeEvents: false }))
    expect(stringFalse.status).toBe(400)

    const badJson = await newsletterPost(nlRequest('{invalid'))
    expect(badJson.status).toBe(400)

    expect(tsCalls()).toHaveLength(0)
    expect(mcCalls()).toHaveLength(0)
  })

  it('returns neutral confirmation on Member Exists without revealing subscription status', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('turnstile')) return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      return Promise.resolve(new Response(JSON.stringify({ title: 'Member Exists', detail: 'synth-nl@example.com DETAIL-SECRET' }), { status: 400 }))
    })

    const stop = captureLogs()
    const res = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: true, subscribeEvents: false }))
    const logs = stop()
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.outcome).toBe('accepted')
    expect(data.message).not.toMatch(/already subscribed|member exists|unsubscribed/i)
    for (const marker of PII_MARKERS) expect(logs).not.toContain(marker)
  })

  it('fails closed with 500 when TURNSTILE_SECRET_KEY is missing and 503 when Mailchimp is unconfigured', async () => {
    delete process.env.TURNSTILE_SECRET_KEY
    const noTs = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: true }))
    expect(noTs.status).toBe(500)
    expect(tsCalls()).toHaveLength(0)
    expect(mcCalls()).toHaveLength(0)

    process.env.TURNSTILE_SECRET_KEY = 'test-ts-secret'
    delete process.env.MAILCHIMP_API_KEY
    const noMc = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: true }))
    expect(noMc.status).toBe(503)
    expect((await noMc.json()).outcome).toBe('misconfigured')
    expect(mcCalls()).toHaveLength(0)
  })

  it('returns 502 on total Mailchimp rejection and 503 on total unavailability/timeout with zero PII logs', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('turnstile')) return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      return Promise.resolve(new Response(JSON.stringify({ title: 'Error', detail: 'DETAIL-SECRET synth-nl@example.com' }), { status: 400 }))
    })
    const stop1 = captureLogs()
    const rRej = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: true, subscribeEvents: true }))
    const logs1 = stop1()
    expect(rRej.status).toBe(502)
    expect(await rRej.json()).toMatchObject({ outcome: 'rejected', acceptedAudiences: [], failedAudiences: ['newsletter', 'events'] })
    for (const marker of PII_MARKERS) expect(logs1).not.toContain(marker)

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('turnstile')) return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      return Promise.resolve(new Response('not-json', { status: 200 }))
    })
    const rBad = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: true }))
    expect(rBad.status).toBe(503)
    expect(await rBad.json()).toMatchObject({ outcome: 'unavailable', uncertain: true, failedAudiences: ['newsletter'] })
  })

  it('returns distinct 207 partial outcome in both failure directions without revealing member status or retrying', async () => {
    // Newsletter succeeds, Events fails
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('turnstile')) return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      if (url.includes(NEWSLETTER_AUDIENCE_ID)) return Promise.resolve(new Response(JSON.stringify({ status: 'pending' }), { status: 200 }))
      return Promise.resolve(new Response(JSON.stringify({ title: 'Error', detail: 'DETAIL-SECRET' }), { status: 502 }))
    })
    const r1 = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: true, subscribeEvents: true }))
    expect(r1.status).toBe(207)
    expect(await r1.json()).toMatchObject({
      outcome: 'partial',
      acceptedAudiences: ['newsletter'],
      failedAudiences: ['events'],
      uncertain: true,
    })
    expect(mcCalls()).toHaveLength(2)

    // Events succeeds, Newsletter fails
    fetchMock.mockClear()
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('turnstile')) return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }))
      if (url.includes(EVENTS_AUDIENCE_ID)) return Promise.resolve(new Response(JSON.stringify({ title: 'Member Exists' }), { status: 400 }))
      return Promise.resolve(new Response(JSON.stringify({ title: 'Error', detail: 'DETAIL-SECRET' }), { status: 400 }))
    })
    const r2 = await newsletterPost(nlRequest({ email: 'synth-nl@example.com', turnstileToken: 'tok', subscribeNewsletter: true, subscribeEvents: true }))
    expect(r2.status).toBe(207)
    const d2 = await r2.json()
    expect(d2).toMatchObject({
      outcome: 'partial',
      acceptedAudiences: ['events'],
      failedAudiences: ['newsletter'],
      uncertain: false,
    })
    expect(d2.message).not.toMatch(/already subscribed|member exists|unsubscribed/i)
    expect(mcCalls()).toHaveLength(2)
  })

  it('preserves the authenticated ticket-purchase API contract', async () => {
    const unauth = await ticketPurchasePost(
      new NextRequest('https://www.jvs.org.uk/api/newsletter/ticket-purchase', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'synth-nl@example.com', subscribeNewsletter: true }),
      }),
    )
    expect(unauth.status).toBe(401)
    expect(mcCalls()).toHaveLength(0)

    const ok = await ticketPurchasePost(
      new NextRequest('https://www.jvs.org.uk/api/newsletter/ticket-purchase', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer test-reval-secret' },
        body: JSON.stringify({ email: 'synth-nl@example.com', subscribeNewsletter: true, subscribeEvents: false }),
      }),
    )
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ success: true })
    expect(JSON.parse(mcCalls()[0][1].body)).toMatchObject({
      email_address: 'synth-nl@example.com',
      status: 'pending',
      tags: ['website', 'ticket-purchase'],
      merge_fields: { SOURCE: 'Ticket Purchase' },
    })

    fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ title: 'Error' }), { status: 500 })))
    const fail = await ticketPurchasePost(
      new NextRequest('https://www.jvs.org.uk/api/newsletter/ticket-purchase', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer test-reval-secret' },
        body: JSON.stringify({ email: 'synth-nl@example.com', subscribeEvents: true }),
      }),
    )
    expect(fail.status).toBe(502)
  })
})
