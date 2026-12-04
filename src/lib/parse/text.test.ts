import { describe, expect, it } from 'vitest'
import { parseRecipeText } from './text'

const names = (r: ReturnType<typeof parseRecipeText>) => r.ingredients.map((i) => i.name)
const stepTexts = (r: ReturnType<typeof parseRecipeText>) => r.steps.map((s) => s.text)

describe('parseRecipeText: Instagram caption', () => {
  const caption = `Creamy Garlic Parmesan Pasta 🍝✨ Ready in 20 minutes!

Serves 4

Ingredients:
🍝 8 oz spaghetti
🧈 2 tbsp butter
🧄 4 cloves garlic, minced
🥛 1 cup heavy cream
🧀 1/2 cup grated parmesan
🧂 salt & pepper

Instructions:
1️⃣ Cook pasta according to package directions.
2️⃣ Melt butter, add garlic and cook 1 minute.
3️⃣ Add cream and parmesan, simmer 5 minutes.
4️⃣ Toss with pasta and enjoy! 😋

Recipe by @grandmaskitchen
Save this for later 📌 #pasta #EasyRecipes #dinnerideas`

  const r = parseRecipeText(caption)

  it('finds the title without emoji or tagline', () => {
    expect(r.title).toBe('Creamy Garlic Parmesan Pasta')
    expect(r.description).toBe('Ready in 20 minutes!')
    expect(r.totalMinutes).toBe(20)
  })

  it('reads servings, tags and credit', () => {
    expect(r.servings).toBe(4)
    expect(r.tags).toEqual(['pasta', 'easyrecipes', 'dinnerideas'])
    expect(r.sourceName).toBe('@grandmaskitchen')
  })

  it('parses ingredients without the emoji bullets', () => {
    expect(names(r)).toEqual(['spaghetti', 'butter', 'garlic', 'heavy cream', 'grated parmesan', 'salt & pepper'])
    expect(r.ingredients[0]).toMatchObject({ quantity: 8, unit: 'oz', raw: '🍝 8 oz spaghetti' })
    expect(r.ingredients[2]).toMatchObject({ quantity: 4, unit: 'clove', note: 'minced' })
  })

  it('parses numbered steps with keycap emoji', () => {
    expect(stepTexts(r)).toEqual([
      'Cook pasta according to package directions.',
      'Melt butter, add garlic and cook 1 minute.',
      'Add cream and parmesan, simmer 5 minutes.',
      'Toss with pasta and enjoy!',
    ])
  })
})

describe('parseRecipeText: blog copy (recipe card)', () => {
  const blog = `Easy Banana Bread
This easy banana bread recipe is moist, tender and full of flavor.
Jump to Recipe
Print Recipe
Prep Time 10 minutes
Cook Time 1 hour
Servings 10 slices
Ingredients
1x2x3x
US Customary Metric
▢ 3 ripe bananas mashed
▢ 1/3 cup melted butter
▢ 1 teaspoon baking soda
▢ Pinch of salt
▢ 3/4 cup sugar
▢ 1 large egg, beaten
▢ 1 teaspoon vanilla extract
▢ 1 1/2 cups all-purpose flour
Instructions
Preheat the oven to 350°F (175°C), and butter a 4x8-inch loaf
pan.
In a mixing bowl, mash the ripe bananas with a fork until
completely smooth. Stir the melted butter into the mashed bananas.
Mix in the baking soda and salt. Stir in the sugar, beaten egg, and
vanilla extract. Mix in the flour.
Pour the batter into your prepared loaf pan. Bake for 55 minutes to 1
hour at 350°F (175°C), until a tester inserted into the center comes out clean.
Notes
Freezes well for up to 3 months.
Nutrition
Calories: 240kcal | Carbohydrates: 35g | Protein: 3g | Fat: 10g | Sodium: 180mg | Sugar: 18g
Course: Breakfast, Snack
Cuisine: American
Keyword: banana bread, quick bread
Did you make this recipe? Tag @site on Instagram`

  const r = parseRecipeText(blog)

  it('reads the header and meta', () => {
    expect(r.title).toBe('Easy Banana Bread')
    expect(r.description).toBe('This easy banana bread recipe is moist, tender and full of flavor.')
    expect(r.prepMinutes).toBe(10)
    expect(r.cookMinutes).toBe(60)
    expect(r.totalMinutes).toBe(70)
    expect(r.servings).toBe(10)
    expect(r.servingsLabel).toBe('slices')
    expect(r.cuisine).toBe('American')
    expect(r.course).toBe('breakfast')
    expect(r.tags).toEqual(expect.arrayContaining(['banana bread', 'quick bread', 'breakfast']))
  })

  it('parses the ingredients and skips toggles', () => {
    expect(names(r)).toEqual([
      'ripe bananas',
      'melted butter',
      'baking soda',
      'salt',
      'sugar',
      'large egg',
      'vanilla extract',
      'all-purpose flour',
    ])
    expect(r.ingredients[0].note).toBe('mashed')
    expect(r.ingredients[3]).toMatchObject({ quantity: 1, unit: 'pinch' })
  })

  it('joins hard-wrapped steps', () => {
    expect(stepTexts(r)).toEqual([
      'Preheat the oven to 350°F (175°C), and butter a 4x8-inch loaf pan.',
      'In a mixing bowl, mash the ripe bananas with a fork until completely smooth. Stir the melted butter into the mashed bananas.',
      'Mix in the baking soda and salt. Stir in the sugar, beaten egg, and vanilla extract. Mix in the flour.',
      'Pour the batter into your prepared loaf pan. Bake for 55 minutes to 1 hour at 350°F (175°C), until a tester inserted into the center comes out clean.',
    ])
  })

  it('reads the nutrition block', () => {
    expect(r.nutrition).toEqual({ calories: 240, carbs: 35, protein: 3, fat: 10, sodium: 180, sugar: 18 })
  })
})

