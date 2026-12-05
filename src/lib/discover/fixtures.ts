// Test fixtures for Discover, written from the documented formats (not imported by the app).
//   WordPress: GET /wp-json/wp/v2/posts?search=...&_embed=wp:featuredmedia&_fields=...,_links,_embedded
//   TheMealDB: GET /api/json/v1/1/search.php?s=..., filter.php?..., lookup.php?i=...

const BB = 'https://www.budgetbytes.com'

function media(id: number, base: string, file: string, w: number, h: number) {
  const size = (sw: number, sh: number, suffix = `-${sw}x${sh}`) => ({
    file: `${file}${suffix}.jpg`,
    width: sw,
    height: sh,
    filesize: Math.round(sw * sh * 0.12),
    mime_type: 'image/jpeg',
    source_url: `${base}/wp-content/uploads/2023/01/${file}${suffix}.jpg`,
  })
  return {
    id,
    date: '2023-01-12T08:11:04',
    slug: file.toLowerCase(),
    type: 'attachment',
    link: `${base}/${file.toLowerCase()}/`,
    title: { rendered: file.replace(/-/g, ' ') },
    author: 2,
    caption: { rendered: '' },
    alt_text: 'Overhead view of the dish',
    media_type: 'image',
    mime_type: 'image/jpeg',
    media_details: {
      width: w,
      height: h,
      file: `2023/01/${file}.jpg`,
      filesize: 412233,
      sizes: {
        medium: size(200, 300),
        large: size(683, 1024),
        thumbnail: size(150, 150),
        medium_large: size(768, 1152),
        '1536x1536': size(1024, 1536),
        full: { ...size(w, h, ''), filesize: undefined },
      },
      image_meta: { aperture: '0', credit: '', camera: '', caption: '', created_timestamp: '0', copyright: '', focal_length: '0', iso: '0', shutter_speed: '0', title: '', orientation: '0', keywords: [] },
    },
    source_url: `${base}/wp-content/uploads/2023/01/${file}.jpg`,
    _links: {
      self: [{ href: `${base}/wp-json/wp/v2/media/${id}` }],
      collection: [{ href: `${base}/wp-json/wp/v2/media` }],
    },
  }
}

function links(base: string, id: number, mediaId?: number) {
  return {
    self: [{ href: `${base}/wp-json/wp/v2/posts/${id}`, targetHints: { allow: ['GET'] } }],
    collection: [{ href: `${base}/wp-json/wp/v2/posts` }],
    about: [{ href: `${base}/wp-json/wp/v2/types/post` }],
    author: [{ embeddable: true, href: `${base}/wp-json/wp/v2/users/2` }],
    replies: [{ embeddable: true, href: `${base}/wp-json/wp/v2/comments?post=${id}` }],
    ...(mediaId ? { 'wp:featuredmedia': [{ embeddable: true, href: `${base}/wp-json/wp/v2/media/${mediaId}` }] } : {}),
    'wp:attachment': [{ href: `${base}/wp-json/wp/v2/media?parent=${id}` }],
    curies: [{ name: 'wp', href: 'https://api.w.org/{rel}', templated: true }],
  }
}

