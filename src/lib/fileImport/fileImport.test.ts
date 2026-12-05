import { beforeAll, describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { detectKind } from './detect'
import { joinPages, pageText, type PdfTextItem } from './pdfText'
import { readPdf } from './pdf'
import { docxXmlText } from './office'
import { rtfToText } from './rtf'
import { parseMasterCook, parseMealMaster } from './mealmaster'
import { splitRecipes } from './split'
import { parseCsv, recipesFromRows } from './csv'
import { readJsonValue } from './json'
import { cleanEmailText } from './mime'
import { scanText, wordText } from './legacyDoc'
import { importFile, nameFromFile } from './resolve'
import { FileImportError, type ReadContext } from './types'

/* ------------------------------------------------------------------ fixtures */

const enc = (s: string) => new TextEncoder().encode(s)

/** A minimal valid PDF with a text layer: one page per entry, one line of text per string. */
function makePdf(pages: string[][]): Uint8Array {
  const objs: string[] = []
  const pageIds: number[] = []
  // 1: catalog, 2: pages, 3: font, then page + content pairs
  objs[0] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  pages.forEach((lines, p) => {
    const content = ['BT', '/F1 12 Tf', '15 TL', '72 720 Td', ...lines.map((l, i) => (i === 0 ? '' : 'T* ') + `(${l.replace(/[()\\]/g, '\\$&')}) Tj`), 'ET'].join('\n')
    const pageId = 4 + p * 2
    pageIds.push(pageId)
    objs[pageId - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageId + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`
    objs[pageId] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
  })
  objs[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objs.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return enc(out)
}

/** A minimal .docx: [Content_Types].xml, the package relationship and word/document.xml. */
async function makeDocx(paras: { text: string; style?: string; list?: boolean }[]): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  )
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  )
  const body = paras
    .map(
      (p) =>
        `<w:p><w:pPr>${p.style ? `<w:pStyle w:val="${p.style}"/>` : ''}${p.list ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : ''}</w:pPr><w:r><w:t xml:space="preserve">${p.text.replace(/&/g, '&amp;')}</w:t></w:r></w:p>`,
    )
    .join('')
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  )
  return zip.generateAsync({ type: 'uint8array' })
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes)
      c.close()
    },
  }).pipeThrough(new CompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
  const chunks: Uint8Array[] = []
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
  }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}

const file = (data: Uint8Array | string, name: string, type = '') => new File([typeof data === 'string' ? enc(data) : (data.slice().buffer as ArrayBuffer)], name, { type })
const ctx = (): ReadContext => ({ name: 'test', depth: 0, onProgress: () => {} })
const read = (f: File) => importFile(f, { onProgress: () => {} })

const PANCAKES = [
  'Fluffy Pancakes',
  '',
  'Serves 4',
  '',
  'Ingredients',
  '2 cups flour',
  '2 eggs',
  '1 1/2 cups milk',
  '1 tbsp sugar',
  '',
  'Method',
  '1. Whisk the flour and sugar together.',
  '2. Beat in the eggs and milk until smooth.',
  '3. Cook on a hot pan for 2 minutes a side.',
]

const SCONES = [
  'Cheese Scones',
  '',
  'Ingredients',
  '225 g self-raising flour',
  '55 g butter',
  '100 g grated cheddar',
  '150 ml milk',
  '',
  'Method',
  'Rub the butter into the flour.',
  'Stir in the cheese and milk, then bake at 220C for 12 minutes.',
]

beforeAll(async () => {
  // pdf.js's worker runs in-process in tests.
  ;(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
})

/* ------------------------------------------------------------------ detection */

describe('detectKind', () => {
  it('trusts magic bytes over names', () => {
    expect(detectKind(enc('%PDF-1.7\n...'), 'recipe.txt').kind).toBe('pdf')
    expect(detectKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]), 'x.pdf').kind).toBe('image')
    expect(detectKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]), 'a').mime).toBe('image/png')
    expect(detectKind(enc('{\\rtf1\\ansi hello}'), 'a.doc').kind).toBe('rtf')
    expect(detectKind(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), 'old.doc').kind).toBe('doc')
  })

  it('tells zips apart by their entries', async () => {
    expect(detectKind(await makeDocx([{ text: 'Hi' }]), 'x.zip').kind).toBe('docx')
    const zip = new JSZip()
    zip.file('a.txt', 'hello')
    expect(detectKind(await zip.generateAsync({ type: 'uint8array' }), 'stuff.zip').kind).toBe('zip')
    const pap = new JSZip()
    pap.file('Cake.paprikarecipe', new Uint8Array([0x1f, 0x8b, 8, 0]))
    expect(detectKind(await pap.generateAsync({ type: 'uint8array' }), 'export.zip').kind).toBe('paprika')
  })

  it('reads text formats by their content', () => {
    expect(detectKind(enc('<!DOCTYPE html><html><body>x</body></html>'), 'page').kind).toBe('html')
    expect(detectKind(enc('  {"@type":"Recipe"}'), 'r.txt').kind).toBe('json')
    expect(detectKind(enc('From: Ann <a@b.c>\nSubject: Pie\nDate: Mon, 1 Jan 2024\n\nHi'), 'mail').kind).toBe('email')
    expect(detectKind(enc('From: <Saved by Blink>\nSnapshot-Content-Location: https://x.com\nMIME-Version: 1.0\nContent-Type: multipart/related; boundary="b"\n\n--b'), 'p.mht').kind).toBe('mhtml')
    expect(detectKind(enc('MMMMM----- Recipe via Meal-Master (tm) v8.05\n'), 'r.txt').kind).toBe('mealmaster')
    expect(detectKind(enc('title,ingredients\na,b'), 'r.csv').kind).toBe('csv')
    expect(detectKind(enc('# Pancakes\n\n- 2 eggs'), 'r.md').kind).toBe('markdown')
    expect(detectKind(enc('Just some text'), 'notes').kind).toBe('text')
    expect(detectKind(new Uint8Array([0, 1, 2, 3, 4, 0, 9, 200, 3, 0]), 'blob.bin').kind).toBe('unknown')
  })
})

/* ------------------------------------------------------------------ PDF */

const item = (str: string, x: number, y: number, size = 10, width?: number): PdfTextItem => ({
  str,
  transform: [size, 0, 0, size, x, y],
  width: width ?? str.length * size * 0.5,
  height: size,
})

describe('pdf text layer', () => {
  it('rebuilds lines from positioned runs, with spaces and paragraph breaks', () => {
    const text = pageText([
      item('Pancakes', 72, 720, 18),
      item('2 cups', 72, 690),
      item('flour', 105, 690),
      item('2 eggs', 72, 678),
      // a bigger gap: new paragraph
      item('Whisk everything together.', 72, 640),
    ])
    expect(text).toBe('Pancakes\n\n2 cups flour\n2 eggs\n\nWhisk everything together.')
  })

  it('reads side-by-side columns one after the other', () => {
    const items: PdfTextItem[] = [item('Lemon Cake', 72, 740, 16)]
    const ings = ['200 g flour', '200 g sugar', '4 eggs', '1 lemon']
    const steps = [
      'Heat the oven to 180C and line a tin.',
      'Beat the butter and sugar until pale and fluffy.',
      'Add the eggs one at a time, then fold in the flour.',
      'Bake for 45 minutes until golden on top.',
      'Drizzle with lemon syrup while still warm.',
      'Leave to cool in the tin before slicing.',
    ]
    steps.forEach((s, i) => {
      const y = 700 - i * 14
      if (ings[i]) items.push(item(ings[i], 72, y))
      items.push(item(s, 260, y))
    })
    const text = pageText(items)
    const lines = text.split('\n').filter(Boolean)
    expect(lines.slice(0, 5)).toEqual(['Lemon Cake', ...ings])
    expect(lines.slice(5)).toEqual(steps)
  })

  it('keeps an amounts table on one line each', () => {
    const rows = [['2 cups', 'flour'], ['1 tsp', 'salt'], ['3', 'eggs'], ['1 cup', 'milk'], ['2 tbsp', 'butter'], ['1 pinch', 'nutmeg']]
    const items = rows.flatMap(([a, n], i) => [item(a, 72, 700 - i * 14), item(n, 160, 700 - i * 14)])
    expect(pageText(items).split('\n')).toEqual(rows.map((r) => r.join(' ')))
  })

  it('drops page numbers and running headers', () => {
    const pages = ['Grandma’s Book\nSoup\n1', 'Grandma’s Book\nStew\n2', 'Grandma’s Book\nPie\nPage 3 of 3']
    expect(joinPages(pages)).toBe('Soup\n\nStew\n\nPie')
  })

  it('reads a real PDF text layer with pdf.js', async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const material = await readPdf(makePdf([PANCAKES.filter(Boolean)]), ctx(), pdfjs)
    expect(material.scans).toHaveLength(0)
    expect(material.texts[0].text).toContain('Fluffy Pancakes')
    expect(material.texts[0].text).toContain('2 cups flour')
  })

  it('imports a recipe from a PDF file end to end', async () => {
    const result = await read(file(makePdf([PANCAKES.filter(Boolean)]), 'pancakes.pdf', 'application/pdf'))
    expect(result.kind).toBe('pdf')
    expect(result.found).toHaveLength(1)
    const r = result.found[0].recipe
    expect(r.title).toBe('Fluffy Pancakes')
    expect(r.ingredients.map((i) => i.name)).toContain('flour')
    expect(r.steps.length).toBe(3)
  })

  it('finds several recipes in a cookbook PDF, one per page', async () => {
    const result = await read(file(makePdf([PANCAKES.filter(Boolean), SCONES.filter(Boolean)]), 'Family Cookbook.pdf'))
    expect(result.found.map((f) => f.recipe.title)).toEqual(['Fluffy Pancakes', 'Cheese Scones'])
    expect(result.found[1].recipe.sourceName).toBe('Family Cookbook')
  })
})

/* ------------------------------------------------------------------ Word */

describe('docx', () => {
  const paras = [
    { text: 'Grandma’s Apple Crumble', style: 'Title' },
    { text: 'Ingredients', style: 'Heading1' },
    { text: '6 apples, sliced', list: true },
    { text: '100 g butter', list: true },
    { text: '150 g flour', list: true },
    { text: 'Method', style: 'Heading1' },
    { text: 'Rub the butter into the flour.' },
    { text: 'Scatter over the apples and bake for 40 minutes.' },
  ]

  it('reads headings and lists from document.xml', async () => {
    const text = await docxXmlText(await makeDocx(paras))
    expect(text).toContain('Grandma’s Apple Crumble')
    expect(text).toContain('• 6 apples, sliced')
    expect(text).toMatch(/\n\nMethod\n\n/)
  })

  it('imports a Word document through mammoth', async () => {
    const result = await read(file(await makeDocx(paras), 'crumble.docx'))
    expect(result.kind).toBe('docx')
    const r = result.found[0].recipe
    expect(r.title).toBe('Grandma’s Apple Crumble')
    expect(r.ingredients).toHaveLength(3)
    expect(r.steps).toHaveLength(2)
  })
})

/* ------------------------------------------------------------------ RTF, HTML, email */

describe('rtf', () => {
  const rtf =
    "{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Times New Roman;}}{\\colortbl;\\red0\\green0\\blue0;}{\\*\\generator Riched20;}\\f0\\fs24 {\\b Cr\\'e8me Br\\u251?l\\'e9e}\\par\\par Ingredients\\par 2 cups cream\\par 4 egg yolks\\par 1/3 cup sugar\\par\\par Method\\par Heat the cream.\\par Whisk in the yolks and sugar, then bake for 40 minutes.\\par}"

  it('strips control words and keeps paragraphs and accents', () => {
    const text = rtfToText(rtf)
    expect(text.split('\n')[0]).toBe('Crème Brûlée')
    expect(text).toContain('2 cups cream\n4 egg yolks')
    expect(text).not.toMatch(/Times New Roman|Riched20|\\/)
  })

  it('imports a recipe from an RTF file', async () => {
    const result = await read(file(rtf, 'brulee.rtf'))
    expect(result.found[0].recipe.title).toBe('Crème Brûlée')
    expect(result.found[0].recipe.ingredients).toHaveLength(3)
  })
})

const jsonLd = (name: string, ings: string[]) =>
  JSON.stringify({ '@context': 'https://schema.org', '@type': 'Recipe', name, recipeIngredient: ings, recipeInstructions: [{ '@type': 'HowToStep', text: 'Mix and bake.' }], recipeYield: '4 servings' })

describe('html', () => {
  it('imports the JSON-LD recipe from a saved page, with its address', async () => {
    const html = `<!-- saved from url=(0035)https://example.com/best-brownies/ --><html><head><title>Best</title><script type="application/ld+json">${jsonLd('Best Brownies', ['200 g chocolate', '3 eggs'])}</script></head><body><p>Life story...</p></body></html>`
    const result = await read(file(html, 'Best Brownies.html', 'text/html'))
    expect(result.found).toHaveLength(1)
    const r = result.found[0]
    expect(r.via).toBe('structured')
    expect(r.recipe.title).toBe('Best Brownies')
    expect(r.recipe.sourceUrl).toBe('https://example.com/best-brownies/')
    expect(r.recipe.servings).toBe(4)
  })

  it('finds every recipe when a page has several', async () => {
    const html = `<html><head><script type="application/ld+json">[${jsonLd('One', ['1 egg', '1 cup milk'])},${jsonLd('Two', ['2 eggs', '2 cups milk'])}]</script></head><body></body></html>`
    const result = await read(file(html, 'two.htm'))
    expect(result.found.map((f) => f.recipe.title)).toEqual(['One', 'Two'])
  })

  it('reads a page without structured data from its text', async () => {
    const html = `<html><body><article><h1>Fluffy Pancakes</h1><h2>Ingredients</h2><ul><li>2 cups flour</li><li>2 eggs</li><li>1 1/2 cups milk</li></ul><h2>Method</h2><ol><li>Whisk the flour and eggs.</li><li>Cook on a hot pan.</li></ol></article></body></html>`
    const result = await read(file(html, 'pancakes.html'))
    expect(result.found[0].recipe.ingredients).toHaveLength(3)
    expect(result.found[0].recipe.steps).toHaveLength(2)
  })

  it('reads MHTML saved pages', async () => {
    const page = `<html><head><script type="application/ld+json">${jsonLd('Saved Soup', ['1 onion', '1 l stock'])}</script></head><body></body></html>`
    const qp = page.replace(/=/g, '=3D')
    const mht = `From: <Saved by Blink>\r\nSnapshot-Content-Location: https://soup.example/recipe\r\nSubject: Saved Soup\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related;\r\n\ttype="text/html";\r\n\tboundary="----MultipartBoundary--abc"\r\n\r\n------MultipartBoundary--abc\r\nContent-Type: text/html\r\nContent-Transfer-Encoding: quoted-printable\r\nContent-Location: https://soup.example/recipe\r\n\r\n${qp}\r\n------MultipartBoundary--abc--\r\n`
    const result = await read(file(mht, 'soup.mhtml'))
    expect(result.kind).toBe('mhtml')
    expect(result.found[0].recipe.title).toBe('Saved Soup')
    expect(result.found[0].recipe.sourceUrl).toBe('https://soup.example/recipe')
  })

  it('reads Recipe Keeper style microdata, with each recipe and its photo path', async () => {
    const block = (name: string, img: string) =>
      `<div class="recipe-details"><h2 itemprop="name">${name}</h2><div>Serving size: <span itemprop="recipeYield">6</span></div><meta content="PT15M" itemprop="prepTime"><span itemprop="recipeCourse">Dessert</span><div itemprop="recipeIngredients"><p>1 cup flour</p><p>2 eggs</p></div><div itemprop="recipeDirections"><p>Mix.</p><p>Bake for 20 minutes.</p></div><img src="${img}" itemprop="photo0"></div>`
    const html = `<html><body>${block('Shortbread', 'images/a.jpg')}${block('Flapjacks', 'images/b.jpg')}</body></html>`
    const zip = new JSZip()
    zip.file('recipes.html', html)
    zip.file('images/a.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))
    const result = await read(file(await zip.generateAsync({ type: 'uint8array' }), 'RecipeKeeper.zip'))
    expect(result.label).toBe('Recipe Keeper export')
    expect(result.found.map((f) => f.recipe.title)).toEqual(['Shortbread', 'Flapjacks'])
    expect(result.found[0].recipe.servings).toBe(6)
    expect(result.found[0].recipe.prepMinutes).toBe(15)
    expect(result.found[0].recipe.course).toBe('dessert')
    expect(result.found[0].cover?.size).toBe(7)
    expect(result.found[1].cover).toBeUndefined()
  })
})

describe('email', () => {
  it('drops quoted replies, forwarded headers and signatures', () => {
    const text = [
      'Here it is!',
      '',
      '---------- Forwarded message ---------',
      'From: Mum <mum@example.com>',
      'Date: Sun, 3 Mar 2024',
      'Subject: Lasagne',
      '',
      'Lasagne',
      'On Sun, 3 Mar 2024, Ann wrote:',
      '> can you send the lasagne?',
      '',
      '-- ',
      'Ann Smith | Accountant',
    ].join('\n')
    const out = cleanEmailText(text)
    expect(out).toContain('Lasagne')
    expect(out).not.toMatch(/Forwarded|From:|wrote:|> can|Accountant/)
  })

  it('imports a recipe from an .eml file, decoding quoted-printable', async () => {
    const body = ['Grandma=E2=80=99s Lasagne', '', 'Ingredients', '500 g beef mince', '1 onion', '12 lasagne sheets', '', 'Method', 'Brown the mince with the onion.', 'Layer with the sheets and bake for 45 minutes.', '', '> earlier message', '', 'Sent from my iPhone'].join('\r\n')
    const eml = `From: Mum <mum@example.com>\r\nTo: me@example.com\r\nSubject: Fwd: Lasagne\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${body}\r\n`
    const result = await read(file(eml, 'lasagne.eml'))
    const r = result.found[0].recipe
    expect(r.title).toBe('Grandma’s Lasagne')
    expect(r.ingredients).toHaveLength(3)
    expect(r.steps).toHaveLength(2)
  })
})

/* ------------------------------------------------------------------ JSON and app exports */

describe('json', () => {
  it('imports schema.org Recipe JSON', async () => {
    const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, JSON.parse(jsonLd('Graph Pie', ['1 pastry', '4 apples']))] })
    const result = await read(file(json, 'pie.json', 'application/json'))
    expect(result.found).toHaveLength(1)
    expect(result.found[0].recipe.title).toBe('Graph Pie')
    expect(result.found[0].via).toBe('structured')
  })

  it('reads Mealie-style objects without @type', () => {
    const m = readJsonValue({
      name: 'Mealie Chili',
      recipeYield: '6',
      recipeIngredient: [{ note: '', display: '1 kg beef mince', quantity: 1 }, { quantity: 2, unit: { name: 'can' }, food: { name: 'kidney beans' }, note: 'drained' }],
      recipeInstructions: [{ id: 'a', title: '', text: 'Brown the beef.' }, { id: 'b', text: 'Simmer for 1 hour.' }],
    })!
    const r = m.recipes[0].recipe
    expect(r.title).toBe('Mealie Chili')
    expect(r.ingredients.map((i) => i.raw)).toEqual(['1 kg beef mince', '2 can kidney beans, drained'])
    expect(r.steps.map((s) => s.text)).toEqual(['Brown the beef.', 'Simmer for 1 hour.'])
  })

  it('recognises an Igloo Eats backup and points to Settings', async () => {
    const backup = JSON.stringify({ app: 'mise', version: 1, recipes: [{ id: 'a' }, { id: 'b' }], collections: [], plan: [], groceries: [], settings: {} })
    const result = await read(file(backup, 'igloo-eats-backup-2026-01-01.json'))
    expect(result.backup).toEqual({ recipes: 2, cookbooks: 0 })
    expect(result.found).toHaveLength(0)
  })

  it('says kindly when JSON holds no recipes', async () => {
    await expect(read(file('{"hello":"world"}', 'data.json'))).rejects.toBeInstanceOf(FileImportError)
  })

  it('imports a Paprika export: a zip of gzipped JSON, with photos', async () => {
    const zip = new JSZip()
    const photo = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 120 }, (_, i) => i)))
    const recipes = [
      { uid: '1', name: 'Paprika Soup', ingredients: '1 onion\n2 carrots\n1 l stock', directions: 'Chop.\n\nSimmer for 20 minutes.', servings: '4', prep_time: '10 min', cook_time: '20 min', categories: ['Soup'], source: 'Mum', photo_data: photo },
      { uid: '2', name: 'Paprika Bread', ingredients: '500 g flour\n7 g yeast', directions: 'Knead.\nBake for 30 minutes.', servings: '1 loaf' },
    ]
    for (const r of recipes) zip.file(`${r.name}.paprikarecipe`, await gzip(enc(JSON.stringify(r))))
    const result = await read(file(await zip.generateAsync({ type: 'uint8array' }), 'My Recipes.paprikarecipes'))
    expect(result.label).toBe('Paprika export')
    expect(result.found.map((f) => f.recipe.title)).toEqual(['Paprika Soup', 'Paprika Bread'])
    const soup = result.found[0]
    expect(soup.recipe.prepMinutes).toBe(10)
    expect(soup.recipe.cookMinutes).toBe(20)
    expect(soup.recipe.tags).toEqual(['soup'])
    expect(soup.recipe.sourceName).toBe('Mum')
    expect(soup.cover?.type).toBe('image/jpeg')
    expect(result.found[1].recipe.servingsLabel).toBe('loaf')
  })
})

