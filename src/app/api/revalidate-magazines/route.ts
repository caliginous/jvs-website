import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath, revalidateTag } from 'next/cache'
import { isRevalidationAllowed } from '@/lib/envPolicy'
import { timingSafeEqualStrings } from '@/lib/timingSafe'

export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  try {
    if (!isRevalidationAllowed()) {
      return NextResponse.json({ error: 'Revalidation disabled in preview' }, { status: 503 })
    }
    const expected = process.env.REVALIDATE_MAGAZINES_SECRET
    if (!expected) {
      console.error('REVALIDATE_MAGAZINES_SECRET is not configured')
      return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 })
    }
    const authHeader = request.headers.get('authorization') ?? ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : ''
    if (!timingSafeEqualStrings(token, expected)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json().catch(() => ({}))
    const slug = body?.slug?.current || body?.slug

    revalidateTag('magazines')
    revalidatePath('/magazine')
    if (slug) revalidatePath(`/magazine/${slug}`)

    return NextResponse.json({ ok: true, slug: slug || null })
  } catch (e) {
    return NextResponse.json({ error: 'Failed to revalidate' }, { status: 500 })
  }
}






















