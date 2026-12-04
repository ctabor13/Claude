// Classify grocery items into store aisles with a keyword table.

import type { AisleKey } from '../../types'
import { singularize, stripAccents } from './util'

/** Typical walking order through a store: produce first, frozen near the end. */
export const AISLE_ORDER: AisleKey[] = [
  'produce',
  'bakery',
  'meat',
  'seafood',
  'dairy',
  'pantry',
  'spices',
  'canned',
  'condiments',
  'frozen',
  'beverages',
  'household',
  'other',
]

export const AISLE_LABELS: Record<AisleKey, string> = {
  produce: 'Produce',
  bakery: 'Bakery',
  meat: 'Meat',
  seafood: 'Seafood',
  dairy: 'Dairy & Eggs',
  pantry: 'Pantry',
  spices: 'Spices & Seasonings',
  canned: 'Canned & Jarred',
  condiments: 'Condiments & Sauces',
  frozen: 'Frozen',
  beverages: 'Beverages',
  household: 'Household',
  other: 'Other',
}

/*
 * Keywords are singular, lowercase, accent-free and matched on whole words.
 * When several match, the longest keyword wins, which is how "coconut milk"
 * beats "milk" and "garlic powder" beats "garlic".
 */
const KEYWORDS: Record<Exclude<AisleKey, 'other'>, string> = {
  produce: `
    apple|apricot|artichoke|arugula|rocket|asparagus|avocado|banana|basil|bean sprout|beet|beetroot|bell pepper|
    berry|blackberry|blueberry|bok choy|pak choi|broccoli|broccolini|broccoli rabe|brussels sprout|butternut squash|
    squash|acorn squash|spaghetti squash|cabbage|red cabbage|napa cabbage|cantaloupe|carrot|cauliflower|celery|celeriac|
    chard|swiss chard|cherry|cherry tomato|grape tomato|chile|chili|chilli|chili pepper|chile pepper|serrano|habanero|
    jalapeno|poblano|anaheim|fresno|thai chili|bird's eye chili|chive|cilantro|coriander leaf|fresh coriander|clementine|
    collard|collard green|corn|corn on the cob|sweet corn|cucumber|english cucumber|daikon|dill|eggplant|aubergine|endive|
    escarole|fennel|fennel bulb|fig|frisee|garlic|garlic clove|ginger|fresh ginger|ginger root|grape|grapefruit|green bean|
    haricot vert|green onion|scallion|spring onion|herb|fresh herb|honeydew|horseradish root|jicama|kale|kiwi|kohlrabi|
    leek|lemon|lemon juice|lemon zest|lemongrass|lettuce|romaine|iceberg|butter lettuce|little gem|mixed green|salad green|
    spring mix|microgreen|lime|lime juice|lime zest|kaffir lime leaf|makrut lime leaf|lime leaf|mango|melon|mint|
    mushroom|cremini|portobello|shiitake|oyster mushroom|enoki|chanterelle|button mushroom|nectarine|okra|onion|red onion|
    yellow onion|white onion|sweet onion|vidalia|shallot|orange|blood orange|navel orange|mandarin|tangerine|papaya|
    parsley|flat-leaf parsley|italian parsley|parsnip|pea|snap pea|snow pea|sugar snap pea|peach|pear|persimmon|
    pineapple|plantain|plum|pomegranate|potato|russet|yukon gold|new potato|baby potato|red potato|sweet potato|yam|
    pumpkin|radicchio|radish|raspberry|rhubarb|rutabaga|sage leaf|fresh sage|fresh thyme|fresh rosemary|fresh oregano|
    fresh basil|fresh mint|fresh dill|spinach|baby spinach|sprout|alfalfa|strawberry|tarragon|chervil|tomatillo|tomato|
    roma tomato|heirloom tomato|plum tomato|vine tomato|turnip|watercress|watermelon|zucchini|courgette|yellow squash|
    summer squash|edible flower|galangal|turmeric root|fresh turmeric|lemon verbena|bean sprout|mung bean sprout|
    green pepper|red pepper|yellow pepper|orange pepper|sweet pepper|mini pepper|capsicum|cherry pepper|banana pepper|
    shishito|padron|pepperoncini|fresh fig|date|medjool date|kumquat|lychee|passion fruit|dragon fruit|guava|starfruit|
    quince|gooseberry|currant|cranberry|fresh cranberry|huckleberry|mulberry|boysenberry|elderberry|apple juice fresh|
    sunchoke|jerusalem artichoke|salsify|ramp|fiddlehead|nettle|purslane|sorrel|mustard green|turnip green|beet green|
    dandelion green|bok choi|choy sum|gai lan|chinese broccoli|water chestnut fresh|lotus root|taro|cassava|yuca|
    burdock|perilla|shiso|thai basil|holy basil|culantro|curry leaf|pandan|banana leaf|corn husk|
    garlic scape|baby carrot|baby corn|celery root|cabbage leaf|iceberg lettuce|romaine lettuce|kale leaf|
    tofu|firm tofu|silken tofu|tempeh|seitan|hummus|guacamole|fresh salsa|pico de gallo
  `,
  bakery: `
    bread|loaf|baguette|bun|roll|dinner roll|hamburger bun|burger bun|hot dog bun|slider bun|brioche|brioche bun|challah|
    ciabatta|focaccia|sourdough|sourdough bread|rye bread|pumpernickel|whole wheat bread|white bread|sandwich bread|
    multigrain bread|french bread|italian bread|pita|pita bread|naan|flatbread|lavash|tortilla|flour tortilla|
    corn tortilla|wrap|croissant|bagel|english muffin|muffin|crumpet|biscuit|scone|danish|donut|doughnut|cake|
    pound cake|angel food cake|ladyfinger|savoiardi|pie crust|pie shell|pizza dough|pizza base|naan bread|texas toast|
    hoagie roll|sub roll|kaiser roll|pretzel bun|potato bun|bao bun|arepa|crostini|garlic bread|cornbread|matzo|
    tortilla wrap|chapati|roti|paratha
  `,
  meat: `
    beef|ground beef|minced beef|beef mince|mince|steak|flank steak|skirt steak|sirloin|ribeye|rib eye|strip steak|
    new york strip|filet mignon|tenderloin|beef tenderloin|chuck|chuck roast|brisket|short rib|beef short rib|oxtail|
    round roast|rump|stew meat|beef stew meat|roast beef|corned beef|veal|veal cutlet|chicken|whole chicken|chicken breast|
    chicken thigh|chicken leg|chicken drumstick|drumstick|chicken wing|wing|chicken tender|chicken tenderloin|
    rotisserie chicken|ground chicken|chicken mince|cornish hen|poussin|turkey|ground turkey|turkey breast|turkey mince|
    duck|duck breast|duck leg|goose|quail|pork|ground pork|pork mince|pork chop|pork loin|pork tenderloin|pork shoulder|
    pork butt|boston butt|pork belly|pork rib|spare rib|baby back rib|rib|bacon|thick-cut bacon|streaky bacon|back bacon|
    pancetta|guanciale|prosciutto|ham|ham hock|ham steak|serrano ham|sausage|italian sausage|breakfast sausage|
    chorizo|andouille|kielbasa|bratwurst|hot dog|frankfurter|salami|pepperoni|soppressata|mortadella|capicola|
    lamb|ground lamb|lamb mince|lamb chop|lamb shank|leg of lamb|lamb shoulder|rack of lamb|lamb loin|mutton|goat|venison|
    bison|rabbit|liver|chicken liver|veal liver|bone marrow|marrow bone|beef bone|chicken carcass|deli meat|
    sliced turkey|lunch meat|meatball|beef jerky|cutlet|schnitzel|chicken cutlet|pork cutlet|bone-in chicken|
    chicken breast fillet|lardon|speck|salt pork|fatback|lard
  `,
  seafood: `
    fish|white fish|fish fillet|salmon|salmon fillet|smoked salmon|lox|tuna steak|ahi tuna|sushi-grade tuna|cod|halibut|
    tilapia|haddock|pollock|catfish|trout|rainbow trout|mackerel|sea bass|branzino|snapper|red snapper|swordfish|mahi mahi|
    mahi-mahi|sole|flounder|grouper|monkfish|arctic char|barramundi|hake|perch|pike|carp|herring|whitebait|eel|
    shrimp|prawn|tiger prawn|king prawn|jumbo shrimp|scallop|sea scallop|bay scallop|crab|crab meat|crabmeat|lump crab|
    king crab|lobster|lobster tail|crawfish|crayfish|langoustine|mussel|clam|littleneck clam|oyster|squid|calamari|
    octopus|cuttlefish|roe|caviar|fish roe|salmon roe|uni|sea urchin|imitation crab|surimi|fish cake|seafood mix|
    smoked trout|smoked mackerel|smoked haddock|kipper|salt cod|bacalao
  `,
  dairy: `
    milk|whole milk|skim milk|2% milk|low-fat milk|buttermilk|cream|heavy cream|heavy whipping cream|whipping cream|
    double cream|single cream|light cream|half-and-half|half and half|sour cream|creme fraiche|clotted cream|
    butter|unsalted butter|salted butter|cultured butter|european butter|margarine|plant butter|vegan butter|
    yogurt|yoghurt|greek yogurt|plain yogurt|skyr|kefir|labneh|quark|egg|large egg|egg yolk|egg white|liquid egg|
    cheese|cheddar|sharp cheddar|white cheddar|mozzarella|fresh mozzarella|buffalo mozzarella|burrata|parmesan|
    parmigiano|parmigiano-reggiano|parmigiano reggiano|grana padano|pecorino|pecorino romano|romano|asiago|feta|
    ricotta|goat cheese|chevre|cream cheese|mascarpone|brie|camembert|gruyere|swiss cheese|emmental|jarlsberg|
    provolone|monterey jack|pepper jack|colby|colby jack|havarti|gouda|smoked gouda|edam|manchego|halloumi|paneer|
    queso fresco|cotija|queso|oaxaca cheese|blue cheese|gorgonzola|roquefort|stilton|fontina|taleggio|cottage cheese|
    american cheese|velveeta|string cheese|mexican cheese|italian cheese blend|shredded cheese|cheese slice|
    oat milk|almond milk|soy milk|cashew milk|rice milk|coconut yogurt|non-dairy milk|plant milk|dairy-free milk|
    whipped cream|custard|pudding|refrigerated pie crust|crescent roll|refrigerated dough|biscuit dough|cookie dough|
    fresh pasta|tortellini|ravioli|gnocchi|pizza cheese|eggnog|creamer|coffee creamer|ghee
  `,
  pantry: `
    flour|all-purpose flour|plain flour|self-raising flour|self-rising flour|bread flour|cake flour|pastry flour|
    whole wheat flour|wholemeal flour|spelt flour|rye flour|almond flour|almond meal|coconut flour|oat flour|rice flour|
    chickpea flour|gram flour|tapioca flour|tapioca starch|potato starch|buckwheat flour|semolina|00 flour|tipo 00|
    cornmeal|polenta|grits|masa harina|masa|cornstarch|corn starch|cornflour|arrowroot|xanthan gum|
    baking soda|bicarbonate of soda|bicarb|baking powder|yeast|active dry yeast|instant yeast|dry yeast|cream of tartar|
    gelatin|gelatine|agar|pectin|sugar|granulated sugar|white sugar|caster sugar|superfine sugar|brown sugar|
    light brown sugar|dark brown sugar|powdered sugar|icing sugar|confectioners sugar|confectioner's sugar|
    confectioners' sugar|coconut sugar|demerara|turbinado|muscovado|raw sugar|cane sugar|pearl sugar|sanding sugar|
    honey|maple syrup|agave|agave nectar|corn syrup|light corn syrup|golden syrup|molasses|treacle|date syrup|
    rice syrup|stevia|monk fruit|sweetener|erythritol|vanilla|vanilla extract|pure vanilla extract|vanilla paste|
    vanilla bean paste|almond extract|peppermint extract|lemon extract|orange extract|food coloring|food colouring|
    sprinkle|chocolate|dark chocolate|milk chocolate|white chocolate|semisweet chocolate|semi-sweet chocolate|
    bittersweet chocolate|chocolate chip|chocolate chunk|cocoa|cocoa powder|cacao|cacao nib|dutch-process cocoa|
    unsweetened chocolate|baking chocolate|candy melt|marshmallow|mini marshmallow|caramel|butterscotch chip|
    rice|white rice|brown rice|jasmine rice|basmati rice|arborio rice|sushi rice|wild rice|long-grain rice|
    short-grain rice|sticky rice|glutinous rice|quinoa|couscous|pearl couscous|bulgur|freekeh|farro|barley|
    pearl barley|millet|buckwheat|amaranth|oat|oats|rolled oat|old-fashioned oat|quick oat|steel-cut oat|oatmeal|
    pasta|spaghetti|penne|rigatoni|fusilli|farfalle|macaroni|elbow macaroni|linguine|fettuccine|tagliatelle|
    pappardelle|bucatini|angel hair|capellini|orzo|ditalini|orecchiette|lasagna|lasagne|lasagna noodle|shell|
    pasta shell|conchiglie|ziti|rotini|gemelli|campanelle|noodle|egg noodle|rice noodle|vermicelli|rice vermicelli|
    glass noodle|ramen|ramen noodle|udon|soba|lo mein|chow mein|pad thai noodle|rice stick|wonton wrapper|
    dumpling wrapper|gyoza wrapper|spring roll wrapper|rice paper|lentil|red lentil|green lentil|brown lentil|
    black lentil|puy lentil|split pea|dried bean|dried chickpea|nut|almond|sliced almond|slivered almond|walnut|pecan|
    cashew|peanut|pistachio|pine nut|hazelnut|macadamia|brazil nut|mixed nut|seed|sesame seed|toasted sesame seed|
    chia|chia seed|flax|flaxseed|flax seed|linseed|sunflower seed|pumpkin seed|pepita|hemp seed|poppy seed|
    raisin|golden raisin|sultana|dried cranberry|craisin|dried apricot|dried fig|dried cherry|dried mango|prune|
    dried fruit|dried date|coconut|shredded coconut|desiccated coconut|coconut flake|flaked coconut|
    peanut butter|almond butter|cashew butter|sunflower butter|nut butter|nutella|chocolate spread|
    oil|olive oil|extra virgin olive oil|extra-virgin olive oil|evoo|vegetable oil|canola oil|rapeseed oil|
    sunflower oil|grapeseed oil|avocado oil|coconut oil|peanut oil|corn oil|safflower oil|neutral oil|cooking oil|
    frying oil|cooking spray|nonstick spray|shortening|vegetable shortening|crisco|
    breadcrumb|bread crumb|panko|panko breadcrumb|crouton|cracker|graham cracker|saltine|ritz|cereal|cornflake|
    rice krispie|granola|muesli|tortilla chip|chip|potato chip|pretzel|popcorn|popcorn kernel|cookie|oreo|wafer|
    nilla wafer|digestive biscuit|biscoff|gingersnap|amaretti|shortbread|rice cake|pita chip|
    bouillon|bouillon cube|stock cube|chicken bouillon|beef bouillon|vegetable bouillon|better than bouillon|
    powdered milk|milk powder|dry milk|protein powder|nutritional yeast|instant pudding|pudding mix|jello|jell-o|
    cake mix|brownie mix|pancake mix|bisquick|stuffing mix|taco shell|tostada|nori|seaweed|kombu|wakame|dashi|
    bonito flake|matzo meal|sun-dried tomato|sundried tomato|fried onion|crispy onion|dried mushroom|
    dried porcini|dried shiitake|instant coffee|espresso powder|matcha|chocolate syrup|evaporated cane juice|
    trail mix|energy bar|granola bar|candy|candy cane|m&m|toffee|halva|tahini paste|liquid smoke|rose water|
    orange blossom water|vital wheat gluten|textured vegetable protein|tvp|jackfruit
  `,
  spices: `
    salt|kosher salt|sea salt|flaky salt|flaky sea salt|maldon|table salt|fine salt|coarse salt|pink salt|
    himalayan salt|black salt|smoked salt|garlic salt|onion salt|celery salt|seasoned salt|truffle salt|
    pepper|black pepper|ground pepper|ground black pepper|peppercorn|black peppercorn|white pepper|pink peppercorn|
    sichuan peppercorn|szechuan peppercorn|cayenne|cayenne pepper|paprika|smoked paprika|sweet paprika|hot paprika|
    cumin|ground cumin|cumin seed|coriander|ground coriander|coriander seed|turmeric|ground turmeric|cinnamon|
    ground cinnamon|cinnamon stick|nutmeg|ground nutmeg|whole nutmeg|clove|ground clove|whole clove|allspice|
    cardamom|cardamom pod|ground cardamom|ground ginger|ginger powder|garlic powder|granulated garlic|onion powder|
    granulated onion|dried onion|minced onion|onion flake|chili powder|chilli powder|chile powder|ancho chili powder|
    chipotle powder|chipotle chili powder|red pepper flake|crushed red pepper|chili flake|chilli flake|
    pepper flake|aleppo pepper|urfa biber|gochugaru|kashmiri chili|cayenne powder|oregano|dried oregano|thyme|
    dried thyme|rosemary|dried rosemary|sage|dried sage|rubbed sage|marjoram|dried basil|dried parsley|parsley flake|
    dried dill|dill weed|dried mint|bay leaf|bay|dried bay leaf|herbes de provence|italian seasoning|mixed herb|
    dried herb|fines herbes|poultry seasoning|curry powder|garam masala|tandoori masala|chaat masala|five spice|
    chinese five spice|five-spice|za'atar|zaatar|sumac|saffron|fennel seed|mustard seed|yellow mustard seed|
    brown mustard seed|mustard powder|dry mustard|ground mustard|caraway|caraway seed|celery seed|dill seed|
    nigella seed|nigella|fenugreek|ajwain|asafoetida|hing|star anise|anise|aniseed|anise seed|juniper berry|mace|
    vanilla bean|cajun seasoning|creole seasoning|old bay|taco seasoning|fajita seasoning|everything bagel seasoning|
    everything seasoning|steak seasoning|lemon pepper|ranch seasoning|ranch mix|onion soup mix|adobo seasoning|
    sazon|jerk seasoning|berbere|ras el hanout|baharat|dukkah|shichimi|togarashi|furikake|msg|accent|
    pumpkin pie spice|pumpkin spice|apple pie spice|mixed spice|chinese five-spice|seasoning|spice|spice blend|
    curry leaf dried|tajin|smoked chili|kosher salt and pepper|salt and pepper|herb de provence|lavender|dried lavender
  `,
  canned: `
    canned|tinned|can|canned tomato|tinned tomato|crushed tomato|diced tomato canned|whole peeled tomato|
    peeled tomato|san marzano|san marzano tomato|stewed tomato|fire-roasted tomato|tomato paste|tomato puree|
    passata|tomato sauce|marinara|marinara sauce|pasta sauce|spaghetti sauce|pizza sauce|enchilada sauce|
    bean|black bean|kidney bean|red kidney bean|pinto bean|cannellini|cannellini bean|white bean|navy bean|
    great northern bean|butter bean|lima bean|borlotti|cranberry bean|garbanzo|garbanzo bean|chickpea|refried bean|
    baked bean|black-eyed pea|lentil soup|coconut milk|light coconut milk|full-fat coconut milk|coconut cream|
    cream of coconut|evaporated milk|condensed milk|sweetened condensed milk|broth|stock|chicken broth|chicken stock|
    beef broth|beef stock|vegetable broth|vegetable stock|veggie broth|bone broth|fish stock|seafood stock|dashi stock|
    consomme|soup|cream of mushroom soup|cream of chicken soup|tomato soup|condensed soup|tuna|canned tuna|
    tuna in oil|sardine|anchovy|anchovy fillet|canned salmon|canned crab|clam juice|canned clam|smoked oyster|
    olive|black olive|green olive|kalamata|kalamata olive|castelvetrano|artichoke heart|marinated artichoke|
    roasted red pepper|piquillo pepper|jarred pepper|green chile|green chili|diced green chile|chipotle in adobo|
    chipotle pepper in adobo|chipotle|adobo sauce|water chestnut|bamboo shoot|baby corn canned|hearts of palm|
    pumpkin puree|canned pumpkin|pure pumpkin|pie filling|cherry pie filling|apple pie filling|applesauce|
    apple sauce|canned corn|creamed corn|canned peach|mandarin orange|pineapple chunk|crushed pineapple|
    fruit cocktail|cranberry sauce|jackfruit in brine|lychee in syrup|coconut water canned|sauerkraut|kimchi|
    pickled jalapeno|pimento|pimiento|giardiniera|capers in brine|grape leaf|vine leaf|tamarind|tamarind paste
  `,
  condiments: `
    ketchup|tomato ketchup|mustard|dijon|dijon mustard|whole grain mustard|wholegrain mustard|yellow mustard|
    honey mustard|spicy brown mustard|mayonnaise|mayo|vegan mayo|kewpie|aioli|soy sauce|light soy sauce|
    dark soy sauce|low-sodium soy sauce|tamari|coconut aminos|liquid aminos|fish sauce|oyster sauce|hoisin|
    hoisin sauce|sriracha|hot sauce|tabasco|cholula|frank's|buffalo sauce|chili sauce|sweet chili sauce|
    chili garlic sauce|sambal|sambal oelek|chili crisp|chili oil|chilli oil|gochujang|doenjang|miso|white miso|
    red miso|miso paste|harissa|harissa paste|curry paste|red curry paste|green curry paste|yellow curry paste|
    massaman curry paste|tom yum paste|worcestershire|worcestershire sauce|bbq sauce|barbecue sauce|teriyaki|
    teriyaki sauce|ponzu|mirin|shaoxing wine|rice wine|cooking wine|cooking sherry|black bean sauce|
    chili bean paste|doubanjiang|xo sauce|plum sauce|duck sauce|steak sauce|a1|brown sauce|hp sauce|
    vinegar|white vinegar|distilled vinegar|apple cider vinegar|cider vinegar|red wine vinegar|white wine vinegar|
    balsamic|balsamic vinegar|balsamic glaze|rice vinegar|rice wine vinegar|seasoned rice vinegar|sherry vinegar|
    champagne vinegar|malt vinegar|black vinegar|chinkiang vinegar|salsa|salsa verde|jarred salsa|pesto|basil pesto|
    tapenade|relish|sweet relish|pickle|dill pickle|cornichon|gherkin|pickled onion|pickled ginger|caper|
    horseradish|prepared horseradish|wasabi|tahini|jam|jelly|preserve|marmalade|fruit spread|apricot jam|
    raspberry jam|strawberry jam|lemon curd|chutney|mango chutney|ranch|ranch dressing|dressing|salad dressing|
    vinaigrette|italian dressing|caesar dressing|thousand island|blue cheese dressing|tzatziki|hummus dip|
    anchovy paste|tomato chutney|sesame oil|toasted sesame oil|truffle oil|chili paste|garlic paste|ginger paste|
    tomato relish|cocktail sauce|tartar sauce|remoulade|enchilada|taco sauce|nam pla|kecap manis|sweet soy sauce|
    pomegranate molasses|date molasses|maple|liquid aminos sauce|vegemite|marmite|mustard sauce|sauce
  `,
  frozen: `
    frozen|ice|ice cube|ice cream|vanilla ice cream|gelato|sorbet|sherbet|frozen yogurt|popsicle|ice pop|
    puff pastry|phyllo|phyllo dough|filo|filo pastry|frozen pea|frozen corn|frozen spinach|frozen berry|
    frozen fruit|frozen vegetable|mixed vegetable|frozen shrimp|edamame|tater tot|hash brown|french fry|fries|
    frozen pizza|frozen waffle|frozen pie crust|cool whip|whipped topping|frozen dumpling|pot sticker|potsticker|
    frozen meatball|fish stick|frozen pastry|frozen dough|ice cream cone|frozen mango|frozen banana|acai|
    frozen hash brown|frozen broccoli|frozen cauliflower|cauliflower rice|frozen cherry|frozen pineapple
  `,
  beverages: `
    water|sparkling water|mineral water|soda water|club soda|seltzer|tonic|tonic water|soda|cola|coke|pepsi|sprite|
    lemon-lime soda|ginger ale|ginger beer|root beer|lemonade|iced tea|juice|orange juice|apple juice|cranberry juice|
    grape juice|pineapple juice|tomato juice|grapefruit juice|pomegranate juice|vegetable juice|coconut water|
    coffee|ground coffee|coffee bean|espresso|cold brew|brewed coffee|tea|tea bag|black tea|green tea|chai|
    herbal tea|earl grey|kombucha|wine|red wine|white wine|dry white wine|dry red wine|rose|rose wine|sparkling wine|
    prosecco|champagne|cava|sake|sherry|dry sherry|port|marsala|madeira|vermouth|dry vermouth|sweet vermouth|beer|
    lager|stout|ale|ipa|guinness|hard cider|cider|vodka|gin|rum|white rum|dark rum|spiced rum|tequila|mezcal|
    whiskey|whisky|bourbon|scotch|rye whiskey|brandy|cognac|calvados|liqueur|amaretto|kahlua|coffee liqueur|
    baileys|irish cream|grand marnier|cointreau|triple sec|limoncello|campari|aperol|chartreuse|absinthe|
    st germain|elderflower liqueur|bitters|angostura|angostura bitters|orange bitters|simple syrup|grenadine|
    sports drink|energy drink|hot chocolate|cocoa mix|milk tea|smoothie|protein shake
  `,
  household: `
    paper towel|aluminum foil|aluminium foil|foil|tin foil|parchment|parchment paper|baking paper|wax paper|
    waxed paper|plastic wrap|cling film|cling wrap|saran wrap|zip bag|ziploc|ziplock|ziploc bag|freezer bag|
    sandwich bag|storage bag|trash bag|garbage bag|bin bag|dish soap|dishwashing liquid|dishwasher tablet|sponge|
    paper plate|paper cup|napkin|toothpick|skewer|wooden skewer|bamboo skewer|kitchen twine|butcher's twine|
    twine|cheesecloth|muslin|cupcake liner|muffin liner|baking cup|cake board|piping bag|birthday candle|candle|
    coffee filter|charcoal|lighter|match|tissue|toilet paper|hand soap|cleaning spray|bleach|detergent|
    laundry detergent|batteries|light bulb
  `,
}

