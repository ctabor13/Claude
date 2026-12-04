// Public API of the recipe parsing engine. Pure TypeScript; only `extractRecipeFromHtml` needs a DOM (DOMParser).

export { parseQuantity, formatQuantity, formatMetric, formatDecimal, UNICODE_FRACTIONS } from './quantity'
export type { ParsedQuantity } from './quantity'

export {
  UNITS,
  getUnit,
  normalizeUnit,
  matchUnit,
  unitLabel,
  convertUnit,
  convertAmount,
  bestUsVolume,
  scaleIngredient,
  formatIngredient,
  splitAltMeasures,
} from './units'
export type { UnitDef, UnitKind, Amount, FormattedIngredient, FormatOptions } from './units'

export { parseIngredient, isSectionHeader } from './ingredient'
export type { ParsedIngredient, HeaderOptions } from './ingredient'

export { parseIsoDuration, parseHumanDuration, parseDuration, formatMinutes } from './duration'

export { findTimers, timerAction } from './timers'
export type { FoundTimer } from './timers'

export { ingredientsInStep } from './match'

export { aisleFor, AISLE_ORDER, AISLE_LABELS } from './aisle'

export { aggregateGroceries, groceryKey, cleanGroceryName } from './grocery'
export type { GroceryInput, AggregatedGrocery } from './grocery'

export { parseRecipeText } from './text'
export type { ParsedRecipe, ParsedStep } from './text'

export { extractRecipeFromHtml } from './html'

export { parseServings, courseFrom } from './meta'