/** Budget Bytes answering "chicken thighs": two recipes, a roundup, one with a private media item (Jetpack photo). */
export const wpBudgetBytes = [
  {
    id: 71234,
    link: `${BB}/crispy-baked-chicken-thighs/`,
    title: { rendered: 'Crispy Baked Chicken Thighs' },
    excerpt: {
      rendered:
        '<p>These Crispy Baked Chicken Thighs are seasoned with a simple spice blend and baked until golden brown and juicy.&nbsp;Perfect for busy weeknights! &hellip; <a href="https://www.budgetbytes.com/crispy-baked-chicken-thighs/" class="more-link">Read More</a></p>\n',
      protected: false,
    },
    featured_media: 71240,
    _links: links(BB, 71234, 71240),
    _embedded: { 'wp:featuredmedia': [media(71240, BB, 'Crispy-Baked-Chicken-Thighs-V1', 1200, 1800)] },
  },
  {
    id: 70001,
    link: `${BB}/25-easy-chicken-thigh-recipes/`,
    title: { rendered: '25 Easy Chicken Thigh Recipes' },
    excerpt: { rendered: '<p>Our favorite ways to cook chicken thighs, all in one place.</p>\n', protected: false },
    featured_media: 70002,
    _links: links(BB, 70001, 70002),
    _embedded: { 'wp:featuredmedia': [media(70002, BB, 'Chicken-Thigh-Roundup', 1200, 1800)] },
  },
  {
    id: 68811,
    link: `${BB}/honey-garlic-chicken-thighs/`,
    title: { rendered: 'Honey Garlic Chicken Thighs &#8211; One Pan &amp; 30 Minutes' },
    excerpt: {
      rendered:
        '<p>Sticky, sweet and savory honey garlic chicken thighs that cook in one skillet. <span class="screen-reader-text">Honey Garlic Chicken Thighs</span> [&hellip;]</p>\n',
      protected: false,
    },
    featured_media: 68812,
    jetpack_featured_media_url: 'http://www.budgetbytes.com/wp-content/uploads/2022/03/Honey-Garlic-Chicken-Thighs-H.jpg',
    _links: links(BB, 68811, 68812),
    _embedded: {
      'wp:featuredmedia': [{ code: 'rest_forbidden', message: 'Sorry, you are not allowed to do that.', data: { status: 401 } }],
    },
  },
]

const RT = 'https://www.recipetineats.com'

/** RecipeTin Eats answering "chicken thighs": the photo only in Yoast's head data; a same-titled re-post. */
export const wpRecipeTin = [
  {
    id: 41020,
    link: `${RT}/oven-baked-chicken-thighs/`,
    title: { rendered: 'Baked Chicken Thighs &#8211; extra crispy' },
    excerpt: { rendered: '<p>My go-to baked chicken thighs. A <em>magic</em> seasoning and a hot oven do all the work.</p>\n', protected: false },
    featured_media: 0,
    yoast_head_json: { og_image: [{ width: 1200, height: 800, url: `${RT}/tachyon/2019/07/Baked-Chicken-Thighs_4.jpg`, type: 'image/jpeg' }] },
    _links: links(RT, 41020),
  },
  {
    id: 41021,
    link: `${RT}/oven-baked-chicken-thighs-2/`,
    title: { rendered: 'Baked Chicken Thighs &#8211; Extra Crispy (Video)' },
    excerpt: { rendered: '', protected: false },
    featured_media: 0,
    _links: links(RT, 41021),
  },
  {
    id: 39999,
    link: `${RT}/chicken-thigh-marinade/?utm_source=feed`,
    title: { rendered: 'Chicken &#8220;Thigh&#8221; Marinade for <strong>grilling</strong>' },
    excerpt: { rendered: '<p>The post Chicken Thigh Marinade appeared first on RecipeTin Eats.</p>', protected: false },
    featured_media: 0,
    _links: links(RT, 39999),
  },
]

/** A WordPress REST error, as a site with the API turned off for visitors answers. */
export const wpDisabled = { code: 'rest_disabled', message: 'The REST API is disabled on this site.', data: { status: 401 } }

/** TheMealDB search.php?s=chicken (two whole meals, in the API's shape: 20 ingredient and measure slots each). */
export function wholeMeal(over: Record<string, string | null>): Record<string, string | null> {
  const m: Record<string, string | null> = {
    idMeal: '0',
    strMeal: '',
    strMealAlternate: null,
    strCategory: 'Chicken',
    strArea: 'British',
    strInstructions: '',
    strMealThumb: 'https://www.themealdb.com/images/media/meals/xxxxx.jpg',
    strTags: null,
    strYoutube: '',
    strSource: '',
    strImageSource: null,
    strCreativeCommonsConfirmed: null,
    dateModified: null,
  }
  for (let i = 1; i <= 20; i++) {
    m[`strIngredient${i}`] = ''
    m[`strMeasure${i}`] = ' '
  }
  return { ...m, ...over }
}

