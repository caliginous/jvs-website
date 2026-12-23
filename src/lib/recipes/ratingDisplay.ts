export type RatingSummary = {
  average: number | null
  count: number
  mine: number | null
}

export function formatPublicResult(summary: Pick<RatingSummary, 'average' | 'count'>): string {
  if (summary.count === 0 || summary.average == null) return 'No ratings yet'
  const average = (Math.round(summary.average * 10) / 10).toFixed(1)
  const ratings = summary.count === 1 ? '1 rating' : `${summary.count} ratings`
  return `${average} out of 5 · ${ratings}`
}
