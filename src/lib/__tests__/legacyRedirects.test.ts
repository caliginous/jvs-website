/**
 * @jest-environment node
 */
import config from '../../../next.config'
import { modifyRouteRegex } from 'next/dist/lib/redirect-status'
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match'
import { prepareDestination } from 'next/dist/shared/lib/router/utils/prepare-destination'

type RedirectRule = {
  source: string
  destination: string
}

type NextConfigWithRedirects = {
  redirects: () => Promise<RedirectRule[]>
}

const nextConfig = config as NextConfigWithRedirects

function matcherFor(source: string) {
  return getPathMatch(source, {
    strict: true,
    removeUnnamedParams: true,
    regexModifier: (regex: string) => modifyRouteRegex(regex, ['/_next']),
  })
}

// trailingSlash is false, so Next strips a trailing slash before custom redirects.
function redirectChain(pathname: string, rule: RedirectRule): string[] {
  const hops: string[] = []
  let current = pathname

  if (current.length > 1 && current.endsWith('/')) {
    current = current.replace(/\/+$/, '') || '/'
    hops.push(current)
  }

  const params = matcherFor(rule.source)(current)
  if (params) {
    const prepared = prepareDestination({
      destination: rule.destination,
      params,
      query: {},
    })
    hops.push(prepared.newUrl)
  }

  return hops
}

describe('legacy magazine redirects', () => {
  it('sends jvs-mag-online slugs to the current jvs-mag slug', async () => {
    const redirects = await nextConfig.redirects()
    const rule = redirects.find((redirect) =>
      redirect.source.includes('jvs-mag-online'),
    )

    expect(rule).toBeDefined()
    if (!rule) return

    expect(redirectChain('/magazine/jvs-mag-online-issue-12', rule)).toEqual([
      '/magazine/jvs-mag-issue-12',
    ])
    expect(redirectChain('/magazine/jvs-mag-online-issue-12/', rule)).toEqual([
      '/magazine/jvs-mag-online-issue-12',
      '/magazine/jvs-mag-issue-12',
    ])
  })

  it('keeps every configured redirect source valid for Next', async () => {
    const redirects = await nextConfig.redirects()

    for (const redirect of redirects) {
      expect(() => matcherFor(redirect.source)).not.toThrow()
    }
  })
})
