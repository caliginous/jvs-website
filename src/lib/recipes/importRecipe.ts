import { lookup } from 'node:dns/promises'
import OpenAI from 'openai'
import { isOpenAiAllowed } from '@/lib/envPolicy'

const MAX_PASTED_CHARS = 20_000
const MAX_PAGE_CHARS = 500_000
const MAX_REDIRECTS = 3

export const IMPORTER_LIMITS = {
  titleMaxLength: 200,
  ingredientsMin: 1,
  ingredientsMax: 80,
  ingredientMaxLength: 500,
  instructionsMin: 1,
  instructionsMax: 80,
  instructionMaxLength: 1000,
  componentTitleMaxLength: 200,
  componentIngredientsMin: 1,
  componentIngredientsMax: 40,
  componentIngredientMaxLength: 500,
  componentInstructionsMin: 0,
  componentInstructionsMax: 40,
  componentInstructionMaxLength: 1000,
  categoriesMax: 20,
  tagsMax: 20,
  taxonomyMaxLength: 80,
} as const

export class RecipeImportError extends Error {
  status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'RecipeImportError'
    this.status = status
  }
}

export type RawExtractedRecipe = {
  title?: unknown
  ingredients?: unknown
  instructions?: unknown
  servings?: unknown
  preparationTime?: unknown
  cookTime?: unknown
  difficulty?: unknown
  categories?: unknown
  tags?: unknown
  intro?: unknown
  components?: unknown
}

export type RecipeComponent = {
  _type: 'recipeComponent'
  _key: string
  title: string
  ingredients: string[]
  instructions: string[]
}

type PortableTextBlock = {
  _type: 'block'
  _key: string
  style: 'normal'
  markDefs: []
  children: Array<{
    _type: 'span'
    _key: string
    text: string
    marks: []
  }>
}

export type SanityRecipeDraft = {
  title: string
  ingredients: string[]
  instructions: string[]
  servings?: number
  preparationTime?: number
  cookTime?: number
  difficulty?: 'easy' | 'medium' | 'hard'
  categories?: string[]
  tags?: string[]
  content?: PortableTextBlock[]
  featuredImage?: {
    _type: 'image'
    asset: { _type: 'reference'; _ref: string }
  }
  components?: RecipeComponent[]
}

type SanityEnv = {
  SANITY_PROJECT_ID?: string
  SANITY_DATASET?: string
}

const IMAGE_ASSET_ID = /^image-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/
const BLOCKED_HOSTS = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata.google.com',
])

const SYSTEM_PROMPT = `You convert one recipe into the provided schema.
Use only facts present in the source. Do not invent ingredients, times, or steps.
title is the recipe name.
ingredients is one string per ingredient, with quantities kept.
instructions is one string per step, in order, without step numbers.
servings is how many people the recipe serves, or null when the source only gives a yield such as "makes 30 latkes".
preparationTime and cookTime are whole minutes. For a range, use the upper value. Use null when the source does not give a time.
difficulty is easy, medium, or hard, or null when it is not stated.
categories and tags are short labels grounded in the source, such as the holiday or dish.
intro holds yield lines, serving notes, or headnotes that are not ingredients or steps. Use an empty array when there are none.
components is for a separate accompaniment such as a dip, sauce, relish, or side recipe. Put that recipe's own ingredients and steps there. Do not put those ingredients or steps in the main ingredients or instructions. A heading such as "Vegan sour cream" followed by its own quantities is a component, not a step. Use an empty array when the source is a single recipe.
instructions are actions only. Do not turn a section label into a step.`

export function recipeJsonSchema() {
  const properties = {
    title: { type: 'string' },
    ingredients: { type: 'array', items: { type: 'string' } },
    instructions: { type: 'array', items: { type: 'string' } },
    servings: { type: ['integer', 'null'] },
    preparationTime: { type: ['integer', 'null'] },
    cookTime: { type: ['integer', 'null'] },
    difficulty: {
      anyOf: [{ type: 'string', enum: ['easy', 'medium', 'hard'] }, { type: 'null' }],
    },
    categories: { type: 'array', items: { type: 'string' } },
    tags: { type: 'array', items: { type: 'string' } },
    intro: { type: 'array', items: { type: 'string' } },
    components: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'ingredients', 'instructions'],
        properties: {
          title: { type: 'string' },
          ingredients: { type: 'array', items: { type: 'string' } },
          instructions: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  }

  return {
    type: 'object',
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  }
}

