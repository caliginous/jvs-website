import { createPool, sql } from '@vercel/postgres';
import { NextResponse } from 'next/server';
import { getResolvedDatabaseUrl } from '@/lib/envPolicy';

export const runtime = 'edge';

let cachedPreviewPool: { url: string; pool: ReturnType<typeof createPool> } | null = null;

function resolvePreviewPool(connectionString: string) {
  if (cachedPreviewPool?.url === connectionString) {
    return cachedPreviewPool.pool;
  }
  const pool = createPool({ connectionString });
  cachedPreviewPool = { url: connectionString, pool };
  return pool;
}

export async function GET(
  request: Request,
  { params }: { params: { slug: string } }
) {
  try {
    const dbResolution = getResolvedDatabaseUrl();
    if (!dbResolution.allowed) {
      return NextResponse.json({ error: 'Article service unavailable' }, { status: 503 });
    }

    const { slug } = params;
    const querySql =
      dbResolution.source === 'preview'
        ? resolvePreviewPool(dbResolution.connectionString).sql
        : sql;

    const { rows } = await querySql`
      SELECT id, title, slug, content, excerpt, published_at, featured_image, author
      FROM content
      WHERE type = 'post' AND slug = ${slug}
      LIMIT 1;
    `;

    if (rows.length === 0) {
      return NextResponse.json({ error: 'Article not found' }, { status: 404 });
    }

    return NextResponse.json(rows[0]);
  } catch (error) {
    console.error('Failed to fetch article:', error);
    return NextResponse.json({ error: 'Failed to fetch article' }, { status: 500 });
  }
}
