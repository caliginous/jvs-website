import React from 'react';
import { render, screen } from '@testing-library/react';
import fs from 'fs';
import path from 'path';

jest.mock('@/components/Navbar', () => () => <nav data-testid="navbar" />);
jest.mock('@/components/Footer', () => () => <footer data-testid="footer" />);
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import CheckoutPage from '@/app/checkout/page';
import CheckoutV2Page from '@/app/checkout-v2/page';
import { convertEventToCheckoutItem } from '@/lib/checkoutItem';

describe('R1-05 retired checkout pages and client-safe converter', () => {
  it('renders unavailable notice on /checkout without card input, billing fields, or Pay button', () => {
    render(<CheckoutPage />);

    expect(screen.getByText(/checkout is currently unavailable/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^pay\b/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/email/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/payment information/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /events/i })).toHaveAttribute('href', '/events');
    expect(screen.getByRole('link', { name: /contact/i })).toHaveAttribute('href', '/contact');
  });

  it('renders unavailable notice on /checkout-v2 without redirecting to /checkout/', () => {
    render(<CheckoutV2Page />);

    expect(screen.getByText(/checkout is currently unavailable/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /proceed to checkout/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /events/i })).toHaveAttribute('href', '/events');
    expect(screen.getByRole('link', { name: /contact/i })).toHaveAttribute('href', '/contact');
  });

  it('keeps checkout-v2 and checkout free of wpClient/Apollo imports', () => {
    const v1 = fs.readFileSync(path.join(process.cwd(), 'src/app/checkout/page.tsx'), 'utf8');
    const v2 = fs.readFileSync(path.join(process.cwd(), 'src/app/checkout-v2/page.tsx'), 'utf8');
    expect(v1).not.toMatch(/wpClient|@apollo\/client|@stripe/);
    expect(v2).not.toMatch(/wpClient|@apollo\/client|@\/lib\/checkout\b/);
  });

  it('converts event to CheckoutItem via client-safe module', () => {
    const item = convertEventToCheckoutItem(
      {
        id: '10',
        name: 'Shabbat Dinner',
        price: '£18',
        eventDate: '2026-12-28',
        eventVenue: 'JVS',
      } as any,
      2,
    );
    expect(item).toEqual({
      id: '10',
      name: 'Shabbat Dinner',
      price: '£18',
      quantity: 2,
      eventDate: '2026-12-28',
      eventVenue: 'JVS',
    });
  });
});
