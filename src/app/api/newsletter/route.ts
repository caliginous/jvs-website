import { NextRequest, NextResponse } from 'next/server';
import {
  EVENTS_AUDIENCE_ID,
  NEWSLETTER_AUDIENCE_ID,
  subscribeToMailchimpList,
} from '@/lib/mailchimp';

export const runtime = 'edge';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { email, turnstileToken, subscribeNewsletter = true, subscribeEvents = true } = body;

    // Validate email
    if (!email || !email.includes('@')) {
      return NextResponse.json(
        { error: 'Valid email address is required' },
        { status: 400 }
      );
    }

    // Validate at least one subscription option is selected
    if (!subscribeNewsletter && !subscribeEvents) {
      return NextResponse.json(
        { error: 'Please select at least one subscription option' },
        { status: 400 }
      );
    }

    // Validate Turnstile token
    if (!turnstileToken) {
      return NextResponse.json(
        { error: 'Please complete the security verification' },
        { status: 400 }
      );
    }

    // Verify Turnstile token with Cloudflare
    const turnstileResponse = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        secret: process.env.TURNSTILE_SECRET_KEY,
        response: turnstileToken,
      }),
    });

    const turnstileResult = await turnstileResponse.json();

    if (!turnstileResult.success) {
      console.error('Turnstile verification failed:', turnstileResult);
      return NextResponse.json(
        { error: 'Security verification failed. Please try again.' },
        { status: 400 }
      );
    }

    // Track results for each list
    const results: { list: string; success: boolean; alreadySubscribed: boolean }[] = [];

    // Subscribe to Newsletter list if selected
    if (subscribeNewsletter) {
      console.log('Subscribing to Newsletter:', { email, listId: NEWSLETTER_AUDIENCE_ID });
      const newsletterResult = await subscribeToMailchimpList({
        email,
        listId: NEWSLETTER_AUDIENCE_ID,
        listName: 'Newsletter',
        source: 'Website Footer',
        tags: ['website', 'footer-signup'],
      });
      results.push({ list: 'Newsletter', ...newsletterResult });
    }

    // Subscribe to Events list if selected
    if (subscribeEvents) {
      console.log('Subscribing to Events:', { email, listId: EVENTS_AUDIENCE_ID });
      const eventsResult = await subscribeToMailchimpList({
        email,
        listId: EVENTS_AUDIENCE_ID,
        listName: 'Events',
        source: 'Website Footer',
        tags: ['website', 'footer-signup'],
      });
      results.push({ list: 'Event Updates', ...eventsResult });
    }

    // Determine response message
    const allSuccessful = results.every(r => r.success);
    const allAlreadySubscribed = results.every(r => r.alreadySubscribed);
    const someAlreadySubscribed = results.some(r => r.alreadySubscribed);

    if (allAlreadySubscribed) {
      return NextResponse.json(
        { message: 'You are already subscribed to our mailing lists!' },
        { status: 200 }
      );
    } else if (allSuccessful) {
      const lists = results.map(r => r.list).join(' and ');
      if (someAlreadySubscribed) {
        return NextResponse.json(
          { message: `Please check your email to confirm your subscription.` },
          { status: 200 }
        );
      }
      return NextResponse.json(
        { message: `Please check your email to confirm your subscription to ${lists}.` },
        { status: 200 }
      );
    } else {
      // Some subscriptions failed
      console.error('Some subscriptions failed:', results);
      
      // Fallback: Log for manual processing
      console.log('NEWSLETTER SUBSCRIPTION (partial failure):', {
        email,
        subscribeNewsletter,
        subscribeEvents,
        results,
        timestamp: new Date().toISOString(),
        source: 'website_footer'
      });
      
      return NextResponse.json(
        { message: 'Subscription request received' },
        { status: 200 }
      );
    }

  } catch (error) {
    console.error('Newsletter subscription error:', error);
    return NextResponse.json(
      { error: 'Subscription failed. Please try again later.' },
      { status: 500 }
    );
  }
}