describe('parseRecipeText: typed note without headings', () => {
  it('classifies lines', () => {
    const r = parseRecipeText(`Grandma's pancakes
2 cups flour
2 eggs
1.5 cups milk
pinch of salt
mix everything
fry in butter until golden`)
    expect(r.title).toBe("Grandma's pancakes")
    expect(names(r)).toEqual(['flour', 'eggs', 'milk', 'salt'])
    expect(stepTexts(r)).toEqual(['mix everything', 'fry in butter until golden'])
  })

  it('handles numbered steps and sub-headings without main headings', () => {
    const r = parseRecipeText(`Lemon Bars

For the crust:
1 cup flour
1/2 cup butter, softened
1/4 cup powdered sugar

For the filling:
2 eggs
1 cup sugar
3 tbsp lemon juice

1. Press the crust into a pan and bake 15 minutes.
2. Whisk the filling and pour over the crust.
3. Bake 20 minutes more.`)
    expect(r.title).toBe('Lemon Bars')
    expect(r.ingredients.map((i) => [i.name, i.group])).toEqual([
      ['flour', 'For the crust'],
      ['butter', 'For the crust'],
      ['powdered sugar', 'For the crust'],
      ['eggs', 'For the filling'],
      ['sugar', 'For the filling'],
      ['lemon juice', 'For the filling'],
    ])
    expect(stepTexts(r)).toEqual([
      'Press the crust into a pan and bake 15 minutes.',
      'Whisk the filling and pour over the crust.',
      'Bake 20 minutes more.',
    ])
  })
})

