/**
 * @jest-environment node
 */
import { sendEmailViaMailgun } from '../email'

const originalFetch = global.fetch
const originalApiKey = process.env.MAILGUN_API_KEY
const originalFromAddress = process.env.MAILGUN_FROM_ADDRESS

describe('sendEmailViaMailgun', () => {
  const fetchMock = jest.fn()

  const validEmail = {
    from: 'Test User',
    fromEmail: 'test@example.com',
    to: 'admin@jvs.org.uk',
    subject: 'Test Subject',
    text: 'Test message',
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

  it('sends email via the Mailgun EU HTTP endpoint with fixed From and Reply-To', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ id: '<msg-1@jvs.org.uk>', message: 'Queued.' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    const result = await sendEmailViaMailgun(validEmail)

    expect(result).toEqual({
      success: true,
      message: 'Email sent successfully via EU Mailgun region',
      messageId: '<msg-1@jvs.org.uk>',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.eu.mailgun.net/v3/jvs.org.uk/messages')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe(`Basic ${btoa('api:test-mailgun-key')}`)
    const sent = init.body as FormData
    expect(sent.get('from')).toBe('Test User <noreply@jvs.org.uk>')
    expect(sent.get('to')).toBe('admin@jvs.org.uk')
    expect(sent.get('subject')).toBe('Test Subject')
    expect(sent.get('text')).toBe('Test message')
    expect(sent.get('h:Reply-To')).toBe('test@example.com')
  })

  it('strips CR/LF characters from display name and subject headers', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ id: 'msg-2' }), { status: 200 }),
    )

    await sendEmailViaMailgun({
      ...validEmail,
      from: 'Alice\r\nBcc: evil@example.com',
      subject: 'Hello\r\nX-Injected: yes',
    })

    const sent = fetchMock.mock.calls[0][1].body as FormData
    expect(String(sent.get('from'))).not.toMatch(/[\r\n]/)
    expect(String(sent.get('subject'))).not.toMatch(/[\r\n]/)
  })

  it('rejects invalid or header-injection email addresses before calling Mailgun', async () => {
    expect(
      await sendEmailViaMailgun({ ...validEmail, fromEmail: 'bad@example.com\r\nBcc: x@y.z' }),
    ).toEqual({ success: false, error: 'Invalid email address' })
    expect(
      await sendEmailViaMailgun({ ...validEmail, to: 'not-an-email' }),
    ).toEqual({ success: false, error: 'Invalid email address' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns configuration error when MAILGUN_API_KEY is missing', async () => {
    delete process.env.MAILGUN_API_KEY

    const result = await sendEmailViaMailgun(validEmail)

    expect(result).toEqual({
      success: false,
      error: 'Email service not configured - MAILGUN_API_KEY not found',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports HTTP status when Mailgun rejects the request', async () => {
    fetchMock.mockResolvedValue(new Response('Unauthorized', { status: 401 }))

    const result = await sendEmailViaMailgun(validEmail)

    expect(result).toEqual({ success: false, error: 'HTTP 401' })
  })

  it('handles network errors and non-Error throws cleanly', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Network error'))
    expect(await sendEmailViaMailgun(validEmail)).toEqual({
      success: false,
      error: 'Network error',
    })

    fetchMock.mockRejectedValueOnce('unexpected failure')
    expect(await sendEmailViaMailgun(validEmail)).toEqual({
      success: false,
      error: 'Unknown error occurred',
    })
  })
})
