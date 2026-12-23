#!/usr/bin/env node
/**
 * Repeatable pre-deployment inventory check for Vercel uploads.
 *
 * Parses `.vercelignore` (gitignore-style rules), walks the candidate root
 * without reading the contents of any ignored/backup files, and fails with a
 * non-zero exit code if any prohibited path would be included or any required
 * production asset would be accidentally excluded.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = path.resolve(scriptDir, '..')

const PROHIBITED_PATTERNS = [
  { label: 'database backup directory', re: /(^|\/)DB_backup(\/|$)/i },
  { label: 'tessera nested repo', re: /(^|\/)tessera-main(\/|$)/ },
  { label: 'jvs-vercel nested repo', re: /(^|\/)jvs-vercel(\/|$)/ },
  { label: 'sanity-setup nested repo', re: /(^|\/)sanity-setup(\/|$)/ },
  { label: 'cursor tooling directory', re: /(^|\/)\.cursor(\/|$)/ },
  { label: 'git directory', re: /(^|\/)\.git(\/|$)/ },
  { label: 'environment file', re: /(^|\/)\.env($|\.)/ },
  { label: 'macOS metadata', re: /(^|\/)\.DS_Store$/ },
  { label: 'Word document', re: /\.docx?$/i },
  { label: 'non-app XML export', re: /^(?!(?:public|src)\/).*\.xml$/i },
  { label: 'archive file', re: /\.(zip|tar|gz)$/i },
  { label: 'SQL file', re: /\.sql$/i },
  { label: 'log file', re: /\.log$/i },
  { label: 'TypeScript buildinfo', re: /\.tsbuildinfo$/i },
  { label: 'test-results artifact', re: /(^|\/)test-results(\/|$)/ },
  { label: 'coverage artifact', re: /(^|\/)coverage(\/|$)/ },
  { label: 'root screenshot PNG', re: /^[^/]+\.png$/i },
  { label: 'screenshots directory', re: /(^|\/)(test-)?screenshots(\/|$)/i },
  { label: 'JVS local development document', re: /^JVS-/ },
  { label: 'root PDF document', re: /^[^/]+\.pdf$/i },
  { label: 'backup file', re: /\.backup$/i },
]

const REQUIRED_PATHS = [
  'package.json',
  'package-lock.json',
  'next.config.js',
  'vercel.json',
  'src/app/api/import-recipe/route.ts',
  'src/app/api/recipes/[id]/rating/route.ts',
  'public/jvs-logo.png',
  'public/transparent_logo.png',
  'public/images/chanukah/hero-scene.png',
  'public/images/history/philip-pick.png',
  'public/images/venue-hire/BoardRoom.png',
]

function escapeRegex(char) {
  return char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
}

function globToRegexSource(glob) {
  let out = ''
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 2
        } else {
          out += '.*'
          i += 1
        }
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      out += '[^/]'
    } else {
      out += escapeRegex(ch)
    }
  }
  return out
}

export function parseVercelIgnore(content) {
  const rules = []
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const negated = trimmed.startsWith('!')
    let pattern = negated ? trimmed.slice(1) : trimmed
    const dirOnly = pattern.endsWith('/')
    if (dirOnly) pattern = pattern.slice(0, -1)
    const anchored = pattern.startsWith('/')
    if (anchored) pattern = pattern.slice(1)

    const hasSlash = pattern.includes('/')
    const body = globToRegexSource(pattern)
    const prefix = anchored || hasSlash ? '^' : '(?:^|/)'
    const suffix = dirOnly ? '(?:/|$)' : '(?:/.*|$)'
    rules.push({
      negated,
      dirOnly,
      raw: trimmed,
      regex: new RegExp(`${prefix}${body}${suffix}`),
    })
  }
  return rules
}

export function isIgnoredByRules(relPath, isDir, rules) {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!normalized) return false

  let ignored = false
  for (const rule of rules) {
    if (rule.dirOnly && !isDir && !normalized.includes('/')) continue
    if (rule.dirOnly && !isDir) {
      // Match ancestor directories for dirOnly rules
      const parts = normalized.split('/')
      let matchedAncestor = false
      for (let i = 1; i < parts.length; i += 1) {
        if (rule.regex.test(parts.slice(0, i).join('/'))) {
          matchedAncestor = true
          break
        }
      }
      if (!matchedAncestor) continue
      ignored = !rule.negated
      continue
    }
    if (rule.regex.test(normalized)) {
      ignored = !rule.negated
    }
  }
  return ignored
}

function hasNegatedChildRule(relDir, rules) {
  const prefix = `${relDir}/`
  return rules.some(
    (rule) =>
      rule.negated &&
      (rule.raw.startsWith(`!${prefix}`) || rule.raw.startsWith(`!/${prefix}`)),
  )
}

function walkIncludedFiles(rootDir, rules) {
  const included = []

  function walk(absDir, relDir) {
    const entries = fs.readdirSync(absDir, { withFileTypes: true })
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      const isDir = entry.isDirectory()
      const ignored = isIgnoredByRules(rel, isDir, rules)

      if (isDir) {
        // Never descend into ignored directories unless a negation rule re-includes children
        if (ignored && !hasNegatedChildRule(rel, rules)) continue
        walk(path.join(absDir, entry.name), rel)
        continue
      }

      if (!ignored) included.push(rel)
    }
  }

  walk(rootDir, '')
  return included.sort()
}

export function checkVercelInventory(rootDir = DEFAULT_ROOT) {
  const ignorePath = path.join(rootDir, '.vercelignore')
  if (!fs.existsSync(ignorePath)) {
    return {
      ok: false,
      includedCount: 0,
      violations: [{ path: '.vercelignore', reason: 'missing .vercelignore file' }],
      missingRequired: REQUIRED_PATHS,
    }
  }

  const rules = parseVercelIgnore(fs.readFileSync(ignorePath, 'utf8'))
  const included = walkIncludedFiles(rootDir, rules)
  const includedSet = new Set(included)

  const violations = []
  for (const rel of included) {
    for (const pattern of PROHIBITED_PATTERNS) {
      if (pattern.re.test(rel)) {
        violations.push({ path: rel, reason: pattern.label })
      }
    }
  }

  const missingRequired = REQUIRED_PATHS.filter((req) => !includedSet.has(req))
  return {
    ok: violations.length === 0 && missingRequired.length === 0,
    includedCount: included.length,
    violations,
    missingRequired,
  }
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isCliEntry) {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_ROOT
  const result = checkVercelInventory(targetDir)
  if (!result.ok) {
    console.error(`FAIL: Vercel deployment inventory check failed (${result.includedCount} included files scanned).`)
    for (const v of result.violations) {
      console.error(`  PROHIBITED: ${v.path} (${v.reason})`)
    }
    for (const m of result.missingRequired) {
      console.error(`  MISSING REQUIRED: ${m}`)
    }
    process.exit(1)
  }
  console.log(`PASS: Vercel deployment inventory clean (${result.includedCount} included files, 0 violations, ${REQUIRED_PATHS.length}/${REQUIRED_PATHS.length} required paths present).`)
}
