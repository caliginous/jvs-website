import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { REVALIDATION_ENABLED } from '@/lib/articles/flags';
import { isRevalidationAllowed } from '@/lib/envPolicy';
import { timingSafeEqualStrings } from '@/lib/timingSafe';

export async function POST(request: NextRequest) {
  try {
    if (!isRevalidationAllowed()) {
      return NextResponse.json({ error: 'Revalidation disabled in preview' }, { status: 503 });
    }
    if (!REVALIDATION_ENABLED) {
      return NextResponse.json({ error: 'Revalidation not enabled' }, { status: 400 });
    }

    const expectedSecret = process.env.REVALIDATE_ARTICLES_SECRET;
    if (!expectedSecret) {
      console.error('REVALIDATE_ARTICLES_SECRET is not configured');
      return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
    }
    const authHeader = request.headers.get('authorization') ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : '';
    if (!timingSafeEqualStrings(token, expectedSecret)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Parse the request body
    const body = await request.json();
    const { source, message, slug } = body;

    console.log(`🔄 [REVALIDATE ARTICLES] Revalidating articles...`);
    console.log(`📝 [REVALIDATE ARTICLES] Source: ${source || 'unknown'}`);
    console.log(`💬 [REVALIDATE ARTICLES] Message: ${message || 'No message'}`);
    
    if (slug) {
      console.log(`🔗 [REVALIDATE ARTICLES] Specific slug: ${slug}`);
    }

    // Revalidate tags and paths
    revalidateTag('articles');
    revalidatePath('/articles');
    revalidatePath('/');
    
    // If a specific slug was provided, revalidate that article page
    if (slug) {
      revalidateTag(`article:${slug}`);
      revalidatePath(`/articles/${slug}`);
    }

    console.log('✅ [REVALIDATE ARTICLES] Revalidation completed successfully');

    return NextResponse.json({
      success: true,
      message: 'Articles revalidated successfully',
      revalidated: {
        api: '/api/articles',
        listing: '/articles',
        homepage: '/',
        ...(slug && { article: `/articles/${slug}` }),
      },
      timestamp: new Date().toISOString(),
    });

  } catch (error) {
    console.error('❌ [REVALIDATE ARTICLES] Error during revalidation:', error);
    return NextResponse.json({ error: 'Failed to revalidate articles' }, { status: 500 });
  }
}
