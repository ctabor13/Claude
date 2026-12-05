// What a cookbook's name means. "Weeknight" is about time, "Comfort food" about the kind of dish, "Vegetarian" a
// rule, "Italian" a cuisine. A name is read into concepts (a synonym map); each concept scores how well a recipe
// fits it, from 0 to 1, or VETO when the recipe can't belong (chicken in "Vegetarian"). A name with several
// concepts of one kind ("Soups & salads") takes the best of them; concepts of different kinds ("Healthy weeknight")
// must all fit, so it takes the weakest. A name with no known concept ("Mum's classics") is matched word for word
// against recipes, and otherwise left to what the organizer learns from the recipes already in it (learn.ts).
import type { Signals } from './signals'
import { norm, phrases, stem, words } from './text'

export const VETO = -1

type Kind = 'time' | 'mood' | 'plan' | 'course' | 'diet' | 'dish' | 'protein' | 'cuisine' | 'occasion' | 'method' | 'words'

export interface Concept {
  id: string
  kind: Kind
  /** the cookbook names it reads from (normalized) */
  name?: RegExp
  /** 0..1, or VETO */
  score: (s: Signals) => number
}

const clamp = (v: number) => Math.max(0, Math.min(1, v))
const any = (re: RegExp, ...texts: string[]) => texts.some((t) => re.test(t))

// ---------------------------------------------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------------------------------------------

const QUICK_WORDS = /\b(quick|easy|weeknight|weeknights|weekday|15 minute|20 minute|30 minute|under 30|fast|speedy|simple|one pan|5 ingredient|lazy|no fuss)\b/

/** How quick it is to make, whatever it is: 0..1, or VETO for a long cook nobody calls quick. */
function speed(s: Signals): number {
  const said = any(QUICK_WORDS, s.head)
  const m = s.minutes
  let v = m == null ? 0 : m <= 20 ? 1 : m <= 35 ? 0.95 : m <= 45 ? 0.55 : m <= 60 ? 0.25 : 0
  if (said) v = Math.max(v, m == null || m <= 60 ? 0.9 : 0.35)
  if (!said && m != null && m > 90) return VETO
  return v
}

/** "Quick & easy": meals first; a five-minute drink is quick, but that's not what the cookbook is for. */
function quick(s: Signals): number {
  const v = speed(s)
  if (v === VETO) return VETO
  const fit = s.course === 'drink' ? 0.4 : s.course === 'dessert' || s.sweet ? 0.6 : s.course === 'breakfast' ? 0.75 : s.course === 'side' ? 0.8 : 1
  return v * fit
}

/** "Weeknight": quick dinners. */
function weeknight(s: Signals): number {
  if (/\b(weeknight|weeknights|weekday|busy night)\b/.test(s.tags)) return 1
  const v = speed(s)
  if (v === VETO) return VETO
  const fit = s.course === 'lunch' ? 0.55 : s.main ? 1 : s.course === 'breakfast' ? 0.35 : s.course === 'side' ? 0.45 : s.course == null ? 0.6 : 0.1
  return v * fit
}

// ---------------------------------------------------------------------------------------------------------------
// Moods and plans
// ---------------------------------------------------------------------------------------------------------------

const COMFORT_DISH = phrases([
  'mac and cheese', 'macaroni', 'casserole', 'pot pie', 'lasagna', 'lasagne', 'meatloaf', 'stew', 'chili', 'chilli', 'soup', 'chowder',
  'gratin', 'baked ziti', 'pasta bake', 'shepherds pie', 'cottage pie', 'dumpling', 'ramen', 'curry', 'risotto', 'mashed', 'mash',
  'grilled cheese', 'fried chicken', 'biscuits and gravy', 'gravy', 'pot roast', 'roast chicken', 'roast', 'braised', 'braise', 'ragu',
  'bolognese', 'carbonara', 'alfredo', 'gnocchi', 'tikka masala', 'butter chicken', 'birria', 'enchilada', 'pierogi', 'goulash',
  'bourguignon', 'stroganoff', 'crumble', 'cobbler', 'bread pudding', 'smashed potato', 'noodle soup', 'chicken and rice',
  'jambalaya', 'gumbo', 'pozole', 'congee', 'polenta', 'meatball', 'chicken and dumplings', 'cassoulet', 'hotpot', 'hot pot', 'pie',
  'tuscan', 'creamy', 'cheesy', 'loaded', 'pasta', 'spaghetti', 'french onion',
])
const COMFORT_WORDS = /\b(comfort|comforting|cozy|cosy|hearty|warming|rich|creamy|cheesy|indulgent|soul|rainy|cold nights?|winter|homey|homely|stick to your ribs|nostalgic|bowlful)\b/g

