// What a recipe is, read from its words: course, time, proteins, whether it is meatless or sweet, its cuisine. The
// organizer matches cookbooks against these (concepts.ts) and learns from them (learn.ts). Pure, and cached per recipe
// object, so scoring a whole library more than once costs nothing extra.
import type { Course, Recipe } from '../../types'
import { norm, phrases } from './text'

export interface Signals {
  /** normalized text: the title, the tags, the description, the ingredient names, the method and notes */
  title: string
  tags: string
  desc: string
  ings: string
  steps: string
  /** title + tags: what the cook said it is */
  head: string
  /** cuisine as written (canonical), or null */
  cuisine: string | null
  /** cuisine read from the title and ingredients when none is written */
  guessedCuisine: string | null
  /** the course as written, or read from the title */
  course: Course | null
  /** total time (prep + cook when no total is given) */
  minutes: number | null
  servings: number
  hasIngredients: boolean
  meat: boolean
  /** fish or shellfish as an ingredient */
  seafood: boolean
  /** something from an animal in a supporting role: chicken stock, fish sauce, anchovies in a dressing */
  animalDerived: boolean
  dairy: boolean
  egg: boolean
  honey: boolean
  /** main proteins: chicken, beef, pork, lamb, turkey, duck, seafood, tofu, legumes */
  proteins: Set<string>
  /** a real amount of sugar (2 tablespoons or more), or chocolate */
  sugar: boolean
  flour: boolean
  leavening: boolean
  /** a cake, cookie, pudding or other sweet thing */
  sweet: boolean
  /** a main meal: dinner or lunch, or a dish with a protein that isn't sweet or a drink */
  main: boolean
  soup: boolean
  pasta: boolean
}

const cache = new WeakMap<Recipe, Signals>()

/** The recipe's signals (cached for this recipe object). */
export function signalsOf(r: Recipe): Signals {
  let s = cache.get(r)
  if (!s) {
    s = read(r)
    cache.set(r, s)
  }
  return s
}

// ---------------------------------------------------------------------------------------------------------------
// Ingredients
// ---------------------------------------------------------------------------------------------------------------