describe('csv', () => {
  it('reads one recipe per row with quoted multi-line cells', () => {
    const csv = 'Title,Ingredients,Instructions,Servings,Prep time\n"Toast","1 slice bread\n1 tsp butter","Toast the bread.\nButter it.",1,5\nTea,1 tea bag; 250 ml water,"1. Boil the water. 2. Steep for 3 minutes.",1,\n'
    const recipes = recipesFromRows(parseCsv(csv))
    expect(recipes.map((r) => r.title)).toEqual(['Toast', 'Tea'])
    expect(recipes[0].ingredients).toHaveLength(2)
    expect(recipes[0].prepMinutes).toBe(5)
    expect(recipes[1].ingredients).toHaveLength(2)
    expect(recipes[1].steps).toHaveLength(2)
  })

  it('explains what a recipe sheet needs when the columns are unknown', async () => {
    await expect(read(file('a,b\n1,2', 'numbers.csv'))).rejects.toThrow(/recipe columns/)
  })

  it('reads the first sheet of an .xlsx', async () => {
    const zip = new JSZip()
    zip.file('xl/workbook.xml', '<workbook/>')
    zip.file('xl/sharedStrings.xml', '<sst><si><t>Name</t></si><si><t>Ingredients</t></si><si><t>Method</t></si><si><t>Porridge</t></si><si><t>50 g oats\n300 ml milk</t></si><si><t>Simmer for 5 minutes.</t></si></sst>')
    zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="s"><v>5</v></c></row></sheetData></worksheet>')
    const result = await read(file(await zip.generateAsync({ type: 'uint8array' }), 'breakfast.xlsx'))
    expect(result.kind).toBe('xlsx')
    expect(result.found[0].recipe.title).toBe('Porridge')
    expect(result.found[0].recipe.ingredients).toHaveLength(2)
  })
})