export function isBlockedIp(address: string): boolean {
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, '')
  const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return isBlockedIp(mapped[1])

  if (normalized.includes(':')) {
    return (
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd')
    )
  }

  const parts = normalized.split('.').map((part) => Number(part))
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true
  }

  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && (b === 168 || b === 0)) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true
  if (a >= 224) return true
  return false
}

export function parseRecipeUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new RecipeImportError('Recipe URL is not valid', 400)
  }

  if (url.protocol !== 'https:') {
    throw new RecipeImportError('Recipe URL must use https', 400)
  }
  if (url.username || url.password) {
    throw new RecipeImportError('Recipe URL must not include credentials', 400)
  }
  if (url.port && url.port !== '443') {
    throw new RecipeImportError('Recipe URL must use the default https port', 400)
  }

  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!host || BLOCKED_HOSTS.has(host) || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new RecipeImportError('Recipe URL host is not allowed', 400)
  }
  if (isIpAddress(host) && isBlockedIp(host)) {
    throw new RecipeImportError('Recipe URL address is not allowed', 400)
  }
  return url
}

export function htmlToRecipeText(html: string): string {
  const withoutEmbedded = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')

  const text = withoutEmbedded
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|ul|ol)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")

  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_PASTED_CHARS)
}

export function parseModelRecipe(content: string | null | undefined): RawExtractedRecipe {
  let parsed: unknown
  try {
    parsed = JSON.parse(content || '')
  } catch {
    throw new RecipeImportError('Recipe parser returned invalid JSON', 502)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RecipeImportError('Recipe parser returned an unexpected result', 502)
  }

  const recipe = parsed as RawExtractedRecipe
  const title = typeof recipe.title === 'string' ? recipe.title.trim() : ''
  if (!title) throw new RecipeImportError('Recipe title is missing', 400)
  return recipe
}

export function toSanityRecipeDraft(input: RawExtractedRecipe, imageId?: string): SanityRecipeDraft {
  const rawTitle = typeof input.title === 'string' ? input.title.trim() : ''
  if (!rawTitle) throw new RecipeImportError('Recipe title is missing', 400)
  if (rawTitle.length > IMPORTER_LIMITS.titleMaxLength) {
    throw new RecipeImportError(
      `Recipe title must be ${IMPORTER_LIMITS.titleMaxLength} characters or fewer`,
      400,
    )
  }

  const ingredients = normalizeRequiredLines(input.ingredients, {
    label: 'ingredient',
    pluralLabel: 'ingredients',
    min: IMPORTER_LIMITS.ingredientsMin,
    max: IMPORTER_LIMITS.ingredientsMax,
    maxLength: IMPORTER_LIMITS.ingredientMaxLength,
  })

  const rawInstructionLines = normalizeRawTextLines(input.instructions)
  const split = splitAccompaniments(rawInstructionLines)
  const instructions = validateLineList(split.instructions, {
    label: 'instruction',
    pluralLabel: 'instructions',
    min: IMPORTER_LIMITS.instructionsMin,
    max: IMPORTER_LIMITS.instructionsMax,
    maxLength: IMPORTER_LIMITS.instructionMaxLength,
    emptyMessage: 'Add at least one instruction',
  })

  const draft: SanityRecipeDraft = {
    title: rawTitle,
    ingredients,
    instructions,
  }

  const components = mergeComponents(normalizeComponents(input.components), split.components)
  if (components.length > 0) draft.components = components

  const servings = positiveInteger(input.servings)
  if (servings !== undefined) draft.servings = servings

  const preparationTime = nonNegativeInteger(input.preparationTime)
  if (preparationTime !== undefined) draft.preparationTime = preparationTime

  const cookTime = nonNegativeInteger(input.cookTime)
  if (cookTime !== undefined) draft.cookTime = cookTime

  const level = difficultyLevel(input.difficulty)
  if (level) draft.difficulty = level

  const categories = validateLineList(dedupe(normalizeRawTextLines(input.categories)), {
    label: 'category',
    pluralLabel: 'categories',
    min: 0,
    max: IMPORTER_LIMITS.categoriesMax,
    maxLength: IMPORTER_LIMITS.taxonomyMaxLength,
  })
  if (categories.length > 0) draft.categories = categories

  const tags = validateLineList(dedupe(normalizeRawTextLines(input.tags)), {
    label: 'tag',
    pluralLabel: 'tags',
    min: 0,
    max: IMPORTER_LIMITS.tagsMax,
    maxLength: IMPORTER_LIMITS.taxonomyMaxLength,
  })
  if (tags.length > 0) draft.tags = tags

  const intro = [...cleanStrings(input.intro, 8, 1000), ...split.signOffs]
  if (intro.length > 0) draft.content = intro.map(paragraphBlock)

  if (imageId) {
    if (!IMAGE_ASSET_ID.test(imageId)) {
      throw new RecipeImportError('Featured image is not a Sanity image', 400)
    }
    draft.featuredImage = {
      _type: 'image',
      asset: { _type: 'reference', _ref: imageId },
    }
  }

  return draft
}

