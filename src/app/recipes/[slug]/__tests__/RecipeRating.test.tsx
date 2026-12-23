import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecipeRating, { WIDGET_READY_WAIT_MS } from '../RecipeRating'

const mockTurnstile = {
  execute: jest.fn(),
  reset: jest.fn(),
  getResponsePromise: jest.fn(),
  holdLoad: false,
  releaseWidget: null as null | (() => void),
  lastProps: null as null | {
    siteKey?: string
    options?: { execution?: string; appearance?: string }
    onWidgetLoad?: (widgetId: string) => void
    scriptOptions?: { onError?: () => void }
  },
}

jest.mock('@marsidev/react-turnstile', () => {
  // The mock factory is hoisted above imports, so React is loaded here.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react')
  return {
    Turnstile: React.forwardRef((
      props: {
        siteKey?: string
        options?: { execution?: string; appearance?: string }
        onWidgetLoad?: (widgetId: string) => void
        scriptOptions?: { onError?: () => void }
      },
      ref: React.Ref<unknown>,
    ) => {
      const propsRef = React.useRef(props)
      propsRef.current = props
      mockTurnstile.lastProps = props
      React.useImperativeHandle(ref, () => ({
        execute: mockTurnstile.execute,
        reset: mockTurnstile.reset,
        getResponsePromise: mockTurnstile.getResponsePromise,
      }))
      React.useEffect(() => {
        if (mockTurnstile.holdLoad) {
          mockTurnstile.releaseWidget = () => propsRef.current.onWidgetLoad?.('widget-1')
          return
        }
        propsRef.current.onWidgetLoad?.('widget-1')
      }, [])
      return React.createElement('div', { 'data-testid': 'turnstile' })
    }),
  }
})

const fetchMock = global.fetch as jest.Mock

function ratingResponse(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })
}

function expectVisibleMessage(text: string) {
  const nodes = screen.getAllByText(text)
  expect(nodes.some((node) => !node.className.includes('sr-only'))).toBe(true)
  expect(screen.getByRole('status')).toHaveTextContent(text)
}

