/**
 * @jest-environment jsdom
 */
import {
  initDataLayer,
  pushToDataLayer,
  trackContactFormSubmit,
  trackConversion,
  trackNewsletterSignup,
} from '../analytics'
import {
  initDataLayer as initGtmDataLayer,
  pushToDataLayer as pushGtmDataLayer,
  trackPageView,
} from '../gtm'
import {
  getClientTurnstileSiteKey,
  PRODUCTION_TURNSTILE_SITE_KEY,
} from '../turnstileConfig'

describe('client-side analytics & Turnstile preview suppression', () => {
  const origPublicEnv = process.env.NEXT_PUBLIC_VERCEL_ENV
  const origSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
  const origPreviewSiteKey = process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_VERCEL_ENV
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
    delete process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY
    delete document.documentElement.dataset.jvsAnalytics
    delete document.documentElement.dataset.jvsEnv
    window.dataLayer = []
  })

  afterEach(() => {
    if (origPublicEnv === undefined) delete process.env.NEXT_PUBLIC_VERCEL_ENV
    else process.env.NEXT_PUBLIC_VERCEL_ENV = origPublicEnv
    if (origSiteKey === undefined) delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
    else process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = origSiteKey
    if (origPreviewSiteKey === undefined) delete process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY
    else process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY = origPreviewSiteKey
  })

  it('pushes analytics and GTM events normally outside preview', () => {
    initDataLayer()
    trackContactFormSubmit({ formType: 'general_contact' })
    trackNewsletterSignup('footer')
    trackConversion({ conversionType: 'enquiry' })
    pushToDataLayer({ event: 'custom' })
    initGtmDataLayer()
    pushGtmDataLayer({ event: 'gtm_custom' })
    trackPageView('https://www.jvs.org.uk/')

    expect(window.dataLayer.length).toBeGreaterThanOrEqual(6)
    expect(getClientTurnstileSiteKey()).toBe(PRODUCTION_TURNSTILE_SITE_KEY)
  })

  it('suppresses all analytics and GTM pushes when DOM marks analytics disabled even without NEXT_PUBLIC_VERCEL_ENV', () => {
    document.documentElement.dataset.jvsAnalytics = 'disabled'
    document.documentElement.dataset.jvsEnv = 'preview'

    initDataLayer()
    trackContactFormSubmit({ formType: 'general_contact' })
    trackNewsletterSignup('footer')
    trackConversion({ conversionType: 'enquiry' })
    pushToDataLayer({ event: 'custom' })
    initGtmDataLayer()
    pushGtmDataLayer({ event: 'gtm_custom' })
    trackPageView('https://preview.example/')

    expect(window.dataLayer).toEqual([])
    expect(getClientTurnstileSiteKey()).toBe('')
  })

  it('suppresses analytics and production Turnstile site key when NEXT_PUBLIC_VERCEL_ENV=preview', () => {
    process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview'
    trackContactFormSubmit({ formType: 'venue_hire' })
    pushGtmDataLayer({ event: 'preview_event' })

    expect(window.dataLayer).toEqual([])
    expect(getClientTurnstileSiteKey()).toBe('')

    process.env.NEXT_PUBLIC_PREVIEW_TURNSTILE_SITE_KEY = 'preview-only-site-key'
    expect(getClientTurnstileSiteKey()).toBe('preview-only-site-key')
  })
})
