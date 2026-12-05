// Sample answers for the photo search tests (not imported by the app). None of these sites could be reached from the
// build machine, so they are written from the shapes established open-source scrapers read and the APIs document:
//   Bing       ddgs' bing_images engine and bing_image_downloader: a.iusc[m] holding HTML-escaped JSON (murl, turl,
//              purl, t), the size in div.img_info > span.nowrap ("1200 x 800 · jpeg"), the site in div.lnkw
//   DuckDuckGo ddgs' duckduckgo_images engine: vqd token in the HTML page, i.js -> { results: [...], next }
//   Commons    MediaWiki Action API, generator=search + prop=imageinfo, formatversion=2
//   Openverse  api.openverse.org/v1/images/ (WordPress/openverse API serializers)
//   recipe page a WordPress post with WP Recipe Maker's JSON-LD (image in three crops) and Yoast's graph

export interface BingItem {
  murl: string
  turl?: string
  purl: string
  t: string
  w?: number
  h?: number
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** One Bing result <li> as images/async writes it. */
export function bingLi(it: BingItem, i: number): string {
  const turl = it.turl ?? `https://tse${(i % 4) + 1}.mm.bing.net/th/id/OIP.${(i * 7919).toString(36)}AbCdEf${i}?pid=Api`
  const m = JSON.stringify({ sid: '', cturl: '', cid: `c${i}`, purl: it.purl, murl: it.murl, turl, md5: `${i}`.padStart(32, 'a'), shkey: '', t: it.t, mid: `M${i}`, desc: '' })
    // Bing marks the matched words with private-use characters, written as JSON escapes
    .replace(/("t":"[^"]*?)Chicken/, '$1\\ue000Chicken\\ue001')
  const mad = JSON.stringify({ turl: `${turl}&w=276&h=184&c=7`, maw: '276', mah: '184', mid: `M${i}` })
  const host = new URL(it.purl).hostname.replace(/^www\./, '')
  const size = it.w && it.h ? `<span class="nowrap">${it.w} x ${it.h} &#183; jpeg</span>` : ''
  return (
    `<li data-idx="${i + 1}" data-row="${Math.floor(i / 5)}" data-col="${i % 5}"><div class="iuscp isv" data-evt="1" style="width:276px;height:184px">` +
    `<div class="imgpt" data-hoveroff="1" style="width:276px;height:184px">` +
    `<a class="iusc" style="height:184px;width:276px" m="${esc(m)}" mad="${esc(mad)}" href="/images/search?view=detailV2&amp;ccid=c${i}&amp;id=M${i}&amp;thid=OIP.x&amp;mediaurl=${encodeURIComponent(it.murl)}" h="ID=images,5040.${i + 1}">` +
    `<div class="img_cont hoff"><img class="mimg" style="background-color:#a87f2e;color:#a87f2e" height="184" width="276" alt="${esc(it.t)}" src="${esc(turl)}&amp;w=276&amp;h=184&amp;c=7&amp;r=0&amp;o=5&amp;pid=1.7" /></div></a>` +
    `<div class="img_info hon">${size}<div class="lnkw"><a target="_blank" title="${esc(it.t)}" href="${esc(it.purl)}" h="ID=images.1,5070.${i + 1}">${host}</a></div></div>` +
    `</div><div class="infopt"><a class="inflnk" aria-label="${esc(it.t)}" href="${esc(it.purl)}">${esc(it.t)}</a></div></div></li>`
  )
}

/** A page of Bing's images/async answer. */
export function bingPage(items: BingItem[]): string {
  return `<div class="dgControl hover" data-nextUrl="/images/async?q=chicken+tikka+masala&amp;first=35&amp;count=35"><ul class="dgControl_list ">${items.map(bingLi).join('')}</ul></div>`
}

