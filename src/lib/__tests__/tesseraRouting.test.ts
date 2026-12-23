/** @jest-environment node */
import {
  resolveTesseraEventTargetFromPathSegment,
  getTesseraBookingTarget,
  TESSERA_PUBLIC_ORIGIN,
} from '@/lib/tessera-api';
import type { TesseraEvent } from '@/lib/types';

const mockRedirect = jest.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

jest.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
}));

import TicketPage from '@/app/events/[slug]/tickets/page';

function makeEvent(overrides: Partial<TesseraEvent>): TesseraEvent {
  return {
    id: 1,
    title: 'Sample Event',
    slug: 'sample-event',
    url: null,
    nextDate: null,
    minPrice: 10,
    coverImage: null,
    venue: null,
    ticketAvailability: {
      totalLimit: 10,
      sold: 0,
      available: 10,
      percentageSold: 0,
      isUnlimited: false,
      isLowStock: false,
    },
    categories: [],
    hasAvailableTickets: true,
    isSoldOut: false,
    dates: [],
    ...overrides,
  };
}

describe('R1-01 Tessera routing and occurrence preservation', () => {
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

  it('preserves an explicitly requested later date instead of picking dates[0]', async () => {
    mockFeed([
      makeEvent({
        id: 10,
        slug: 'dinner',
        nextDate: '2026-12-28T19:00:00.000Z',
        dates: [
          { id: 42, date: '2026-01-10T19:00:00.000Z' },
          { id: 43, date: '2026-12-28T19:00:00.000Z' },
        ],
      }),
    ]);

    const resolved = await resolveTesseraEventTargetFromPathSegment('43');
    expect(resolved?.event.id).toBe(10);
    expect(resolved?.requestedDateId).toBe(43);
    expect(resolved?.ambiguous).toBe(false);

    // 43 is the unique earliest upcoming occurrence (42 is past), so Tessera's
    // event page preserves full booking, donation, availability & waitlist parity.
    await expect(TicketPage({ params: Promise.resolve({ slug: '43' }) })).rejects.toThrow(
      `NEXT_REDIRECT:${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
  });

  it('uses nextDate occurrence when navigating by slug with a past first date', async () => {
    mockFeed([
      makeEvent({
        id: 10,
        slug: 'dinner',
        nextDate: '2026-12-28T19:00:00.000Z',
        dates: [
          { id: 42, date: '2026-01-10T19:00:00.000Z' },
          { id: 43, date: '2026-12-28T19:00:00.000Z' },
        ],
      }),
    ]);

    await expect(TicketPage({ params: Promise.resolve({ slug: 'dinner' }) })).rejects.toThrow(
      `NEXT_REDIRECT:${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
  });

  it('matches full digit-prefixed and numerically-named slugs before numeric ID parsing', async () => {
    mockFeed([
      makeEvent({
        id: 12,
        slug: 'friday-dinner',
        nextDate: '2026-12-28T19:00:00.000Z',
        dates: [{ id: 101, date: '2026-12-28T19:00:00.000Z' }],
      }),
      makeEvent({
        id: 99,
        slug: '12-month-course',
        nextDate: '2027-01-15T18:00:00.000Z',
        dates: [{ id: 202, date: '2027-01-15T18:00:00.000Z' }],
      }),
      makeEvent({
        id: 150,
        slug: '12',
        nextDate: '2027-02-01T18:00:00.000Z',
        dates: [{ id: 303, date: '2027-02-01T18:00:00.000Z' }],
      }),
    ]);

    const prefixed = await resolveTesseraEventTargetFromPathSegment('12-month-course');
    expect(prefixed?.event.id).toBe(99);
    expect(prefixed?.ambiguous).toBe(false);

    const numericSlug = await resolveTesseraEventTargetFromPathSegment('12');
    expect(numericSlug?.event.id).toBe(150);
    expect(numericSlug?.ambiguous).toBe(false);
  });

  it('flags numeric collision between parent ID and another event date ID and routes ticket link to on-site chooser', async () => {
    mockFeed([
      makeEvent({
        id: 10,
        slug: 'dinner',
        nextDate: '2026-12-28T19:00:00.000Z',
        dates: [{ id: 42, date: '2026-12-28T19:00:00.000Z' }],
      }),
      makeEvent({
        id: 42,
        slug: 'other-event',
        nextDate: '2027-01-05T19:00:00.000Z',
        dates: [{ id: 300, date: '2027-01-05T19:00:00.000Z' }],
      }),
    ]);

    const resolved = await resolveTesseraEventTargetFromPathSegment('42');
    expect(resolved?.ambiguous).toBe(true);
    expect(resolved?.candidates).toHaveLength(2);

    await expect(TicketPage({ params: Promise.resolve({ slug: '42' }) })).rejects.toThrow(
      'NEXT_REDIRECT:/events/42',
    );
  });

  it('does not guess when multiple occurrences share identical nextDate timestamps', async () => {
    const duplicate = makeEvent({
      id: 88,
      slug: 'gala',
      nextDate: '2027-03-10T19:00:00.000Z',
      dates: [
        { id: 901, title: 'Main Hall', date: '2027-03-10T19:00:00.000Z' },
        { id: 902, title: 'Garden Room', date: '2027-03-10T19:00:00.000Z' },
      ],
    });
    mockFeed([duplicate]);

    const target = getTesseraBookingTarget(duplicate);
    expect(target.kind).toBe('chooser');
    expect(target.href).toBe('/events/gala');

    // Explicit occurrence ID is still preserved even when timestamps collide
    const explicit = getTesseraBookingTarget(duplicate, 902);
    expect(explicit).toEqual({
      kind: 'booking',
      dateId: 902,
      href: `${TESSERA_PUBLIC_ORIGIN}/booking/902`,
    });
  });

  it('never treats missing dates, missing nextDate, invalid timestamps, or inconsistent single date as confirmed booking', () => {
    const noDates = makeEvent({ id: 77, slug: 'undated', nextDate: null, dates: [] });
    expect(getTesseraBookingTarget(noDates)).toEqual({
      kind: 'non-bookable',
      href: '/events/undated',
    });

    const invalidTs = makeEvent({
      id: 78,
      slug: 'bad-ts',
      nextDate: 'not-a-date',
      dates: [{ id: 780, date: '2027-01-01T19:00:00.000Z' }],
    });
    expect(getTesseraBookingTarget(invalidTs)).toEqual({
      kind: 'chooser',
      href: '/events/bad-ts',
    });

    const inconsistentSingle = makeEvent({
      id: 79,
      slug: 'mismatch',
      nextDate: '2027-02-01T19:00:00.000Z',
      dates: [{ id: 790, date: '2027-03-01T19:00:00.000Z' }],
    });
    expect(getTesseraBookingTarget(inconsistentSingle)).toEqual({
      kind: 'chooser',
      href: '/events/mismatch',
    });

    const noNextDateSingle = makeEvent({
      id: 80,
      slug: 'no-next',
      nextDate: null,
      dates: [{ id: 800, date: '2027-03-01T19:00:00.000Z' }],
    });
    expect(getTesseraBookingTarget(noNextDateSingle)).toEqual({
      kind: 'chooser',
      href: '/events/no-next',
    });

    const noSlug = makeEvent({ id: 81, slug: null, nextDate: null, dates: [] });
    expect(getTesseraBookingTarget(noSlug)).toEqual({
      kind: 'non-bookable',
      href: '/events/81?kind=event',
    });
  });

  it('routes sold-out next-occurrence event requests to the event page instead of booking checkout', async () => {
    mockFeed([
      makeEvent({
        id: 55,
        slug: 'sold-out-supper',
        nextDate: '2026-12-28T19:00:00.000Z',
        isSoldOut: true,
        hasAvailableTickets: false,
        dates: [{ id: 555, date: '2026-12-28T19:00:00.000Z' }],
      }),
    ]);

    await expect(
      TicketPage({ params: Promise.resolve({ slug: 'sold-out-supper' }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/events/sold-out-supper');
  });

  it('routes an explicit non-nextDate occurrence to Tessera so Tessera shows that date availability', async () => {
    mockFeed([
      makeEvent({
        id: 55,
        slug: 'multi-date-supper',
        nextDate: '2026-12-28T19:00:00.000Z',
        isSoldOut: true,
        hasAvailableTickets: false,
        dates: [
          { id: 555, date: '2026-12-28T19:00:00.000Z' },
          { id: 556, date: '2027-01-28T19:00:00.000Z' },
        ],
      }),
    ]);

    await expect(TicketPage({ params: Promise.resolve({ slug: '556' }) })).rejects.toThrow(
      `NEXT_REDIRECT:${TESSERA_PUBLIC_ORIGIN}/booking/556`,
    );
  });
});