function comfort(s: Signals): number {
  if (/\b(comfort|comfort food|cozy|cosy|hearty)\b/.test(s.tags)) return s.sweet ? 0.45 : 1
  let v = 0
  if (COMFORT_DISH.test(s.title)) v = 0.85
  const hits = s.desc.match(COMFORT_WORDS)?.length ?? 0
  v = Math.max(v, Math.min(0.6, hits * 0.25))
  if (v < 0.5 && s.pasta && (s.dairy || /\bcream\b/.test(s.ings))) v = 0.5
  if (s.sweet && !/\b(crumble|cobbler|bread pudding|sticky toffee|rice pudding)\b/.test(s.title)) v *= 0.45
  if (s.course === 'drink') v *= 0.3
  return clamp(v)
}

const PREP_TITLE = phrases(['meal prep', 'make ahead', 'freezer', 'batch', 'overnight', 'sheet pan', 'traybake', 'tray bake', 'grain bowl', 'burrito bowl', 'power bowl', 'buddha bowl', 'energy ball', 'energy bite', 'egg muffin', 'egg bite'])
/** Dishes that usually keep or freeze well: a hint, not proof */
const KEEPS_TITLE = phrases(['bowl', 'chili', 'soup', 'stew', 'curry', 'casserole', 'lasagna', 'enchilada', 'dal', 'ragu', 'bolognese'])
const PREP_TEXT = /\b(meal prep|keeps? (well|for|up to)|freezes? (well|beautifully|perfectly|for)|freeze (for|up to|leftovers|portions|in)|in the freezer|in the fridge for|refrigerat\w* (for )?up to|up to \d+ (days|months)|make ahead|made ahead|a day ahead|night before|leftovers|reheats? (well|beautifully)|lunch(es|box)|airtight container|batch|portion it|divide (it )?(among|between) containers|containers)\b/

function mealPrep(s: Signals): number {
  if (/\b(meal prep|make ahead|freezer friendly|freezer|batch cooking|batch|leftovers|lunchbox|freezable)\b/.test(s.tags)) return 1
  let v = 0
  if (PREP_TITLE.test(s.title)) v = 0.7
  else if (KEEPS_TITLE.test(s.title)) v = 0.45
  if (PREP_TEXT.test(s.desc) || PREP_TEXT.test(s.steps)) v = Math.max(v, 0.62) + (v ? 0.2 : 0)
  if (s.course === 'drink' || ((s.course === 'dessert' || s.sweet) && !/\b(bread|muffins?|bars?|energy|granola|oats)\b/.test(s.title))) v *= 0.35
  return clamp(v)
}

const SPECIAL_DISH = phrases([
  'steak', 'filet', 'filet mignon', 'tenderloin', 'scallop', 'lobster', 'risotto', 'duck', 'lamb chop', 'rack of lamb', 'short rib',
  'beef wellington', 'bourguignon', 'coq au vin', 'mussel', 'oyster', 'crab', 'salmon', 'halibut', 'sea bass', 'branzino', 'scampi',
  'carbonara', 'tiramisu', 'lava cake', 'souffle', 'creme brulee', 'fondue', 'truffle', 'osso buco', 'cacio e pepe', 'beurre blanc',
  'piccata', 'marsala', 'tuscan', 'paella', 'cioppino', 'chocolate mousse', 'panna cotta', 'pappardelle', 'tartare',
  'carpaccio', 'gnocchi', 'ravioli', 'bouillabaisse', 'wellington', 'stuffed', 'confit',
])
const SPECIAL_WORDS = /\b(special|impress|impressive|elegant|restaurant|date night|romantic|luxurious|luxury|celebrat\w*|occasion|candlelit|for two|decadent|showstopper|showstopping|dinner party|entertaining|fancy|treat yourself|anniversary|valentines?)\b/