export const bingTikka: BingItem[] = [
  { murl: 'https://www.recipetineats.com/tachyon/2017/12/Chicken-Tikka-Masala_1.jpg', purl: 'https://www.recipetineats.com/chicken-tikka-masala/', t: 'Chicken Tikka Masala | RecipeTin Eats', w: 1200, h: 1800 },
  { murl: 'https://cafedelites.com/wp-content/uploads/2018/04/Best-Chicken-Tikka-Masala-IMAGE-1.jpg', purl: 'https://cafedelites.com/chicken-tikka-masala/', t: 'Best Chicken Tikka Masala - Cafe Delites', w: 1200, h: 1200 },
  // a tall Pinterest pin: too tall for a 4:5 photo
  { murl: 'https://i.pinimg.com/originals/3a/4b/5c/3a4b5c-tikka-pin.jpg', purl: 'https://www.pinterest.com/pin/12345/', t: 'Chicken tikka masala pin', w: 735, h: 1650 },
  // tiny
  { murl: 'https://example-forum.net/uploads/tikka-small.jpg', purl: 'https://example-forum.net/t/tikka', t: 'my tikka', w: 220, h: 160 },
  { murl: 'http://www.seriouseats.com/images/2015/09/20150909-chicken-tikka-masala.jpg', purl: 'https://www.seriouseats.com/chicken-tikka-masala', t: 'Chicken Tikka Masala Recipe', w: 1500, h: 1125 },
  // the same photo as the first, at another size through the site's CDN
  { murl: 'https://www.recipetineats.com/tachyon/2017/12/Chicken-Tikka-Masala_1.jpg?w=500', purl: 'https://www.recipetineats.com/chicken-tikka-masala/', t: 'Chicken Tikka Masala', w: 500, h: 750 },
  { murl: 'https://www.allrecipes.com/thmb/abc=/1500x0/filters:no_upscale()/tikka-4x3.jpg', purl: 'https://www.allrecipes.com/recipe/45736/chicken-tikka-masala/', t: 'Chicken Tikka Masala Recipe', w: 1500, h: 1125 },
  // no size box
  { murl: 'https://www.bbcgoodfood.com/sites/default/files/recipe-collections/tikka.jpg', purl: 'https://www.bbcgoodfood.com/recipes/chicken-tikka-masala', t: 'Chicken tikka masala' },
  // a logo
  { murl: 'https://www.somesite.com/wp-content/uploads/site-logo.png', purl: 'https://www.somesite.com/', t: 'Logo', w: 600, h: 600 },
]

/** What Bing answers a client it thinks is a bot. */
export const bingCaptcha = `<!DOCTYPE html><html><head><title>Bing</title></head><body><div id="b_content"><h1>One last step</h1><p>Please solve the challenge below to continue</p></div></body></html>`

export const ddgTokenPage = `<!DOCTYPE html><html lang="en-US"><head><meta charset="utf-8"><title>chicken tikka masala at DuckDuckGo</title>
<link rel="preload" href="/dist/lib/l.js" as="script"></head><body><script type="text/javascript">DDG.ready(function () {DDG.duckbar.future_signal_tab({signal:'medium',from:'images'}); DDG.deep.initialize('/d.js?q=chicken%20tikka%20masala&l=us-en&s=0&dl=en&ct=US&vqd=4-213476549817426340987123498721349872&p_ent=&ex=-1&sp=0&biaexp=b&msvrtexp=b');});</script>
<script>nrj('/t.js?q=chicken%20tikka%20masala&vqd="4-213476549817426340987123498721349872"&l=us-en');</script></body></html>`

export const ddgImages = {
  query: 'chicken tikka masala',
  queryEncoded: 'chicken%20tikka%20masala',
  ads: null,
  response_type: 'places',
  results: [
    {
      height: 1365,
      image: 'https://www.kitchensanctuary.com/wp-content/uploads/2019/10/Chicken-Tikka-Masala-square-FS-50.jpg',
      image_token: 'a1b2c3',
      source: 'Bing',
      thumbnail: 'https://tse3.mm.bing.net/th?id=OIP.Zx1Kq0ZQ7wJm&pid=Api',
      thumbnail_token: 'd4e5f6',
      title: 'Chicken Tikka Masala - Nicky’s Kitchen Sanctuary',
      url: 'https://www.kitchensanctuary.com/chicken-tikka-masala/',
      width: 1365,
    },
    {
      height: 2000,
      image: 'https://www.indianhealthyrecipes.com/wp-content/uploads/2022/03/chicken-tikka-masala-recipe.jpg',
      image_token: 'g7h8',
      source: 'Bing',
      thumbnail: 'https://tse1.mm.bing.net/th?id=OIP.Hh2Qp9&pid=Api',
      thumbnail_token: 'i9j0',
      title: 'Chicken Tikka Masala Recipe - Swasthi’s Recipes',
      url: 'https://www.indianhealthyrecipes.com/chicken-tikka-masala/',
      width: 1500,
    },
    {
      height: 90,
      image: 'https://cdn.example.com/icons/tikka-icon.png',
      image_token: 'k1',
      source: 'Bing',
      thumbnail: 'https://tse2.mm.bing.net/th?id=OIP.icon&pid=Api',
      thumbnail_token: 'k2',
      title: 'icon',
      url: 'https://cdn.example.com/',
      width: 90,
    },
  ],
  next: 'i.js?q=chicken%20tikka%20masala&o=json&p=1&s=100&u=bing&f=,,,type:photo,,&l=us-en',
  vqd: { 'chicken%20tikka%20masala': '4-213476549817426340987123498721349872' },
}

