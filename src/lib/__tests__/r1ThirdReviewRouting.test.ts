/** @jest-environment node */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TesseraEvent } from '@/lib/types';

const mockRedirect = jest.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

jest.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
  notFound: () => mockNotFound(),
}));

jest.mock('@/components/Navbar', () => {
  function MockNavbar() {
    return React.createElement('nav');
  }
  return MockNavbar;
});

jest.mock('@/components/Footer', () => {
  function MockFooter() {
    return React.createElement('footer');
  }
  return MockFooter;
});

jest.mock('@/lib/sanitizeHtml', () => ({
  sanitizeHtml: (html: string) => html,
}));

jest.mock('next/link', () => {
  function MockLink({
    href,
    children,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
    return React.createElement('a', { href, ...rest }, children);
  }
  return MockLink;
});

import {
  resolveTesseraEventTargetFromPathSegment,
  TESSERA_PUBLIC_ORIGIN,
} from '@/lib/tessera-api';
import EventPage, { generateMetadata } from '@/app/events/[slug]/page';
import TicketPage from '@/app/events/[slug]/tickets/page';

function makeEvent(overrides: Partial<TesseraEvent>): TesseraEvent {
  return {
    id: 55,
    title: 'Friday Night Dinner',
    description: '<p>Community dinner</p>',
    slug: 'dinner',
    url: `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    nextDate: '2027-01-10T19:00:00.000Z',
    minPrice: 18,
    coverImage: null,
    venue: { name: 'JVS House' },
    ticketAvailability: {
      totalLimit: 50,
      sold: 10,
      available: 40,
      percentageSold: 20,
      isUnlimited: false,
      isLowStock: false,
    },
    categories: [],
    hasAvailableTickets: true,
    isSoldOut: false,
    dates: [
      { id: 555, date: '2027-01-10T19:00:00.000Z' },
      { id: 556, date: '2027-01-24T19:00:00.000Z' },
    ],
    ...overrides,
  };
}

describe('R1-08 invalid occurrence and event combinations', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
  });

  afterEach(() => {
    global.fetch = originalFetch;
    mockRedirect.mockClear();
    mockNotFound.mockClear();
    jest.useRealTimers();
  });

  function mockFeed(events: TesseraEvent[]) {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => events,
    }) as typeof fetch;
  }

  it('1. rejects parent event 55 combined with date 666 belonging to another event', async () => {
    mockFeed([
      makeEvent({ id: 55, slug: 'dinner', dates: [{ id: 555, date: '2027-01-10T19:00:00.000Z' }] }),
      makeEvent({ id: 66, slug: 'other', dates: [{ id: 666, date: '2027-02-10T19:00:00.000Z' }] }),
    ]);

    await expect(
      resolveTesseraEventTargetFromPathSegment('55', { date: '666' }),
    ).resolves.toBeNull();
    await expect(
      EventPage({ params: Promise.resolve({ slug: '55' }), searchParams: Promise.resolve({ date: '666' }) }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(
      TicketPage({ params: Promise.resolve({ slug: '55' }), searchParams: Promise.resolve({ date: '666' }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/events');
  });

  it('2. rejects parent event 55 with nonexistent date 9999 instead of substituting 555', async () => {
    mockFeed([
      makeEvent({ id: 55, slug: 'dinner', dates: [{ id: 555, date: '2027-01-10T19:00:00.000Z' }] }),
    ]);

    await expect(
      resolveTesseraEventTargetFromPathSegment('55', { date: '9999' }),
    ).resolves.toBeNull();
    await expect(
      TicketPage({ params: Promise.resolve({ slug: '55' }), searchParams: Promise.resolve({ date: '9999' }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/events');
  });

  it('3. rejects malformed date parameter instead of substituting default occurrence', async () => {
    mockFeed([
      makeEvent({ id: 55, slug: 'dinner', dates: [{ id: 555, date: '2027-01-10T19:00:00.000Z' }] }),
    ]);

    await expect(
      resolveTesseraEventTargetFromPathSegment('dinner', { date: 'abc' }),
    ).resolves.toBeNull();
    await expect(
      TicketPage({ params: Promise.resolve({ slug: 'dinner' }), searchParams: Promise.resolve({ date: '555abc' }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/events');
  });

  it('4. rejects repeated date parameters (array) cleanly without throwing TypeError', async () => {
    mockFeed([
      makeEvent({ id: 55, slug: 'dinner' }),
    ]);

    await expect(
      EventPage({
        params: Promise.resolve({ slug: 'dinner' }),
        searchParams: Promise.resolve({ date: ['555', '556'] }),
      }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(
      TicketPage({
        params: Promise.resolve({ slug: 'dinner' }),
        searchParams: Promise.resolve({ date: ['555', '556'] }),
      }),
    ).rejects.toThrow('NEXT_REDIRECT:/events');
  });

  it('5. honours explicit kind=event even when another event has matching numeric slug', async () => {
    mockFeed([
      makeEvent({ id: 99, slug: '556', title: 'Numeric Slug Event', dates: [{ id: 900, date: '2027-03-01T19:00:00.000Z' }] }),
      makeEvent({ id: 556, slug: null, title: 'Slugless Parent 556', url: `${TESSERA_PUBLIC_ORIGIN}/events/556`, dates: [{ id: 901, date: '2027-03-05T19:00:00.000Z' }] }),
    ]);

    // Explicit kind=event selects slugless parent 556
    const parent = await resolveTesseraEventTargetFromPathSegment('556', { kind: 'event' });
    expect(parent?.event.id).toBe(556);
    expect(parent?.ambiguous).toBe(false);

    // Ordinary exact slug precedence still wins when kind is omitted
    const slugEvent = await resolveTesseraEventTargetFromPathSegment('556');
    expect(slugEvent?.event.id).toBe(99);
    expect(slugEvent?.ambiguous).toBe(false);
  });
});

describe('R1-09 past, undated, invalid and mixed occurrence eligibility', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
  });

  afterEach(() => {
    global.fetch = originalFetch;
    mockRedirect.mockClear();
    jest.useRealTimers();
  });

  function mockFeed(events: TesseraEvent[]) {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => events,
    }) as typeof fetch;
  }

  it('never renders booking links for past, null, or invalid dates in the occurrence chooser', async () => {
    mockFeed([
      makeEvent({
        id: 88,
        slug: 'mixed-gala',
        nextDate: '2027-03-10T19:00:00.000Z',
        dates: [
          { id: 801, title: 'Past Session', date: '2025-11-01T19:00:00.000Z' },
          { id: 802, title: 'Null Date Session', date: null },
          { id: 803, title: 'Invalid Date Session', date: 'not-a-date' },
          { id: 804, title: 'Future A', date: '2027-03-10T19:00:00.000Z' },
          { id: 805, title: 'Future B', date: '2027-03-10T19:00:00.000Z' },
        ],
      }),
    ]);

    const html = renderToStaticMarkup(await EventPage({ params: Promise.resolve({ slug: 'mixed-gala' }) }));
    expect(html).not.toContain('/booking/801');
    expect(html).not.toContain('/booking/802');
    expect(html).not.toContain('/booking/803');
    expect(html).toContain('/booking/804');
    expect(html).toContain('/booking/805');
  });

  it('refuses direct ticket redirect to a past or undated occurrence', async () => {
    mockFeed([
      makeEvent({
        id: 88,
        slug: 'mixed-gala',
        nextDate: '2027-03-10T19:00:00.000Z',
        dates: [
          { id: 801, title: 'Past Session', date: '2025-11-01T19:00:00.000Z' },
          { id: 802, title: 'Null Date Session', date: null },
          { id: 804, title: 'Future A', date: '2027-03-10T19:00:00.000Z' },
        ],
      }),
    ]);

    await expect(TicketPage({ params: Promise.resolve({ slug: '801' }) })).rejects.toThrow(
      'NEXT_REDIRECT:/events/mixed-gala?date=801',
    );
    await expect(TicketPage({ params: Promise.resolve({ slug: '802' }) })).rejects.toThrow(
      'NEXT_REDIRECT:/events/mixed-gala?date=802',
    );
  });

  it('renders non-booking historical state for events with only past dates', async () => {
    mockFeed([
      makeEvent({
        id: 91,
        slug: 'past-only',
        nextDate: '2025-11-01T19:00:00.000Z',
        dates: [{ id: 910, date: '2025-11-01T19:00:00.000Z' }],
      }),
    ]);

    const html = renderToStaticMarkup(await EventPage({ params: Promise.resolve({ slug: 'past-only' }) }));
    expect(html).not.toContain('/booking/910');
    expect(html).not.toContain('Upcoming Event');
    expect(html).toMatch(/has passed|no upcoming/i);
  });
});

describe('R1-13 event sharing URL preserves selected occurrence and strips tracking', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  it('preserves ?date=556 in og:url and canonical, excludes utm_source, and re-resolves to 556', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [makeEvent({})],
    }) as typeof fetch;

    const meta = await generateMetadata({
      params: Promise.resolve({ slug: 'dinner' }),
      searchParams: Promise.resolve({ date: '556', utm_source: 'newsletter' }),
    });

    const ogUrl = String(meta.openGraph?.url ?? '');
    expect(ogUrl).toContain('/events/dinner?date=556');
    expect(ogUrl).not.toContain('utm_source');
    expect(String(meta.alternates?.canonical ?? '')).toContain('/events/dinner?date=556');

    const parsed = new URL(ogUrl);
    const seg = parsed.pathname.split('/').pop() ?? '';
    const reResolved = await resolveTesseraEventTargetFromPathSegment(seg, {
      date: parsed.searchParams.get('date'),
    });
    expect(reResolved?.event.id).toBe(55);
    expect(reResolved?.requestedDateId).toBe(556);
  });
});