describe('parseRecipeText: headings', () => {
  it('accepts heading variants', () => {
    for (const [ing, step] of [
      ['INGREDIENTS', 'DIRECTIONS'],
      ['🛒 Ingredients:', '👩‍🍳 Method:'],
      ['## Ingredients', '## Steps'],
      ['**Ingredients**', '**Preparation**'],
      ["What you'll need", 'How to make it:'],
    ]) {
      const r = parseRecipeText(`Toast\n${ing}\n2 slices bread\n1 tbsp butter\n${step}\nToast the bread.\nSpread with butter.`)
      expect([ing, names(r)]).toEqual([ing, ['bread', 'butter']])
      expect([step, stepTexts(r)]).toEqual([step, ['Toast the bread.', 'Spread with butter.']])
    }
  })

  it('reads inline lists after a heading', () => {
    const r = parseRecipeText('Quick salad\nIngredients: 2 tomatoes, 1 cucumber, 1/4 red onion\nMethod: Chop everything. Toss with olive oil and salt.')
    expect(names(r)).toEqual(['tomatoes', 'cucumber', 'red onion'])
    expect(stepTexts(r)).toEqual(['Chop everything. Toss with olive oil and salt.'])
  })

  it('reads servings from the heading', () => {
    const r = parseRecipeText('Soup\nIngredients (serves 6)\n1 onion\nInstructions\nCook it.')
    expect(r.servings).toBe(6)
  })

  it('uses "Ingredients for the X" as a group', () => {
    const r = parseRecipeText('Cake\nIngredients for the cake:\n2 cups flour\nIngredients for the frosting:\n1 cup butter\nMethod\nBake the cake.')
    expect(r.ingredients.map((i) => [i.name, i.group])).toEqual([
      ['flour', 'For the cake'],
      ['butter', 'For the frosting'],
    ])
  })

  it('groups steps under sub-headings', () => {
    const r = parseRecipeText(`Pizza
Ingredients
500 g flour
Instructions
Make the dough:
Mix flour and water.
Knead 10 minutes.
Assemble:
Top and bake.`)
    expect(r.steps).toEqual([
      { text: 'Mix flour and water.', group: 'Make the dough' },
      { text: 'Knead 10 minutes.', group: 'Make the dough' },
      { text: 'Top and bake.', group: 'Assemble' },
    ])
  })

  it('ignores notes and equipment sections', () => {
    const r = parseRecipeText('Rice\nIngredients\n1 cup rice\nEquipment\nRice cooker\nInstructions\nCook the rice.\nNotes\nUse jasmine rice for best results.')
    expect(names(r)).toEqual(['rice'])
    expect(stepTexts(r)).toEqual(['Cook the rice.'])
  })

  it('treats "Note:" lines as remarks, not sections', () => {
    const r = parseRecipeText('Tea\nIngredients\n1 tea bag\nNote: any tea works\n1 cup water\nSteps\nSteep 3 minutes.')
    expect(names(r)).toEqual(['tea bag', 'water'])
  })

  it('keeps the most complete of repeated sections', () => {
    const r = parseRecipeText(`Best Brownies
Here is my story about brownies.
Ingredients
You only need butter, sugar and chocolate for these.
Instructions
First you melt everything, it's easy.
Recipe card
Ingredients
1 cup butter
2 cups sugar
4 oz chocolate
Instructions
Melt the butter and chocolate.
Stir in the sugar and bake.`)
    expect(names(r)).toEqual(['butter', 'sugar', 'chocolate'])
    expect(stepTexts(r)).toEqual(['Melt the butter and chocolate.', 'Stir in the sugar and bake.'])
  })

  it('infers steps after an ingredient list without a steps heading', () => {
    const r = parseRecipeText(`Overnight oats
Ingredients:
1/2 cup oats
1/2 cup milk

Mix the oats and milk in a jar.
Refrigerate overnight.`)
    expect(names(r)).toEqual(['oats', 'milk'])
    expect(stepTexts(r)).toEqual(['Mix the oats and milk in a jar.', 'Refrigerate overnight.'])
  })

  it('reads ingredients before a steps heading when there is no ingredient heading', () => {
    const r = parseRecipeText('Eggs on toast\n2 eggs\n1 slice bread\nDirections\nFry the eggs.\nServe on toast.')
    expect(names(r)).toEqual(['eggs', 'bread'])
    expect(stepTexts(r)).toEqual(['Fry the eggs.', 'Serve on toast.'])
  })
})

describe('parseRecipeText: steps', () => {
  it('strips different numbering styles', () => {
    const r = parseRecipeText('X\nIngredients\n1 egg\nSteps\nStep 1: Crack the egg.\n2) Whisk it.\n(3) Cook it.\n4 - Eat.')
    expect(stepTexts(r)).toEqual(['Crack the egg.', 'Whisk it.', 'Cook it.', 'Eat.'])
  })

  it('handles "Step 1" on its own line', () => {
    const r = parseRecipeText('X\nIngredients\n1 egg\nMethod\nStep 1\nCrack the egg\ninto a bowl\nStep 2\nWhisk well')
    expect(stepTexts(r)).toEqual(['Crack the egg into a bowl', 'Whisk well'])
  })

  it('joins continuation lines of numbered steps', () => {
    const r = parseRecipeText('X\nIngredients\n1 egg\nInstructions\n1. Preheat the oven to 350F and grease\na 9x13 pan.\n2. Mix the flour and sugar.')
    expect(stepTexts(r)).toEqual(['Preheat the oven to 350F and grease a 9x13 pan.', 'Mix the flour and sugar.'])
  })

  it('keeps unpunctuated typed steps apart', () => {
    const r = parseRecipeText('X\nIngredients\n1 egg\nMethod\nboil water\nadd the egg\ncook 7 minutes')
    expect(stepTexts(r)).toEqual(['boil water', 'add the egg', 'cook 7 minutes'])
  })

  it('splits steps numbered inline on one line', () => {
    const r = parseRecipeText('X\nIngredients\n1 egg\nMethod\n1. Boil water. 2. Add the egg. 3. Cook 7 minutes.')
    expect(stepTexts(r)).toEqual(['Boil water.', 'Add the egg.', 'Cook 7 minutes.'])
  })

  it('splits one long paragraph into sentences', () => {
    const para =
      'Heat the oil in a large pot over medium heat. Add the onion and cook until soft, about 5 minutes. Stir in the garlic and spices and cook for 1 minute. Pour in the tomatoes and stock, bring to a boil, then simmer for 20 minutes.'
    const r = parseRecipeText(`Soup\nIngredients\n1 onion\nMethod\n${para}`)
    expect(r.steps).toHaveLength(4)
    expect(r.steps[1].text).toBe('Add the onion and cook until soft, about 5 minutes.')
  })
})

