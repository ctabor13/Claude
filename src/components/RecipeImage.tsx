import { useRef, useState } from 'react'
import { ChefHat } from 'lucide-react'
import { useImageUrl } from '../lib/images'
import { healRemoteImage } from '../lib/imageHeal'

interface Props {
  image?: string | null
  color?: string
  alt?: string
  className?: string
  /** eager for above-the-fold heroes */
  eager?: boolean
}

/** URLs that have finished loading once this session: they show at once, with no fade, wherever they appear next. */
const seen = new Set<string>()

/** Cover image with a colour placeholder and a soft fade-in the first time it loads. */
export function RecipeImage({ image, color, alt = '', className = '', eager }: Props) {
  const url = useImageUrl(image)
  const [loaded, setLoaded] = useState(() => !!url && seen.has(url))
  // Known images skip the fade (a hero mid-morph must never flash its placeholder colour). Decided once
  // per URL, so an image that is fading in right now finishes its fade.
  const first = useRef<{ url?: string; instant: boolean }>({ url: undefined, instant: false })
  if (first.current.url !== url) first.current = { url, instant: !!url && seen.has(url) }
  const instant = first.current.instant
  const done = () => {
    if (url) seen.add(url)
    if (!loaded) setLoaded(true)
  }
  return (
    <div className={`rimg ${className}`} style={{ background: color || 'var(--surface-3)' }}>
      {url ? (
        <img
          src={url}
          alt={alt}
          draggable={false}
          // Image hosts that refuse other sites' pages (hotlink protection) let a request with no page through.
          referrerPolicy="no-referrer"
          loading={eager ? 'eager' : 'lazy'}
          decoding={instant ? 'sync' : 'async'}
          className={loaded || instant ? (instant ? 'in now' : 'in') : ''}
          onLoad={done}
          onError={() => healRemoteImage(image)}
          ref={(el) => {
            if (el?.complete && el.naturalWidth && !loaded) done()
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
