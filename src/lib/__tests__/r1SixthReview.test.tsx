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

import EventPage from '@/app/events/[slug]/page';
import { TESSERA_PUBLIC_ORIGIN } from '@/lib/tessera-api';

function makeEvent(overrides: Partial<TesseraEvent>): TesseraEvent {
  return {
    id: 55,
    title: 'Friday Night Dinner',
    description: '<p>Community dinner</p>',
    slug: 'dinner',
    url: `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    nextDate: '2030-01-10T19:00:00.000Z',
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
        maxAmount: 50,
        sold: 10,
        available: 40,
        isAvailable: true,
      },
    ],
    hasAvailableTickets: true,
    isSoldOut: false,
    dates: [
      { id: 555, title: 'Session 1', date: '2030-01-10T19:00:00.000Z' },
      { id: 556, title: 'Session 2', date: '2030-01-24T19:00:00.000Z' },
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

describe('R1-22 sold-out or unavailable session must never offer Purchase Tickets', () => {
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

  it('1. exact reproduction: sold-out later nextDate (556) shows non-purchase status, no Purchase Tickets, no Join waitlist', async () => {
    mockFeed([
      makeEvent({
        nextDate: '2030-01-24T19:00:00.000Z',
        isSoldOut: true,
        hasAvailableTickets: false,
      }),
    ]);

    render(
      await EventPage({
        params: Promise.resolve({ slug: 'dinner' }),
        searchParams: Promise.resolve({ date: '556' }),
      }),
    );

    expect(screen.queryByRole('link', { name: /purchase tickets/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /join waitlist/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /check availability/i })).not.toBeInTheDocument();
    expect(screen.getByText(/currently sold out/i)).toBeInTheDocument();
  });

  it('2. sold-out earliest session preserves safe Join waitlist link and shows no Purchase Tickets', async () => {
    mockFeed([
      makeEvent({
        nextDate: '2030-01-10T19:00:00.000Z',
        isSoldOut: true,
        hasAvailableTickets: false,
      }),
    ]);

    render(await EventPage({ params: Promise.resolve({ slug: 'dinner' }) }));

    expect(screen.getByRole('link', { name: /join waitlist/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
    expect(screen.queryByRole('link', { name: /purchase tickets/i })).not.toBeInTheDocument();
  });

  it('3. sold-out colliding slugless session without safe waitlist shows no Purchase Tickets or Join waitlist', async () => {
    mockFeed([
      makeEvent({
        id: 55,
        slug: '66',
        title: 'Numeric Slug Owner',
        url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
        dates: [{ id: 551, date: '2030-01-05T19:00:00.000Z' }],
        nextDate: '2030-01-05T19:00:00.000Z',
      }),
      makeEvent({
        id: 66,
        slug: null,
        title: 'Slugless Sold Out Event',
        url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
        isSoldOut: true,
        hasAvailableTickets: false,
        dates: [{ id: 661, date: '2030-01-12T19:00:00.000Z' }],
        nextDate: '2030-01-12T19:00:00.000Z',
      }),
    ]);

    render(
      await EventPage({
        params: Promise.resolve({ slug: '66' }),
        searchParams: Promise.resolve({ kind: 'event' }),
      }),
    );

    expect(screen.queryByRole('link', { name: /purchase tickets/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /join waitlist/i })).not.toBeInTheDocument();
    expect(screen.getByText(/no upcoming bookable dates|currently sold out/i)).toBeInTheDocument();
  });

  it('4. available earliest session still displays Purchase Tickets to Tessera event URL', async () => {
    mockFeed([
      makeEvent({
        nextDate: '2030-01-10T19:00:00.000Z',
        isSoldOut: false,
        hasAvailableTickets: true,
      }),
    ]);

    render(await EventPage({ params: Promise.resolve({ slug: 'dinner' }) }));

    expect(screen.getByRole('link', { name: /purchase tickets/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
  });

  it('5. explicit different session (556) does not inherit sold-out nextDate (555) availability', async () => {
    mockFeed([
      makeEvent({
        nextDate: '2030-01-10T19:00:00.000Z',
        isSoldOut: true,
        hasAvailableTickets: false,
      }),
    ]);

    render(
      await EventPage({
        params: Promise.resolve({ slug: 'dinner' }),
        searchParams: Promise.resolve({ date: '556' }),
      }),
    );

    expect(screen.getByRole('link', { name: /check availability & book/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/booking/556`,
    );
    expect(screen.queryByText(/currently sold out/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /join waitlist/i })).not.toBeInTheDocument();
  });

  it('6. unavailable but not explicitly sold-out session shows non-purchase status with no Purchase Tickets or Join waitlist', async () => {
    mockFeed([
      makeEvent({
        nextDate: '2030-01-10T19:00:00.000Z',
        isSoldOut: false,
        hasAvailableTickets: false,
      }),
    ]);

    render(await EventPage({ params: Promise.resolve({ slug: 'dinner' }) }));

    expect(screen.queryByRole('link', { name: /purchase tickets/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /join waitlist/i })).not.toBeInTheDocument();
    expect(screen.getByText(/not currently available/i)).toBeInTheDocument();
  });
});