export const commonsAnswer = {
  batchcomplete: true,
  continue: { gsroffset: 24, continue: 'gsroffset||' },
  query: {
    pages: [
      {
        pageid: 2002,
        ns: 6,
        title: 'File:Chicken tikka masala (cropped).jpg',
        index: 2,
        imagerepository: 'local',
        imageinfo: [
          {
            size: 801234,
            width: 1024,
            height: 768,
            thumburl: 'https://upload.wikimedia.org/wikipedia/commons/9/9a/Chicken_tikka_masala_%28cropped%29.jpg',
            thumbwidth: 1024,
            thumbheight: 768,
            url: 'https://upload.wikimedia.org/wikipedia/commons/9/9a/Chicken_tikka_masala_%28cropped%29.jpg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Chicken_tikka_masala_(cropped).jpg',
            descriptionshorturl: 'https://commons.wikimedia.org/w/index.php?curid=2002',
            mime: 'image/jpeg',
            extmetadata: { Artist: { value: 'Unknown author', source: 'commons-desc-page' }, LicenseShortName: { value: 'Public domain', source: 'commons-desc-page' } },
          },
        ],
      },
      {
        pageid: 1001,
        ns: 6,
        title: 'File:Chicken Tikka Masala at a restaurant.jpg',
        index: 1,
        imagerepository: 'local',
        imageinfo: [
          {
            size: 4512345,
            width: 4000,
            height: 3000,
            thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/4f/Chicken_Tikka_Masala_at_a_restaurant.jpg/1280px-Chicken_Tikka_Masala_at_a_restaurant.jpg',
            thumbwidth: 1280,
            thumbheight: 960,
            url: 'https://upload.wikimedia.org/wikipedia/commons/4/4f/Chicken_Tikka_Masala_at_a_restaurant.jpg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Chicken_Tikka_Masala_at_a_restaurant.jpg',
            descriptionshorturl: 'https://commons.wikimedia.org/w/index.php?curid=1001',
            mime: 'image/jpeg',
            extmetadata: {
              Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Ana" title="User:Ana">Ana P.</a>', source: 'commons-desc-page' },
              LicenseShortName: { value: 'CC BY-SA 4.0', source: 'commons-desc-page', hidden: '' },
            },
          },
        ],
      },
      {
        pageid: 3003,
        ns: 6,
        title: 'File:Tikka masala diagram.svg',
        index: 3,
        imagerepository: 'local',
        imageinfo: [
          {
            width: 800,
            height: 600,
            thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/1a/Tikka_masala_diagram.svg/1280px-Tikka_masala_diagram.svg.png',
            thumbwidth: 1280,
            thumbheight: 960,
            url: 'https://upload.wikimedia.org/wikipedia/commons/1/1a/Tikka_masala_diagram.svg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Tikka_masala_diagram.svg',
            mime: 'image/svg+xml',
          },
        ],
      },
    ],
  },
}

export const openverseAnswer = {
  result_count: 61,
  page_count: 4,
  page_size: 20,
  page: 1,
  results: [
    {
      id: '0f8b2f2e-9a4d-4b7c-8a55-1d2c3b4a5e6f',
      title: 'Chicken tikka masala',
      indexed_on: '2020-04-21T09:34:07.123456Z',
      foreign_landing_url: 'https://www.flickr.com/photos/12345678@N00/2345678901',
      url: 'https://live.staticflickr.com/1234/2345678901_abcdef1234_b.jpg',
      creator: 'jules',
      creator_url: 'https://www.flickr.com/photos/12345678@N00',
      license: 'by',
      license_version: '2.0',
      license_url: 'https://creativecommons.org/licenses/by/2.0/',
      provider: 'flickr',
      source: 'flickr',
      category: 'photograph',
      filesize: null,
      filetype: 'jpg',
      tags: [{ name: 'curry', accuracy: null }],
      attribution: '"Chicken tikka masala" by jules is licensed under CC BY 2.0.',
      fields_matched: ['title'],
      mature: false,
      height: 683,
      width: 1024,
      thumbnail: 'https://api.openverse.org/v1/images/0f8b2f2e-9a4d-4b7c-8a55-1d2c3b4a5e6f/thumb/',
      detail_url: 'https://api.openverse.org/v1/images/0f8b2f2e-9a4d-4b7c-8a55-1d2c3b4a5e6f/',
      related_url: 'https://api.openverse.org/v1/images/0f8b2f2e-9a4d-4b7c-8a55-1d2c3b4a5e6f/related/',
    },
    {
      id: '7c6d5e4f-3a2b-1c0d-9e8f-7a6b5c4d3e2f',
      title: 'Tikka',
      foreign_landing_url: 'https://www.flickr.com/photos/987654@N02/1111111111',
      url: 'https://live.staticflickr.com/5555/1111111111_fedcba9876_o.jpg',
      creator: 'Sam',
      license: 'cc0',
      license_version: '1.0',
      provider: 'flickr',
      source: 'flickr',
      height: 3000,
      width: 2400,
      thumbnail: 'https://api.openverse.org/v1/images/7c6d5e4f-3a2b-1c0d-9e8f-7a6b5c4d3e2f/thumb/',
    },
  ],
  warnings: [],
}

