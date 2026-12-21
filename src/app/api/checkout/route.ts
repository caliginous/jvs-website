import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

export async function POST(request: NextRequest) {
  try {
    console.log('=== CHECKOUT API ROUTE START ===');
    
    // Get the form data from the request
    const formData = await request.formData();
    
    // Get WordPress site URL from environment
    const wpUrl = process.env.WP_GRAPHQL_URL?.replace('/graphql', '') || 'https://backend.jvs.org.uk';
    const checkoutUrl = `${wpUrl}/checkout`;
    
    console.log('Proxying checkout request to:', checkoutUrl);
    console.log('Form data keys:', Array.from(formData.keys()));
    console.log('Environment WP_GRAPHQL_URL:', process.env.WP_GRAPHQL_URL);
    
    // Convert FormData to URLSearchParams for better compatibility
    const urlParams = new URLSearchParams();
    for (const [key, value] of formData.entries()) {
      urlParams.append(key, value.toString());
    }
    
    console.log('URLSearchParams keys:', Array.from(urlParams.keys()));
    
    // Forward the request to WordPress WooCommerce checkout
    const response = await fetch(checkoutUrl, {
      method: 'POST',
      body: urlParams,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache',
        'User-Agent': 'JVS-Website/1.0',
      },
      redirect: 'manual', // Don't follow redirects automatically
    });
    
    console.log('WordPress checkout response status:', response.status);
    console.log('WordPress checkout response headers:', Object.fromEntries(response.headers.entries()));
    
    // Get the response text
    const responseText = await response.text();
    console.log('WordPress response text (first 500 chars):', responseText.substring(0, 500));
    
    const wpOrigin = new URL(checkoutUrl).origin;
    const selfOrigin = new URL(request.url).origin;
    const isOrderReceivedPath = (pathname: string) =>
      /^\/(?:[^/]+\/)*order-received\/\d+\/?$/.test(pathname);

    if (response.status === 302 || response.status === 301 || response.status === 303) {
      const location = response.headers.get('location');
      console.log('Redirect location:', location);

      if (location) {
        // Only follow redirects that stay on the exact configured WordPress origin
        // or our own origin. Anything else is rejected to prevent open-redirect abuse
        // via a compromised or attacker-controlled upstream Location header.
        let target: URL;
        try {
          target = new URL(location, checkoutUrl);
        } catch {
          return new NextResponse('Invalid redirect', { status: 502 });
        }

        if (target.origin === wpOrigin && isOrderReceivedPath(target.pathname)) {
          return NextResponse.redirect(new URL('/checkout/success', request.url), 303);
        }
        if (target.origin === wpOrigin || target.origin === selfOrigin) {
          return NextResponse.redirect(target, 303);
        }
        console.warn('Blocked cross-origin checkout redirect to', target.origin);
        return new NextResponse('Blocked redirect to untrusted host', { status: 502 });
      }
    }

    // Do not infer order confirmation from HTML body substrings. Return the
    // upstream status without redirecting to /checkout/success.
    if (responseText.includes('woocommerce-error')) {
      console.log('Found woocommerce-error in response');
      return new NextResponse(responseText, {
        status: 400,
        headers: {
          'Content-Type': 'text/html',
        },
      });
    }

    console.log('Returning upstream response with status:', response.status);
    return new NextResponse(responseText, {
      status: response.status,
      headers: {
        'Content-Type': 'text/html',
      },
    });
    
  } catch (error) {
    console.error('Checkout proxy error:', error);
    return new NextResponse('Checkout processing failed', { status: 500 });
  }
} 