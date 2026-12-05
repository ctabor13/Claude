// What each technique in terms.ts means, in plain words: what to do, why it matters, the usual mistake, and what to
// search YouTube for to see it done. Works offline and without any key. Loaded with the help panel.

export interface GlossaryEntry {
  what: string
  why: string
  mistake: string
  /** a YouTube search that shows the technique on its own */
  watch: string
}

export const GLOSSARY: Record<string, GlossaryEntry> = {
  fold: {
    what: 'Mix a light ingredient (whipped cream, beaten egg whites) into a heavier one with a spatula: cut down through the middle, sweep along the bottom and lift up over the top, turning the bowl a little each time. With dough, folding means stretching it and laying it over itself.',
    why: 'It combines things while keeping the air you whipped in, so cakes, mousses and soufflés stay light.',
    mistake: 'Stirring or beating instead. Stop as soon as no streaks remain; over-folding knocks the air out.',
    watch: 'how to fold ingredients baking',
  },
  'stretch-fold': {
    what: 'With wet hands, grab one side of the dough, stretch it up until it resists, and fold it over the middle. Turn the bowl and repeat on all four sides. That is one set.',
    why: 'It builds strength in wet bread doughs without kneading.',
    mistake: 'Tearing the dough by stretching too far, or skipping the rests between sets.',
    watch: 'stretch and fold bread dough technique',
  },
  cream: {
    what: 'Beat soft butter with sugar until the mix turns pale, fluffy and roughly doubles in volume, usually 3 to 5 minutes with a mixer.',
    why: 'The sugar crystals cut tiny air pockets into the butter, which is what makes cakes and cookies rise and stay tender.',
    mistake: 'Using butter that is too cold (it will not trap air) or melted (it cannot hold air at all). It should dent easily when pressed, around 65°F / 18°C.',
    watch: 'how to cream butter and sugar',
  },
  temper: {
    what: 'Warm something delicate slowly so it does not seize or curdle. For eggs, whisk a little of the hot liquid into them first, then pour the warmed eggs back into the pot. For chocolate, melt and cool it to set temperatures. In Indian cooking, tempering (tadka) means sizzling spices in hot fat.',
    why: 'Eggs added straight to hot liquid scramble; tempered chocolate sets shiny and snaps.',
    mistake: 'Adding the hot liquid too fast or without whisking the whole time.',
    watch: 'how to temper eggs',
  },
  deglaze: {
    what: 'Pour a splash of liquid (wine, stock, water) into the hot pan after browning, and scrape up the browned bits stuck to the bottom as it bubbles.',
    why: 'Those browned bits (the fond) are packed with flavour; deglazing turns them into the base of your sauce.',
    mistake: 'Deglazing a pan where the bits have burnt black: that tastes bitter. Brown, not black.',
    watch: 'how to deglaze a pan',
  },
  'ice-bath': {
    what: 'A bowl of ice and cold water. Drop food in straight from the boiling water (called shocking) and leave it until fully cold.',
    why: 'It stops the cooking at once, so vegetables stay bright green and crisp and eggs peel easily.',
    mistake: 'Too little ice: it melts at once and the food keeps cooking in warm water.',
    watch: 'how to blanch and shock vegetables ice bath',
  },
  blanch: {
    what: 'Cook briefly in plenty of well-salted boiling water (often 30 seconds to 3 minutes), then lift out and cool quickly, usually in an ice bath.',
    why: 'It sets colour, softens just a little, and makes tomatoes and peaches easy to peel.',
    mistake: 'Crowding the pot so the water stops boiling, which stews the food instead.',
    watch: 'how to blanch vegetables',
  },
  julienne: {
    what: 'Cut into thin matchsticks, about 1/8 inch (3 mm) thick and 2 to 3 inches (5 to 7 cm) long. Slice into thin planks first, stack them, then slice into sticks.',
    why: 'Even sticks cook evenly and look neat in stir-fries, salads and garnishes.',
    mistake: 'Letting the round vegetable roll. Cut a thin slice off one side first so it sits flat.',
    watch: 'how to julienne knife skills',
  },
  chiffonade: {
    what: 'Stack leaves (basil, mint, spinach), roll them up tightly like a cigar, and slice across the roll into thin ribbons.',
    why: 'Fine ribbons spread herb flavour evenly and bruise the leaves less than chopping.',
    mistake: 'A dull knife or a sawing motion, which bruises and blackens the leaves.',
    watch: 'how to chiffonade basil',
  },
  brunoise: {
    what: 'A very fine dice, about 1/8 inch (3 mm) cubes: julienne first, then cut the matchsticks across.',
    why: 'Tiny even cubes melt into sauces and look neat as a garnish.',
    mistake: 'Uneven sticks to start with, which give uneven cubes.',
    watch: 'how to brunoise cut',
  },
  sear: {
    what: 'Brown the surface of meat or fish in a very hot pan with a little oil, without moving it until it releases on its own.',
    why: 'A deep brown crust means flavour (the Maillard reaction). It does not seal in juices, but it tastes far better.',
    mistake: 'A crowded pan or wet meat: it steams grey instead of browning. Pat dry and leave space between pieces.',
    watch: 'how to sear meat',
  },
  'reverse-sear': {
    what: 'Cook a thick steak or roast gently in a low oven until it is about 10 to 15°F (5 to 8°C) below your target, then sear it in a very hot pan to finish.',
    why: 'Even doneness from edge to centre, with a great crust.',
    mistake: 'Skipping a thermometer. Reverse searing works by temperature, not time.',
    watch: 'reverse sear steak how to',
  },
  knead: {
    what: 'Push the dough away with the heel of your hand, fold it back over, give it a quarter turn and repeat, usually for 8 to 10 minutes by hand.',
    why: 'It develops gluten, which gives bread its structure and chew.',
    mistake: 'Adding lots of flour because it is sticky. A little tackiness is normal; it gets smoother as you knead.',
    watch: 'how to knead bread dough by hand',
  },
  windowpane: {
    what: 'Stretch a small piece of kneaded dough between your fingers. If it goes thin enough to let light through without tearing, it is ready.',
    why: 'It tells you the gluten is developed, so the bread will rise well.',
    mistake: 'Testing too early and giving up; knead a few more minutes and try again.',
    watch: 'windowpane test bread dough',
  },
  proof: {
    what: 'Let a yeast dough rise somewhere warm until it has grown (often about doubled). Proofing yeast also means letting it foam in warm water with a little sugar to check it is alive.',
    why: 'The yeast makes gas that gives bread its rise and flavour.',
    mistake: 'Going by time only. Press the dough gently: if the dent springs back slowly, it is ready. Too hot a spot (over 100°F / 38°C) can kill yeast.',
    watch: 'how to proof bread dough',
  },
  'punch-down': {
    what: 'After the first rise, press your fist gently into the dough to let the gas out, then fold the edges in.',
    why: 'It evens out the bubbles and the temperature before shaping.',
    mistake: 'Actually punching hard. A gentle press is all it needs.',
    watch: 'how to punch down bread dough',
  },
  autolyse: {
    what: 'Mix just the flour and water and leave them to rest (20 minutes to an hour) before adding salt and yeast or starter.',
    why: 'The flour soaks up the water and gluten starts forming by itself, so the dough is easier to work.',
    mistake: 'Adding the salt in at the start, which slows it down.',
    watch: 'autolyse bread dough explained',
  },
  laminate: {
    what: 'Fold a slab of cold butter into dough, then roll and fold it several times so you get many thin layers of each.',
    why: 'In the oven the butter makes steam that puffs the layers apart: croissants and puff pastry.',
    mistake: 'Letting the butter warm up. Chill the dough between folds whenever it feels soft.',
    watch: 'how to laminate dough croissant',
  },
  zest: {
    what: 'Grate just the thin coloured outer skin of a lemon, lime or orange, using a fine grater or a zester.',
    why: 'The skin holds fragrant oils with far more flavour than the juice.',
    mistake: 'Grating into the white pith underneath, which is bitter. Turn the fruit as you go.',
    watch: 'how to zest a lemon',
  },
  emulsify: {
    what: 'Blend two things that normally separate, like oil and vinegar or butter and pasta water, into one smooth, creamy mix by adding one slowly while whisking hard.',
    why: 'It is how dressings, mayonnaise and glossy pan sauces hold together.',
    mistake: 'Adding the oil too fast, or letting a butter sauce boil, which splits it. A spoonful of water or mustard can help bring it back.',
    watch: 'how to emulsify a sauce',
  },
  roux: {
    what: 'Equal parts fat and flour cooked together, stirring, before liquid goes in. Cook it 1 to 2 minutes for a white roux, much longer for darker ones.',
    why: 'It thickens sauces, gravies and soups without lumps and takes away the raw flour taste.',
    mistake: 'Pouring in the liquid all at once. Add it gradually and whisk the whole time.',
    watch: 'how to make a roux',
  },
  slurry: {
    what: 'Cornstarch (or another starch) stirred into a little cold water until smooth, then stirred into a simmering liquid to thicken it.',
    why: 'Mixing it cold first stops lumps; it thickens within a minute of simmering.',
    mistake: 'Adding the starch straight into hot liquid (lumps), or boiling it for a long time afterwards, which can thin it again.',
    watch: 'how to make a cornstarch slurry',
  },
  'sous-vide': {
    what: 'Cook food sealed in a bag in a water bath held at an exact temperature by a sous vide device.',
    why: 'The food cannot overcook: it reaches the water temperature and stays there.',
    mistake: 'Skipping the final sear, so meat looks pale. And follow safe time and temperature charts, especially for poultry.',
    watch: 'sous vide basics how to',
  },
  spatchcock: {
    what: 'Cut out the backbone of a chicken or turkey with kitchen shears, then press the bird flat.',
    why: 'A flat bird roasts faster and more evenly, with crisp skin all over.',
    mistake: 'Not pressing hard enough on the breastbone, so it does not lie flat.',
    watch: 'how to spatchcock a chicken',
  },
  butterfly: {
    what: 'Slice a piece of meat (or a shrimp) almost all the way through and open it out like a book, so it is thinner and flat.',
    why: 'Thinner, even pieces cook quickly and evenly.',
    mistake: 'Cutting all the way through. Stop about 1/2 inch (1 cm) from the edge.',
    watch: 'how to butterfly chicken breast',
  },
  truss: {
    what: 'Tie a bird or roast with kitchen string so it holds a compact, even shape.',
    why: 'It cooks more evenly and looks neat when carved.',
    mistake: 'Tying so tightly that the thighs are pressed against the breast and cook slowly.',
    watch: 'how to truss a chicken',
  },
  braise: {
    what: 'Brown the food first, then cook it slowly, covered, partly submerged in liquid, at a gentle simmer or in a low oven.',
    why: 'Long gentle cooking melts tough cuts into tender meat and a rich sauce.',
    mistake: 'Boiling instead of simmering, which makes meat stringy and dry. You want lazy bubbles.',
    watch: 'how to braise meat',
  },
  caramelize: {
    what: 'Cook slowly until the natural sugars turn golden brown. For onions that can take 30 to 45 minutes over medium-low heat with the odd stir.',
    why: 'It turns sharp onions sweet and deep, and gives sugar its toffee flavour.',
    mistake: 'Turning the heat up to rush it: the outside burns before the sugars develop.',
    watch: 'how to caramelize onions',
  },
  reduce: {
    what: 'Simmer a liquid uncovered so water evaporates and it gets thicker and more concentrated, often until it is down to about half.',
    why: 'Flavour gets stronger and the sauce gets body without adding thickeners.',
    mistake: 'Seasoning before reducing: the salt concentrates too. Salt at the end.',
    watch: 'how to reduce a sauce',
  },
  baste: {
    what: 'Spoon hot fat or pan juices over food as it cooks. In a pan, tilt it and spoon the foaming butter over the meat again and again.',
    why: 'It adds flavour and helps the top cook and brown evenly.',
    mistake: 'Opening the oven every few minutes to baste, which lets the heat out.',
    watch: 'how to butter baste steak',
  },
  brine: {
    what: 'Soak meat in salted water (a wet brine), or rub it with salt and leave it uncovered in the fridge (a dry brine), for a few hours to a day.',
    why: 'Salt seasons all the way through and helps lean meat stay juicy.',
    mistake: 'Brining too long, or brining meat that is already salted (kosher or "enhanced" birds), which makes it too salty.',
    watch: 'how to brine chicken',
  },
  bloom: {
    what: 'Wake something up before using it: sprinkle gelatin over cold water and let it swell; or sizzle ground spices in hot oil for 30 seconds until fragrant.',
    why: 'Bloomed gelatin dissolves smoothly with no lumps; bloomed spices taste fuller.',
    mistake: 'Spices burn fast. Take them off the heat as soon as they smell toasty.',
    watch: 'how to bloom gelatin',
  },
  render: {
    what: 'Cook fatty meat (bacon, duck skin, pork) slowly over medium-low heat so the fat melts out.',
    why: 'You get crisp meat and flavourful fat to cook with.',
    mistake: 'High heat: the outside burns before the fat has melted.',
    watch: 'how to render bacon fat',
  },
  sweat: {
    what: 'Cook vegetables (often onion, celery, carrot) gently in a little fat over low heat with a pinch of salt until soft and translucent, without browning.',
    why: 'It brings out sweetness and a soft base for soups and sauces.',
    mistake: 'Heat too high, which browns them instead.',
    watch: 'how to sweat onions',
  },
  dredge: {
    what: 'Coat food lightly in flour (or crumbs) by turning it in a shallow dish, then shake off the extra.',
    why: 'A thin dry coat browns well and helps sauces cling.',
    mistake: 'Dredging long before cooking: the coating turns gummy. Do it just before it goes in the pan.',
    watch: 'how to dredge chicken in flour',
  },
  score: {
    what: 'Make shallow cuts in a pattern across the surface: fat on meat, skin on fish, or the top of a loaf.',
    why: 'Fat renders better, skin stays flat, marinades get in, and bread opens where you want it.',
    mistake: 'Cutting too deep into the meat underneath.',
    watch: 'how to score meat',
  },
  poach: {
    what: 'Cook gently in liquid kept just below a simmer, with only a few small bubbles, around 160 to 180°F (70 to 82°C).',
    why: 'Delicate food (eggs, fish, chicken breast) cooks evenly and stays tender.',
    mistake: 'Letting it boil, which toughens meat and breaks up eggs.',
    watch: 'how to poach an egg',
  },
  macerate: {
    what: 'Toss fruit with sugar (and sometimes juice or liqueur) and let it sit until it releases its juice.',
    why: 'It softens and sweetens the fruit and makes a syrup.',
    mistake: 'Leaving delicate fruit too long so it goes mushy. 15 to 30 minutes is usually plenty.',
    watch: 'how to macerate strawberries',
  },
  scald: {
    what: 'Heat milk just until small bubbles form at the edge and steam rises, without letting it boil.',
    why: 'Old recipes use it to help yeast doughs and custards; it also warms milk evenly.',
    mistake: 'Walking away: milk boils over and scorches on the bottom in seconds.',
    watch: 'how to scald milk',
  },
  parboil: {
    what: 'Boil food until partly cooked, then finish it another way (roasting, frying).',
    why: 'Roast potatoes get fluffy inside and crisp outside, and everything finishes at the same time.',
    mistake: 'Boiling too long so they fall apart in the oven.',
    watch: 'how to parboil potatoes',
  },
  flambe: {
    what: 'Add spirits to a hot pan and light them, so the alcohol burns off in a brief flame.',
    why: 'It adds flavour and a little caramelization.',
    mistake: 'Pouring straight from the bottle near the flame. Take the pan off the heat, add the measured spirit, then light it with a long lighter, away from your face.',
    watch: 'how to flambe safely',
  },
  confit: {
    what: 'Cook slowly submerged in fat (or sugar syrup for fruit) at a low temperature.',
    why: 'It makes meat and garlic meltingly tender and keeps well.',
    mistake: 'Fat too hot, so it fries instead. Keep it barely bubbling.',
    watch: 'how to make confit',
  },
  velvet: {
    what: 'Coat sliced meat in a marinade of cornstarch, egg white or baking soda and a little liquid, then cook it briefly in oil or water before stir-frying.',
    why: 'That silky, tender texture of restaurant stir-fries.',
    mistake: 'Skipping the short rest after coating (15 to 30 minutes).',
    watch: 'how to velvet chicken',
  },
  'wok-hei': {
    what: 'The smoky, charred "breath of the wok" from cooking small batches over very high heat, tossing often.',
    why: 'It is the signature flavour of good stir-fries.',
    mistake: 'Overloading the wok, which drops the heat so food steams.',
    watch: 'wok hei at home how to',
  },
  'blind-bake': {
    what: 'Bake a pastry case empty before filling it: line it with paper, fill with baking beans or rice, bake, then remove them and bake a little more.',
    why: 'The base cooks crisp instead of going soggy under a wet filling.',
    mistake: 'Skipping the weights, so the sides slump and the base puffs up.',
    watch: 'how to blind bake pie crust',
  },
  dock: {
    what: 'Prick the pastry or dough base all over with a fork.',
    why: 'Steam escapes, so it bakes flat instead of puffing up.',
    mistake: 'Pricking all the way through a crust that will hold a runny filling.',
    watch: 'docking pastry dough fork',
  },
  'cut-in': {
    what: 'Work cold butter into flour with a pastry cutter, two knives or your fingertips until it looks like coarse crumbs with some pea-sized pieces.',
    why: 'Those cold butter pieces melt in the oven and make flaky layers in biscuits, scones and pie crust.',
    mistake: 'Warm hands or warm butter. Keep everything cold and work quickly.',
    watch: 'how to cut butter into flour',
  },
  peaks: {
    what: 'How firm whipped cream or egg whites are: lift the whisk out. Soft peaks flop over at the tip; stiff peaks stand straight up.',
    why: 'Recipes rely on the right stage to set or hold their shape.',
    mistake: 'Over-whipping: cream turns grainy (on its way to butter), egg whites go dry and lumpy. Check often near the end.',
    watch: 'soft peaks vs stiff peaks',
  },
  ribbon: {
    what: 'Beat eggs and sugar until thick and pale, so a ribbon falling from the whisk sits on the surface for a few seconds before sinking.',
    why: 'That trapped air is what lifts sponges like genoise.',
    mistake: 'Stopping too soon. It usually takes 5 to 8 minutes with a mixer.',
    watch: 'ribbon stage eggs and sugar',
  },
  'water-bath': {
    what: 'Set the baking dish inside a larger pan of hot water in the oven (a bain-marie).',
    why: 'Gentle, even heat keeps cheesecakes and custards smooth and stops cracks.',
    mistake: 'Water getting into a springform pan. Wrap the outside in foil or set it inside a slightly larger pan.',
    watch: 'how to use a water bath cheesecake',
  },
  'double-boiler': {
    what: 'A heatproof bowl set over a pan of barely simmering water, without the bowl touching the water.',
    why: 'Gentle heat for melting chocolate and cooking egg sauces without scorching.',
    mistake: 'Letting water or steam get into melting chocolate, which makes it seize.',
    watch: 'how to use a double boiler',
  },
  'al-dente': {
    what: 'Pasta (or vegetables) cooked until tender but still slightly firm in the centre when you bite it.',
    why: 'It keeps its texture and finishes cooking in the sauce.',
    mistake: 'Trusting the packet. Start tasting 2 minutes before the time it gives.',
    watch: 'how to cook pasta al dente',
  },
  nappe: {
    what: 'Dip a spoon in the sauce, then run your finger across the back. If the line stays clear, it is thick enough.',
    why: 'It is the sign a custard or sauce has thickened right, around 170 to 180°F (77 to 82°C) for custard.',
    mistake: 'Going much past it: an egg custard will curdle. Take it off the heat as soon as it passes.',
    watch: 'nappe coat the back of a spoon custard',
  },
  'brown-butter': {
    what: 'Melt butter and keep cooking it over medium heat, swirling, until the milk solids turn golden brown and it smells nutty.',
    why: 'It adds a deep toasted flavour to baking and sauces.',
    mistake: 'Looking away: it goes from brown to burnt in seconds. Use a light-coloured pan so you can see it.',
    watch: 'how to brown butter',
  },
  clarify: {
    what: 'Melt butter gently, skim off the foam, and pour the clear golden fat away from the milky layer at the bottom. Ghee is cooked a little longer.',
    why: 'Without the milk solids it can get much hotter without burning.',
    mistake: 'Pouring too fast so the milky part comes with it.',
    watch: 'how to clarify butter',
  },
  tent: {
    what: 'Lay a loose sheet of foil over the food, like a tent, without sealing it.',
    why: 'It keeps resting meat warm, or stops a top browning too fast, without steaming it soggy.',
    mistake: 'Wrapping tightly, which traps steam and softens crisp skin.',
    watch: 'how to tent meat with foil resting',
  },
  carryover: {
    what: 'Meat keeps cooking after it leaves the heat, often rising another 5 to 10°F (3 to 5°C) while it rests.',
    why: 'Take it out a little before your target so it lands right.',
    mistake: 'Pulling it at the final temperature, so it overcooks while resting.',
    watch: 'carryover cooking resting meat explained',
  },
  pulse: {
    what: 'Run the food processor or blender in short bursts, a second or two at a time, checking between.',
    why: 'You keep control of the texture: chopped, not puréed.',
    mistake: 'Holding the button down and ending up with paste.',
    watch: 'how to pulse food processor',
  },
  'egg-wash': {
    what: 'A beaten egg (sometimes with a splash of milk or water) brushed thinly on dough before baking.',
    why: 'It gives a shiny golden crust and helps seeds stick.',
    mistake: 'Brushing on too much so it pools and drips down the sides.',
    watch: 'how to egg wash pastry',
  },
}

/** The entry for a term, if there is one. */
export function glossary(id: string): GlossaryEntry | undefined {
  return GLOSSARY[id]
}
