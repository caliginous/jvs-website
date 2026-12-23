/**
 * @jest-environment node
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import ignore from 'ignore'

const REPO_ROOT = path.resolve(__dirname, '../../..')
const SCRIPT_PATH = path.join(REPO_ROOT, 'scripts/check-vercel-inventory.mjs')
const VERCELIGNORE_PATH = path.join(REPO_ROOT, '.vercelignore')

const VERCEL_DEFAULT_IGNORES = [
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

function buildMatcher(vercelignoreContent: string) {
  return ignore().add(VERCEL_DEFAULT_IGNORES).add(vercelignoreContent)
}

function makeTempFixture(vercelignoreContent: string, files: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jvs-vercel-inv-'))
  fs.writeFileSync(path.join(dir, '.vercelignore'), vercelignoreContent)
  for (const rel of files) {
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, 'fixture')
  }
  return dir
}

describe('.vercelignore and deployment inventory check', () => {
  it('passes the pre-deployment inventory CLI check on the release worktree', () => {
    const output = execFileSync(process.execPath, [SCRIPT_PATH, REPO_ROOT], {
      encoding: 'utf8',
    })
    expect(output).toContain('PASS: Vercel deployment inventory clean')
  })

  it('includes both previously excluded public JVS assets under case-insensitive matching (P006-01)', () => {
    const ig = buildMatcher(fs.readFileSync(VERCELIGNORE_PATH, 'utf8'))

    expect(ig.ignores('public/jvs-logo.png')).toBe(false)
    expect(ig.ignores('public/images/history/jvs-community.jpg')).toBe(false)
    expect(ig.ignores('JVS-Newsletter-First-Look.pdf')).toBe(true)
    expect(ig.ignores('jvs-notes.txt')).toBe(true)
    expect(ig.ignores('JVS-LOCAL-DRAFT')).toBe(true)
  })

  it('excludes prohibited backup, export, nested-repo, env, and dev-artifact paths', () => {
    const ig = buildMatcher(fs.readFileSync(VERCELIGNORE_PATH, 'utf8'))

    const mustIgnore = [
      'DB_backup/dump.sql',
      'tessera-main/src/index.ts',
      'jvs-vercel/README.md',
      'sanity-setup/sanity/sanity.config.ts',
      '.cursor/hooks.json',
      '.git/HEAD',
      '.git',
      '.env',
      '.env.local',
      '.env.production',
      '.DS_Store',
      'notes.docx',
      'wordpress-export.xml',
      'backup.zip',
      'export.csv',
      'old.bak',
      'old.backup',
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
      expect({ path: rel, ignored: ig.ignores(rel) }).toEqual({
        path: rel,
        ignored: true,
      })
    }
  })

  it('preserves required website assets, legitimate app XML, and build inputs', () => {
    const ig = buildMatcher(fs.readFileSync(VERCELIGNORE_PATH, 'utf8'))

    const mustInclude = [
      'package.json',
      'package-lock.json',
      'next.config.js',
      'vercel.json',
      'public/jvs-logo.png',
      'public/transparent_logo.png',
      'public/images/history/jvs-community.jpg',
      'public/images/chanukah/hero-scene.png',
      'public/images/chanukah/latkes.png',
      'public/images/venue-hire/BoardRoom.png',
      'public/sitemap.xml',
      'src/app/sitemap.xml',
      'src/app/api/import-recipe/route.ts',
      'src/app/api/recipes/[id]/rating/route.ts',
    ]

    for (const rel of mustInclude) {
      expect({ path: rel, ignored: ig.ignores(rel) }).toEqual({
        path: rel,
        ignored: false,
      })
    }
  })

  it('fails when any recovered PNG such as latkes.png is excluded (P006-03)', () => {
    const baseIgnore = fs.readFileSync(VERCELIGNORE_PATH, 'utf8')
    const dir = makeTempFixture(`${baseIgnore}\npublic/images/chanukah/latkes.png\n`, [
      'package.json',
      'public/images/chanukah/latkes.png',
    ])
    try {
      expect(() =>
        execFileSync(process.execPath, [SCRIPT_PATH, dir], {
          encoding: 'utf8',
          stdio: 'pipe',
        }),
      ).toThrow(/MISSING REQUIRED: public\/images\/chanukah\/latkes\.png/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fails when CSV or BAK exclusions are removed and synthetic files leak in (P006-03)', () => {
    const relaxedIgnore = fs
      .readFileSync(VERCELIGNORE_PATH, 'utf8')
      .replace(/^\*\.csv\r?\n/m, '')
      .replace(/^\*\.bak\r?\n/m, '')
    const dir = makeTempFixture(relaxedIgnore, ['dummy.csv', 'dummy.bak'])
    try {
      expect(() =>
        execFileSync(process.execPath, [SCRIPT_PATH, dir], {
          encoding: 'utf8',
          stdio: 'pipe',
        }),
      ).toThrow(/PROHIBITED: dummy\.bak[\s\S]*PROHIBITED: dummy\.csv/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fails when an unanchored JVS-* rule excludes public/jvs-logo.png and jvs-community.jpg', () => {
    const brokenIgnore = fs
      .readFileSync(VERCELIGNORE_PATH, 'utf8')
      .replace(/^\/JVS-\*$/m, 'JVS-*')
    const dir = makeTempFixture(brokenIgnore, [
      'public/jvs-logo.png',
      'public/images/history/jvs-community.jpg',
    ])
    try {
      expect(() =>
        execFileSync(process.execPath, [SCRIPT_PATH, dir], {
          encoding: 'utf8',
          stdio: 'pipe',
        }),
      ).toThrow(
        /MISSING REQUIRED: public\/images\/history\/jvs-community\.jpg[\s\S]*MISSING REQUIRED: public\/jvs-logo\.png/,
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
