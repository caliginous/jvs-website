import { NextResponse } from 'next/server';
import { getEventForCheckout } from '@/lib/checkout';

/**
 * Server-only proxy for checkout event lookup. `lib/checkout` imports Apollo
 * (`wpClient`); exposing it via a Route Handler keeps the entire Apollo
 * dependency out of the client bundle, since the client pages now call this
 * endpoint over `fetch` instead of importing the helper directly.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: 'Missing event id' }, { status: 400 });
  }

  const event = await getEventForCheckout(id);
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  return NextResponse.json(event, {
    headers: { 'Cache-Control': 'private, max-age=30' },
  });
}