export const mealTeriyaki = wholeMeal({
  idMeal: '52772',
  strMeal: 'Teriyaki Chicken Casserole',
  strCategory: 'Chicken',
  strArea: 'Japanese',
  strInstructions:
    'Preheat oven to 350° F. Spray a 9x13-inch baking pan with non-stick spray.\r\nCombine soy sauce, ½ cup water, brown sugar, ginger and garlic in a small saucepan and cover. Bring to a boil over medium heat. Remove lid and cook for one minute once boiling.\r\nMeanwhile, stir together the corn starch and 2 tablespoons of water in a separate dish until smooth. Once sauce is boiling, add mixture to the saucepan and stir to combine. Cook until the sauce starts to thicken then remove from heat.\r\nPlace the chicken breasts in the prepared pan. Pour one cup of the sauce over top of chicken. Place chicken in oven and bake 35 minutes or until cooked through. Remove from oven and shred chicken in the dish using two forks.\r\n*Meanwhile, steam or cook the vegetables according to package directions.\r\nAdd the cooked vegetables and rice to the casserole dish with the chicken. Add most of the remaining sauce, reserving a bit to drizzle over the top when serving. Gently toss everything together in the casserole dish until combined. Return to oven and cook 15 minutes. Remove from oven and let stand 5 minutes before serving. Drizzle each serving with remaining sauce. Enjoy!',
  strMealThumb: 'https://www.themealdb.com/images/media/meals/wvpsxx1468256321.jpg',
  strTags: 'Meat,Casserole',
  strYoutube: 'https://www.youtube.com/watch?v=4aZr5hZXP_s',
  strIngredient1: 'soy sauce',
  strIngredient2: 'water',
  strIngredient3: 'brown sugar',
  strIngredient4: 'ground ginger',
  strIngredient5: 'minced garlic',
  strIngredient6: 'cornstarch',
  strIngredient7: 'chicken breasts',
  strIngredient8: 'stir-fry vegetables',
  strIngredient9: 'brown rice',
  strMeasure1: '3/4 cup',
  strMeasure2: '1/2 cup',
  strMeasure3: '1/4 cup',
  strMeasure4: '1/2 teaspoon',
  strMeasure5: '1/2 teaspoon',
  strMeasure6: '4 Tablespoons',
  strMeasure7: '2',
  strMeasure8: '1 (12 oz.)',
  strMeasure9: '3 cups',
  strSource: '',
})

export const mealThighs = wholeMeal({
  idMeal: '53085',
  strMeal: 'Crispy Parmesan Chicken Thighs',
  strCategory: 'Chicken',
  strArea: 'Italian',
  strInstructions:
    'STEP 1\r\nHeat the oven to 220C/200C fan/gas 7.\r\n\r\nSTEP 2\r\nRub the Chicken Thighs with the oil, season well and lay skin-side up in a roasting tin.\r\n\r\nSTEP 3\r\nRoast for 35 mins, scatter over the parmesan and roast for 10 mins more until golden and crisp.',
  strMealThumb: 'https://www.themealdb.com/images/media/meals/1529444830.jpg',
  strTags: 'Dinner, Easy',
  strYoutube: '',
  strIngredient1: 'Chicken Thighs',
  strIngredient2: 'Olive Oil',
  strIngredient3: 'Parmesan Cheese',
  strIngredient4: 'Salt',
  strIngredient5: 'Black Pepper',
  strIngredient6: '',
  strIngredient7: null,
  strMeasure1: '8',
  strMeasure2: '2 tbs',
  strMeasure3: '50g',
  strMeasure4: 'To taste',
  strMeasure5: 'pinch',
  strMeasure6: ' ',
  strMeasure7: null,
  strSource: 'https://www.bbcgoodfood.com/recipes/crispy-parmesan-chicken-thighs',
})

export const mealdbSearch = { meals: [mealTeriyaki, mealThighs] }
export const mealdbNone = { meals: null }

