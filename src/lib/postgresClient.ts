import {
  createPool,
  db,
  sql,
  type QueryResult,
  type QueryResultRow,
  type VercelPool,
  type VercelPoolClient,
} from '@vercel/postgres'
import { getResolvedDatabaseUrl, type CanonicalPreviewPoolConfig } from './envPolicy'

type SqlPrimitive = string | number | boolean | undefined | null

export class DatabaseUnavailableError extends Error {
  constructor(reason: string) {
    super(`Database unavailable: ${reason}`)
    this.name = 'DatabaseUnavailableError'
  }
}

let cachedPreviewPool: { key: string; pool: VercelPool } | null = null

function resolvePreviewPool(config: CanonicalPreviewPoolConfig): VercelPool {
  if (cachedPreviewPool?.key === config.connectionString) {
    return cachedPreviewPool.pool
  }
  let pool: VercelPool
  try {
    // Pass both the freshly rebuilt canonical connectionString and explicit
    // connection fields so neither neon() nor Pool can inherit ambient PG* env vars.
    pool = createPool({
      connectionString: config.connectionString,
      host: config.host,
      port: config.port,
      database: config.database,
      user: config.user,
      password: config.password,
    } as Parameters<typeof createPool>[0])
  } catch {
    // Do not leak raw driver errors that may include connection strings.
    throw new DatabaseUnavailableError('unsupported_preview_database_url')
  }
  cachedPreviewPool = { key: config.connectionString, pool }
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
    const pool = resolvePreviewPool(resolution.poolConfig)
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
    const pool = resolvePreviewPool(resolution.poolConfig)
    return await pool.connect()
  }
  return await db.connect()
}
