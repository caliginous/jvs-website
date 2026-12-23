import { NextRequest, NextResponse } from 'next/server'
import { importRecipe, RecipeImportError, verifySanityEditor } from '@/lib/recipes/importRecipe'

export const runtime = 'nodejs'
export const maxDuration = 30

const STUDIO_ORIGIN = 'https://jvscontent.sanity.studio'

export function OPTIONS(request: NextRequest) {
  const origin = request.headers.get('origin')
  if (!isAllowedOrigin(origin)) {
    return new NextResponse(null, { status: 403 })
  }
  return new NextResponse(null, { status: 204, headers: corsHeaders(origin as string) })
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin')
  if (origin && !isAllowedOrigin(origin)) {
    return NextResponse.json({ message: 'Origin not allowed' }, { status: 403 })
  }

  const headers = origin ? corsHeaders(origin) : undefined

  try {
    const token = bearerToken(request)
    if (token) await verifySanityEditor(token)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ message: 'Request body must be JSON' }, { status: 400, headers })
    }

    const record = body as { url?: unknown; rawText?: unknown; imageId?: unknown }
    const rawText = typeof record.rawText === 'string' ? record.rawText : undefined
    const requestedUrl = typeof record.url === 'string' ? record.url : undefined
    if (!token && requestedUrl?.trim() && !rawText?.trim()) {
      return NextResponse.json(
        { message: 'Sign in to Sanity to import a recipe URL' },
        { status: 401, headers },
      )
    }

    const draft = await importRecipe({
      url: token ? requestedUrl : undefined,
      rawText,
      imageId: typeof record.imageId === 'string' ? record.imageId : undefined,
      allowModel: Boolean(token),
    })

    return NextResponse.json(draft, { headers })
  } catch (error) {
    if (error instanceof RecipeImportError) {
      return NextResponse.json({ message: error.message }, { status: error.status, headers })
    }
    console.error('import-recipe failed', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json({ message: 'Recipe import failed' }, { status: 500, headers })
  }
}

function bearerToken(request: NextRequest): string {
  const header = request.headers.get('authorization') || ''
  const match = header.match(/^Bearer\s+(\S+)$/i)
  return match?.[1] || ''
}

function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false
  if (origin === STUDIO_ORIGIN) return true
  try {
    const url = new URL(origin)
    return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  } catch {
    return false
  }
}

function corsHeaders(origin: string): Headers {
  const headers = new Headers()
  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  headers.set('Access-Control-Max-Age', '86400')
  headers.set('Vary', 'Origin')
  return headers
}