/** Herbs: fresh by default -> produce, dried-by-default -> spices; "fresh"/"dried" and the unit override. */
const HERBS = new Set(['basil', 'parsley', 'cilantro', 'mint', 'dill', 'chive', 'tarragon', 'chervil', 'oregano', 'thyme', 'rosemary', 'sage', 'marjoram', 'bay leaf', 'coriander', 'lemongrass', 'curry leaf', 'lemon verbena'])
const FRESH_UNITS = new Set(['sprig', 'bunch', 'handful', 'leaf', 'stalk', 'head', 'bulb'])

interface Entry {
  kw: string
  aisle: AisleKey
}

const ENTRIES: Entry[] = []
const BY_KEYWORD = new Map<string, AisleKey>()
for (const [aisle, list] of Object.entries(KEYWORDS) as [AisleKey, string][]) {
  for (const raw of list.split('|')) {
    const kw = normalizeWords(raw)
    if (!kw || BY_KEYWORD.has(kw)) continue
    BY_KEYWORD.set(kw, aisle)
    ENTRIES.push({ kw, aisle })
  }
}
const MAX_WORDS = Math.max(...ENTRIES.map((e) => e.kw.split(' ').length))

/** Lowercase, strip accents and punctuation (keeping ' - & %), singularise each word. */
function normalizeWords(s: string): string {
  return stripAccents(s.toLowerCase())
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9'&%\s-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => singularize(w.replace(/^'+|'+$/g, '')))
    .join(' ')
}

