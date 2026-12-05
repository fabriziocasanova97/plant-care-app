import { careAttributes, careSentences, poisonAttributes, pestAttributes, descriptionParagraphs, toxicityTags, SOURCE_NAME, dataset, type NcsuPlant } from '../data/ncsu'

/** The facts that help with an indoor plant; the rest of NC State's profile is one tap away. */
const MAIN_FACTS = new Set(['Light', 'Maintenance', 'Dimensions'])

/** Everything shown here is copied from the NC State profile linked at the bottom. */
export function CareInfo({ plant, matchNote }: { plant: NcsuPlant; matchNote?: string }) {
  const tips = careSentences(plant)
  const poison = poisonAttributes(plant)
  const tox = toxicityTags(plant)
  const facts = careAttributes(plant)
  const main = facts.filter(([label]) => MAIN_FACTS.has(label))
  const more = facts.filter(([label]) => !MAIN_FACTS.has(label))
  const pests = pestAttributes(plant)
  const about = descriptionParagraphs(plant)
  const fact = ([label, values]: [string, string[]]) => (
    <div className="fact" key={label}><b>{label}</b><span>{values.join(', ')}</span></div>
  )
  return (
    <div className="card">
      <div className="care-head">
        <div className="title sci">{plant.scientificName}</div>
        {plant.commonNames.length > 0 && <div className="muted">{plant.commonNames.join(', ')}</div>}
      </div>
      {matchNote && <p className="notice mt">{matchNote}</p>}

      {tips.length > 0 && (
        <>
          <h3>Care notes</h3>
          {tips.map((s, i) => <p key={i}>{s}</p>)}
        </>
      )}

      {main.length > 0 && (
        <>
          <h3>Growing conditions</h3>
          {main.map(fact)}
        </>
      )}

      {(more.length > 0 || poison.length > 0 || tox.length > 0 || pests.length > 0 || about.length > 0) && (
        <details className="more-info">
          <summary>More from NC State</summary>
          {more.length > 0 && <>{main.length === 0 && <h3>Growing conditions</h3>}{more.map(fact)}</>}

          {(poison.length > 0 || tox.length > 0) && (
            <>
              <h3>Toxicity</h3>
              {poison.map(fact)}
              {tox.length > 0 && <p className="muted">{tox.join(', ')}</p>}
            </>
          )}

          {pests.length > 0 && (
            <>
              <h3>Common problems</h3>
              {pests.map(fact)}
            </>
          )}

          {about.length > 0 && (
            <>
              <h3>About this plant</h3>
              {about.map((d, i) => <p key={i}>{d}</p>)}
            </>
          )}
        </details>
      )}

      <div className="source">
        Source: <a href={plant.url} target="_blank" rel="noreferrer">{SOURCE_NAME}</a>
        {', copied '}{new Date(dataset.fetchedAt).toLocaleDateString()}
      </div>
    </div>
  )
}