const SITE = 'https://www.example-curry.com'
const UP = `${SITE}/wp-content/uploads/2024/02`

/** A WordPress recipe post: WP Recipe Maker's Recipe image in three crops, Yoast's graph, og:image and content photos. */
export const recipePage = `<!DOCTYPE html><html lang="en-US"><head>
<meta charset="UTF-8"><title>Chicken Tikka Masala - Example Curry</title>
<meta property="og:title" content="Chicken Tikka Masala">
<meta property="og:image" content="${UP}/tikka-masala-hero.jpg">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="1500">
<meta name="twitter:image" content="${UP}/tikka-masala-hero.jpg">
<link rel="icon" href="${SITE}/favicon.ico">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
 {"@type":"WebPage","@id":"${SITE}/tikka/","primaryImageOfPage":{"@id":"${SITE}/tikka/#primaryimage"},"thumbnailUrl":"${UP}/tikka-masala-hero.jpg"},
 {"@type":"ImageObject","@id":"${SITE}/tikka/#primaryimage","url":"${UP}/tikka-masala-hero.jpg","contentUrl":"${UP}/tikka-masala-hero.jpg","width":1200,"height":1500},
 {"@type":"Organization","@id":"${SITE}/#organization","name":"Example Curry","logo":{"@type":"ImageObject","@id":"${SITE}/#/schema/logo/image/","url":"${UP}/example-curry-logo.png","width":512,"height":512}},
 {"@type":"Recipe","name":"Chicken Tikka Masala","author":{"@type":"Person","name":"Priya","image":"https://secure.gravatar.com/avatar/abc?s=96"},
  "image":["${UP}/tikka-masala-hero-500x500.jpg","${UP}/tikka-masala-hero-500x375.jpg","${UP}/tikka-masala-hero-480x270.jpg","${UP}/tikka-masala-hero.jpg"],
  "recipeIngredient":["1 lb chicken"],"recipeInstructions":[{"@type":"HowToStep","text":"Cook it."}]}
]}</script>
</head><body>
<header><img src="${UP}/example-curry-logo.png" width="300" height="80" alt="Example Curry"></header>
<article class="post"><div class="entry-content">
<p>Creamy, smoky and better than takeout.</p>
<img src="data:image/svg+xml,%3Csvg%3E%3C/svg%3E" data-lazy-src="${UP}/tikka-marinating-1024x683.jpg" data-lazy-srcset="${UP}/tikka-marinating-300x200.jpg 300w, ${UP}/tikka-marinating-1024x683.jpg 1024w, ${UP}/tikka-marinating.jpg 1600w" width="1024" height="683" alt="Chicken marinating in yogurt">
<img src="${UP}/tikka-in-pan-1024x1536.jpg" srcset="${UP}/tikka-in-pan-200x300.jpg 200w, ${UP}/tikka-in-pan-1024x1536.jpg 1024w" width="1024" height="1536" alt="Tikka masala simmering">
<img src="${UP}/jump-to-recipe-button.png" width="200" height="60" alt="Jump to recipe">
<img src="${UP}/spice-icon-64x64.png" alt="">
<img src="https://secure.gravatar.com/avatar/abc?s=96" class="avatar" alt="Priya">
<img src="${UP}/tikka-small-150x150.jpg" alt="">
</div></article>
<aside class="sidebar"><img src="${UP}/popular-post-768x1024.jpg" width="768" height="1024"></aside>
</body></html>`
