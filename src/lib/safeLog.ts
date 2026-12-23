export interface OperationalLogEvent {
  route: string
  operation: string
  outcome: string
  requestId?: string
  status?: number
  audience?: 'newsletter' | 'events'
}

export function createRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // Fall through to non-PII opaque fallback.
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Emit strictly allowlisted operational diagnostics with zero personal data,
 * credentials, tokens, request bodies, or raw upstream payloads.
 */
export function logOperationalEvent(event: OperationalLogEvent): void {
  const payload: Record<string, string | number> = {
    route: event.route,
    operation: event.operation,
    outcome: event.outcome,
  }
  if (event.requestId) payload.requestId = event.requestId
  if (typeof event.status === 'number' && Number.isFinite(event.status)) {
    payload.status = event.status
  }
  if (event.audience) payload.audience = event.audience

  const isError =
    event.outcome !== 'accepted' &&
    event.outcome !== 'member_exists' &&
    event.outcome !== 'ok'

  if (isError) {
    console.error('[jvs-op]', JSON.stringify(payload))
  } else {
    console.info('[jvs-op]', JSON.stringify(payload))
  }
}
