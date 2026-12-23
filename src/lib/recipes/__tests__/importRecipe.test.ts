/**
 * @jest-environment node
 */
import { lookup } from 'node:dns/promises'
import {
  htmlToRecipeText,
  importRecipe,
  isBlockedIp,
  loadRecipeText,
  parseModelRecipe,
  parseRecipeUrl,
  parseStructuredRecipe,
  recipeJsonSchema,
  toSanityRecipeDraft,
  verifySanityEditor,
} from '../importRecipe'

jest.mock('node:dns/promises', () => ({
  lookup: jest.fn(),
}))

const lookupMock = lookup as jest.MockedFunction<typeof lookup>

const latkesExtraction = {
  title: '  Vegan Chanukah latkes ',
  ingredients: [
    '2 kg Maris Piper or King Edward potatoes',
    '   ',
    '2 medium onions (300–400 g in total)',
    '120 g plain flour',
  ],
  instructions: ['Grate the potatoes and onions', 'Fry in batches for 4–8 minutes'],
  servings: null,
  preparationTime: 25,
  cookTime: 8,
  difficulty: 'Easy',
  categories: ['Chanukah', 'chanukah', 'Latkes'],
  tags: ['vegan', 'latkes'],
  intro: ['Makes approximately 30 medium latkes'],
}

