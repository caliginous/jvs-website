import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { isRevalidationAllowed } from '@/lib/envPolicy';
import { timingSafeEqualStrings } from '@/lib/timingSafe';

export async function POST(req: NextRequest) {
  if (!isRevalidationAllowed()) {
    return NextResponse.json({ ok: false, error: 'Revalidation disabled in preview' }, { status: 503 });
  }
  const expected = process.env.REVALIDATE_STATIC_SECRET;
  if (!expected) {
    console.error('REVALIDATE_STATIC_SECRET is not configured');
    return NextResponse.json({ ok: false, error: 'Server misconfigured' }, { status: 500 });
  }
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!timingSafeEqualStrings(token, expected)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const docType = body?._type || body?.type || '';
  const route: string | undefined = body?.route;
  const slug: string | undefined = body?.slug?.current || body?.slug;

  if (!docType) {
    return NextResponse.json({ ok: false, error: 'Missing _type' }, { status: 400 });
  }

  try {
    switch (docType) {
      case 'homepageSettings': {
        revalidatePath('/');
        break;
      }
      case 'staticPage': {
        if (route && route.startsWith('/')) {
          revalidatePath(route.endsWith('/') ? route : `${route}/`);
        } else {
          // Fallback: revalidate common static routes
          ['/about/', '/privacy/', '/terms/', '/resources/'].forEach((p) => revalidatePath(p));
        }
        break;
      }
      case 'article': {
        revalidateTag('articles');
        revalidatePath('/articles/');
        if (slug) revalidatePath(`/articles/${slug}/`);
        break;
      }
      case 'recipe': {
        revalidateTag('recipes');
        revalidatePath('/recipes/');
        if (slug) revalidatePath(`/recipes/${slug}/`);
        break;
      }
      case 'magazineIssue': {
        revalidateTag('magazines');
        revalidatePath('/magazine/');
        if (slug) revalidatePath(`/magazine/${slug}/`);
        break;
      }
      default: {
        // Unknown type: do not blindly revalidate the homepage. Return 400 so the
        // caller knows their webhook is misconfigured.
        return NextResponse.json(
          { ok: false, error: `Unknown _type: ${docType}` },
          { status: 400 }
        );
      }
    }

    return NextResponse.json({ ok: true, type: docType, route, slug });
  } catch (e: any) {
    console.error('[revalidate-static] error:', e);
    return NextResponse.json({ ok: false, error: 'revalidate error' }, { status: 500 });
  }
}