/* ------------------------------------------------------------------ classic formats */

const MMF = `MMMMM----- Recipe via Meal-Master (tm) v8.05

      Title: Apple Pie
 Categories: Desserts, Pies
      Yield: 8 servings

      2 c  Flour
      1 t  Salt
    2/3 c  Shortening
           -cut in pieces
      5 T  Cold water

MMMMM--------------------------FILLING-------------------------------
      6 c  Apples, peeled and sliced
    3/4 c  Sugar

  Mix the flour and salt. Cut in the shortening and add the
  water a little at a time.

  Fill with the apples and sugar. Bake at 425 F for 45 minutes.

MMMMM

MMMMM----- Recipe via Meal-Master (tm) v8.05

      Title: Lemonade
 Categories: Drinks
   Servings: 6

      6    Lemons                              1 c  Sugar
      6 c  Water

  Squeeze the lemons, stir in the sugar and water, and chill.

MMMMM
`

describe('Meal-Master and MasterCook', () => {
  it('reads every recipe, its units, sections and continued lines', () => {
    const [pie, lemonade] = parseMealMaster(MMF)
    expect(pie.title).toBe('Apple Pie')
    expect(pie.servings).toBe(8)
    expect(pie.tags).toEqual(['desserts', 'pies'])
    expect(pie.ingredients.map((i) => i.raw)).toEqual(['2 cup Flour', '1 tsp Salt', '2/3 cup Shortening cut in pieces', '5 tbsp Cold water', '6 cup Apples, peeled and sliced', '3/4 cup Sugar'])
    expect(pie.ingredients[4].group).toBe('Filling')
    expect(pie.steps.map((s) => s.text)).toEqual([
      'Mix the flour and salt. Cut in the shortening and add the water a little at a time.',
      'Fill with the apples and sugar. Bake at 425 F for 45 minutes.',
    ])
    // two ingredient columns
    expect(lemonade.ingredients.map((i) => i.raw)).toEqual(['6 Lemons', '1 cup Sugar', '6 cup Water'])
  })

  it('imports a .mmf file as several recipes', async () => {
    const result = await read(file(MMF, 'classics.mmf'))
    expect(result.label).toBe('Meal-Master')
    expect(result.found).toHaveLength(2)
  })

  it('reads MasterCook exports', () => {
    const mxp = `                     *  Exported from  MasterCook  *

                            Chicken Soup

Recipe By     : Grandma
Serving Size  : 6     Preparation Time :1:30
Categories    : Soups                           Chicken

  Amount  Measure       Ingredient -- Preparation Method
--------  ------------  --------------------------------
   1      whole         chicken -- cut up
   2      quarts        water
                        salt

Put the chicken in a pot with the water.

Simmer for 1 hour, then season with salt.

                   - - - - - - - - - - - - - - - - - - -

NOTES : Good for colds.
`
    const [soup] = parseMasterCook(mxp)
    expect(soup.title).toBe('Chicken Soup')
    expect(soup.author).toBe('Grandma')
    expect(soup.servings).toBe(6)
    expect(soup.prepMinutes).toBe(90)
    expect(soup.tags).toEqual(['soups', 'chicken'])
    expect(soup.ingredients.map((i) => i.raw)).toEqual(['1 whole chicken, cut up', '2 quarts water', 'salt'])
    expect(soup.steps).toHaveLength(2)
  })
})

