import {
  createPool,
  db,
  sql,
  type QueryResult,
  type QueryResultRow,
  type VercelPool,
  type VercelPoolClient,
} from '@vercel/postgres'
import { getResolvedDatabaseUrl } from './envPolicy'

type SqlPrimitive = string | number | boolean | undefined | null

export class DatabaseUnavailableError extends Error {
  constructor(reason: string) {
    super(`Database unavailable: ${reason}`)
    this.name = 'DatabaseUnavailableError'
  }
}

let cachedPreviewPool: { url: string; pool: VercelPool } | null = null

function resolvePreviewPool(connectionString: string): VercelPool {
  if (cachedPreviewPool?.url === connectionString) {
    return cachedPreviewPool.pool
  }
  let pool: VercelPool
  try {
    pool = createPool({ connectionString })
  } catch {
    // Do not leak raw driver errors that may include connection strings.
    throw new DatabaseUnavailableError('unsupported_preview_database_url')
  }
  cachedPreviewPool = { url: connectionString, pool }
  return pool
}

export function resetPreviewPoolCacheForTests(): void {
  cachedPreviewPool = null
}

/**
 * Execute a parameterized tagged-template SQL query while preserving the
 * owning VercelPool receiver so `@vercel/postgres` can read `this.connectionString`.
 */
export async function executePostgresSql<T extends QueryResultRow = QueryResultRow>(
  strings: TemplateStringsArray,
  ...values: SqlPrimitive[]
): Promise<QueryResult<T>> {
  const resolution = getResolvedDatabaseUrl()
  if (!resolution.allowed) {
    throw new DatabaseUnavailableError(resolution.reason)
  }
  if (resolution.source === 'preview') {
    const pool = resolvePreviewPool(resolution.connectionString)
    return await pool.sql<T>(strings, ...values)
  }
  return await sql<T>(strings, ...values)
}

export async function connectPostgresClient(): Promise<VercelPoolClient> {
  const resolution = getResolvedDatabaseUrl()
  if (!resolution.allowed) {
    throw new DatabaseUnavailableError(resolution.reason)
  }
  if (resolution.source === 'preview') {
    const pool = resolvePreviewPool(resolution.connectionString)
    return await pool.connect()
  }
  return await db.connect()
}
