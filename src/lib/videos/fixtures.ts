// Sample YouTube pages and API answers for the video search tests and the Playwright screenshots (not imported by
// the app). YouTube couldn't be reached from the build machine, so these are written from the structure YouTube's
// pages have had for years and that open-source readers (yt-dlp, youtube-search-python, Invidious) parse:
//   desktop results page   <script nonce>var ytInitialData = {...};</script>, results under
//                          contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents[]
//                          .itemSectionRenderer.contents[]: videoRenderer, reelShelfRenderer (Shorts), shelfRenderer,
//                          adSlotRenderer (ads), lockupViewModel (the newer item), continuationItemRenderer
//   phone results page     var ytInitialData = '\x7b\x22...'; (a string with \x escapes), videoWithContextRenderer
//   watch page             ytInitialPlayerResponse.videoDetails: shortDescription, lengthSeconds
//   Data API v3            search.list (snippet) and videos.list (contentDetails, statistics, snippet)
// No import: the Playwright script loads this file directly.

export interface FixtureVideo {
  id: string
  title: string
  channel: string
  /** "10:32"; omitted for live streams */
  length?: string
  views?: string
  age?: string
  snippet?: string
  live?: boolean
  verified?: boolean
}

const runs = (text: string) => ({ runs: [{ text }] })
const nav = (id: string) => ({
  clickTrackingParams: 'CJQCENwwGAAiEwi',
  commandMetadata: { webCommandMetadata: { url: `/watch?v=${id}`, webPageType: 'WEB_PAGE_TYPE_WATCH', rootVe: 3832 } },
  watchEndpoint: { videoId: id, params: 'qgMHU2VhcmNo', watchEndpointSupportedOnesieConfig: { html5PlaybackOnesieConfig: { commonConfig: { url: `https://rr2---sn-example.googlevideo.com/initplayback?source=youtube&oeis=1&c=WEB&oad=3200&ovd=3200&oaad=11000&oavd=11000&ocs=700&oewis=1&oputc=1&ofpcc=1&msp=1&odepv=1&id=${id}` } } } },
})

