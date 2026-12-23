/**
 * @jest-environment node
 */
jest.mock('@vercel/postgres', () => ({
  db: { connect: jest.fn() },
  sql: jest.fn(),
}))

import { db, sql } from '@vercel/postgres'
import { readRecipeRating, writeRecipeRating } from '../ratingStore'

const connect = db.connect as jest.Mock
const sqlMock = sql as unknown as jest.Mock

function statementText(strings: TemplateStringsArray): string {
  return strings.join(' ')
}

describe('recipe rating store', () => {
  const clientSql = jest.fn()
  const release = jest.fn()

  beforeEach(() => {
    clientSql.mockReset()
    release.mockReset()
    connect.mockReset()
    sqlMock.mockReset()
    connect.mockResolvedValue({ sql: clientSql, release })
  })

  it('reads the aggregate for one recipe and this voter', async () => {
    sqlMock.mockResolvedValue({
      rows: [{ count: 2, average: 3.5, mine: 2 }],
    })

    await expect(readRecipeRating('recipe-1', 'voter-key')).resolves.toEqual({
      average: 3.5,
      count: 2,
      mine: 2,
    })

    const text = statementText(sqlMock.mock.calls[0][0])
    expect(text).toContain('FROM recipe_ratings')
    expect(text).toContain('COUNT(*)')
    expect(text).toContain('AVG(rating)')
    expect(sqlMock.mock.calls[0].slice(1)).toEqual(['voter-key', 'recipe-1'])
  })

  it('returns an empty result when nobody has rated the recipe', async () => {
    sqlMock.mockResolvedValue({
      rows: [{ count: 0, average: null, mine: null }],
    })

    await expect(readRecipeRating('recipe-1', null)).resolves.toEqual({
      average: null,
      count: 0,
      mine: null,
    })
  })

  it('upserts on the recipe and voter, then reads the aggregate including that write', async () => {
    clientSql.mockImplementation(async (strings: TemplateStringsArray) => {
      const text = statementText(strings)
      if (text.includes('SELECT')) {
        return { rows: [{ count: 2, average: 3.5, mine: 2 }] }
      }
      return { rows: [] }
    })

    await expect(writeRecipeRating('recipe-1', 'voter-key', 2)).resolves.toEqual({
      average: 3.5,
      count: 2,
      mine: 2,
    })

    const texts = clientSql.mock.calls.map((call) => statementText(call[0]))
    expect(texts[0]).toContain('BEGIN')
    expect(texts[1]).toContain('INSERT INTO recipe_ratings')
    expect(texts[1]).toContain('ON CONFLICT (recipe_id, voter_key)')
    expect(texts[1]).toContain('DO UPDATE SET rating')
    expect(texts[2]).toContain('SELECT')
    expect(texts[2]).toContain('FROM recipe_ratings')
    expect(texts[3]).toContain('COMMIT')
    expect(clientSql.mock.calls[1].slice(1)).toEqual(['recipe-1', 'voter-key', 2])
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('rolls the write back when the following read fails', async () => {
    clientSql.mockImplementation(async (strings: TemplateStringsArray) => {
      const text = statementText(strings)
      if (text.includes('SELECT')) throw new Error('read failed')
      return { rows: [] }
    })

    await expect(writeRecipeRating('recipe-1', 'voter-key', 4)).rejects.toThrow('read failed')
    const texts = clientSql.mock.calls.map((call) => statementText(call[0]))
    expect(texts.some((text) => text.includes('ROLLBACK'))).toBe(true)
    expect(texts.some((text) => text.includes('COMMIT'))).toBe(false)
    expect(release).toHaveBeenCalledTimes(1)
  })
})
