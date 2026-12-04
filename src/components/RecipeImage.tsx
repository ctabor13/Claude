import { useState } from 'react'
import { ChefHat } from 'lucide-react'
import { useImageUrl } from '../lib/images'

interface Props {
  image?: string | null
  color?: string
  alt?: string
  className?: string
  /** eager for above-the-fold heroes */
  eager?: boolean
}

/** Cover image with a colour placeholder and a soft fade-in once decoded. */
export function RecipeImage({ image, color, alt = '', className = '', eager }: Props) {
  const url = useImageUrl(image)
  const [loaded, setLoaded] = useState(false)
  return (
    <div className={`rimg ${className}`} style={{ background: color || 'var(--surface-3)' }}>
      {url ? (
        <img
          src={url}
          alt={alt}
          draggable={false}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          className={loaded ? 'in' : ''}
          onLoad={() => setLoaded(true)}
          ref={(el) => {
            if (el?.complete && el.naturalWidth && !loaded) setLoaded(true)
          }}
        />
      ) : (
        <div className="rimg-empty">
          <ChefHat size={34} strokeWidth={1.6} />
        </div>
      )}
    </div>
  )
}
