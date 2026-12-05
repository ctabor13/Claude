import { describe, expect, it } from 'vitest'
import { extractRecipeFromHtml } from './html'

const page = (head: string, body = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`
const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`

describe('extractRecipeFromHtml: WP Recipe Maker / Yoast @graph', () => {
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        '@id': 'https://www.example-blog.com/chicken-curry/#article',
        headline: 'Easy Chicken Curry',
        author: { '@id': 'https://www.example-blog.com/#/schema/person/abc' },
        publisher: { '@id': 'https://www.example-blog.com/#organization' },
      },
      {
        '@type': 'WebPage',
        '@id': 'https://www.example-blog.com/chicken-curry/',
        url: 'https://www.example-blog.com/chicken-curry/',
        primaryImageOfPage: { '@id': 'https://www.example-blog.com/chicken-curry/#primaryimage' },
      },
      {
        '@type': 'ImageObject',
        '@id': 'https://www.example-blog.com/chicken-curry/#primaryimage',
        url: 'https://www.example-blog.com/wp-content/uploads/curry.jpg',
        width: 1200,
        height: 800,
      },
      { '@type': 'Organization', '@id': 'https://www.example-blog.com/#organization', name: 'Example Kitchen' },
      { '@type': 'Person', '@id': 'https://www.example-blog.com/#/schema/person/abc', name: 'Jamie Cook' },
      {
        '@type': 'Recipe',
        name: 'Easy Chicken Curry &amp; Rice',
        author: { '@type': 'Person', name: 'Jamie Cook' },
        description: 'A weeknight curry that&#39;s ready in 30 minutes.<br/>Kids love it.',
        datePublished: '2024-01-12T09:00:00+00:00',
        image: [
          'https://www.example-blog.com/wp-content/uploads/curry-500x500.jpg',
          'https://www.example-blog.com/wp-content/uploads/curry-500x375.jpg',
        ],
        recipeYield: ['4', '4 servings'],
        prepTime: 'PT10M',
        cookTime: 'PT20M',
        totalTime: 'PT30M',
        recipeIngredient: [
          '1 tbsp vegetable oil',
          '1 onion, finely chopped',
          '3 cloves garlic, minced',
          '1 lb boneless, skinless chicken thighs, cut into bite-sized pieces',
          '2 tbsp curry powder',
          '1 (14 oz) can coconut milk',
          'Salt &amp; pepper, to taste',
          'Fresh cilantro, for garnish (optional)',
        ],
        recipeInstructions: [
          { '@type': 'HowToStep', text: 'Heat the oil in a large pan over medium heat.', name: 'Heat the oil', url: 'https://www.example-blog.com/chicken-curry/#wprm-recipe-1-step-0-0' },
          { '@type': 'HowToStep', text: 'Add the onion and cook for 5 minutes until soft. Stir in the garlic.' },
          { '@type': 'HowToStep', text: 'Add the chicken and curry powder; cook 5&nbsp;minutes.' },
          { '@type': 'HowToStep', text: 'Pour in the coconut milk and simmer 10-12 minutes. Season and garnish.' },
        ],
        recipeCategory: ['Main Course'],
        recipeCuisine: ['Indian'],
        keywords: 'chicken curry, easy curry, weeknight dinner',
        nutrition: {
          '@type': 'NutritionInformation',
          calories: '450 kcal',
          carbohydrateContent: '12 g',
          proteinContent: '30 g',
          fatContent: '32 g',
          saturatedFatContent: '20 g',
          sodiumContent: '600 mg',
          fiberContent: '3 g',
          sugarContent: '4 g',
          servingSize: '1 serving',
        },
        '@id': 'https://www.example-blog.com/chicken-curry/#recipe',
        isPartOf: { '@id': 'https://www.example-blog.com/chicken-curry/#article' },
        mainEntityOfPage: 'https://www.example-blog.com/chicken-curry/',
      },
    ],
  }
  const html = page(
    `<title>Easy Chicken Curry - Example Kitchen</title><meta property="og:site_name" content="Example Kitchen Blog">${`<script type="application/ld+json" class="yoast-schema-graph">${JSON.stringify(graph)}</script>`}`,
    '<article><h1>Easy Chicken Curry</h1><p>Long story...</p></article>',
  )
  const r = extractRecipeFromHtml(html, 'https://www.example-blog.com/chicken-curry/?utm_source=pin')!

  it('reads the basics and decodes entities', () => {
    expect(r).not.toBeNull()
    expect(r.title).toBe('Easy Chicken Curry & Rice')
    expect(r.description).toBe("A weeknight curry that's ready in 30 minutes. Kids love it.")
    expect(r.servings).toBe(4)
    expect(r.prepMinutes).toBe(10)
    expect(r.cookMinutes).toBe(20)
    expect(r.totalMinutes).toBe(30)
    expect(r.image).toBe('https://www.example-blog.com/wp-content/uploads/curry-500x500.jpg')
  })

  it('parses ingredients', () => {
    expect(r.ingredients).toHaveLength(8)
    expect(r.ingredients[3]).toMatchObject({
      quantity: 1,
      unit: 'lb',
      name: 'boneless, skinless chicken thighs',
      note: 'cut into bite-sized pieces',
    })
    expect(r.ingredients[5]).toMatchObject({ quantity: 1, unit: 'can', name: 'coconut milk', note: '14 oz' })
    expect(r.ingredients[6]).toMatchObject({ quantity: null, name: 'Salt & pepper', note: 'to taste', raw: 'Salt & pepper, to taste' })
    expect(r.ingredients[7]).toMatchObject({ name: 'Fresh cilantro', note: 'for garnish', optional: true })
  })

  it('parses HowToStep instructions', () => {
    expect(r.steps.map((s) => s.text)).toEqual([
      'Heat the oil in a large pan over medium heat.',
      'Add the onion and cook for 5 minutes until soft. Stir in the garlic.',
      'Add the chicken and curry powder; cook 5 minutes.',
      'Pour in the coconut milk and simmer 10-12 minutes. Season and garnish.',
    ])
    expect(r.steps.every((s) => s.group === null)).toBe(true)
  })

  it('reads taxonomy, nutrition and people', () => {
    expect(r.cuisine).toBe('Indian')
    expect(r.course).toBe('dinner')
    expect(r.tags).toEqual(['chicken curry', 'easy curry', 'weeknight dinner', 'main course'])
    expect(r.nutrition).toEqual({ calories: 450, carbs: 12, protein: 30, fat: 32, sodium: 600, fiber: 3, sugar: 4 })
    expect(r.author).toBe('Jamie Cook')
    expect(r.sourceName).toBe('Example Kitchen')
    expect(r.sourceUrl).toBe('https://www.example-blog.com/chicken-curry/?utm_source=pin')
  })
})