export async function loadRecipeText(
  input: { url?: string; rawText?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const pasted = (input.rawText ?? '').trim()
  if (pasted.length > MAX_PASTED_CHARS) {
    throw new RecipeImportError('Pasted recipe text is too long', 400)
  }

  const url = input.url?.trim()
  if (!url) {
    if (!pasted) throw new RecipeImportError('Please provide a URL or paste raw text', 400)
    return pasted
  }

  let current = parseRecipeUrl(url)
  await assertPublicDns(current.hostname)

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetchImpl(current.toString(), {
      redirect: 'manual',
      headers: {
        accept: 'text/html, text/plain;q=0.9',
        'user-agent': 'JVSRecipeImporter/1.0',
      },
      signal: AbortSignal.timeout(8000),
    })

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) throw new RecipeImportError('Recipe page redirected without a location', 400)
      if (hop === MAX_REDIRECTS) throw new RecipeImportError('Recipe page redirected too many times', 400)
      current = parseRecipeUrl(new URL(location, current).toString())
      await assertPublicDns(current.hostname)
      continue
    }

    if (!response.ok) {
      throw new RecipeImportError(`Recipe page returned ${response.status}`, 400)
    }

    const contentType = response.headers.get('content-type') || ''
    if (contentType && !/text\/html|text\/plain|application\/xhtml\+xml/i.test(contentType)) {
      throw new RecipeImportError('Recipe URL did not return text', 400)
    }

    const declaredLength = Number(response.headers.get('content-length') || 0)
    if (declaredLength > MAX_PAGE_CHARS) {
      throw new RecipeImportError('Recipe page is too large', 400)
    }

    const html = await response.text()
    if (html.length > MAX_PAGE_CHARS) {
      throw new RecipeImportError('Recipe page is too large', 400)
    }

    const pageText = htmlToRecipeText(html)
    if (!pageText) throw new RecipeImportError('Recipe page did not include any text', 400)
    if (!pasted) return pageText
    return `Pasted recipe:\n${pasted}\n\nPage text:\n${pageText}`.slice(0, MAX_PASTED_CHARS + 4000)
  }

  throw new RecipeImportError('Recipe page redirected too many times', 400)
}

type SanityAclEntry = {
  filter?: unknown
  permissions?: unknown
}

