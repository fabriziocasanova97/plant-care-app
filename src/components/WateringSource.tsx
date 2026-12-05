import type { ReactNode } from 'react'
import { SOURCE_NAME, wateringSentences, type NcsuPlant, type SourcedWatering } from '../data/ncsu'

const days = (n: number) => `every ${n} day${n === 1 ? '' : 's'}`

/** What NC State says about how often to water, word for word, or an honest "it doesn't say". */
export function WateringSource({ plant, sourced, children }: { plant?: NcsuPlant; sourced?: SourcedWatering; children?: ReactNode }) {
  if (!sourced) {
    // No number of days, but NC State's own watering advice is the most useful thing to show here.
    const advice = plant ? wateringSentences(plant).slice(0, 3) : []
    if (plant && advice.length) {
      return (
        <div className="notice info watering-source">
          <b>NC State says</b>
          {advice.map((q, i) => <q key={i}>{q}</q>)}
          <p>It gives no number of days, so the interval is just a starting point: check the soil and adjust it.</p>
          {children}
          <a href={plant.url} target="_blank" rel="noreferrer">Source: {SOURCE_NAME}</a>
        </div>
      )
    }
    return (
      <p className="muted">
        {plant ? 'NC State doesn’t say how often to water this plant.' : 'No source gives a watering frequency for this plant.'}
        {' '}The interval is just a starting point: check the soil and adjust it.
      </p>
    )
  }
  return (
    <div className="notice info watering-source">
      <b>NC State says</b>
      {sourced.quotes.map((q, i) => <q key={i}>{q}</q>)}
      <p>
        {sourced.summerDays !== undefined && <>Suggested: <b>{days(sourced.summerDays)}</b>. </>}
        {sourced.winterDays !== undefined && <>In winter: <b>{days(sourced.winterDays)}</b>. </>}
        {sourced.fromRange && 'That’s the shorter end of NC State’s range. '}
        {sourced.seasonOnly
          ? 'That’s for part of the year only, so it isn’t used as an everyday number. The interval is your choice: check the soil and adjust it. '
          : sourced.summerDays === undefined && 'No number for the rest of the year, so that one is your choice. '}
        {!sourced.seasonOnly && sourced.winterDays === undefined && sourced.summerDays !== undefined && 'No winter number, so winter mode doesn’t change it. '}
      </p>
      {children}
      {plant && <a href={plant.url} target="_blank" rel="noreferrer">Source: {SOURCE_NAME}</a>}
    </div>
  )
}