function dateNight(s: Signals): number {
  if (/\b(date night|romantic|special occasion|dinner party|entertaining|impressive|fancy|elegant|valentines?)\b/.test(s.tags)) return 1
  let v = 0
  if (SPECIAL_DISH.test(s.title)) v = 0.75
  if (SPECIAL_WORDS.test(s.desc)) v = Math.max(v, 0.6) + (v ? 0.15 : 0)
  if (v < 0.45 && s.main && /\b(wine|white wine|red wine|champagne|cognac|brandy|sherry)\b/.test(s.ings)) v = 0.45
  if (s.servings === 2) v += 0.15
  if (s.course === 'breakfast' || s.course === 'drink' || s.course === 'snack') v *= 0.4
  if (s.sweet && !/\b(chocolate|tiramisu|lava|souffle|creme brulee|panna cotta|mousse)\b/.test(s.title)) v *= 0.5
  return clamp(v)
}

const KID_DISH = phrases(['mac and cheese', 'pizza', 'taco', 'nugget', 'tender', 'meatball', 'burger', 'sloppy joe', 'spaghetti', 'lasagna', 'quesadilla', 'grilled cheese', 'pancake', 'fish stick', 'chicken and rice', 'casserole', 'meatloaf', 'fried rice', 'chicken fingers', 'hot dog', 'pasta bake', 'cookie', 'banana bread', 'waffle'])

function family(s: Signals): number {
  if (/\b(kid friendly|kids|family|family favourite|family favorite|crowd pleaser)\b/.test(s.tags)) return 1
  let v = 0
  if (KID_DISH.test(s.title)) v = 0.6
  if (/\b(kids|family|crowd pleaser|whole family|picky eaters?|weeknight favourite|everyone loves)\b/.test(s.desc)) v = Math.max(v, 0.55) + (v ? 0.2 : 0)
  return clamp(v)
}

function spicy(s: Signals): number {
  if (/\b(spicy|hot)\b/.test(s.tags)) return 1
  let v = /\b(spicy|fiery|hot|chili|chilli|jalapeno|buffalo|nashville|vindaloo|sriracha|gochujang|harissa|diavolo|arrabbiata)\b/.test(s.title) ? 0.8 : 0
  if (/\b(cayenne|sriracha|gochujang|gochugaru|harissa|chipotle|habanero|scotch bonnet|thai chil\w*|bird s eye|curry paste|chili flakes|red pepper flakes|jalapenos?|serranos?|sambal|chili oil)\b/.test(s.ings)) v = Math.max(v, 0.6)
  return v
}

// ---------------------------------------------------------------------------------------------------------------
// Courses and dishes
// ---------------------------------------------------------------------------------------------------------------

function sweet(s: Signals): number {
  if (s.meat || s.seafood) return VETO
  if (s.course === 'dessert') return 1
  if (s.sweet) {
    if (s.course === 'breakfast') return 0.6
    if (s.course === 'snack') return 0.85
    return 0.9
  }
  if (s.course === 'drink') return s.sugar ? 0.3 : 0.1
  if (s.course === 'breakfast' && /\b(pancake|waffle|french toast|crepe|cinnamon|sweet|chocolate|dutch baby)\b/.test(s.title)) return 0.55
  if (s.sugar && !s.main) return 0.35
  return 0
}

const BAKE_TITLE = phrases(['bread', 'loaf', 'cake', 'cookie', 'muffin', 'scone', 'biscuit', 'focaccia', 'sourdough', 'brioche', 'pastry', 'pastries', 'pie', 'tart', 'croissant', 'roll', 'bun', 'bagel', 'pretzel', 'brownie', 'blondie', 'cracker', 'galette', 'babka', 'challah', 'baguette', 'pizza dough', 'cobbler', 'crumble', 'shortbread', 'biscotti', 'cupcake', 'cheesecake', 'danish', 'strudel', 'bars', 'flatbread', 'naan', 'cornbread', 'loaves'])

function baking(s: Signals): number {
  let v = 0
  if (BAKE_TITLE.test(s.title)) v = 0.9
  if (s.flour && s.leavening) v = Math.max(v, !s.steps || /\b(bake|baking|oven)\b/.test(s.steps) ? 0.85 : 0.4)
  else if (s.flour && s.sugar && /\b(bake|oven)\b/.test(s.steps)) v = Math.max(v, 0.7)
  if (/\b(baking|bake|baked goods|bread)\b/.test(s.tags)) v = Math.max(v, 0.95)
  if (s.meat || s.seafood) v *= 0.3
  else if (s.main) v *= 0.5
  if (s.course === 'breakfast' && !s.flour) v *= 0.3
  return clamp(v)
}

