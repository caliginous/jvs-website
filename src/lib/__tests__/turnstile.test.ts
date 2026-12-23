/**
 * @jest-environment node
 */
import { verifyTurnstile } from '../turnstile'

describe('verifyTurnstile', () => {
  const fetchMock = global.fetch as jest.Mock

  beforeEach(() => {
    fetchMock.mockReset()
    process.env.TURNSTILE_SECRET_KEY = 'secret'
  })

  it('rejects a missing, whitespace-only, or oversized token without calling Cloudflare', async () => {
    await expect(verifyTurnstile('')).resolves.toBe('rejected')
    await expect(verifyTurnstile('   ')).resolves.toBe('rejected')
    await expect(verifyTurnstile('x'.repeat(2049))).resolves.toBe('rejected')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports a missing secret without calling Cloudflare', async () => {
    delete process.env.TURNSTILE_SECRET_KEY
    await expect(verifyTurnstile('token')).resolves.toBe('misconfigured')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('posts the token to siteverify with abort signal and accepts a successful check', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    })

    await expect(verifyTurnstile('token')).resolves.toBe('ok')

    expect(fetchMock).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.objectContaining({ method: 'POST', signal: expect.anything() }),
    )
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)
    expect(body).toEqual({ secret: 'secret', response: 'token' })
  })

  it('rejects a token Cloudflare does not accept', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: false, 'error-codes': ['invalid-input-response'] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('rejected')
  })

  it('rejects an expired or duplicated token', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: false, 'error-codes': ['timeout-or-duplicate'] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('rejected')
  })

  it('treats an internal Cloudflare error as unavailable', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: false, 'error-codes': ['internal-error'] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('unavailable')
  })

  it('treats a non-OK Cloudflare response as unavailable', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ success: false, 'error-codes': ['internal-error'] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('unavailable')
  })

  it('treats malformed JSON or missing boolean success field as unavailable', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => {
        throw new SyntaxError('bad json')
      },
    })
    await expect(verifyTurnstile('token')).resolves.toBe('unavailable')

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({}),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('unavailable')

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ['unexpected-array'],
    })
    await expect(verifyTurnstile('token')).resolves.toBe('unavailable')
  })

  it('treats invalid Turnstile credentials as misconfigured', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: false, 'error-codes': ['invalid-input-secret'] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('misconfigured')
  })

  it('accepts success: true with absent or empty error-codes array', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('ok')

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, 'error-codes': [] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('ok')
  })

  it('rejects contradictory success: true responses with non-empty error-codes', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, 'error-codes': ['timeout-or-duplicate'] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('rejected')

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, 'error-codes': ['invalid-input-secret'] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('misconfigured')

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, 'error-codes': ['internal-error'] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('unavailable')

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, 'error-codes': ['some-unknown-code'] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('rejected')
  })

  it('treats malformed error-codes values as unavailable', async () => {
    for (const badCodes of ['timeout-or-duplicate', null, 123, {}, [123], ['']]) {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, 'error-codes': badCodes }),
      })
      await expect(verifyTurnstile('token')).resolves.toBe('unavailable')
    }
  })

  it('rejects a token when success is false with no error codes', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: false }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('rejected')
  })

  it('is unavailable when Cloudflare cannot be reached or times out', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network'))
    await expect(verifyTurnstile('token')).resolves.toBe('unavailable')

    fetchMock.mockRejectedValueOnce(Object.assign(new Error('abort'), { name: 'AbortError' }))
    await expect(verifyTurnstile('token')).resolves.toBe('unavailable')
  })
})
