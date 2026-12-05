import { describe, expect, it } from 'vitest'
import { joinPages, pageText, textAmount, type OcrBlock, type OcrLine, type OcrResult } from './ocrLayout'
import { parseRecipeText } from './parse'

/* Fixture pages laid out like ML Kit reports them: pixel boxes, ~9px per character, 20px tall lines on a 30px grid. */
const CH = 9
const LH = 20
const PITCH = 30

function line(text: string, x: number, y: number, w = text.length * CH): OcrLine {
  return { text, boundingBox: { left: x, top: y, right: x + w, bottom: y + LH } }
}

/** One column of lines from (x, y); an empty string leaves a paragraph gap. */
function column(x: number, y: number, texts: string[], pitch = PITCH): OcrLine[] {
  const out: OcrLine[] = []
  let at = y
  for (const t of texts) {
    if (t) out.push(line(t, x, at))
    at += t ? pitch : pitch * 0.9
  }
  return out
}

function block(lines: OcrLine[]): OcrBlock {
  const b = lines.map((l) => l.boundingBox!)
  return {
    text: lines.map((l) => l.text).join('\n'),
    boundingBox: { left: Math.min(...b.map((r) => r.left)), top: Math.min(...b.map((r) => r.top)), right: Math.max(...b.map((r) => r.right)), bottom: Math.max(...b.map((r) => r.bottom)) },
    lines,
  }
}

/** ML Kit's blocks rarely come in reading order: shuffle them the same way every time. */
function scrambled(blocks: OcrBlock[]): OcrResult {
  const order = blocks.map((b, i) => ({ b, k: (i * 7919) % 13 })).sort((a, z) => a.k - z.k).map((x) => x.b)
  return { text: order.map((b) => b.text).join('\n'), blocks: order }
}

/** Splits every line of a block into its own block (ML Kit sometimes does), so the order can't come from blocks. */
function perLine(blocks: OcrBlock[]): OcrBlock[] {
  return blocks.flatMap((b) => (b.lines ?? []).map((l) => block([l])))
}

const INGREDIENTS = ['Ingredients', '225 g butter, softened', '225 g caster sugar', '4 eggs', '275 g self-raising flour', 'Zest of 2 lemons', '', 'For the drizzle', 'Juice of 2 lemons', '100 g caster sugar']
const METHOD = [
  'Method',
  '1. Heat the oven to 180C. Grease a',
  'loaf tin and line it with baking paper.',
  '',
  '2. Beat the butter and sugar until pale',
  'and fluffy, then beat in the eggs one',
  'at a time.',
  '',
  '3. Fold in the flour and zest. Spoon into',
  'the tin and bake for 45 minutes.',
  '',
  '4. Mix the juice and sugar and pour over',
  'the warm cake.',
]

/** Title centred over both columns, ingredients on the left, method on the right, on the same baseline grid. */
function twoColumnPage(): OcrBlock[] {
  const title = line('Lemon Drizzle Cake', 400 - 81, 40)
  const serves = line('Serves 8 · Prep 15 min', 400 - 99, 80)
  const left = column(40, 140, INGREDIENTS)
  const right = column(360, 140, METHOD)
  return [block([title]), block([serves]), block(left.slice(0, 6)), block(left.slice(6)), block(right.slice(0, 3)), block(right.slice(3, 6)), block(right.slice(6))]
}

describe('pageText: two columns', () => {
  const expectOrder = (text: string) => {
    const at = (s: string) => text.indexOf(s)
    expect(at('Lemon Drizzle Cake')).toBe(0)
    expect(at('Serves 8')).toBeGreaterThan(at('Lemon Drizzle Cake'))
    // The whole ingredient column comes before the method column; nothing interleaves.
    expect(at('Ingredients')).toBeGreaterThan(at('Serves 8'))
    expect(at('100 g caster sugar')).toBeLessThan(at('Method'))
    expect(at('1. Heat the oven')).toBeGreaterThan(at('Method'))
    expect(at('4. Mix the juice')).toBeGreaterThan(at('3. Fold in the flour'))
    // Rows that line up across the gutter are not merged.
    expect(text).not.toMatch(/softened 1\. Heat|softened\s+loaf/)
    expect(text).toContain('225 g butter, softened\n225 g caster sugar')
  }

  it('reads the left column, then the right, under the title', () => {
    expectOrder(pageText(scrambled(twoColumnPage())))
  })

  it('works from lines alone, whatever order the blocks come in', () => {
    expectOrder(pageText(scrambled(perLine(twoColumnPage()))))
  })

  it('keeps paragraphs apart and turns into a clean recipe', () => {
    const text = pageText(scrambled(twoColumnPage()))
    expect(text).toContain('1. Heat the oven to 180C. Grease a\nloaf tin and line it with baking paper.\n\n2. Beat')
    const recipe = parseRecipeText(text)
    expect(recipe.title).toBe('Lemon Drizzle Cake')
    expect(recipe.servings).toBe(8)
    expect(recipe.ingredients.map((i) => i.raw ?? i.name)).toEqual([
      '225 g butter, softened',
      '225 g caster sugar',
      '4 eggs',
      '275 g self-raising flour',
      'Zest of 2 lemons',
      'Juice of 2 lemons',
      '100 g caster sugar',
    ])
    expect(recipe.ingredients[5].group).toBe('For the drizzle')
    expect(recipe.steps).toHaveLength(4)
    expect(recipe.steps[0].text).toBe('Heat the oven to 180C. Grease a loaf tin and line it with baking paper.')
    expect(recipe.steps[3].text).toBe('Mix the juice and sugar and pour over the warm cake.')
  })

  it('straightens a page photographed at an angle', () => {
    const angle = (3 * Math.PI) / 180
    const turn = (x: number, y: number) => ({ x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) })
    const tilted = twoColumnPage().map((b) => ({
      ...b,
      boundingBox: null,
      lines: (b.lines ?? []).map((l) => {
        const r = l.boundingBox!
        const cornerPoints = [turn(r.left, r.top), turn(r.right, r.top), turn(r.right, r.bottom), turn(r.left, r.bottom)]
        const xs = cornerPoints.map((p) => p.x)
        const ys = cornerPoints.map((p) => p.y)
        return { text: l.text, cornerPoints, boundingBox: { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) } }
      }),
    }))
    expectOrder(pageText(scrambled(tilted)))
  })
})

