import React from 'react';
import { render, screen } from '@testing-library/react';
import type { TesseraEvent } from '@/lib/types';

const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

jest.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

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

import EventPage, { generateMetadata } from '@/app/events/[slug]/page';
import { TESSERA_PUBLIC_ORIGIN } from '@/lib/tessera-api';

function makeEvent(overrides: Partial<TesseraEvent>): TesseraEvent {
  return {
    id: 55,
    title: 'Friday Night Dinner',
    description: '<p>Community dinner</p>',
    slug: 'dinner',
    url: null,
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
    categories: [{ id: 1, name: 'Adult', price: 18, color: '#000', maxAmount: 10, sold: 10, available: 40, isAvailable: true }],
    hasAvailableTickets: true,
    isSoldOut: false,
    dates: [
      { id: 555, date: '2027-01-10T19:00:00.000Z' },
      { id: 556, date: '2027-01-24T19:00:00.000Z' },
    ],
    ...overrides,
  };
}

describe('R1-01a/b/c EventPage rendered behaviour', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    mockNotFound.mockClear();
    jest.useRealTimers();
  });

  function mockFeed(events: TesseraEvent[]) {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => events,
    }) as typeof fetch;
  }

  it('displays the explicitly requested later occurrence date and does not show nextDate availability', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
    mockFeed([
      makeEvent({
        isSoldOut: true,
        hasAvailableTickets: false,
        categories: [{ id: 1, name: 'Adult', price: 18, color: '#000', maxAmount: 10, sold: 50, available: 0, isAvailable: false }],
      }),
    ]);

    const ui = await EventPage({ params: Promise.resolve({ slug: '556' }) });
    render(ui);

    expect(screen.getAllByText(/24 January 2027/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/10 January 2027/)).not.toBeInTheDocument();
    expect(screen.getByText(/Upcoming Event/i)).toBeInTheDocument();
    expect(screen.queryByText(/Join waitlist/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sold out/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /check availability & book/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/booking/556`,
    );

    const meta = await generateMetadata({ params: Promise.resolve({ slug: '556' }) });
    expect(meta.description).toContain('24 January 2027');
  });

  it('displays the requested past occurrence without Upcoming badge or purchase button', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
    mockFeed([
      makeEvent({
        dates: [
          { id: 554, date: '2025-11-01T19:00:00.000Z' },
          { id: 555, date: '2027-01-10T19:00:00.000Z' },
        ],
        nextDate: '2027-01-10T19:00:00.000Z',
      }),
    ]);

    const ui = await EventPage({ params: Promise.resolve({ slug: '554' }) });
    render(ui);

    expect(screen.getAllByText(/1 November 2025/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/10 January 2027/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Upcoming Event/i)).not.toBeInTheDocument();
    expect(screen.getByText(/past occurrence|has passed/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /purchase tickets/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /check availability/i })).not.toBeInTheDocument();
  });

  it('displays next occurrence details and London BST/GMT times correctly', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
    mockFeed([
      makeEvent({
        nextDate: '2027-07-15T18:00:00.000Z',
        dates: [{ id: 700, date: '2027-07-15T18:00:00.000Z' }],
      }),
    ]);

    const ui = await EventPage({ params: Promise.resolve({ slug: 'dinner' }) });
    render(ui);

    // 18:00 UTC in July is 19:00 BST in Europe/London
    expect(screen.getAllByText(/15 July 2027.*19:00/).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /purchase tickets/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
  });

  it('preserves matched occurrence and avoids self-loop when parent ID collides with date ID (even without slugs)', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
    mockFeed([
      makeEvent({
        id: 55,
        title: 'Friday Night Dinner',
        slug: 'dinner',
        dates: [
          { id: 555, date: '2027-01-10T19:00:00.000Z' },
          { id: 556, date: '2027-01-24T19:00:00.000Z' },
        ],
      }),
      makeEvent({
        id: 556,
        title: 'Slugless Talk',
        slug: null,
        nextDate: '2027-02-02T19:00:00.000Z',
        dates: [{ id: 800, date: '2027-02-02T19:00:00.000Z' }],
      }),
    ]);

    const ui = await EventPage({ params: Promise.resolve({ slug: '556' }) });
    const first = render(ui);

    const dinnerChoice = screen.getByRole('link', { name: /Friday Night Dinner/i });
    const talkChoice = screen.getByRole('link', { name: /Slugless Talk/i });

    expect(dinnerChoice).toHaveAttribute('href', '/events/dinner?date=556');
    expect(dinnerChoice.getAttribute('href')).toContain('date=556');
    expect(talkChoice.getAttribute('href')).not.toBe('/events/556');
    expect(talkChoice).toHaveAttribute('href', '/events/556?kind=event');
    first.unmount();

    // Follow-up selection of Event B renders Event B instead of looping back to chooser
    const followUp = await EventPage({
      params: Promise.resolve({ slug: '556' }),
      searchParams: Promise.resolve({ kind: 'event' }),
    });
    const second = render(followUp);
    expect(screen.getByRole('heading', { name: 'Slugless Talk' })).toBeInTheDocument();
    expect(screen.queryByText(/Choose an event/i)).not.toBeInTheDocument();
    second.unmount();
  });

  it('renders an on-site occurrence chooser when multiple dates share identical nextDate timestamps', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
    mockFeed([
      makeEvent({
        id: 88,
        title: 'Duplicate Timestamp Gala',
        slug: 'gala',
        nextDate: '2027-03-10T19:00:00.000Z',
        dates: [
          { id: 901, title: 'Main Hall', date: '2027-03-10T19:00:00.000Z' },
          { id: 902, title: 'Garden Room', date: '2027-03-10T19:00:00.000Z' },
        ],
      }),
    ]);

    const ui = await EventPage({ params: Promise.resolve({ slug: 'gala' }) });
    render(ui);

    expect(screen.getByText(/select a date|choose a session/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Main Hall/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/booking/901`,
    );
    expect(screen.getByRole('link', { name: /Garden Room/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/booking/902`,
    );
    expect(screen.queryByRole('link', { name: /purchase tickets/i })).not.toBeInTheDocument();
  });
});
