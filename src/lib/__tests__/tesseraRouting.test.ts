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
    ticketAvailability: { available: 10, total: 10, sold: 0 } as any,
    categories: [],
    hasAvailableTickets: true,
    isSoldOut: false,
    dates: [],
    ...overrides,
  };
}

describe('R1-01 Tessera routing and occurrence preservation', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    mockRedirect.mockClear();
  });

  function mockFeed(events: TesseraEvent[]) {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => events,
    }) as any;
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

    await expect(TicketPage({ params: Promise.resolve({ slug: '43' }) })).rejects.toThrow(
      `NEXT_REDIRECT:${TESSERA_PUBLIC_ORIGIN}/booking/43`,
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
      `NEXT_REDIRECT:${TESSERA_PUBLIC_ORIGIN}/booking/43`,
    );
  });

  it('matches full digit-prefixed slug before numeric ID parsing', async () => {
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
    ]);

    const resolved = await resolveTesseraEventTargetFromPathSegment('12-month-course');
    expect(resolved?.event.id).toBe(99);
    expect(resolved?.ambiguous).toBe(false);

    await expect(
      TicketPage({ params: Promise.resolve({ slug: '12-month-course' }) }),
    ).rejects.toThrow(`NEXT_REDIRECT:${TESSERA_PUBLIC_ORIGIN}/booking/202`);
  });

  it('flags numeric collision between parent event ID and another event date ID instead of guessing', async () => {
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

    await expect(TicketPage({ params: Promise.resolve({ slug: '42' }) })).rejects.toThrow(
      'NEXT_REDIRECT:/events',
    );
  });

  it('never substitutes parent event ID when dates are missing and sends users to chooser', async () => {
    const event = makeEvent({
      id: 77,
      slug: 'undated-workshop',
      url: null,
      nextDate: null,
      dates: [],
    });
    mockFeed([event]);

    const target = getTesseraBookingTarget(event);
    expect(target.kind).toBe('chooser');
    expect(target.href).toBe(`${TESSERA_PUBLIC_ORIGIN}/events/undated-workshop`);
    expect(target.href).not.toContain('/booking/77');

    await expect(
      TicketPage({ params: Promise.resolve({ slug: 'undated-workshop' }) }),
    ).rejects.toThrow(`NEXT_REDIRECT:${TESSERA_PUBLIC_ORIGIN}/events/undated-workshop`);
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
