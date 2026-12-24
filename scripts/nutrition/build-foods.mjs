#!/usr/bin/env node
// Builds src/lib/nutrition/foods.json, the offline ingredient table behind calories, macros and cost.
//
//   npm pack fda-nutrient-database && tar xzf fda-nutrient-database-1.0.2.tgz
//   node scripts/nutrition/build-foods.mjs package/data
//
// The values are USDA's: the National Nutrient Database for Standard Reference, Release 28 (SR28, the release that
// became FoodData Central's "SR Legacy"), US Department of Agriculture, Agricultural Research Service, Nutrient Data
// Laboratory. A work of the US government, so in the public domain. The npm package `fda-nutrient-database` (MIT)
// carries its ABBREV.txt and FOOD_DES.txt files unchanged. Which foods, what recipes call them, portion weights and
// prices are ours: scripts/nutrition/foods.mjs.

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { FOODS } from './foods.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const OUT = join(ROOT, 'src/lib/nutrition/foods.json')
const dir = process.argv[2]
if (!dir) {
  console.error('Usage: node scripts/nutrition/build-foods.mjs <dir with ABBREV.txt and FOOD_DES.txt>')
  process.exit(1)
}

/** SR's caret-separated rows, text fields between tildes. */
function rows(file) {
  return readFileSync(join(dir, file), 'latin1')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split('^').map((c) => c.replace(/^~|~$/g, '')))
}

const abbrev = new Map(rows('ABBREV.txt').map((r) => [r[0], r]))
const desc = new Map(rows('FOOD_DES.txt').map((r) => [r[0], r[2]]))

const num = (s) => (s === '' || s == null ? null : Number(s))
const round = (n, d = 2) => (n == null ? 0 : Math.round(n * 10 ** d) / 10 ** d)

// ABBREV columns: 0 NDB, 3 energy kcal, 4 protein, 5 total fat, 7 carbohydrate (by difference), 8 fiber, 9 sugars,
// 15 sodium (mg); the last five are GmWt_1, GmWt_Desc1, GmWt_2, GmWt_Desc2, Refuse_Pct.
function values(r) {
  return [round(num(r[3]), 0), round(num(r[4])), round(num(r[7])), round(num(r[5])), round(num(r[8]), 1), round(num(r[9]), 1), round(num(r[15]), 0)]
}

function portions(r) {
  const n = r.length
  const out = []
  for (const [g, d] of [[r[n - 5], r[n - 4]], [r[n - 3], r[n - 2]]]) {
    const grams = num(g)
    if (grams && d) out.push({ grams, desc: d.replace(/\s+/g, ' ').trim() })
  }
  return out
}

const ML = { cup: 240, tbsp: 15, tablespoon: 15, tsp: 5, teaspoon: 5, 'fl oz': 30 }

/** Grams per ml from a cup or spoon portion ("1 cup, chopped" 160 g -> 0.667). */
function densityFrom(ps) {
  for (const p of ps) {
    if (/whipped|melted|cubic|yields|pureed/i.test(p.desc)) continue
    const m = /^(\d*\.?\d+)\s*(cup|tbsp|tablespoon|tsp|teaspoon|fl oz)\b/i.exec(p.desc)
    if (m) return round(p.grams / (Number(m[1]) * ML[m[2].toLowerCase()]), 3)
  }
  return null
}

const NOT_EACH = /^(cup|tbsp|tablespoon|tsp|teaspoon|oz|fl|lb|serving|nlea|package|container|can|bag|cubic|pat|slice|unit|roast|steak|breast|piece)/i

/** A count portion ("1 large", "1 fruit", "1 pepper") for things recipes count. */
function eachFrom(ps) {
  const u = {}
  for (const p of ps) {
    const m = /^1 (extra large|large|medium|small|\w+)/i.exec(p.desc)
    if (!m) continue
    const w = m[1].toLowerCase()
    if (w === 'slice') u.slice ??= p.grams
    else if (['large', 'medium', 'small', 'extra large'].includes(w)) u[w] ??= p.grams
    else if (!NOT_EACH.test(w)) u.each ??= p.grams
  }
  if (!u.each && u.medium) u.each = u.medium
  return u
}

const seen = new Set()
const keys = new Map()
const foods = []
const problems = []
for (const f of FOODS) {
  if (seen.has(f.id)) problems.push(`duplicate id ${f.id}`)
  seen.add(f.id)
  const row = f.ndb ? abbrev.get(f.ndb) : null
  if (f.ndb && !row) problems.push(`${f.id}: no SR28 food ${f.ndb}`)
  if (!f.ndb && !f.v) problems.push(`${f.id}: needs an SR28 number or its own values`)
  const ps = row ? portions(row) : []
  const v = f.v ?? values(row)
  const d = f.d ?? densityFrom(ps)
  const u = { ...eachFrom(ps), ...(f.u ?? {}) }
  for (const k of Object.keys(u)) u[k] = round(u[k], 1)
  const out = { i: f.id, n: f.name, s: f.syn, v }
  if (d) out.d = d
  if (Object.keys(u).length) out.u = u
  if (f.p) out.p = f.p
  if (f.ck) out.ck = f.ck
  if (f.dr) out.dr = f.dr
  if (f.r) out.r = f.r
  if (f.j) out.j = f.j
  if (f.z) out.z = f.z
  if (f.ndb) out.ndb = f.ndb
  else out.est = 1
  foods.push(out)
  for (const s of f.syn.split('|')) {
    const k = s.replace(/^~/, '').toLowerCase().trim()
    if (keys.has(k) && keys.get(k) !== f.id) problems.push(`"${k}" is both ${keys.get(k)} and ${f.id}`)
    keys.set(k, f.id)
  }
  if (row && f.ndb) f.sr = desc.get(f.ndb)
}
for (const f of FOODS) {
  for (const ref of [f.ck, f.j?.[0], f.z?.[0]]) if (ref && !seen.has(ref)) problems.push(`${f.id} points at missing ${ref}`)
}

const file = {
  version: 1,
  source: 'USDA National Nutrient Database for Standard Reference, Release 28 (public domain), via npm fda-nutrient-database',
  foods,
}
const json = JSON.stringify(file)
writeFileSync(OUT, json + '\n')
console.log(`${foods.length} foods, ${keys.size} names, ${(json.length / 1024).toFixed(1)} KB, ${(gzipSync(json).length / 1024).toFixed(1)} KB gzipped`)
console.log(`${foods.filter((f) => f.est).length} with our own estimates`)
if (problems.length) {
  console.log('Problems:\n  ' + problems.join('\n  '))
  process.exitCode = 1
}
if (process.argv.includes('--list')) for (const f of FOODS) console.log(`${f.id.padEnd(26)} ${f.ndb ?? 'est  '} ${f.sr ?? ''}`)