function normalizeAclFilter(filter: string): string {
  return filter.replace(/\s+/g, ' ').replace(/'/g, '"').trim()
}

const ALLOWED_RECIPE_DRAFT_ACL_FILTERS = new Set([
  '_id in path("**")',
  '_id in path("drafts.**")',
  '_type == "recipe"',
  '"recipe" == _type',
  '_type == "recipe" && _id in path("drafts.**")',
  '_id in path("drafts.**") && _type == "recipe"',
  '(_type == "recipe") && (_id in path("drafts.**"))',
  '_type == "recipe" && _id in path("**")',
  '(_id in path("**")) && (_id in path("drafts.**") || _id in path("versions.**"))',
  '(_id in path("**")) && (_id in path("versions.**") || _id in path("drafts.**"))',
  '_id in path("**") && (_id in path("drafts.**") || _id in path("versions.**"))',
])

function filterCoversRecipeDrafts(rawFilter: string): boolean {
  return ALLOWED_RECIPE_DRAFT_ACL_FILTERS.has(normalizeAclFilter(rawFilter))
}

function aclGrantsRecipeDraftCreate(payload: unknown): boolean {
  if (!Array.isArray(payload)) {
    throw new RecipeImportError('Could not verify project permissions', 502)
  }
  return payload.some((entry) => {
    if (!entry || typeof entry !== 'object') return false
    const record = entry as SanityAclEntry
    if (typeof record.filter !== 'string' || !Array.isArray(record.permissions)) return false
    if (!filterCoversRecipeDrafts(record.filter)) return false
    return record.permissions.some((permission) => permission === 'create')
  })
}

export async function verifySanityEditor(
  token: string,
  fetchImpl: typeof fetch = fetch,
  env: SanityEnv = {
    SANITY_PROJECT_ID: process.env.SANITY_PROJECT_ID,
    SANITY_DATASET: process.env.SANITY_DATASET,
  },
): Promise<void> {
  if (!token || token.length < 20 || token.length > 4096) {
    throw new RecipeImportError('Sign in to Sanity and try again', 401)
  }

  const projectId = env.SANITY_PROJECT_ID
  const dataset = env.SANITY_DATASET || 'production'
  if (!projectId || !/^[a-z0-9-]+$/.test(projectId) || !/^[a-z0-9_-]+$/.test(dataset)) {
    throw new RecipeImportError('Sanity project is not configured', 500)
  }

  let me: Response
  try {
    me = await fetchImpl('https://api.sanity.io/v2021-06-07/users/me', {
      headers: { Authorization: `Bearer ${token}` },
    })
  } catch {
    throw new RecipeImportError('Could not verify the Sanity session', 502)
  }
  if (me.status === 401 || me.status === 403) {
    throw new RecipeImportError('Sanity session was rejected', 401)
  }
  if (!me.ok) throw new RecipeImportError('Could not verify the Sanity session', 502)

  const meBody = await me.json().catch(() => null)
  if (
    !meBody ||
    typeof meBody !== 'object' ||
    typeof (meBody as { id?: unknown }).id !== 'string' ||
    !(meBody as { id: string }).id.trim()
  ) {
    throw new RecipeImportError('Could not verify the Sanity session', 502)
  }

  let acl: Response
  try {
    acl = await fetchImpl(
      `https://api.sanity.io/v2021-10-04/projects/${projectId}/datasets/${dataset}/acl`,
      { headers: { Authorization: `Bearer ${token}` } },
    )
  } catch {
    throw new RecipeImportError('Could not verify project permissions', 502)
  }
  if (acl.status === 401) {
    throw new RecipeImportError('Sanity session was rejected', 401)
  }
  if (acl.status === 403) {
    throw new RecipeImportError('This Sanity account does not have permission to import recipes', 403)
  }
  if (!acl.ok) {
    throw new RecipeImportError('Could not verify project permissions', 502)
  }

  const aclBody = await acl.json().catch(() => null)
  if (!aclGrantsRecipeDraftCreate(aclBody)) {
    throw new RecipeImportError('This Sanity account does not have permission to import recipes', 403)
  }
}

export function parseStructuredRecipe(text: string): RawExtractedRecipe | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  let ingredientsIndex = -1
  let instructionsIndex = -1
  lines.forEach((line, index) => {
    const section = sectionName(line)
    if (section === 'ingredients' && ingredientsIndex === -1) ingredientsIndex = index
    if (section === 'instructions' && instructionsIndex === -1) instructionsIndex = index
  })
  if (ingredientsIndex < 0 || instructionsIndex <= ingredientsIndex) return null

  const preamble = lines.slice(0, ingredientsIndex)
  const title = preamble.find((line) => !isMetadataLine(line))
  if (!title) return null

  const intro: string[] = []
  let preparationTime: number | null = null
  let cookTime: number | null = null
  let servings: number | null = null
  let difficulty: string | null = null

  for (const line of preamble) {
    if (line === title) continue
    const prep = line.match(/^(?:preparation time|prep time|preparation|prep)\s*[:\-]\s*(.+)$/i)
    if (prep) {
      preparationTime = minutesFrom(prep[1]) ?? null
      continue
    }
    const cook = line.match(/^(?:cooking time|cook time|bake time|cooking)\s*[:\-]\s*(.+)$/i)
    if (cook) {
      cookTime = minutesFrom(cook[1]) ?? null
      continue
    }
    const serves = line.match(/^(?:serves|servings)\s*[:\-]?\s*(\d+)/i)
    if (serves) {
      servings = Number(serves[1])
      continue
    }
    const level = line.match(/^difficulty\s*[:\-]\s*(easy|medium|hard)\b/i)
    if (level) {
      difficulty = level[1].toLowerCase()
      continue
    }
    intro.push(line)
  }

  const ingredients = lines
    .slice(ingredientsIndex + 1, instructionsIndex)
    .map(stripListMarker)
    .filter((line) => line && !sectionName(line))
  const instructions = lines
    .slice(instructionsIndex + 1)
    .map(stripListMarker)
    .filter((line) => line && !sectionName(line))
  if (ingredients.length === 0 || instructions.length === 0) return null

  return {
    title,
    ingredients,
    instructions,
    servings,
    preparationTime,
    cookTime,
    difficulty,
    categories: [],
    tags: [],
    intro,
  }
}