function breakfast(s: Signals): number {
  if (s.course === 'breakfast' || /\b(breakfast|brunch)\b/.test(s.tags)) return 1
  let v = 0
  if (/\b(pancake|waffle|french toast|oats|oatmeal|porridge|granola|muesli|omelet|omelette|frittata|scramble|benedict|shakshuka|hash browns?|breakfast|brunch|bagel|crepe|quiche|avocado toast|huevos|chilaquiles|dutch baby|eggs)\b/.test(s.title)) v = 0.9
  else if (/\b(muffins?|scones?|banana bread|cinnamon rolls?|croissants?|danish|coffee cake|granola bars?|zucchini bread|sticky buns?)\b/.test(s.title)) v = 0.6
  else if (s.course === 'drink' && /\b(coffee|latte|tea|matcha|chai|smoothie|juice|mimosa|bloody mary|cold brew|hot chocolate)\b/.test(s.title)) v = 0.65
  if (/\b(breakfast|brunch|morning|start the day|weekend mornings?|lazy sunday)\b/.test(s.desc)) v = Math.max(v, 0.6)
  if (s.main && s.course != null) v *= 0.4
  return clamp(v)
}

function soup(s: Signals): number {
  if (s.soup) return 1
  if (/\b(soup|stew|chili|chowder)\b/.test(s.tags)) return 0.95
  return /\b(soup|stew|broth)\b/.test(s.desc) ? 0.45 : 0
}

function salad(s: Signals): number {
  if (/\b(salads?|slaw|coleslaw|tabbouleh|tabouli|fattoush|caprese|nicoise|panzanella|poke)\b/.test(s.title)) return 1
  if (/\bsalad\b/.test(s.tags)) return 0.95
  return /\bsalad\b/.test(s.desc) ? 0.4 : 0
}

function side(s: Signals): number {
  if (s.course === 'side' || /\b(side|side dish)\b/.test(s.tags)) return 1
  if (s.main) return 0
  let v = 0
  if (/\b(roasted (vegetables|veggies|carrots|potatoes|broccoli|brussels sprouts|cauliflower)|mashed potatoes|mash|fries|slaw|pilaf|rice|green beans|garlic bread|cornbread|dinner rolls|potatoes|side|sprouts|asparagus|greens|corn on the cob|gratin|coleslaw|stuffing)\b/.test(s.title)) v = 0.7
  if (/\b(side|alongside|accompaniment|goes with)\b/.test(s.desc)) v = Math.max(v, 0.5)
  if (s.sweet || s.course === 'drink' || s.course === 'breakfast') v *= 0.2
  return v
}

function drink(s: Signals): number {
  if (s.course === 'drink') return 1
  if (/\b(drinks?|cocktails?|smoothies?|beverage)\b/.test(s.tags)) return 0.95
  return /\b(smoothie|latte|lemonade|cocktail|mocktail|margarita|mojito|spritz|sangria|milkshake|hot chocolate|chai|eggnog|iced tea|cold brew|lassi|horchata)\b/.test(s.title) ? 0.9 : 0
}

function snack(s: Signals): number {
  if (s.course === 'snack' && !s.sweet) return 1
  let v = 0
  if (/\b(dips?|hummus|guacamole|salsa|wings|bites|crostini|bruschetta|nachos|popcorn|energy balls|trail mix|chips|crackers|deviled eggs|sliders|spring rolls|dumplings|skewers|appetizers?|snacks?|party mix|cheese board|charcuterie|pinwheels|stuffed mushrooms|meatballs|pigs in a blanket|sausage rolls|samosas?|empanadas?|arancini|croquettes?|fritters?)\b/.test(s.title)) v = 0.85
  if (/\b(snack|appetizer|appetiser|party|game day|finger food|nibbles|starter)\b/.test(s.tags)) v = Math.max(v, 0.9)
  if (s.course === 'snack') v = Math.max(v, 0.6)
  return v
}

function holiday(s: Signals): number {
  const re = /\b(christmas|xmas|thanksgiving|holiday|festive|easter|hanukkah|passover|diwali|eid|new years?|halloween|gingerbread|eggnog|yule|mince pies?|stuffing|cranberry sauce|roast turkey|pumpkin pie|latkes|panettone|stollen|hot cross buns|candy canes?|turkey|glazed ham|sufganiyot|mooncakes?|lunar new year)\b/
  if (re.test(s.head)) return 0.9
  return re.test(s.desc) ? 0.6 : 0
}

