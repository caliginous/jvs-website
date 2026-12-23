/**
 * @jest-environment node
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const REPO_ROOT = path.resolve(__dirname, '../../..')
const SCRIPT_PATH = path.join(REPO_ROOT, 'scripts/check-vercel-inventory.mjs')
const VERCELIGNORE_PATH = path.join(REPO_ROOT, '.vercelignore')

type IgnoreRule = {
  negated: boolean
  dirOnly: boolean
  regex: RegExp
}

async function loadInventoryHelpers() {
  const mod = await import(/* @vite-ignore */ SCRIPT_PATH)
  return mod as {
    parseVercelIgnore: (content: string) => IgnoreRule[]
    isIgnoredByRules: (relPath: string, isDir: boolean, rules: IgnoreRule[]) => boolean
  }
}

describe('.vercelignore and deployment inventory check', () => {
  it('passes the pre-deployment inventory CLI check on the release worktree', () => {
    const output = execFileSync(process.execPath, [SCRIPT_PATH, REPO_ROOT], {
      encoding: 'utf8',
    })
    expect(output).toContain('PASS: Vercel deployment inventory clean')
  })

  it('excludes prohibited backup, nested-repo, export, env, and dev-artifact paths', async () => {
    const { parseVercelIgnore, isIgnoredByRules } = await loadInventoryHelpers()
    const rules = parseVercelIgnore(fs.readFileSync(VERCELIGNORE_PATH, 'utf8'))

    const mustIgnore = [
      'DB_backup/dump.sql',
      'tessera-main/src/index.ts',
      'jvs-vercel/README.md',
      'sanity-setup/sanity/sanity.config.ts',
      '.cursor/hooks.json',
      '.git/HEAD',
      '.env',
      '.env.local',
      '.env.production',
      '.DS_Store',
      'notes.docx',
      'wordpress-export.xml',
      'backup.zip',
      'database-schema.sql',
      'sample-data.sql',
      'database/recipe_ratings.sql',
      'debug.log',
      'tsconfig.tsbuildinfo',
      'test-results/trace.zip',
      'coverage/lcov.info',
      'debug-screenshot.png',
      'screenshots/homepage.png',
      'JVS-Newsletter-First-Look.pdf',
      'JVS-Newsletter-Cursor-Kickoff.txt',
      'check-neon-backups.js',
    ]

    for (const rel of mustIgnore) {
      expect({ path: rel, ignored: isIgnoredByRules(rel, false, rules) }).toEqual({
        path: rel,
        ignored: true,
      })
    }
  })

  it('preserves required website assets, legitimate app XML, and build inputs', async () => {
    const { parseVercelIgnore, isIgnoredByRules } = await loadInventoryHelpers()
    const rules = parseVercelIgnore(fs.readFileSync(VERCELIGNORE_PATH, 'utf8'))

    const mustInclude = [
      'package.json',
      'package-lock.json',
      'next.config.js',
      'vercel.json',
      'public/jvs-logo.png',
      'public/transparent_logo.png',
      'public/images/chanukah/hero-scene.png',
      'public/images/venue-hire/BoardRoom.png',
      'public/sitemap.xml',
      'src/app/sitemap.xml',
      'src/app/api/import-recipe/route.ts',
      'src/app/api/recipes/[id]/rating/route.ts',
    ]

    for (const rel of mustInclude) {
      expect({ path: rel, ignored: isIgnoredByRules(rel, false, rules) }).toEqual({
        path: rel,
        ignored: false,
      })
    }
  })
})
