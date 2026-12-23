#!/usr/bin/env node
/**
 * Repeatable pre-deployment inventory check for Vercel uploads.
 *
 * Mirrors Vercel CLI 52.2.1 `getVercelIgnore` + `buildFileTree` semantics by
 * using the `ignore` package (case-insensitive gitignore matching by default)
 * with Vercel's default ignore list plus the repository's `.vercelignore`.
 *
 * Never reads the contents of any ignored, backup, export, or credential file.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import ignore from 'ignore'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = path.resolve(scriptDir, '..')
const DEFAULT_SOURCE_REF = 'HEAD'

// Non-production source files intentionally excluded from Vercel uploads.
export const NON_PRODUCTION_SOURCE_PATTERN = /(^|\/)(__tests__|tests)(\/|$)|\.(test|spec)\.[^/]+$/i

// Mirrors Vercel CLI 52.2.1 default ignores in `getVercelIgnore`.
export const VERCEL_DEFAULT_IGNORES = [
  '.hg',
  '.git',
  '.gitmodules',
  '.svn',
  '.cache',
  '.next',
  '.now',
  '.vercel',
  '.npmignore',
  '.dockerignore',
  '.gitignore',
  '.*.swp',
  '.DS_Store',
  '.wafpicke-*',
  '.lock-wscript',
  '.env.local',
  '.env.*.local',
  '.venv',
  '.yarn/cache',
  '.pnp*',
  'npm-debug.log',
  'config.gypi',
  'node_modules',
  '__pycache__',
  'venv',
  'CVS',
]

export const RECOVERED_PRODUCTION_PNGS = [
  'public/images/chanukah/animals.png',
  'public/images/chanukah/dreidel-art.png',
  'public/images/chanukah/dreidels-decorative.png',
  'public/images/chanukah/gelt.png',
  'public/images/chanukah/hanukkiah.png',
  'public/images/chanukah/hero-scene.png',
  'public/images/chanukah/latkes.png',
  'public/images/chanukah/music.png',
  'public/images/chanukah/sufganiyot.png',
  'public/images/history/bet-teva.png',
  'public/images/history/dining-room.png',
  'public/images/history/jewish-vegetarian-magazine.png',
  'public/images/history/philip-pick.png',
  'public/images/venue-hire/BoardRoom.png',
  'public/images/venue-hire/GardenGroupofPeople.png',
  'public/images/venue-hire/GardenPlants.png',
  'public/images/venue-hire/HallConferenceSetup.png',
  'public/images/venue-hire/HallEmpty.png',
  'public/images/venue-hire/HallPartyTables.png',
  'public/images/venue-hire/HallYogaSetup.png',
  'public/images/venue-hire/HallwithTablesandChairs.png',
  'public/images/venue-hire/InsideMarqueeinGarden.png',
  'public/images/venue-hire/Kitchen1.png',
  'public/images/venue-hire/Kitchen2.png',
  'public/images/venue-hire/Kitchen3.png',
  'public/images/venue-hire/Kitchen4.png',
  'public/images/venue-hire/OutsideMarqueeinGarden.png',
  'public/jvs-logo.png',
  'public/transparent_logo.png',
]

export const REQUIRED_PUBLIC_ASSETS = [
  ...RECOVERED_PRODUCTION_PNGS,
  'public/images/history/bet-teva.jpg',
  'public/images/history/dining-room.jpg',
  'public/images/history/jewish-vegetarian-magazine.jpg',
  'public/images/history/jvs-community.jpg',
  'public/images/history/modern-jvs.jpg',
  'public/images/history/modern1.jpeg',
  'public/images/history/modern2.jpeg',
  'public/images/history/philip-pick.jpg',
  'public/favicon.ico',
  'public/file.svg',
  'public/globe.svg',
  'public/index.html',
  'public/magazine/README.md',
  'public/next.svg',
  'public/vercel.svg',
  'public/window.svg',
]

export const REQUIRED_APP_PATHS = [
  'package.json',
  'package-lock.json',
  'next.config.js',
  'postcss.config.mjs',
  'tailwind.config.ts',
  'tsconfig.json',
  'vercel.json',
  'src/app/layout.tsx',
  'src/app/page.tsx',
  'src/app/api/import-recipe/route.ts',
  'src/app/api/recipes/[id]/rating/route.ts',
  'src/app/api/contact/route.ts',
  'src/app/api/venue-hire/route.ts',
  'src/app/api/newsletter/route.ts',
  'src/app/api/newsletter/ticket-purchase/route.ts',
  'src/app/api/articles/route.ts',
  'src/app/api/revalidate-events/route.ts',
  'src/app/checkout/route.ts',
  'src/app/events/page.tsx',
  'src/app/events/[slug]/page.tsx',
  'src/app/events/[slug]/tickets/page.tsx',
  'src/app/recipes/[slug]/page.tsx',
  'src/app/recipes/[slug]/RecipeRating.tsx',
  'src/app/articles/page.tsx',
  'src/app/contact/page.tsx',
  'src/app/venue-hire/page.tsx',
  'src/app/history/page.tsx',
  'src/app/resources/festival-packs/chanukah/page.tsx',
  'src/lib/recipes/importRecipe.ts',
  'src/lib/articles/clients/sanity.ts',
  'src/lib/recipes/clients/sanity.ts',
  'src/lib/mailchimp.ts',
  'src/lib/email.ts',
  'src/lib/types.ts',
  'src/components/PortableTextRenderer.tsx',
]

export const REQUIRED_PATHS = [...REQUIRED_APP_PATHS, ...REQUIRED_PUBLIC_ASSETS]

const PROHIBITED_PATTERNS = [
  { label: 'database backup directory', re: /(^|\/)DB_backup(\/|$)/i },
  { label: 'SQL file', re: /\.sql$/i },
  { label: 'CSV export', re: /\.csv$/i },
  { label: 'BAK or backup file', re: /\.(bak|backup)$/i },
  { label: 'archive file', re: /\.(zip|tar|tgz|gz|7z)$/i },
  { label: 'environment file', re: /(^|\/)\.env($|\.)/i },
  { label: 'tessera nested repo', re: /(^|\/)tessera-main(\/|$)/i },
  { label: 'jvs-vercel nested repo', re: /(^|\/)jvs-vercel(\/|$)/i },
  { label: 'sanity-setup nested repo', re: /(^|\/)sanity-setup(\/|$)/i },
  { label: 'workers directory', re: /(^|\/)workers(\/|$)/i },
  { label: 'database directory', re: /(^|\/)database(\/|$)/i },
  { label: 'instructions directory', re: /(^|\/)instructions(\/|$)/i },
  { label: 'cursor tooling directory', re: /(^|\/)\.cursor(\/|$)/i },
  { label: 'git directory or file', re: /(^|\/)\.git($|\/)/i },
  { label: 'macOS metadata', re: /(^|\/)\.DS_Store$/i },
  { label: 'Windows thumbnail db', re: /(^|\/)Thumbs\.db$/i },
  { label: 'Word document', re: /\.docx?$/i },
  { label: 'non-app XML export', re: /^(?!(?:public|src)\/).*\.xml$/i },
  { label: 'log file', re: /\.log$/i },
  { label: 'TypeScript buildinfo', re: /\.tsbuildinfo$/i },
  { label: 'test-results artifact', re: /(^|\/)test-results(\/|$)/i },
  { label: 'playwright artifact', re: /(^|\/)playwright-report(\/|$)/i },
  { label: 'coverage artifact', re: /(^|\/)(coverage|\.nyc_output)(\/|$)/i },
  { label: 'test file', re: /(^|\/)(tests|__tests__)(\/|$)|\.(test|spec)\.[^/]+$/i },
  { label: 'root screenshot PNG', re: /^[^/]+\.png$/i },
  { label: 'screenshots directory', re: /(^|\/)(test-)?screenshots(\/|$)/i },
  { label: 'root local development document', re: /^[^/]+\.(md|pdf|txt)$/i },
  { label: 'root JVS local development document', re: /^JVS-/i },
]

export function createVercelMatcher(vercelignoreContent) {
  const ig = ignore()
  ig.add(VERCEL_DEFAULT_IGNORES)
  if (vercelignoreContent) {
    ig.add(vercelignoreContent)
  }
  return ig
}

function walkIncludedFiles(rootDir, ig) {
  const included = []

  function walk(absDir, relDir) {
    const entries = fs.readdirSync(absDir, { withFileTypes: true })
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      if (ig.ignores(rel)) continue
      if (entry.isDirectory()) {
        walk(path.join(absDir, entry.name), rel)
        continue
      }
      if (entry.isFile() || entry.isSymbolicLink()) {
        included.push(rel)
      }
    }
  }

  walk(rootDir, '')
  return included.sort()
}

export function isNonProductionSourcePath(relPath) {
  return relPath.startsWith('src/') && NON_PRODUCTION_SOURCE_PATTERN.test(relPath)
}

/**
 * Derive the independent expected production inventory (`src/` excluding tests
 * and all `public/` assets) from an authoritative Git tree rather than from
 * the candidate directory being inspected or its `.vercelignore`.
 */
