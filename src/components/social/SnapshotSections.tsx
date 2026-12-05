// A recipe as someone else has it (sent to me, or on their profile), shown read-only with the recipe page's own
// classes (screens/RecipeDetail.css): the time and servings, ingredients you can tick off while you read, the method.
import { Timer, Users } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { SharedRecipe } from '../../lib/cloud/social'
import { buzz } from '../../lib/haptics'
import { minutesLabel, plural, totalMinutes } from '../../lib/format'
import { IngredientRow } from '../../screens/RecipeDetail'

/** Total, prep, cook and serves, when the recipe says. */
export function SnapshotStats({ r }: { r: SharedRecipe }) {
  const total = totalMinutes(r)
  if (!total && !r.prepMinutes && !r.cookMinutes) return null
  return (
    <div className="d-stats">
      {total ? <Stat icon={<Timer size={18} />} label="Total" value={minutesLabel(total)!} /> : null}
      {r.prepMinutes ? <Stat label="Prep" value={minutesLabel(r.prepMinutes)!} /> : null}
      {r.cookMinutes ? <Stat label="Cook" value={minutesLabel(r.cookMinutes)!} /> : null}
      <Stat icon={<Users size={17} />} label="Serves" value={String(r.servings || '–')} />
    </div>
  )
}

/** Ingredients and method; `split` hands them back separately (a wide screen puts them side by side). */
export function SnapshotSections({ r, split }: { r: SharedRecipe; split?: (ingredients: ReactNode, method: ReactNode) => ReactNode }) {
  const [checked, setChecked] = useState<Set<string>>(() => new Set())
  const groups = useMemo(() => groupBy(r.ingredients ?? []), [r.ingredients])
  const ingredients = (
    <section className="d-section">
      <div className="d-section-head">
        <h2 className="display">Ingredients</h2>
        {r.ingredients?.length ? <span className="faint d-count">{plural(r.ingredients.length, 'item')}</span> : null}
      </div>
      {groups.map(([g, items]) => (
        <div key={g ?? '_'} className="d-group">
          {g && <h3 className="d-group-title">{g}</h3>}
          <ul className="ing-list">
            {items.map((ing) => (
              <IngredientRow
                key={ing.id}
                ing={ing}
                factor={1}
                system="original"
                checked={checked.has(ing.id)}
                onToggle={() => {
                  buzz('selection')
                  setChecked((s) => {
                    const n = new Set(s)
                    if (n.has(ing.id)) n.delete(ing.id)
                    else n.add(ing.id)
                    return n
                  })
                }}
              />
            ))}
          </ul>
        </div>
      ))}
      {!r.ingredients?.length && <p className="faint d-none">No ingredients listed.</p>}
    </section>
  )
  const method = (
    <section className="d-section">
      <div className="d-section-head">
        <h2 className="display">Method</h2>
        {r.steps?.length ? <span className="faint d-count">{plural(r.steps.length, 'step')}</span> : null}
      </div>
      <ol className="step-list">
        {(r.steps ?? []).map((s, n) => (
          <li key={s.id || n} className="step">
            <span className="step-n display">{n + 1}</span>
            <p className="step-text">{s.text}</p>
          </li>
        ))}
      </ol>
      {!r.steps?.length && <p className="faint d-none">No steps listed.</p>}
    </section>
  )
  if (split) return <>{split(ingredients, method)}</>
  return (
    <>
      {ingredients}
      {method}
    </>
  )
}

function Stat({ icon, label, value }: { icon?: ReactNode; label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat-label">
        {icon}
        {label}
      </span>
      <b className="nowrap">{value}</b>
    </div>
  )
}

function groupBy<T extends { group?: string | null }>(items: T[]): [string | null, T[]][] {
  const out: [string | null, T[]][] = []
  for (const it of items) {
    const g = it.group ?? null
    const last = out[out.length - 1]
    if (last && last[0] === g) last[1].push(it)
    else out.push([g, [it]])
  }
  return out
}
