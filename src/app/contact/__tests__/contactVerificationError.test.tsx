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

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('error=verification-required'),
}));

import ContactPage from '@/app/contact/page';

describe('R1-04 ContactPage follow-up GET verification error', () => {
  it('displays a specific message when redirected with error=verification-required', async () => {
    render(<ContactPage />);
    expect(
      await screen.findByText(/complete the security verification/i),
    ).toBeInTheDocument();
  });
});
