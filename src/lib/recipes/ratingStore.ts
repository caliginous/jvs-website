import { createPool, db, sql } from '@vercel/postgres'
import { getResolvedDatabaseUrl } from '@/lib/envPolicy'
import { RatingSummary } from './ratingDisplay'

export class DatabaseUnavailableError extends Error {
  constructor(reason: string) {
    super(`Database unavailable: ${reason}`)
    this.name = 'DatabaseUnavailableError'
  }
}

let cachedPreviewPool: { url: string; pool: ReturnType<typeof createPool> } | null = null

function resolvePreviewPool(connectionString: string) {
  if (cachedPreviewPool?.url === connectionString) {
    return cachedPreviewPool.pool
  }
  const pool = createPool({ connectionString })
  cachedPreviewPool = { url: connectionString, pool }
  return pool
}

type RatingRow = {
  count?: number | string | null
  average?: number | string | null
  mine?: number | string | null
}

function mapRow(row: RatingRow | undefined): RatingSummary {
  const countNumber = Number(row?.count ?? 0)
  const count = Number.isInteger(countNumber) && countNumber > 0 ? countNumber : 0
  const mineNumber = row?.mine == null ? null : Number(row.mine)
  const mine =
    mineNumber != null && Number.isInteger(mineNumber) && mineNumber >= 1 && mineNumber <= 5
      ? mineNumber
      : null
  const averageNumber = row?.average == null ? null : Number(row.average)
  const average = count > 0 && averageNumber != null && Number.isFinite(averageNumber) ? averageNumber : null
  return { average, count, mine: count === 0 ? null : mine }
}

export async function readRecipeRating(recipeId: string, voterKey: string | null): Promise<RatingSummary> {
  const dbResolution = getResolvedDatabaseUrl()
  if (!dbResolution.allowed) {
    throw new DatabaseUnavailableError(dbResolution.reason)
  }
  const querySql =
    dbResolution.source === 'preview'
      ? resolvePreviewPool(dbResolution.connectionString).sql
      : sql

  const { rows } = await querySql<RatingRow>`
    SELECT
      COUNT(*)::int AS count,
      CASE WHEN COUNT(*) = 0 THEN NULL ELSE AVG(rating)::float8 END AS average,
      MAX(CASE WHEN voter_key = ${voterKey} THEN rating END)::int AS mine
    FROM recipe_ratings
    WHERE recipe_id = ${recipeId}
  `
  const summary = mapRow(rows[0])
  if (!voterKey) summary.mine = null
  return summary
}

export async function writeRecipeRating(
  recipeId: string,
  voterKey: string,
  rating: number,
): Promise<RatingSummary> {
  const dbResolution = getResolvedDatabaseUrl()
  if (!dbResolution.allowed) {
    throw new DatabaseUnavailableError(dbResolution.reason)
  }
  const client =
    dbResolution.source === 'preview'
      ? await resolvePreviewPool(dbResolution.connectionString).connect()
      : await db.connect()
  let started = false
  try {
    await client.sql`BEGIN`
    started = true
    await client.sql`
      INSERT INTO recipe_ratings (recipe_id, voter_key, rating, updated_at)
      VALUES (${recipeId}, ${voterKey}, ${rating}, NOW())
      ON CONFLICT (recipe_id, voter_key)
      DO UPDATE SET rating = EXCLUDED.rating, updated_at = NOW()
    `
    const { rows } = await client.sql<RatingRow>`
      SELECT
        COUNT(*)::int AS count,
        CASE WHEN COUNT(*) = 0 THEN NULL ELSE AVG(rating)::float8 END AS average,
        MAX(CASE WHEN voter_key = ${voterKey} THEN rating END)::int AS mine
      FROM recipe_ratings
      WHERE recipe_id = ${recipeId}
    `
    if (!rows[0]) throw new Error('Rating aggregate missing')
    await client.sql`COMMIT`
    started = false
    return mapRow(rows[0])
  } catch (error) {
    if (started) {
      try {
        await client.sql`ROLLBACK`
      } catch {
        // The original error is the one the caller needs.
      }
    }
    throw error
  } finally {
    client.release()
  }
}
