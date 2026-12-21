import React from 'react';
import { render, screen } from '@testing-library/react';
import TesseraEventCard from '@/components/TesseraEventCard';
import { TESSERA_PUBLIC_ORIGIN } from '@/lib/tessera-api';
import type { TesseraEvent } from '@/lib/types';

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

const baseAvailability: TesseraEvent['ticketAvailability'] = {
  totalLimit: 10,
  sold: 5,
  available: 5,
  percentageSold: 50,
  isUnlimited: false,
  isLowStock: false,
};

describe('R1-01/R1-07 TesseraEventCard booking link safety with populated event.url', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('links to unique upcoming nextDate occurrence rather than past dates[0]', () => {
    render(
      <TesseraEventCard
        event={{
          id: 10,
          title: 'Friday Night Dinner',
          slug: 'dinner',
          url: `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
          nextDate: '2026-12-28T19:00:00.000Z',
          minPrice: 18,
          coverImage: null,
          venue: null,
          ticketAvailability: baseAvailability,
          categories: [],
          hasAvailableTickets: true,
          isSoldOut: false,
          dates: [
            { id: 42, date: '2026-01-10T19:00:00.000Z' },
            { id: 43, date: '2026-12-28T19:00:00.000Z' },
          ],
        }}
      />,
    );

    // 43 is the unique earliest upcoming occurrence (42 is past), so preserve
    // Tessera's full-featured event URL instead of regressing to /booking/43.
    expect(screen.getByRole('link', { name: /get tickets/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
  });

  it('does NOT let populated event.url bypass on-site chooser when timestamps collide', () => {
    render(
      <TesseraEventCard
        event={{
          id: 88,
          title: 'Duplicate Timestamp Gala',
          slug: 'gala',
          url: `${TESSERA_PUBLIC_ORIGIN}/events/gala`,
          nextDate: '2027-03-10T19:00:00.000Z',
          minPrice: 20,
          coverImage: null,
          venue: null,
          ticketAvailability: baseAvailability,
          categories: [],
          hasAvailableTickets: true,
          isSoldOut: false,
          dates: [
            { id: 901, title: 'Main Hall', date: '2027-03-10T19:00:00.000Z' },
            { id: 902, title: 'Garden Room', date: '2027-03-10T19:00:00.000Z' },
          ],
        }}
      />,
    );

    expect(screen.getByRole('link', { name: /choose date|view details/i })).toHaveAttribute(
      'href',
      '/events/gala',
    );
  });

  it('does NOT let populated event.url offer booking when dates are missing or all past', () => {
    render(
      <TesseraEventCard
        event={{
          id: 77,
          title: 'Undated Workshop',
          slug: 'undated-workshop',
          url: `${TESSERA_PUBLIC_ORIGIN}/events/undated-workshop`,
          nextDate: null,
          minPrice: 0,
          coverImage: null,
          venue: null,
          ticketAvailability: baseAvailability,
          categories: [],
          hasAvailableTickets: true,
          isSoldOut: false,
          dates: [],
        }}
      />,
    );

    expect(screen.getByRole('link', { name: /view details|choose date/i })).toHaveAttribute(
      'href',
      '/events/undated-workshop',
    );
  });
});
