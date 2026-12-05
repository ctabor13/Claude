// "Watch it made": YouTube videos of a recipe or a technique, played inside the app. Loaded with the help panel.
//
//   types     Video, Chapter, thumbnail and YouTube links (types.ts)
//   query     the recipe's own video, what to search for, simpler searches when nothing matches (query.ts)
//   youtube   reading YouTube's results page, the Data API, chapters in a description (youtube.ts)
//   rank      scoring against the dish and the honest "is this the recipe?" decision (rank.ts)
//   search    native page / Data API / CORS proxy, a recipe's searches, a video's details (search.ts)
//   player    the IFrame Player API on youtube-nocookie.com, the embed frame, error codes (player.ts)
//   key       the optional Data API key for the browser, kept on this device only (key.ts, in the main bundle)
export * from './types'
export { alternativeSearches, dishName, knownCreator, searchQueries, sourceVideo, type AltSearch } from './query'
export { ageLabel, clock, parseChapters, viewsLabel } from './youtube'
export { decide, rankVideos, type Decision, type Scored } from './rank'
export { findRecipeVideos, findVideosFor, searchYouTube, videoDetails, VideoSearchError, type Problem, type RecipeVideos, type VideoDetails } from './search'
export { EMBED_HOST, FAILURE_TEXT, failureOf, loadYouTubeApi, makeEmbedFrame, STATE, type PlayerFailure, type YTPlayer } from './player'
