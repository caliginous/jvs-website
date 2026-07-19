import { revalidatePath, revalidateTag } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { TESSERA_EVENTS_CACHE_TAG } from '@/lib/tessera-api';
import { timingSafeEqualStrings } from '@/lib/timingSafe';

/** Avoid failing the whole request if one path hits Next.js revalidation edge cases (e.g. dynamic segments). */
function revalidatePathSafe(path: string) {
  try {
    revalidatePath(path);
  } catch (e) {
    console.error(`Failed to revalidate ${path}:`, e);
  }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': 'https://tickets.jvs.org.uk',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Revalidate-Secret',
  'Access-Control-Max-Age': '86400',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders });
}

/**
 * Extract the caller-supplied revalidation secret from a trusted location. We accept
 * EITHER the Authorization: Bearer header OR an X-Revalidate-Secret header OR a
 * `secret` field in the JSON body. We DO NOT accept a query-string secret, because
 * query strings leak into access logs, referrers, and browser history.
 */
function extractSecret(request: NextRequest, body: any): string | null {
  const auth = request.headers.get('authorization');
  if (auth?.startsWith('Bearer ')) return auth.slice('Bearer '.length).trim();
  const header = request.headers.get('x-revalidate-secret');
  if (header) return header.trim();
  if (body && typeof body.secret === 'string') return body.secret;
  return null;
}

function assertSecret(request: NextRequest, body: any): NextResponse | null {
  const expected = process.env.REVALIDATION_SECRET;
  if (!expected) {
    console.error('REVALIDATION_SECRET is not configured');
    return NextResponse.json({ message: 'Server misconfigured' }, { status: 500, headers: corsHeaders });
  }
  const supplied = extractSecret(request, body);
  if (!timingSafeEqualStrings(supplied, expected)) {
    return NextResponse.json({ message: 'Invalid secret' }, { status: 401, headers: corsHeaders });
  }
  return null;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { eventId, slug, action } = body;

    const fail = assertSecret(request, body);
    if (fail) return fail;

    switch (action) {
      case 'event_created':
      case 'event_updated':
      case 'event_deleted':
        try {
          revalidateTag(TESSERA_EVENTS_CACHE_TAG);
        } catch (e) {
          console.error(`Failed to revalidate tag ${TESSERA_EVENTS_CACHE_TAG}:`, e);
        }
        revalidatePathSafe('/');
        revalidatePathSafe('/events');
        if (eventId != null && eventId !== '') {
          revalidatePathSafe(`/events/${eventId}`);
        }
        if (typeof slug === 'string' && slug.trim()) {
          revalidatePathSafe(`/events/${slug.trim()}`);
        }
        break;

      default:
        try {
          revalidateTag(TESSERA_EVENTS_CACHE_TAG);
        } catch (e) {
          console.error(`Failed to revalidate tag ${TESSERA_EVENTS_CACHE_TAG}:`, e);
        }
        revalidatePathSafe('/');
        revalidatePathSafe('/events');
    }

    return NextResponse.json(
      { message: 'Events revalidated successfully', revalidated: true, timestamp: new Date().toISOString() },
      { headers: corsHeaders }
    );
  } catch (error) {
    console.error('Error revalidating events:', error);
    return NextResponse.json({ message: 'Error revalidating events' }, { status: 500, headers: corsHeaders });
  }
}