function healthy(s: Signals): number {
  if (/\b(healthy|light|low calorie|low carb|high protein|clean eating|whole30|paleo|keto|low fat|nutritious)\b/.test(s.tags)) return s.sweet ? 0.4 : 0.9
  if (s.sweet) return 0.05
  let v = 0
  if (/\b(salads?|bowls?|grilled|steamed|poke|lettuce wraps?|zoodles|cauliflower rice|buddha|quinoa|lentil|chickpea|veggie|vegetable)\b/.test(s.title)) v = 0.6
  if (/\b(healthy|light|lighter|lean|wholesome|nourishing|good for you|packed with (protein|veg|vegetables|fibre|fiber)|guilt free)\b/.test(s.desc)) v = Math.max(v, 0.6)
  if (/\b(fried|creamy|cheesy|loaded|buttery|deep fried|battered|alfredo|carbonara)\b/.test(s.title)) v *= 0.25
  return v
}

const PASTA_TITLE = phrases(['pasta', 'spaghetti', 'linguine', 'penne', 'lasagna', 'lasagne', 'macaroni', 'noodle', 'gnocchi', 'ravioli', 'orzo', 'rigatoni', 'fettuccine', 'tagliatelle', 'pappardelle', 'tortellini', 'ziti', 'udon', 'soba', 'lo mein', 'pad thai', 'mac and cheese', 'cacio e pepe', 'carbonara', 'bolognese', 'ramen', 'chow mein'])

function pasta(s: Signals): number {
  if (PASTA_TITLE.test(s.title)) return 1
  return s.pasta ? 0.7 : 0
}

function mains(s: Signals): number {
  if (s.course === 'dinner') return 0.85
  if (s.main) return 0.7
  return 0
}

function lunch(s: Signals): number {
  if (s.course === 'lunch') return 0.95
  if (/\b(sandwich|wrap|salad|soup|bowl|toastie|panini|quesadilla|banh mi|pita)\b/.test(s.title)) return 0.6
  return 0
}

// ---------------------------------------------------------------------------------------------------------------
// Diets, proteins, cuisines
// ---------------------------------------------------------------------------------------------------------------

const VEG_FORWARD = /\b(tofu|tempeh|chickpeas?|lentils?|beans|eggplant|aubergine|mushrooms?|cauliflower|paneer|halloumi|spinach|squash|sweet potato(es)?|quinoa|falafel|zucchini|courgette|broccoli|kale)\b/

function vegetarian(s: Signals): number {
  if (s.meat || s.seafood || s.animalDerived) return VETO
  if (!s.hasIngredients && !/\b(vegetarian|vegan|veggie|meatless|plant based)\b/.test(s.head)) return 0
  let v = /\b(vegetarian|vegan|veggie|meatless|plant based|meat free)\b/.test(s.head) ? 0.95 : s.main ? 0.72 : s.course === 'breakfast' ? 0.55 : s.course === 'side' ? 0.62 : 0.45
  if (VEG_FORWARD.test(s.title)) v += 0.15
  else if (VEG_FORWARD.test(s.ings)) v += 0.06
  if (s.sweet || s.course === 'drink' || s.course === 'dessert') v *= 0.25
  return clamp(v)
}

function vegan(s: Signals): number {
  if (s.meat || s.seafood || s.animalDerived || s.dairy || s.egg || s.honey) return VETO
  if (!s.hasIngredients) return /\bvegan\b/.test(s.head) ? 0.9 : 0
  let v = /\b(vegan|plant based|dairy free)\b/.test(s.head) ? 1 : 0.72
  if (s.course === 'drink') v *= 0.5
  return v
}

function glutenFree(s: Signals): number {
  if (/\b(gluten free|gf|coeliac|celiac)\b/.test(s.head)) return 1
  if (!s.hasIngredients) return 0
  if (s.flour || s.pasta || /\b(bread|breadcrumbs|panko|soy sauce|couscous|barley|bulgur|farro|pastry|tortillas?|buns?|crackers|beer)\b/.test(s.ings)) return VETO
  return 0.55
}

