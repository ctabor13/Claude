import { describe, expect, it } from 'vitest'
import {
  cleanCaption, instagramCode, isTikTokPostUrl, parseInstagramEmbed, parseInstagramMeta, parseTikTokOembed,
  parseTikTokPage, parseYouTubeOembed, parseYouTubeWatch, pickSubtitle, recipeLinks, socialKind, subtitleText, youtubeId,
} from './social'

import { tiktokPage } from './tiktok.fixture'

describe('recognising video links', () => {
  it('knows the sites', () => {
    expect(socialKind('https://vm.tiktok.com/ZMabc123/')).toBe('tiktok')
    expect(socialKind('https://www.tiktok.com/@chef/video/7312345678901234567')).toBe('tiktok')
    expect(socialKind('https://www.instagram.com/reel/C9xYz12AbCd/?igsh=abc')).toBe('instagram')
    expect(socialKind('https://youtu.be/dQw4w9WgXcQ')).toBe('youtube')
    expect(socialKind('https://m.youtube.com/shorts/dQw4w9WgXcQ')).toBe('youtube')
    expect(socialKind('https://pin.it/abc')).toBe('pinterest')
    expect(socialKind('https://www.seriouseats.com/pasta')).toBeNull()
  })

  it('finds YouTube video ids', () => {
    expect(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s')).toBe('dQw4w9WgXcQ')
    expect(youtubeId('https://youtu.be/dQw4w9WgXcQ?si=xyz')).toBe('dQw4w9WgXcQ')
    expect(youtubeId('https://youtube.com/shorts/aB3_dE-fG9h?feature=share')).toBe('aB3_dE-fG9h')
    expect(youtubeId('https://www.youtube.com/live/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(youtubeId('https://www.youtube.com/@chef')).toBeNull()
  })

  it('finds Instagram shortcodes', () => {
    expect(instagramCode('https://www.instagram.com/p/C1abcDEF/')).toBe('C1abcDEF')
    expect(instagramCode('https://www.instagram.com/reel/C9xYz12AbCd/?igsh=abc')).toBe('C9xYz12AbCd')
    expect(instagramCode('https://www.instagram.com/someuser/reel/C9xYz12AbCd/')).toBe('C9xYz12AbCd')
    expect(instagramCode('https://www.instagram.com/share/reel/BAabc123')).toBeNull()
  })

  it('tells TikTok post links from short links', () => {
    expect(isTikTokPostUrl('https://www.tiktok.com/@chef/video/7312345678901234567')).toBe(true)
    expect(isTikTokPostUrl('https://vm.tiktok.com/ZMabc123/')).toBe(false)
  })
})

describe('reading captions', () => {
  it('reads TikTok oEmbed', () => {
    const json = JSON.stringify({
      version: '1.0',
      type: 'video',
      title: 'Garlic noodles 🍜 Ingredients: 8 oz noodles, 4 tbsp butter #noodles',
      author_name: 'Chef Kim',
      author_unique_id: 'chefkim',
      thumbnail_url: 'https://p16-sign.tiktokcdn.com/thumb.jpeg?x-expires=1',
      provider_name: 'TikTok',
    })
    expect(parseTikTokOembed(json)).toEqual({
      caption: 'Garlic noodles 🍜 Ingredients: 8 oz noodles, 4 tbsp butter #noodles',
      author: '@chefkim',
      image: 'https://p16-sign.tiktokcdn.com/thumb.jpeg?x-expires=1',
    })
    expect(parseTikTokOembed('<html>captcha</html>')).toBeNull()
  })

  it('reads a TikTok post page: caption, author, cover and subtitle links', () => {
    const item = {
      id: '7000000000000000001',
      desc: 'Protein mug cake 🍫 #dessert ',
      author: { uniqueId: 'mugmaker', nickname: 'Mug Maker' },
      video: {
        cover: 'https://p16-sign.tiktokcdn-us.com/cover.jpeg',
        originCover: 'https://p16-sign.tiktokcdn-us.com/origin.jpeg',
        subtitleInfos: [
          { LanguageCodeName: 'eng-US', Url: 'https://v16m-webapp.tiktokcdn-us.com/a/creator', Format: 'creator_caption', Source: 'LC' },
          { LanguageCodeName: 'eng-US', Url: 'https://v16m-webapp.tiktokcdn-us.com/b/vtt', Format: 'webvtt', Source: 'MT' },
        ],
        claInfo: { captionInfos: [{ language: 'spa-ES', url: 'https://v16m-webapp.tiktokcdn-us.com/c/es', captionFormat: 'webvtt', isOriginalCaption: false }] },
      },
    }
    for (const key of ['webapp.reflow.video.detail', 'webapp.video-detail']) {
      const p = parseTikTokPage(tiktokPage(key, item))!
      expect(p).toMatchObject({ caption: 'Protein mug cake 🍫 #dessert', author: '@mugmaker', image: 'https://p16-sign.tiktokcdn-us.com/origin.jpeg' })
      expect(p.subtitles.map((x) => `${x.source}/${x.format}/${x.language}`)).toEqual(['LC/creator_caption/eng-US', 'MT/webvtt/eng-US', 'ASR/webvtt/spa-ES'])
      expect(pickSubtitle(p.subtitles, 'es-ES')?.format).toBe('creator_caption')
    }
  })

  it('reads the TikTok page data as a fallback', () => {
    const html = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{"itemStruct":{"id":"1","desc":"Easy soup\\nIngredients:\\n2 carrots","author":{"uniqueId":"souper"}}}</script>`
    expect(parseTikTokPage(html)).toMatchObject({ caption: 'Easy soup\nIngredients:\n2 carrots', author: '@souper' })
  })

  it('reads the Instagram embed caption', () => {
    const html = `<html><body><div class="EmbeddedMedia"><img class="EmbeddedMediaImage" alt="" src="https://scontent.cdninstagram.com/v/t51/p.jpg?stp=1&amp;oh=x"/></div>
      <div class="Caption"><a class="CaptionUsername" href="https://www.instagram.com/pastaqueen/" target="_blank">pastaqueen</a><br /><br />Creamy tuscan pasta 🍝<br /><br />Ingredients:<br />- 8 oz penne<br />- 1 cup cream<br />- 2 cloves garlic<br /><br />Method:<br />1. Boil the pasta for 10 minutes.<br />2. Simmer the cream &amp; garlic.<div class="CaptionComments"><a href="#">View all 88 comments</a></div></div></body></html>`
    const p = parseInstagramEmbed(html)!
    expect(p.author).toBe('@pastaqueen')
    expect(p.caption?.startsWith('Creamy tuscan pasta 🍝\n\nIngredients:\n- 8 oz penne')).toBe(true)
    expect(p.caption).toContain('2. Simmer the cream & garlic.')
    expect(p.caption).not.toContain('View all')
    expect(p.image).toBe('https://scontent.cdninstagram.com/v/t51/p.jpg?stp=1&oh=x')
  })

  it('reads the Instagram caption from embedded JSON, escaped or not', () => {
    const data = { shortcode_media: { owner: { id: '1', username: 'bakerbee' }, edge_media_to_caption: { edges: [{ node: { text: 'Banana bread\n2 bananas\n1 cup flour' } }] } } }
    expect(parseInstagramEmbed(`<script>window.__x = ${JSON.stringify(data)}</script>`)).toMatchObject({
      caption: 'Banana bread\n2 bananas\n1 cup flour',
      author: '@bakerbee',
    })
    const escaped = JSON.stringify(JSON.stringify(data)).slice(1, -1)
    expect(parseInstagramEmbed(`<script>s.handle({"contextJSON":"${escaped}"})</script>`)?.caption).toBe('Banana bread\n2 bananas\n1 cup flour')
  })

  it('reads the Instagram og:description', () => {
    const html = `<meta property="og:description" content="1,234 likes, 5 comments - lemonkitchen on March 3, 2025: &quot;Lemon pasta. 250g spaghetti&quot;">`
    expect(parseInstagramMeta(html)).toMatchObject({ caption: 'Lemon pasta. 250g spaghetti', author: '@lemonkitchen' })
  })

  it('reads the full YouTube description', () => {
    const player = {
      videoDetails: {
        videoId: 'dQw4w9WgXcQ',
        title: 'Perfect Pancakes',
        keywords: ['pancakes'],
        shortDescription: 'Fluffy pancakes & tips.\n\nIngredients:\n1 cup flour\n2 eggs\n\n"Best" ever',
        author: 'Chef Sam',
      },
      microformat: { playerMicroformatRenderer: { ownerChannelName: 'Chef Sam Cooks' } },
    }
    const html = `<html><head><meta property="og:title" content="Perfect Pancakes"><title>Perfect Pancakes - YouTube</title></head>
      <script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script></html>`
    expect(parseYouTubeWatch(html)).toEqual({
      caption: 'Fluffy pancakes & tips.\n\nIngredients:\n1 cup flour\n2 eggs\n\n"Best" ever',
      title: 'Perfect Pancakes',
      author: 'Chef Sam Cooks',
    })
  })

  it('reads YouTube oEmbed', () => {
    expect(parseYouTubeOembed(JSON.stringify({ title: 'Ramen', author_name: 'Noodle Co', thumbnail_url: 'https://i.ytimg.com/x.jpg' }))).toEqual({
      caption: '',
      title: 'Ramen',
      author: 'Noodle Co',
      image: 'https://i.ytimg.com/x.jpg',
    })
  })
})

describe('subtitles', () => {
  it('reads WebVTT, in time order, without tags or repeats', () => {
    const vtt = `WEBVTT\n\n00:00:05.000 --> 00:00:07.000\nthen whisk it\n\n00:00:00.500 --> 00:00:02.000\n<c>grab 2 eggs</c>\n\n00:00:02.000 --> 00:00:04.000\ngrab 2 eggs\n\n01:02.000 --> 01:03.500\nenjoy &amp; share`
    expect(subtitleText(vtt)).toBe('grab 2 eggs\nthen whisk it\nenjoy & share')
  })

  it("reads TikTok's creator captions", () => {
    const json = JSON.stringify({
      utterances: [
        { text: 'now bake it', start_time: 9000, end_time: 10000 },
        { text: 'mix 100g of flour', start_time: 1000, end_time: 3000 },
      ],
    })
    expect(subtitleText(json)).toBe('mix 100g of flour\nnow bake it')
  })

  it('prefers the creator captions, then the original language', () => {
    expect(pickSubtitle([])).toBeNull()
    const subs = [
      { url: 'a', format: 'webvtt', language: 'fra-FR', source: 'MT' },
      { url: 'b', format: 'webvtt', language: 'eng-US', source: 'MT' },
    ]
    expect(pickSubtitle(subs, 'en-GB')?.url).toBe('b')
  })
})

describe('captions', () => {
  it('drops chapters, hashtag lines, bare links and promo lines', () => {
    const raw = [
      'My best chili!',
      '',
      '0:00 Intro',
      '1:23 Browning the beef',
      'Ingredients:',
      '1 lb beef',
      'https://amzn.to/pot',
      'Follow me on Instagram: https://instagram.com/chef',
      'MY GEAR: https://kit.co/chef',
      '#chili #dinner',
    ].join('\n')
    expect(cleanCaption(raw)).toBe('My best chili!\n\nIngredients:\n1 lb beef')
  })

  it('finds links to a written recipe, best first, skipping socials and shops', () => {
    const caption = [
      'Tonight: smash burgers',
      'Get my knife: https://amzn.to/knife',
      'Subscribe! https://youtube.com/@chef',
      'Blog: https://chefblog.com/about',
      'FULL RECIPE: https://chefblog.com/smash-burgers/',
      'https://linktr.ee/chef',
    ].join('\n')
    expect(recipeLinks(caption)).toEqual(['https://chefblog.com/smash-burgers/', 'https://chefblog.com/about'])
  })
})
