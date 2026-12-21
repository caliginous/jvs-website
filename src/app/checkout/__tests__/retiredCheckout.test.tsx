/** @jest-environment node */
import fs from 'fs';
import path from 'path';

const mockRedirect = jest.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

jest.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
}));

import CheckoutPage from '@/app/checkout/page';
import CheckoutV2Page from '@/app/checkout-v2/page';
import CheckoutSuccessPage from '@/app/checkout/success/page';

describe('Permanent WooCommerce checkout and website Stripe retirement', () => {
  afterEach(() => {
    mockRedirect.mockClear();
  });

  it('redirects legacy checkout GET pages to /events without rendering forms or payment confirmation', () => {
    expect(() => CheckoutPage()).toThrow('NEXT_REDIRECT:/events');
    expect(() => CheckoutV2Page()).toThrow('NEXT_REDIRECT:/events');
    expect(() => CheckoutSuccessPage()).toThrow('NEXT_REDIRECT:/events');
  });

  it('removes legacy checkout API routes, components, services, and website-only Stripe files', () => {
    const retiredPaths = [
      'src/app/api/checkout/route.ts',
      'src/app/api/checkout/event/[id]/route.ts',
      'src/app/api/stripe-config/route.ts',
      'src/lib/checkout.ts',
      'src/lib/checkoutItem.ts',
      'src/lib/stripe.ts',
      'src/components/TicketSelector.tsx',
      'src/components/ui/OrderSummary.tsx',
    ];
    for (const rel of retiredPaths) {
      expect(fs.existsSync(path.join(process.cwd(), rel))).toBe(false);
    }
  });
});
