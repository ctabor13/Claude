// How well a YouTube video fits a recipe, and whether any of them is honestly the recipe.
//
// The dish's words (the recipe's title without "Easy", "The Best", "with a side of...", read with Discover's query
// analysis, so "crockpot" and "slow cooker" are the same thing) are looked for in each video's title: dish words and
// proteins count most, cooking methods less, descriptions least. Then:
//   another protein in the title ("Tuscan Salmon" for Tuscan chicken)  not this recipe, ranked far down
//   a compilation ("5 Easy Dinners")                                     not this recipe
//   extra dish words ("Tuscan Chicken Pasta")                            a little lower
//   length: 2 to 40 minutes is best; Shorts and very long videos rank lower; live streams lowest
//   the recipe's own creator's channel                                   a big step up
//   views and recency                                                    tie-breakers only
// A video is a match when its title names every telling word of the dish (exact); otherwise the best ones are
// offered as the closest we found.
import { analyzeQuery, distinctive, proteinConflict, proteinsIn, type Concept } from '../discover/query'
import { mentions } from '../discover/rank'
import { FILLER, isRoundup, stem, words } from '../discover/text'
import type { Video } from './types'

const WEIGHT: Record<Concept['role'], number> = { protein: 1, word: 1, method: 0.6, generic: 0.3 }
/** A dish word found only in the description snippet counts for this much. */
const SNIPPET = 0.3

/** Words in video titles that say nothing about the dish. */
const NOISE = new Set(
  (
    'how make making made makes cook cooking cooked cooks recipe recipes video videos easy easier easiest best better ever ' +
    'perfect perfectly homemade simple quick quickest fast ultimate tutorial guide step steps minute minutes min mins hour hours ' +
    'home style restaurant restaurants than takeout take out way ways you your youll youre never again only all time this that ' +
    'these those i im ive we us it its is are was be will can what why when with without and or of for in on from the a an my ' +
    'our new old secret secrets tip tips trick tricks short shorts reel reels viral tiktok youtube official chef chefs kitchen ' +
    'kitchens food foodie delicious tasty yummy amazing incredible insanely so very really super more most less just like love ' +
    'loved favorite favourite one two three four five six seven eight nine ten first last top healthy healthier version edition ' +
    'series episode ep part pt asmr vlog full complete classic authentic traditional real proper original famous world worlds ' +
    'lazy dinner lunch breakfast brunch meal meals weeknight family kid kids friendly budget cheap pan pot sheet oven stovetop ' +
    'skillet dish dishes good great taste tastes flavor flavour flavorful juicy tender crispy creamy cheesy spicy every everyone ' +
    'need know try trying day days night idea ideas life changing game changer must don dont do does better learn learning ' +
    'beginner beginners basic basics master masterclass technique techniques method methods vs versus style styled at by'
  )
    .split(' ')
    .map(stem),
)

export interface RankContext {
  /** what the video should be of: the recipe's dish name, or a technique ("temper eggs") */
  title: string
  /** the recipe's whole title ("Creamy Tuscan Chicken"): naming it exactly breaks ties */
  full?: string
  /** a creator whose own video would be the recipe itself */
  creator?: string | null
  kind?: 'recipe' | 'technique'
}

export interface Scored {
  video: Video
  /** overall rank (0..1-ish) */
  score: number
  /** how much of the dish the title names (0..1) */
  match: number
  /** the title names the whole dish, no other protein, not a compilation or a stream */
  exact: boolean
  /** from the recipe's own creator */
  creator: boolean
  /** words in the title about something other than the dish */
  extras: number
}

const tokens = (s: string | undefined) => (s ? words(s).map(stem) : [])
const norm = (s: string) => words(s).join(' ')

/** How suitable a video's length is (1 best). */
export function lengthFit(v: Pick<Video, 'seconds' | 'short' | 'live'>, kind: 'recipe' | 'technique' = 'recipe'): number {
  if (v.live) return 0.3
  const s = v.seconds
  if (kind === 'technique') {
    if (v.short) return 0.75
    if (s == null) return 0.8
    if (s < 30) return 0.5
    if (s <= 900) return 1
    if (s <= 1800) return 0.85
    return 0.6
  }
  if (v.short || (s != null && s < 60)) return 0.55
  if (s == null) return 0.75
  if (s < 120) return 0.8
  if (s <= 2400) return 1
  if (s <= 3600) return 0.8
  return 0.55
}