/* ------------------------------------------------------------------ many recipes */

describe('splitRecipes', () => {
  it('splits a document on repeated title / ingredients / method structure', () => {
    const doc = ['My Family Recipes', '', 'A few favourites, written down at last.', '', ...PANCAKES, '', ...SCONES, '', 'Tomato Soup', '', 'Ingredients:', '1 kg tomatoes', '1 onion', '', 'Directions:', 'Roast everything for 30 minutes.', 'Blend until smooth.'].join('\n')
    const chunks = splitRecipes(doc)
    expect(chunks).toHaveLength(3)
    expect(chunks.map((c) => c.split('\n')[0])).toEqual(['Fluffy Pancakes', 'Cheese Scones', 'Tomato Soup'])
  })

  it('keeps one recipe with ingredient groups together', () => {
    const one = ['Layer Cake', '', 'Ingredients for the cake', '200 g flour', '', 'Ingredients for the frosting', '100 g butter', '', 'Ingredients', '1 pinch salt', '', 'Method', 'Bake.', 'Frost.'].join('\n')
    expect(splitRecipes(one)).toHaveLength(1)
    expect(splitRecipes(PANCAKES.join('\n'))).toHaveLength(1)
  })

  it('imports a zip of two text recipes', async () => {
    const zip = new JSZip()
    zip.file('pancakes.txt', PANCAKES.join('\n'))
    zip.file('sub/scones.md', SCONES.join('\n'))
    zip.file('__MACOSX/._pancakes.txt', 'junk')
    const result = await read(file(await zip.generateAsync({ type: 'uint8array' }), 'recipes.zip'))
    expect(result.kind).toBe('zip')
    expect(result.found.map((f) => f.recipe.title).sort()).toEqual(['Cheese Scones', 'Fluffy Pancakes'])
  })
})

