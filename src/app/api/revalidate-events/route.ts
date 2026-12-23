import { revalidatePath, revalidateTag } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { isRevalidationAllowed } from '@/lib/envPolicy';
import { TESSERA_EVENTS_CACHE_TAG } from '@/lib/tessera-api';
import { timingSafeEqualStrings } from '@/lib/timingSafe';

interface InvalidationOutcome {
  kind: 'tag' | 'path';
  target: string;
  ok: boolean;
}

function runTagInvalidation(tag: string): InvalidationOutcome {
  try {
    revalidateTag(tag);
    return { kind: 'tag', target: tag, ok: true };
  } catch (e) {
    console.error(`Failed to revalidate tag ${tag}:`, e);
    return { kind: 'tag', target: tag, ok: false };
  }
}

function runPathInvalidation(path: string): InvalidationOutcome {
  try {
    revalidatePath(path);
    return { kind: 'path', target: path, ok: true };
  } catch (e) {
    console.error(`Failed to revalidate ${path}:`, e);
    return { kind: 'path', target: path, ok: false };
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
  if (!isRevalidationAllowed()) {
    return NextResponse.json({ message: 'Revalidation disabled in preview' }, { status: 503, headers: corsHeaders });
  }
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

    const results: InvalidationOutcome[] = [];

    switch (action) {
      case 'event_created':
      case 'event_updated':
      case 'event_deleted':
        results.push(runTagInvalidation(TESSERA_EVENTS_CACHE_TAG));
        results.push(runPathInvalidation('/'));
        results.push(runPathInvalidation('/events'));
        if (eventId != null && eventId !== '') {
          results.push(runPathInvalidation(`/events/${eventId}`));
        }
        if (typeof slug === 'string' && slug.trim()) {
          results.push(runPathInvalidation(`/events/${slug.trim()}`));
        }
        break;

      default:
        results.push(runTagInvalidation(TESSERA_EVENTS_CACHE_TAG));
        results.push(runPathInvalidation('/'));
        results.push(runPathInvalidation('/events'));
    }

    const succeededCount = results.filter((r) => r.ok).length;
    const allSucceeded = succeededCount === results.length;
    const timestamp = new Date().toISOString();

    if (!allSucceeded) {
      return NextResponse.json(
        {
          message: 'Event revalidation incomplete',
          revalidated: false,
          partial: succeededCount > 0,
          results,
          timestamp,
        },
        { status: 503, headers: corsHeaders }
      );
    }

    return NextResponse.json(
      { message: 'Events revalidated successfully', revalidated: true, results, timestamp },
      { headers: corsHeaders }
    );
  } catch (error) {
    console.error('Error revalidating events:', error);
    return NextResponse.json({ message: 'Error revalidating events' }, { status: 500, headers: corsHeaders });
  }
}