describe('pageText: one column', () => {
  const page = (): OcrBlock[] => [
    block([line('PEA AND MINT SOUP', 60, 40)]),
    block(column(60, 100, ['A bright, quick soup for a weeknight supper that is ready in twenty', 'minutes and tastes of early summer.'])),
    block(column(60, 190, ['Ingredients', '1 onion, chopped', '2 tbsp butter', '500 g frozen peas', '1 litre vegetable stock', 'A handful of mint leaves'])),
    block(column(60, 400, ['Method', 'Soften the onion in the butter for 5 minutes. Add the peas and the', 'stock and simmer for 5 minutes, then add the mint and blend until', 'smooth. Season with salt and pep-', 'per and serve hot.'])),
    block([line('112', 380, 1000)]),
  ]

  it('reads top to bottom with paragraphs, hyphenation joined and the page number dropped', () => {
    const text = pageText(scrambled(page()))
    expect(text.startsWith('PEA AND MINT SOUP\n\nA bright, quick soup')).toBe(true)
    expect(text).toContain('1 onion, chopped\n2 tbsp butter\n500 g frozen peas')
    expect(text).toContain('Season with salt and pepper and serve hot.')
    expect(text).not.toContain('112')
    const recipe = parseRecipeText(text)
    expect(recipe.title).toBe('Pea and mint soup')
    expect(recipe.ingredients).toHaveLength(5)
    expect(recipe.steps.length).toBeGreaterThanOrEqual(1)
    expect(recipe.steps.map((s) => s.text).join(' ')).toContain('blend until smooth')
  })

  it('joins an amounts column with the names next to it, row by row', () => {
    const amounts = column(60, 100, ['200 g', '2 tbsp', '1½ cups', '3', '1 tsp'])
    const names = column(150, 100, ['plain flour', 'caster sugar', 'whole milk', 'large eggs', 'vanilla extract'])
    const text = pageText(scrambled([block([line('Ingredients', 60, 60)]), block(amounts), block(names), block(column(60, 270, ['Whisk everything together until smooth and rest the batter for 10 minutes.']))]))
    expect(text).toContain('Ingredients\n200 g plain flour\n2 tbsp caster sugar\n1½ cups whole milk\n3 large eggs\n1 tsp vanilla extract')
  })

  it('falls back to the plain text when there are no boxes', () => {
    expect(pageText({ text: 'Toast\n2 slices bread', blocks: [{ text: 'Toast', lines: [{ text: 'Toast' }] }] })).toBe('Toast\n2 slices bread')
  })
})

describe('pageText: sidebar', () => {
  it('keeps a tips box out of the main text', () => {
    const main = column(40, 60, [
      'Roast Chicken Thighs',
      '',
      'Heat the oven to 220C. Rub the chicken thighs with',
      'oil, salt and the spice mix, then lay them skin side',
      'up in a roasting tin with the lemon halves.',
      '',
      'Roast for 35 minutes until the skin is crisp and the',
      'juices run clear. Rest for 5 minutes before serving.',
      '',
      'Spoon the pan juices over the top and scatter with',
      'the chopped parsley.',
    ])
    const tip = column(560, 150, ['COOK’S TIP', 'Dry the skin with', 'kitchen paper first', 'for the crispest', 'result.'], 26)
    const text = pageText(scrambled([block(main.slice(0, 1)), block(main.slice(1, 4)), block(tip), block(main.slice(4, 6)), block(main.slice(6))]))
    const at = (s: string) => text.indexOf(s)
    // The main column reads straight through...
    expect(text).toContain('Heat the oven to 220C. Rub the chicken thighs with\noil, salt and the spice mix, then lay them skin side\nup in a roasting tin')
    expect(text).toContain('Roast for 35 minutes until the skin is crisp and the\njuices run clear.')
    // ...and the tip comes after it, in one piece.
    expect(at('COOK’S TIP')).toBeGreaterThan(at('the chopped parsley.'))
    expect(text).toContain('COOK’S TIP\nDry the skin with\nkitchen paper first\nfor the crispest\nresult.')
  })
})

describe('joinPages', () => {
  it('keeps the pages in order with a paragraph break between them', () => {
    expect(joinPages(['Page one.', '', 'Page two.'])).toBe('Page one.\n\nPage two.')
  })

  it('keeps a sentence that runs over the page break together', () => {
    expect(joinPages(['3. Fold in the flour and', 'the zest, then bake.'])).toBe('3. Fold in the flour and\nthe zest, then bake.')
    expect(joinPages(['Stir in the toma-', 'toes and simmer.'])).toBe('Stir in the tomatoes and simmer.')
  })
})

describe('textAmount', () => {
  it('counts letters and words', () => {
    expect(textAmount('2 eggs, 1 cup flour')).toEqual({ letters: 12, words: 3 })
    expect(textAmount('| ; 1 .')).toEqual({ letters: 0, words: 0 })
  })
})
