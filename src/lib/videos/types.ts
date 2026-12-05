// "Watch it made": the shape of one YouTube video as the search, the ranking and the player see it.

export interface Video {
  /** the 11-character YouTube id */
  id: string
  title: string
  channel?: string
  /** length in seconds, when known */
  seconds?: number
  views?: number
  /** how long ago it was published, roughly, in days */
  ageDays?: number
  /** a YouTube Short (vertical, under three minutes) */
  short?: boolean
  /** live now, or a stream that hasn't ended */
  live?: boolean
  /** the bit of the description the search shows */
  snippet?: string
}

/** A chapter from a video's description ("2:15 Make the sauce"). */
export interface Chapter {
  /** seconds from the start */
  at: number
  title: string
}

/** The card picture YouTube serves for every video (16:9, 320x180). */
export function thumbUrl(id: string, size: 'mq' | 'hq' = 'mq'): string {
  return `https://i.ytimg.com/vi/${id}/${size}default.jpg`
}

/** The video's page on YouTube ("Open in YouTube"), at a time when given. */
export function watchUrl(id: string, at?: number): string {
  return `https://www.youtube.com/watch?v=${id}${at && at > 1 ? `&t=${Math.floor(at)}s` : ''}`
}

/** A YouTube search page for some words ("Search on YouTube"). */
export function searchPageUrl(q: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`
}
