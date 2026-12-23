export type NewsletterAudienceKey = 'newsletter' | 'events'

export type NewsletterOutcome =
  | 'accepted'
  | 'partial'
  | 'invalid_input'
  | 'misconfigured'
  | 'rejected'
  | 'unavailable'
  | 'timeout'

export interface NewsletterApiResponse {
  outcome: NewsletterOutcome
  acceptedAudiences: NewsletterAudienceKey[]
  failedAudiences: NewsletterAudienceKey[]
  uncertain?: boolean
  message?: string
  error?: string
}

export const NEWSLETTER_ACCEPTED_MESSAGE =
  'Thank you. If your email address is eligible for subscription, please check your inbox for a confirmation message.'

export const NEWSLETTER_FAILURE_MESSAGE =
  "We couldn't process your subscription. Please try again in a moment."

export const NEWSLETTER_UNCERTAIN_MESSAGE =
  "We couldn't confirm your subscription right now. Please check your inbox before trying again."

export function audienceDisplayLabel(key: NewsletterAudienceKey): string {
  return key === 'newsletter' ? 'Newsletter' : 'Event Updates'
}

export function formatPartialNewsletterMessage(failedAudiences: NewsletterAudienceKey[]): string {
  const labels = failedAudiences.map(audienceDisplayLabel).join(' and ')
  return `One selected mailing list was processed, but we couldn't complete ${labels || 'the other selected list'}. Please try again for only the remaining list.`
}

function isAudienceList(value: unknown): value is NewsletterAudienceKey[] {
  return (
    Array.isArray(value) &&
    value.every((item) => item === 'newsletter' || item === 'events')
  )
}

export function parseNewsletterApiResponse(body: unknown): NewsletterApiResponse | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const record = body as Record<string, unknown>
  const outcome = record.outcome
  if (
    outcome !== 'accepted' &&
    outcome !== 'partial' &&
    outcome !== 'invalid_input' &&
    outcome !== 'misconfigured' &&
    outcome !== 'rejected' &&
    outcome !== 'unavailable' &&
    outcome !== 'timeout'
  ) {
    return null
  }
  return {
    outcome,
    acceptedAudiences: isAudienceList(record.acceptedAudiences) ? record.acceptedAudiences : [],
    failedAudiences: isAudienceList(record.failedAudiences) ? record.failedAudiences : [],
    uncertain: record.uncertain === true,
    message: typeof record.message === 'string' ? record.message : undefined,
    error: typeof record.error === 'string' ? record.error : undefined,
  }
}
