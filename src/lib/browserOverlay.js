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
 * - Tapping it scans: the page dims and a violet beam makes one pass down to the panel, leaving a grid behind it.
 *   Each line of text lights up as the beam reaches it, the title, photo, ingredients and steps lock in under labelled
 *   boxes, and sparks fly from them into the panel. "Got it" waits for the pass, so the scan is always seen whole.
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
  var reduceMotion = false
  try {
    reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch (e) {
    /* ignore */
  }

  /* The scan: one beam pass down to the top of the panel, eased, after a short lead-in while the dim fades up. "Got it" waits
     for the pass to reach the bottom, so the scan is always seen whole, however fast the app reads the page. */
  var PASS = 1500
  var LEAD = 140
  var EASE = [0.45, 0.05, 0.6, 0.9]
  var EASE_CSS = 'cubic-bezier(' + EASE.join(',') + ')'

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

    /* scan layer: the page dims; one beam pass reveals a grid behind it while each line it reads lights up */
    '.scan{position:absolute;inset:0;overflow:hidden;opacity:0;visibility:hidden;transition:opacity .35s ease,visibility 0s linear .35s}',
    '.scanning .scan,.done .scan{opacity:1;visibility:visible;pointer-events:auto;transition:opacity .3s ease}',
    '.dim{position:absolute;inset:0;background:radial-gradient(120% 70% at 50% 100%,rgba(70,40,170,.34),transparent 70%),rgba(10,7,26,.44)}',
    '.grid{position:absolute;inset:0;opacity:.5;background-image:linear-gradient(rgba(196,178,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(196,178,255,.07) 1px,transparent 1px);background-size:26px 26px;',
    '-webkit-mask:radial-gradient(110% 80% at 50% 50%,#000 30%,transparent 80%);mask:radial-gradient(110% 80% at 50% 50%,#000 30%,transparent 80%)}',
    /* the scanned part: the outer box slides down while the inner one slides up as much, so the grid stays put */
    '.reveal{position:absolute;inset:0;overflow:hidden;transform:translateY(-100%);will-change:transform}',
    '.reveal-in{position:absolute;inset:0;transform:translateY(100%);will-change:transform;',
    'background-image:linear-gradient(rgba(196,178,255,.17) 1px,transparent 1px),linear-gradient(90deg,rgba(196,178,255,.17) 1px,transparent 1px),linear-gradient(rgba(157,127,255,.09),rgba(127,214,255,.05));background-size:26px 26px,26px 26px,100% 100%}',
    '.scanning .reveal,.done .reveal{animation:reveal ' + PASS + 'ms ' + EASE_CSS + ' ' + LEAD + 'ms both}',
    '.scanning .reveal-in,.done .reveal-in{animation:reveal-in ' + PASS + 'ms ' + EASE_CSS + ' ' + LEAD + 'ms both}',
    '@keyframes reveal{from{transform:translateY(-100%)}to{transform:none}}',
    '@keyframes reveal-in{from{transform:translateY(100%)}to{transform:none}}',
    /* what the beam reads: each line of text, and boxes around the title, photo, ingredients and steps */
    '.marks,.fly{position:absolute;inset:0;pointer-events:none}',
    '.line{position:absolute;border-radius:4px;opacity:0;transform-origin:0 50%;background:linear-gradient(90deg,rgba(196,178,255,.42),rgba(157,127,255,.30) 60%,rgba(127,214,255,.26));box-shadow:0 0 12px -3px rgba(157,127,255,.85)}',
    '.mark{position:absolute;border-radius:12px;opacity:0;background:rgba(157,127,255,.08);box-shadow:inset 0 0 0 2px rgba(214,202,255,.95),0 0 0 1px rgba(157,127,255,.35),0 0 26px -2px rgba(157,127,255,.85);transition:box-shadow .3s ease,background .3s ease}',
    '.mark b{position:absolute;left:-2px;top:-25px;height:21px;padding:0 9px;border-radius:7px;font-size:10.5px;font-weight:800;letter-spacing:.14em;line-height:21px;text-transform:uppercase;white-space:nowrap;color:#160c36;',
    'background:linear-gradient(180deg,#d9ccff,#b39cff);box-shadow:0 0 14px rgba(157,127,255,.95),0 4px 10px -4px rgba(10,6,30,.6)}',
    '.mark.in b{top:6px;left:6px}',
    '.done .mark{background:rgba(157,127,255,.16);box-shadow:inset 0 0 0 2px #fff,0 0 0 1px rgba(196,178,255,.6),0 0 34px 2px rgba(157,127,255,.95)}',
    '.bit{position:absolute;left:0;top:0;width:7px;height:7px;margin:-3.5px 0 0 -3.5px;border-radius:50%;opacity:0;background:#fff;box-shadow:0 0 8px 2px rgba(196,178,255,.95),0 0 18px 5px rgba(157,127,255,.6)}',
    /* the beam: a bright line with a glow trailing above it, a glint running along it, sparks rising off it */
    '.sweep{position:absolute;left:0;right:0;top:0;height:100%;transform:translateY(-100%);will-change:transform;transition:opacity .35s ease}',
    '.scanning .sweep,.done .sweep{animation:pass ' + PASS + 'ms ' + EASE_CSS + ' ' + LEAD + 'ms infinite both}',
    '.done .sweep{opacity:0}',
    '@keyframes pass{from{transform:translateY(-100%)}to{transform:none}}',
    '.beam-fade{position:absolute;inset:0;opacity:0}',
    '.scanning .beam-fade,.done .beam-fade{animation:beam-fade ' + PASS + 'ms linear ' + LEAD + 'ms infinite both}',
    '@keyframes beam-fade{0%{opacity:0}4%{opacity:1}93%{opacity:1}100%{opacity:0}}',
    '.trail{position:absolute;left:0;right:0;bottom:0;height:30%;background:linear-gradient(to bottom,rgba(157,127,255,0),rgba(157,127,255,.13) 55%,rgba(196,178,255,.40));',
    '-webkit-mask:repeating-linear-gradient(to bottom,#000 0 2px,rgba(0,0,0,.55) 2px 4px);mask:repeating-linear-gradient(to bottom,#000 0 2px,rgba(0,0,0,.55) 2px 4px)}',
    '.beam{position:absolute;left:-4%;right:-4%;bottom:-2px;height:4px;border-radius:4px;background:linear-gradient(90deg,transparent,#c4b2ff 8%,#fff 28%,#fff 72%,#c4b2ff 92%,transparent);',
    'box-shadow:0 0 8px 1px #fff,0 0 20px 6px rgba(157,127,255,.95),0 0 56px 18px rgba(127,214,255,.36),0 0 110px 40px rgba(157,127,255,.22)}',
    '.glint{position:absolute;left:0;bottom:-22px;width:200%;height:48px;transform:translateX(-50%);background:radial-gradient(70px 24px at 50% 50%,rgba(255,255,255,.95),rgba(196,178,255,.55) 35%,transparent 70%)}',
    '.scanning .glint{animation:glint 1.3s ease-in-out infinite alternate}',
    '@keyframes glint{from{transform:translateX(-50%)}to{transform:none}}',
    '.sparks i{position:absolute;bottom:-3px;width:5px;height:5px;border-radius:50%;background:#fff;box-shadow:0 0 10px 3px rgba(196,178,255,.9);opacity:0;animation:spark 1.05s ease-out infinite}',
    '.sparks i:nth-child(1){left:12%;animation-delay:.1s}.sparks i:nth-child(2){left:31%;animation-delay:.55s}.sparks i:nth-child(3){left:47%;animation-delay:.3s}',
    '.sparks i:nth-child(4){left:63%;animation-delay:.8s}.sparks i:nth-child(5){left:79%;animation-delay:.2s}.sparks i:nth-child(6){left:91%;animation-delay:.65s}',
    '@keyframes spark{0%{opacity:0;transform:translateY(0) scale(.4)}25%{opacity:1}100%{opacity:0;transform:translateY(-38px) scale(1)}}',
    '.corners i{position:absolute;width:30px;height:30px;border:0 solid #c4b2ff;filter:drop-shadow(0 0 6px rgba(157,127,255,.9));animation:corner 1.4s ease-in-out infinite alternate}',
    '.corners i:nth-child(1){top:14px;left:14px;border-top-width:3px;border-left-width:3px;border-top-left-radius:12px}',
    '.corners i:nth-child(2){top:14px;right:14px;border-top-width:3px;border-right-width:3px;border-top-right-radius:12px}',
    '.corners i:nth-child(3){bottom:14px;left:14px;border-bottom-width:3px;border-left-width:3px;border-bottom-left-radius:12px}',
    '.corners i:nth-child(4){bottom:14px;right:14px;border-bottom-width:3px;border-right-width:3px;border-bottom-right-radius:12px}',
    '@keyframes corner{from{opacity:.45;transform:scale(1)}to{opacity:1;transform:scale(.96)}}',
    '.flash{position:absolute;inset:0;opacity:0;background:radial-gradient(90% 60% at 50% 100%,rgba(196,178,255,.55),rgba(127,214,255,.18) 45%,transparent 75%)}',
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

    '@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:1ms!important;animation-iteration-count:1!important;animation-delay:0s!important;transition-duration:1ms!important}',
    '.sweep,.glint{display:none}.reveal,.reveal-in{animation:none!important;transform:none!important}}',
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
  var reveal = h('div', 'reveal', [h('div', 'reveal-in')])
  var sweep = h('div', 'sweep', [h('div', 'beam-fade', [h('div', 'trail'), h('div', 'beam', [h('div', 'glint')]), sparks])])
  var scan = h('div', 'scan', [
    h('div', 'dim'),
    h('div', 'grid'),
    reveal,
    marks,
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

  /** A 1-D cubic Bézier with end points 0 and 1, at parameter u. */
  function bez(a, b, u) {
    var v = 1 - u
    return 3 * v * v * u * a + 3 * v * u * u * b + u * u * u
  }

  /** The u at which bez(a, b, u) = target (both of EASE's curves rise monotonically). */
  function solve(a, b, target) {
    var lo = 0
    var hi = 1
    for (var i = 0; i < 22; i++) {
      var mid = (lo + hi) / 2
      if (bez(a, b, mid) < target) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  }

  /** When (0..1 of the pass) the beam reaches `depth` (0..1 down the screen). */
  function timeAt(depth) {
    return bez(EASE[0], EASE[2], solve(EASE[1], EASE[3], Math.max(0, Math.min(1, depth))))
  }

  /** How far down the screen (0..1) the beam is at `time` (0..1 of the pass). */
  function depthAt(time) {
    return bez(EASE[1], EASE[3], solve(EASE[0], EASE[2], Math.max(0, Math.min(1, time))))
  }

  var TITLE_SEL = '.wprm-recipe-name,.tasty-recipes-title,.mv-create-title,h1'
  var ING_SEL =
    '[itemprop="recipeIngredient"],[itemprop="ingredients"],.wprm-recipe-ingredient,.tasty-recipes-ingredients li,.mv-create-ingredients li,' +
    '.recipe-ingredients li,.ingredients li,li.ingredient,li[class*="ingredient"]'
  var STEP_SEL =
    '[itemprop="recipeInstructions"] li,.wprm-recipe-instruction,.tasty-recipes-instructions li,.mv-create-instructions li,' +
    '.recipe-instructions li,.instructions li,.directions li,li.instruction,li[class*="instruction"],li[class*="direction"]'
  var TEXT_SEL = 'h1,h2,h3,h4,p,li,dt,dd,figcaption,blockquote,td,th'
  var SKIP_SEL = 'nav,footer,aside,[role="navigation"],[role="contentinfo"],[aria-hidden="true"]'
  var MAX_LINES = 46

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
      box = box
        ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) }
        : { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }
    return box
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

  /** One rectangle per line of text: fragments of a line (links, bold words) merge into it. */
  function addLine(lines, r, W, H) {
    if (r.width < 10 || r.height < 8 || r.height > 64 || r.bottom <= 0 || r.top >= H || r.right <= 0 || r.left >= W) return
    for (var i = lines.length - 1; i >= 0 && i >= lines.length - 12; i--) {
      var l = lines[i]
      if (Math.abs(l.top - r.top) < 5 && Math.abs(l.bottom - r.bottom) < 5 && r.left <= l.right + 16 && r.right >= l.left - 16) {
        l.left = Math.min(l.left, r.left)
        l.right = Math.max(l.right, r.right)
        return
      }
    }
    lines.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
  }

  /** What the beam passes over, above the panel: the recipe's parts and the lines of text. */
  function survey(W, H) {
    var parts = []
    var title = null
    var heads = document.querySelectorAll(TITLE_SEL)
    for (var t = 0; t < heads.length && t < 30 && !title; t++) title = onScreen(heads[t], W, H)
    if (title) parts.push({ id: 'title', name: 'Title', r: title })
    var photo = biggestPhoto(W, H)
    if (photo) parts.push({ id: 'photo', name: 'Photo', r: photo })
    var ing = onScreenAll(ING_SEL, W, H)
    if (ing) parts.push({ id: 'ingredients', name: 'Ingredients', r: ing })
    var steps = onScreenAll(STEP_SEL, W, H)
    if (steps) parts.push({ id: 'steps', name: 'Steps', r: steps })

    var lines = []
    var seen = typeof Set === 'function' ? new Set() : null
    var els = document.querySelectorAll(TEXT_SEL)
    var range = document.createRange()
    for (var i = 0; i < els.length && i < 1500 && lines.length < MAX_LINES * 3; i++) {
      var el = els[i]
      if (!onScreen(el, W, H) || (el.closest && el.closest(SKIP_SEL))) continue
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      var node
      while ((node = walker.nextNode()) && lines.length < MAX_LINES * 3) {
        if (seen) {
          if (seen.has(node)) continue
          seen.add(node)
        }
        if (!/\S/.test(node.nodeValue || '')) continue
        range.selectNodeContents(node)
        var rects = range.getClientRects()
        for (var k = 0; k < rects.length; k++) addLine(lines, rects[k], W, H)
      }
    }
    lines.sort(function (a, b) {
      return a.top - b.top
    })
    if (lines.length > MAX_LINES) {
      var step = lines.length / MAX_LINES
      var kept = []
      for (var j = 0; j < MAX_LINES; j++) kept.push(lines[Math.floor(j * step)])
      lines = kept
    }
    return { parts: parts, lines: lines }
  }

  function clearMarks() {
    while (marks.firstChild) marks.removeChild(marks.firstChild)
    while (fly.firstChild) fly.removeChild(fly.firstChild)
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

  /** A few sparks lift off a part the beam has read and fly into its slot in the panel. */
  function launchBits(id, box, floor, at) {
    var slot = slotEls[id]
    if (!slot) return
    var to = spot(slot.tick)
    var low = Math.min(box.bottom, floor - 10)
    if (low <= box.top) return
    for (var i = 0; i < 5; i++) {
      var x0 = box.left + (box.right - box.left) * (0.12 + 0.76 * Math.random())
      var y0 = box.top + (low - box.top) * (0.15 + 0.7 * Math.random())
      var xm = (x0 + to.x) / 2 + (Math.random() - 0.5) * 90
      var ym = Math.min(y0, to.y) - 24 - Math.random() * 40
      var bit = h('i', 'bit')
      fly.appendChild(bit)
      bit.animate(
        [
          { transform: 'translate(' + x0 + 'px,' + y0 + 'px) scale(.3)', opacity: 0 },
          { transform: 'translate(' + x0 + 'px,' + (y0 - 12) + 'px) scale(1)', opacity: 1, offset: 0.14 },
          { transform: 'translate(' + xm + 'px,' + ym + 'px) scale(.9)', opacity: 1, offset: 0.55 },
          { transform: 'translate(' + to.x + 'px,' + to.y + 'px) scale(.35)', opacity: 0 },
        ],
        { duration: 820, delay: at + i * 70, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'both' },
      )
    }
  }

  /**
   * Lays out what the beam will read, each piece timed to light up as the beam reaches it. Every effect is a
   * compositor animation set up front, so it keeps going while the page is copied (which can stall the page).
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
    if (typeof marks.animate !== 'function') return
    var found
    try {
      found = survey(W, floor)
    } catch (e) {
      return
    }
    function when(y) {
      var depth = Math.max(0, Math.min(1, y / track))
      return LEAD + (reduceMotion ? depth * 700 : timeAt(depth) * PASS)
    }
    try {
      for (var i = 0; i < found.lines.length; i++) {
        var l = found.lines[i]
        var left = Math.max(4, l.left - 4)
        var line = h('div', 'line')
        place(line, left, l.top, Math.min(W - 4, l.right + 4) - left, l.bottom - l.top)
        marks.appendChild(line)
        line.animate(
          reduceMotion
            ? [{ opacity: 0 }, { opacity: 0.55 }]
            : [
                { opacity: 0, transform: 'scaleX(0)' },
                { opacity: 1, transform: 'scaleX(1)', offset: 0.5 },
                { opacity: 0.55, transform: 'scaleX(1)' },
              ],
          { duration: reduceMotion ? 220 : 520, delay: when((l.top + l.bottom) / 2), easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'both' },
        )
      }
      for (var p = 0; p < found.parts.length; p++) {
        var part = found.parts[p]
        var box = {
          left: Math.max(6, part.r.left - 6),
          top: Math.max(6, part.r.top - 6),
          right: Math.min(W - 6, part.r.right + 6),
          bottom: Math.min(H - 6, part.r.bottom + 6),
        }
        if (box.bottom - box.top < 18 || box.right - box.left < 18) continue
        var mark = h('div', 'mark' + (box.top < 32 ? ' in' : ''), [h('b', null, [part.name])])
        place(mark, box.left, box.top, box.right - box.left, box.bottom - box.top)
        marks.appendChild(mark)
        var at = when(box.top + Math.min(36, (box.bottom - box.top) / 2))
        mark.animate(
          reduceMotion
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [
                { opacity: 0, transform: 'scale(1.05)' },
                { opacity: 1, transform: 'scale(.985)', offset: 0.6 },
                { opacity: 1, transform: 'none' },
              ],
          { duration: reduceMotion ? 220 : 480, delay: at, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'both' },
        )
        if (!reduceMotion) launchBits(part.id, box, floor, at + 260)
      }
    } catch (e) {
      clearMarks()
    }
  }

  /* ------------------------------------------------------------------ scan */

  var state = 'idle' // idle | scanning | done | fail
  var watchdog = 0
  var finishTimer = 0
  /** the beam's first pass: when it starts moving, and when it reaches the bottom */
  var passStart = 0
  var passEnd = 0
  /** the app's latest progress, shown no further along than the beam */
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

  /** The bar follows the app, but while the beam's first pass is under way, never runs ahead of it. */
  function showProgress() {
    var v = latest.value
    var label = latest.label
    var now = Date.now()
    if (now < passEnd) {
      var t = (now - passStart) / Math.max(1, passEnd - passStart)
      var cap = 0.04 + 0.94 * (reduceMotion ? Math.max(0, t) : depthAt(t))
      if (v > cap) {
        v = cap
        if (label === 'Got it') label = 'Checking it over'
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
    // The beam, the lines it reads and the bar all run on one clock from here.
    plotMarks()
    passStart = Date.now() + LEAD
    passEnd = passStart + (reduceMotion ? 700 : PASS - 40)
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
    }, reduceMotion ? 450 : 1150)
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
