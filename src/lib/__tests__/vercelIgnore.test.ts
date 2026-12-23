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

function exportHeadWithoutGit(destDir: string) {
  const archive = execFileSync('git', ['-C', REPO_ROOT, 'archive', '--format=tar', 'HEAD'], {
    maxBuffer: 64 * 1024 * 1024,
  })
  execFileSync('tar', ['-xf', '-', '-C', destDir], { input: archive })
}

function runCheckerCli(args: string[]) {
  return execFileSync(process.execPath, [SCRIPT_PATH, ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
  })
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

describe('.vercelignore and deployment inventory check', () => {
  it('passes the pre-deployment inventory CLI check on the release worktree', () => {
    const output = runCheckerCli([REPO_ROOT])
    expect(output).toContain('PASS: Vercel deployment inventory clean')
    expect(output).toContain('0 violations')
    expect(output).toContain('test src files intentionally excluded')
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
      'src/lib/__tests__/vercelIgnore.test.ts',
      'src/app/example.test.tsx',
      'src/lib/example.spec.ts',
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
      expect(() => runCheckerCli([dir])).toThrow(/MISSING REQUIRED: public\/images\/chanukah\/latkes\.png/)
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
      expect(() => runCheckerCli([dir])).toThrow(/PROHIBITED: dummy\.bak[\s\S]*PROHIBITED: dummy\.csv/)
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
      let failed = false
      let stderr = ''
      try {
        runCheckerCli([dir])
      } catch (err) {
        failed = true
        stderr = err && typeof err === 'object' && 'stderr' in err ? String((err as { stderr: unknown }).stderr) : ''
      }
      expect(failed).toBe(true)
      expect(stderr).toContain('MISSING REQUIRED: public/jvs-logo.png')
      expect(stderr).toContain('MISSING REQUIRED: public/images/history/jvs-community.jpg')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fails when intentionally excluded test files leak into the deployment inventory', () => {
    const baseIgnore = fs.readFileSync(VERCELIGNORE_PATH, 'utf8')
    const relaxedIgnore = baseIgnore
      .replace(/^__tests__\/\r?\n/m, '')
      .replace(/^\*\.test\.\*\r?\n/m, '')
    const dir = makeTempFixture(relaxedIgnore, ['src/lib/__tests__/sample.test.ts'])
    try {
      expect(() => runCheckerCli([dir])).toThrow(/PROHIBITED: src\/lib\/__tests__\/sample\.test\.ts/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fails clearly when authoritative expected inventory cannot be established (no silent fallback)', () => {
    const nonGitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jvs-no-git-'))
    try {
      expect(() => runCheckerCli([REPO_ROOT, '--source-repo', nonGitDir])).toThrow(
        /FAIL: Unable to establish authoritative expected inventory/,
      )
      expect(() => runCheckerCli([REPO_ROOT, '--ref', 'refs/heads/does-not-exist-p006'])).toThrow(
        /FAIL: Unable to establish authoritative expected inventory/,
      )
    } finally {
      fs.rmSync(nonGitDir, { recursive: true, force: true })
    }
  })

  describe('independent production source inventory completeness (P006-03)', () => {
    let exportedDir: string

    beforeEach(() => {
      exportedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jvs-export-nogit-'))
      exportHeadWithoutGit(exportedDir)
    })

    afterEach(() => {
      fs.rmSync(exportedDir, { recursive: true, force: true })
    })

    it('passes on a deployment candidate without .git metadata when verified against the authoritative repo', () => {
      expect(fs.existsSync(path.join(exportedDir, '.git'))).toBe(false)
      const output = runCheckerCli([exportedDir, '--source-repo', REPO_ROOT])
      expect(output).toContain('PASS: Vercel deployment inventory clean')
      expect(output).toContain('0 violations')
    })

    it.each([
      ['recipes listing page', 'src/app/recipes/page.tsx'],
      ['newsletter subscription page', 'src/app/subscribe/page.tsx'],
      ['recipes API route', 'src/app/api/recipes/route.ts'],
      ['legacy checkout-v2 redirect route', 'src/app/checkout-v2/route.ts'],
      ['legacy checkout success redirect route', 'src/app/checkout/success/route.ts'],
      ['robots.ts handler', 'src/app/robots.ts'],
      ['sitemap.ts handler', 'src/app/sitemap.ts'],
      ['production component', 'src/components/Navbar.tsx'],
      ['production library', 'src/lib/articles/dedupe.ts'],
    ])('fails when %s (%s) is omitted from an isolated deployment copy', (_label, relPath) => {
      fs.rmSync(path.join(exportedDir, relPath))
      expect(() => runCheckerCli([exportedDir, '--source-repo', REPO_ROOT])).toThrow(
        new RegExp(`MISSING REQUIRED: ${escapeRegExp(relPath)}`),
      )
    })

    it('fails when .vercelignore accidentally excludes an otherwise present production file', () => {
      const ignoreFile = path.join(exportedDir, '.vercelignore')
      fs.appendFileSync(ignoreFile, '\nsrc/app/recipes/page.tsx\nSRC/APP/SUBSCRIBE/PAGE.TSX\n')
      expect(() => runCheckerCli([exportedDir, '--source-repo', REPO_ROOT])).toThrow(
        /MISSING REQUIRED: src\/app\/recipes\/page\.tsx[\s\S]*MISSING REQUIRED: src\/app\/subscribe\/page\.tsx/,
      )
    })

    it('automatically protects newly committed production files without editing manual lists', () => {
      const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'jvs-new-prod-repo-'))
      try {
        exportHeadWithoutGit(tempRepo)
        execFileSync('git', ['-C', tempRepo, 'init', '-q'])
        execFileSync('git', ['-C', tempRepo, 'config', 'user.email', 'test@example.invalid'])
        execFileSync('git', ['-C', tempRepo, 'config', 'user.name', 'Inventory Test'])
        const newProdRel = 'src/app/p006-auto-protected-check/page.tsx'
        const newProdAbs = path.join(tempRepo, newProdRel)
        fs.mkdirSync(path.dirname(newProdAbs), { recursive: true })
        fs.writeFileSync(newProdAbs, 'export default function Page() { return null }\n')
        execFileSync('git', ['-C', tempRepo, 'add', '.'])
        execFileSync('git', ['-C', tempRepo, 'commit', '-q', '-m', 'Add synthetic production page'])

        const passOut = runCheckerCli([tempRepo, '--source-repo', tempRepo])
        expect(passOut).toContain('PASS: Vercel deployment inventory clean')

        fs.rmSync(newProdAbs)
        expect(() => runCheckerCli([tempRepo, '--source-repo', tempRepo])).toThrow(
          new RegExp(`MISSING REQUIRED: ${escapeRegExp(newProdRel)}`),
        )
      } finally {
        fs.rmSync(tempRepo, { recursive: true, force: true })
      }
    })

    it('exhaustively detects every individual omission across all expected production src files', () => {
      const reportJson = execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const mod = await import(pathToFileURL(process.env.INV_SCRIPT).href);
const exportedDir = process.env.INV_EXPORTED;
const sourceRoot = process.env.INV_SOURCE;
const expected = mod.deriveExpectedProductionPaths({ sourceRoot, sourceRef: 'HEAD' });
const undetected = [];
const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jvs-p006-swap-'));
const backup = path.join(backupDir, 'file');
try {
  for (const rel of expected.expectedSrc) {
    const abs = path.join(exportedDir, rel);
    fs.renameSync(abs, backup);
    try {
      const res = mod.checkVercelInventory(exportedDir, { sourceRoot, sourceRef: 'HEAD' });
      if (res.ok || !res.missingRequired.includes(rel)) {
        undetected.push(rel);
      }
    } finally {
      fs.renameSync(backup, abs);
    }
  }
} finally {
  fs.rmSync(backupDir, { recursive: true, force: true });
}
console.log(JSON.stringify({
  expectedSrcCount: expected.expectedSrc.length,
  expectedPublicCount: expected.expectedPublic.length,
  excludedTestSrcCount: expected.excludedTestSrc.length,
  undetected,
}));
`,
        ],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            INV_SCRIPT: SCRIPT_PATH,
            INV_EXPORTED: exportedDir,
            INV_SOURCE: REPO_ROOT,
          },
        },
      )
      const report = JSON.parse(reportJson) as {
        expectedSrcCount: number
        expectedPublicCount: number
        excludedTestSrcCount: number
        undetected: string[]
      }
      expect(report.expectedSrcCount).toBeGreaterThan(0)
      expect(report.expectedPublicCount).toBeGreaterThan(0)
      expect(report.excludedTestSrcCount).toBeGreaterThan(0)
      expect(report.undetected).toEqual([])
      expect(report.expectedSrcCount + report.excludedTestSrcCount).toBe(
        execFileSync('git', ['-C', REPO_ROOT, 'ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', 'src'], {
          encoding: 'utf8',
        })
          .split('\0')
          .filter(Boolean).length,
      )
    })
  })
})
