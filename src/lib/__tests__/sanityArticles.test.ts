jest.mock('next/cache', () => ({
  unstable_cache: (fn: unknown) => fn,
}))

jest.mock('@sanity/client', () => ({
  createClient: jest.fn(() => ({fetch: jest.fn()})),
}))

import {createClient} from '@sanity/client'
import {getSanityArticles} from '../articles/clients/sanity'

const createSanityClient = createClient as jest.Mock

describe('article Sanity client', () => {
  it('reads published documents only, so a draft is not a second copy', () => {
    expect(getSanityArticles).toBeDefined()
    expect(createSanityClient).toHaveBeenCalledWith(
      expect.objectContaining({perspective: 'published'}),
    )
  })
})
