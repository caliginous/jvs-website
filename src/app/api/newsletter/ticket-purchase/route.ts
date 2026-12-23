import { NextRequest, NextResponse } from 'next/server';
import { isRevalidationAllowed } from '@/lib/envPolicy';
import {
  EVENTS_AUDIENCE_ID,
  NEWSLETTER_AUDIENCE_ID,
  subscribeToMailchimpList,
} from '@/lib/mailchimp';
import { timingSafeEqualStrings } from '@/lib/timingSafe';

function bearerToken(request: NextRequest): string | null {
  const authorization = request.headers.get('authorization');
  return authorization?.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length).trim()
    : null;
}

export async function POST(request: NextRequest) {
  if (!isRevalidationAllowed()) {
    return NextResponse.json({ error: 'Endpoint disabled in preview' }, { status: 503 });
  }
  const expectedSecret = process.env.REVALIDATION_SECRET?.trim();
  if (!expectedSecret) {
    console.error('REVALIDATION_SECRET is not configured');
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }

  if (!timingSafeEqualStrings(bearerToken(request), expectedSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === 'string' ? body.email.trim() : '';
  const subscribeNewsletter = body?.subscribeNewsletter === true;
  const subscribeEvents = body?.subscribeEvents === true;

  if (!email || !email.includes('@')) {
    return NextResponse.json({ error: 'Valid email address is required' }, { status: 400 });
  }

  if (!subscribeNewsletter && !subscribeEvents) {
    return NextResponse.json({ error: 'At least one subscription is required' }, { status: 400 });
  }

  const subscriptions = [];
  if (subscribeNewsletter) {
    subscriptions.push(
      subscribeToMailchimpList({
        email,
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Ticket Purchase',
        tags: ['website', 'ticket-purchase'],
      }),
    );
  }
  if (subscribeEvents) {
    subscriptions.push(
      subscribeToMailchimpList({
        email,
        listId: EVENTS_AUDIENCE_ID,
        listName: 'Events',
        source: 'Ticket Purchase',
        tags: ['website', 'ticket-purchase'],
      }),
    );
  }

  const results = await Promise.all(subscriptions);
  if (results.some((result) => !result.success)) {
    return NextResponse.json({ error: 'One or more subscriptions failed' }, { status: 502 });
  }

  return NextResponse.json({ success: true });
}
