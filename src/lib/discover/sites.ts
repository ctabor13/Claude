// The food blogs Discover searches. Each runs WordPress, whose standard REST API answers
//   https://<host>/wp-json/wp/v2/posts?search=<query>
// with matching posts (title, link, excerpt, featured photo). Opening a result reads the post's recipe card
// (schema.org Recipe data, which WP Recipe Maker and Tasty Recipes write) with the same extractor as link import.
//
// Edit freely. A good site: runs WordPress, keeps recipes as ordinary posts (not a custom post type), and puts a
// recipe card on each one. A site that fails, times out or turns its API off is skipped quietly for that search,
// so a site that stops answering costs nothing but a request; drop it when it does.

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
  { host: 'minimalistbaker.com', name: 'Minimalist Baker' },
  { host: 'sallysbakingaddiction.com', name: "Sally's Baking" },
  { host: 'www.loveandlemons.com', name: 'Love and Lemons' },
  { host: 'www.gimmesomeoven.com', name: 'Gimme Some Oven' },
  { host: 'downshiftology.com', name: 'Downshiftology' },
  { host: 'natashaskitchen.com', name: "Natasha's Kitchen" },
  { host: 'www.halfbakedharvest.com', name: 'Half Baked Harvest' },
  { host: 'smittenkitchen.com', name: 'Smitten Kitchen' },
  { host: 'thewoksoflife.com', name: 'The Woks of Life' },
]

/** The curated name for a host ("www.budgetbytes.com" or "budgetbytes.com" -> "Budget Bytes"). */
export function siteNameFor(host: string, sites: WpSite[] = WP_SITES): string | undefined {
  const bare = host.toLowerCase().replace(/^www\./, '')
  return sites.find((s) => s.host.replace(/^www\./, '') === bare)?.name
}
