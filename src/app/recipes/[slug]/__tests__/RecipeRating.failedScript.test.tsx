import React from 'react'
import { act, render, screen } from '@testing-library/react'
import { DEFAULT_SCRIPT_ID } from '@marsidev/react-turnstile'
import RecipeRating, { WIDGET_READY_WAIT_MS } from '../RecipeRating'

function ratingResponse(body: unknown) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: async () => body,
  })
}

function installFailedFooterScript() {
  document.getElementById(DEFAULT_SCRIPT_ID)?.remove()
  const script = document.createElement('script')
  script.id = DEFAULT_SCRIPT_ID
  script.src =
    'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onloadTurnstileCallback&render=explicit'
  document.head.appendChild(script)
  script.dispatchEvent(new Event('error'))
}

async function flushRatingLoad() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('RecipeRating after the listing script has failed', () => {
  const fetchMock = global.fetch as jest.Mock

  beforeEach(() => {
    jest.useFakeTimers()
    fetchMock.mockReset()
    delete (window as { turnstile?: unknown }).turnstile
    delete (window as { onloadTurnstileCallback?: unknown }).onloadTurnstileCallback
    installFailedFooterScript()
  })

  afterEach(() => {
    jest.useRealTimers()
    document.getElementById(DEFAULT_SCRIPT_ID)?.remove()
    delete (window as { turnstile?: unknown }).turnstile
    delete (window as { onloadTurnstileCallback?: unknown }).onloadTurnstileCallback
  })

  it('keeps the public score and offers a reload when the reused script never loads the widget', async () => {
    fetchMock.mockReturnValue(ratingResponse({ average: 4.3, count: 12, mine: null }))
    const view = render(<RecipeRating recipeId="recipe-1" />)
    await flushRatingLoad()

    expect(screen.getByText('4.3 out of 5 · 12 ratings')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reload to try again' })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '1 star' })).toBeDisabled()

    act(() => {
      jest.advanceTimersByTime(WIDGET_READY_WAIT_MS)
    })

    const reload = screen.getByRole('button', { name: 'Reload to try again' })
    expect(reload.className).not.toContain('sr-only')
    expect(screen.getByText('4.3 out of 5 · 12 ratings')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '1 star' })).toBeDisabled()

    view.unmount()
    act(() => {
      jest.advanceTimersByTime(WIDGET_READY_WAIT_MS)
    })
  })
})
