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

  it('rejects a missing token without calling Cloudflare', async () => {
    await expect(verifyTurnstile('')).resolves.toBe('rejected')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports a missing secret without calling Cloudflare', async () => {
    delete process.env.TURNSTILE_SECRET_KEY
    await expect(verifyTurnstile('token')).resolves.toBe('misconfigured')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('posts the token to siteverify and accepts a successful check', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    })

    await expect(verifyTurnstile('token')).resolves.toBe('ok')

    expect(fetchMock).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.objectContaining({ method: 'POST' }),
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

  it('treats invalid Turnstile credentials as misconfigured', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: false, 'error-codes': ['invalid-input-secret'] }),
    })
    await expect(verifyTurnstile('token')).resolves.toBe('misconfigured')
  })

  it('is unavailable when Cloudflare cannot be reached', async () => {
    fetchMock.mockRejectedValue(new Error('network'))
    await expect(verifyTurnstile('token')).resolves.toBe('unavailable')
  })
})
