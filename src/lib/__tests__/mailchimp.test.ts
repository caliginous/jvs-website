/**
 * @jest-environment node
 */
import {
  EVENTS_AUDIENCE_ID,
  isMailchimpConfigured,
  NEWSLETTER_AUDIENCE_ID,
  subscribeToMailchimpList,
} from '../mailchimp'

const originalFetch = global.fetch
const originalKey = process.env.MAILCHIMP_API_KEY
const originalPrefix = process.env.MAILCHIMP_SERVER_PREFIX

const PII_MARKERS = ['synth-mc@example.com', 'test-mailchimp-key', 'DETAIL-SECRET']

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

describe('subscribeToMailchimpList', () => {
  const fetchMock = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock
    process.env.MAILCHIMP_API_KEY = 'test-mailchimp-key'
    process.env.MAILCHIMP_SERVER_PREFIX = 'us4'
  })

  afterAll(() => {
    global.fetch = originalFetch
    if (originalKey === undefined) delete process.env.MAILCHIMP_API_KEY
    else process.env.MAILCHIMP_API_KEY = originalKey
    if (originalPrefix === undefined) delete process.env.MAILCHIMP_SERVER_PREFIX
    else process.env.MAILCHIMP_SERVER_PREFIX = originalPrefix
  })

  it('preserves double opt-in pending payload, audience ID, source, tags, and abort signal', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'mc-member-1',
          email_address: 'SYNTH-MC@EXAMPLE.COM',
          list_id: NEWSLETTER_AUDIENCE_ID,
          status: 'pending',
        }),
        { status: 200 },
      ),
    )

    const stop = captureLogs()
    const result = await subscribeToMailchimpList({
      email: 'synth-mc@example.com',
      listId: NEWSLETTER_AUDIENCE_ID,
      listName: 'Newsletter',
      source: 'Website Footer',
      tags: ['website', 'footer-signup'],
      route: '/api/newsletter',
      requestId: 'req-mc-1',
    })
    const logs = stop()

    expect(result).toEqual({
      success: true,
      alreadySubscribed: false,
      outcome: 'accepted',
      httpStatus: 200,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`https://us4.api.mailchimp.com/3.0/lists/${NEWSLETTER_AUDIENCE_ID}/members`)
    expect(init.signal).toBeDefined()
    expect(JSON.parse(init.body)).toEqual({
      email_address: 'synth-mc@example.com',
      status: 'pending',
      tags: ['website', 'footer-signup'],
      merge_fields: { SOURCE: 'Website Footer' },
    })
    for (const marker of PII_MARKERS) expect(logs).not.toContain(marker)
    expect(logs).toContain('"audience":"newsletter"')
  })

  it('returns misconfigured without calling Mailchimp when API key or server prefix is invalid', async () => {
    delete process.env.MAILCHIMP_API_KEY
    expect(isMailchimpConfigured()).toBe(false)
    expect(
      await subscribeToMailchimpList({
        email: 'synth-mc@example.com',
        listId: EVENTS_AUDIENCE_ID,
        listName: 'Events',
        source: 'Website Footer',
        tags: ['website'],
      }),
    ).toMatchObject({ success: false, outcome: 'misconfigured' })

    process.env.MAILCHIMP_API_KEY = 'test-mailchimp-key'
    process.env.MAILCHIMP_SERVER_PREFIX = 'us4.evil.example/'
    expect(isMailchimpConfigured()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('maps generic Member Exists to member_exists outcome without leaking email or detail', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ title: 'Member Exists', detail: 'synth-mc@example.com DETAIL-SECRET' }), {
        status: 400,
      }),
    )

    const stop = captureLogs()
    const result = await subscribeToMailchimpList({
      email: 'synth-mc@example.com',
      listId: EVENTS_AUDIENCE_ID,
      listName: 'Events',
      source: 'Website Footer',
      tags: ['website'],
    })
    const logs = stop()

    expect(result).toEqual({
      success: true,
      alreadySubscribed: true,
      outcome: 'member_exists',
      httpStatus: 400,
    })
    for (const marker of PII_MARKERS) expect(logs).not.toContain(marker)
  })

  it('treats malformed, contradictory, or identity-mismatched HTTP 200 responses as unavailable without logging body', async () => {
    const malformedBodies: unknown[] = [
      {},
      { success: false },
      { error: 'synthetic DETAIL-SECRET', success: false },
      { status: 'pending', ok: false },
      { status: 'pending', error: 'synthetic DETAIL-SECRET' },
      { status: 'pending', errors: [{ message: 'DETAIL-SECRET' }] },
      { status: 'pending', errors: 'bad-errors-type' },
      { status: 'unsubscribed' },
      { status: 'subscribed' },
      { status: 'cleaned' },
      { status: 400, title: 'Invalid Resource' },
      { status: 'pending', email_address: 'other@example.com', list_id: NEWSLETTER_AUDIENCE_ID },
      { status: 'pending', email_address: 'synth-mc@example.com', list_id: EVENTS_AUDIENCE_ID },
      { status: 'pending', email_address: 123, list_id: NEWSLETTER_AUDIENCE_ID },
      { status: 'pending', email_address: null, list_id: NEWSLETTER_AUDIENCE_ID },
      { status: 'pending', email_address: 'synth-mc@example.com', list_id: null },
      ['unexpected-array'],
    ]

    for (const body of malformedBodies) {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200 }))
      const stop = captureLogs()
      const res = await subscribeToMailchimpList({
        email: 'synth-mc@example.com',
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Website Footer',
        tags: ['website'],
      })
      const logs = stop()
      expect(res).toMatchObject({ success: false, alreadySubscribed: false, outcome: 'unavailable', httpStatus: 200 })
      for (const marker of PII_MARKERS) expect(logs).not.toContain(marker)
      expect(logs).not.toContain('other@example.com')
    }
    expect(fetchMock).toHaveBeenCalledTimes(malformedBodies.length)
  })

  it('accepts pending response with unrelated metadata and valid boolean true success/ok indicators', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'mc-meta-1',
          unique_email_id: 'uid-123',
          email_type: 'html',
          email_address: 'synth-mc@example.com',
          list_id: NEWSLETTER_AUDIENCE_ID,
          status: 'pending',
        }),
        { status: 200 },
      ),
    )
    expect(
      await subscribeToMailchimpList({
        email: 'synth-mc@example.com',
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Website Footer',
        tags: ['website'],
      }),
    ).toMatchObject({ success: true, outcome: 'accepted', httpStatus: 200 })

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'mc-bool-1',
          email_address: 'synth-mc@example.com',
          list_id: NEWSLETTER_AUDIENCE_ID,
          status: 'pending',
          success: true,
          ok: true,
        }),
        { status: 200 },
      ),
    )
    expect(
      await subscribeToMailchimpList({
        email: 'synth-mc@example.com',
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Website Footer',
        tags: ['website'],
      }),
    ).toMatchObject({ success: true, outcome: 'accepted', httpStatus: 200 })
  })

  it.each([false, 'false', 'true', 0, 1, null, [], {}])(
    'rejects malformed optional success/ok indicator value %p as unavailable with zero retries or PII logs',
    async (badValue) => {
      for (const field of ['success', 'ok'] as const) {
        fetchMock.mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              id: 'mc-bad-ind',
              email_address: 'synth-mc@example.com',
              list_id: NEWSLETTER_AUDIENCE_ID,
              status: 'pending',
              [field]: badValue,
            }),
            { status: 200 },
          ),
        )
        const callsBefore = fetchMock.mock.calls.length
        const stop = captureLogs()
        const res = await subscribeToMailchimpList({
          email: 'synth-mc@example.com',
          listId: NEWSLETTER_AUDIENCE_ID,
          listName: 'Newsletter',
          source: 'Website Footer',
          tags: ['website'],
        })
        const logs = stop()
        expect(res).toMatchObject({
          success: false,
          alreadySubscribed: false,
          outcome: 'unavailable',
          httpStatus: 200,
        })
        expect(fetchMock.mock.calls.length - callsBefore).toBe(1)
        for (const marker of PII_MARKERS) expect(logs).not.toContain(marker)
      }
    },
  )

  it('classifies HTTP 429 and all 5xx responses as unavailable rather than permanent rejection', async () => {
    for (const status of [408, 429, 500, 502, 503, 504]) {
      fetchMock.mockResolvedValueOnce(new Response('DETAIL-SECRET', { status }))
      const res = await subscribeToMailchimpList({
        email: 'synth-mc@example.com',
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Website Footer',
        tags: ['website'],
      })
      expect(res).toMatchObject({ success: false, outcome: 'unavailable', httpStatus: status })
    }
  })

  it('distinguishes rejected, unavailable, malformed 200, and timeout outcomes with zero PII', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ title: 'Invalid Resource', detail: 'DETAIL-SECRET synth-mc@example.com' }), {
        status: 400,
      }),
    )
    const stop1 = captureLogs()
    expect(
      await subscribeToMailchimpList({
        email: 'synth-mc@example.com',
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Website Footer',
        tags: ['website'],
      }),
    ).toMatchObject({ success: false, outcome: 'rejected', httpStatus: 400 })
    for (const marker of PII_MARKERS) expect(stop1()).not.toContain(marker)

    fetchMock.mockResolvedValueOnce(new Response('bad-gateway', { status: 502 }))
    expect(
      await subscribeToMailchimpList({
        email: 'synth-mc@example.com',
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Website Footer',
        tags: ['website'],
      }),
    ).toMatchObject({ success: false, outcome: 'unavailable', httpStatus: 502 })

    fetchMock.mockResolvedValueOnce(new Response('not-json', { status: 200 }))
    expect(
      await subscribeToMailchimpList({
        email: 'synth-mc@example.com',
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Website Footer',
        tags: ['website'],
      }),
    ).toMatchObject({ success: false, outcome: 'unavailable', httpStatus: 200 })

    fetchMock.mockRejectedValueOnce(Object.assign(new Error('DETAIL-SECRET'), { name: 'AbortError' }))
    const stop4 = captureLogs()
    expect(
      await subscribeToMailchimpList({
        email: 'synth-mc@example.com',
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Website Footer',
        tags: ['website'],
      }),
    ).toMatchObject({ success: false, outcome: 'timeout' })
    for (const marker of PII_MARKERS) expect(stop4()).not.toContain(marker)

    expect(fetchMock).toHaveBeenCalledTimes(4)
  })
})