/** filter.php: name, photo and id only. */
export const mealdbFilterChicken = {
  meals: [
    { strMeal: 'Chicken Couscous', strMealThumb: 'https://www.themealdb.com/images/media/meals/qxytrx1511304021.jpg', idMeal: '52850' },
    { strMeal: 'Teriyaki Chicken Casserole', strMealThumb: 'https://www.themealdb.com/images/media/meals/wvpsxx1468256321.jpg', idMeal: '52772' },
  ],
}

/** lookup.php?i=52850 */
export const mealdbLookupCouscous = {
  meals: [
    wholeMeal({
      idMeal: '52850',
      strMeal: 'Chicken Couscous',
      strCategory: 'Chicken',
      strArea: 'Moroccan',
      strInstructions:
        'Heat the olive oil in a large frying pan and cook the onion for 1-2 mins just until softened. Add the chicken and fry for 7-10 mins until cooked through and the onions have turned golden. Grate over the ginger, stir through the harissa to coat everything and cook for 1 min more. Tip in the apricots, chickpeas and couscous, then pour over the stock and stir once. Cover with a lid or tightly cover the pan with foil and leave for about 5 mins until the couscous has soaked up all the stock and is soft. Fluff up the couscous with a fork and scatter over the coriander to serve. Serve with extra harissa, if you like.',
      strMealThumb: 'https://www.themealdb.com/images/media/meals/qxytrx1511304021.jpg',
      strIngredient1: 'Olive Oil',
      strIngredient2: 'Onion',
      strIngredient3: 'Chicken Breast',
      strIngredient4: 'Ginger',
      strIngredient5: 'Harissa Spice',
      strIngredient6: 'Dried Apricots',
      strIngredient7: 'Chickpeas',
      strIngredient8: 'Couscous',
      strIngredient9: 'Chicken Stock',
      strIngredient10: 'Coriander',
      strMeasure1: '1 tbsp',
      strMeasure2: '1 chopped',
      strMeasure3: '200g',
      strMeasure4: 'pinch',
      strMeasure5: '1 tsp ',
      strMeasure6: '4',
      strMeasure7: '220g',
      strMeasure8: '200g',
      strMeasure9: '200ml',
      strMeasure10: 'Handful',
    }),
  ],
}

/** A WordPress recipe post: a WP Recipe Maker card in Yoast's JSON-LD graph. */
export const wpRecipePage = `<!DOCTYPE html><html lang="en-US"><head>
<meta charset="UTF-8"><title>Crispy Baked Chicken Thighs - Budget Bytes</title>
<meta property="og:site_name" content="Budget Bytes" />
<meta property="og:image" content="https://www.budgetbytes.com/wp-content/uploads/2023/01/Crispy-Baked-Chicken-Thighs-V1.jpg" />
<script type="application/ld+json" class="yoast-schema-graph">{"@context":"https://schema.org","@graph":[
{"@type":"Article","@id":"https://www.budgetbytes.com/crispy-baked-chicken-thighs/#article","headline":"Crispy Baked Chicken Thighs"},
{"@type":"WebPage","@id":"https://www.budgetbytes.com/crispy-baked-chicken-thighs/","url":"https://www.budgetbytes.com/crispy-baked-chicken-thighs/","name":"Crispy Baked Chicken Thighs - Budget Bytes"},
{"@type":"Recipe","name":"Crispy Baked Chicken Thighs","author":{"@type":"Person","name":"Beth Moncel"},"description":"Juicy, golden chicken thighs with a simple spice blend.","datePublished":"2023-01-12T08:11:04+00:00",
"image":["https://www.budgetbytes.com/wp-content/uploads/2023/01/Crispy-Baked-Chicken-Thighs-V1.jpg"],
"recipeYield":["4","4 servings"],"prepTime":"PT5M","cookTime":"PT40M","totalTime":"PT45M",
"recipeIngredient":["2 lbs. bone-in, skin-on chicken thighs","1 Tbsp olive oil","1 tsp smoked paprika","1/2 tsp garlic powder","1/2 tsp salt","1/4 tsp freshly cracked black pepper"],
"recipeInstructions":[{"@type":"HowToStep","text":"Preheat the oven to 425ºF.","name":"Preheat"},{"@type":"HowToStep","text":"Pat the chicken dry, rub with the oil and season with the spices."},{"@type":"HowToStep","text":"Bake for 40 minutes, until the skin is crisp and the chicken reaches 175ºF."}],
"recipeCategory":["Main Course"],"recipeCuisine":["American"],"keywords":"baked chicken thighs",
"@id":"https://www.budgetbytes.com/crispy-baked-chicken-thighs/#recipe","isPartOf":{"@id":"https://www.budgetbytes.com/crispy-baked-chicken-thighs/#article"}}
]}</script></head><body><article><h1>Crispy Baked Chicken Thighs</h1><p>Story…</p></article></body></html>`