export function deriveExpectedProductionPaths({
  sourceRoot = DEFAULT_ROOT,
  sourceRef = DEFAULT_SOURCE_REF,
} = {}) {
  if (typeof sourceRef !== 'string' || !sourceRef.trim() || sourceRef.startsWith('-')) {
    throw new Error(`Invalid authoritative git ref: ${String(sourceRef)}`)
  }
  const resolvedSourceRoot = path.resolve(sourceRoot)
  if (!fs.existsSync(resolvedSourceRoot) || !fs.statSync(resolvedSourceRoot).isDirectory()) {
    throw new Error(`Authoritative source repository does not exist: ${resolvedSourceRoot}`)
  }

  let rawOutput
  try {
    rawOutput = execFileSync(
      'git',
      ['-C', resolvedSourceRoot, 'ls-tree', '-r', '--name-only', '-z', sourceRef, '--', 'src', 'public'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    )
  } catch (err) {
    const detail = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr).trim() : String(err)
    throw new Error(
      `Failed to read authoritative git tree (${resolvedSourceRoot} @ ${sourceRef}): ${detail || 'git ls-tree failed'}`,
    )
  }

  const allTracked = rawOutput.split('\0').filter(Boolean)
  const expectedSrc = []
  const excludedTestSrc = []
  const expectedPublic = []

  for (const rel of allTracked) {
    if (rel.startsWith('src/')) {
      if (isNonProductionSourcePath(rel)) {
        excludedTestSrc.push(rel)
      } else {
        expectedSrc.push(rel)
      }
    } else if (rel.startsWith('public/')) {
      expectedPublic.push(rel)
    }
  }

  if (expectedSrc.length === 0) {
    throw new Error(
      `Authoritative git tree (${resolvedSourceRoot} @ ${sourceRef}) yielded zero production src/ files.`,
    )
  }
  if (expectedPublic.length === 0) {
    throw new Error(
      `Authoritative git tree (${resolvedSourceRoot} @ ${sourceRef}) yielded zero public/ assets.`,
    )
  }

  expectedSrc.sort()
  excludedTestSrc.sort()
  expectedPublic.sort()

  return {
    sourceRoot: resolvedSourceRoot,
    sourceRef,
    expectedSrc,
    excludedTestSrc,
    expectedPublic,
    expectedPaths: [...expectedSrc, ...expectedPublic].sort(),
  }
}