describe('parseRecipeText: metadata', () => {
  it('reads servings in many forms', () => {
    expect(parseRecipeText('A\nServes 4-6').servings).toBe(4)
    expect(parseRecipeText('A\nYield: 12 cookies')).toMatchObject({ servings: 12, servingsLabel: 'cookies' })
    expect(parseRecipeText('A\nMakes 2 loaves')).toMatchObject({ servings: 2, servingsLabel: 'loaves' })
    expect(parseRecipeText('A\nServings: 4 people')).toMatchObject({ servings: 4 })
    expect(parseRecipeText('A\nServings: 4 people').servingsLabel).toBeUndefined()
    expect(parseRecipeText('A\nMakes two dozen cookies')).toMatchObject({ servings: 24, servingsLabel: 'cookies' })
    expect(parseRecipeText('A\n4 servings').servings).toBe(4)
  })

  it('reads times in many forms', () => {
    const r = parseRecipeText('A\nPrep time: 15 mins | Cook time: 1 hr | Total time: 1 hr 15 mins')
    expect(r).toMatchObject({ prepMinutes: 15, cookMinutes: 60, totalMinutes: 75 })
    expect(parseRecipeText('A\nPrep: 10 min Cook: 20 min')).toMatchObject({ prepMinutes: 10, cookMinutes: 20, totalMinutes: 30 })
    expect(parseRecipeText('A\nReady in 45 minutes').totalMinutes).toBe(45)
    expect(parseRecipeText('A\n⏱ Prep: 5 mins').prepMinutes).toBe(5)
  })

  it('does not take steps for metadata', () => {
    const r = parseRecipeText('A\nIngredients\n1 egg\nMethod\nCook for 10 minutes.\nThis makes 12 muffins.')
    expect(r.cookMinutes).toBeUndefined()
    expect(r.servings).toBeUndefined()
    expect(r.steps).toHaveLength(2)
  })

  it('collects URLs', () => {
    const r = parseRecipeText('Pie\nSource: https://example.com/pie-recipe\nhttps://cdn.example.com/pie.jpg\nIngredients\n1 pie crust')
    expect(r.sourceUrl).toBe('https://example.com/pie-recipe')
    expect(r.image).toBe('https://cdn.example.com/pie.jpg')
    expect(names(r)).toEqual(['pie crust'])
  })

  it('removes hashtags from text and keeps them as tags', () => {
    const r = parseRecipeText('Best #vegan chili #easy\nIngredients\n1 can beans #protein')
    expect(r.title).toBe('Best chili')
    expect(r.tags).toEqual(['vegan', 'easy', 'protein'])
    expect(r.ingredients[0].name).toBe('beans')
  })

  it('reads credits and authors', () => {
    expect(parseRecipeText('A\nRecipe by Jane Doe').author).toBe('Jane Doe')
    expect(parseRecipeText('A\nAdapted from Serious Eats').sourceName).toBe('Serious Eats')
    expect(parseRecipeText('A\nvia @chef.mike').sourceName).toBe('@chef.mike')
  })

  it('title-cases shouting titles', () => {
    expect(parseRecipeText('CHOCOLATE CHIP COOKIES\nIngredients\n1 cup flour').title).toBe('Chocolate Chip Cookies')
  })

  it('uses the first sentence of a long first line as the title', () => {
    const r = parseRecipeText(
      'The creamiest garlic pasta you will ever make! It takes twenty minutes and only uses pantry staples you already have at home.\nIngredients\n1 lb pasta',
    )
    expect(r.title).toBe('The creamiest garlic pasta you will ever make')
    expect(r.description).toBe('It takes twenty minutes and only uses pantry staples you already have at home.')
  })
})

describe('parseRecipeText: edge cases', () => {
  it('handles empty and junk input', () => {
    expect(parseRecipeText('')).toEqual({ ingredients: [], steps: [] })
    expect(parseRecipeText('   \n\n  ')).toEqual({ ingredients: [], steps: [] })
  })

  it('handles CRLF line endings and NBSP', () => {
    const r = parseRecipeText('Toast\r\nIngredients\r\n2\u00a0slices bread\r\nMethod\r\nToast it.')
    expect(names(r)).toEqual(['bread'])
    expect(r.ingredients[0].unit).toBe('slice')
  })

  it('does not treat all-caps ingredient lists as headers', () => {
    const r = parseRecipeText('PANCAKES\nINGREDIENTS\n2 CUPS FLOUR\nSALT\nMILK\nMETHOD\nMIX AND FRY.')
    expect(names(r)).toEqual(['FLOUR', 'SALT', 'MILK'])
    expect(stepTexts(r)).toEqual(['MIX AND FRY.'])
  })
})
