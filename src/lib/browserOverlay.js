/*
 * Igloo Eats: the recipe browser's overlay. Injected into every page the in-app browser shows
 * (android/.../RecipeBrowserDialog.java runs it after each page load; src/lib/browser.ts hands it over as text).
 *
 * - Lives in a closed shadow root on a custom element under <html>, with its key host styles inline !important,
 *   so the site's CSS can't restyle, hide or move it. The DOM is built with createElement only (no innerHTML),
 *   so pages that enforce Trusted Types still get it, and its styles are adopted (CSSOM), not a <style> tag.
 * - A floating "Import recipe" pill. When the page carries a schema.org Recipe (JSON-LD or microdata) it glows and
 *   says "Recipe found · Import"; on video posts "Video recipe · Import"; elsewhere it is quieter; on search pages
 *   it stays out of the way.
 * - Tapping it scans: the page dims hard and a bright beam makes one pass down to the panel, leaving a grid and a
 *   faint tint on every word it crosses. A targeting frame then hops around the page; where it lands, the words light
 *   up one by one, and the title, photo, ingredients and steps lock in under labelled boxes with sparks flying into the
 *   panel. Every word still dark then lights up in a ripple. "Got it" waits for all of it (about three seconds).
 *   Meanwhile the page as the user sees it (document HTML minus scripts and styles, plus its text) goes to the app
 *   through window.IglooBridge.
 * - The app answers through window.__iglooImport.receive(msg): { type: 'progress', value, label, items },
 *   { type: 'done', title, items }, { type: 'fail', title, message, ai }, { type: 'reset' }.
 *   To the app: { type: 'scan' | 'ai' | 'cancel' | 'dismiss' | 'finished' }, each with this browser's token.
 *
 * Plain ES2018 (old WebViews), no dependencies. Safe to run twice: the second run only re-checks the page.
 */
