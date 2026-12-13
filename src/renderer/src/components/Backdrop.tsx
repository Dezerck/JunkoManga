// Custom library backgrounds: an image layer (fill / fit / tile, blur) under a dimming layer in the theme colour.
// GIFs show a still first frame while the window is hidden or the system asks for reduced motion.
import { useEffect, useState } from 'react'
import { mediaUrl, on } from '../api'
import { useStore } from '../store'
import type { Background } from '../../../shared/settings'

export type Section = 'manga' | 'novels'

/** The background a library section shows: its own override, else the Library one, else none. */
export function sectionBackground(bgs: { library: Background; manga: Background; novels: Background }, s: Section): Background | null {
  return bgs[s].file ? bgs[s] : bgs.library.file ? bgs.library : null
}

const stills = new Map<string, Promise<string>>()
/** First frame of an animated image, as a blob URL. */
function stillOf(url: string): Promise<string> {
  let p = stills.get(url)
  if (!p) {
    p = fetch(url)
      .then((r) => r.blob())
      .then(createImageBitmap)
      .then((bmp) => {
        const c = document.createElement('canvas')
        c.width = bmp.width
        c.height = bmp.height
        c.getContext('2d')!.drawImage(bmp, 0, 0)
        return new Promise<string>((res, rej) => c.toBlob((b) => (b ? res(URL.createObjectURL(b)) : rej(new Error('still'))), 'image/png'))
      })
    stills.set(url, p)
  }
  return p
}

let windowHidden = false
on<boolean>('window:shown', (shown) => {
  windowHidden = !shown
  window.dispatchEvent(new Event('junko:window-shown'))
})

/** True while animation should stop: the window is hidden or minimized, or reduced motion is on. */
export function useMotionPaused(): boolean {
  const q = window.matchMedia('(prefers-reduced-motion: reduce)')
  const get = (): boolean => document.hidden || windowHidden || q.matches
  const [paused, setPaused] = useState(get)
  useEffect(() => {
    const h = (): void => setPaused(get())
    document.addEventListener('visibilitychange', h)
    window.addEventListener('junko:window-shown', h)
    q.addEventListener('change', h)
    return () => (document.removeEventListener('visibilitychange', h), window.removeEventListener('junko:window-shown', h), q.removeEventListener('change', h))
  }, [])
  return paused
}

export function BackgroundLayer({ bg, visible = true }: { bg: Background; visible?: boolean }) {
  const url = mediaUrl(bg.file)
  const gif = /\.gif$/i.test(bg.file)
  const paused = useMotionPaused() || !visible
  const [still, setStill] = useState<string | null>(null)
  useEffect(() => {
    if (gif) void stillOf(url).then(setStill, () => setStill(null))
  }, [url])
  const src = gif && paused ? still : url
  const size = bg.fit === 'fill' ? 'cover' : bg.fit === 'fit' ? 'contain' : 'auto'
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-200 motion-reduce:transition-none" style={{ opacity: visible ? 1 : 0 }} data-backdrop={bg.file} data-backdrop-paused={gif ? String(paused) : undefined} aria-hidden>
      {src && (
        <div
          className="absolute"
          style={{
            inset: -bg.blur * 2,
            backgroundImage: `url("${src}")`,
            backgroundSize: size,
            backgroundRepeat: bg.fit === 'tile' ? 'repeat' : 'no-repeat',
            backgroundPosition: 'center',
            filter: bg.blur ? `blur(${bg.blur}px)` : undefined
          }}
        />
      )}
      <div className="absolute inset-0 bg-surface" style={{ opacity: bg.dim / 100 }} />
    </div>
  )
}

/** Behind the library. Both sections' backgrounds stay mounted (and decoded), so switching never flashes blank. */
export function LibraryBackdrop() {
  const bgs = useStore((s) => s.settings.backgrounds)
  const section = useStore((s) => s.settings.librarySection)
  const layers = (['manga', 'novels'] as const).map((s) => ({ s, bg: sectionBackground(bgs, s) }))
  const shown = new Set<string>()
  return (
    <div className="pointer-events-none absolute inset-0" style={{ viewTransitionName: 'vt-bg' }}>
      {layers.map(({ s, bg }) => {
        // The same image for both sections is one layer.
        if (!bg || shown.has(JSON.stringify(bg))) return null
        shown.add(JSON.stringify(bg))
        const visible = JSON.stringify(sectionBackground(bgs, section)) === JSON.stringify(bg)
        return <BackgroundLayer key={s} bg={bg} visible={visible} />
      })}
    </div>
  )
}
