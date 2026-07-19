import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

/**
 * CORS policy: cross-origin GraphQL access is only granted to the hosts on our
 * explicit allowlist. We do NOT enable credentials mode because these are public
 * queries; if you ever need credentials here, you must also keep this allowlist
 * strictly closed to trusted origins only.
 */
const DEFAULT_ALLOWLIST = [
  'https://jvs.org.uk',
  'https://www.jvs.org.uk',
];

function getAllowlist(): string[] {
  const env = process.env.ALLOWED_ORIGIN || '';
  const custom = env
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([...DEFAULT_ALLOWLIST, ...custom])];
}

function corsHeaders(request: NextRequest): Record<string, string> {
  const origin = request.headers.get('Origin') ?? '';
  const allowlist = getAllowlist();
  const allowed = allowlist.includes(origin) ? origin : '';
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, apollographql-client-name, apollographql-client-version',
    'Access-Control-Max-Age': '86400',
  };
  if (allowed) headers['Access-Control-Allow-Origin'] = allowed;
  return headers;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    const wpGraphQLUrl = 'https://backend.jvs.org.uk/graphql';

    const response = await fetch(wpGraphQLUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      body: JSON.stringify(body),
    });

    const data = await response.json();

    return NextResponse.json(data, {
      headers: {
        'Content-Type': 'application/json',
        ...corsHeaders(request),
      },
    });
  } catch (error) {
    console.error('GraphQL error');
    return NextResponse.json(
      { error: 'GraphQL request failed' },
      {
        status: 500,
        headers: {
          'Content-Type': 'application/json',
          ...corsHeaders(request),
        },
      }
    );
  }
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(request),
  });
}