export async function importRecipe(input: {
  url?: string
  rawText?: string
  imageId?: string
  allowModel?: boolean
}): Promise<SanityRecipeDraft> {
  const text = await loadRecipeText(input)
  const structured = parseStructuredRecipe(text)
  if (structured) return toSanityRecipeDraft(structured, input.imageId)
  if (!input.allowModel) {
    throw new RecipeImportError(
      'Paste the recipe with Ingredients and Method headings. Free-form text needs the AI parser, which is available after you sign in.',
      400,
    )
  }

  const content = await completeRecipeExtraction(text)
  return toSanityRecipeDraft(parseModelRecipe(content), input.imageId)
}

async function completeRecipeExtraction(text: string): Promise<string> {
  if (!isOpenAiAllowed()) {
    throw new RecipeImportError('AI recipe parsing is disabled in this environment', 503)
  }
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new RecipeImportError('Recipe parser is not configured', 500)

  const openai = new OpenAI({ apiKey })
  try {
    const completion = await openai.chat.completions.create({
      model: process.env.OPENAI_RECIPE_MODEL || 'gpt-4o-mini',
      temperature: 0,
      max_tokens: 2000,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: text },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'recipe_import',
          strict: true,
          schema: recipeJsonSchema() as Record<string, unknown>,
        },
      },
    })
    const content = completion.choices[0]?.message?.content
    if (!content) throw new RecipeImportError('The recipe parser returned an empty result', 502)
    return content
  } catch (error) {
    if (error instanceof RecipeImportError) throw error
    const status = typeof error === 'object' && error && 'status' in error ? (error as { status?: number }).status : undefined
    const code = typeof error === 'object' && error && 'code' in error ? (error as { code?: string }).code : undefined
    console.error('Recipe parser failed', status || code || (error instanceof Error ? error.name : 'unknown'))
    if (status === 429 || code === 'insufficient_quota') {
      throw new RecipeImportError(
        'The AI parser has no credits left. Paste the recipe with Ingredients and Method headings, or add OpenAI credits.',
        503,
      )
    }
    throw new RecipeImportError('The recipe parser is unavailable', 502)
  }
}

