import { describe, expect, it } from 'vitest'
import { parseRecipeText } from './parse'
import { originalRecipeLink } from './social'
import { webAddress } from './ai'
import { draftToRecipe, photoCandidates } from './importRecipe'
import { sniffImageType } from './platform'

describe('the link to the original recipe', () => {
  it('reads a web address printed on a page without https://', () => {
    const r = parseRecipeText('Lemon Bars\nIngredients\n1 cup flour\n2 lemons\nMethod\nBake for 20 minutes.\nFind more at www.bakingblog.com/lemon-bars.')
    expect(r.sourceUrl).toBe('https://www.bakingblog.com/lemon-bars')
    const s = parseRecipeText('Pie\nIngredients\n1 cup flour\n2 apples\nMethod\nBake it.\nRecipe: grandmaskitchen.co.uk/recipes/apple-pie')
    expect(s.sourceUrl).toBe('https://grandmaskitchen.co.uk/recipes/apple-pie')
  })

  it('does not mistake amounts or abbreviations for web addresses', () => {
    const r = parseRecipeText('Soup\nIngredients\n1.5 cups stock\n2 tsp salt, e.g. kosher\nMethod\nSimmer 10 min.')
    expect(r.sourceUrl).toBeUndefined()
  })

  it('finds the full-recipe link in a caption and leaves shop and social links alone', () => {
    expect(originalRecipeLink('So good!\nFull recipe on the blog: https://myblog.com/crunchwrap\nShop my pan https://amzn.to/x')).toBe('https://myblog.com/crunchwrap')
    expect(originalRecipeLink('Recipe 👉 https://www.instagram.com/p/abc and https://linktr.ee/me')).toBeNull()
    expect(originalRecipeLink('My site https://myblog.com')).toBeNull()
  })

  it('takes a web address from an AI read only when it is one', () => {
    expect(webAddress('www.site.com/pie')).toBe('https://www.site.com/pie')
    expect(webAddress('https://site.com/pie')).toBe('https://site.com/pie')
    expect(webAddress('see the blog')).toBeNull()
    expect(webAddress(null)).toBeNull()
  })

  it('keeps the post as the source and the blog as the original', () => {
    const d = draftToRecipe({ title: 'Wrap', ingredients: [], steps: [], sourceUrl: 'https://www.tiktok.com/@a/video/1', originalUrl: 'https://myblog.com/wrap' })
    expect(d.sourceUrl).toBe('https://www.tiktok.com/@a/video/1')
    expect(d.originalUrl).toBe('https://myblog.com/wrap')
    // A scan that only names the web page: that page is the source.
    const scan = draftToRecipe({ title: 'Bars', ingredients: [], steps: [], originalUrl: 'https://bakingblog.com/bars' })
    expect(scan.sourceUrl).toBe('https://bakingblog.com/bars')
    expect(scan.originalUrl).toBeNull()
    expect(scan.sourceName).toBe('bakingblog.com')
  })
})

describe('recipe photos', () => {
  it('tries the picture, then its fallbacks, without repeats', () => {
    expect(photoCandidates({ image: 'https://a.com/1.jpg', images: ['https://a.com/2.jpg', 'https://a.com/1.jpg', 'img:x'] })).toEqual(['https://a.com/1.jpg', 'https://a.com/2.jpg'])
    expect(photoCandidates({ image: 'img:abc' })).toEqual([])
  })

  it('tells image types apart by their first bytes', () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff]))).toBe('image/jpeg')
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('image/png')
    const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')
    expect(sniffImageType(webp)).toBe('image/webp')
    const avif = new TextEncoder().encode('\0\0\0\x20ftypavif')
    expect(sniffImageType(avif)).toBe('image/avif')
  })
})
