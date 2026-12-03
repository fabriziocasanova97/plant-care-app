// Fails the build if a watering number in src/data/watering-sourced.json is not backed by a
// sentence that appears word for word in that plant's NC State profile.
import { readFileSync } from 'node:fs'

const read = (p) => JSON.parse(readFileSync(new URL(`../src/data/${p}`, import.meta.url), 'utf8'))
const ncsu = new Map(read('ncsu-houseplants.json').plants.map((p) => [p.slug, p]))
const norm = (s) => s.replace(/\s+/g, ' ').trim()
const errors = []
const seen = new Set()

for (const w of read('watering-sourced.json').plants) {
  const p = ncsu.get(w.slug)
  if (!p) { errors.push(`${w.slug}: no such NC State profile`); continue }
  if (seen.has(w.slug)) errors.push(`${w.slug}: listed twice`)
  seen.add(w.slug)
  const text = norm(p.description.join(' '))
  if (!w.quotes?.length) errors.push(`${w.slug}: no quote`)
  for (const q of w.quotes ?? []) if (!text.includes(norm(q))) errors.push(`${w.slug}: quote not found in profile: "${q}"`)
  if (w.seasonOnly) {
    if (w.summerDays !== undefined || w.winterDays !== undefined) errors.push(`${w.slug}: seasonOnly entries give no days`)
  } else if (w.summerDays === undefined && w.winterDays === undefined) errors.push(`${w.slug}: no days`)
  for (const k of ['summerDays', 'winterDays']) {
    if (w[k] !== undefined && !(Number.isInteger(w[k]) && w[k] >= 1 && w[k] <= 60)) errors.push(`${w.slug}: bad ${k}`)
  }
}

if (errors.length) {
  console.error('watering-sourced.json check failed:\n  ' + errors.join('\n  '))
  process.exit(1)
}
console.log(`watering-sourced.json: ${seen.size} plants, every quote found in its NC State profile.`)