describe('recipe import parsing', () => {
  beforeEach(() => {
    lookupMock.mockReset()
  })

  it('declares a strict schema that requires every field', () => {
    const schema = recipeJsonSchema()
    expect(schema.additionalProperties).toBe(false)
    expect(schema.required).toEqual(Object.keys(schema.properties))
  })

  it('turns a latkes extraction into a Sanity recipe draft', () => {
    const draft = toSanityRecipeDraft(latkesExtraction, 'image-abc123-1200x800-png')

    expect(draft.title).toBe('Vegan Chanukah latkes')
    expect(draft.ingredients).toEqual([
      '2 kg Maris Piper or King Edward potatoes',
      '2 medium onions (300–400 g in total)',
      '120 g plain flour',
    ])
    expect(draft.instructions).toEqual([
      'Grate the potatoes and onions',
      'Fry in batches for 4–8 minutes',
    ])
    expect(draft.servings).toBeUndefined()
    expect(draft.preparationTime).toBe(25)
    expect(draft.cookTime).toBe(8)
    expect(draft.difficulty).toBe('easy')
    expect(draft.categories).toEqual(['Chanukah', 'Latkes'])
    expect(draft.tags).toEqual(['vegan', 'latkes'])
    expect(draft.featuredImage).toEqual({
      _type: 'image',
      asset: { _type: 'reference', _ref: 'image-abc123-1200x800-png' },
    })
    expect(draft.content).toHaveLength(1)
    expect(draft.content?.[0]).toMatchObject({
      _type: 'block',
      style: 'normal',
      markDefs: [],
      children: [
        {
          _type: 'span',
          text: 'Makes approximately 30 medium latkes',
          marks: [],
        },
      ],
    })
    expect(draft.content?.[0]._key).toEqual(expect.any(String))
    expect(draft.content?.[0].children[0]._key).toEqual(expect.any(String))
    expect(draft).not.toHaveProperty('intro')
  })

  it('rejects an extraction that has no ingredients or instructions', () => {
    expect(() =>
      toSanityRecipeDraft({
        ...latkesExtraction,
        ingredients: ['  '],
      }),
    ).toThrow(/ingredient/i)
  })

  it('rejects an image id that is not a Sanity image asset', () => {
    expect(() => toSanityRecipeDraft(latkesExtraction, 'https://evil.example/image.png')).toThrow(
      /image/i,
    )
  })

  it('moves a dip out of the main method', () => {
    const draft = toSanityRecipeDraft({
      ...latkesExtraction,
      instructions: [
        'Grate the potatoes and onions.',
        'Fry until golden.',
        'Vegan sour cream',
        '500 g Alpro Greek Style Plain yoghurt',
        '4 tsp freshly squeezed lemon juice',
        '½ tsp fine salt',
        'Mix the yoghurt, lemon juice and salt together.',
        'Refrigerate for 20–30 minutes before serving.',
        'Serve the hot latkes with chilled vegan sour cream.',
        'Chanukah sameach!',
      ],
    })
    expect(draft.instructions).toEqual([
      'Grate the potatoes and onions.',
      'Fry until golden.',
      'Serve the hot latkes with chilled vegan sour cream.',
    ])
    expect(draft.content?.map((block) => block.children[0].text)).toContain('Chanukah sameach!')
    expect(draft.components).toEqual([
      expect.objectContaining({
        _type: 'recipeComponent',
        title: 'Vegan sour cream',
        ingredients: [
          '500 g Alpro Greek Style Plain yoghurt',
          '4 tsp freshly squeezed lemon juice',
          '½ tsp fine salt',
        ],
        instructions: [
          'Mix the yoghurt, lemon juice and salt together.',
          'Refrigerate for 20–30 minutes before serving.',
        ],
      }),
    ])
  })

  it('drops a difficulty the schema does not allow', () => {
    const draft = toSanityRecipeDraft({ ...latkesExtraction, difficulty: 'expert' })
    expect(draft.difficulty).toBeUndefined()
  })

  it('parses model JSON and rejects an empty title', () => {
    const parsed = parseModelRecipe(JSON.stringify(latkesExtraction))
    expect(parsed.title).toContain('latkes')
    expect(() => parseModelRecipe(JSON.stringify({ ...latkesExtraction, title: '  ' }))).toThrow(
      /title/i,
    )
  })

  describe('P005-03 Studio validator boundary contract', () => {
    const makeList = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}`)
    const makeIngredientLines = (count: number) =>
      Array.from({ length: count }, (_, i) => `${i + 1} g ingredient ${i + 1}`)

    it('accepts a 200-char accompaniment title and rejects a 201-char accompaniment title', () => {
      const ok = toSanityRecipeDraft({
        ...latkesExtraction,
        components: [
          {
            title: 'A'.repeat(200),
            ingredients: ['1 tsp salt'],
            instructions: [],
          },
        ],
      })
      expect(ok.components?.[0].title).toHaveLength(200)
      expect(ok.components?.[0].instructions).toEqual([])

      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: [
            {
              title: 'A'.repeat(201),
              ingredients: ['1 tsp salt'],
              instructions: [],
            },
          ],
        }),
      ).toThrow(/200 characters/i)
    })

    it('accepts 40 and rejects 41 accompaniment ingredients from direct model output', () => {
      const ok = toSanityRecipeDraft({
        ...latkesExtraction,
        components: [
          {
            title: 'Herb sauce',
            ingredients: makeIngredientLines(40),
            instructions: [],
          },
        ],
      })
      expect(ok.components?.[0].ingredients).toHaveLength(40)

      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: [
            {
              title: 'Herb sauce',
              ingredients: makeIngredientLines(41),
              instructions: [],
            },
          ],
        }),
      ).toThrow(/maximum is 40/i)
    })

    it('accepts 40 and rejects 41 accompaniment ingredients extracted from structured instructions', () => {
      const okPaste = [
        'Latkes',
        'Ingredients',
        '2 kg potatoes',
        'Method',
        'Fry the latkes until crisp.',
        'Herb sauce',
        ...makeIngredientLines(40),
        'Stir well.',
      ].join('\n')
      const okParsed = parseStructuredRecipe(okPaste)
      expect(okParsed).not.toBeNull()
      const okDraft = toSanityRecipeDraft(okParsed!)
      expect(okDraft.components?.[0].ingredients).toHaveLength(40)
      expect(okDraft.components?.[0].instructions).toEqual(['Stir well.'])

      const badPaste = [
        'Latkes',
        'Ingredients',
        '2 kg potatoes',
        'Method',
        'Fry the latkes until crisp.',
        'Herb sauce',
        ...makeIngredientLines(41),
        'Stir well.',
      ].join('\n')
      const badParsed = parseStructuredRecipe(badPaste)
      expect(badParsed).not.toBeNull()
      expect(() => toSanityRecipeDraft(badParsed!)).toThrow(/maximum is 40/i)
    })

    it('accepts 40 and rejects 41 accompaniment instructions from direct model output', () => {
      const ok = toSanityRecipeDraft({
        ...latkesExtraction,
        components: [
          {
            title: 'Herb sauce',
            ingredients: ['1 tsp salt'],
            instructions: makeList(40, 'Mix step'),
          },
        ],
      })
      expect(ok.components?.[0].instructions).toHaveLength(40)

      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: [
            {
              title: 'Herb sauce',
              ingredients: ['1 tsp salt'],
              instructions: makeList(41, 'Mix step'),
            },
          ],
        }),
      ).toThrow(/maximum is 40/i)
    })

    it('accepts 40 and rejects 41 accompaniment instructions extracted from structured instructions', () => {
      const okPaste = [
        'Latkes',
        'Ingredients',
        '2 kg potatoes',
        'Method',
        'Fry the latkes until crisp.',
        'Herb sauce',
        '1 tsp salt',
        ...makeList(40, 'Mix step'),
      ].join('\n')
      const okDraft = toSanityRecipeDraft(parseStructuredRecipe(okPaste)!)
      expect(okDraft.components?.[0].instructions).toHaveLength(40)

      const badPaste = [
        'Latkes',
        'Ingredients',
        '2 kg potatoes',
        'Method',
        'Fry the latkes until crisp.',
        'Herb sauce',
        '1 tsp salt',
        ...makeList(41, 'Mix step'),
      ].join('\n')
      expect(() => toSanityRecipeDraft(parseStructuredRecipe(badPaste)!)).toThrow(/maximum is 40/i)
    })

    it('rejects oversized main recipe title, ingredients, and instructions instead of truncating', () => {
      expect(() => toSanityRecipeDraft({ ...latkesExtraction, title: 'T'.repeat(201) })).toThrow(
        /title must be 200/i,
      )
      expect(() =>
        toSanityRecipeDraft({ ...latkesExtraction, ingredients: makeList(81, 'item') }),
      ).toThrow(/maximum is 80/i)
      expect(() =>
        toSanityRecipeDraft({ ...latkesExtraction, instructions: makeList(81, 'step') }),
      ).toThrow(/maximum is 80/i)
      expect(() =>
        toSanityRecipeDraft({ ...latkesExtraction, ingredients: ['x'.repeat(501)] }),
      ).toThrow(/500 characters/i)
      expect(() =>
        toSanityRecipeDraft({ ...latkesExtraction, instructions: ['y'.repeat(1001)] }),
      ).toThrow(/1000 characters/i)
    })

    it('rejects oversized accompaniment ingredient/instruction text instead of truncating', () => {
      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: [{ title: 'Dip', ingredients: ['i'.repeat(501)], instructions: [] }],
        }),
      ).toThrow(/500 characters/i)
      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: [{ title: 'Dip', ingredients: ['1 tsp salt'], instructions: ['s'.repeat(1001)] }],
        }),
      ).toThrow(/1000 characters/i)
    })

    it('rejects oversized categories and tags instead of truncating', () => {
      expect(() =>
        toSanityRecipeDraft({ ...latkesExtraction, categories: makeList(21, 'cat') }),
      ).toThrow(/maximum is 20/i)
      expect(() =>
        toSanityRecipeDraft({ ...latkesExtraction, tags: ['t'.repeat(81)] }),
      ).toThrow(/80 characters/i)
    })

    it('preserves empty accompaniment instructions alongside valid metadata and image refs', () => {
      const draft = toSanityRecipeDraft(
        {
          ...latkesExtraction,
          components: [{ title: 'Serving garnish', ingredients: ['2 tbsp chopped parsley'], instructions: [] }],
        },
        'image-abc123-1200x800-png',
      )
      expect(draft.components?.[0]).toMatchObject({
        _type: 'recipeComponent',
        title: 'Serving garnish',
        ingredients: ['2 tbsp chopped parsley'],
        instructions: [],
      })
      expect(draft.featuredImage?.asset._ref).toBe('image-abc123-1200x800-png')
      expect(draft.categories).toEqual(['Chanukah', 'Latkes'])
      expect(draft.tags).toEqual(['vegan', 'latkes'])
      expect(draft.difficulty).toBe('easy')
      expect(draft.preparationTime).toBe(25)
      expect(draft.cookTime).toBe(8)
    })
  })

  describe('P006-02 accompaniment collision and validation integrity', () => {
    const makeIngLines = (count: number) =>
      Array.from({ length: count }, (_, i) => `${i + 1} g ingredient ${i + 1}`)
    const makeSteps = (count: number) =>
      Array.from({ length: count }, (_, i) => `Step ${i + 1}`)

    it('rejects two different structured accompaniments with the same title instead of dropping data', async () => {
      await expect(
        importRecipe({
          rawText: 'Soup\nIngredients\n1 cup beans\nMethod\nBoil soup.\nDip\n1 tsp oil\nBlend.\nDip\n1 tsp tahini\nMix.',
          allowModel: false,
        }),
      ).rejects.toMatchObject({ status: 400 })
      await expect(
        importRecipe({
          rawText: 'Soup\nIngredients\n1 cup beans\nMethod\nBoil soup.\nDip\n1 tsp oil\nBlend.\nDip\n1 tsp tahini\nMix.',
          allowModel: false,
        }),
      ).rejects.toThrow(/distinct name/i)
    })

    it('rejects matching accompaniment titles with different casing and different content', () => {
      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: [
            { title: 'Herb Dip', ingredients: ['1 tsp oil'], instructions: ['Blend.'] },
            { title: 'herb dip', ingredients: ['1 tsp tahini'], instructions: ['Mix.'] },
          ],
        }),
      ).toThrow(/distinct name/i)
    })

    it('deduplicates genuinely identical duplicate components across explicit and extracted sources', () => {
      const draft = toSanityRecipeDraft({
        ...latkesExtraction,
        instructions: [
          'Fry latkes.',
          'Dip',
          '1 tsp oil',
          'Blend.',
        ],
        components: [
          { title: 'dip', ingredients: ['1 tsp oil'], instructions: ['Blend.'] },
        ],
      })
      expect(draft.components).toHaveLength(1)
      expect(draft.components?.[0]).toMatchObject({
        title: 'Dip',
        ingredients: ['1 tsp oil'],
        instructions: ['Blend.'],
      })
    })

    it('rejects a second matching component with 41 ingredients instead of skipping it', async () => {
      await expect(
        importRecipe({
          rawText: `Soup\nIngredients\n1 cup beans\nMethod\nBoil soup.\nDip\n1 tsp oil\nBlend.\nDip\n${makeIngLines(41).join('\n')}\nMix.`,
          allowModel: false,
        }),
      ).rejects.toThrow(/maximum is 40/i)
    })

    it('rejects a second matching component with 41 instructions instead of skipping it', async () => {
      await expect(
        importRecipe({
          rawText: `Soup\nIngredients\n1 cup beans\nMethod\nBoil soup.\nDip\n1 tsp oil\nBlend.\nDip\n1 tsp oil\n${makeSteps(41).join('\n')}`,
          allowModel: false,
        }),
      ).rejects.toThrow(/maximum is 40/i)
    })

    it('rejects conflicting components across explicit model output and extracted instructions', () => {
      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          instructions: ['Fry latkes.', 'Dip', '1 tsp oil', 'Blend.'],
          components: [{ title: 'Dip', ingredients: ['1 tsp tahini'], instructions: ['Stir.'] }],
        }),
      ).toThrow(/distinct name/i)
    })

    it('rejects malformed supplied components instead of silently dropping them', () => {
      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: 'not-an-array',
        }),
      ).toThrow(/list/i)
      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: [null],
        }),
      ).toThrow(/object/i)
      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: [{ title: '', ingredients: ['1 tsp salt'], instructions: [] }],
        }),
      ).toThrow(/non-empty title/i)
      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: [{ title: 'Dip', ingredients: [], instructions: [] }],
        }),
      ).toThrow(/ingredient/i)
      expect(() =>
        toSanityRecipeDraft({
          ...latkesExtraction,
          components: [{ title: 'Dip', ingredients: [123], instructions: [] }],
        }),
      ).toThrow(/text/i)
    })

    it('keeps valid distinct accompaniments alongside serving notes and sign-offs', () => {
      const draft = toSanityRecipeDraft({
        ...latkesExtraction,
        instructions: [
          'Fry latkes.',
          'Garlic dip',
          '1 tsp oil',
          'Blend.',
          'Herb sauce',
          '2 tbsp tahini',
          'Stir.',
          'Serve immediately.',
          'Beteavon!',
        ],
      })
      expect(draft.components).toHaveLength(2)
      expect(draft.components?.map((c) => c.title)).toEqual(['Garlic dip', 'Herb sauce'])
      expect(draft.instructions).toEqual(['Fry latkes.', 'Serve immediately.'])
      expect(draft.content?.map((b) => b.children[0].text)).toContain('Beteavon!')
    })
  })
})

describe('recipe page loading', () => {
  beforeEach(() => {
    lookupMock.mockReset()
    lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never)
  })

  it('blocks private and link-local addresses', () => {
    expect(isBlockedIp('127.0.0.1')).toBe(true)
    expect(isBlockedIp('10.1.2.3')).toBe(true)
    expect(isBlockedIp('192.168.0.5')).toBe(true)
    expect(isBlockedIp('172.16.0.1')).toBe(true)
    expect(isBlockedIp('169.254.169.254')).toBe(true)
    expect(isBlockedIp('::1')).toBe(true)
    expect(isBlockedIp('fe80::1')).toBe(true)
    expect(isBlockedIp('93.184.216.34')).toBe(false)
  })

  it('rejects non-public recipe URLs before any fetch', () => {
    expect(() => parseRecipeUrl('http://example.com/recipe')).toThrow(/https/i)
    expect(() => parseRecipeUrl('https://localhost/recipe')).toThrow(/host/i)
    expect(() => parseRecipeUrl('https://169.254.169.254/latest/meta-data')).toThrow(/address/i)
    expect(() => parseRecipeUrl('file:///etc/passwd')).toThrow(/https/i)
  })

  it('uses pasted text without fetching when no URL is present', async () => {
    const fetchImpl = jest.fn()
    const text = await loadRecipeText(
      { rawText: 'Vegan Chanukah latkes\nIngredients\n2 kg potatoes' },
      fetchImpl,
    )
    expect(text).toContain('Vegan Chanukah latkes')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('fetches a public recipe page and strips scripts', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      new Response(
        '<html><body><script>alert(1)</script><article><h1>Latkes</h1><p>2 kg potatoes</p></article></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } },
      ),
    )
    const text = await loadRecipeText({ url: 'https://example.com/latkes' }, fetchImpl)
    expect(text).toContain('Latkes')
    expect(text).toContain('2 kg potatoes')
    expect(text).not.toContain('alert')
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://example.com/latkes',
      expect.objectContaining({ redirect: 'manual' }),
    )
  })

  it('refuses a page whose DNS points at a private address', async () => {
    lookupMock.mockResolvedValue([{ address: '10.0.0.8', family: 4 }] as never)
    await expect(loadRecipeText({ url: 'https://example.com/latkes' }, jest.fn())).rejects.toThrow(
      /address/i,
    )
  })

  it('does not follow a redirect onto a private host', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'https://169.254.169.254/latest/meta-data' },
      }),
    )
    await expect(loadRecipeText({ url: 'https://example.com/latkes' }, fetchImpl)).rejects.toThrow(
      /address/i,
    )
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})

const latkesPaste = `Vegan Chanukah latkes
Makes approximately 30 medium latkes
Preparation time: 25 minutes
Cooking time: 4-8 minutes per batch
Ingredients
2 kg Maris Piper or King Edward potatoes
2 medium onions (300-400 g in total)
120 g plain flour
30 g cornflour (cornstarch)
Method
1. Grate the potatoes and onions, then squeeze out the liquid.
2. Mix with the flour and cornflour.
3. Fry spoonfuls in oil for 4-8 minutes per batch until golden.`

describe('parseStructuredRecipe', () => {
  it('reads a headed latkes paste without a model', () => {
    const parsed = parseStructuredRecipe(latkesPaste)
    expect(parsed).toMatchObject({
      title: 'Vegan Chanukah latkes',
      preparationTime: 25,
      cookTime: 8,
      servings: null,
      ingredients: [
        '2 kg Maris Piper or King Edward potatoes',
        '2 medium onions (300-400 g in total)',
        '120 g plain flour',
        '30 g cornflour (cornstarch)',
      ],
      instructions: [
        'Grate the potatoes and onions, then squeeze out the liquid.',
        'Mix with the flour and cornflour.',
        'Fry spoonfuls in oil for 4-8 minutes per batch until golden.',
      ],
      intro: ['Makes approximately 30 medium latkes'],
    })
  })

  it('reads servings and an Instructions heading', () => {
    const parsed = parseStructuredRecipe(`Soup
Serves 6
Preparation time: 1 hour 15 minutes
Ingredients
- 2 onions
Instructions
- Simmer until soft.`)
    expect(parsed).toMatchObject({
      title: 'Soup',
      servings: 6,
      preparationTime: 75,
      ingredients: ['2 onions'],
      instructions: ['Simmer until soft.'],
    })
  })

  it('returns null when the paste has no method heading', () => {
    expect(parseStructuredRecipe('Latkes\nIngredients\n2 kg potatoes')).toBeNull()
  })
})

describe('importRecipe', () => {
  const originalKey = process.env.OPENAI_API_KEY

  afterEach(() => {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = originalKey
  })

  it('creates a draft from a headed paste when the model has no credits', async () => {
    delete process.env.OPENAI_API_KEY
    const draft = await importRecipe({
      rawText: latkesPaste,
      imageId: 'image-abc123-1200x800-png',
    })
    expect(draft.title).toBe('Vegan Chanukah latkes')
    expect(draft.preparationTime).toBe(25)
    expect(draft.cookTime).toBe(8)
    expect(draft.servings).toBeUndefined()
    expect(draft.ingredients).toHaveLength(4)
    expect(draft.instructions).toHaveLength(3)
    expect(draft.featuredImage?.asset._ref).toBe('image-abc123-1200x800-png')
    expect(draft.content?.[0].children[0].text).toBe('Makes approximately 30 medium latkes')
  })

  it('refuses free-form text when the model is not allowed', async () => {
    delete process.env.OPENAI_API_KEY
    await expect(importRecipe({ rawText: 'A paragraph about latkes with no headings.' })).rejects.toThrow(
      /Ingredients and Method/i,
    )
  })
})

describe('htmlToRecipeText', () => {
  it('removes script and style contents', () => {
    const text = htmlToRecipeText(
      '<style>.x{color:red}</style><script>secret()</script><p>Grate the potatoes</p>',
    )
    expect(text).toContain('Grate the potatoes')
    expect(text).not.toContain('secret')
    expect(text).not.toContain('color:red')
  })
})

describe('verifySanityEditor', () => {
  const env = { SANITY_PROJECT_ID: 'lyq4b3pa', SANITY_DATASET: 'production' }
  const originalServerToken = process.env.SANITY_API_TOKEN

  afterEach(() => {
    if (originalServerToken === undefined) delete process.env.SANITY_API_TOKEN
    else process.env.SANITY_API_TOKEN = originalServerToken
  })

  it('accepts an authenticated user with dataset-wide create ACL using only the caller token', async () => {
    process.env.SANITY_API_TOKEN = 'privileged-server-token-must-not-be-used'
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'g-user-1' }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            { filter: '_id in path("**")', permissions: ['read', 'update', 'create', 'history'] },
          ]),
          { status: 200 },
        ),
      )

    await expect(
      verifySanityEditor('caller-studio-session-token', fetchImpl, env),
    ).resolves.toBeUndefined()
    expect(fetchImpl.mock.calls[0][0]).toBe('https://api.sanity.io/v2021-06-07/users/me')
    expect(fetchImpl.mock.calls[1][0]).toBe(
      'https://api.sanity.io/v2021-10-04/projects/lyq4b3pa/datasets/production/acl',
    )
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe(
      'Bearer caller-studio-session-token',
    )
    expect(fetchImpl.mock.calls[1][1].headers.Authorization).toBe(
      'Bearer caller-studio-session-token',
    )
  })

  it('accepts drafts-only contributor, observed drafts/versions, and recipe-scoped create ACLs', async () => {
    for (const filter of [
      '_id in path("drafts.**")',
      '(_id in path("**")) && (_id in path("drafts.**") || _id in path("versions.**"))',
      '_type == "recipe"',
      '_type == "recipe" && _id in path("drafts.**")',
      "_type == 'recipe' && _id in path('drafts.**')",
    ]) {
      const fetchImpl = jest
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'g-user-1' }), { status: 200 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify([{ filter, permissions: ['read', 'create'] }]), {
            status: 200,
          }),
        )
      await expect(
        verifySanityEditor('caller-studio-session-token', fetchImpl, env),
      ).resolves.toBeUndefined()
    }
  })

  it('rejects authenticated read-only viewers and users lacking recipe-draft create capability', async () => {
    const deniedAcls = [
      [{ filter: '_id in path("**")', permissions: ['read', 'history'] }],
      [{ filter: '_id in path("**")', permissions: ['read', 'update'] }],
      [{ filter: '_id in path("versions.**")', permissions: ['create'] }],
      [{ filter: '_type == "article"', permissions: ['read', 'update', 'create'] }],
      [{ filter: '_type != "recipe"', permissions: ['create'] }],
      [],
    ]
    for (const acl of deniedAcls) {
      const fetchImpl = jest
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'g-viewer-1' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(acl), { status: 200 }))

      await expect(
        verifySanityEditor('caller-viewer-session-token', fetchImpl, env),
      ).rejects.toMatchObject({ status: 403 })
    }
  })

  it('rejects invalid or missing tokens before making network calls', async () => {
    const fetchImpl = jest.fn()
    await expect(verifySanityEditor('', fetchImpl, env)).rejects.toMatchObject({ status: 401 })
    await expect(verifySanityEditor('short', fetchImpl, env)).rejects.toMatchObject({ status: 401 })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects when /users/me rejects the session without leaking the token', async () => {
    const secret = 'super-secret-studio-token-123456'
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))

    await expect(verifySanityEditor(secret, fetchImpl, env)).rejects.toMatchObject({ status: 401 })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    try {
      await verifySanityEditor(secret, jest.fn().mockResolvedValueOnce(new Response('', { status: 401 })), env)
    } catch (error) {
      expect((error as Error).message).not.toContain(secret)
    }
  })

  it('fails closed when identity or ACL verification fails or returns malformed data', async () => {
    const missingId = jest
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }))
    await expect(
      verifySanityEditor('caller-studio-session-token', missingId, env),
    ).rejects.toMatchObject({ status: 502 })

    const meDown = jest.fn().mockRejectedValueOnce(new Error('network down'))
    await expect(
      verifySanityEditor('caller-studio-session-token', meDown, env),
    ).rejects.toMatchObject({ status: 502 })

    const aclDown = jest
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'g-user-1' }), { status: 200 }))
      .mockRejectedValueOnce(new Error('network down'))
    await expect(
      verifySanityEditor('caller-studio-session-token', aclDown, env),
    ).rejects.toMatchObject({ status: 502 })

    const malformedAcl = jest
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'g-user-1' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ not: 'an array' }), { status: 200 }))
    await expect(
      verifySanityEditor('caller-studio-session-token', malformedAcl, env),
    ).rejects.toMatchObject({ status: 502 })

    const aclUnauthorized = jest
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'g-user-1' }), { status: 200 }))
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))
    await expect(
      verifySanityEditor('caller-studio-session-token', aclUnauthorized, env),
    ).rejects.toMatchObject({ status: 401 })

    const aclForbidden = jest
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'g-user-1' }), { status: 200 }))
      .mockResolvedValueOnce(new Response('forbidden', { status: 403 }))
    await expect(
      verifySanityEditor('caller-studio-session-token', aclForbidden, env),
    ).rejects.toMatchObject({ status: 403 })
  })
})
