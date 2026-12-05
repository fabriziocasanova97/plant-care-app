import raw from './ncsu-houseplants.json'
import wateringRaw from './watering-sourced.json'

export interface NcsuPlant {
  slug: string
  url: string
  scientificName: string
  commonNames: string[]
  /** The common name NC State leads with in its photo captions, when one could be determined. */
  preferredCommonName: string | null
  previouslyKnownAs: string[]
  description: string[]
  /** "Group » Label" -> values, exactly as printed on the profile page. */
  attributes: Record<string, string[]>
  tags: string[]
}

export const dataset = raw as unknown as {
  source: string
  sourceUrl: string
  fetchedAt: string
  plants: NcsuPlant[]
}

export const SOURCE_NAME = dataset.source

const bySlug = new Map(dataset.plants.map((p) => [p.slug, p]))
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()

export function getPlant(slug: string): NcsuPlant | undefined {
  return bySlug.get(slug)
}

/**
 * Find the NC State profile for a scientific name. Exact species first, then a synonym
 * ("previously known as"), then a profile whose name starts with the same species
 * (cultivars), then the genus. Returns the match plus how exact it was.
 */
export function findByScientificName(name: string): { plant: NcsuPlant; match: 'species' | 'synonym' | 'cultivar' | 'genus' } | null {
  const n = norm(name)
  if (!n) return null
  const words = n.split(' ')
  const genus = words[0]

  for (const p of dataset.plants) if (norm(p.scientificName) === n) return { plant: p, match: 'species' }
  for (const p of dataset.plants) if (p.previouslyKnownAs.some((s) => norm(s) === n)) return { plant: p, match: 'synonym' }
  if (words.length >= 2) {
    // "Genus species" given: a cultivar/variety profile of that species counts as a near match.
    const species = words.slice(0, 2).join(' ')
    for (const p of dataset.plants) if (norm(p.scientificName).startsWith(species + ' ')) return { plant: p, match: 'cultivar' }
  }
  // Only a genus-level profile (e.g. "Ficus") is an acceptable genus match, never an arbitrary species of it.
  for (const p of dataset.plants) if (norm(p.scientificName) === genus) return { plant: p, match: 'genus' }
  return null
}

/**
 * The common name to show: the one matching the query if any, else the name NC State leads with
 * in its captions, else the first common name that isn't a Latin synonym.
 */
export function displayName(p: NcsuPlant, query = ''): string {
  const q = norm(query)
  const hit = q && p.commonNames.find((c) => norm(c).includes(q))
  if (hit) return hit
  const latin = norm(p.scientificName)
  const genus = latin.split(' ')[0]
  if (p.preferredCommonName && !latin.includes(norm(p.preferredCommonName))) return p.preferredCommonName
  const synonyms = new Set(p.previouslyKnownAs.map(norm))
  return p.commonNames.find((c) => !norm(c).startsWith(genus) && !synonyms.has(norm(c))) ?? p.commonNames[0] ?? p.scientificName
}

/**
 * Plants matching a name, best first: an exact or leading name ("snake" → Snake Plant), then a
 * Latin name starting with it, then a word starting with it, then anywhere. Ties go to profiles
 * with more common names, which tend to be the familiar plants (Monstera deliciosa before its rarer cousins).
 */
