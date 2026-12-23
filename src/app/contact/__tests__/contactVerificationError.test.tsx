import React from 'react';
import { render, screen } from '@testing-library/react';

jest.mock('@/components/Navbar', () => {
  function MockNavbar() {
    return <nav />;
  }
  return MockNavbar;
});

jest.mock('@/components/Footer', () => {
  function MockFooter() {
    return <footer />;
  }
  return MockFooter;
});

jest.mock('@/hooks/useEmailSettings', () => ({
  useEmailSettings: () => ({ infoEmail: 'info@jvs.org.uk', loading: false }),
}));

jest.mock('@marsidev/react-turnstile', () => ({
  Turnstile: () => <div data-testid="turnstile" />,
}));

let mockSearchParams = new URLSearchParams('error=verification-required');

jest.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
}));

import ContactPage from '@/app/contact/page';

describe('R1-04 ContactPage follow-up GET verification error', () => {
  it('displays a specific message when redirected with error=verification-required', async () => {
    mockSearchParams = new URLSearchParams('error=verification-required');
    render(<ContactPage />);
    expect(
      await screen.findByText(/complete the security verification/i),
    ).toBeInTheDocument();
  });

  it('displays an accessible recovery message when redirected with error=delivery-failed', async () => {
    mockSearchParams = new URLSearchParams('error=delivery-failed');
    render(<ContactPage />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/couldn't confirm that your message was sent/i);
    expect(alert).toHaveTextContent(/info@jvs\.org\.uk/i);
  });
});