/** A compilation rather than one recipe: "5 Easy Dinners", "3 Ways to...", "Meal Prep for the Week". */
export function isCompilation(title: string): boolean {
  const t = title.toLowerCase()
  if (isRoundup(t)) return true
  return /\b\d+\s+(?:ways|recipes|dishes|dinners|meals|ideas|things|easy|quick|healthy)\b|\bmeal\s*prep\b|\bwhat i eat\b|\bfull day of eating\b|\bmukbang\b|\breact(?:s|ing|ion)\b/.test(t)
}

/** One video against the dish. */
export function scoreVideo(v: Video, ctx: RankContext, info = analyzeQuery(ctx.title)): Scored {
  const kind = ctx.kind ?? 'recipe'
  const title = tokens(v.title)
  const snippet = tokens(v.snippet)
  const telling = new Set(distinctive(info))
  // The dish's head word ("eggplant" in "miso-glazed eggplant") says most what it is.
  const head = [...info.concepts].reverse().find((c) => c.role === 'word' || c.role === 'protein')
  let total = 0
  let got = 0
  let tellingHit = 0
  const covered = new Set<string>()
  for (const c of info.concepts) {
    const w = WEIGHT[c.role] * (c === head && info.concepts.length > 1 ? 1.5 : 1)
    total += w
    if (mentions(title, c)) {
      got += w
      if (telling.has(c)) tellingHit++
      for (const f of c.forms) for (const t of f) covered.add(t)
    } else if (mentions(snippet, c)) got += w * SNIPPET
  }
  const match = total ? got / total : 0
  const coverage = telling.size ? tellingHit / telling.size : 0
  const conflict = proteinConflict(info.proteins, proteinsIn(title))
  const compilation = isCompilation(v.title)

  const creatorWords = new Set([...tokens(ctx.creator ?? ''), ...tokens(v.channel)])
  const extraSet = new Set(
    title.filter((t) => t.length > 2 && !/^\d/.test(t) && !covered.has(t) && !NOISE.has(t) && !FILLER.has(t) && !creatorWords.has(t)),
  )
  const extras = extraSet.size

  const creator = !!ctx.creator && !!v.channel && sameCreator(ctx.creator, v.channel)
  const views = v.views != null ? Math.min(1, Math.log10(v.views + 1) / 7) : 0.3
  const recency = v.ageDays != null ? Math.max(0, 1 - v.ageDays / (365 * 12)) : 0.5
  // the recipe's own words, descriptions included ("creamy"), named in the title
  const own = ctx.full ? [...new Set(tokens(ctx.full).filter((t) => !FILLER.has(t) && t.length > 1))] : []
  const exactWords = own.length ? own.filter((t) => title.includes(t)).length / own.length : 0

  let relevance = match
  if (conflict) relevance *= 0.35
  if (compilation) relevance *= 0.5
  const score =
    0.6 * relevance +
    0.16 * lengthFit(v, kind) +
    0.07 * views +
    0.03 * recency +
    0.06 * exactWords +
    (creator ? 0.14 : 0) -
    (kind === 'recipe' ? Math.min(0.15, extras * 0.03) : 0)

  // a technique video must name the technique itself ("fold"), not only what it's done to
  const verb = info.concepts[0] ? mentions(title, info.concepts[0]) : false
  const exact =
    kind === 'technique'
      ? verb && coverage >= 0.5 && match >= 0.5 && !compilation && !v.live
      : coverage === 1 && match >= 0.6 && !conflict && !compilation && !v.live && extras <= 3
  return { video: v, score, match, exact, creator, extras }
}

function sameCreator(a: string, b: string): boolean {
  const x = norm(a).replace(/\s+/g, '')
  const y = norm(b).replace(/\s+/g, '')
  return !!x && !!y && (x === y || (x.length >= 5 && y.includes(x)) || (y.length >= 5 && x.includes(y)))
}

/** Every video scored, best first (each keeps its search order among equals). */
export function rankVideos(videos: Video[], ctx: RankContext): Scored[] {
  const info = analyzeQuery(ctx.title)
  return videos
    .map((v, i) => ({ s: scoreVideo(v, ctx, info), i }))
    .sort((a, b) => b.s.score - a.s.score || a.i - b.i)
    .map((x) => x.s)
}

export type Decision =
  /** this is the recipe: the best exact video, and the others worth a look */
  | { kind: 'match'; best: Scored; more: Scored[] }
  /** nothing is the recipe itself: the nearest ones (maybe none) */
  | { kind: 'none'; closest: Scored[] }

/** Decides honestly whether any video is the recipe. */
export function decide(ranked: Scored[], max = 8): Decision {
  const best = ranked.find((s) => s.exact)
  if (best) return { kind: 'match', best, more: ranked.filter((s) => s !== best && s.match > 0.2).slice(0, max) }
  return { kind: 'none', closest: ranked.filter((s) => s.match >= 0.25).slice(0, 4) }
}