export function searchPlants(query: string, limit = 20): NcsuPlant[] {
  const q = norm(query)
  if (!q) return []
  const rank = (p: NcsuPlant): number => {
    const sci = norm(p.scientificName)
    const common = p.commonNames.map(norm)
    const preferred = p.preferredCommonName ? norm(p.preferredCommonName) : ''
    if (sci === q || sci.split(' ')[0] === q || common.includes(q) || preferred.startsWith(q)) return 0
    if (common.some((c) => c.startsWith(q))) return 1
    if (sci.startsWith(q)) return 2
    if ([sci, ...common].some((n) => n.split(' ').some((w) => w.startsWith(q)))) return 3
    if (sci.includes(q) || common.some((c) => c.includes(q))) return 4
    return -1
  }
  return dataset.plants
    .map((p) => ({ p, r: rank(p) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || b.p.commonNames.length - a.p.commonNames.length)
    .slice(0, limit)
    .map((x) => x.p)
}

/** Title and subtitle for a search result: the Latin name leads when that's what she typed. */
export function resultNames(p: NcsuPlant, query: string): { title: string; sub: string } {
  const q = norm(query)
  const commonHit = p.commonNames.some((c) => norm(c).includes(q))
  if (!commonHit && norm(p.scientificName).includes(q)) return { title: p.scientificName, sub: displayName(p) }
  return { title: displayName(p, query), sub: p.scientificName }
}

/** The attributes most useful for care, in display order. Only keys that exist on the plant are returned. */
export const CARE_KEYS = [
  'Cultural Conditions » Light',
  'Cultural Conditions » Soil Drainage',
  'Cultural Conditions » Soil Texture',
  'Cultural Conditions » Soil pH',
  'Cultural Conditions » USDA Plant Hardiness Zone',
  'Whole Plant Traits » Maintenance',
  'Whole Plant Traits » Growth Rate',
  'Whole Plant Traits » Habit/Form',
  'Attributes » Dimensions',
  'Attributes » Family',
  'Attributes » Country Or Region Of Origin',
  'Attributes » Recommended Propagation Strategy',
  'Attributes » Particularly Resistant To (Insects/Diseases/Other Problems)',
  'Landscape » Resistance To Challenges',
]

export function careAttributes(p: NcsuPlant): [string, string[]][] {
  return CARE_KEYS.filter((k) => p.attributes[k]).map((k) => [k.split(' » ')[1].replace(/ \(.*\)$/, ''), p.attributes[k]])
}

/** The "Poisonous to Humans" section and the "Problems" list, verbatim. */
export function poisonAttributes(p: NcsuPlant): [string, string[]][] {
  const out: [string, string[]][] = []
  if (p.attributes['Landscape » Problems']) out.push(['Problems', p.attributes['Landscape » Problems']])
  for (const [k, v] of Object.entries(p.attributes)) {
    if (k.startsWith('Poisonous to Humans » ')) out.push([k.split(' » ')[1], v])
  }
  return out
}

/** NC State's "<plant> has some common insect/disease problems" lists. */
export function pestAttributes(p: NcsuPlant): [string, string[]][] {
  return Object.entries(p.attributes)
    .filter(([k]) => /^General » .* has some (common |other )?(insect |disease )?problems$/.test(k))
    .map(([k, v]) => [k.replace(/^General » .* has some /, '').replace(/^(.)/, (c) => c.toUpperCase()), v])
}

const CARE_WORDS = /\b(water(s|ed|ing)?|moist(ure)?|dry|dries|drought|humid(ity)?|light|sun(light|ny)?|shade|fertiliz\w*|temperature|degrees|mist(ing)?)\b/i
const splitSentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z•])/)

/** Sentences in the description that talk about water, light, humidity, temperature or fertilizer. */
export function careSentences(p: NcsuPlant): string[] {
  return p.description.flatMap(splitSentences).filter((s) => CARE_WORDS.test(s))
}

/** Care sentences about watering or soil moisture, word for word (for plants with no number of days). */
export function wateringSentences(p: NcsuPlant): string[] {
  return careSentences(p).filter((s) => /\b(water(s|ed|ing)?|soil)\b/i.test(s) && !/humid/i.test(s))
}

/** Care sentences that mention winter, word for word (for plants with no winter number). */
export function winterSentences(p: NcsuPlant): string[] {
  return careSentences(p).filter((s) => /\bwinter\b/i.test(s))
}

/** Description paragraphs with the care sentences removed, so nothing is shown twice. */
export function descriptionParagraphs(p: NcsuPlant): string[] {
  return p.description
    .map((d) => splitSentences(d).filter((s) => !CARE_WORDS.test(s)).join(' '))
    .filter((d) => d.length > 0)
}

export function toxicityTags(p: NcsuPlant): string[] {
  return p.tags.filter((t) => /toxic|poison/.test(t)).map((t) => '#' + t.replace(/-/g, ' '))
}


/**
 * A watering frequency stated in the plant's NC State profile, with the sentences it comes from.
 * Only plants whose profile gives a number are listed (see scripts/check-watering.mjs).
 */
export interface SourcedWatering {
  slug: string
  summerDays?: number
  winterDays?: number
  /** The quote gives a range; the days are its shorter end. */
  fromRange?: boolean
  /** The quote is for part of the year only (e.g. a summer rest), so no number is suggested. */
  seasonOnly?: boolean
  quotes: string[]
}

const watering = new Map((wateringRaw.plants as SourcedWatering[]).map((w) => [w.slug, w]))

export function sourcedWatering(slug: string | null | undefined): SourcedWatering | undefined {
  return slug ? watering.get(slug) : undefined
}