/** Meat that isn't meat: "vegan sausage", "vegetable or chicken stock", "mushroom or beef broth". */
const MEAT_FREE = /\b(vegan|vegetarian|veggie|plant based|meatless|meat free|beyond|impossible|tofu|tempeh|seitan|soy)\b|\b(vegetable|mushroom|veggie) or\b|\bor (vegetable|mushroom|veggie)\b/
/** Words that name an animal but aren't one: goat cheese, oyster mushrooms. */
const notAnimal = (t: string) => t.replace(/\bgoats? (cheese|milk|curd)\b/g, ' ').replace(/\boyster mushrooms?\b/g, ' ')
const STOCKISH = /\b(stock|broth|bouillon|base|gravy|drippings|fat|bones?|lard|schmaltz|gelatin)\b/
const PROTEIN: [string, RegExp][] = [
  ['chicken', phrases(['chicken', 'poussin', 'cornish hen'])],
  ['beef', phrases(['beef', 'steak', 'brisket', 'chuck', 'sirloin', 'ribeye', 'rib eye', 'short rib', 'oxtail', 'veal', 'flank', 'filet mignon', 'tenderloin steak', 'skirt steak'])],
  ['pork', phrases(['pork', 'bacon', 'ham', 'prosciutto', 'pancetta', 'guanciale', 'chorizo', 'sausage', 'salami', 'pepperoni', 'lardon', 'canadian bacon', 'spare rib', 'baby back rib'])],
  ['lamb', phrases(['lamb', 'mutton', 'goat'])],
  ['turkey', phrases(['turkey'])],
  ['duck', phrases(['duck', 'goose', 'venison', 'rabbit', 'quail', 'bison'])],
  ['meat', phrases(['meat', 'meatball', 'ground meat', 'mince'])],
]
const SEAFOOD = phrases([
  'fish', 'salmon', 'tuna', 'cod', 'halibut', 'tilapia', 'trout', 'sea bass', 'bass', 'snapper', 'mackerel', 'sardine', 'anchovy', 'anchovies',
  'shrimp', 'prawn', 'scallop', 'crab', 'lobster', 'mussel', 'clam', 'oyster', 'squid', 'calamari', 'octopus', 'haddock', 'mahi mahi',
  'swordfish', 'pollock', 'catfish', 'monkfish', 'sole', 'branzino', 'seafood', 'shellfish', 'crawfish', 'langoustine',
])
const FISH_DERIVED = phrases(['fish sauce', 'oyster sauce', 'anchovy paste', 'dashi', 'bonito', 'shrimp paste', 'fish stock', 'clam juice', 'nam pla'])
const NOT_DAIRY = /\b(peanut|almond|cashew|nut|apple|cocoa|shea|seed|sunflower|vegan|plant) butter\b|\bbutter (beans?|lettuce)\b|\bbutternut\b|\b(coconut|almond|oat|soy|rice|cashew|hemp|plant) (milk|cream|yogurt|yoghurt)\b|\bcream of (tartar|coconut)\b|\b(vegan|dairy free|plant based) (cheese|butter|cream|yogurt)\b|\bbuttery\b/g
const DAIRY = phrases([
  'milk', 'butter', 'cream', 'cheese', 'yogurt', 'yoghurt', 'parmesan', 'parmigiano', 'mozzarella', 'feta', 'ricotta', 'cheddar', 'ghee',
  'buttermilk', 'mascarpone', 'creme fraiche', 'sour cream', 'half and half', 'paneer', 'halloumi', 'gruyere', 'brie', 'pecorino', 'cotija',
  'queso', 'kefir', 'custard', 'whey', 'cream cheese', 'burrata', 'gouda', 'emmental', 'provolone', 'manchego', 'labneh', 'quark',
])
const EGG = /\beggs?\b|\begg (yolks?|whites?)\b|\byolks?\b|\bmayonnaise\b|\bmayo\b|\bmeringue\b/
const LEGUME = phrases(['tofu', 'tempeh', 'seitan', 'chickpea', 'garbanzo', 'lentil', 'black bean', 'kidney bean', 'pinto bean', 'cannellini', 'white bean', 'butter bean', 'edamame', 'split pea', 'dal', 'dhal'])
const SUGARY = /\b(sugar|honey|maple syrup|molasses|golden syrup|agave|condensed milk|corn syrup|treacle|date syrup)\b/
const CHOCOLATE = /\b(chocolate|cocoa|cacao|nutella|sprinkles|marshmallows?|dulce de leche|caramel|toffee|white chocolate)\b/
const FLOUR = /\b(flour|self raising|self rising|cake mix|graham crackers?|ladyfingers?|savoiardi|puff pastry|pie crust|shortcrust)\b/
const LEAVENING = /\b(baking powder|baking soda|bicarbonate|bicarb|yeast|sourdough starter)\b/