/** A WordPress post with no recipe card (a story). */
export const wpStoryPage = `<!DOCTYPE html><html><head><title>Our trip to Lisbon - Budget Bytes</title>
<meta property="og:description" content="We ate our way through Lisbon. Here are the highlights." />
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Article","headline":"Our trip to Lisbon"}]}</script>
</head><body><p>We ate our way through Lisbon.</p></body></html>`

const POY = 'https://pinchofyum.com'

function post(base: string, id: number, title: string, excerpt: string) {
  const slug = title.toLowerCase().replace(/&#?\w+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return {
    id,
    link: `${base}/${slug}/`,
    title: { rendered: title },
    excerpt: { rendered: `<p>${excerpt}</p>\n`, protected: false },
    featured_media: 0,
    jetpack_featured_media_url: `${base}/wp-content/uploads/${slug}.jpg`,
    _links: links(base, id),
  }
}

/**
 * The owner's real search, "CrockPot salsa chicken", on a phone: only Pinch of Yum answered, with these four at the
 * top (titles as reported; excerpts written for the test in the blog's style).
 */
export const wpPinchCrockpot = [
  post(POY, 9101, 'Easy Crockpot Carnitas', 'Pork shoulder slow-cooked with orange, garlic and cumin until it falls apart, then crisped. Pile into tacos with salsa, or see our crockpot chicken version.'),
  post(POY, 9102, 'Jalape&ntilde;o Lime Chicken Soup', 'A cozy, spicy soup with chicken, jalapeños, lime and a jar of salsa verde, made in the crockpot or Instant Pot.'),
  post(POY, 9103, 'Favorite Mexican Crockpot Recipes', 'Our favorite set-it-and-forget-it Mexican recipes: salsa chicken, carnitas, enchilada soup and more.'),
  post(POY, 9104, 'Crockpot Mexican Chicken', 'Chicken thighs, salsa, cumin and lime in the crockpot. Shred it for tacos, burrito bowls and nachos.'),
]

/** Other sites' answers to the simpler searches the owner's query now also sends. */
export const wpSalsaChicken = {
  budgetbytes: [post('https://www.budgetbytes.com', 501, 'Slow Cooker Salsa Chicken', 'Four ingredients and your slow cooker: tender, shreddable salsa chicken for tacos and bowls.')],
  budgetbytesCore: [
    post('https://www.budgetbytes.com', 501, 'Slow Cooker Salsa Chicken', 'Four ingredients and your slow cooker: tender, shreddable salsa chicken for tacos and bowls.'),
    post('https://www.budgetbytes.com', 502, 'Salsa Chicken Rice Bowls', 'Juicy salsa chicken over cilantro lime rice with black beans and corn.'),
  ],
  gimme: [post('https://www.gimmesomeoven.com', 601, 'Crock-Pot Salsa Chicken Tacos', 'The easiest shredded chicken tacos, made with salsa in the Crock-Pot.')],
  pinchCore: [post(POY, 9105, 'Salsa Verde Chicken Enchiladas', 'Shredded chicken, salsa verde and cheese rolled up and baked.')],
}

/** A bot check served instead of the API (Cloudflare-style). */
export const captchaPage = `<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><div id="challenge-platform">Checking your browser before accessing the site.</div></body></html>`