function protein(name: string): (s: Signals) => number {
  return (s) => {
    if (s.proteins.has(name)) {
      const inTitle = name === 'seafood' ? /\b(fish|salmon|tuna|cod|shrimp|prawns?|scallops?|crab|lobster|mussels|clams|seafood|halibut|trout|poke|sea bass|calamari)\b/.test(s.title) : new RegExp(`\\b${name}\\b`).test(s.title)
      return inTitle ? 1 : 0.8
    }
    return s.hasIngredients || s.proteins.size ? VETO : 0
  }
}

function meaty(s: Signals): number {
  return s.meat ? 0.8 : s.hasIngredients ? VETO : 0
}

/** The cuisines a cookbook named after a region takes in (with how well each fits). */
const CUISINE_FAMILIES: Record<string, Record<string, number>> = {
  asian: { chinese: 1, japanese: 1, korean: 1, thai: 1, vietnamese: 1, 'southeast asian': 1, asian: 1, indian: 0.4 },
  mediterranean: { mediterranean: 1, greek: 1, italian: 0.75, spanish: 0.9, 'middle eastern': 0.85, 'north african': 0.7 },
  'latin american': { 'latin american': 1, mexican: 0.85, caribbean: 0.8 },
  mexican: { mexican: 1, 'latin american': 0.4 },
  'middle eastern': { 'middle eastern': 1, 'north african': 0.6, mediterranean: 0.4 },
  european: { european: 1, french: 0.6, british: 0.6, italian: 0.5, spanish: 0.5, greek: 0.4 },
}

function cuisine(target: string): (s: Signals) => number {
  const family = CUISINE_FAMILIES[target] ?? { [target]: 1 }
  return (s) => {
    if (s.cuisine) return family[s.cuisine] ?? VETO
    if (s.guessedCuisine) return (family[s.guessedCuisine] ?? 0) * 0.75
    return 0
  }
}

const CUISINE_NAMES: [RegExp, string][] = [
  [/\b(italian|italy|pasta night)\b/, 'italian'],
  [/\b(mexican|mexico|tex mex)\b/, 'mexican'],
  [/\b(thai|thailand)\b/, 'thai'],
  [/\b(indian|india|curries)\b/, 'indian'],
  [/\b(chinese|china|takeout|takeaway)\b/, 'chinese'],
  [/\b(japanese|japan)\b/, 'japanese'],
  [/\b(korean|korea)\b/, 'korean'],
  [/\b(vietnamese|vietnam)\b/, 'vietnamese'],
  [/\b(french|france|bistro)\b/, 'french'],
  [/\b(greek|greece)\b/, 'greek'],
  [/\b(spanish|spain|tapas)\b/, 'spanish'],
  [/\b(middle eastern|lebanese|persian|israeli|turkish)\b/, 'middle eastern'],
  [/\b(moroccan|north african)\b/, 'north african'],
  [/\b(american|southern|tex)\b/, 'american'],
  [/\b(british|english|irish|scottish)\b/, 'british'],
  [/\b(caribbean|jamaican|cuban)\b/, 'caribbean'],
  [/\b(latin|latin american|south american|peruvian|brazilian)\b/, 'latin american'],
  [/\b(asian|east asian|pan asian|oriental)\b/, 'asian'],
  [/\b(mediterranean)\b/, 'mediterranean'],
  [/\b(european)\b/, 'european'],
]

// ---------------------------------------------------------------------------------------------------------------
// The synonym map
// ---------------------------------------------------------------------------------------------------------------