/** Tablespoons of an ingredient line, roughly (for "is there real sugar in this"). Unknown amounts count as none. */
function tablespoons(q: number | null | undefined, unit: string | null | undefined): number {
  if (q == null) return 0
  switch (unit) {
    case 'cup':
      return q * 16
    case 'tbsp':
      return q
    case 'tsp':
      return q / 3
    case 'g':
      return q / 12.5
    case 'kg':
      return q * 80
    case 'ml':
      return q / 15
    case 'l':
      return q * 66
    case 'oz':
      return q * 2
    case 'lb':
      return q * 32
    default:
      return unit ? 0 : q * 2
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Course, cuisine
// ---------------------------------------------------------------------------------------------------------------

const DESSERT_TITLE = phrases([
  'cake', 'cupcake', 'cookie', 'brownie', 'blondie', 'tart', 'crumble', 'cobbler', 'pudding', 'ice cream', 'gelato', 'sorbet',
  'cheesecake', 'fudge', 'mousse', 'panna cotta', 'tiramisu', 'donut', 'doughnut', 'macaron', 'meringue', 'pavlova', 'truffle',
  'shortbread', 'biscotti', 'galette', 'clafoutis', 'trifle', 'dessert', 'candy', 'lava cake', 'souffle', 'creme brulee', 'eclair',
  'profiterole', 'baklava', 'churro', 'parfait', 'sundae', 'popsicle', 'lemon bar', 'bars', 'cinnamon roll', 'sticky bun', 'babka',
  'pie', 'brittle', 'flan', 'custard', 'whoopie pie', 'snickerdoodle', 'scone', 'muffin', 'banana bread', 'zucchini bread', 'crisp',
])
const DRINK_TITLE = phrases([
  'smoothie', 'latte', 'coffee', 'tea', 'lemonade', 'cocktail', 'mocktail', 'margarita', 'mojito', 'spritz', 'sangria', 'punch', 'juice',
  'milkshake', 'shake', 'hot chocolate', 'chai', 'negroni', 'martini', 'old fashioned', 'eggnog', 'kombucha', 'cold brew', 'frappe',
  'horchata', 'lassi', 'cider', 'toddy', 'mulled wine', 'daiquiri', 'paloma', 'spritzer', 'iced tea', 'agua fresca',
])
const BREAKFAST_TITLE = phrases([
  'pancake', 'waffle', 'french toast', 'oats', 'oatmeal', 'porridge', 'granola', 'muesli', 'smoothie bowl', 'omelet', 'omelette',
  'frittata', 'scramble', 'scrambled eggs', 'eggs benedict', 'benedict', 'shakshuka', 'hash brown', 'breakfast', 'brunch', 'bagel',
  'crepe', 'quiche', 'avocado toast', 'toast', 'parfait', 'chia pudding', 'huevos', 'chilaquiles', 'dutch baby', 'fried eggs',
  'poached eggs', 'egg muffin', 'egg bites', 'breakfast burrito', 'congee', 'kedgeree', 'baked eggs', 'soft boiled eggs', 'jammy eggs',
])
const SOUP_TITLE = phrases([
  'soup', 'stew', 'chowder', 'chili', 'chilli', 'bisque', 'broth', 'ramen', 'pho', 'gumbo', 'minestrone', 'gazpacho', 'pozole',
  'laksa', 'congee', 'bouillabaisse', 'goulash', 'dal', 'dhal', 'stock', 'cioppino', 'consomme', 'borscht', 'tagine',
])
const PASTA = phrases([
  'pasta', 'spaghetti', 'linguine', 'penne', 'lasagna', 'lasagne', 'macaroni', 'noodle', 'gnocchi', 'ravioli', 'orzo', 'rigatoni',
  'fettuccine', 'tagliatelle', 'pappardelle', 'tortellini', 'farfalle', 'fusilli', 'bucatini', 'orecchiette', 'ziti', 'udon', 'soba',
  'lo mein', 'pad thai', 'mac and cheese', 'cacio e pepe', 'carbonara', 'bolognese',
])

/** Cuisines as written ("Italian-American", "Sichuan", "Tex-Mex") -> one name per family. */
const CUISINE_ALIASES: [RegExp, string][] = [
  [/\b(italian|tuscan|sicilian|roman|neapolitan)\b/, 'italian'],
  [/\b(mexican|tex mex|oaxacan|yucatan)\b/, 'mexican'],
  [/\b(thai)\b/, 'thai'],
  [/\b(indian|punjabi|south indian|bengali|goan|kerala)\b/, 'indian'],
  [/\b(chinese|sichuan|szechuan|cantonese|hunan|shanghai|taiwanese|hong kong)\b/, 'chinese'],
  [/\b(japanese)\b/, 'japanese'],
  [/\b(korean)\b/, 'korean'],
  [/\b(vietnamese)\b/, 'vietnamese'],
  [/\b(filipino|indonesian|malaysian|singaporean|burmese|cambodian|laotian)\b/, 'southeast asian'],
  [/\b(french|provencal|parisian)\b/, 'french'],
  [/\b(greek)\b/, 'greek'],
  [/\b(spanish|catalan|basque)\b/, 'spanish'],
  [/\b(middle eastern|lebanese|israeli|persian|iranian|turkish|syrian|palestinian|levantine|iraqi)\b/, 'middle eastern'],
  [/\b(north african|moroccan|tunisian|algerian|egyptian)\b/, 'north african'],
  [/\b(ethiopian|nigerian|west african|east african|south african|african)\b/, 'african'],
  [/\b(caribbean|jamaican|cuban|puerto rican|haitian|trinidadian|dominican)\b/, 'caribbean'],
  [/\b(peruvian|brazilian|argentinian|argentine|colombian|venezuelan|chilean|latin american|latin)\b/, 'latin american'],
  [/\b(british|english|scottish|irish|welsh)\b/, 'british'],
  [/\b(german|austrian|polish|hungarian|ukrainian|russian|czech|eastern european|scandinavian|swedish|danish|norwegian|nordic)\b/, 'european'],
  [/\b(american|southern|cajun|creole|new england|californian|hawaiian|soul food)\b/, 'american'],
  [/\b(mediterranean)\b/, 'mediterranean'],
  [/\b(asian|pan asian|fusion)\b/, 'asian'],
]

export function canonicalCuisine(c: string | null | undefined): string | null {
  const n = norm(c)
  if (!n) return null
  for (const [re, name] of CUISINE_ALIASES) if (re.test(n)) return name
  return n
}

/** Telltale ingredients and dish names, for a recipe that doesn't say its cuisine. */
const CUISINE_HINTS: [string, RegExp][] = [
  ['korean', /\b(gochujang|gochugaru|kimchi|bulgogi|bibimbap|japchae|doenjang|tteokbokki)\b/],
  ['japanese', /\b(miso|mirin|dashi|nori|sake|teriyaki|ramen|udon|soba|katsu|tonkatsu|yakitori|furikake|matcha|onigiri|sushi|tempura|ponzu|okonomiyaki)\b/],
  ['thai', /\b(lemongrass|galangal|thai basil|makrut|kaffir|curry paste|pad thai|tom yum|tom kha|larb|massaman|panang|nam pla)\b/],
  ['vietnamese', /\b(pho|banh mi|rice paper|nuoc cham|vermicelli bowl|bun cha)\b/],
  ['indian', /\b(garam masala|masala|tikka|paneer|curry leaves|naan|biryani|dal|dhal|korma|vindaloo|tandoori|chana|saag|aloo|raita|chutney|ghee|fenugreek|asafoetida)\b/],
  ['chinese', /\b(hoisin|shaoxing|five spice|sichuan|szechuan|bok choy|doubanjiang|chow mein|lo mein|fried rice|kung pao|dumplings?|bao|char siu|mapo|wonton|oyster sauce)\b/],
  ['mexican', /\b(tortillas?|tacos?|enchiladas?|burritos?|quesadillas?|salsa|jalapenos?|chipotle|guajillo|ancho|pasilla|queso fresco|cotija|tomatillo|pozole|mole|birria|carnitas|elote|tostadas?|fajitas?|nachos)\b/],
  ['italian', /\b(parmesan|parmigiano|pecorino|mozzarella|risotto|pancetta|prosciutto|guanciale|marinara|pesto|gnocchi|polenta|ricotta|bolognese|carbonara|lasagna|lasagne|tiramisu|bruschetta|focaccia|arborio|spaghetti|linguine|penne|rigatoni|pizza|caprese|osso buco|cacio e pepe|mascarpone)\b/],
  ['greek', /\b(tzatziki|kalamata|gyros?|souvlaki|spanakopita|moussaka|feta and oregano|halloumi)\b/],
  ['middle eastern', /\b(tahini|zaatar|za atar|sumac|pomegranate molasses|hummus|falafel|shawarma|tabbouleh|fattoush|labneh|baharat|freekeh)\b/],
  ['north african', /\b(harissa|ras el hanout|tagine|couscous|preserved lemons?|shakshuka|chermoula)\b/],
  ['french', /\b(gruyere|bourguignon|coq au vin|ratatouille|croque|crepes?|quiche|beurre blanc|bearnaise|dijon|gratin|confit|souffle|nicoise|cassoulet|bouillabaisse|frites)\b/],
  ['spanish', /\b(paella|gazpacho|tapas|patatas bravas|manchego|romesco|churros|tortilla espanola)\b/],
  ['american', /\b(mac and cheese|cornbread|biscuits and gravy|pot pie|meatloaf|sloppy joes?|buffalo|ranch|bbq|barbecue|brownies|chocolate chip|pancakes|buttermilk)\b/],
  ['british', /\b(shepherds pie|cottage pie|bangers|yorkshire pudding|scones|crumble|fish and chips|toad in the hole|sticky toffee|trifle|guinness)\b/],
]

function guessCuisine(text: string): string | null {
  for (const [name, re] of CUISINE_HINTS) if (re.test(text)) return name
  return null
}

function readCourse(r: Recipe, title: string, tags: string): Course | null {
  if (r.course) return r.course
  if (DRINK_TITLE.test(title) && !/\b(cake|cookie|bread|chicken|pork|beef|bowl|pudding|oats)\b/.test(title)) return 'drink'
  if (BREAKFAST_TITLE.test(title) || /\b(breakfast|brunch)\b/.test(tags)) return 'breakfast'
  if (DESSERT_TITLE.test(title) || /\bdessert\b/.test(tags)) return 'dessert'
  if (/\b(side|side dish)\b/.test(tags)) return 'side'
  if (/\b(snack|appetizer|appetiser)\b/.test(tags)) return 'snack'
  return null
}

// ---------------------------------------------------------------------------------------------------------------
// Reading a recipe
// ---------------------------------------------------------------------------------------------------------------

function read(r: Recipe): Signals {
  const title = norm(r.title)
  const tags = norm((r.tags ?? []).join(' ; '))
  const desc = norm(r.description)
  const lines = (r.ingredients ?? []).map((i) => ({ text: norm(i.name || i.raw), raw: norm(i.raw), q: i.quantity, unit: i.unit }))
  const ings = lines.map((l) => l.text).join(' ; ')
  const steps = norm([...(r.steps ?? []).map((s) => s.text), r.notes ?? ''].join(' ; ').slice(0, 6000))
  const head = `${title} ; ${tags}`

  let meat = false
  let seafood = false
  let animalDerived = false
  let dairy = false
  let egg = false
  let honey = false
  let sugarTbsp = 0
  let chocolate = false
  let flour = false
  let leavening = false
  const proteins = new Set<string>()

  for (const l of lines) {
    const t = l.text
    if (!t) continue
    const meatFree = MEAT_FREE.test(t)
    if (!meatFree) {
      const cleaned = notAnimal(t)
      if (FISH_DERIVED.test(cleaned)) animalDerived = true
      else if (SEAFOOD.test(cleaned)) {
        seafood = true
        proteins.add('seafood')
      }
      for (const [name, re] of PROTEIN) {
        if (!re.test(cleaned)) continue
        if (STOCKISH.test(cleaned)) animalDerived = true
        else {
          meat = true
          proteins.add(name === 'meat' ? 'beef' : name)
        }
        break
      }
    }
    const d = t.replace(NOT_DAIRY, ' ')
    if (DAIRY.test(d)) dairy = true
    if (EGG.test(t) && !/\beggplant/.test(t)) egg = true
    if (/\bhoney\b/.test(t)) honey = true
    if (SUGARY.test(t)) sugarTbsp += /\b(syrup|honey|molasses|agave)\b/.test(t) ? tablespoons(l.q, l.unit) * 0.7 : tablespoons(l.q, l.unit)
    if (CHOCOLATE.test(t)) chocolate = true
    if (FLOUR.test(t) && !/\b(cornflour|corn flour|rice flour for dusting)\b/.test(t)) flour = true
    if (LEAVENING.test(t)) leavening = true
    if (LEGUME.test(t)) proteins.add('legumes')
  }
  // A recipe with no ingredient list still says what it is in its title ("Chicken Tikka Masala").
  if (!lines.length || !proteins.size) {
    const t = notAnimal(title)
    for (const [name, re] of PROTEIN) {
      if (name !== 'meat' && re.test(t) && !MEAT_FREE.test(t)) {
        proteins.add(name)
        meat = true
      }
    }
    if (SEAFOOD.test(t)) {
      proteins.add('seafood')
      seafood = true
    }
  }

  const course = readCourse(r, title, tags)
  const sugar = sugarTbsp >= 2 || chocolate
  const savory = meat || seafood
  const dessertTitle = DESSERT_TITLE.test(title) && !savory && !/\b(pot pie|shepherds pie|cottage pie|pork pie|meat pie|chicken pie|fish pie)\b/.test(title)
  const sweet =
    !savory &&
    course !== 'drink' &&
    (course === 'dessert' || dessertTitle || (sugar && flour && (leavening || egg || dairy)) || (chocolate && sugarTbsp >= 2))
  const soup = SOUP_TITLE.test(title)
  const pasta = PASTA.test(title) || PASTA.test(ings)
  const main =
    course === 'dinner' ||
    course === 'lunch' ||
    (course == null && !sweet && (proteins.size > 0 || soup || pasta || /\b(curry|bowl|tacos?|stir fry|casserole|pizza|burger|sandwich|wrap|risotto|bake)\b/.test(title)))

  const minutes = r.totalMinutes || (r.prepMinutes || 0) + (r.cookMinutes || 0) || null

  const cuisine = canonicalCuisine(r.cuisine)
  return {
    title,
    tags,
    desc,
    ings,
    steps,
    head,
    cuisine,
    guessedCuisine: cuisine ? null : guessCuisine(`${title} ; ${tags} ; ${ings}`),
    course,
    minutes: minutes && minutes > 0 ? minutes : null,
    servings: r.servings || 0,
    hasIngredients: lines.length > 0,
    meat,
    seafood,
    animalDerived,
    dairy,
    egg,
    honey,
    proteins,
    sugar,
    flour,
    leavening,
    sweet,
    main: main && !sweet,
    soup,
    pasta,
  }
}