function sectionName(line: string): 'ingredients' | 'instructions' | null {
  const normalized = line
    .replace(/^[^a-z0-9]+/i, '')
    .replace(/[:\s]+$/g, '')
    .trim()
    .toLowerCase()
  if (normalized === 'ingredients' || normalized === 'ingredient list') return 'ingredients'
  if (/^(?:method|instructions|instruction|directions|steps|how to)\b/.test(normalized)) {
    return 'instructions'
  }
  return null
}

function isMetadataLine(line: string): boolean {
  return /^(?:preparation time|prep time|preparation|prep|cooking time|cook time|bake time|cooking|serves|servings|difficulty)\b/i.test(
    line,
  )
}

function minutesFrom(value: string): number | undefined {
  const hours = value.match(/(\d+(?:\.\d+)?)(?:\s*[-–—]\s*(\d+(?:\.\d+)?))?\s*(?:hours|hour|hrs|hr)\b/i)
  const minutes = value.match(/(\d+(?:\.\d+)?)(?:\s*[-–—]\s*(\d+(?:\.\d+)?))?\s*(?:minutes|minute|mins|min)\b/i)
  let total = 0
  let found = false
  if (hours) {
    found = true
    total += Math.round(Number(hours[2] || hours[1]) * 60)
  }
  if (minutes) {
    found = true
    total += Math.round(Number(minutes[2] || minutes[1]))
  }
  return found ? total : undefined
}

function stripListMarker(line: string): string {
  return line.replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim()
}

const QUANTITY_START = /^(?:\d|½|⅓|¼|⅔|¾|⅛|⅕|⅖|⅗|⅘|⅙|⅚)/
const FOOD_UNIT = /\b(g|kg|ml|l|litre|litres|liter|liters|tsp|tsps|tbsp|tbsps|teaspoon|teaspoons|tablespoon|tablespoons|cup|cups|oz|lb|lbs|clove|cloves)\b/i

export function splitAccompaniments(instructions: string[]): {
  instructions: string[]
  components: Array<{ title: string; ingredients: string[]; instructions: string[] }>
  signOffs: string[]
} {
  const main: string[] = []
  const signOffs: string[] = []
  const components: Array<{ title: string; ingredients: string[]; instructions: string[] }> = []
  let index = 0

  while (index < instructions.length) {
    const line = instructions[index]
    if (isAccompanimentTitle(line, instructions[index + 1])) {
      const title = line
      index += 1
      const componentIngredients: string[] = []
      while (index < instructions.length && isIngredientLine(instructions[index])) {
        componentIngredients.push(instructions[index])
        index += 1
      }
      const componentSteps: string[] = []
      while (
        index < instructions.length &&
        !isAccompanimentTitle(instructions[index], instructions[index + 1])
      ) {
        componentSteps.push(instructions[index])
        index += 1
      }
      const closing = peelClosingLines(componentSteps)
      components.push({ title, ingredients: componentIngredients, instructions: closing.steps })
      for (const note of closing.notes) {
        if (/^serve\b/i.test(note)) main.push(note)
        else signOffs.push(note)
      }
      continue
    }
    main.push(line)
    index += 1
  }

  return { instructions: main, components, signOffs }
}

function isIngredientLine(line: string): boolean {
  return QUANTITY_START.test(line) && FOOD_UNIT.test(line)
}

function peelClosingLines(steps: string[]): { steps: string[]; notes: string[] } {
  const notes: string[] = []
  while (steps.length > 0) {
    const last = steps[steps.length - 1]
    const wordCount = last.split(/\s+/).filter(Boolean).length
    const signOff = /[!]$/.test(last) && wordCount <= 4
    const serving = /^serve\b/i.test(last)
    if (!signOff && !serving) break
    notes.unshift(steps.pop() as string)
  }
  return { steps, notes }
}

function isAccompanimentTitle(line: string, next: string | undefined): boolean {
  if (!next || !isIngredientLine(next) || isIngredientLine(line)) return false
  if (line.length > 60 || /[.!?]$/.test(line)) return false
  const words = line.split(/\s+/).filter(Boolean)
  return words.length >= 1 && words.length <= 8
}

