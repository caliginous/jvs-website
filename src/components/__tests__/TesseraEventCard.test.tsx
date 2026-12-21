import React from 'react';
import { render, screen } from '@testing-library/react';
import TesseraEventCard from '@/components/TesseraEventCard';
import { TESSERA_PUBLIC_ORIGIN } from '@/lib/tessera-api';

jest.mock('next/image', () => (props: any) => <img {...props} alt={props.alt || ''} />);
jest.mock('next/link', () => ({ href, children, ...rest }: any) => (
  <a href={href} {...rest}>
    {children}
  </a>
));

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
          ticketAvailability: { available: 5, total: 10, sold: 5 } as any,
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

  it('uses chooser URL instead of parent event id when dates are missing', () => {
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
          ticketAvailability: { available: 5, total: 10, sold: 5 } as any,
          categories: [],
          hasAvailableTickets: true,
          isSoldOut: false,
          dates: [],
        }}
      />,
    );

    expect(screen.getByRole('link', { name: /get tickets/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/undated-workshop`,
    );
  });
});
