// Core data model for Igloo Eats. Every module (parser, store, UI) speaks these types.

export type ID = string

/** One ingredient line of a recipe, parsed into parts. */
export interface Ingredient {
  id: ID
  /** Original text exactly as written, e.g. "2 1/2 cups all-purpose flour, sifted". */
  raw: string
  /** Numeric amount, e.g. 2.5. null when the line has no amount ("salt to taste"). */
  quantity: number | null
  /** Upper bound for ranges like "2-3 cloves". */
  quantityMax?: number | null
  /** Canonical unit key (see lib/parse/units.ts), e.g. "cup", "tbsp", "g". null when unitless ("3 eggs"). */
  unit: string | null
  /** The ingredient itself, e.g. "all-purpose flour". */
  name: string
  /** Prep note, e.g. "sifted", "finely chopped". */
  note?: string | null
  /** Section heading this line sits under, e.g. "For the sauce". */
  group?: string | null
  optional?: boolean
}

export interface Step {
  id: ID
  text: string
  /** Section heading, e.g. "Make the dough". */
  group?: string | null
}

/** Per-serving nutrition. Mass in grams, sodium in milligrams. */
export interface Nutrition {
  calories?: number
  protein?: number
  carbs?: number
  fat?: number
  fiber?: number
  sugar?: number
  sodium?: number
}

export type Course =
  | 'breakfast'
  | 'lunch'
  | 'dinner'
  | 'dessert'
  | 'snack'
  | 'side'
  | 'drink'

export interface Recipe {
  id: ID
  title: string
  description?: string
  /**
   * Cover image. One of:
   *  - "cover:<key>"  a bundled illustration (src/data/covers.ts)
   *  - "img:<id>"     a user photo stored in IndexedDB (lib/images.ts)
   *  - "data:..." / "https://..." a direct URL
   */
  image?: string | null
  /** Dominant colour of the cover, used for placeholders and transitions. */
  imageColor?: string
  sourceUrl?: string | null
  /**
   * The recipe's own web page, when it came from somewhere else: the blog a video's caption links to, or a web
   * address printed on a scanned page. Null when it's the same as sourceUrl or there is none.
   */
  originalUrl?: string | null
  /** Human name of the source: "Serious Eats", "@grandmaskitchen", "Mom". */
  sourceName?: string | null
  author?: string | null
  servings: number
  /** What a serving is called: "servings", "cookies", "slices". */
  servingsLabel?: string
  /** true: the source didn't say how many it makes, so `servings` is a guess; false: the cook confirmed it */
  servingsGuessed?: boolean
  /**
   * How many a batch made as written really came to, when the cook made more or fewer than `servings` (36 small cookies
   * instead of 24): calories and cost per piece use it. The ingredients and `servings` stay as they are.
   */
  madeYield?: number | null
  prepMinutes?: number | null
  cookMinutes?: number | null
  totalMinutes?: number | null
  ingredients: Ingredient[]
  steps: Step[]
  /** Free-form lowercase tags: "vegetarian", "weeknight", "one-pot". */
  tags: string[]
  cuisine?: string | null
  course?: Course | null
  collectionIds: ID[]
  favorite: boolean
  /** 0 to 5, null when unrated. */
  rating?: number | null
  notes?: string
  /** Per-serving nutrition the recipe's source gave (imported, or the sample recipes). */
  nutrition?: Nutrition | null
  /** Calories, macros and cost worked out from the ingredients, with the cook's fixes (lib/nutrition). */
  nutritionCalc?: NutritionCalc | null
  timesCooked: number
  lastCookedAt?: number | null
  /** Set on a copy saved from a recipe someone shared: links it back to the original and its comment thread. */
  origin?: RecipeOrigin | null
  createdAt: number
  updatedAt: number
}

/** Where a shared recipe came from (lib/cloud/social). Its comment thread is threads/{uid}_{recipeId}. */
export interface RecipeOrigin {
  /** the account that shared it (the original's owner) */
  uid: ID
  /** the original's id in their recipe box */
  recipeId: ID
  /** the share it was saved from */
  shareId?: ID
  /** the sender's name and @handle when it was saved */
  name?: string | null
  handle?: string | null
  savedAt?: number
}

export interface Collection {
  id: ID
  name: string
  /** Hex colour for the collection's chip and cover tint. */
  color: string
  /** lucide-react icon name, e.g. "Soup", "Cake". */
  icon?: string
  order: number
  createdAt: number
}

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack'

export interface PlanEntry {
  id: ID
  /** Local calendar date, "YYYY-MM-DD". */
  date: string
  slot: MealSlot
  /** The planned recipe, or null for a free-text meal ("Leftovers", "Pizza night out"). */
  recipeId: ID | null
  note?: string | null
  /** Servings to cook; defaults to the recipe's own servings. */
  servings?: number | null
  order: number
  /** Who planned it, in a shared household plan (their uid: lib/cloud/household). */
  by?: ID | null
}

