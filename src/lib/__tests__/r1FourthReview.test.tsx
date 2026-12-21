import React from 'react';
import { render, screen } from '@testing-library/react';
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

jest.mock('next/image', () => {
  function MockImage({ alt, src }: { alt?: string; src: string }) {
    return <span role="img" aria-label={alt || ''} data-src={src} />;
  }
  return MockImage;
});

jest.mock('next/link', () => {
  function MockLink({
    href,
    children,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  }
  return MockLink;
});

jest.mock('@/components/Navbar', () => {
  function MockNavbar() {
    return <nav data-testid="navbar" />;
  }
  return MockNavbar;
});

jest.mock('@/components/Footer', () => {
  function MockFooter() {
    return <footer data-testid="footer" />;
  }
  return MockFooter;
});

jest.mock('@/lib/sanitizeHtml', () => ({
  sanitizeHtml: (html: string) => html,
}));

import TesseraEventCard from '@/components/TesseraEventCard';
import EventPage, { generateMetadata } from '@/app/events/[slug]/page';
import TicketPage from '@/app/events/[slug]/tickets/page';
import {
  getTesseraBookingTarget,
  getTesseraEventPageHref,
  getTesseraShareUrl,
  resolveTesseraEventTargetFromPathSegment,
  TESSERA_PUBLIC_ORIGIN,
} from '@/lib/tessera-api';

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
      total: 50,
      available: 40,
      sold: 10,
      percentageRemaining: 80,
      hasGlobalLimit: true,
    },
    categories: [
      {
        id: 1,
        name: 'Adult',
        price: 18,
        color: '#000',
        maxAmount: 10,
        sold: 10,
        available: 40,
        isAvailable: true,
      },
    ],
    hasAvailableTickets: true,
    isSoldOut: false,
    dates: [
      { id: 555, date: '2027-01-10T19:00:00.000Z' },
      { id: 556, date: '2027-01-24T19:00:00.000Z' },
    ],
    ...overrides,
  };
}

function mockFeed(events: TesseraEvent[]) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => events,
  }) as typeof fetch;
}