function normalizeComponents(value: unknown): Array<{ title: string; ingredients: string[]; instructions: string[] }> {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    throw new RecipeImportError('Accompaniments must be a list', 400)
  }
  const components: Array<{ title: string; ingredients: string[]; instructions: string[] }> = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new RecipeImportError('Each accompaniment must be an object with a title and ingredients', 400)
    }
    const record = item as { title?: unknown; ingredients?: unknown; instructions?: unknown }
    if (typeof record.title !== 'string') {
      throw new RecipeImportError('Each accompaniment must have a text title', 400)
    }
    const title = record.title.replace(/\s+/g, ' ').trim()
    if (!title) {
      throw new RecipeImportError('Each accompaniment must have a non-empty title', 400)
    }
    if (title.length > IMPORTER_LIMITS.componentTitleMaxLength) {
      throw new RecipeImportError(
        `Accompaniment title must be ${IMPORTER_LIMITS.componentTitleMaxLength} characters or fewer`,
        400,
      )
    }
    if (!Array.isArray(record.ingredients)) {
      throw new RecipeImportError(
        `Accompaniment "${safeLabel(title)}" must provide a list of ingredients`,
        400,
      )
    }
    const ingredients = normalizeStrictTextLines(
      record.ingredients,
      `ingredient in accompaniment "${safeLabel(title)}"`,
    )
    if (record.instructions !== undefined && !Array.isArray(record.instructions)) {
      throw new RecipeImportError(
        `Accompaniment "${safeLabel(title)}" instructions must be a list`,
        400,
      )
    }
    const instructions =
      record.instructions === undefined
        ? []
        : normalizeStrictTextLines(
            record.instructions,
            `instruction in accompaniment "${safeLabel(title)}"`,
          )
    components.push({
      title,
      ingredients: validateComponentIngredients(ingredients, title),
      instructions: validateComponentInstructions(instructions, title),
    })
  }
  return components
}

function normalizeStrictTextLines(value: unknown[], label: string): string[] {
  const cleaned: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new RecipeImportError(`Each ${label} must be text`, 400)
    }
    const text = item.replace(/\s+/g, ' ').trim()
    if (!text) continue
    cleaned.push(text)
  }
  return cleaned
}

function validateComponentIngredients(items: string[], title: string): string[] {
  return validateLineList(items, {
    label: `ingredient in accompaniment "${safeLabel(title)}"`,
    pluralLabel: `ingredients in accompaniment "${safeLabel(title)}"`,
    min: IMPORTER_LIMITS.componentIngredientsMin,
    max: IMPORTER_LIMITS.componentIngredientsMax,
    maxLength: IMPORTER_LIMITS.componentIngredientMaxLength,
  })
}

function validateComponentInstructions(items: string[], title: string): string[] {
  return validateLineList(items, {
    label: `instruction in accompaniment "${safeLabel(title)}"`,
    pluralLabel: `instructions in accompaniment "${safeLabel(title)}"`,
    min: IMPORTER_LIMITS.componentInstructionsMin,
    max: IMPORTER_LIMITS.componentInstructionsMax,
    maxLength: IMPORTER_LIMITS.componentInstructionMaxLength,
  })
}

function safeLabel(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 60)
}

function stringArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  return a.every((value, index) => value === b[index])
}