export const CONCEPTS: Concept[] = [
  { id: 'weeknight', kind: 'time', name: /\b(weeknights?|weekday|busy|school nights?|work nights?|after work|midweek|everyday)\b/, score: weeknight },
  { id: 'quick', kind: 'time', name: /\b(quick|quickies|fast|speedy|easy|simple|(15|20|30) ?min\w*|minute|lazy|no fuss|effortless|in a hurry|express)\b/, score: quick },
  { id: 'comfort', kind: 'mood', name: /\b(comfort|cozy|cosy|hearty|soul food|soulful|warming|rainy day|hygge|stick to your ribs|nostalgi\w*)\b/, score: comfort },
  { id: 'mealprep', kind: 'plan', name: /\b(meal ?prep|prep|make ahead|batch|freezer|freeze|leftovers|lunchbox|work lunches|lunches for work)\b/, score: mealPrep },
  { id: 'datenight', kind: 'mood', name: /\b(date|romantic|special occasions?|special|fancy|dinner party|dinner parties|entertaining|guests|impress\w*|celebrations?|valentines?|anniversary)\b/, score: dateNight },
  { id: 'family', kind: 'mood', name: /\b(family|kids?|kid friendly|crowd pleasers?|picky eaters?)\b/, score: family },
  { id: 'spicy', kind: 'mood', name: /\b(spicy|heat|fiery|hot stuff)\b/, score: spicy },
  { id: 'sweet', kind: 'course', name: /\b(desserts?|sweets?|sweet things|sweet tooth|treats?|puddings?|cakes?|cookies?|sugar|confection\w*|candy)\b/, score: sweet },
  { id: 'baking', kind: 'course', name: /\b(baking|bake|bakes|baked goods|breads?|pastry|pastries|bakery|loaves)\b/, score: baking },
  { id: 'breakfast', kind: 'course', name: /\b(breakfasts?|brunch\w*|mornings?)\b/, score: breakfast },
  { id: 'side', kind: 'course', name: /\b(sides?|side dishes?|accompaniments?|veg sides)\b/, score: side },
  { id: 'drink', kind: 'course', name: /\b(drinks?|beverages?|cocktails?|mocktails?|smoothies?|coffee|tea|juices?|sips|bar cart)\b/, score: drink },
  { id: 'snack', kind: 'course', name: /\b(snacks?|appetizers?|appetisers?|starters?|party food|finger food|nibbles|dips|game day|canapes|small plates|hors d oeuvres)\b/, score: snack },
  { id: 'mains', kind: 'course', name: /\b(dinners?|mains?|main courses?|main dishes|suppers?|entrees?|evening meals?)\b/, score: mains },
  { id: 'lunch', kind: 'course', name: /\b(lunch|lunches)\b/, score: lunch },
  { id: 'soup', kind: 'dish', name: /\b(soups?|stews?|chil(i|li)s?|chowders?|broths?)\b/, score: soup },
  { id: 'salad', kind: 'dish', name: /\b(salads?|slaws?)\b/, score: salad },
  { id: 'pasta', kind: 'dish', name: /\b(pasta|noodles?)\b/, score: pasta },
  { id: 'vegetarian', kind: 'diet', name: /\b(vegetarian|veggie|veg|meatless|meat free|plants|green)\b/, score: vegetarian },
  { id: 'vegan', kind: 'diet', name: /\b(vegan|plant based|dairy free)\b/, score: vegan },
  { id: 'healthy', kind: 'diet', name: /\b(healthy|healthier|light|lighter|lean|clean|nourishing|wholesome|low cal\w*|low carb|keto|high protein|fit|fitness|good for you|balanced)\b/, score: healthy },
  { id: 'glutenfree', kind: 'diet', name: /\b(gluten free|gf|coeliac|celiac)\b/, score: glutenFree },
  { id: 'holiday', kind: 'occasion', name: /\b(holidays?|christmas|xmas|thanksgiving|festive|easter|hanukkah|passover|diwali|eid|new year|halloween|friendsgiving)\b/, score: holiday },
  { id: 'grill', kind: 'method', name: /\b(grill\w*|bbq|barbecue|cookout|summer)\b/, score: (s) => (/\b(grilled|grill|bbq|barbecue|barbecued|smoked|kebabs?|kabobs?|skewers|burgers?|ribs|souvlaki|satay|yakitori|charred|cookout)\b/.test(s.head) ? 0.9 : /\bgrill\b/.test(s.steps) ? 0.6 : 0) },
  { id: 'slowcooker', kind: 'method', name: /\b(slow cooker|crock ?pot|instant pot|pressure cooker|slow cooked)\b/, score: (s) => (/\b(slow cooker|crockpot|crock pot|instant pot|pressure cooker|slow cooked)\b/.test(`${s.head} ; ${s.steps}`) ? 0.95 : 0) },
  { id: 'onepot', kind: 'method', name: /\b(one pot|one pan|sheet pan|traybakes?|tray bakes?|skillet)\b/, score: (s) => (/\b(one pot|one pan|sheet pan|traybake|tray bake|skillet|one skillet)\b/.test(s.head) ? 0.95 : /\b(sheet pan|one pot)\b/.test(s.desc) ? 0.7 : 0) },
  { id: 'chicken', kind: 'protein', name: /\b(chicken|poultry)\b/, score: protein('chicken') },
  { id: 'beef', kind: 'protein', name: /\b(beef|steaks?)\b/, score: protein('beef') },
  { id: 'pork', kind: 'protein', name: /\b(pork|bacon)\b/, score: protein('pork') },
  { id: 'lamb', kind: 'protein', name: /\b(lamb)\b/, score: protein('lamb') },
  { id: 'turkey', kind: 'protein', name: /\b(turkey)\b/, score: protein('turkey') },
  { id: 'seafood', kind: 'protein', name: /\b(seafood|fish|shellfish|salmon|shrimp|prawns?|from the sea)\b/, score: protein('seafood') },
  { id: 'meat', kind: 'protein', name: /\b(meat|meaty|carnivores?)\b/, score: meaty },
  ...CUISINE_NAMES.map(([name, c]): Concept => ({ id: `cuisine:${c}`, kind: 'cuisine', name, score: cuisine(c) })),
]