/* ------------------------------------------------------------------ legacy Word, odds and ends */

describe('legacy .doc', () => {
  it('follows the piece table of a Word 97 document', () => {
    const body = 'Rock Cakes\rIngredients\r225 g flour\r'
    const word = new Uint8Array(0x800 + body.length * 2)
    const dv = new DataView(word.buffer)
    dv.setUint16(0, 0xa5ec, true)
    dv.setUint32(0x4c, body.length, true) // ccpText
    // one uncompressed (UTF-16) piece at 0x800
    for (let i = 0; i < body.length; i++) dv.setUint16(0x800 + i * 2, body.charCodeAt(i), true)
    const table = new Uint8Array(64)
    const tv = new DataView(table.buffer)
    table[0] = 0x02
    tv.setUint32(1, 4 * 2 + 8, true) // lcb: two CPs + one PCD
    tv.setUint32(5, 0, true)
    tv.setUint32(9, body.length, true)
    tv.setUint16(13, 0, true)
    tv.setUint32(15, 0x800, true) // fc, not compressed
    dv.setUint32(0x1a2, 0, true) // fcClx
    dv.setUint32(0x1a6, 5 + 16, true) // lcbClx
    expect(wordText(word, table)).toBe('Rock Cakes\nIngredients\n225 g flour')
  })

  it('falls back to readable runs of text', () => {
    const junk = new Uint8Array([1, 2, 3, 0, 0, 7])
    const text = 'Grandma used to make these every Sunday morning.'
    const utf16 = new Uint8Array(text.length * 2)
    for (let i = 0; i < text.length; i++) utf16[i * 2] = text.charCodeAt(i)
    const bytes = new Uint8Array([...junk, ...utf16, ...junk])
    expect(scanText(bytes)).toBe(text)
  })

  it('says kindly when a .doc can’t be read', async () => {
    const cfb = new Uint8Array(1024)
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    const err = (await read(file(cfb, 'old.doc')).catch((e: unknown) => e)) as FileImportError
    expect(err.kind).toBe('legacy')
    expect(err.hint).toMatch(/save it as \.docx or PDF/)
  })
})

