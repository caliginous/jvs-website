export function isAcceptedEnquiryResponse(httpStatus: number, body: unknown): boolean {
  if (httpStatus !== 200) return false
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false
  const record = body as Record<string, unknown>
  if (record.ok !== true) return false
  if (record.outcome !== 'accepted') return false
  if (record.uncertain === true) return false
  if (record.error !== undefined && record.error !== null && record.error !== false) return false
  if (
    record.errors !== undefined &&
    (!Array.isArray(record.errors) || record.errors.length > 0)
  ) {
    return false
  }
  return true
}

export function resolveEnquiryErrorMessage(
  httpStatus: number,
  body: unknown,
  defaultDeliveryError: string,
): string {
  if (httpStatus === 400 && body && typeof body === 'object' && !Array.isArray(body)) {
    const outcome = (body as Record<string, unknown>).outcome
    if (outcome === 'rejected') {
      return "We couldn't complete the security check. Please try again."
    }
    if (outcome === 'invalid_input') {
      return 'Please check your details and try again.'
    }
  }
  return defaultDeliveryError
}
