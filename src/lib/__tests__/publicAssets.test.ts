/**
 * @jest-environment node
 */
import fs from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(__dirname, '../../..')
const PUBLIC_DIR = path.join(REPO_ROOT, 'public')
const SRC_DIR = path.join(REPO_ROOT, 'src')

const RECOVERED_PRODUCTION_ASSETS = [
  'images/chanukah/animals.png',
  'images/chanukah/dreidel-art.png',
  'images/chanukah/dreidels-decorative.png',
  'images/chanukah/gelt.png',
  'images/chanukah/hanukkiah.png',
  'images/chanukah/hero-scene.png',
  'images/chanukah/latkes.png',
  'images/chanukah/music.png',
  'images/chanukah/sufganiyot.png',
  'images/history/bet-teva.png',
  'images/history/dining-room.png',
  'images/history/jewish-vegetarian-magazine.png',
  'images/history/philip-pick.png',
  'images/venue-hire/BoardRoom.png',
  'images/venue-hire/GardenGroupofPeople.png',
  'images/venue-hire/GardenPlants.png',
  'images/venue-hire/HallConferenceSetup.png',
  'images/venue-hire/HallEmpty.png',
  'images/venue-hire/HallPartyTables.png',
  'images/venue-hire/HallYogaSetup.png',
  'images/venue-hire/HallwithTablesandChairs.png',
  'images/venue-hire/InsideMarqueeinGarden.png',
  'images/venue-hire/Kitchen1.png',
  'images/venue-hire/Kitchen2.png',
  'images/venue-hire/Kitchen3.png',
  'images/venue-hire/Kitchen4.png',
  'images/venue-hire/OutsideMarqueeinGarden.png',
  'jvs-logo.png',
  'transparent_logo.png',
]

/**
 * Checks that every path segment exists with exact filename casing,
 * even on case-insensitive filesystems such as macOS APFS.
 */
function existsExactCase(baseDir: string, relativePath: string): boolean {
  const segments = relativePath.split('/').filter(Boolean)
  let current = baseDir
  for (const segment of segments) {
    if (!fs.existsSync(current)) return false
    const entries = fs.readdirSync(current)
    if (!entries.includes(segment)) return false
    current = path.join(current, segment)
  }
  return fs.statSync(current).isFile()
}

function collectSourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__' || entry.name === 'node_modules') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(full))
    } else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.(test|spec)\.(tsx?|jsx?)$/.test(entry.name)) {
      files.push(full)
    }
  }
  return files
}

function extractLocalPublicImageRefs(source: string): string[] {
  const refs: string[] = []
  const attrPattern = /\bsrc\s*=\s*["'](\/(?!\/)[^"'$?{}]+\.(?:png|jpe?g|webp|gif|svg))["']/gi
  let match: RegExpExecArray | null
  while ((match = attrPattern.exec(source)) !== null) {
    refs.push(match[1].replace(/^\/+/, ''))
  }
  return refs
}

describe('public website assets', () => {
  it('contains all 29 recovered production PNG assets with exact case', () => {
    const missing = RECOVERED_PRODUCTION_ASSETS.filter(
      (asset) => !existsExactCase(PUBLIC_DIR, asset),
    )
    expect(missing).toEqual([])
  })

  it('resolves every local static image src referenced in application code with exact case', () => {
    const missing: Array<{ file: string; asset: string }> = []
    let checkedCount = 0

    for (const file of collectSourceFiles(SRC_DIR)) {
      const content = fs.readFileSync(file, 'utf8')
      for (const asset of extractLocalPublicImageRefs(content)) {
        checkedCount += 1
        if (!existsExactCase(PUBLIC_DIR, asset)) {
          missing.push({ file: path.relative(REPO_ROOT, file), asset })
        }
      }
    }

    expect(checkedCount).toBeGreaterThanOrEqual(27)
    expect(missing).toEqual([])
  })

  it('detects filename case mismatches on case-insensitive filesystems', () => {
    expect(existsExactCase(PUBLIC_DIR, 'images/venue-hire/BoardRoom.png')).toBe(true)
    expect(existsExactCase(PUBLIC_DIR, 'images/venue-hire/boardroom.png')).toBe(false)
  })
})