export type AisleKey =
  | 'produce'
  | 'meat'
  | 'seafood'
  | 'dairy'
  | 'bakery'
  | 'pantry'
  | 'spices'
  | 'canned'
  | 'condiments'
  | 'frozen'
  | 'beverages'
  | 'household'
  | 'other'

export interface GrocerySource {
  recipeId: ID
  title: string
}

export interface GroceryItem {
  id: ID
  /** Display name, e.g. "yellow onions". */
  name: string
  quantity: number | null
  unit: string | null
  aisle: AisleKey
  checked: boolean
  /** Recipes that contributed to this line. Empty for manual items. */
  sources: GrocerySource[]
  manual: boolean
  order: number
  createdAt: number
  /** Who put it on the list, in a shared household list (their uid: lib/cloud/household). */
  by?: ID | null
}

export type UnitSystem = 'original' | 'us' | 'metric'

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  units: UnitSystem
  haptics: boolean
  /** Keep the screen on in cook mode. */
  keepAwake: boolean
  /** Calories and cost: what shows, the daily goal, the cook's own prices and matches (lib/nutrition). */
  nutrition?: NutritionPrefs
  /** Optional Anthropic API key for AI import. Stored only on this device. */
  aiKey?: string
  /** Optional CORS proxy prefix for importing from links in the browser build. */
  corsProxy?: string
  /** Days shown in the planner start on this weekday (0 = Sunday, 1 = Monday). */
  weekStart: 0 | 1
  /**
   * Animations: 'system' keeps still when the phone asks apps to reduce motion (Android "Remove animations");
   * 'full' plays them anyway. Missing means 'system'.
   */
  motion?: 'system' | 'full'
  /**
   * The archive behind the Cookbooks shelf moves on its own: books drift and reshelve themselves, the volumes
   * float. Off keeps its depth and the scroll parallax, still. Missing means on.
   */
  movingArchive?: boolean
  /** Friends you added see your favourites on your profile (lib/cloud/social/showcase). Missing means on. */
  showFavorites?: boolean
  /** Friends you added see the recipes you rated, with your stars. Missing means on. */
  showRatings?: boolean
}

// ---------------------------------------------------------------------------
// Nutrition and cost worked out from the ingredients (lib/nutrition)
// ---------------------------------------------------------------------------

/**
 * What the app worked out for a recipe: per serving, per ingredient line, and the cook's fixes. A cache: it is
 * worked out again whenever what it came from changes (`hash`), and it syncs and backs up with the recipe.
 */
export interface NutritionCalc {
  /** lib/nutrition's version that worked it out: a newer app works it out again, an older one keeps it */
  v: number
  /** hash of what it was worked out from: ingredients, servings, the fixes, the cook's prices and matches */
  hash: string
  /** per serving */
  per: Nutrition
  /** estimated cost of the whole recipe in US dollars; null when nothing could be priced */
  cost: number | null
  /** ingredient lines that count towards the total, and how many of them are covered */
  lines: NutritionLine[]
  /** the cook's fixes, by ingredient name key (lib/nutrition nameKey): kept whenever it is worked out again */
  fixes?: Record<string, NutritionFix>
  /** when it was worked out (ms) */
  at: number
}

/** One ingredient line's share of the whole recipe (not per serving). */
export interface NutritionLine {
  /** Ingredient.id */
  id: ID
  /** how it was counted: ok (matched), guess (a loose match to check), est (an AI estimate), own (typed in),
   *  none (no amount: "salt to taste"), skip (left out), miss (not matched), size (matched, amount unclear) */
  s: 'ok' | 'guess' | 'est' | 'own' | 'none' | 'skip' | 'miss' | 'size'
  /** the food it was matched to (lib/nutrition/foods.json id) */
  f?: string
  /** grams counted */
  g?: number
  /** calories, protein, carbs, fat, fiber, sugar (g) and sodium (mg) for the line as written */
  n?: [number, number, number, number, number, number, number]
  /** estimated cost of the line in US dollars */
  c?: number | null
  /** why it counts differently: "for the cooking water", "frying oil, a tenth counted" */
  why?: string
}

export type NutritionFix =
  /** matched by hand to a food in the table */
  | { k: 'food'; food: string }
  /** values typed in (or estimated by Claude: `ai`) for the line's amount at the time; they scale with it */
  | { k: 'own' | 'ai'; n: [number, number, number, number, number, number, number]; q?: number | null; u?: string | null; g?: number | null; usd?: number | null }
  /** not counted */
  | { k: 'skip' }

/** Settings > Nutrition. Missing fields mean the defaults. */
export interface NutritionPrefs {
  /** calories and macros on recipes and the plan (missing: on) */
  calories?: boolean
  /** estimated cost (missing: on) */
  cost?: boolean
  /** a kcal chip on recipe cards (missing: off) */
  cardKcal?: boolean
  /** daily calorie goal, kcal (missing: 2000) */
  goal?: number
  /** the cook's own prices: a food id, or "name:<key>" for an unmatched ingredient -> [usd, per unit] */
  prices?: Record<string, [number, string]>
  /** the cook's own matches, remembered for other recipes: ingredient name key -> food id */
  foods?: Record<string, string>
}