describe('extractRecipeFromHtml: plain Recipe object', () => {
  const recipe = {
    '@context': 'http://schema.org',
    '@type': 'Recipe',
    name: 'Classic Pancakes',
    image: { '@type': 'ImageObject', url: '/images/pancakes.jpg', width: 800 },
    recipeYield: '8 pancakes',
    totalTime: 'PT25M',
    recipeIngredient: ['1 ½ cups all-purpose flour', '3 ½ tsp baking powder', '1 tbsp white sugar', '1 ¼ cups milk', '1 egg', '3 tbsp butter, melted'],
    recipeInstructions:
      '<ol><li>In a large bowl, sift together the flour, baking powder and sugar.</li><li>Make a well in the center and pour in the milk, egg and melted butter; mix until smooth.</li><li>Cook on a hot griddle until golden, about 2 minutes per side.</li></ol>',
    author: 'Grandma Jo',
    keywords: ['breakfast', 'Pancakes'],
    recipeCategory: 'Breakfast',
  }
  const r = extractRecipeFromHtml(page(ld(recipe)), 'https://cooking.example.org/recipes/42')!

  it('reads string instructions with HTML lists', () => {
    expect(r.steps.map((s) => s.text)).toEqual([
      'In a large bowl, sift together the flour, baking powder and sugar.',
      'Make a well in the center and pour in the milk, egg and melted butter; mix until smooth.',
      'Cook on a hot griddle until golden, about 2 minutes per side.',
    ])
  })

  it('resolves relative images, string authors and labelled yields', () => {
    expect(r.image).toBe('https://cooking.example.org/images/pancakes.jpg')
    expect(r.author).toBe('Grandma Jo')
    expect(r.servings).toBe(8)
    expect(r.servingsLabel).toBe('pancakes')
    expect(r.totalMinutes).toBe(25)
    expect(r.course).toBe('breakfast')
    expect(r.tags).toEqual(['breakfast', 'pancakes'])
    expect(r.sourceName).toBe('cooking.example.org')
  })

  it('parses unicode-fraction ingredients', () => {
    expect(r.ingredients[0]).toMatchObject({ quantity: 1.5, unit: 'cup', name: 'all-purpose flour' })
    expect(r.ingredients[3]).toMatchObject({ quantity: 1.25, unit: 'cup', name: 'milk' })
  })

  it('handles @type arrays, arrays at the top level and broken JSON', () => {
    const multi = page(
      `<script type="application/ld+json">[{"@type":"WebSite","name":"Site"},{"@type":["Recipe","NewsArticle"],"name":"Soup","recipeIngredient":["1 onion","2 cups stock"],"recipeInstructions":"Chop the onion.\\nSimmer in stock."}]</script>`,
    )
    const soup = extractRecipeFromHtml(multi)!
    expect(soup.title).toBe('Soup')
    expect(soup.steps.map((s) => s.text)).toEqual(['Chop the onion.', 'Simmer in stock.'])
    expect(soup.sourceName).toBe('Site')

    const broken = page(`<script type="application/ld+json">{"@type": "Recipe", "name": "Toast", "recipeIngredient": ["1 slice bread",], "recipeInstructions": ["Toast it
until golden."],}</script>`)
    const toast = extractRecipeFromHtml(broken)!
    expect(toast.title).toBe('Toast')
    expect(toast.steps[0].text).toBe('Toast it until golden.')
  })

  it('finds a Recipe nested under mainEntity', () => {
    const nested = page(ld({ '@type': 'WebPage', mainEntity: { '@type': 'Recipe', name: 'Tea', recipeIngredient: ['1 tea bag'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Steep.' }] } }))
    expect(extractRecipeFromHtml(nested)?.title).toBe('Tea')
  })
})

describe('extractRecipeFromHtml: HowToSection', () => {
  const recipe = {
    '@type': 'Recipe',
    name: 'Lemon Tart',
    image: [{ '@type': 'ImageObject', url: 'https://img.example.com/tart.jpg' }],
    recipeYield: 8,
    recipeIngredient: ['1 ¼ cups flour', '½ cup cold butter', '3 eggs', '½ cup lemon juice'],
    recipeInstructions: [
      {
        '@type': 'HowToSection',
        name: 'Make the crust',
        itemListElement: [
          { '@type': 'HowToStep', text: 'Rub the butter into the flour.' },
          { '@type': 'HowToStep', text: '1. Press into a tart tin and chill 30 minutes.' },
        ],
      },
      {
        '@type': 'HowToSection',
        name: 'Make the filling',
        itemListElement: [{ '@type': 'HowToStep', text: 'Whisk eggs with lemon juice.' }, { '@type': 'HowToStep', text: 'Pour into the crust and bake 25 minutes.' }],
      },
    ],
  }
  const r = extractRecipeFromHtml(page(ld(recipe)))!

  it('uses section names as step groups', () => {
    expect(r.steps).toEqual([
      { text: 'Rub the butter into the flour.', group: 'Make the crust' },
      { text: 'Press into a tart tin and chill 30 minutes.', group: 'Make the crust' },
      { text: 'Whisk eggs with lemon juice.', group: 'Make the filling' },
      { text: 'Pour into the crust and bake 25 minutes.', group: 'Make the filling' },
    ])
  })

  it('reads numeric yields and ImageObject arrays', () => {
    expect(r.servings).toBe(8)
    expect(r.image).toBe('https://img.example.com/tart.jpg')
  })
})

describe('extractRecipeFromHtml: microdata', () => {
  const html = page(
    '<meta property="og:site_name" content="Old School Recipes">',
    `<div itemscope itemtype="http://schema.org/Recipe">
      <h1 itemprop="name">Grandma&rsquo;s Meatloaf</h1>
      <img itemprop="image" src="/img/meatloaf.jpg">
      <span itemprop="author" itemscope itemtype="http://schema.org/Person"><span itemprop="name">Edna</span></span>
      <meta itemprop="prepTime" content="PT15M"><meta itemprop="cookTime" content="PT1H">
      <span itemprop="recipeYield">6 servings</span>
      <ul>
        <li itemprop="recipeIngredient">2 lbs ground beef</li>
        <li itemprop="recipeIngredient">1 cup breadcrumbs</li>
        <li itemprop="ingredients">2 eggs</li>
      </ul>
      <div itemprop="recipeInstructions"><ol><li>Preheat oven to 350°F.</li><li>Mix everything.</li><li>Bake for 1 hour.</li></ol></div>
      <div itemprop="nutrition" itemscope itemtype="http://schema.org/NutritionInformation"><span itemprop="calories">380 calories</span><span itemprop="name">ignored</span></div>
    </div>`,
  )
  const r = extractRecipeFromHtml(html, 'https://oldschool.example.net/meatloaf')!

  it('reads itemprops', () => {
    expect(r.title).toBe('Grandma’s Meatloaf')
    expect(r.image).toBe('https://oldschool.example.net/img/meatloaf.jpg')
    expect(r.author).toBe('Edna')
    expect(r).toMatchObject({ prepMinutes: 15, cookMinutes: 60, totalMinutes: 75, servings: 6 })
    expect(r.ingredients.map((i) => [i.quantity, i.unit, i.name])).toEqual([
      [2, 'lb', 'ground beef'],
      [1, 'cup', 'breadcrumbs'],
      [2, null, 'eggs'],
    ])
    expect(r.steps.map((s) => s.text)).toEqual(['Preheat oven to 350°F.', 'Mix everything.', 'Bake for 1 hour.'])
    expect(r.nutrition).toEqual({ calories: 380 })
    expect(r.sourceName).toBe('Old School Recipes')
  })
})

describe('extractRecipeFromHtml: Open Graph caption pages', () => {
  it('reads an Instagram caption from og:description', () => {
    const caption =
      '12K likes, 345 comments - grandmaskitchen on March 3, 2024: &quot;Lemon garlic salmon 🍋 Dinner in 20 minutes!\n\nIngredients:\n2 salmon fillets\n2 tbsp butter\n3 cloves garlic, minced\n1 lemon\n\nMethod:\n1. Melt the butter with the garlic.\n2. Sear the salmon 4 minutes per side.\n3. Squeeze over the lemon.\n\n#salmon #dinner&quot;'
    const html = page(
      `<meta property="og:title" content="Grandma on Instagram: &quot;Lemon garlic salmon&quot;"><meta property="og:image" content="https://scontent.cdninstagram.com/v/salmon.jpg?x=1&amp;y=2"><meta property="og:description" content="${caption}">`,
      '<div id="react-root"></div>',
    )
    const r = extractRecipeFromHtml(html, 'https://www.instagram.com/p/ABC123/')!
    expect(r).not.toBeNull()
    expect(r.title).toBe('Lemon garlic salmon')
    expect(r.ingredients.map((i) => i.name)).toEqual(['salmon fillets', 'butter', 'garlic', 'lemon'])
    expect(r.steps.map((s) => s.text)).toEqual([
      'Melt the butter with the garlic.',
      'Sear the salmon 4 minutes per side.',
      'Squeeze over the lemon.',
    ])
    expect(r.tags).toEqual(['salmon', 'dinner'])
    expect(r.sourceName).toBe('@grandmaskitchen')
    expect(r.image).toBe('https://scontent.cdninstagram.com/v/salmon.jpg?x=1&y=2')
    expect(r.sourceUrl).toBe('https://www.instagram.com/p/ABC123/')
  })

  it('reads a flattened TikTok caption', () => {
    const caption =
      'TikTok video from Quick Eats (@quickeats): &quot;Garlic noodles 🍜 Ingredients: 🍜 8 oz noodles 🧈 4 tbsp butter 🧄 6 cloves garlic 🥢 2 tbsp soy sauce Instructions: 1. Boil the noodles. 2. Melt butter with garlic. 3. Toss everything together. #noodles #easyrecipe&quot;'
    const html = page(`<meta property="og:title" content="Garlic noodles | TikTok"><meta property="og:description" content="${caption}">`)
    const r = extractRecipeFromHtml(html, 'https://www.tiktok.com/@quickeats/video/123')!
    expect(r.title).toBe('Garlic noodles')
    expect(r.ingredients.map((i) => [i.quantity, i.unit, i.name])).toEqual([
      [8, 'oz', 'noodles'],
      [4, 'tbsp', 'butter'],
      [6, 'clove', 'garlic'],
      [2, 'tbsp', 'soy sauce'],
    ])
    expect(r.steps.map((s) => s.text)).toEqual(['Boil the noodles.', 'Melt butter with garlic.', 'Toss everything together.'])
    expect(r.sourceName).toBe('@quickeats')
    expect(r.tags).toEqual(['noodles', 'easyrecipe'])
  })

  it('falls back to the page text', () => {
    const html = page(
      '<meta property="og:title" content="Simple Hummus | My Blog"><meta property="og:image" content="//cdn.myblog.example/hummus.png">',
      `<nav><a>Home</a><a>Recipes</a></nav>
       <article>
         <h1>Simple Hummus</h1>
         <p>My favourite dip.</p>
         <h2>Ingredients</h2>
         <ul><li>1 can chickpeas, drained</li><li>3 tbsp tahini</li><li>1 lemon, juiced</li><li>1 clove garlic</li></ul>
         <h2>Instructions</h2>
         <ol><li>Blend everything until smooth.</li><li>Season to taste.</li></ol>
       </article>
       <footer>© 2024 My Blog</footer>`,
    )
    const r = extractRecipeFromHtml(html, 'https://myblog.example/hummus')!
    expect(r.title).toBe('Simple Hummus')
    expect(r.ingredients.map((i) => i.name)).toEqual(['chickpeas', 'tahini', 'lemon', 'garlic'])
    expect(r.steps.map((s) => s.text)).toEqual(['Blend everything until smooth.', 'Season to taste.'])
    expect(r.image).toBe('https://cdn.myblog.example/hummus.png')
    expect(r.sourceName).toBe('myblog.example')
  })

  it('returns null when nothing looks like a recipe', () => {
    const html = page('<meta property="og:title" content="About us"><meta property="og:description" content="We are a small team.">', '<main><p>Hello world.</p></main>')
    expect(extractRecipeFromHtml(html)).toBeNull()
    expect(extractRecipeFromHtml('')).toBeNull()
  })
})

describe('recipe pictures', () => {
  const card = (image: unknown, head = '') =>
    page(`${head}<script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: 'Crunchwrap', image, recipeIngredient: ['1 tortilla', '1 cup beef'], recipeInstructions: ['Fold it.'] })}</script>`, '')

  it('picks the full-size upload over the square crops a recipe card lists first, and keeps the rest to fall back on', () => {
    const r = extractRecipeFromHtml(
      card(
        ['https://airfried.com/wp-content/uploads/wrap-225x225.jpg', 'https://airfried.com/wp-content/uploads/wrap-260x195.jpg', 'https://airfried.com/wp-content/uploads/wrap.jpg'],
        '<meta property="og:image" content="https://airfried.com/wp-content/uploads/wrap-1200x630.jpg">',
      ),
      'https://airfried.com/homemade-crunchwrap/',
    )!
    expect(r.image).toBe('https://airfried.com/wp-content/uploads/wrap.jpg')
    expect(r.images).toEqual([
      'https://airfried.com/wp-content/uploads/wrap-260x195.jpg',
      'https://airfried.com/wp-content/uploads/wrap-225x225.jpg',
      'https://airfried.com/wp-content/uploads/wrap-1200x630.jpg',
    ])
  })

  it('ranks image objects by their size, decodes &amp; and skips SVG logos', () => {
    const r = extractRecipeFromHtml(
      card(
        [
          { '@type': 'ImageObject', url: 'https://cdn.example.com/small.jpg', width: 300, height: 200 },
          { '@type': 'ImageObject', url: 'https://cdn.example.com/big.jpg?w=1&amp;h=2', width: 1600, height: 900 },
        ],
        '<meta property="og:image" content="https://example.com/logo.svg">',
      ),
      'https://example.com/r',
    )!
    expect(r.image).toBe('https://cdn.example.com/big.jpg?w=1&h=2')
    expect(r.images).toEqual(['https://cdn.example.com/small.jpg'])
  })
})
