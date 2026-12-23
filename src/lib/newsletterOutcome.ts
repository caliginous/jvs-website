export type NewsletterAudienceKey = 'newsletter' | 'events'

export type NewsletterOutcome =
  | 'accepted'
  | 'partial'
  | 'invalid_input'
  | 'misconfigured'
  | 'rejected'
  | 'unavailable'
  | 'timeout'

export type NewsletterPhase = 'validation' | 'verification' | 'config' | 'provider'

export interface NewsletterApiResponse {
  outcome: NewsletterOutcome
  acceptedAudiences: NewsletterAudienceKey[]
  failedAudiences: NewsletterAudienceKey[]
  uncertainAudiences?: NewsletterAudienceKey[]
  uncertain?: boolean
  phase?: NewsletterPhase
  message?: string
  error?: string
}

export interface ParsedNewsletterOutcome {
  outcome: NewsletterOutcome
  acceptedAudiences: NewsletterAudienceKey[]
  failedAudiences: NewsletterAudienceKey[]
  uncertainAudiences: NewsletterAudienceKey[]
  uncertain: boolean
  phase?: NewsletterPhase
  message: string
}

export const NEWSLETTER_ACCEPTED_MESSAGE =
  'Thank you. If your email address is eligible for subscription, please check your inbox for a confirmation message.'

export const NEWSLETTER_FAILURE_MESSAGE =
  "We couldn't process your subscription. Please try again in a moment."

export const NEWSLETTER_UNCERTAIN_MESSAGE =
  "We couldn't confirm your subscription right now. Please check your inbox before trying again."

export const NEWSLETTER_PARTIAL_UNCERTAIN_MESSAGE =
  "We processed one mailing list request, but couldn't confirm the other. Please check your inbox before trying again for the remaining list."

export const NEWSLETTER_VERIFICATION_FAILURE_MESSAGE =
  "We couldn't complete the security check. Please try again."

export function audienceDisplayLabel(key: NewsletterAudienceKey): string {
  return key === 'newsletter' ? 'Newsletter' : 'Event Updates'
}

export function formatPartialNewsletterMessage(
  failedAudiences: NewsletterAudienceKey[],
  uncertain = false,
): string {
  if (uncertain) {
    return NEWSLETTER_PARTIAL_UNCERTAIN_MESSAGE
  }
  const labels = failedAudiences.map(audienceDisplayLabel).join(' and ')
  return `One selected mailing list was processed, but we couldn't complete ${labels || 'the other selected list'}. Please try again for only the remaining list.`
}

function readUniqueAudienceList(value: unknown): NewsletterAudienceKey[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<NewsletterAudienceKey>()
  const out: NewsletterAudienceKey[] = []
  for (const item of value) {
    if (item !== 'newsletter' && item !== 'events') return null
    if (seen.has(item)) return null
    seen.add(item)
    out.push(item)
  }
  return out
}

function sameAudienceSet(a: NewsletterAudienceKey[], b: NewsletterAudienceKey[]): boolean {
  if (a.length !== b.length) return false
  const setA = new Set(a)
  return b.every((item) => setA.has(item))
}

