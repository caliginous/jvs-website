/**
 * @jest-environment node
 */
import { sendEmailViaMailgun } from '../email'

const originalFetch = global.fetch
const originalApiKey = process.env.MAILGUN_API_KEY
const originalFromAddress = process.env.MAILGUN_FROM_ADDRESS

const PII_MARKERS = ['SYNTH-NAME-42', 'synth-42@example.com', 'SYNTH-MSG-42', 'test-mailgun-key']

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

describe('sendEmailViaMailgun', () => {
  const fetchMock = jest.fn()

  const validEmail = {
    from: 'SYNTH-NAME-42',
    fromEmail: 'synth-42@example.com',
    to: 'admin@jvs.org.uk',
    subject: 'Test Subject SYNTH-MSG-42',
    text: 'Test message SYNTH-MSG-42',
  }

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock
    process.env.MAILGUN_API_KEY = 'test-mailgun-key'
    delete process.env.MAILGUN_FROM_ADDRESS
  })

  afterAll(() => {
    global.fetch = originalFetch
    if (originalApiKey === undefined) delete process.env.MAILGUN_API_KEY
    else process.env.MAILGUN_API_KEY = originalApiKey
    if (originalFromAddress === undefined) delete process.env.MAILGUN_FROM_ADDRESS
    else process.env.MAILGUN_FROM_ADDRESS = originalFromAddress
  })

  it('sends email via the Mailgun EU HTTP endpoint with fixed From, Reply-To, and abort signal', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ id: '<msg-1@jvs.org.uk>', message: 'Queued.' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    const stop = captureLogs()
    const result = await sendEmailViaMailgun(validEmail, undefined, {
      route: '/api/contact',
      requestId: 'req-123',
    })
    const logs = stop()

    expect(result).toEqual({
      success: true,
      outcome: 'accepted',
      httpStatus: 200,
      message: 'Email accepted for delivery',
      messageId: '<msg-1@jvs.org.uk>',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.eu.mailgun.net/v3/jvs.org.uk/messages')
    expect(init.method).toBe('POST')
    expect(init.signal).toBeDefined()
    expect(init.headers.Authorization).toBe(`Basic ${btoa('api:test-mailgun-key')}`)
    const sent = init.body as FormData
    expect(sent.get('from')).toBe('SYNTH-NAME-42 <noreply@jvs.org.uk>')
    expect(sent.get('to')).toBe('admin@jvs.org.uk')
    expect(sent.get('subject')).toBe('Test Subject SYNTH-MSG-42')
    expect(sent.get('text')).toBe('Test message SYNTH-MSG-42')
    expect(sent.get('h:Reply-To')).toBe('synth-42@example.com')

    for (const marker of PII_MARKERS) {
      expect(logs).not.toContain(marker)
    }
    expect(logs).toContain('"outcome":"accepted"')
    expect(logs).toContain('"requestId":"req-123"')
  })

  it('strips CR/LF characters from display name and subject headers', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: 'msg-2' }), { status: 200 }))

    await sendEmailViaMailgun({
      ...validEmail,
      from: 'Alice\r\nBcc: evil@example.com',
      subject: 'Hello\r\nX-Injected: yes',
    })

    const sent = fetchMock.mock.calls[0][1].body as FormData
    expect(String(sent.get('from'))).not.toMatch(/[\r\n]/)
    expect(String(sent.get('subject'))).not.toMatch(/[\r\n]/)
  })

  it('distinguishes invalid visitor Reply-To (invalid_input) from invalid server recipient (misconfigured) without logging addresses', async () => {
    const stopVisitor = captureLogs()
    expect(
      await sendEmailViaMailgun({ ...validEmail, fromEmail: 'bad@example.com\r\nBcc: x@y.z' }),
    ).toMatchObject({ success: false, outcome: 'invalid_input' })
    const visitorLogs = stopVisitor()
    for (const marker of PII_MARKERS) expect(visitorLogs).not.toContain(marker)
    expect(visitorLogs).not.toContain('bad@example.com')

    const stopRecipient = captureLogs()
    expect(await sendEmailViaMailgun({ ...validEmail, to: 'bad-configured-dest' })).toMatchObject({
      success: false,
      outcome: 'misconfigured',
    })
    const recipientLogs = stopRecipient()
    expect(recipientLogs).not.toContain('bad-configured-dest')
    for (const marker of PII_MARKERS) expect(recipientLogs).not.toContain(marker)
    expect(recipientLogs).toContain('"outcome":"misconfigured"')

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns misconfigured outcome when MAILGUN_API_KEY is missing without calling Mailgun', async () => {
    delete process.env.MAILGUN_API_KEY

    const stop = captureLogs()
    const result = await sendEmailViaMailgun(validEmail)
    const logs = stop()

    expect(result).toEqual({
      success: false,
      outcome: 'misconfigured',
      error: 'Email service not configured',
    })
    expect(fetchMock).not.toHaveBeenCalled()
    for (const marker of PII_MARKERS) {
      expect(logs).not.toContain(marker)
    }
  })

  it('distinguishes Mailgun rejections (401/400/500) from unavailable responses (502/503/504) without logging body', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Unauthorized SYNTH-MSG-42', { status: 401 }))
    const stop1 = captureLogs()
    const r401 = await sendEmailViaMailgun(validEmail)
    const logs1 = stop1()
    expect(r401).toEqual({ success: false, outcome: 'rejected', httpStatus: 401, error: 'HTTP 401' })
    for (const marker of PII_MARKERS) expect(logs1).not.toContain(marker)

    fetchMock.mockResolvedValueOnce(new Response('Bad Gateway SYNTH-MSG-42', { status: 502 }))
    const stop2 = captureLogs()
    const r502 = await sendEmailViaMailgun(validEmail)
    const logs2 = stop2()
    expect(r502).toEqual({ success: false, outcome: 'unavailable', httpStatus: 502, error: 'HTTP 502' })
    for (const marker of PII_MARKERS) expect(logs2).not.toContain(marker)
  })

  it('treats malformed or id-less 200 responses as unconfirmed (unavailable)', async () => {
    fetchMock.mockResolvedValueOnce(new Response('not-json', { status: 200 }))
    expect(await sendEmailViaMailgun(validEmail)).toEqual({
      success: false,
      outcome: 'unavailable',
      httpStatus: 200,
      error: 'Unconfirmed provider response',
    })

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ message: 'queued?' }), { status: 200 }))
    expect(await sendEmailViaMailgun(validEmail)).toEqual({
      success: false,
      outcome: 'unavailable',
      httpStatus: 200,
      error: 'Unconfirmed provider response',
    })
  })

  it('handles timeout, network errors, and non-Error throws without retries or PII leakage', async () => {
    const abortErr = Object.assign(new Error('Aborted SYNTH-MSG-42'), { name: 'AbortError' })
    fetchMock.mockRejectedValueOnce(abortErr)
    const stopTimeout = captureLogs()
    expect(await sendEmailViaMailgun(validEmail)).toEqual({
      success: false,
      outcome: 'timeout',
      error: 'Provider request timed out',
    })
    for (const marker of PII_MARKERS) expect(stopTimeout()).not.toContain(marker)

    fetchMock.mockRejectedValueOnce(new Error('Network SYNTH-MSG-42'))
    const stopNet = captureLogs()
    expect(await sendEmailViaMailgun(validEmail)).toEqual({
      success: false,
      outcome: 'unavailable',
      error: 'Provider unavailable',
    })
    for (const marker of PII_MARKERS) expect(stopNet()).not.toContain(marker)

    fetchMock.mockRejectedValueOnce('raw secret test-mailgun-key')
    const stopRaw = captureLogs()
    expect(await sendEmailViaMailgun(validEmail)).toEqual({
      success: false,
      outcome: 'unavailable',
      error: 'Provider unavailable',
    })
    for (const marker of PII_MARKERS) expect(stopRaw()).not.toContain(marker)

    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})