/** One desktop result, as YouTube writes it. */
export function videoRenderer(v: FixtureVideo) {
  const channel = { runs: [{ text: v.channel, navigationEndpoint: { browseEndpoint: { browseId: 'UC' + v.channel.replace(/\W/g, '').padEnd(22, 'x').slice(0, 22), canonicalBaseUrl: '/@' + v.channel.replace(/\W/g, '') } } }] }
  return {
    videoRenderer: {
      videoId: v.id,
      thumbnail: {
        thumbnails: [
          { url: `https://i.ytimg.com/vi/${v.id}/hq720.jpg?sqp=-oaymwEcCOgCEMoBSFXyq4qpAw4IARUAAIhCGAFwAcABBg==&rs=AOn4CLB`, width: 360, height: 202 },
          { url: `https://i.ytimg.com/vi/${v.id}/hq720.jpg?sqp=-oaymwEcCNAFEJQDSFXyq4qpAw4IARUAAIhCGAFwAcABBg==&rs=AOn4CLC`, width: 720, height: 404 },
        ],
      },
      title: { runs: [{ text: v.title }], accessibility: { accessibilityData: { label: `${v.title} by ${v.channel} ${v.views ?? ''}` } } },
      longBylineText: channel,
      ...(v.live ? { badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW', label: 'LIVE', trackingParams: 'x' } }] } : {}),
      ...(v.age ? { publishedTimeText: { simpleText: v.age } } : {}),
      ...(v.length ? { lengthText: { accessibility: { accessibilityData: { label: v.length.replace(':', ' minutes, ') + ' seconds' } }, simpleText: v.length } } : {}),
      viewCountText: v.live ? runs(`${v.views ?? '1,234'} watching`) : { simpleText: v.views ?? 'No views' },
      navigationEndpoint: nav(v.id),
      ownerBadges: v.verified ? [{ metadataBadgeRenderer: { icon: { iconType: 'CHECK_CIRCLE_THICK' }, style: 'BADGE_STYLE_TYPE_VERIFIED', tooltip: 'Verified', trackingParams: 'x', accessibilityData: { label: 'Verified' } } }] : undefined,
      ownerText: channel,
      shortBylineText: channel,
      trackingParams: 'CJQCENwwGAAiEwiZ',
      showActionMenu: false,
      shortViewCountText: v.views ? { accessibility: { accessibilityData: { label: v.views } }, simpleText: v.views.replace(/,\d{3},\d{3} views/, 'M views') } : undefined,
      menu: { menuRenderer: { items: [{ menuServiceItemRenderer: { text: runs('Add to queue'), icon: { iconType: 'ADD_TO_QUEUE_TAIL' } } }], trackingParams: 'x', accessibility: { accessibilityData: { label: 'Action menu' } } } },
      channelThumbnailSupportedRenderers: { channelThumbnailWithLinkRenderer: { thumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/abc=s68-c-k-c0x00ffffff-no-rj', width: 68, height: 68 }] } } },
      thumbnailOverlays: [
        ...(v.length ? [{ thumbnailOverlayTimeStatusRenderer: { text: { accessibility: { accessibilityData: { label: v.length } }, simpleText: v.length }, style: 'DEFAULT' } }] : []),
        { thumbnailOverlayToggleButtonRenderer: { isToggled: false, untoggledIcon: { iconType: 'WATCH_LATER' }, toggledIcon: { iconType: 'CHECK' } } },
        { thumbnailOverlayNowPlayingRenderer: { text: runs('Now playing') } },
      ],
      ...(v.snippet
        ? { detailedMetadataSnippets: [{ snippetText: { runs: [{ text: v.snippet.slice(0, 20) }, { text: v.snippet.slice(20, 44), bold: true }, { text: v.snippet.slice(44) }] }, snippetHoverText: runs('From the video description'), maxOneLine: false }] }
        : {}),
      searchVideoResultEntityKey: 'EgsI' + v.id,
    },
  }
}

/** A Short in the Shorts shelf (the current view model). */
export function shortLockup(id: string, title: string, views: string) {
  return {
    shortsLockupViewModel: {
      entityId: `shorts-shelf-item-${id}`,
      accessibilityText: `${title}, ${views} - play Short`,
      thumbnail: { sources: [{ url: `https://i.ytimg.com/vi/${id}/oardefault.jpg?sqp=-oaymwEdCJUDENAFSFWQAgHyq4qpAwwIARUAAIhCcAHAAQY=`, width: 405, height: 720 }] },
      onTap: { innertubeCommand: { clickTrackingParams: 'x', commandMetadata: { webCommandMetadata: { url: `/shorts/${id}`, webPageType: 'WEB_PAGE_TYPE_SHORTS', rootVe: 37414 } }, reelWatchEndpoint: { videoId: id, playerParams: '8AEBoAMBuAQf', overlay: {} } } },
      overlayMetadata: { primaryText: { content: title }, secondaryText: { content: views } },
      indexInCollection: 0,
      menuOnTap: {},
    },
  }
}

/** A Short as older pages write it. */
export function reelItem(id: string, title: string, views: string) {
  return {
    reelItemRenderer: {
      videoId: id,
      headline: { simpleText: title },
      thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${id}/frame0.jpg`, width: 1080, height: 1920 }] },
      viewCountText: { accessibility: { accessibilityData: { label: views } }, simpleText: views },
      navigationEndpoint: { reelWatchEndpoint: { videoId: id } },
      style: 'REEL_ITEM_STYLE_AVATAR_CIRCLE',
      videoType: 'REEL_VIDEO_TYPE_VIDEO',
    },
  }
}

/** The newer result item (a lockup view model). */
export function lockup(v: FixtureVideo) {
  return {
    lockupViewModel: {
      contentImage: {
        thumbnailViewModel: {
          image: { sources: [{ url: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, width: 480, height: 360 }] },
          overlays: [{ thumbnailOverlayBadgeViewModel: { thumbnailBadges: [{ thumbnailBadgeViewModel: { text: v.length ?? 'LIVE', badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT', animationActivationTargetId: v.id } }], position: 'THUMBNAIL_OVERLAY_BADGE_POSITION_BOTTOM_END' } }],
        },
      },
      metadata: {
        lockupMetadataViewModel: {
          title: { content: v.title },
          image: { decoratedAvatarViewModel: { avatar: { avatarViewModel: { image: { sources: [{ url: 'https://yt3.ggpht.com/x=s68', width: 68, height: 68 }] } } } } },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [
                { metadataParts: [{ text: { content: v.channel } }] },
                { metadataParts: [{ text: { content: v.views ?? '' } }, { text: { content: v.age ?? '' } }] },
              ],
              delimiter: ' • ',
            },
          },
        },
      },
      contentId: v.id,
      contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
      rendererContext: { loggingContext: { loggingDirectives: { trackingParams: 'x' } } },
    },
  }
}

/** An ad slot; the item inside it is deliberately video-shaped, so a reader that walks into ads would show it. */
export function adSlot(id: string, title: string) {
  return {
    adSlotRenderer: {
      adSlotMetadata: { slotId: '0:1:0', slotType: 'SLOT_TYPE_IN_FEED', slotPhysicalPosition: 1 },
      fulfillmentContent: {
        fulfilledLayout: {
          inFeedAdLayoutRenderer: {
            adLayoutMetadata: { layoutId: 'x', layoutType: 'LAYOUT_TYPE_DISPLAY_TOP_LANDSCAPE_IMAGE' },
            renderingContent: { videoRenderer: { videoId: id, title: runs(title), lengthText: { simpleText: '0:30' }, viewCountText: { simpleText: '12 views' } } },
          },
        },
      },
      enablePacfLoggingWeb: true,
    },
  }
}

export function reelShelf(items: unknown[]) {
  return { reelShelfRenderer: { title: runs('Shorts'), button: {}, items, trackingParams: 'x', icon: { iconType: 'YOUTUBE_SHORTS_BRAND_24' } } }
}

export function shelf(title: string, items: unknown[]) {
  return { shelfRenderer: { title: { simpleText: title }, content: { verticalListRenderer: { items, collapsedItemCount: 2, collapsedStateButtonText: runs('+ 3 more'), trackingParams: 'x' } }, trackingParams: 'x' } }
}

/** A whole ytInitialData object for a results page. */
export function initialData(query: string, items: unknown[]) {
  return {
    responseContext: {
      serviceTrackingParams: [{ service: 'GFEEDBACK', params: [{ key: 'route', value: 'channel.' }, { key: 'is_casual', value: 'false' }] }],
      mainAppWebResponseContext: { loggedOut: true, trackingParam: 'kx_fmPxhoPZR' },
      webResponseContextExtensionData: { hasDecorated: true },
    },
    estimatedResults: '2417734',
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              { itemSectionRenderer: { contents: items, trackingParams: 'x' } },
              { continuationItemRenderer: { trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN', continuationEndpoint: { continuationCommand: { token: 'EpQDEhZjcmVhbXk', request: 'CONTINUATION_REQUEST_TYPE_SEARCH' } } } },
            ],
            trackingParams: 'x',
            subMenu: { searchSubMenuRenderer: { trackingParams: 'x' } },
            hideBottomSeparator: true,
            targetId: 'search-feed',
          },
        },
      },
    },
    trackingParams: 'x',
    header: { searchHeaderRenderer: { chipBar: {}, searchFilterButton: {}, trackingParams: 'x' } },
    topbar: { desktopTopbarRenderer: { searchbox: { fusionSearchboxRenderer: { searchEndpoint: { searchEndpoint: { query } } } } } },
    refinements: [`${query} easy`, `${query} pasta`],
    targetId: 'search-page',
  }
}

const shell = (body: string) =>
  `<!DOCTYPE html><html style="font-size: 10px;font-family: Roboto, Arial, sans-serif;" lang="en-US" system-icons typography typography-spacing><head><meta http-equiv="origin-trial" content="AmhMBR6zCLzDDxpW"><script data-id="_gd" nonce="aSmpl3N0nc3">window.WIZ_global_data = {"MuJWjd":false};</script><meta http-equiv="X-UA-Compatible" content="IE=edge"/><title>YouTube</title><link rel="shortcut icon" href="https://www.youtube.com/s/desktop/12d5b2c1/img/logos/favicon.ico" type="image/x-icon"><script nonce="aSmpl3N0nc3">var ytcfg={d:function(){return window.yt&&yt.config_||ytcfg.data_||(ytcfg.data_={})},set:function(){}};</script></head><body dir="ltr" no-y-overflow><div id="masthead"></div>${body}<script nonce="aSmpl3N0nc3">if (window.ytcsi) {window.ytcsi.tick('pdr', null, '');}</script></body></html>`

/** A desktop results page. */
export function resultsPage(query: string, items: unknown[]): string {
  const json = JSON.stringify(initialData(query, items))
  return shell(`<script nonce="aSmpl3N0nc3">var ytInitialData = ${json};</script><script nonce="aSmpl3N0nc3">if (window.ytcsi) {window.ytcsi.tick('pdr', null, '');}</script>`)
}

/** The same with window["ytInitialData"] = ... (seen on some page versions). */
export function resultsPageWindow(query: string, items: unknown[]): string {
  return shell(`<script nonce="x">window["ytInitialData"] = ${JSON.stringify(initialData(query, items))};window["ytInitialPlayerResponse"] = null;</script>`)
}

/** The phone page: the data as a JavaScript string with \x escapes, and phone-style items. */
export function phoneResultsPage(query: string, videos: FixtureVideo[]): string {
  const items = videos.map((v) => ({
    videoWithContextRenderer: {
      headline: { runs: [{ text: v.title }], accessibility: { accessibilityData: { label: v.title } } },
      thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, width: 480, height: 270 }] },
      shortBylineText: runs(v.channel),
      lengthText: v.length ? { runs: [{ text: v.length }], accessibility: { accessibilityData: { label: v.length } } } : undefined,
      shortViewCountText: v.views ? runs(v.views) : undefined,
      publishedTimeText: v.age ? runs(v.age) : undefined,
      navigationEndpoint: { watchEndpoint: { videoId: v.id } },
      videoId: v.id,
      trackingParams: 'x',
    },
  }))
  const data = { responseContext: {}, contents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: items } }] } }, query }
  const escaped = JSON.stringify(data).replace(/[{}"'<>&\\/=]/g, (c) => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'))
  return `<!DOCTYPE html><html><head><title>YouTube</title></head><body><script nonce="m">var ytInitialData = '${escaped}';</script></body></html>`
}

/** Google's consent wall, shown instead of results in some regions without the consent cookie. */
export const consentPage = `<!DOCTYPE html><html lang="en"><head><title>Before you continue to YouTube</title></head><body><form action="https://consent.youtube.com/save" method="POST"><input type="hidden" name="gl" value="DE"><button>Accept all</button></form></body></html>`

/** A watch page with a description (chapters) and the length. */
export function watchPage(id: string, title: string, channel: string, description: string, lengthSeconds: number): string {
  const player = { videoDetails: { videoId: id, title, lengthSeconds: String(lengthSeconds), channelId: 'UCx', shortDescription: description, isCrawlable: true, author: channel, isPrivate: false, isLiveContent: false }, playabilityStatus: { status: 'OK', playableInEmbed: true } }
  return `<!DOCTYPE html><html><head><meta property="og:title" content="${title.replace(/"/g, '&quot;')}"><title>${title} - YouTube</title></head><body><script nonce="w">var ytInitialPlayerResponse = ${JSON.stringify(player)};var meta = document.createElement('meta');</script><script nonce="w">var ytInitialData = {"contents":{}};</script></body></html>`
}

/* ------------------------------------------------------------------------------------------------- the samples */

export const TUSCAN: Record<string, FixtureVideo> = {
  best: { id: 'tUsCaNcHk01', title: 'The BEST Creamy Tuscan Chicken Recipe | One Pan Dinner', channel: 'Cafe Delites', length: '10:32', views: '2,134,567 views', age: '3 years ago', verified: true, snippet: 'This creamy Tuscan chicken is loaded with garlic, sun-dried tomatoes and spinach in a Parmesan cream sauce.' },
  pasta: { id: 'tUsCaNpAs02', title: 'Creamy Tuscan Chicken Pasta in 20 Minutes', channel: 'Natasha’s Kitchen', length: '8:14', views: '987,654 views', age: '1 year ago' },
  salmon: { id: 'tUsCaNsAl03', title: 'Creamy Tuscan Salmon (Better Than Restaurant)', channel: 'Downshiftology', length: '9:01', views: '1,543,210 views', age: '2 years ago' },
  meals: { id: 'tUsCaNmEa04', title: '5 Easy Chicken Dinners for Busy Weeknights', channel: 'Pro Home Cooks', length: '18:40', views: '4,321,000 views', age: '4 years ago' },
  live: { id: 'tUsCaNlIv05', title: 'Cooking Creamy Tuscan Chicken LIVE with you!', channel: 'Home Cook Live', views: '1,204', live: true },
  long: { id: 'tUsCaNlOn06', title: 'Creamy Tuscan Chicken | Full Sunday Cooking Stream', channel: 'Slow Sundays', length: '2:14:05', views: '12,004 views', age: '6 months ago' },
  italian: { id: 'tUsCaNiTa07', title: 'Tuscan Chicken with Sun-dried Tomatoes and Spinach', channel: 'Inspired Taste', length: '7:45', views: '356,000 views', age: '5 years ago' },
}

export const TUSCAN_SHORTS = { a: 'tUsCaNsHo08', b: 'tUsCaNsHo09' }
export const TUSCAN_LOCKUP: FixtureVideo = { id: 'tUsCaNlOc10', title: 'Tuscan Chicken Skillet (Low Carb)', channel: 'Low Carb Life', length: '12:04', views: '1.1M views', age: '1 year ago' }

/** "creamy tuscan chicken recipe": an ad first, the classic dish, variants, Shorts, a compilation, a stream. */
export const tuscanPage = resultsPage('creamy tuscan chicken recipe', [
  adSlot('aDvErTiSe01', 'Creamy Tuscan Chicken Meal Kit: 50% off your first box'),
  videoRenderer(TUSCAN.salmon),
  videoRenderer(TUSCAN.best),
  videoRenderer(TUSCAN.pasta),
  reelShelf([shortLockup(TUSCAN_SHORTS.a, 'Tuscan chicken in 60 seconds', '1.2M views'), reelItem(TUSCAN_SHORTS.b, 'Creamy tuscan chicken #shorts', '845K views')]),
  videoRenderer(TUSCAN.meals),
  videoRenderer(TUSCAN.live),
  shelf('People also watched', [videoRenderer(TUSCAN.italian), videoRenderer(TUSCAN.long)]),
  lockup(TUSCAN_LOCKUP),
])

export const MISO: Record<string, FixtureVideo> = {
  salmon: { id: 'mIsOsAlMo01', title: 'Honey Miso Glazed Salmon | 15 Minute Dinner', channel: 'Marion’s Kitchen', length: '6:58', views: '1,876,000 views', age: '2 years ago' },
  dengaku: { id: 'mIsOdEnGa02', title: 'Nasu Dengaku (Japanese Eggplant)', channel: 'Just One Cookbook', length: '9:12', views: '412,300 views', age: '6 years ago' },
  butter: { id: 'mIsObUtTe03', title: 'Grilled Eggplant with Miso Butter', channel: 'Ethan Chlebowski', length: '12:47', views: '655,010 views', age: '1 year ago' },
  soup: { id: 'mIsOsOuP004', title: 'Miso Soup in 10 Minutes', channel: 'Pickled Plum', length: '4:20', views: '2,310,445 views', age: '7 years ago' },
  stir: { id: 'mIsOsTiR005', title: 'Crispy Eggplant Stir Fry', channel: 'Chinese Cooking Demystified', length: '15:33', views: '1,045,990 views', age: '3 years ago' },
}

/** "miso-glazed eggplant recipe": nothing is this exact dish, several come close. */
export const misoPage = resultsPage('miso-glazed eggplant recipe', [
  videoRenderer(MISO.salmon),
  videoRenderer(MISO.dengaku),
  videoRenderer(MISO.butter),
  videoRenderer(MISO.soup),
  videoRenderer(MISO.stir),
])

export const FOLD: Record<string, FixtureVideo> = {
  basics: { id: 'fOlDbAsIc01', title: 'How to Fold Ingredients (Baking Basics)', channel: 'Preppy Kitchen', length: '3:41', views: '512,004 views', age: '3 years ago' },
  whites: { id: 'fOlDwHiTe02', title: 'Folding Egg Whites Without Deflating Them', channel: 'Claire Saffitz', length: '6:02', views: '230,118 views', age: '1 year ago' },
  laundry: { id: 'fOlDlAuNd03', title: 'How to Fold a Fitted Sheet', channel: 'Tidy Home', length: '2:58', views: '9,882,000 views', age: '8 years ago' },
}

export const foldPage = resultsPage('how to fold ingredients baking', [videoRenderer(FOLD.laundry), videoRenderer(FOLD.basics), videoRenderer(FOLD.whites)])

export const TEMPER: Record<string, FixtureVideo> = {
  eggs: { id: 'tEmPeReGg01', title: 'How to Temper Eggs (So They Never Scramble)', channel: 'America’s Test Kitchen', length: '4:12', views: '389,450 views', age: '2 years ago' },
  chocolate: { id: 'tEmPeRcHo02', title: 'How to Temper Chocolate at Home', channel: 'Preppy Kitchen', length: '9:48', views: '1,204,310 views', age: '3 years ago' },
}

export const temperPage = resultsPage('how to temper eggs', [videoRenderer(TEMPER.chocolate), videoRenderer(TEMPER.eggs)])

/** A description with chapters, for the player's markers. */
export const TUSCAN_DESCRIPTION = `This creamy Tuscan chicken is one of our most loved dinners.

FULL RECIPE: https://cafedelites.com/creamy-tuscan-chicken/

0:00 Intro
0:42 Season and sear the chicken
2:55 Garlic, sun-dried tomatoes and spinach
5:10 The Parmesan cream sauce
7:30 Back in the pan
9:15 Taste test

#tuscanchicken #dinner`

export const tuscanWatchPage = watchPage(TUSCAN.best.id, TUSCAN.best.title, TUSCAN.best.channel, TUSCAN_DESCRIPTION, 632)

/** Data API answers for the browser with a key. */
export const apiSearchAnswer = {
  kind: 'youtube#searchListResponse',
  etag: 'x',
  regionCode: 'US',
  pageInfo: { totalResults: 1000000, resultsPerPage: 3 },
  items: [
    { kind: 'youtube#searchResult', etag: 'a', id: { kind: 'youtube#video', videoId: TUSCAN.salmon.id }, snippet: { publishedAt: '2023-03-02T15:00:01Z', channelId: 'UCa', title: 'Creamy Tuscan Salmon (Better Than Restaurant)', description: 'Pan seared salmon in a creamy sauce', thumbnails: {}, channelTitle: 'Downshiftology', liveBroadcastContent: 'none', publishTime: '2023-03-02T15:00:01Z' } },
    { kind: 'youtube#searchResult', etag: 'b', id: { kind: 'youtube#video', videoId: TUSCAN.best.id }, snippet: { publishedAt: '2022-01-10T12:00:00Z', channelId: 'UCb', title: 'The BEST Creamy Tuscan Chicken Recipe | One Pan Dinner', description: 'This creamy Tuscan chicken is loaded with garlic &amp; sun-dried tomatoes', thumbnails: {}, channelTitle: 'Cafe Delites', liveBroadcastContent: 'none', publishTime: '2022-01-10T12:00:00Z' } },
    { kind: 'youtube#searchResult', etag: 'c', id: { kind: 'youtube#video', videoId: 'uPcOmInG001' }, snippet: { publishedAt: '2026-12-31T12:00:00Z', channelId: 'UCc', title: 'Tuscan Chicken Night &#39;Premiere&#39;', description: '', thumbnails: {}, channelTitle: 'Somebody', liveBroadcastContent: 'upcoming', publishTime: '2026-12-31T12:00:00Z' } },
  ],
}

export const apiVideosAnswer = {
  kind: 'youtube#videoListResponse',
  items: [
    { kind: 'youtube#video', id: TUSCAN.salmon.id, snippet: { title: 'Creamy Tuscan Salmon', description: 'x' }, contentDetails: { duration: 'PT9M1S', dimension: '2d', definition: 'hd', caption: 'false' }, statistics: { viewCount: '1543210', likeCount: '20000', favoriteCount: '0', commentCount: '900' } },
    { kind: 'youtube#video', id: TUSCAN.best.id, snippet: { title: TUSCAN.best.title, description: TUSCAN_DESCRIPTION }, contentDetails: { duration: 'PT10M32S' }, statistics: { viewCount: '2134567' } },
  ],
}

export const apiQuotaAnswer = { error: { code: 403, message: 'The request cannot be completed because you have exceeded your quota.', errors: [{ message: 'quota', domain: 'youtube.quota', reason: 'quotaExceeded' }] } }
export const apiBadKeyAnswer = { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', errors: [{ message: 'API key not valid.', domain: 'global', reason: 'badRequest' }], status: 'INVALID_ARGUMENT' } }