/** Longest keyword contained (on word boundaries) in the normalised name. */
function bestMatch(words: string[]): { kw: string; aisle: AisleKey; index: number } | null {
  let best: { kw: string; aisle: AisleKey; index: number } | null = null
  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(MAX_WORDS, words.length - i); n >= 1; n--) {
      const phrase = words.slice(i, i + n).join(' ')
      const aisle = BY_KEYWORD.get(phrase)
      if (!aisle) continue
      // Longest wins; on a tie the later (head) noun wins: "chicken stock" -> stock.
      if (!best || phrase.length > best.kw.length || (phrase.length === best.kw.length && i > best.index)) {
        best = { kw: phrase, aisle, index: i }
      }
      break
    }
  }
  return best
}

/**
 * Guess the store aisle for an ingredient or grocery name. Specific phrases win
 * over single words ("coconut milk" -> canned, "peanut butter" -> pantry,
 * "garlic powder" -> spices), "frozen ..." is always frozen and "canned ..."
 * canned. Herbs are produce when fresh (or bought by the sprig/bunch) and
 * spices when dried. The optional unit refines the guess ("1 can tuna").
 */
export function aisleFor(name: string, unit?: string | null): AisleKey {
  const norm = normalizeWords(name.replace(/\([^)]*\)/g, ' ').split(',')[0])
  if (!norm) return 'other'
  const words = norm.split(' ')
  const has = (w: string) => words.includes(w)

  if (has('frozen')) return 'frozen'
  const match = bestMatch(words)
  let aisle: AisleKey = match?.aisle ?? 'other'

  if (match && HERBS.has(match.kw)) {
    if (has('dried') || has('ground') || has('rubbed')) return 'spices'
    if (has('fresh') || (unit && FRESH_UNITS.has(unit))) return 'produce'
  }
  if (has('dried') && (aisle === 'produce' || aisle === 'canned')) return HERBS.has(match?.kw ?? '') ? 'spices' : 'pantry'
  if ((has('canned') || has('tinned') || unit === 'can') && aisle !== 'beverages' && aisle !== 'condiments') return 'canned'
  if (aisle === 'other' && words.some((w) => w === 'sauce' || w === 'dressing')) aisle = 'condiments'
  return aisle
}
