#!/usr/bin/env node
/**
 * Permanent compiled environment-policy verification (P010A-02B).
 *
 * Compiles Next.js in isolated temporary directories for each build identity
 * (production, preview, hosted missing-identity, hosted development) and
 * executes the compiled POST /api/newsletter/ticket-purchase route with
 * synthetic authentication and a fully mocked Mailchimp transport.
 *
 * Never mutates the source checkout, never connects to live providers, and
 * never logs credentials or submitted personal information.
 *
 * Usage:
 *   node scripts/verify-compiled-env-policy.mjs
 *   npm run verify:compiled-env
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_SOURCE_DIR = path.resolve(scriptDir, '..')

const SYNTHETIC_REVAL_SECRET = 'synthetic-compiled-reval-secret'
const SYNTHETIC_MAILCHIMP_KEY = 'synthetic-compiled-mc-key-us4'
const SYNTHETIC_MAILCHIMP_PREFIX = 'us4'
const SYNTHETIC_EMAIL = 'synthetic-verifier@example.invalid'
const NEWSLETTER_LIST_ID = '77ab04b46d'

const EXCLUDED_COPY_ENTRIES = new Set([
  '.git',
  '.next',
  'node_modules',
  '.vercel',
  '.wrangler',
  '.cursor',
  '.vscode',
  '.idea',
  '.aws',
  '.gcloud',
  '.ssh',
  '.gnupg',
  '.npmrc',
  '.netrc',
  '.git-credentials',
  '.envrc',
  'credentials.json',
  'service-account.json',
  'auth.json',
  'db_backup',
  'coverage',
  '.nyc_output',
  'test-results',
  'playwright-report',
  'next-env.d.ts',
])

const EXCLUDED_CREDENTIAL_EXTENSIONS = ['.pem', '.key', '.p12', '.pfx']

export function shouldExcludeSourceEntry(entryName) {
  const lower = String(entryName || '').toLowerCase()
  if (EXCLUDED_COPY_ENTRIES.has(lower)) return true
  if (lower === '.env' || lower.startsWith('.env.')) return true
  if (EXCLUDED_CREDENTIAL_EXTENSIONS.some((ext) => lower.endsWith(ext))) return true
  return false
}

class SafeVerifierError extends Error {
  constructor(stage, safeDetail) {
    super(safeDetail)
    this.name = 'SafeVerifierError'
    this.stage = stage
    this.safeDetail = safeDetail
  }
}

export function formatSafeFailure(buildId, stage, err) {
  if (err instanceof SafeVerifierError) {
    return `${buildId} [stage=${err.stage}]: ${err.safeDetail}`
  }
  if (err && typeof err === 'object') {
    if (typeof err.status === 'number') {
      return `${buildId} [stage=${stage}]: subprocess failed (exitCode=${err.status})`
    }
    if (typeof err.signal === 'string' && err.signal) {
      return `${buildId} [stage=${stage}]: subprocess terminated (signal=${err.signal})`
    }
    if (typeof err.code === 'string' && /^[A-Z0-9_]+$/.test(err.code)) {
      return `${buildId} [stage=${stage}]: failed (code=${err.code})`
    }
  }
  return `${buildId} [stage=${stage}]: verification failed (error details redacted)`
}

const RUNTIME_ENV_KEYS = [
  'VERCEL',
  'VERCEL_ENV',
  'NEXT_PUBLIC_VERCEL_ENV',
  'JVS_BUILD_VERCEL_ENV',
  'JVS_BUILD_IS_HOSTED',
  'REVALIDATION_SECRET',
  'MAILCHIMP_API_KEY',
  'MAILCHIMP_SERVER_PREFIX',
]

const SYNTHETIC_PREVIEW_SECRET_MARKERS = [
  ['POSTGRES_URL', 'SYNTHETIC_PREVIEW_PG_MARKER_9F3A'],
  ['MAILGUN_API_KEY', 'SYNTHETIC_PREVIEW_MG_MARKER_4C8B'],
  ['MAILCHIMP_API_KEY', 'SYNTHETIC_PREVIEW_MC_MARKER_2D7E'],
  ['OPENAI_API_KEY', 'SYNTHETIC_PREVIEW_OAI_MARKER_8A1C'],
  ['SANITY_API_TOKEN', 'SYNTHETIC_PREVIEW_SANITY_MARKER_6B5D'],
  ['TURNSTILE_SECRET_KEY', 'SYNTHETIC_PREVIEW_TS_MARKER_3E9F'],
  ['REVALIDATION_SECRET', 'SYNTHETIC_PREVIEW_REVAL_MARKER_7C2A'],
]

export const BUILD_MATRIX = [
  {
    id: 'production',
    buildEnv: {
      VERCEL: '1',
      VERCEL_ENV: 'production',
      NEXT_PUBLIC_VERCEL_ENV: 'production',
    },
    checkProdGtm: true,
    cases: [
      { label: 'production', env: { VERCEL: '1', VERCEL_ENV: 'production' }, status: 200, mailchimpCalls: 1 },
      { label: 'preview', env: { VERCEL: '1', VERCEL_ENV: 'preview' }, status: 503, mailchimpCalls: 0 },
      { label: 'missing', env: { VERCEL: '1' }, status: 503, mailchimpCalls: 0 },
      { label: 'blank', env: { VERCEL: '1', VERCEL_ENV: '   ' }, status: 503, mailchimpCalls: 0 },
      { label: 'development', env: { VERCEL: '1', VERCEL_ENV: 'development' }, status: 503, mailchimpCalls: 0 },
      { label: 'unknown', env: { VERCEL: '1', VERCEL_ENV: 'staging' }, status: 503, mailchimpCalls: 0 },
      { label: 'missing+pub_prod', env: { VERCEL: '1', NEXT_PUBLIC_VERCEL_ENV: 'production' }, status: 503, mailchimpCalls: 0 },
      { label: 'missing+pub_prev', env: { VERCEL: '1', NEXT_PUBLIC_VERCEL_ENV: 'preview' }, status: 503, mailchimpCalls: 0 },
      { label: 'missing_runtime_vercel_marker', env: {}, status: 503, mailchimpCalls: 0 },
    ],
  },
  {
    id: 'preview',
    buildEnv: {
      VERCEL: '1',
      VERCEL_ENV: 'preview',
      NEXT_PUBLIC_VERCEL_ENV: 'preview',
      ...Object.fromEntries(SYNTHETIC_PREVIEW_SECRET_MARKERS),
    },
    checkPreviewArtifacts: true,
    cases: [
      { label: 'production', env: { VERCEL: '1', VERCEL_ENV: 'production' }, status: 503, mailchimpCalls: 0 },
      { label: 'preview', env: { VERCEL: '1', VERCEL_ENV: 'preview' }, status: 503, mailchimpCalls: 0 },
      { label: 'missing', env: { VERCEL: '1' }, status: 503, mailchimpCalls: 0 },
      { label: 'unknown', env: { VERCEL: '1', VERCEL_ENV: 'staging' }, status: 503, mailchimpCalls: 0 },
    ],
  },
  {
    id: 'hosted-missing-identity',
    buildEnv: {
      VERCEL: '1',
      NEXT_PUBLIC_VERCEL_ENV: 'production',
    },
    cases: [
      { label: 'production', env: { VERCEL: '1', VERCEL_ENV: 'production' }, status: 503, mailchimpCalls: 0 },
      { label: 'missing', env: { VERCEL: '1' }, status: 503, mailchimpCalls: 0 },
      { label: 'public_prod_only', env: { VERCEL: '1', NEXT_PUBLIC_VERCEL_ENV: 'production' }, status: 503, mailchimpCalls: 0 },
      { label: 'public_preview', env: { VERCEL: '1', NEXT_PUBLIC_VERCEL_ENV: 'preview' }, status: 503, mailchimpCalls: 0 },
    ],
  },
  {
    id: 'hosted-development',
    buildEnv: {
      VERCEL: '1',
      VERCEL_ENV: 'development',
      NEXT_PUBLIC_VERCEL_ENV: 'development',
    },
    cases: [
      { label: 'missing', env: { VERCEL: '1' }, status: 503, mailchimpCalls: 0 },
      { label: 'blank', env: { VERCEL: '1', VERCEL_ENV: '   ' }, status: 503, mailchimpCalls: 0 },
      { label: 'public_prod_only', env: { VERCEL: '1', NEXT_PUBLIC_VERCEL_ENV: 'production' }, status: 503, mailchimpCalls: 0 },
      { label: 'public_dev_only', env: { VERCEL: '1', NEXT_PUBLIC_VERCEL_ENV: 'development' }, status: 503, mailchimpCalls: 0 },
      { label: 'unknown', env: { VERCEL: '1', VERCEL_ENV: 'staging' }, status: 503, mailchimpCalls: 0 },
      { label: 'production', env: { VERCEL: '1', VERCEL_ENV: 'production' }, status: 503, mailchimpCalls: 0 },
      { label: 'preview', env: { VERCEL: '1', VERCEL_ENV: 'preview' }, status: 503, mailchimpCalls: 0 },
      { label: 'development', env: { VERCEL: '1', VERCEL_ENV: 'development' }, status: 200, mailchimpCalls: 1 },
      { label: 'development+pub_prod', env: { VERCEL: '1', VERCEL_ENV: 'development', NEXT_PUBLIC_VERCEL_ENV: 'production' }, status: 503, mailchimpCalls: 0 },
      { label: 'missing_runtime_vercel_marker', env: {}, status: 503, mailchimpCalls: 0 },
    ],
  },
]

function parseArgs(argv) {
  let sourceDir = DEFAULT_SOURCE_DIR
  let skipBuildChecks = false
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--source-dir') {
      const value = argv[++i]
      if (!value) throw new Error('Missing value for --source-dir')
      sourceDir = path.resolve(value)
    } else if (arg === '--skip-build-checks') {
      skipBuildChecks = true
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  return { sourceDir, skipBuildChecks }
}

export function copySourceTree(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true })
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (shouldExcludeSourceEntry(entry.name)) continue
    const from = path.join(srcDir, entry.name)
    const to = path.join(dstDir, entry.name)
    if (entry.isDirectory()) {
      copySourceTree(from, to)
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to)
    }
  }
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(full))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

function checkPreviewArtifacts(buildDir) {
  const failures = []
  const staticDir = path.join(buildDir, '.next', 'static')
  const staticFiles = walkFiles(staticDir).filter((f) => /\.(js|css|json|html)$/i.test(f))
  if (staticFiles.length === 0) {
    failures.push('preview: missing .next/static assets for secret leak scan')
  } else {
    for (const file of staticFiles) {
      const content = fs.readFileSync(file, 'utf8')
      for (const [envName, marker] of SYNTHETIC_PREVIEW_SECRET_MARKERS) {
        if (content.includes(marker)) {
          failures.push(`preview: client asset leaked synthetic ${envName} marker in ${path.relative(buildDir, file)}`)
        }
      }
    }
  }

  const indexHtml = path.join(buildDir, '.next', 'server', 'app', 'index.html')
  if (!fs.existsSync(indexHtml)) {
    failures.push('preview: missing compiled index.html')
  } else {
    const html = fs.readFileSync(indexHtml, 'utf8')
    if (html.includes('GTM-TJT5TZLX') || html.includes('googletagmanager.com')) {
      failures.push('preview: GTM script/iframe present in compiled index.html')
    }
  }

  const robotsBody = path.join(buildDir, '.next', 'server', 'app', 'robots.txt.body')
  if (!fs.existsSync(robotsBody)) {
    failures.push('preview: missing compiled robots.txt.body')
  } else {
    const robots = fs.readFileSync(robotsBody, 'utf8')
    if (!/Disallow:\s*\/\s*$/m.test(robots)) {
      failures.push('preview: robots.txt does not disallow /')
    }
  }

  const sitemapBody = path.join(buildDir, '.next', 'server', 'app', 'sitemap.xml.body')
  if (!fs.existsSync(sitemapBody)) {
    failures.push('preview: missing compiled sitemap.xml.body')
  } else {
    const sitemap = fs.readFileSync(sitemapBody, 'utf8')
    if (sitemap.includes('<url>')) {
      failures.push('preview: sitemap.xml unexpectedly contains <url> entries')
    }
  }

  return failures
}

function checkProdGtm(buildDir) {
  const indexHtml = path.join(buildDir, '.next', 'server', 'app', 'index.html')
  if (!fs.existsSync(indexHtml)) {
    return ['production: missing compiled index.html']
  }
  const html = fs.readFileSync(indexHtml, 'utf8')
  if (!html.includes('GTM-TJT5TZLX')) {
    return ['production: expected GTM-TJT5TZLX in compiled index.html']
  }
  return []
}

async function runCompiledRouteCases(buildDir, spec) {
  const routePath = path.join(
    buildDir,
    '.next',
    'server',
    'app',
    'api',
    'newsletter',
    'ticket-purchase',
    'route.js',
  )
  if (!fs.existsSync(routePath)) {
    throw new SafeVerifierError('load_route', 'missing compiled route artefact')
  }

  const require = createRequire(import.meta.url)
  const { NextRequest } = require(path.join(buildDir, 'node_modules', 'next', 'server'))
  const routeMod = require(routePath)
  const handler = routeMod?.routeModule?.userland?.POST
  if (typeof handler !== 'function') {
    throw new SafeVerifierError('load_route', 'compiled route module did not export POST handler')
  }

  const savedEnv = {}
  for (const key of RUNTIME_ENV_KEYS) savedEnv[key] = process.env[key]
  const origFetch = globalThis.fetch
  const failures = []

  try {
    for (const testCase of spec.cases) {
      for (const key of RUNTIME_ENV_KEYS) delete process.env[key]
      Object.assign(process.env, testCase.env, {
        REVALIDATION_SECRET: SYNTHETIC_REVAL_SECRET,
        MAILCHIMP_API_KEY: SYNTHETIC_MAILCHIMP_KEY,
        MAILCHIMP_SERVER_PREFIX: SYNTHETIC_MAILCHIMP_PREFIX,
      })

      let mailchimpCalls = 0
      globalThis.fetch = async (url) => {
        if (String(url).includes('mailchimp')) mailchimpCalls += 1
        return new Response(
          JSON.stringify({
            status: 'pending',
            email_address: SYNTHETIC_EMAIL,
            list_id: NEWSLETTER_LIST_ID,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }

      const req = new NextRequest('https://verify.example/api/newsletter/ticket-purchase', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${SYNTHETIC_REVAL_SECRET}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ email: SYNTHETIC_EMAIL, subscribeNewsletter: true }),
      })

      const res = await handler(req)
      const ok = res.status === testCase.status && mailchimpCalls === testCase.mailchimpCalls
      const tag = ok ? 'PASS' : 'FAIL'
      console.log(
        `${tag} | build=${spec.id} | runtime=${testCase.label} | status=${res.status} (expected ${testCase.status}) | mailchimpCalls=${mailchimpCalls} (expected ${testCase.mailchimpCalls})`,
      )
      if (!ok) {
        failures.push(
          `${spec.id}/${testCase.label}: expected status=${testCase.status} mailchimpCalls=${testCase.mailchimpCalls}, got status=${res.status} mailchimpCalls=${mailchimpCalls}`,
        )
      }
    }
  } finally {
    globalThis.fetch = origFetch
    for (const key of RUNTIME_ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
  }

  return failures
}

async function runBuildAndVerify(sourceDir, tempRoot, spec, skipBuildChecks) {
  const buildDir = path.join(tempRoot, spec.id)
  copySourceTree(sourceDir, buildDir)
  fs.symlinkSync(path.join(sourceDir, 'node_modules'), path.join(buildDir, 'node_modules'))

  const buildEnv = {
    PATH: process.env.PATH || '',
    HOME: process.env.HOME || '',
    ...spec.buildEnv,
  }
  if (skipBuildChecks) buildEnv.SKIP_BUILD_CHECKS = '1'

  console.log(`\n=== Building ${spec.id} ===`)
  try {
    execFileSync(path.join(buildDir, 'node_modules', '.bin', 'next'), ['build'], {
      cwd: buildDir,
      env: buildEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    throw new Error(formatSafeFailure(spec.id, 'build', err))
  }

  const failures = []
  try {
    if (spec.checkPreviewArtifacts) failures.push(...checkPreviewArtifacts(buildDir))
    if (spec.checkProdGtm) failures.push(...checkProdGtm(buildDir))
  } catch (err) {
    failures.push(formatSafeFailure(spec.id, 'artifact_check', err))
  }
  try {
    failures.push(...(await runCompiledRouteCases(buildDir, spec)))
  } catch (err) {
    failures.push(formatSafeFailure(spec.id, 'execute_route', err))
  }
  return failures
}

async function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`FAIL: ${formatSafeFailure('cli', 'parse_args', err)}`)
    process.exit(1)
  }

  const nodeModulesPath = path.join(args.sourceDir, 'node_modules')
  if (!fs.existsSync(nodeModulesPath)) {
    console.error('FAIL: cli [stage=preflight]: node_modules directory not found in source directory')
    process.exit(1)
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'jvs-compiled-env-'))
  const allFailures = []

  try {
    for (const spec of BUILD_MATRIX) {
      try {
        const failures = await runBuildAndVerify(args.sourceDir, tempRoot, spec, args.skipBuildChecks)
        allFailures.push(...failures)
      } catch (err) {
        allFailures.push(
          err instanceof Error && /^[a-z0-9-]+ \[stage=[a-z_]+\]: /.test(err.message)
            ? err.message
            : formatSafeFailure(spec.id, 'build_verify', err),
        )
      }
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }

  if (allFailures.length > 0) {
    console.error(`\nFAIL: Compiled environment-policy verification failed (${allFailures.length} issue(s)):`)
    for (const f of allFailures) console.error(`  - ${f}`)
    process.exit(1)
  }

  const totalCases = BUILD_MATRIX.reduce((sum, spec) => sum + spec.cases.length, 0)
  console.log(`\nPASS: Compiled environment-policy verification succeeded (${BUILD_MATRIX.length} builds, ${totalCases} compiled runtime cases).`)
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isCliEntry) {
  main().catch((err) => {
    console.error(`FAIL: ${formatSafeFailure('verifier', 'main', err)}`)
    process.exit(1)
  })
}
