/** @jest-environment node */
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { AppRouteRouteModule } from 'next/dist/server/route-modules/app-route/module.compiled';
import { RouteKind } from 'next/dist/server/route-kind';
import * as checkoutRoute from '@/app/checkout/route';
import * as checkoutV2Route from '@/app/checkout-v2/route';
import * as checkoutSuccessRoute from '@/app/checkout/success/route';

function makeRouteModule(pathname: string, userland: Record<string, unknown>) {
  return new AppRouteRouteModule({
    definition: {
      kind: RouteKind.APP_ROUTE,
      page: `${pathname}/route`,
      pathname,
      filename: 'route',
      bundlePath: `app${pathname}/route`,
    },
    resolvedPagePath: path.join(process.cwd(), `src/app${pathname}/route.ts`),
    nextConfigOutput: undefined,
    userland,
  });
}

describe('R1-11 permanent WooCommerce checkout GET-only route handlers', () => {
  it('replaces legacy checkout page.tsx files with GET-only route.ts handlers', () => {
    const legacyPages = [
      'src/app/checkout/page.tsx',
      'src/app/checkout-v2/page.tsx',
      'src/app/checkout/success/page.tsx',
    ];
    for (const rel of legacyPages) {
      expect(fs.existsSync(path.join(process.cwd(), rel))).toBe(false);
    }

    expect(Object.keys(checkoutRoute)).toEqual(['GET']);
    expect(Object.keys(checkoutV2Route)).toEqual(['GET']);
    expect(Object.keys(checkoutSuccessRoute)).toEqual(['GET']);
  });

  it('keeps legacy checkout API routes, components, services, and website-only Stripe files deleted', () => {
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

  it.each([
    ['/checkout', checkoutRoute],
    ['/checkout-v2', checkoutV2Route],
    ['/checkout/success', checkoutSuccessRoute],
  ])('enforces HTTP method semantics via Next.js AppRouteRouteModule on %s', async (pathname, mod) => {
    const routeModule = makeRouteModule(pathname, mod as Record<string, unknown>);
    const ctx = {
      params: {},
      sharedContext: { buildId: 'test' },
      prerenderManifest: {
        version: 4,
        routes: {},
        dynamicRoutes: {},
        preview: { previewModeId: 'id', previewModeSigningKey: 'key', previewModeEncryptionKey: 'enc' },
        notFoundRoutes: [],
      },
      renderOpts: {
        buildId: 'test',
        supportsDynamicResponse: true,
        experimental: {},
      },
    } as never;

    const getRes = await routeModule.handle(
      new NextRequest(`https://www.jvs.org.uk${pathname}`, { method: 'GET' }),
      ctx,
    );
    expect(getRes.status).toBe(307);
    expect(getRes.headers.get('location')).toBe('/events');

    const headRes = await routeModule.handle(
      new NextRequest(`https://www.jvs.org.uk${pathname}`, { method: 'HEAD' }),
      ctx,
    );
    expect(headRes.status).toBe(307);
    expect(headRes.headers.get('location')).toBe('/events');

    const urlEncodedPost = await routeModule.handle(
      new NextRequest(`https://www.jvs.org.uk${pathname}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'card=4242',
      }),
      ctx,
    );
    expect(urlEncodedPost.status).toBe(405);
    expect(urlEncodedPost.headers.get('location')).toBeNull();

    const jsonPost = await routeModule.handle(
      new NextRequest(`https://www.jvs.org.uk${pathname}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ card: '4242' }),
      }),
      ctx,
    );
    expect(jsonPost.status).toBe(405);
    expect(jsonPost.headers.get('location')).toBeNull();

    const multipart = new FormData();
    multipart.append('card', '4242');
    const multipartPost = await routeModule.handle(
      new NextRequest(`https://www.jvs.org.uk${pathname}`, {
        method: 'POST',
        body: multipart,
      }),
      ctx,
    );
    expect(multipartPost.status).toBe(405);
    expect(multipartPost.headers.get('location')).toBeNull();
  });
});