describe('R1-15 preserve functioning Tessera event URLs without bypassing disambiguation', () => {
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

  it('routes ordinary paid event card and event page to Tessera event page instead of /booking/<dateId>', async () => {
    const paid = makeEvent({
      id: 55,
      slug: 'dinner',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
      nextDate: '2027-01-10T19:00:00.000Z',
      dates: [
        { id: 555, date: '2027-01-10T19:00:00.000Z' },
        { id: 556, date: '2027-01-24T19:00:00.000Z' },
      ],
    });
    mockFeed([paid]);

    const card = render(<TesseraEventCard event={paid} />);
    expect(screen.getByRole('link', { name: /get tickets/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
    card.unmount();

    const page = render(await EventPage({ params: Promise.resolve({ slug: 'dinner' }) }));
    expect(screen.getByRole('link', { name: /purchase tickets/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
    page.unmount();
  });

  it('preserves Tessera event URL and query attribution for free events with donations', () => {
    const freeEvent = makeEvent({
      id: 60,
      slug: 'free-talk',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/free-talk?utm_source=jvs_site&ref=card`,
      minPrice: 0,
      categories: [
        {
          id: 2,
          name: 'Free Ticket',
          price: 0,
          color: '#000',
          maxAmount: 100,
          sold: 10,
          available: 90,
          isAvailable: true,
        },
      ],
      nextDate: '2027-02-05T19:00:00.000Z',
      dates: [{ id: 601, date: '2027-02-05T19:00:00.000Z' }],
    });

    render(<TesseraEventCard event={freeEvent} />);
    expect(screen.getByRole('link', { name: /get tickets/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/free-talk?utm_source=jvs_site&ref=card`,
    );
  });

  it('rejects untrusted or mismatched event.url and falls back to safe Tessera event URL', () => {
    const evilUrl = makeEvent({
      id: 61,
      slug: 'dinner',
      url: 'https://evil.example/events/dinner',
      nextDate: '2027-02-05T19:00:00.000Z',
      dates: [{ id: 611, date: '2027-02-05T19:00:00.000Z' }],
    });
    const wrongSlug = makeEvent({
      id: 62,
      slug: 'dinner',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/other-event`,
      nextDate: '2027-02-05T19:00:00.000Z',
      dates: [{ id: 612, date: '2027-02-05T19:00:00.000Z' }],
    });

    expect(getTesseraBookingTarget(evilUrl).href).toBe(`${TESSERA_PUBLIC_ORIGIN}/events/dinner`);
    expect(getTesseraBookingTarget(wrongSlug).href).toBe(`${TESSERA_PUBLIC_ORIGIN}/events/dinner`);
  });

  it('still blocks event.url from bypassing chooser when earliest upcoming timestamps collide', () => {
    const duplicate = makeEvent({
      id: 88,
      slug: 'gala',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/gala`,
      nextDate: '2027-03-10T19:00:00.000Z',
      dates: [
        { id: 901, title: 'Main Hall', date: '2027-03-10T19:00:00.000Z' },
        { id: 902, title: 'Garden Room', date: '2027-03-10T19:00:00.000Z' },
      ],
    });

    const target = getTesseraBookingTarget(duplicate);
    expect(target.kind).toBe('chooser');
    expect(target.href).toBe('/events/gala');
  });

  it('routes explicit non-earliest occurrence to /booking/<id> (never wrong /events/<slug>)', async () => {
    mockFeed([makeEvent({})]);
    await expect(TicketPage({ params: Promise.resolve({ slug: '556' }) })).rejects.toThrow(
      `NEXT_REDIRECT:${TESSERA_PUBLIC_ORIGIN}/booking/556`,
    );
  });

  it('routes explicit earliest upcoming occurrence (after a past date) to safe Tessera event URL', async () => {
    mockFeed([
      makeEvent({
        id: 10,
        slug: 'dinner',
        url: `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
        nextDate: '2026-12-28T19:00:00.000Z',
        dates: [
          { id: 42, date: '2026-01-10T19:00:00.000Z' },
          { id: 43, date: '2026-12-28T19:00:00.000Z' },
        ],
      }),
    ]);

    await expect(TicketPage({ params: Promise.resolve({ slug: '43' }) })).rejects.toThrow(
      `NEXT_REDIRECT:${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
  });
});

describe('R1-16 numeric slug and parent ID collisions plus share URL round trips', () => {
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

  it('follows every chooser link for Event A (55/date 556), Event B (556/slug "99"), Event C (99/slug "other")', async () => {
    mockFeed([
      makeEvent({
        id: 55,
        title: 'Event A Dinner',
        slug: 'dinner',
        dates: [{ id: 556, date: '2027-01-24T19:00:00.000Z' }],
        nextDate: '2027-01-24T19:00:00.000Z',
      }),
      makeEvent({
        id: 556,
        title: 'Event B Numeric Slug 99',
        slug: '99',
        url: `${TESSERA_PUBLIC_ORIGIN}/events/99`,
        dates: [{ id: 701, date: '2027-02-01T19:00:00.000Z' }],
        nextDate: '2027-02-01T19:00:00.000Z',
      }),
      makeEvent({
        id: 99,
        title: 'Event C Other',
        slug: 'other',
        url: `${TESSERA_PUBLIC_ORIGIN}/events/other`,
        dates: [{ id: 702, date: '2027-02-05T19:00:00.000Z' }],
        nextDate: '2027-02-05T19:00:00.000Z',
      }),
    ]);

    const initial = await resolveTesseraEventTargetFromPathSegment('556');
    expect(initial?.ambiguous).toBe(true);
    expect(initial?.candidateMatches).toHaveLength(2);

    // Follow EVERY generated chooser link and assert exact parent + occurrence identity
    for (const candidate of initial!.candidateMatches) {
      const parsed = new URL(candidate.href, 'https://jvs.org.uk');
      const seg = parsed.pathname.split('/').pop() ?? '';
      const roundTripped = await resolveTesseraEventTargetFromPathSegment(seg, {
        date: parsed.searchParams.get('date'),
        kind: parsed.searchParams.get('kind'),
      });
      expect(roundTripped).not.toBeNull();
      expect(roundTripped?.ambiguous).toBe(false);
      expect(roundTripped?.event.id).toBe(candidate.event.id);
      expect(roundTripped?.requestedDateId).toBe(candidate.matchedDateId);
    }

    // Event B chooser link must NOT produce /events/99?kind=event
    const eventBCandidate = initial!.candidateMatches.find((c) => c.event.id === 556);
    expect(eventBCandidate?.href).toBe('/events/556?kind=event');
  });

  it('round-trips slugless event with numeric slug collision including sold-out card and waitlist destination', async () => {
    const sluglessSoldOut = makeEvent({
      id: 556,
      title: 'Slugless Sold Out Talk',
      slug: null,
      url: `${TESSERA_PUBLIC_ORIGIN}/events/556`,
      isSoldOut: true,
      hasAvailableTickets: false,
      dates: [{ id: 901, date: '2027-03-05T19:00:00.000Z' }],
      nextDate: '2027-03-05T19:00:00.000Z',
    });
    const numericSlugOther = makeEvent({
      id: 99,
      title: 'Other Numeric Slug Event',
      slug: '556',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/556`,
      dates: [{ id: 900, date: '2027-03-01T19:00:00.000Z' }],
      nextDate: '2027-03-01T19:00:00.000Z',
    });
    mockFeed([sluglessSoldOut, numericSlugOther]);

    const href = getTesseraEventPageHref(sluglessSoldOut, { dateId: 901 });
    expect(href).toBe('/events/556?kind=event&date=901');
    const parsedHref = new URL(href, 'https://jvs.org.uk');
    const reResolved = await resolveTesseraEventTargetFromPathSegment(
      parsedHref.pathname.split('/').pop() ?? '',
      {
        date: parsedHref.searchParams.get('date'),
        kind: parsedHref.searchParams.get('kind'),
      },
    );
    expect(reResolved?.event.id).toBe(556);
    expect(reResolved?.requestedDateId).toBe(901);

    // EventPage for slugless colliding sold-out event must NOT link waitlist to /events/556 (Event 99!)
    const page = render(
      await EventPage({
        params: Promise.resolve({ slug: '556' }),
        searchParams: Promise.resolve({ kind: 'event' }),
      }),
    );
    expect(screen.queryByRole('link', { name: /join waitlist/i })).not.toBeInTheDocument();
    page.unmount();
  });

  it('preserves BOTH kind=event and date=<id> in getTesseraShareUrl and metadata round-trip', async () => {
    const slugless = makeEvent({
      id: 556,
      title: 'Slugless Parent 556',
      slug: null,
      dates: [
        { id: 901, date: '2027-03-05T19:00:00.000Z' },
        { id: 902, date: '2027-03-12T19:00:00.000Z' },
      ],
      nextDate: '2027-03-05T19:00:00.000Z',
    });
    const numericSlug = makeEvent({
      id: 99,
      title: 'Numeric Slug 556',
      slug: '556',
      dates: [{ id: 900, date: '2027-03-01T19:00:00.000Z' }],
      nextDate: '2027-03-01T19:00:00.000Z',
    });
    mockFeed([slugless, numericSlug]);

    const shareUrl = getTesseraShareUrl('https://jvs.org.uk', '556', {
      dateId: 902,
      explicitParentKind: true,
    });
    expect(shareUrl).toBe('https://jvs.org.uk/events/556?kind=event&date=902');

    const meta = await generateMetadata({
      params: Promise.resolve({ slug: '556' }),
      searchParams: Promise.resolve({ kind: 'event', date: '902', utm_source: 'email' }),
    });
    const ogUrl = String(meta.openGraph?.url ?? '');
    expect(ogUrl).toBe('https://jvs.org.uk/events/556?kind=event&date=902');
    expect(String(meta.alternates?.canonical ?? '')).toBe(ogUrl);

    const parsed = new URL(ogUrl);
    const reResolved = await resolveTesseraEventTargetFromPathSegment(
      parsed.pathname.split('/').pop() ?? '',
      {
        date: parsed.searchParams.get('date'),
        kind: parsed.searchParams.get('kind'),
      },
    );
    expect(reResolved?.event.id).toBe(556);
    expect(reResolved?.requestedDateId).toBe(902);
    expect(reResolved?.explicitParentKind).toBe(true);
  });
});

describe('R1-17 consistent date, display state and waitlist eligibility', () => {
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

  it('A. does not advertise unmatched nextDate (25 Jan 2030) on card, event page, or metadata', async () => {
    const inconsistent = makeEvent({
      id: 101,
      slug: 'inconsistent',
      nextDate: '2030-01-25T19:00:00.000Z',
      dates: [
        { id: 1011, date: '2030-01-10T19:00:00.000Z' },
        { id: 1012, date: '2030-01-24T19:00:00.000Z' },
      ],
    });
    mockFeed([inconsistent]);

    const card = render(<TesseraEventCard event={inconsistent} />);
    expect(screen.queryByText(/25 Jan 2030/i)).not.toBeInTheDocument();
    card.unmount();

    const meta = await generateMetadata({ params: Promise.resolve({ slug: 'inconsistent' }) });
    expect(meta.title).not.toContain('25 January 2030');
    expect(meta.description).not.toContain('25 January 2030');

    const page = render(await EventPage({ params: Promise.resolve({ slug: 'inconsistent' }) }));
    expect(screen.queryByText(/25 January 2030/i)).not.toBeInTheDocument();
    page.unmount();
  });

  it('B. renders card safely without RangeError when nextDate is "invalid"', () => {
    const badDate = makeEvent({
      id: 102,
      slug: 'bad-date',
      nextDate: 'invalid',
      dates: [{ id: 1021, date: '2027-01-10T19:00:00.000Z' }],
    });

    expect(() => render(<TesseraEventCard event={badDate} />)).not.toThrow();
    expect(screen.getByText('Date TBC')).toBeInTheDocument();
  });

  it('C. never shows Join waitlist when specifically requested occurrence is undated', async () => {
    const event = makeEvent({
      id: 103,
      slug: 'sold-out-undated',
      isSoldOut: true,
      hasAvailableTickets: false,
      nextDate: '2027-01-10T19:00:00.000Z',
      dates: [
        { id: 1031, date: '2027-01-10T19:00:00.000Z' },
        { id: 1032, date: null },
      ],
    });
    mockFeed([event]);

    render(
      await EventPage({
        params: Promise.resolve({ slug: 'sold-out-undated' }),
        searchParams: Promise.resolve({ date: '1032' }),
      }),
    );
    expect(screen.queryByRole('link', { name: /join waitlist/i })).not.toBeInTheDocument();
  });

  it('D. never shows contradictory no-bookable-dates AND Join waitlist when dates is empty and isSoldOut=true', async () => {
    const emptySoldOut = makeEvent({
      id: 104,
      slug: 'empty-sold-out',
      isSoldOut: true,
      hasAvailableTickets: false,
      nextDate: null,
      dates: [],
    });
    mockFeed([emptySoldOut]);

    const card = render(<TesseraEventCard event={emptySoldOut} />);
    expect(screen.queryByRole('link', { name: /waitlist/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view details/i })).toHaveAttribute(
      'href',
      '/events/empty-sold-out',
    );
    card.unmount();

    render(await EventPage({ params: Promise.resolve({ slug: 'empty-sold-out' }) }));
    expect(
      screen.getByText(/no upcoming bookable dates/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /join waitlist/i })).not.toBeInTheDocument();
  });
});