function defer<T>() {
  let resolve: (value: T) => void = () => undefined
  let reject: (reason?: unknown) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('RecipeRating', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    mockTurnstile.execute.mockReset()
    mockTurnstile.reset.mockReset()
    mockTurnstile.getResponsePromise.mockReset()
    mockTurnstile.holdLoad = false
    mockTurnstile.releaseWidget = null
    mockTurnstile.lastProps = null
    mockTurnstile.getResponsePromise.mockResolvedValue('token-1')
  })

  it('does not call a score No ratings yet while the rating is still loading', () => {
    fetchMock.mockReturnValue(new Promise(() => undefined))
    render(<RecipeRating recipeId="recipe-1" />)

    expect(screen.getByText('Loading ratings')).toBeInTheDocument()
    expect(screen.queryByText('No ratings yet')).not.toBeInTheDocument()
    expect(screen.queryByText('Ratings unavailable')).not.toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })

  it('shows empty stars for a recipe nobody has rated', async () => {
    fetchMock.mockReturnValue(ratingResponse({ average: null, count: 0, mine: null }))
    render(<RecipeRating recipeId="recipe-1" />)

    expect(await screen.findByText('No ratings yet')).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Rate this recipe' })).toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(5)
    expect(screen.getByRole('radio', { name: '1 star' })).not.toBeChecked()
    expect(screen.getByRole('radio', { name: '5 stars' })).not.toBeChecked()
    expect(mockTurnstile.execute).not.toHaveBeenCalled()
    expect(mockTurnstile.lastProps).toEqual(
      expect.objectContaining({
        siteKey: '0x4AAAAAAB3p-V-5tOja4wWN',
        options: expect.objectContaining({
          execution: 'execute',
          appearance: 'interaction-only',
        }),
      }),
    )
  })

  it('shows the public score as text and leaves the stars empty until this browser votes', async () => {
    fetchMock.mockReturnValue(ratingResponse({ average: 4.3, count: 12, mine: null }))
    render(<RecipeRating recipeId="recipe-1" />)

    expect(await screen.findByText('4.3 out of 5 · 12 ratings')).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Rate this recipe' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '2 stars' })).not.toBeChecked()
    expect(screen.getByRole('radio', { name: '1 star' }).querySelector('svg')).toHaveClass('text-gray-300')
  })

  it('shows this browser’s saved stars separately from the public score', async () => {
    fetchMock.mockReturnValue(ratingResponse({ average: 4.3, count: 12, mine: 2 }))
    render(<RecipeRating recipeId="recipe-1" />)

    expect(await screen.findByRole('radiogroup', { name: 'Your rating' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '2 stars' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '1 star' }).querySelector('svg')).toHaveClass('text-yellow-400')
    expect(screen.getByRole('radio', { name: '2 stars' }).querySelector('svg')).toHaveClass('text-yellow-400')
    expect(screen.getByRole('radio', { name: '3 stars' }).querySelector('svg')).toHaveClass('text-gray-300')
  })

  it('says ratings are unavailable when the read fails, and keeps the stars hidden', async () => {
    fetchMock.mockReturnValue(ratingResponse({ error: 'Ratings unavailable' }, 503))
    render(<RecipeRating recipeId="recipe-1" />)

    expect(await screen.findByText('Ratings unavailable')).toBeInTheDocument()
    expect(screen.queryByText('No ratings yet')).not.toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })

  it('fills the chosen stars immediately and updates the public score only after the server confirms', async () => {
    const user = userEvent.setup()
    const pending = defer<unknown>()
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return pending.promise
      return ratingResponse({ average: 4.3, count: 12, mine: null })
    })
    render(<RecipeRating recipeId="recipe-1" />)
    await screen.findByText('4.3 out of 5 · 12 ratings')

    await user.click(screen.getByRole('radio', { name: '2 stars' }))

    expect(screen.getByRole('radio', { name: '2 stars' })).toBeChecked()
    expect(screen.getByText('4.3 out of 5 · 12 ratings')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '5 stars' })).toBeDisabled()
    expect(mockTurnstile.reset).toHaveBeenCalled()
    expect(mockTurnstile.execute).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/recipes/recipe-1/rating',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify({ rating: 2, turnstileToken: 'token-1' }),
      }),
    )

    pending.resolve(ratingResponse({ average: 4.1, count: 13, mine: 2 }))
    expect(await screen.findByText('4.1 out of 5 · 13 ratings')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Your rating is 2 out of 5.')
    expect(screen.getByRole('radiogroup', { name: 'Your rating' })).toBeInTheDocument()
  })

  it('does nothing when the visitor selects the star they already saved', async () => {
    const user = userEvent.setup()
    fetchMock.mockReturnValue(ratingResponse({ average: 4.3, count: 12, mine: 2 }))
    render(<RecipeRating recipeId="recipe-1" />)
    await screen.findByRole('radio', { name: '2 stars' })

    await user.click(screen.getByRole('radio', { name: '2 stars' }))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(mockTurnstile.execute).not.toHaveBeenCalled()
  })

  it('restores the last confirmed stars when the vote is rejected', async () => {
    const user = userEvent.setup()
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return ratingResponse({ error: 'no' }, 400)
      return ratingResponse({ average: 4.3, count: 12, mine: 2 })
    })
    render(<RecipeRating recipeId="recipe-1" />)
    await screen.findByRole('radio', { name: '2 stars' })

    await user.click(screen.getByRole('radio', { name: '5 stars' }))

    expect(await screen.findByRole('radio', { name: '2 stars' })).toBeChecked()
    expect(screen.getByText('4.3 out of 5 · 12 ratings')).toBeInTheDocument()
    expectVisibleMessage("Couldn't save your rating. Please try again.")
  })

  it('shows the same failure when the challenge does not return a token', async () => {
    const user = userEvent.setup()
    mockTurnstile.getResponsePromise.mockRejectedValue(new Error('challenge failed'))
    fetchMock.mockReturnValue(ratingResponse({ average: 4.3, count: 12, mine: 2 }))
    render(<RecipeRating recipeId="recipe-1" />)
    await screen.findByRole('radio', { name: '2 stars' })

    await user.click(screen.getByRole('radio', { name: '5 stars' }))

    expectVisibleMessage("Couldn't save your rating. Please try again.")
    expect(screen.getByRole('radio', { name: '2 stars' })).toBeChecked()
    expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(0)
  })

  it('clears the previous save error when the visitor tries again', async () => {
    const user = userEvent.setup()
    const retry = defer<unknown>()
    let posts = 0
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts += 1
        if (posts === 1) return ratingResponse({ error: 'no' }, 400)
        return retry.promise
      }
      return ratingResponse({ average: 4.3, count: 12, mine: 2 })
    })
    render(<RecipeRating recipeId="recipe-1" />)
    await screen.findByRole('radio', { name: '2 stars' })
    await user.click(screen.getByRole('radio', { name: '5 stars' }))
    expectVisibleMessage("Couldn't save your rating. Please try again.")

    await user.click(screen.getByRole('radio', { name: '4 stars' }))

    expect(screen.queryByText("Couldn't save your rating. Please try again.")).not.toBeInTheDocument()
    await act(async () => {
      retry.resolve(ratingResponse({ average: 4.1, count: 13, mine: 4 }))
    })
    expect(await screen.findByText('Your rating is 4 out of 5.')).toBeInTheDocument()
  })

  it('keeps voting disabled until Turnstile is ready, then the first click saves once', async () => {
    const user = userEvent.setup()
    mockTurnstile.holdLoad = true
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return ratingResponse({ average: 4, count: 1, mine: 4 })
      return ratingResponse({ average: null, count: 0, mine: null })
    })
    render(<RecipeRating recipeId="recipe-1" />)
    await screen.findByText('No ratings yet')

    expect(screen.getByRole('radio', { name: '4 stars' })).toBeDisabled()
    expect(mockTurnstile.execute).not.toHaveBeenCalled()

    mockTurnstile.releaseWidget?.()
    await waitFor(() => expect(screen.getByRole('radio', { name: '4 stars' })).toBeEnabled())
    await user.click(screen.getByRole('radio', { name: '4 stars' }))

    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')
      expect(posts).toHaveLength(1)
    })
    expect(mockTurnstile.execute).toHaveBeenCalledTimes(1)
  })

  it('shows a visible message when the Turnstile script fails to load', async () => {
    mockTurnstile.holdLoad = true
    fetchMock.mockReturnValue(ratingResponse({ average: null, count: 0, mine: null }))
    render(<RecipeRating recipeId="recipe-1" />)
    await screen.findByText('No ratings yet')

    const onScriptError = mockTurnstile.lastProps?.scriptOptions?.onError
    expect(onScriptError).toEqual(expect.any(Function))
    act(() => {
      onScriptError?.()
    })

    expectVisibleMessage("Couldn't load the rating check. Please try again.")
    expect(screen.getByRole('radio', { name: '1 star' })).toBeDisabled()
    expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(0)
  })

  it('ignores a second choice while the first vote is still saving', async () => {
    const user = userEvent.setup()
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return new Promise(() => undefined)
      return ratingResponse({ average: null, count: 0, mine: null })
    })
    render(<RecipeRating recipeId="recipe-1" />)
    await screen.findByText('No ratings yet')

    await user.click(screen.getByRole('radio', { name: '4 stars' }))
    await user.click(screen.getByRole('radio', { name: '5 stars' }))

    await waitFor(() => expect(mockTurnstile.execute).toHaveBeenCalledTimes(1))
    const posts = fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(screen.getByRole('radio', { name: '4 stars' })).toBeChecked()
  })

  it('does not offer a reload when Turnstile becomes ready during the wait', async () => {
    jest.useFakeTimers()
    try {
      mockTurnstile.holdLoad = true
      fetchMock.mockReturnValue(ratingResponse({ average: null, count: 0, mine: null }))
      render(<RecipeRating recipeId="recipe-1" />)
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(screen.getByText('No ratings yet')).toBeInTheDocument()

      act(() => {
        jest.advanceTimersByTime(WIDGET_READY_WAIT_MS - 1)
      })
      expect(screen.queryByRole('button', { name: 'Reload to try again' })).not.toBeInTheDocument()

      act(() => {
        mockTurnstile.releaseWidget?.()
      })
      act(() => {
        jest.advanceTimersByTime(WIDGET_READY_WAIT_MS)
      })

      expect(screen.queryByRole('button', { name: 'Reload to try again' })).not.toBeInTheDocument()
      expect(screen.getByRole('radio', { name: '1 star' })).toBeEnabled()
    } finally {
      jest.useRealTimers()
    }
  })

  it('lets a keyboard user move to 3 stars and save only that choice', async () => {
    const user = userEvent.setup()
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return ratingResponse({ average: 3, count: 1, mine: 3 })
      return ratingResponse({ average: null, count: 0, mine: null })
    })
    render(<RecipeRating recipeId="recipe-1" />)
    await screen.findByText('No ratings yet')

    await user.tab()
    expect(screen.getByRole('radio', { name: '1 star' })).toHaveFocus()
    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(screen.getByRole('radio', { name: '3 stars' })).toHaveFocus()
    expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(0)

    await user.keyboard('{Enter}')

    expect(await screen.findByRole('status')).toHaveTextContent('Your rating is 3 out of 5.')
    expect(screen.getByRole('radio', { name: '3 stars' })).toBeChecked()
    const posts = fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(JSON.parse(posts[0][1].body)).toMatchObject({ rating: 3, turnstileToken: 'token-1' })
  })
})
