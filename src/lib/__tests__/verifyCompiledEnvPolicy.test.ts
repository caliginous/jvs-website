/**
 * @jest-environment node
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const REPO_ROOT = path.resolve(__dirname, '../../..')
const VERIFIER_PATH = path.join(REPO_ROOT, 'scripts/verify-compiled-env-policy.mjs')

const ENV_FILE_VARIANTS = [
  '.env',
  '.env.local',
  '.env.production',
  '.env.production.local',
  '.env.development',
  '.env.development.local',
  '.env.test',
  '.env.test.local',
  '.env.preview',
  '.env.preview.local',
  '.env.custom',
  '.ENV.LOCAL',
  'nested/.env.local',
  'nested/deep/.env.production.local',
]

const CREDENTIAL_FILE_VARIANTS = [
  '.npmrc',
  '.netrc',
  '.git-credentials',
  '.envrc',
  'credentials.json',
  'service-account.json',
  'auth.json',
  'private.pem',
  'signing.key',
  'bundle.p12',
  'cert.pfx',
  '.aws/credentials',
  '.ssh/id_test',
  '.vscode/settings.json',
  '.cursor/mcp.json',
  'DB_backup/dump.sql',
]

function makeDisposableSource(stubNextSource: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jvs-verifier-test-'))
  fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'src', 'app'), { recursive: true })

  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'synthetic-app' }))
  fs.writeFileSync(path.join(dir, 'next.config.js'), 'module.exports = {}\n')
  fs.writeFileSync(path.join(dir, 'src', 'app', 'page.tsx'), 'export default function Page() { return null }\n')

  for (const rel of ENV_FILE_VARIANTS) {
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(
      abs,
      `VERCEL_ENV=production\nSYNTHETIC_SECRET=SECRET_ENV_VALUE_${rel.replace(/[^a-zA-Z0-9]/g, '_')}\n`,
    )
  }
  for (const rel of CREDENTIAL_FILE_VARIANTS) {
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, `SYNTHETIC_CREDENTIAL=${rel}\n`)
  }

  const nextBin = path.join(dir, 'node_modules', '.bin', 'next')
  fs.writeFileSync(nextBin, stubNextSource)
  fs.chmodSync(nextBin, 0o755)
  return dir
}

function listJvsTempDirs() {
  return fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('jvs-compiled-env-'))
}

describe('verify-compiled-env-policy.mjs isolation and safe diagnostics (P010A-06)', () => {
  const createdDirs: string[] = []

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop() as string
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('excludes all env and local credential files recursively while keeping source files and explicit build env intact', () => {
    const beforeTempDirs = new Set(listJvsTempDirs())
    const reportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jvs-verifier-report-'))
    createdDirs.push(reportDir)

    const reportPath = path.join(reportDir, 'observations.jsonl')
    const stubNext = `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const cwd = process.cwd()
const buildId = path.basename(cwd)

function walk(dir, rel = '') {
  const found = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next') continue
    const nextRel = rel ? rel + '/' + entry.name : entry.name
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) found.push(...walk(full, nextRel))
    else found.push(nextRel)
  }
  return found
}

const files = walk(cwd).sort()
fs.appendFileSync(${JSON.stringify(reportPath)}, JSON.stringify({
  buildId,
  files,
  envVercel: process.env.VERCEL ?? null,
  envVercelEnv: process.env.VERCEL_ENV ?? null,
  envPublicVercelEnv: process.env.NEXT_PUBLIC_VERCEL_ENV ?? null,
  envLocalSecretLoaded: Boolean(process.env.SYNTHETIC_SECRET),
}) + '\\n')

// Fail cleanly so the verifier exits without needing real Next server artifacts.
process.exit(0)
`
    const sourceDir = makeDisposableSource(stubNext)
    createdDirs.push(sourceDir)

    const envLocalBefore = fs.readFileSync(path.join(sourceDir, '.env.local'), 'utf8')
    const nestedEnvBefore = fs.readFileSync(path.join(sourceDir, 'nested/deep/.env.production.local'), 'utf8')

    const result = spawnSync(
      process.execPath,
      [VERIFIER_PATH, '--source-dir', sourceDir],
      { encoding: 'utf8' },
    )

    // Missing compiled route artefacts must still fail closed with non-zero status.
    expect(result.status).toBe(1)

    const observations = fs
      .readFileSync(reportPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as {
        buildId: string
        files: string[]
        envVercel: string | null
        envVercelEnv: string | null
        envPublicVercelEnv: string | null
        envLocalSecretLoaded: boolean
      })

    expect(observations.map((o) => o.buildId)).toEqual([
      'production',
      'preview',
      'hosted-missing-identity',
      'hosted-development',
    ])

    for (const obs of observations) {
      // Required ordinary source files must be copied.
      expect(obs.files).toContain('package.json')
      expect(obs.files).toContain('next.config.js')
      expect(obs.files).toContain('src/app/page.tsx')

      // Zero env files or credential files may be copied.
      for (const excluded of [...ENV_FILE_VARIANTS, ...CREDENTIAL_FILE_VARIANTS]) {
        expect(obs.files).not.toContain(excluded)
      }
      expect(obs.envLocalSecretLoaded).toBe(false)
    }

    const byId = Object.fromEntries(observations.map((o) => [o.buildId, o]))
    // Explicit synthetic build identities remain effective.
    expect(byId.production.envVercel).toBe('1')
    expect(byId.production.envVercelEnv).toBe('production')
    expect(byId.preview.envVercelEnv).toBe('preview')
    expect(byId['hosted-development'].envVercelEnv).toBe('development')
    // Hosted missing-identity build genuinely receives NO VERCEL_ENV.
    expect(byId['hosted-missing-identity'].envVercel).toBe('1')
    expect(byId['hosted-missing-identity'].envVercelEnv).toBeNull()
    expect(byId['hosted-missing-identity'].envPublicVercelEnv).toBe('production')

    // Original source files must remain untouched.
    expect(fs.readFileSync(path.join(sourceDir, '.env.local'), 'utf8')).toBe(envLocalBefore)
    expect(fs.readFileSync(path.join(sourceDir, 'nested/deep/.env.production.local'), 'utf8')).toBe(nestedEnvBefore)

    // Safe load_route stage diagnostics reported; no temp workspaces leaked.
    expect(result.stderr).toContain('[stage=load_route]')
    const afterTempDirs = listJvsTempDirs().filter((name) => !beforeTempDirs.has(name))
    expect(afterTempDirs).toEqual([])
  })

  it('redacts raw subprocess stdout/stderr on build failure while preserving safe build, stage, exit code, and cleanup', () => {
    const beforeTempDirs = new Set(listJvsTempDirs())
    const sensitiveStdout = 'SENSITIVE_STDOUT_MARKER_A1B2C3_postgresql://user:pass@prod/db'
    const sensitiveStderr = 'SENSITIVE_STDERR_MARKER_X9Y8Z7_api_key=super-secret'

    const stubNext = `#!/usr/bin/env node
console.log(${JSON.stringify(sensitiveStdout)})
console.error(${JSON.stringify(sensitiveStderr)})
process.exit(42)
`
    const sourceDir = makeDisposableSource(stubNext)
    createdDirs.push(sourceDir)

    const result = spawnSync(
      process.execPath,
      [VERIFIER_PATH, '--source-dir', sourceDir],
      { encoding: 'utf8' },
    )

    expect(result.status).toBe(1)
    const combined = `${result.stdout}\n${result.stderr}`

    // Sensitive markers from both stdout and stderr must NEVER appear.
    expect(combined).not.toContain('SENSITIVE_STDOUT_MARKER_A1B2C3')
    expect(combined).not.toContain('SENSITIVE_STDERR_MARKER_X9Y8Z7')
    expect(combined).not.toContain('super-secret')
    expect(combined).not.toContain('SECRET_ENV_VALUE')

    // Safe diagnostics (build identity, stage, exit code) MUST appear for all four builds.
    for (const buildId of ['production', 'preview', 'hosted-missing-identity', 'hosted-development']) {
      expect(combined).toContain(`${buildId} [stage=build]: subprocess failed (exitCode=42)`)
    }

    // Temp workspace must be removed even after failures.
    const afterTempDirs = listJvsTempDirs().filter((name) => !beforeTempDirs.has(name))
    expect(afterTempDirs).toEqual([])
  })
})