function hasOverlap(a: NewsletterAudienceKey[], b: NewsletterAudienceKey[]): boolean {
  const setA = new Set(a)
  return b.some((item) => setA.has(item))
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function hasContradictoryError(record: Record<string, unknown>): boolean {
  if (record.error !== undefined && record.error !== null && record.error !== false) return true
  if (
    record.errors !== undefined &&
    (!Array.isArray(record.errors) || record.errors.length > 0)
  ) {
    return true
  }
  return false
}

export function parseNewsletterApiResponse(
  body: unknown,
  httpStatus: number,
  submittedAudiences: NewsletterAudienceKey[],
): ParsedNewsletterOutcome | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  if (submittedAudiences.length === 0) return null
  const submitted = readUniqueAudienceList(submittedAudiences)
  if (!submitted || submitted.length === 0) return null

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

  const phase =
    record.phase === 'validation' ||
    record.phase === 'verification' ||
    record.phase === 'config' ||
    record.phase === 'provider'
      ? record.phase
      : undefined

  if (record.phase !== undefined && phase === undefined) {
    return null
  }

  if (outcome === 'accepted') {
    if (httpStatus !== 200) return null
    if (phase !== undefined && phase !== 'provider') return null
    if (hasOwn(record, 'success') && record.success !== undefined && record.success !== true) {
      return null
    }
    if (hasOwn(record, 'ok') && record.ok !== undefined && record.ok !== true) {
      return null
    }
    if (hasOwn(record, 'uncertain') && record.uncertain !== undefined && record.uncertain !== false) {
      return null
    }
    if (hasContradictoryError(record)) return null

    const acceptedAudiences = readUniqueAudienceList(record.acceptedAudiences)
    const failedAudiences = readUniqueAudienceList(record.failedAudiences)
    if (!acceptedAudiences || !failedAudiences) return null
    if (failedAudiences.length !== 0) return null
    if (!sameAudienceSet(acceptedAudiences, submitted)) return null

    if (hasOwn(record, 'uncertainAudiences') && record.uncertainAudiences !== undefined) {
      const uncertainAudiences = readUniqueAudienceList(record.uncertainAudiences)
      if (!uncertainAudiences || uncertainAudiences.length !== 0) return null
    }

    return {
      outcome: 'accepted',
      acceptedAudiences,
      failedAudiences: [],
      uncertainAudiences: [],
      uncertain: false,
      phase,
      message: NEWSLETTER_ACCEPTED_MESSAGE,
    }
  }

  if (outcome === 'partial') {
    if (httpStatus !== 207) return null
    if (phase !== undefined && phase !== 'provider') return null
    if (hasOwn(record, 'success') && record.success !== undefined && record.success !== false) {
      return null
    }
    if (hasOwn(record, 'ok') && record.ok !== undefined && record.ok !== false) {
      return null
    }
    if (hasContradictoryError(record)) return null

    const hasUncertainFlag = hasOwn(record, 'uncertain') && record.uncertain !== undefined
    if (hasUncertainFlag && typeof record.uncertain !== 'boolean') return null

    const acceptedAudiences = readUniqueAudienceList(record.acceptedAudiences)
    const failedAudiences = readUniqueAudienceList(record.failedAudiences)
    if (!acceptedAudiences || !failedAudiences) return null
    if (acceptedAudiences.length === 0 || failedAudiences.length === 0) return null
    if (hasOverlap(acceptedAudiences, failedAudiences)) return null
    if (!sameAudienceSet([...acceptedAudiences, ...failedAudiences], submitted)) return null

    const hasUncertainList =
      hasOwn(record, 'uncertainAudiences') && record.uncertainAudiences !== undefined
    let uncertainAudiences: NewsletterAudienceKey[] = []
    if (hasUncertainList) {
      const parsedUncertain = readUniqueAudienceList(record.uncertainAudiences)
      if (!parsedUncertain) return null
      const failedSet = new Set(failedAudiences)
      if (!parsedUncertain.every((item) => failedSet.has(item))) return null
      uncertainAudiences = parsedUncertain
    }

    if (hasUncertainFlag && hasUncertainList) {
      if (record.uncertain !== (uncertainAudiences.length > 0)) return null
    }

    const uncertain = hasUncertainFlag
      ? (record.uncertain as boolean)
      : uncertainAudiences.length > 0
    return {
      outcome: 'partial',
      acceptedAudiences,
      failedAudiences,
      uncertainAudiences,
      uncertain,
      phase,
      message: formatPartialNewsletterMessage(failedAudiences, uncertain),
    }
  }

  // Non-success outcomes must carry a non-2xx HTTP status.
  if (httpStatus < 400) return null
  if (hasOwn(record, 'success') && record.success !== undefined && record.success !== false) {
    return null
  }
  if (hasOwn(record, 'ok') && record.ok !== undefined && record.ok !== false) {
    return null
  }
  const hasUncertainFlag = hasOwn(record, 'uncertain') && record.uncertain !== undefined
  if (hasUncertainFlag && typeof record.uncertain !== 'boolean') return null

  const acceptedAudiences =
    record.acceptedAudiences === undefined ? [] : readUniqueAudienceList(record.acceptedAudiences)
  const failedAudiences =
    record.failedAudiences === undefined ? [] : readUniqueAudienceList(record.failedAudiences)
  if (!acceptedAudiences || !failedAudiences) return null
  if (acceptedAudiences.length !== 0) return null

  let uncertainAudiences: NewsletterAudienceKey[] = []
  if (record.uncertainAudiences !== undefined) {
    const parsedUncertain = readUniqueAudienceList(record.uncertainAudiences)
    if (!parsedUncertain) return null
    const failedSet = new Set(failedAudiences)
    if (!parsedUncertain.every((item) => failedSet.has(item))) return null
    uncertainAudiences = parsedUncertain
  }

  // Only provider-dispatched failures may be presented as uncertain (check inbox).
  const isPreProvider =
    phase === 'validation' ||
    phase === 'verification' ||
    phase === 'config' ||
    outcome === 'invalid_input' ||
    outcome === 'misconfigured'
  const uncertain =
    !isPreProvider &&
    (outcome === 'timeout' ||
      (outcome === 'unavailable' && (record.uncertain === true || uncertainAudiences.length > 0)))

  let message = NEWSLETTER_FAILURE_MESSAGE
  if (phase === 'verification') {
    message = NEWSLETTER_VERIFICATION_FAILURE_MESSAGE
  } else if (uncertain) {
    message = NEWSLETTER_UNCERTAIN_MESSAGE
  }

  return {
    outcome,
    acceptedAudiences: [],
    failedAudiences,
    uncertainAudiences,
    uncertain,
    phase,
    message,
  }
}
