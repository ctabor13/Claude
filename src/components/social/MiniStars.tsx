// Someone's stars for a recipe, small and read-only (profile cards, a recipe from their profile).
import { Star } from 'lucide-react'

export function MiniStars({ n, small }: { n: number; small?: boolean }) {
  const v = Math.round(n)
  return (
    <span className={`pf-stars ${small ? 'small' : ''}`} role="img" aria-label={`${v} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((k) => (
        <Star key={k} size={small ? 11 : 13} strokeWidth={2} className={k <= v ? 'on' : ''} fill={k <= v ? 'currentColor' : 'none'} />
      ))}
    </span>
  )
}
