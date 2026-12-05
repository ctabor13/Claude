// The food blogs Discover searches. Each runs WordPress, whose standard REST API answers
//   https://<host>/wp-json/wp/v2/posts?search=<query>
// with matching posts (title, link, excerpt, featured photo). Opening a result reads the post's recipe card
// (schema.org Recipe data, which WP Recipe Maker and Tasty Recipes write) with the same extractor as link import.
//
// Edit freely. A good site: runs WordPress, keeps recipes as ordinary posts (not a custom post type), and puts a
// recipe card on each one. A site that fails, times out or turns its API off is skipped for that search and shows as
// Blocked / Too slow / Not reachable in Discover's "Where we look" list, so drop it when it keeps doing that.
//
// What is known about each (December 2026). None of the APIs could be tried from the build machine, so "API open" is
// only known where it answered on the owner's phone; the "Where we look" list after a search tells the rest.
//   answered on the phone   Pinch of Yum
//   WordPress, API unknown  the rest of the first twelve (chosen earlier; WordPress food blogs with recipe cards)
//   WordPress (by their URLs: /category/... archives, ?p= post links), API unknown:
//                           Cafe Delites, Spend With Pennies, Tastes Better From Scratch, Dinner at the Zoo,
//                           The Recipe Critic, Damn Delicious
// Not WordPress / no open API, so not listed: Simply Recipes, Allrecipes, Serious Eats (Dotdash Meredith), Delish
// (Hearst), BBC Good Food, NYT Cooking.

export interface WpSite {
  /** the host the API lives on, as the site serves it (with www. when the site uses it, to skip a redirect) */
  host: string
  /** shown on the cards and the preview */
  name: string
}

export const WP_SITES: WpSite[] = [
  { host: 'www.budgetbytes.com', name: 'Budget Bytes' },
  { host: 'www.recipetineats.com', name: 'RecipeTin Eats' },
  { host: 'pinchofyum.com', name: 'Pinch of Yum' },
  { host: 'cafedelites.com', name: 'Cafe Delites' },
  { host: 'www.spendwithpennies.com', name: 'Spend With Pennies' },
  { host: 'tastesbetterfromscratch.com', name: 'Tastes Better From Scratch' },
  { host: 'www.dinneratthezoo.com', name: 'Dinner at the Zoo' },
  { host: 'therecipecritic.com', name: 'The Recipe Critic' },
  { host: 'damndelicious.net', name: 'Damn Delicious' },
  { host: 'www.gimmesomeoven.com', name: 'Gimme Some Oven' },
  { host: 'natashaskitchen.com', name: "Natasha's Kitchen" },
  { host: 'downshiftology.com', name: 'Downshiftology' },
  { host: 'www.halfbakedharvest.com', name: 'Half Baked Harvest' },
  { host: 'thewoksoflife.com', name: 'The Woks of Life' },
  { host: 'minimalistbaker.com', name: 'Minimalist Baker' },
  { host: 'www.loveandlemons.com', name: 'Love and Lemons' },
  { host: 'sallysbakingaddiction.com', name: "Sally's Baking" },
  { host: 'smittenkitchen.com', name: 'Smitten Kitchen' },
]

/** The curated name for a host ("www.budgetbytes.com" or "budgetbytes.com" -> "Budget Bytes"). */
export function siteNameFor(host: string, sites: WpSite[] = WP_SITES): string | undefined {
  const bare = host.toLowerCase().replace(/^www\./, '')
  return sites.find((s) => s.host.replace(/^www\./, '') === bare)?.name
}