describe('odds and ends', () => {
  it('turns unknown binary into a friendly error', async () => {
    const bin = new Uint8Array(400).map((_, i) => (i * 37) % 256)
    const err = await read(file(bin, 'mystery.bin')).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FileImportError)
    expect((err as FileImportError).message).toMatch(/couldn’t read this kind of file/)
  })

  it('offers the text back when no recipe is in it', async () => {
    const err = await read(file('Dear Ann, thanks for a lovely evening. See you next week, love Mum.', 'note.txt')).catch((e: unknown) => e)
    expect((err as FileImportError).kind).toBe('norecipe')
    expect((err as FileImportError).text).toContain('lovely evening')
  })

  it('names recipes after documents, not camera files', () => {
    expect(nameFromFile('Grandmas-Lemon-Cake.pdf')).toBe('Grandmas Lemon Cake')
    expect(nameFromFile('IMG_2041.jpg')).toBeNull()
    expect(nameFromFile('document (3).pdf')).toBeNull()
  })
})

/* ------------------------------------------------------------------ the door */

describe('openFileImport', () => {
  it('opens the screen with its files, and adds later files to the open screen', async () => {
    const { useNav } = await import('../../store/nav')
    const { openFileImport, takeInboxFiles, listenInbox } = await import('./index')
    useNav.setState({ stack: [], addOpen: true })
    const a = file('a', 'a.txt')
    openFileImport([a])
    const top = useNav.getState().stack.at(-1)!.route
    expect(top.name).toBe('fileImport')
    expect(useNav.getState().addOpen).toBe(false)
    const inbox = (top as { inbox: string }).inbox
    expect(takeInboxFiles(inbox)).toEqual([a])

    let heard = 0
    const stop = listenInbox(inbox, () => heard++)
    const b = file('b', 'b.txt')
    openFileImport([b])
    expect(useNav.getState().stack).toHaveLength(1)
    expect(heard).toBe(1)
    expect(takeInboxFiles(inbox)).toEqual([b])
    stop()
    useNav.setState({ stack: [] })
  })
})