(function () {
  'use strict'
  var VERSION = 4
  var TOKEN = '__IGLOO_TOKEN__'
  var prior = window.__iglooImport
  if (prior && prior.v === VERSION) {
    try {
      prior.check()
    } catch (e) {
      /* ignore */
    }
    return
  }
  if (!document.documentElement || typeof Element.prototype.attachShadow !== 'function') return

  var SVGNS = 'http://www.w3.org/2000/svg'
  var MAX_HTML = 4500000
  var MAX_TEXT = 30000
  /* The app puts 'full' here when its Animations setting is "Always on": the phone's reduce-motion request is then
     not followed here either. */
  var MOTION = '__IGLOO_MOTION__'
  var reduceMotion = false
  try {
    reduceMotion = MOTION !== 'full' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch (e) {
    /* ignore */
  }

  /* The scan, on one clock from the tap (times in ms):
     - after LEAD (the dim fading up), a beam makes one pass down to the panel, leaving a grid and a faint tint on
       every word it crosses;
     - a targeting frame then hops around the page, HOP apart, and the words where it lands light up one by one;
     - every word still dark lights up in a ripple from the last landing, and only then does "Got it" show, so the
       scan is always seen whole, however fast the app reads the page. */
  var LEAD = 140
  var PASS = 1150
  var HOP0 = 860
  var HOP = 320
  var MAX_HOPS = 7
  var MAX_WORDS = 340
  var MAX_SOLO = 170
  var EASE_CSS = 'cubic-bezier(.45,.05,.6,.9)'

  /* ------------------------------------------------------------------ bridge */

  function send(msg) {
    msg.token = TOKEN
    try {
      var b = window.IglooBridge
      if (b && typeof b.postMessage === 'function') b.postMessage(JSON.stringify(msg))
    } catch (e) {
      /* the app is gone: nothing to tell */
    }
  }

  /* --------------------------------------------------------------------- dom */

  function h(tag, cls, kids) {
    var n = document.createElement(tag)
    if (cls) n.className = cls
    if (kids) for (var i = 0; i < kids.length; i++) if (kids[i] != null) n.appendChild(typeof kids[i] === 'string' ? document.createTextNode(kids[i]) : kids[i])
    return n
  }

  var ICONS = {
    sparkles: [
      'M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z',
      'M20 3v4', 'M22 5h-4', 'M4 17v2', 'M5 18H3',
    ],
    scan: ['M3 7V5a2 2 0 0 1 2-2h2', 'M17 3h2a2 2 0 0 1 2 2v2', 'M21 17v2a2 2 0 0 1-2 2h-2', 'M7 21H5a2 2 0 0 1-2-2v-2', 'M7 12h10'],
    play: ['M3 7V5a2 2 0 0 1 2-2h2', 'M17 3h2a2 2 0 0 1 2 2v2', 'M21 17v2a2 2 0 0 1-2 2h-2', 'M7 21H5a2 2 0 0 1-2-2v-2', 'M10 8.5v7l5.5-3.5z'],
    check: ['M20 6 9 17l-5-5'],
    x: ['M18 6 6 18', 'm6 6 12 12'],
    searchx: ['M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'm21 21-4.3-4.3', 'm13.5 8.5-5 5', 'm8.5 8.5 5 5'],
    minus: ['M6 12h12'],
  }

  function icon(name, size, stroke) {
    var s = document.createElementNS(SVGNS, 'svg')
    s.setAttribute('viewBox', '0 0 24 24')
    s.setAttribute('width', String(size))
    s.setAttribute('height', String(size))
    s.setAttribute('fill', 'none')
    s.setAttribute('stroke', 'currentColor')
    s.setAttribute('stroke-width', String(stroke || 2.2))
    s.setAttribute('stroke-linecap', 'round')
    s.setAttribute('stroke-linejoin', 'round')
    s.setAttribute('aria-hidden', 'true')
    var paths = ICONS[name]
    for (var i = 0; i < paths.length; i++) {
      var p = document.createElementNS(SVGNS, 'path')
      p.setAttribute('d', paths[i])
      if (name === 'check') p.setAttribute('pathLength', '1')
      s.appendChild(p)
    }
    return s
  }

  function setIcon(holder, name, size, stroke) {
    while (holder.firstChild) holder.removeChild(holder.firstChild)
    holder.appendChild(icon(name, size, stroke))
  }

  function text(node, value) {
    node.textContent = value == null ? '' : String(value)
  }

  /* ------------------------------------------------------------------ styles */

  var CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box;margin:0;padding:0}',
    '.ui{position:fixed;inset:0;pointer-events:none;font-family:"Google Sans Text","Google Sans",Roboto,system-ui,-apple-system,"Segoe UI",sans-serif;color:#f1edff;-webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent;font-size:15px;line-height:1.3;letter-spacing:0}',
    'button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;-webkit-appearance:none;appearance:none;outline:none}',
    'button:focus-visible{box-shadow:0 0 0 2px #c4b2ff}',

    /* pill */
    '.pill{position:absolute;left:50%;bottom:calc(18px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);display:flex;align-items:center;gap:11px;height:54px;padding:0 22px 0 9px;border-radius:999px;pointer-events:auto;white-space:nowrap;',
    'background:linear-gradient(180deg,rgba(46,37,86,.80),rgba(19,15,36,.88));-webkit-backdrop-filter:blur(18px) saturate(1.7);backdrop-filter:blur(18px) saturate(1.7);',
    'box-shadow:inset 0 1px 0 rgba(255,255,255,.20),0 14px 34px -8px rgba(12,6,40,.62),0 3px 10px rgba(12,6,40,.34);',
    'transition:transform .5s cubic-bezier(.34,1.56,.64,1),opacity .3s ease,height .35s cubic-bezier(.22,1,.36,1),padding .35s cubic-bezier(.22,1,.36,1),box-shadow .4s ease}',
    '.pill::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1.5px;background:conic-gradient(from 210deg,#a78bff,#7fd6ff,#ff9ad6,#f2c879,#a78bff);opacity:.5;',
    '-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);pointer-events:none;transition:opacity .4s}',
    '.pill:active{transform:translateX(-50%) scale(.95);transition-duration:.12s}',
    '.pill-icon{position:relative;display:grid;place-items:center;width:38px;height:38px;border-radius:50%;flex:none;color:#fff;',
    'background:linear-gradient(180deg,#b39cff 0%,#9572ff 55%,#7653f5 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 0 18px -2px rgba(157,127,255,.9)}',
    '.pill-label{position:relative;font-size:15.5px;font-weight:600;letter-spacing:-.005em}',
    '.pill-label b{font-weight:750}',
    '.pill-label .dot{opacity:.55;padding:0 2px}',
    '.pill-label .go{color:#d5c9ff}',
    '.pill-shine{position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none}',
    '.pill-shine::after{content:"";position:absolute;top:0;bottom:0;width:46%;left:-60%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.18),transparent);transform:skewX(-18deg)}',
    '.pill.in{animation:pill-in .62s cubic-bezier(.34,1.56,.64,1) both}',
    '@keyframes pill-in{from{opacity:0;transform:translateX(-50%) translateY(90px) scale(.86)}}',

    /* found: lit rim, breathing glow, pulse ring, a shine every few seconds */
    '.pill.found::before{opacity:1}',
    '.pill.found{animation:pill-in .62s cubic-bezier(.34,1.56,.64,1) both,breathe 2.6s ease-in-out .7s infinite}',
    '.pill.found .pill-icon::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:2px solid rgba(196,178,255,.75);animation:ring 2.6s cubic-bezier(.2,.7,.3,1) .7s infinite}',
    '.pill.found .pill-shine::after{animation:shine 3.4s ease-in-out 1.2s infinite}',
    '@keyframes breathe{0%,100%{box-shadow:inset 0 1px 0 rgba(255,255,255,.2),0 14px 34px -8px rgba(12,6,40,.62),0 0 0 0 rgba(157,127,255,0)}50%{box-shadow:inset 0 1px 0 rgba(255,255,255,.2),0 14px 34px -8px rgba(12,6,40,.62),0 0 34px 2px rgba(157,127,255,.55)}}',
    '@keyframes ring{0%{transform:scale(1);opacity:.9}70%,100%{transform:scale(1.9);opacity:0}}',
    '@keyframes shine{0%{left:-60%}38%,100%{left:130%}}',
    '.pill.video::before{opacity:.8}',
    /* quiet: smaller, no glow */
    '.pill.quiet{height:46px;padding:0 18px 0 6px;gap:9px}',
    '.pill.quiet .pill-icon{width:34px;height:34px;background:rgba(157,127,255,.22);color:#d5c9ff;box-shadow:inset 0 0 0 1px rgba(196,178,255,.28)}',
    '.pill.quiet .pill-label{font-size:14.5px}',
    '.pill.compact .pill-label{display:none}',
    '.pill.compact{padding:0 8px}',
    '.pill.quiet.compact{padding:0 6px}',
    '.pill.hide{opacity:0;transform:translateX(-50%) translateY(110px) scale(.9);pointer-events:none;animation:none}',

    /* scan layer: the page dims hard so what lights up stands out */
    '.scan{position:absolute;inset:0;overflow:hidden;opacity:0;visibility:hidden;transition:opacity .35s ease,visibility 0s linear .35s}',
    '.scanning .scan,.done .scan{opacity:1;visibility:visible;pointer-events:auto;transition:opacity .3s ease}',
    '.dim{position:absolute;inset:0;background:radial-gradient(130% 75% at 50% 100%,rgba(84,48,200,.42),transparent 70%),rgba(8,5,22,.6)}',
    '.grid{position:absolute;inset:0;opacity:.5;background-image:linear-gradient(rgba(196,178,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(196,178,255,.07) 1px,transparent 1px);background-size:26px 26px;',
    '-webkit-mask:radial-gradient(110% 80% at 50% 50%,#000 30%,transparent 80%);mask:radial-gradient(110% 80% at 50% 50%,#000 30%,transparent 80%)}',
    /* what the beam has crossed: the outer box slides down while the inner one slides up as much, so what is inside
       (a grid and a faint tint on every word) stays put and is uncovered by the beam */
    '.reveal{position:absolute;inset:0;overflow:hidden;transform:translateY(-100%);will-change:transform}',
    '.reveal-in{position:absolute;inset:0;transform:translateY(100%);will-change:transform;',
    'background-image:linear-gradient(rgba(196,178,255,.2) 1px,transparent 1px),linear-gradient(90deg,rgba(196,178,255,.2) 1px,transparent 1px),linear-gradient(rgba(157,127,255,.1),rgba(127,214,255,.06));background-size:26px 26px,26px 26px,100% 100%}',
    '.scanning .reveal,.done .reveal{animation:reveal ' + PASS + 'ms ' + EASE_CSS + ' ' + LEAD + 'ms both}',
    '.scanning .reveal-in,.done .reveal-in{animation:reveal-in ' + PASS + 'ms ' + EASE_CSS + ' ' + LEAD + 'ms both}',
    '@keyframes reveal{from{transform:translateY(-100%)}to{transform:none}}',
    '@keyframes reveal-in{from{transform:translateY(100%)}to{transform:none}}',
    '.touch{position:absolute;border-radius:4px;background:rgba(176,156,255,.2);box-shadow:inset 0 -2px 0 rgba(206,192,255,.7)}',
    /* the words, lit as they are read, and the boxes around the title, photo, ingredients and steps */
    '.marks,.words,.fly{position:absolute;inset:0;pointer-events:none}',
    '.lit{position:absolute;border-radius:5px;opacity:0;background:linear-gradient(180deg,rgba(240,234,255,.46),rgba(176,150,255,.36));',
    'box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.75),0 0 12px 1px rgba(167,139,255,.95),0 0 26px 2px rgba(127,214,255,.35)}',
    '.litline{position:absolute;opacity:0}',
    '.litline .lit{opacity:.9}',
    '.done .lit{box-shadow:0 0 0 1px #fff,0 0 16px 2px rgba(196,178,255,1),0 0 30px 4px rgba(127,214,255,.5)}',
    '.mark{position:absolute;border-radius:12px;opacity:0;background:rgba(157,127,255,.1);box-shadow:inset 0 0 0 2.5px rgba(232,224,255,1),0 0 0 1px rgba(157,127,255,.45),0 0 30px 0 rgba(157,127,255,.95);transition:box-shadow .3s ease,background .3s ease}',
    '.mark b{position:absolute;left:-2px;top:-26px;height:22px;padding:0 10px;border-radius:7px;font-size:11px;font-weight:800;letter-spacing:.14em;line-height:22px;text-transform:uppercase;white-space:nowrap;color:#160c36;',
    'background:linear-gradient(180deg,#f1ebff,#bfaaff);box-shadow:0 0 16px rgba(167,139,255,1),0 4px 10px -4px rgba(10,6,30,.6)}',
    '.mark.in b{top:7px;left:7px}',
    '.mark .glare{position:absolute;inset:0;border-radius:inherit;overflow:hidden}',
    '.mark .glare i{position:absolute;top:-30%;bottom:-30%;left:0;width:38%;opacity:0;transform:translateX(-140%) skewX(-18deg);background:linear-gradient(90deg,transparent,rgba(255,255,255,.6),rgba(196,178,255,.35),transparent)}',
    '.done .mark{background:rgba(157,127,255,.18);box-shadow:inset 0 0 0 2.5px #fff,0 0 0 1px rgba(196,178,255,.7),0 0 38px 3px rgba(157,127,255,1)}',
    '.bit{position:absolute;left:0;top:0;width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:50%;opacity:0;background:#fff;box-shadow:0 0 8px 2px rgba(196,178,255,1),0 0 20px 6px rgba(157,127,255,.7)}',
    /* the targeting frame that hops around the page, and the flash where it lands */
    '.reticle{position:absolute;inset:0;opacity:0}',
    '.reticle i{position:absolute;left:0;top:0;width:26px;height:26px;border:0 solid #fff;filter:drop-shadow(0 0 5px rgba(167,139,255,1)) drop-shadow(0 0 12px rgba(127,214,255,.75))}',
    '.reticle i:nth-child(1){border-top-width:3.5px;border-left-width:3.5px;border-top-left-radius:10px}',
    '.reticle i:nth-child(2){border-top-width:3.5px;border-right-width:3.5px;border-top-right-radius:10px}',
    '.reticle i:nth-child(3){border-bottom-width:3.5px;border-left-width:3.5px;border-bottom-left-radius:10px}',
    '.reticle i:nth-child(4){border-bottom-width:3.5px;border-right-width:3.5px;border-bottom-right-radius:10px}',
    '.hit{position:absolute;border-radius:12px;opacity:0;background:radial-gradient(closest-side,rgba(206,192,255,.3),rgba(157,127,255,.1) 70%,transparent);box-shadow:inset 0 0 0 2px rgba(255,255,255,.85),0 0 34px 6px rgba(157,127,255,.8)}',
    /* the beam: a bright line with a glow trailing above it, a glint running along it, sparks rising off it */
    '.sweep{position:absolute;left:0;right:0;top:0;height:100%;transform:translateY(-100%);will-change:transform;transition:opacity .35s ease}',
    '.scanning .sweep,.done .sweep{animation:pass ' + PASS + 'ms ' + EASE_CSS + ' ' + LEAD + 'ms 1 both}',
    '.scanning.waiting .sweep{animation:pass-again 1700ms ' + EASE_CSS + ' infinite both}',
    '.done .sweep{opacity:0}',
    '@keyframes pass{from{transform:translateY(-100%)}to{transform:none}}',
    '@keyframes pass-again{from{transform:translateY(-100%)}to{transform:none}}',
    '.beam-fade{position:absolute;inset:0;opacity:0}',
    '.scanning .beam-fade,.done .beam-fade{animation:beam-fade ' + PASS + 'ms linear ' + LEAD + 'ms 1 both}',
    '.scanning.waiting .beam-fade{animation:beam-fade-again 1700ms linear infinite both}',
    '@keyframes beam-fade{0%{opacity:0}4%{opacity:1}92%{opacity:1}100%{opacity:0}}',
    '@keyframes beam-fade-again{0%{opacity:0}6%{opacity:.85}90%{opacity:.85}100%{opacity:0}}',
    '.trail{position:absolute;left:0;right:0;bottom:0;height:36%;background:linear-gradient(to bottom,rgba(157,127,255,0),rgba(157,127,255,.18) 55%,rgba(206,192,255,.58));',
    '-webkit-mask:repeating-linear-gradient(to bottom,#000 0 2px,rgba(0,0,0,.5) 2px 4px);mask:repeating-linear-gradient(to bottom,#000 0 2px,rgba(0,0,0,.5) 2px 4px)}',
    '.beam{position:absolute;left:-4%;right:-4%;bottom:-3px;height:6px;border-radius:6px;background:linear-gradient(90deg,transparent,#d4c6ff 6%,#fff 24%,#fff 76%,#d4c6ff 94%,transparent);',
    'box-shadow:0 0 10px 2px #fff,0 0 24px 8px rgba(167,139,255,1),0 0 64px 22px rgba(127,214,255,.45),0 0 130px 50px rgba(157,127,255,.28)}',
    '.glint{position:absolute;left:0;bottom:-24px;width:200%;height:54px;transform:translateX(-50%);background:radial-gradient(80px 27px at 50% 50%,#fff,rgba(206,192,255,.65) 35%,transparent 70%)}',
    '.scanning .glint{animation:glint 1.1s ease-in-out infinite alternate}',
    '@keyframes glint{from{transform:translateX(-50%)}to{transform:none}}',
    '.sparks i{position:absolute;bottom:-3px;width:6px;height:6px;border-radius:50%;background:#fff;box-shadow:0 0 10px 3px rgba(196,178,255,1);opacity:0;animation:spark 1.05s ease-out infinite}',
    '.sparks i:nth-child(1){left:12%;animation-delay:.1s}.sparks i:nth-child(2){left:31%;animation-delay:.55s}.sparks i:nth-child(3){left:47%;animation-delay:.3s}',
    '.sparks i:nth-child(4){left:63%;animation-delay:.8s}.sparks i:nth-child(5){left:79%;animation-delay:.2s}.sparks i:nth-child(6){left:91%;animation-delay:.65s}',
    '@keyframes spark{0%{opacity:0;transform:translateY(0) scale(.4)}25%{opacity:1}100%{opacity:0;transform:translateY(-44px) scale(1)}}',
    '.corners i{position:absolute;width:30px;height:30px;border:0 solid #c4b2ff;filter:drop-shadow(0 0 6px rgba(157,127,255,.9));animation:corner 1.4s ease-in-out infinite alternate}',
    '.corners i:nth-child(1){top:14px;left:14px;border-top-width:3px;border-left-width:3px;border-top-left-radius:12px}',
    '.corners i:nth-child(2){top:14px;right:14px;border-top-width:3px;border-right-width:3px;border-top-right-radius:12px}',
    '.corners i:nth-child(3){bottom:14px;left:14px;border-bottom-width:3px;border-left-width:3px;border-bottom-left-radius:12px}',
    '.corners i:nth-child(4){bottom:14px;right:14px;border-bottom-width:3px;border-right-width:3px;border-bottom-right-radius:12px}',
    '@keyframes corner{from{opacity:.45;transform:scale(1)}to{opacity:1;transform:scale(.96)}}',
    '.flash{position:absolute;inset:0;opacity:0;background:radial-gradient(90% 60% at 50% 100%,rgba(196,178,255,.6),rgba(127,214,255,.2) 45%,transparent 75%)}',
    '.done .flash{animation:flash .9s ease-out .1s both}',
    '@keyframes flash{0%{opacity:0}30%{opacity:1}100%{opacity:0}}',

    /* panel */
    '.panel{position:absolute;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));max-width:460px;margin:0 auto;padding:16px 16px 14px;border-radius:26px;pointer-events:auto;',
    'background:linear-gradient(180deg,rgba(40,32,74,.86),rgba(17,14,32,.93));-webkit-backdrop-filter:blur(22px) saturate(1.7);backdrop-filter:blur(22px) saturate(1.7);',
    'box-shadow:inset 0 1px 0 rgba(255,255,255,.16),0 24px 60px -12px rgba(8,4,30,.75),0 0 0 1px rgba(196,178,255,.14);',
    'opacity:0;visibility:hidden;transform:translateY(26px) scale(.96);transition:opacity .28s ease,transform .45s cubic-bezier(.34,1.4,.64,1),visibility 0s linear .3s}',
    '.panel::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;background:conic-gradient(from 210deg,#a78bff,#7fd6ff,#ff9ad6,#f2c879,#a78bff);opacity:.55;',
    '-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);pointer-events:none}',
    '.scanning .panel,.done .panel,.fail .panel{opacity:1;visibility:visible;transform:none;transition:opacity .25s ease,transform .5s cubic-bezier(.34,1.4,.64,1)}',
    '.head{display:flex;align-items:center;gap:12px}',
    '.badge{position:relative;display:grid;place-items:center;width:44px;height:44px;border-radius:15px;flex:none;color:#fff;',
    'background:linear-gradient(180deg,#b39cff 0%,#9572ff 55%,#7653f5 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 0 22px -4px rgba(157,127,255,.95);transition:background .3s,box-shadow .3s,color .3s}',
    '.scanning .badge svg{animation:badge 1.6s ease-in-out infinite}',
    '@keyframes badge{0%,100%{transform:scale(1)}50%{transform:scale(.86)}}',
    '.done .badge{animation:pop .5s cubic-bezier(.34,1.56,.64,1)}',
    '.fail .badge{background:rgba(255,255,255,.08);color:#cfc6ef;box-shadow:inset 0 0 0 1px rgba(196,178,255,.18)}',
    '@keyframes pop{0%{transform:scale(.6)}100%{transform:scale(1)}}',
    '.htext{flex:1;min-width:0}',
    '.kicker{font-size:10.5px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:#bda9ff}',
    '.title{margin-top:2px;font-size:17px;font-weight:750;letter-spacing:-.01em;line-height:1.22;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.sub{margin-top:2px;font-size:13px;font-weight:550;color:#a59fc0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.close{display:grid;place-items:center;width:40px;height:40px;margin:-6px -6px 0 0;border-radius:50%;color:#a59fc0;flex:none;align-self:flex-start}',
    '.close:active{background:rgba(255,255,255,.08)}',
    '.done .close,.fail .close{visibility:hidden}',
    '.bar{margin-top:15px}',
    '.track{position:relative;height:8px;border-radius:999px;background:rgba(255,255,255,.08);box-shadow:inset 0 1px 2px rgba(0,0,0,.35);overflow:hidden}',
    '.fill{position:absolute;inset:0;border-radius:inherit;transform-origin:0 50%;transform:scaleX(0);transition:transform .16s linear;',
    'background:linear-gradient(90deg,#7653f5,#9d7fff 45%,#7fd6ff 80%,#ff9ad6);box-shadow:0 0 14px rgba(157,127,255,.85)}',
    '.fill::after{content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 35%,rgba(255,255,255,.55) 50%,transparent 65%);background-size:220% 100%;animation:fill-sheen 1.3s linear infinite}',
    '@keyframes fill-sheen{from{background-position:130% 0}to{background-position:-30% 0}}',
    '.meta{display:flex;justify-content:space-between;gap:10px;margin-top:8px;font-size:13px;font-weight:600;color:#cfc6ef}',
    '.pct{font-variant-numeric:tabular-nums;color:#a59fc0}',
    '.fail .bar{display:none}',
    '.items{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:13px}',
    '.item{display:flex;align-items:center;gap:8px;height:38px;padding:0 12px 0 8px;border-radius:13px;background:rgba(255,255,255,.045);box-shadow:inset 0 0 0 1px rgba(196,178,255,.09);',
    'font-size:14px;font-weight:650;color:#8f88ad;transition:background .3s,color .3s,box-shadow .3s}',
    '.tick{display:grid;place-items:center;width:22px;height:22px;border-radius:50%;flex:none;box-shadow:inset 0 0 0 1.5px rgba(196,178,255,.28);color:transparent}',
    '.item .count{margin-left:auto;font-variant-numeric:tabular-nums;font-weight:750;color:#e6dfff}',
    '.item.ok{color:#f1edff;background:linear-gradient(180deg,rgba(157,127,255,.20),rgba(157,127,255,.09));box-shadow:inset 0 0 0 1px rgba(157,127,255,.42),0 0 18px -8px rgba(157,127,255,.9)}',
    '.item.ok .tick{background:#9d7fff;color:#140b30;box-shadow:0 0 12px -1px rgba(157,127,255,.95);animation:pop .45s cubic-bezier(.34,1.56,.64,1)}',
    '.item.ok .tick path{stroke-dasharray:1;stroke-dashoffset:1;animation:draw .35s .08s ease-out forwards}',
    '@keyframes draw{to{stroke-dashoffset:0}}',
    '.item.miss{color:#d9c48f;background:rgba(242,200,121,.08);box-shadow:inset 0 0 0 1px rgba(242,200,121,.22)}',
    '.item.miss .tick{color:#f2c879;box-shadow:inset 0 0 0 1.5px rgba(242,200,121,.45)}',
    '.item.wait .tick{animation:wait 1.2s ease-in-out infinite}',
    '@keyframes wait{0%,100%{opacity:.5}50%{opacity:1}}',
    '.fail .items{display:none}',
    '.msg{display:none;margin-top:12px;font-size:14.5px;font-weight:500;line-height:1.5;color:#cfc6ef}',
    '.fail .msg{display:block}',
    '.actions{display:none;gap:8px;margin-top:14px}',
    '.fail .actions{display:grid}',
    '.fail .actions.two{grid-template-columns:1fr 1fr}',
    '.btn{display:flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:0 18px;border-radius:999px;font-size:15px;font-weight:700;white-space:nowrap}',
    '.btn:active{transform:scale(.97)}',
    '.btn.primary{color:#140b30;background:linear-gradient(180deg,#b39cff 0%,#9572ff 55%,#8562fb 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 10px 26px -10px rgba(157,127,255,.95)}',
    '.btn.soft{color:#f1edff;background:rgba(255,255,255,.07);box-shadow:inset 0 1px 0 rgba(255,255,255,.1),inset 0 0 0 1px rgba(196,178,255,.2)}',
    '.btn.soft svg{color:#c4b2ff}',
    '.done .title{animation:title-in .45s cubic-bezier(.22,1,.36,1)}',
    '@keyframes title-in{from{opacity:0;transform:translateY(6px)}}',

    MOTION === 'full'
      ? ''
      : '@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:1ms!important;animation-iteration-count:1!important;animation-delay:0s!important;transition-duration:1ms!important}' +
        '.sweep,.glint,.reticle{display:none}.reveal,.reveal-in{animation:none!important;transform:none!important}}',
    '@media (min-width:600px){.panel{left:50%;right:auto;width:460px;margin-left:-230px}}',
  ].join('\n')

  /* --------------------------------------------------------------- the tree */

  var host = document.createElement('igloo-import')
  var HOST_STYLE = {
    all: 'initial',
    position: 'fixed',
    top: '0',
    left: '0',
    width: '100%',
    height: '100%',
    'z-index': '2147483647',
    display: 'block',
    visibility: 'visible',
    opacity: '1',
    transform: 'none',
    filter: 'none',
    'pointer-events': 'none',
    contain: 'strict',
  }
  for (var k in HOST_STYLE) host.style.setProperty(k, HOST_STYLE[k], 'important')

  var root = host.attachShadow({ mode: 'closed' })
  var sheetDone = false
  try {
    if ('adoptedStyleSheets' in root && typeof CSSStyleSheet === 'function') {
      var sheet = new CSSStyleSheet()
      sheet.replaceSync(CSS)
      root.adoptedStyleSheets = [sheet]
      sheetDone = true
    }
  } catch (e) {
    sheetDone = false
  }
  if (!sheetDone) root.appendChild(h('style', null, [CSS]))

  var pillIcon = h('span', 'pill-icon')
  var pillLabel = h('span', 'pill-label')
  var pill = h('button', 'pill hide', [h('span', 'pill-shine'), pillIcon, pillLabel])
  pill.type = 'button'

  var sparks = h('div', 'sparks', [h('i'), h('i'), h('i'), h('i'), h('i'), h('i')])
  var marks = h('div', 'marks')
  var words = h('div', 'words')
  var reticle = h('div', 'reticle', [h('i'), h('i'), h('i'), h('i')])
  var revealIn = h('div', 'reveal-in')
  var reveal = h('div', 'reveal', [revealIn])
  var sweep = h('div', 'sweep', [h('div', 'beam-fade', [h('div', 'trail'), h('div', 'beam', [h('div', 'glint')]), sparks])])
  var scan = h('div', 'scan', [
    h('div', 'dim'),
    h('div', 'grid'),
    reveal,
    marks,
    words,
    reticle,
    sweep,
    h('div', 'corners', [h('i'), h('i'), h('i'), h('i')]),
    h('div', 'flash'),
  ])
  var fly = h('div', 'fly')

  var badge = h('span', 'badge')
  var title = h('div', 'title')
  var sub = h('div', 'sub')
  var closeBtn = h('button', 'close')
  closeBtn.type = 'button'
  closeBtn.setAttribute('aria-label', 'Stop')
  closeBtn.appendChild(icon('x', 20, 2.4))
  var fill = h('div', 'fill')
  var stage = h('span', 'stage')
  var pct = h('span', 'pct')
  var itemsBox = h('div', 'items')
  var msg = h('p', 'msg')
  var keepBtn = h('button', 'btn primary', ['Keep browsing'])
  keepBtn.type = 'button'
  var aiBtn = h('button', 'btn soft', [icon('sparkles', 18, 2.2), 'Read it with AI'])
  aiBtn.type = 'button'
  var actions = h('div', 'actions', [keepBtn, aiBtn])
  var panel = h('div', 'panel', [
    h('div', 'head', [badge, h('div', 'htext', [h('div', 'kicker', ['Igloo Eats']), title, sub]), closeBtn]),
    h('div', 'bar', [h('div', 'track', [fill]), h('div', 'meta', [stage, pct])]),
    itemsBox,
    msg,
    actions,
  ])
  panel.setAttribute('role', 'status')
  panel.setAttribute('aria-live', 'polite')

  var ui = h('div', 'ui', [scan, panel, fly, pill])
  root.appendChild(ui)

  var SLOTS = [
    { id: 'title', name: 'Title' },
    { id: 'photo', name: 'Photo' },
    { id: 'ingredients', name: 'Ingredients' },
    { id: 'steps', name: 'Steps' },
  ]
  var slotEls = {}
  for (var si = 0; si < SLOTS.length; si++) {
    var tick = h('span', 'tick')
    var label = h('span', 'ilabel', [SLOTS[si].name])
    var count = h('span', 'count')
    var row = h('div', 'item', [tick, label, count])
    slotEls[SLOTS[si].id] = { row: row, tick: tick, label: label, count: count, state: '' }
    itemsBox.appendChild(row)
  }

  function mount() {
    if (!host.isConnected) {
      try {
        document.documentElement.appendChild(host)
      } catch (e) {
        /* ignore */
      }
    }
  }
  mount()

  /* ------------------------------------------------------------- detection */

  function isSearchPage() {
    var hn = location.hostname
    var path = location.pathname
    if (/(^|\.)google\.[a-z.]+$/.test(hn) && (path === '/' || path.indexOf('/search') === 0 || path.indexOf('/webhp') === 0)) return true
    if (/(^|\.)(bing\.com|duckduckgo\.com|search\.yahoo\.com|search\.brave\.com|ecosia\.org)$/.test(hn)) return true
    return false
  }

  function isVideoPage() {
    var hn = location.hostname
    var path = location.pathname
    if (/(^|\.)tiktok\.com$/.test(hn)) return /\/video\/|^\/t\//.test(path) || /^vm\.|^vt\./.test(hn)
    if (/(^|\.)instagram\.com$/.test(hn)) return /^\/(p|reel|reels|tv)\//.test(path)
    if (/(^|\.)youtube\.com$/.test(hn)) return path === '/watch' || path.indexOf('/shorts/') === 0
    return hn === 'youtu.be'
  }

  function isRecipeType(t) {
    if (typeof t === 'string') return /(^|[/:])Recipe$/i.test(t)
    if (Array.isArray(t)) for (var i = 0; i < t.length; i++) if (isRecipeType(t[i])) return true
    return false
  }

  function walk(node, depth) {
    if (!node || typeof node !== 'object' || depth > 6) return false
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) if (walk(node[i], depth + 1)) return true
      return false
    }
    if (isRecipeType(node['@type'])) return true
    var keys = ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart']
    for (var k2 = 0; k2 < keys.length; k2++) if (walk(node[keys[k2]], depth + 1)) return true
    return false
  }

  function hasRecipeData() {
    var scripts = document.querySelectorAll('script[type]')
    for (var i = 0; i < scripts.length; i++) {
      var type = (scripts[i].getAttribute('type') || '').toLowerCase()
      if (type.indexOf('ld+json') === -1) continue
      var raw = scripts[i].textContent || ''
      if (raw.indexOf('Recipe') === -1) continue
      try {
        if (walk(JSON.parse(raw), 0)) return true
      } catch (e) {
        if (/"@type"\s*:\s*\[?[^\]}]*"(?:schema:)?Recipe"/.test(raw)) return true
      }
    }
    var scopes = document.querySelectorAll('[itemtype]')
    for (var j = 0; j < scopes.length; j++) if (/schema\.org\/Recipe\b/i.test(scopes[j].getAttribute('itemtype') || '')) return true
    return false
  }

  var kind = ''
  function setPill(next) {
    if (next === kind) return
    var first = kind === '' || kind === 'hidden'
    kind = next
    pill.className = 'pill ' + next + (first && next !== 'hidden' ? ' in' : '') + (compact ? ' compact' : '')
    if (next === 'hidden') {
      pill.className = 'pill hide'
      return
    }
    while (pillLabel.firstChild) pillLabel.removeChild(pillLabel.firstChild)
    if (next === 'found') {
      setIcon(pillIcon, 'sparkles', 20, 2.2)
      pillLabel.appendChild(h('b', null, ['Recipe found']))
      pillLabel.appendChild(h('span', 'dot', [' · ']))
      pillLabel.appendChild(h('span', 'go', ['Import']))
      pill.setAttribute('aria-label', 'Recipe found. Import it into Igloo Eats')
    } else if (next === 'video') {
      setIcon(pillIcon, 'play', 20, 2.2)
      pillLabel.appendChild(h('b', null, ['Video recipe']))
      pillLabel.appendChild(h('span', 'dot', [' · ']))
      pillLabel.appendChild(h('span', 'go', ['Import']))
      pill.setAttribute('aria-label', 'Import this video recipe into Igloo Eats')
    } else {
      setIcon(pillIcon, 'scan', 19, 2.3)
      pillLabel.appendChild(h('b', null, ['Import recipe']))
      pill.setAttribute('aria-label', 'Import a recipe from this page into Igloo Eats')
    }
  }

  function check() {
    mount()
    if (state !== 'idle') return
    if (!/^https?:$/.test(location.protocol) || isSearchPage()) return setPill('hidden')
    if (isVideoPage()) return setPill('video')
    setPill(hasRecipeData() ? 'found' : 'quiet')
  }

  /* compact while scrolling down, full again when scrolling up or resting at the top */
  var compact = false
  var lastY = window.scrollY || 0
  window.addEventListener(
    'scroll',
    function () {
      var y = window.scrollY || 0
      var next = compact
      if (y < 80) next = false
      else if (y - lastY > 14) next = true
      else if (lastY - y > 10) next = false
      if (Math.abs(y - lastY) > 10 || y < 80) lastY = y
      if (next !== compact && state === 'idle' && kind !== 'hidden') {
        compact = next
        pill.classList.toggle('compact', compact)
        pill.classList.remove('in')
      }
    },
    { passive: true },
  )

  /* ------------------------------------------------------------ the reading */

  var TITLE_SEL = '.wprm-recipe-name,.tasty-recipes-title,.mv-create-title,h1'
  var ING_SEL =
    '[itemprop="recipeIngredient"],[itemprop="ingredients"],.wprm-recipe-ingredient,.tasty-recipes-ingredients li,.mv-create-ingredients li,' +
    '.recipe-ingredients li,.ingredients li,li.ingredient,li[class*="ingredient"]'
  var STEP_SEL =
    '[itemprop="recipeInstructions"] li,.wprm-recipe-instruction,.tasty-recipes-instructions li,.mv-create-instructions li,' +
    '.recipe-instructions li,.instructions li,.directions li,li.instruction,li[class*="instruction"],li[class*="direction"]'
  var TEXT_SEL = 'h1,h2,h3,h4,h5,p,li,dt,dd,figcaption,blockquote,td,th,label'
  var SKIP_SEL = 'nav,footer,aside,[role="navigation"],[role="contentinfo"],[aria-hidden="true"]'
  var LABELS = { title: 'Reading the title', photo: 'Looking at the photo', ingredients: 'Reading the ingredients', steps: 'Reading the steps' }

  function onScreen(el, W, H) {
    var r = el.getBoundingClientRect()
    if (r.width < 6 || r.height < 6 || r.bottom <= 0 || r.top >= H || r.right <= 0 || r.left >= W) return null
    return r
  }

  /** What is on screen of the first 40 matches, as one box, or null. */
  function onScreenAll(sel, W, H) {
    var list = document.querySelectorAll(sel)
    var box = null
    for (var i = 0, n = 0; i < list.length && n < 40; i++) {
      var r = onScreen(list[i], W, H)
      if (!r) continue
      n++
      box = box ? union(box, r) : { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }
    return box
  }

  function union(a, b) {
    return { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }
  }

  function biggestPhoto(W, H) {
    var best = null
    var bestArea = 0
    var imgs = document.images
    for (var i = 0; i < imgs.length && i < 400; i++) {
      var r = onScreen(imgs[i], W, H)
      if (!r || r.width < W * 0.4 || r.height < 90) continue
      var area = (Math.min(r.right, W) - Math.max(r.left, 0)) * (Math.min(r.bottom, H) - Math.max(r.top, 0))
      if (area > bestArea) {
        bestArea = area
        best = r
      }
    }
    return best
  }

  /** The line a word sits on: words at the same height, close together, share one. */
  function lineOf(lines, r) {
    for (var i = lines.length - 1; i >= 0 && i >= lines.length - 24; i--) {
      var l = lines[i]
      if (Math.abs(l.top - r.top) < 5 && Math.abs(l.bottom - r.bottom) < 5 && r.left <= l.right + 48 && r.right >= l.left - 48) {
        l.left = Math.min(l.left, r.left)
        l.right = Math.max(l.right, r.right)
        return i
      }
    }
    lines.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
    return lines.length - 1
  }

  /**
   * What is on screen above the panel: the recipe's parts (title, photo, ingredients, steps), and every word, each
   * with its line and its block of text (a paragraph, a list item, a heading).
   */
  function survey(W, H) {
    var parts = []
    var heads = document.querySelectorAll(TITLE_SEL)
    var title = null
    for (var t = 0; t < heads.length && t < 30 && !title; t++) title = onScreen(heads[t], W, H)
    if (title) parts.push({ id: 'title', name: 'Title', r: title })
    var photo = biggestPhoto(W, H)
    if (photo) parts.push({ id: 'photo', name: 'Photo', r: photo })
    var ing = onScreenAll(ING_SEL, W, H)
    if (ing) parts.push({ id: 'ingredients', name: 'Ingredients', r: ing })
    var steps = onScreenAll(STEP_SEL, W, H)
    if (steps) parts.push({ id: 'steps', name: 'Steps', r: steps })

    var words = []
    var lines = []
    var blocks = []
    var seen = typeof Set === 'function' ? new Set() : null
    var els = document.querySelectorAll(TEXT_SEL)
    var range = document.createRange()
    var re = /\S+/g
    var budget = 3000 // words measured, on screen or not
    for (var i = 0; i < els.length && i < 1500 && words.length < MAX_WORDS && budget > 0; i++) {
      var el = els[i]
      if (!onScreen(el, W, H) || (el.closest && el.closest(SKIP_SEL))) continue
      var block = null
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      var node
      var below = false
      while (!below && (node = walker.nextNode()) && words.length < MAX_WORDS && budget > 0) {
        if (seen) {
          if (seen.has(node)) continue
          seen.add(node)
        }
        var str = node.nodeValue || ''
        if (!/\S/.test(str)) continue
        re.lastIndex = 0
        var m
        while ((m = re.exec(str)) && words.length < MAX_WORDS && budget-- > 0) {
          range.setStart(node, m.index)
          range.setEnd(node, m.index + m[0].length)
          var r = range.getClientRects()[0]
          if (!r) continue
          if (r.top >= H) {
            below = true // the rest of this block is under the panel or off screen
            break
          }
          if (r.width < 3 || r.height < 6 || r.height > 70 || r.bottom <= 0 || r.right <= 0 || r.left >= W) continue
          if (!block) {
            block = { words: [] }
            blocks.push(block)
          }
          block.words.push(words.length)
          words.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, line: lineOf(lines, r), solo: false })
        }
      }
    }
    return { parts: parts, words: words, lines: lines, blocks: blocks }
  }

  /**
   * Where the frame lands, in order: every part of the recipe on screen, then the biggest blocks of text, up to
   * MAX_HOPS, each next stop far from the last so it hops all over the page.
   */
  function planHops(found) {
    var words = found.words
    var cands = []
    var partBoxes = []
    for (var p = 0; p < found.parts.length; p++) {
      var part = found.parts[p]
      var box = { left: part.r.left, top: part.r.top, right: part.r.right, bottom: part.r.bottom }
      var inside = []
      for (var w = 0; w < words.length; w++) {
        var cx = (words[w].left + words[w].right) / 2
        var cy = (words[w].top + words[w].bottom) / 2
        if (cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom) inside.push(w)
      }
      partBoxes.push(box)
      cands.push({ box: box, words: inside, part: part, size: 1e6 })
    }
    for (var b = 0; b < found.blocks.length; b++) {
      var ids = found.blocks[b].words
      if (ids.length < 2) continue
      var bb = null
      for (var k = 0; k < ids.length; k++) bb = bb ? union(bb, words[ids[k]]) : { left: words[ids[k]].left, top: words[ids[k]].top, right: words[ids[k]].right, bottom: words[ids[k]].bottom }
      var mx = (bb.left + bb.right) / 2
      var my = (bb.top + bb.bottom) / 2
      var inPart = null
      for (var q = 0; q < partBoxes.length; q++) {
        var pb = partBoxes[q]
        if (mx >= pb.left && mx <= pb.right && my >= pb.top && my <= pb.bottom) inPart = found.parts[q]
      }
      // A line of the ingredients or a step is a stop of its own when there is room; a title is read as a whole.
      if (!inPart) {
        if (ids.length >= 3) cands.push({ box: bb, words: ids, part: null, size: ids.length })
      } else if (inPart.id === 'ingredients' || inPart.id === 'steps') {
        cands.push({ box: bb, words: ids, part: null, size: ids.length / 100 + Math.random() / 1000 })
      }
    }
    cands.sort(function (x, y) {
      return y.size - x.size
    })
    var rest = cands.slice(0, MAX_HOPS)
    if (!rest.length) return []
    // Words read at a stop of their own are left out of the part around them.
    var own = {}
    for (var o = 0; o < rest.length; o++) if (!rest[o].part) for (var u = 0; u < rest[o].words.length; u++) own[rest[o].words[u]] = true
    for (var v = 0; v < rest.length; v++) {
      if (rest[v].part)
        rest[v].words = rest[v].words.filter(function (id) {
          return !own[id]
        })
    }
    // Start at the title if there is one (else the top-most), then keep jumping far.
    var first = 0
    for (var f = 0; f < rest.length; f++) {
      if (rest[f].part && rest[f].part.id === 'title') {
        first = f
        break
      }
      if (rest[f].box.top < rest[first].box.top) first = f
    }
    var order = [rest.splice(first, 1)[0]]
    while (rest.length) {
      var cur = order[order.length - 1].box
      var cxp = (cur.left + cur.right) / 2
      var cyp = (cur.top + cur.bottom) / 2
      var best = 0
      var bestScore = -1
      for (var j = 0; j < rest.length; j++) {
        var c = rest[j].box
        var score = Math.abs((c.top + c.bottom) / 2 - cyp) + 0.5 * Math.abs((c.left + c.right) / 2 - cxp) + Math.random() * 160
        if (score > bestScore) {
          bestScore = score
          best = j
        }
      }
      order.push(rest.splice(best, 1)[0])
    }
    return order
  }

  function clearMarks() {
    while (marks.firstChild) marks.removeChild(marks.firstChild)
    while (words.firstChild) words.removeChild(words.firstChild)
    while (revealIn.firstChild) revealIn.removeChild(revealIn.firstChild)
    while (fly.firstChild) fly.removeChild(fly.firstChild)
    reticle.style.opacity = '0'
    cues = []
  }

  function place(el, left, top, width, height) {
    el.style.left = left.toFixed(1) + 'px'
    el.style.top = top.toFixed(1) + 'px'
    el.style.width = Math.max(0, width).toFixed(1) + 'px'
    el.style.height = Math.max(0, height).toFixed(1) + 'px'
  }

  /** The middle of `el` in the overlay, from layout (so the panel's entrance transform doesn't move it). */
  function spot(el) {
    var x = el.offsetWidth / 2
    var y = el.offsetHeight / 2
    for (var n = el; n && n !== ui; n = n.offsetParent) {
      x += n.offsetLeft
      y += n.offsetTop
    }
    return { x: x, y: y }
  }

  /** A few sparks lift off a part that was just read and fly into its slot in the panel. */
  function launchBits(id, box, floor, at) {
    var slot = slotEls[id]
    if (!slot) return
    var to = spot(slot.tick)
    var low = Math.min(box.bottom, floor - 10)
    if (low <= box.top) return
    for (var i = 0; i < 6; i++) {
      var x0 = box.left + (box.right - box.left) * (0.12 + 0.76 * Math.random())
      var y0 = box.top + (low - box.top) * (0.15 + 0.7 * Math.random())
      var xm = (x0 + to.x) / 2 + (Math.random() - 0.5) * 100
      var ym = Math.min(y0, to.y) - 24 - Math.random() * 50
      var bit = h('i', 'bit')
      fly.appendChild(bit)
      bit.animate(
        [
          { transform: 'translate(' + x0 + 'px,' + y0 + 'px) scale(.3)', opacity: 0 },
          { transform: 'translate(' + x0 + 'px,' + (y0 - 14) + 'px) scale(1.1)', opacity: 1, offset: 0.14 },
          { transform: 'translate(' + xm + 'px,' + ym + 'px) scale(.9)', opacity: 1, offset: 0.55 },
          { transform: 'translate(' + to.x + 'px,' + to.y + 'px) scale(.35)', opacity: 0 },
        ],
        { duration: 820, delay: at + i * 60, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'both' },
      )
    }
  }

  function litWord(w) {
    var el = h('i', 'lit')
    place(el, w.left - 2.5, w.top - 1, w.right - w.left + 5, w.bottom - w.top + 2)
    return el
  }

  /** What the panel says while the frame reads: [{ at, label }] in ms from the tap. */
  var cues = []

  /**
   * Lays out the whole reading, each piece timed from the tap: the tint the beam uncovers, the frame's hops, the
   * words it reads, the parts it boxes, the closing ripple. Everything runs as compositor animations set up here
   * at once, so it keeps going while the page is being copied (which can stall the page for a moment).
   * Returns how long the reading takes (ms from the tap).
   */
  function plotMarks() {
    clearMarks()
    var W = ui.clientWidth || window.innerWidth
    var H = ui.clientHeight || window.innerHeight
    var floor = Math.min(H, panel.offsetTop > 40 ? panel.offsetTop : H)
    // The beam stops just under the panel's top edge: below that it would only be seen through the glass.
    var track = Math.min(H, floor + 18)
    sweep.style.height = track + 'px'
    reveal.style.bottom = 'auto'
    reveal.style.height = track + 'px'
    var plain = LEAD + PASS
    if (typeof marks.animate !== 'function') return plain
    try {
      return reduceMotion ? plotStill(W, floor) : plotMoving(W, H, floor)
    } catch (e) {
      clearMarks()
      return plain
    }
  }

  function plotMoving(W, H, floor) {
    var found = survey(W, floor)
    var all = found.words
    for (var t = 0; t < all.length; t++) {
      var touch = h('i', 'touch')
      place(touch, all[t].left - 1.5, all[t].top, all[t].right - all[t].left + 3, all[t].bottom - all[t].top)
      revealIn.appendChild(touch)
    }

    var hops = planHops(found)
    var solo = 0
    var lands = []
    var last = { x: W / 2, y: floor / 2 }
    for (var k = 0; k < hops.length; k++) {
      var hop = hops[k]
      var land = LEAD + HOP0 + k * HOP
      lands.push(land)
      var bx = {
        left: Math.max(5, hop.box.left - 7),
        top: Math.max(5, hop.box.top - 6),
        right: Math.min(W - 5, hop.box.right + 7),
        bottom: Math.min(floor - 4, hop.box.bottom + 6),
      }
      if (bx.bottom - bx.top < 14) bx.bottom = bx.top + 14
      hop.frame = bx
      last = { x: (bx.left + bx.right) / 2, y: (bx.top + bx.bottom) / 2 }

      // the flash where it lands
      var hit = h('div', 'hit')
      place(hit, bx.left, bx.top, bx.right - bx.left, bx.bottom - bx.top)
      marks.appendChild(hit)
      hit.animate(
        [
          { opacity: 0, transform: 'scale(1.1)' },
          { opacity: 1, transform: 'scale(1)', offset: 0.28 },
          { opacity: 0, transform: 'scale(1)' },
        ],
        { duration: 560, delay: land, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'both' },
      )

      // a part of the recipe: boxed, labelled, glinting, and its sparks fly to the panel
      if (hop.part) {
        var mark = h('div', 'mark' + (bx.top < 34 ? ' in' : ''), [h('div', 'glare', [h('i')]), h('b', null, [hop.part.name])])
        place(mark, bx.left, bx.top, bx.right - bx.left, bx.bottom - bx.top)
        marks.appendChild(mark)
        mark.animate(
          [
            { opacity: 0, transform: 'scale(1.06)' },
            { opacity: 1, transform: 'scale(.985)', offset: 0.6 },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 460, delay: land + 40, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'both' },
        )
        mark.firstChild.firstChild.animate(
          [
            { opacity: 1, transform: 'translateX(-140%) skewX(-18deg)' },
            { opacity: 1, transform: 'translateX(300%) skewX(-18deg)' },
          ],
          { duration: 650, delay: land + 120, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' },
        )
        launchBits(hop.part.id, bx, floor, land + 220)
      }
      cues.push({ at: land, label: hop.part ? LABELS[hop.part.id] : 'Reading the page' })

      // its words, one after another
      var ids = hop.words
      var n = Math.min(ids.length, 44, MAX_SOLO - solo)
      var stagger = n ? Math.max(8, Math.min(30, 300 / n)) : 0
      for (var j = 0; j < n; j++) {
        var w = all[ids[j]]
        if (w.solo) continue
        w.solo = true
        solo++
        var lit = litWord(w)
        words.appendChild(lit)
        lit.animate(
          [
            { opacity: 0, transform: 'scale(1.5,1.9)' },
            { opacity: 1, transform: 'scale(1)', offset: 0.42 },
            { opacity: 0.9, transform: 'none' },
          ],
          { duration: 360, delay: land + 50 + j * stagger, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'both' },
        )
      }
    }
    moveReticle(hops, lands)

    // The closing ripple: every word not read yet lights up, line by line, outward from the last landing.
    var finale = hops.length ? lands[lands.length - 1] + HOP * 0.75 : LEAD + PASS * 0.8
    cues.push({ at: finale, label: 'Checking every word' })
    var groups = {}
    for (var i = 0; i < all.length; i++) {
      if (all[i].solo) continue
      var g = groups[all[i].line] || (groups[all[i].line] = [])
      g.push(all[i])
    }
    var latest = finale
    for (var key in groups) {
      var ws = groups[key]
      var lb = null
      for (var m = 0; m < ws.length; m++) lb = lb ? union(lb, ws[m]) : { left: ws[m].left, top: ws[m].top, right: ws[m].right, bottom: ws[m].bottom }
      var line = h('div', 'litline')
      place(line, lb.left, lb.top, lb.right - lb.left, lb.bottom - lb.top)
      for (var z = 0; z < ws.length; z++) {
        var wl = h('i', 'lit')
        place(wl, ws[z].left - lb.left - 2.5, ws[z].top - lb.top - 1, ws[z].right - ws[z].left + 5, ws[z].bottom - ws[z].top + 2)
        line.appendChild(wl)
      }
      words.appendChild(line)
      var dx = (lb.left + lb.right) / 2 - last.x
      var dy = (lb.top + lb.bottom) / 2 - last.y
      var delay = finale + Math.min(480, Math.sqrt(dx * dx + dy * dy) * 0.55)
      latest = Math.max(latest, delay)
      line.animate(
        [
          { opacity: 0, transform: 'scale(1.06,1.7)' },
          { opacity: 1, transform: 'none', offset: 0.45 },
          { opacity: 0.92, transform: 'none' },
        ],
        { duration: 380, delay: delay, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'both' },
      )
    }
    return Math.max(LEAD + PASS, latest + 260)
  }

  /** The frame's four corners glide from landing to landing, overshooting a little and closing in on each. */
  function moveReticle(hops, lands) {
    if (!hops.length) return
    var end = lands[lands.length - 1] + HOP * 0.75
    var total = end + 220
    var S = 26
    function at(ms) {
      return Math.max(0, Math.min(1, ms / total))
    }
    var corners = reticle.children
    for (var c = 0; c < 4; c++) {
      var frames = []
      var prev = null
      for (var k = 0; k < hops.length; k++) {
        var b = hops[k].frame
        var pos = cornerAt(c, b, 0, S)
        var wide = cornerAt(c, b, 12, S)
        if (k === 0) frames.push({ offset: 0, transform: wide })
        else frames.push({ offset: at(lands[k] - 150), transform: prev, easing: 'cubic-bezier(.5,0,.2,1)' })
        frames.push({ offset: at(lands[k]), transform: wide, easing: 'cubic-bezier(.2,.9,.3,1)' })
        frames.push({ offset: at(lands[k] + 110), transform: pos })
        prev = pos
      }
      frames.push({ offset: 1, transform: prev })
      corners[c].animate(frames, { duration: total, fill: 'both' })
    }
    reticle.style.opacity = ''
    reticle.animate(
      [
        { opacity: 0, offset: 0 },
        { opacity: 0, offset: at(lands[0] - 60) },
        { opacity: 1, offset: at(lands[0] + 60) },
        { opacity: 1, offset: at(end) },
        { opacity: 0, offset: 1 },
      ],
      { duration: total, fill: 'both' },
    )
  }

  function cornerAt(c, b, grow, S) {
    var x = c === 0 || c === 2 ? b.left - grow : b.right + grow - S
    var y = c === 0 || c === 1 ? b.top - grow : b.bottom + grow - S
    return 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)'
  }

  /** Reduced motion: no beam and no frame; the parts and the words fade in, top to bottom. */
  function plotStill(W, floor) {
    var found = survey(W, floor)
    var span = 900
    function when(y) {
      return LEAD + Math.max(0, Math.min(1, y / floor)) * span
    }
    for (var p = 0; p < found.parts.length; p++) {
      var r = found.parts[p].r
      var bx = { left: Math.max(5, r.left - 7), top: Math.max(5, r.top - 6), right: Math.min(W - 5, r.right + 7), bottom: Math.min(floor - 4, r.bottom + 6) }
      if (bx.bottom - bx.top < 14) continue
      var mark = h('div', 'mark' + (bx.top < 34 ? ' in' : ''), [h('b', null, [found.parts[p].name])])
      place(mark, bx.left, bx.top, bx.right - bx.left, bx.bottom - bx.top)
      marks.appendChild(mark)
      mark.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: when(bx.top), fill: 'both' })
    }
    var groups = {}
    for (var i = 0; i < found.words.length; i++) {
      var w = found.words[i]
      ;(groups[w.line] || (groups[w.line] = [])).push(w)
    }
    for (var key in groups) {
      var ws = groups[key]
      var line = h('div', 'litline')
      var top = ws[0].top
      for (var z = 0; z < ws.length; z++) {
        var wl = h('i', 'lit')
        place(wl, ws[z].left - 2.5, ws[z].top - 1, ws[z].right - ws[z].left + 5, ws[z].bottom - ws[z].top + 2)
        line.appendChild(wl)
      }
      line.style.left = '0'
      line.style.top = '0'
      words.appendChild(line)
      line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: when(top), fill: 'both' })
    }
    cues.push({ at: LEAD, label: 'Reading every word' })
    return LEAD + span + 300
  }

  /* ------------------------------------------------------------------ scan */

  var state = 'idle' // idle | scanning | done | fail
  var watchdog = 0
  var finishTimer = 0
  /** the reading: when it starts (the tap), and when its last word has lit up */
  var passStart = 0
  var passEnd = 0
  var waitTimer = 0
  /** the app's latest progress, shown no further along than the reading */
  var latest = { value: 0, label: '' }
  var paceTimer = 0
  /** a 'done' that came before the pass reached the bottom */
  var held = null
  var holdTimer = 0

  function setState(next) {
    state = next
    ui.className = 'ui ' + next
    if (next !== 'scanning') {
      clearInterval(paceTimer)
      clearTimeout(holdTimer)
      clearTimeout(waitTimer)
      held = null
    }
    if (next === 'idle') clearMarks()
    if (next === 'fail') {
      while (fly.firstChild) fly.removeChild(fly.firstChild)
      // once the scan layer has faded out
      setTimeout(function () {
        if (state === 'fail') clearMarks()
      }, 450)
    }
    if (next === 'idle') {
      kind = ''
      check()
    } else {
      pill.className = 'pill hide'
    }
  }

  /**
   * The bar follows the app, but while the reading is under way it never runs ahead of it, and once the app is done
   * the label says what the frame is reading.
   */
  function showProgress() {
    var v = latest.value
    var label = latest.label
    var now = Date.now()
    if (now < passEnd) {
      var t = Math.max(0, Math.min(1, (now - passStart) / Math.max(1, passEnd - passStart)))
      var cap = 0.04 + 0.94 * t
      if (v >= cap || label === 'Got it') {
        v = Math.min(v, cap)
        var cue = ''
        for (var i = 0; i < cues.length; i++) if (cues[i].at <= now - passStart) cue = cues[i].label
        label = cue || (label === 'Got it' ? 'Checking it over' : label)
      }
    }
    setProgress(v, label)
  }

  function resetItems() {
    for (var i = 0; i < SLOTS.length; i++) {
      var s = slotEls[SLOTS[i].id]
      s.state = ''
      s.row.className = 'item wait'
      text(s.label, SLOTS[i].name)
      text(s.count, '')
      while (s.tick.firstChild) s.tick.removeChild(s.tick.firstChild)
    }
  }

  function setProgress(value, label) {
    var v = Math.max(0, Math.min(1, Number(value) || 0))
    fill.style.transform = 'scaleX(' + v.toFixed(4) + ')'
    text(pct, Math.round(v * 100) + '%')
    if (label) text(stage, label + (v < 1 && label !== 'Got it' ? '…' : ''))
  }

  function setItems(items) {
    if (!items || !items.length) return
    for (var i = 0; i < items.length; i++) {
      var it = items[i]
      var s = slotEls[it.id]
      if (!s) continue
      var next = it.ok ? 'ok' : 'miss'
      var count = it.ok && it.count ? String(it.count) : ''
      if (s.state === next && s.count.textContent === count) continue
      s.state = next
      s.row.className = 'item ' + next
      setIcon(s.tick, it.ok ? 'check' : 'minus', 14, 3.2)
      text(s.count, count)
      text(s.label, it.ok ? SLOTS.filter(function (x) { return x.id === it.id })[0].name : 'No ' + it.id)
    }
  }

  function hostName() {
    return location.hostname.replace(/^(www|m|mobile)\./, '')
  }

  function startScan(ai) {
    clearTimeout(watchdog)
    clearTimeout(finishTimer)
    resetItems()
    setState('scanning')
    setIcon(badge, ai ? 'sparkles' : 'scan', 22, 2.3)
    text(title, ai ? 'Reading it with AI' : 'Reading this recipe')
    text(sub, hostName())
    fill.style.transition = 'none'
    setProgress(0, ai ? 'Reading it with AI' : 'Reading the page')
    void fill.offsetWidth
    fill.style.transition = ''
    // The beam, the words it reads and the bar all run on one clock from here.
    passStart = Date.now()
    passEnd = passStart + plotMarks()
    // If the app is still at it when the reading is over (Claude reading it, a slow photo), the beam keeps sweeping.
    clearTimeout(waitTimer)
    waitTimer = setTimeout(function () {
      if (state === 'scanning' && !held) ui.classList.add('waiting')
    }, passEnd - passStart)
    // A little progress straight away: the scan has begun even before the app answers.
    latest = { value: 0.04, label: ai ? 'Reading it with AI' : 'Reading the page' }
    clearInterval(paceTimer)
    paceTimer = setInterval(function () {
      if (state !== 'scanning' || Date.now() > passEnd + 150) clearInterval(paceTimer)
      if (state === 'scanning') showProgress()
    }, 90)
    armWatchdog()
  }

  /** If the app never answers (it was closed, or something broke), say so instead of scanning forever. */
  function armWatchdog() {
    clearTimeout(watchdog)
    watchdog = setTimeout(function () {
      if (state !== 'scanning') return
      fail({ title: 'That took too long', message: "Igloo Eats didn't answer. Try again in a moment.", ai: false })
    }, 45000)
  }

  function snapshot() {
    var html = ''
    try {
      var clone = document.documentElement.cloneNode(true)
      var junk = clone.querySelectorAll(
        'script:not([type*="json" i]),style,link[rel~="stylesheet" i],svg,iframe,canvas,video,audio,template,object,embed,igloo-import',
      )
      for (var i = 0; i < junk.length; i++) junk[i].parentNode && junk[i].parentNode.removeChild(junk[i])
      html = '<!DOCTYPE html>' + clone.outerHTML
    } catch (e) {
      try {
        html = document.documentElement.outerHTML
      } catch (e2) {
        html = ''
      }
    }
    if (html.length > MAX_HTML) html = compactHtml()
    var bodyText = ''
    try {
      bodyText = ((document.body && document.body.innerText) || '').slice(0, MAX_TEXT)
    } catch (e) {
      bodyText = ''
    }
    return {
      type: 'scan',
      url: location.href,
      title: document.title || '',
      html: html,
      text: bodyText,
      favicon: iconUrl(),
      image: meta('og:image') || meta('twitter:image') || '',
    }
  }

  /** A very large page: its head (meta tags, structured data) and its text are what the importer reads. */
  function compactHtml() {
    var parts = ['<!DOCTYPE html><html><head>']
    var keep = document.querySelectorAll('head meta, head title, link[rel="canonical"], script[type*="json" i]')
    for (var i = 0; i < keep.length; i++) parts.push(keep[i].outerHTML)
    parts.push('</head><body><pre>')
    var t = ((document.body && document.body.innerText) || '').slice(0, 200000)
    parts.push(t.replace(/&/g, '&amp;').replace(/</g, '&lt;'))
    parts.push('</pre></body></html>')
    return parts.join('').slice(0, MAX_HTML)
  }

  function meta(name) {
    var m = document.querySelector('meta[property="' + name + '"],meta[name="' + name + '"]')
    var c = m && m.getAttribute('content')
    if (!c) return ''
    try {
      return new URL(c, location.href).href
    } catch (e) {
      return ''
    }
  }

  function iconUrl() {
    var links = document.querySelectorAll('link[rel][href]')
    var best = ''
    var bestScore = -1
    for (var i = 0; i < links.length; i++) {
      var rel = (links[i].getAttribute('rel') || '').toLowerCase()
      if (rel.indexOf('icon') === -1) continue
      var sizes = parseInt((links[i].getAttribute('sizes') || '').split('x')[0], 10) || 0
      var score = (rel.indexOf('apple-touch') !== -1 ? 180 : 0) + Math.min(sizes, 256) + (/\.svg(\?|$)/i.test(links[i].href) ? 0 : 1)
      if (score > bestScore) {
        bestScore = score
        best = links[i].href
      }
    }
    if (best && /^https?:/.test(best)) return best
    return location.origin + '/favicon.ico'
  }

  function fail(m) {
    clearTimeout(watchdog)
    setState('fail')
    setIcon(badge, 'searchx', 22, 2.2)
    text(title, (m && m.title) || 'No recipe card here')
    text(sub, hostName())
    text(msg, (m && m.message) || "This page doesn't have a recipe we can read. Try the recipe's own page, or keep browsing.")
    aiBtn.style.display = m && m.ai ? '' : 'none'
    actions.className = 'actions' + (m && m.ai ? ' two' : '')
  }

  function done(m) {
    clearTimeout(watchdog)
    clearInterval(paceTimer)
    clearTimeout(holdTimer)
    held = null
    setProgress(1, 'Got it')
    setItems(m && m.items)
    setState('done')
    setIcon(badge, 'check', 24, 3)
    text(title, (m && m.title) || 'Got it')
    text(sub, 'Adding it to Igloo Eats')
    finishTimer = setTimeout(function () {
      send({ type: 'finished' })
    }, reduceMotion ? 450 : 950)
  }

  pill.addEventListener('click', function () {
    if (state !== 'idle' || kind === 'hidden') return
    startScan(false)
    // Two frames so the scan is on screen before the page is copied (a big page can take a moment).
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        setTimeout(function () {
          if (state === 'scanning') send(snapshot())
        }, 16)
      })
    })
  })

  closeBtn.addEventListener('click', function () {
    if (state !== 'scanning') return
    clearTimeout(watchdog)
    setState('idle')
    send({ type: 'cancel' })
  })

  keepBtn.addEventListener('click', function () {
    setState('idle')
    send({ type: 'dismiss' })
  })

  aiBtn.addEventListener('click', function () {
    if (state !== 'fail') return
    startScan(true)
    send({ type: 'ai' })
  })

  /* ------------------------------------------------------------------- api */

  function receive(m) {
    if (!m || typeof m !== 'object') return
    if (m.type === 'progress' && state === 'scanning') {
      armWatchdog()
      latest = { value: Number(m.value) || 0, label: m.label || latest.label }
      showProgress()
      setItems(m.items)
    } else if (m.type === 'done' && state === 'scanning') {
      // The app read it before the beam reached the bottom: finish the pass first.
      var wait = passEnd - Date.now()
      if (wait <= 0) return done(m)
      clearTimeout(watchdog)
      setItems(m.items)
      latest = { value: 1, label: 'Got it' }
      held = m
      clearTimeout(holdTimer)
      holdTimer = setTimeout(function () {
        if (state === 'scanning' && held) done(held)
      }, wait)
    } else if (m.type === 'fail' && (state === 'scanning' || state === 'fail')) {
      fail(m)
    } else if (m.type === 'reset') {
      clearTimeout(watchdog)
      clearTimeout(finishTimer)
      setState('idle')
    }
  }

  var api = {
    v: VERSION,
    check: check,
    receive: receive,
    /** Android back while scanning: stop, like the close button. */
    cancel: function () {
      if (state === 'scanning' || state === 'fail') {
        clearTimeout(watchdog)
        setState('idle')
        return true
      }
      return false
    },
  }
  try {
    Object.defineProperty(window, '__iglooImport', { value: api, configurable: true, writable: false, enumerable: false })
  } catch (e) {
    window.__iglooImport = api
  }

  setState('idle')
  // Some sites add their recipe data after load; look again in a moment.
  setTimeout(check, 1200)
  setTimeout(check, 3500)
  window.addEventListener('popstate', function () {
    setTimeout(check, 300)
  })
})()