const BY_ID = new Map(CONCEPTS.map((c) => [c.id, c]))
export const conceptById = (id: string) => BY_ID.get(id)

// ---------------------------------------------------------------------------------------------------------------
// Reading a cookbook's name
// ---------------------------------------------------------------------------------------------------------------

/** Words that say nothing about which recipes belong ("My favourite things", "Mum's best recipes"). */
const FILLER = new Set(
  'a an and the of my our your for with to in on at from by me i we family s favourites favorites favourite favorite faves fav recipes recipe dishes dish food foods things stuff classics classic best good great go tried true keepers keeper must make makes mum mom mums moms mama nana nanas grandma grandmas granny gran ideas collection list new old vol volume book cookbook the misc other more all eats eat cooking cook kitchen night nights time day days'.split(
    ' ',
  ),
)

/** The literal words of a name, for names with no known concept ("Tacos", "Curry night"). */
function literal(name: string): Concept | null {
  const ws = words(norm(name)).filter((w) => w.length > 2 && !FILLER.has(w)).map(stem)
  if (!ws.length) return null
  const re = new RegExp(`\\b(${ws.map((w) => w.replace(/[^a-z0-9]/g, '')).join('|')})\\w*`)
  return {
    id: 'words',
    kind: 'words',
    score: (s) => {
      if (re.test(stemmed(s.title))) return 0.9
      if (re.test(stemmed(s.tags)) || (s.cuisine && re.test(stem(s.cuisine)))) return 0.85
      if (re.test(stemmed(s.ings))) return 0.5
      return re.test(stemmed(s.desc)) ? 0.4 : 0
    },
  }
}

const stemCache = new Map<string, string>()
function stemmed(text: string): string {
  let out = stemCache.get(text)
  if (out === undefined) {
    out = words(text).map(stem).join(' ')
    if (stemCache.size > 4000) stemCache.clear()
    stemCache.set(text, out)
  }
  return out
}

export interface NameReading {
  /** the concepts in the name, grouped by kind */
  kinds: Concept[][]
  /** true when the name says nothing we understand: only what is filed in it can teach us */
  opaque: boolean
}

const readings = new Map<string, NameReading>()

/** What a cookbook's name means (cached per name). */
export function readName(name: string): NameReading {
  const key = norm(name)
  let r = readings.get(key)
  if (r) return r
  const found = CONCEPTS.filter((c) => c.name && c.name.test(key))
  // "Quick & easy weeknights": weeknight implies quick, so keep the more specific one.
  const ids = new Set(found.map((c) => c.id))
  const kept = found.filter((c) => !(c.id === 'quick' && ids.has('weeknight')) && !(c.id === 'vegetarian' && ids.has('vegan')))
  if (!kept.length) {
    const lit = literal(name)
    r = { kinds: lit ? [[lit]] : [], opaque: !lit }
  } else {
    const byKind = new Map<Kind, Concept[]>()
    for (const c of kept) byKind.set(c.kind, [...(byKind.get(c.kind) ?? []), c])
    r = { kinds: [...byKind.values()], opaque: false }
  }
  readings.set(key, r)
  return r
}

/**
 * How well a recipe fits a cookbook's name: 0..1, VETO, or null when the name says nothing we understand. Within a
 * kind the best concept counts; across kinds the weakest.
 */
export function nameScore(s: Signals, reading: NameReading): number | null {
  if (reading.opaque || !reading.kinds.length) return null
  let out = 1
  for (const kind of reading.kinds) {
    let best = VETO
    for (const c of kind) best = Math.max(best, c.score(s))
    if (best === VETO) return VETO
    out = Math.min(out, best)
  }
  return out
}