function mergeComponents(
  preferred: Array<{ title: string; ingredients: string[]; instructions: string[] }>,
  extra: Array<{ title: string; ingredients: string[]; instructions: string[] }>,
): RecipeComponent[] {
  // Validate every component across all sources before any deduplication so
  // oversized or malformed duplicates can never be silently discarded.
  const validated = [...extra, ...preferred].map((component) => {
    const title = component.title.replace(/\s+/g, ' ').trim()
    if (!title) {
      throw new RecipeImportError('Each accompaniment must have a non-empty title', 400)
    }
    if (title.length > IMPORTER_LIMITS.componentTitleMaxLength) {
      throw new RecipeImportError(
        `Accompaniment title must be ${IMPORTER_LIMITS.componentTitleMaxLength} characters or fewer`,
        400,
      )
    }
    return {
      title,
      ingredients: validateComponentIngredients(
        normalizeRawTextLines(component.ingredients),
        title,
      ),
      instructions: validateComponentInstructions(
        normalizeRawTextLines(component.instructions),
        title,
      ),
    }
  })

  const seen = new Map<string, RecipeComponent>()
  const merged: RecipeComponent[] = []
  for (const component of validated) {
    const key = component.title.toLowerCase()
    const existing = seen.get(key)
    if (existing) {
      if (
        stringArraysEqual(existing.ingredients, component.ingredients) &&
        stringArraysEqual(existing.instructions, component.instructions)
      ) {
        continue
      }
      throw new RecipeImportError(
        `Duplicate accompaniment title "${safeLabel(component.title)}" has different ingredients or instructions. Give each accompaniment a distinct name.`,
        400,
      )
    }
    const entry: RecipeComponent = {
      _type: 'recipeComponent',
      _key: randomKey(),
      title: component.title,
      ingredients: component.ingredients,
      instructions: component.instructions,
    }
    seen.set(key, entry)
    merged.push(entry)
  }
  return merged
}

async function assertPublicDns(hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (isIpAddress(host)) {
    if (isBlockedIp(host)) throw new RecipeImportError('Recipe URL address is not allowed', 400)
    return
  }

  let records: Array<{ address: string }>
  try {
    records = await lookup(host, { all: true })
  } catch {
    throw new RecipeImportError('Recipe URL host could not be resolved', 400)
  }
  if (records.length === 0 || records.some((record) => isBlockedIp(record.address))) {
    throw new RecipeImportError('Recipe URL address is not allowed', 400)
  }
}

function isIpAddress(host: string): boolean {
  return host.includes(':') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)
}

function normalizeRawTextLines(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const cleaned: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const text = item.replace(/\s+/g, ' ').trim()
    if (!text) continue
    cleaned.push(text)
  }
  return cleaned
}

function normalizeRequiredLines(
  value: unknown,
  options: { label: string; pluralLabel: string; min: number; max: number; maxLength: number },
): string[] {
  return validateLineList(normalizeRawTextLines(value), {
    ...options,
    emptyMessage: `Add at least one ${options.label}`,
  })
}

function validateLineList(
  items: string[],
  options: {
    label: string
    pluralLabel: string
    min: number
    max: number
    maxLength: number
    emptyMessage?: string
  },
): string[] {
  if (items.length < options.min) {
    throw new RecipeImportError(
      options.emptyMessage || `Add at least ${options.min} ${options.label}`,
      400,
    )
  }
  if (items.length > options.max) {
    throw new RecipeImportError(
      `Too many ${options.pluralLabel}: maximum is ${options.max}, found ${items.length}. Split or shorten the recipe before importing.`,
      400,
    )
  }
  for (const item of items) {
    if (item.length > options.maxLength) {
      throw new RecipeImportError(
        `Each ${options.label} must be ${options.maxLength} characters or fewer (found ${item.length}).`,
        400,
      )
    }
  }
  return items
}

function cleanStrings(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return []
  const cleaned: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const text = item.replace(/\s+/g, ' ').trim().slice(0, maxLength)
    if (!text) continue
    cleaned.push(text)
    if (cleaned.length >= maxItems) break
  }
  return cleaned
}

function dedupe(values: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(value)
  }
  return result
}

function nonNegativeInteger(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number < 0) return undefined
  return Math.round(number)
}

function positiveInteger(value: unknown): number | undefined {
  const number = nonNegativeInteger(value)
  if (number === undefined || number < 1) return undefined
  return number
}

function difficultyLevel(value: unknown): 'easy' | 'medium' | 'hard' | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toLowerCase()
  if (normalized === 'easy' || normalized === 'medium' || normalized === 'hard') return normalized
  return undefined
}

function paragraphBlock(text: string): PortableTextBlock {
  return {
    _type: 'block',
    _key: randomKey(),
    style: 'normal',
    markDefs: [],
    children: [
      {
        _type: 'span',
        _key: randomKey(),
        text,
        marks: [],
      },
    ],
  }
}

function randomKey(): string {
  return Math.random().toString(36).slice(2, 12)
}
