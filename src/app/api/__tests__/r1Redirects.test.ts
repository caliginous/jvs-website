/** @jest-environment node */
import { NextRequest } from 'next/server';

jest.mock('@/lib/email', () => ({
  sendEmailViaMailgun: jest.fn().mockResolvedValue({ success: true }),
}));

import { POST as contactPost } from '@/app/api/contact/route';
import { POST as checkoutPost } from '@/app/api/checkout/route';

describe('R1-04 native form 303 redirects and strict checkout receipt validation', () => {
  const originalFetch = global.fetch;
  const origTurnstile = process.env.TURNSTILE_SECRET_KEY;
  const origWp = process.env.WP_GRAPHQL_URL;

  beforeEach(() => {
    process.env.TURNSTILE_SECRET_KEY = 'secret-test';
    process.env.WP_GRAPHQL_URL = 'https://backend.jvs.org.uk/graphql';
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  afterAll(() => {
    process.env.TURNSTILE_SECRET_KEY = origTurnstile;
    process.env.WP_GRAPHQL_URL = origWp;
  });

  function nativeContact(fields: Record<string, string>) {
    return new NextRequest('https://www.jvs.org.uk/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    });
  }

  it('redirects native contact missing token with 303 to verification-required', async () => {
    const res = await contactPost(
      nativeContact({ name: 'Dan', email: 'dan@example.com', subject: 'general', message: 'Hi' }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(
      'https://www.jvs.org.uk/contact?error=verification-required',
    );
  });

  it('redirects valid native contact submission with 303 to success', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    }) as any;

    const res = await contactPost(
      nativeContact({
        name: 'Dan',
        email: 'dan@example.com',
        subject: 'general',
        message: 'Hi',
        turnstileToken: 'tok-ok',
      }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://www.jvs.org.uk/contact?success=true');
  });

  function checkoutReq() {
    const form = new FormData();
    form.append('item', '1');
    return new NextRequest('https://www.jvs.org.uk/api/checkout', {
      method: 'POST',
      body: form,
    });
  }

  it('uses 303 for verified WordPress order-received redirect', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response('', {
        status: 302,
        headers: { location: 'https://backend.jvs.org.uk/checkout/order-received/1234/' },
      }),
    ) as any;

    const res = await checkoutPost(checkoutReq());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://www.jvs.org.uk/checkout/success');
  });

  it('blocks untrusted host whose URL merely contains order-received substring', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response('', {
        status: 302,
        headers: { location: 'https://evil.example/order-received/999' },
      }),
    ) as any;

    const res = await checkoutPost(checkoutReq());
    expect(res.status).toBe(502);
  });

  it('blocks same-host wrong-scheme redirect (http downgrade)', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response('', {
        status: 302,
        headers: { location: 'http://backend.jvs.org.uk/checkout/order-received/1234/' },
      }),
    ) as any;

    const res = await checkoutPost(checkoutReq());
    expect(res.status).toBe(502);
  });

  it('does not treat incidental order-received substring in HTML body as payment success', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response('<div>Please note: order-received emails are delayed</div>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    ) as any;

    const res = await checkoutPost(checkoutReq());
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });
});