export function checkVercelInventory(rootDir = DEFAULT_ROOT, options = {}) {
  const explicitRequiredPaths = options.requiredPaths ?? REQUIRED_PATHS
  let expectedInventory
  try {
    if (Array.isArray(options.expectedPaths)) {
      const sorted = [...new Set(options.expectedPaths)].sort()
      expectedInventory = {
        expectedSrc: sorted.filter((p) => p.startsWith('src/')),
        excludedTestSrc: [],
        expectedPublic: sorted.filter((p) => p.startsWith('public/')),
        expectedPaths: sorted,
      }
    } else {
      expectedInventory = deriveExpectedProductionPaths({
        sourceRoot: options.sourceRoot ?? DEFAULT_ROOT,
        sourceRef: options.sourceRef ?? DEFAULT_SOURCE_REF,
      })
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      includedCount: 0,
      included: [],
      violations: [],
      missingRequired: [],
      expectedSrcCount: 0,
      expectedPublicCount: 0,
      excludedTestSrcCount: 0,
      explicitRequiredCount: explicitRequiredPaths.length,
      totalRequiredCount: explicitRequiredPaths.length,
    }
  }

  const combinedRequired = [...new Set([...explicitRequiredPaths, ...expectedInventory.expectedPaths])].sort()
  const ignorePath = path.join(rootDir, '.vercelignore')
  if (!fs.existsSync(ignorePath)) {
    return {
      ok: false,
      includedCount: 0,
      included: [],
      violations: [{ path: '.vercelignore', reason: 'missing .vercelignore file' }],
      missingRequired: combinedRequired,
      expectedSrcCount: expectedInventory.expectedSrc.length,
      expectedPublicCount: expectedInventory.expectedPublic.length,
      excludedTestSrcCount: expectedInventory.excludedTestSrc.length,
      explicitRequiredCount: explicitRequiredPaths.length,
      totalRequiredCount: combinedRequired.length,
    }
  }

  const ig = createVercelMatcher(fs.readFileSync(ignorePath, 'utf8'))
  const included = walkIncludedFiles(rootDir, ig)
  const includedSet = new Set(included)

  const violations = []
  for (const rel of included) {
    for (const pattern of PROHIBITED_PATTERNS) {
      if (pattern.re.test(rel)) {
        violations.push({ path: rel, reason: pattern.label })
      }
    }
  }

  const missingRequired = combinedRequired.filter((req) => !includedSet.has(req))
  return {
    ok: violations.length === 0 && missingRequired.length === 0,
    includedCount: included.length,
    included,
    violations,
    missingRequired,
    expectedSrcCount: expectedInventory.expectedSrc.length,
    expectedPublicCount: expectedInventory.expectedPublic.length,
    excludedTestSrcCount: expectedInventory.excludedTestSrc.length,
    explicitRequiredCount: explicitRequiredPaths.length,
    totalRequiredCount: combinedRequired.length,
  }
}

