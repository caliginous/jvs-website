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

describe('R1-01 TesseraEventCard booking link consistency', () => {
  it('links to nextDate occurrence rather than past dates[0]', () => {
    render(
      <TesseraEventCard
        event={{
          id: 10,
          title: 'Friday Night Dinner',
          slug: 'dinner',
          url: null,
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

    expect(screen.getByRole('link', { name: /get tickets/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/booking/43`,
    );
  });

  it('uses on-site chooser URL instead of parent event id when dates are missing', () => {
    render(
      <TesseraEventCard
        event={{
          id: 77,
          title: 'Undated Workshop',
          slug: 'undated-workshop',
          url: null,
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

    expect(screen.getByRole('link', { name: /get tickets/i })).toHaveAttribute(
      'href',
      '/events/undated-workshop',
    );
  });
});