function parseCliArgs(argv) {
  let targetDir = null
  let sourceRoot = DEFAULT_ROOT
  let sourceRef = DEFAULT_SOURCE_REF
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--source-repo') {
      const value = argv[++i]
      if (!value) throw new Error('Missing value for --source-repo')
      sourceRoot = path.resolve(value)
    } else if (arg === '--ref') {
      const value = argv[++i]
      if (!value) throw new Error('Missing value for --ref')
      if (value.startsWith('-')) throw new Error(`Invalid --ref value: ${value}`)
      sourceRef = value
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    } else if (targetDir === null) {
      targetDir = path.resolve(arg)
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`)
    }
  }
  return { targetDir: targetDir ?? DEFAULT_ROOT, sourceRoot, sourceRef }
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isCliEntry) {
  let args
  try {
    args = parseCliArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`FAIL: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }

  const result = checkVercelInventory(args.targetDir, {
    sourceRoot: args.sourceRoot,
    sourceRef: args.sourceRef,
  })
  if (result.error) {
    console.error(`FAIL: Unable to establish authoritative expected inventory: ${result.error}`)
    process.exit(1)
  }
  if (!result.ok) {
    console.error(
      `FAIL: Vercel deployment inventory check failed (${result.includedCount} included files scanned, ${result.violations.length} violations, ${result.missingRequired.length} missing required).`,
    )
    for (const v of result.violations) {
      console.error(`  PROHIBITED: ${v.path} (${v.reason})`)
    }
    for (const m of result.missingRequired) {
      console.error(`  MISSING REQUIRED: ${m}`)
    }
    process.exit(1)
  }
  console.log(
    `PASS: Vercel deployment inventory clean (${result.includedCount} included files, 0 violations, ${result.expectedSrcCount}/${result.expectedSrcCount} production src files, ${result.expectedPublicCount}/${result.expectedPublicCount} public assets, ${result.explicitRequiredCount}/${result.explicitRequiredCount} explicit required paths present, ${result.excludedTestSrcCount} test src files intentionally excluded).`,
  )
}
