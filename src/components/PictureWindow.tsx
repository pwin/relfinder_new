import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { picturePage, pictureUrl, pictureWidth } from '@/rdf/images'

interface Props {
  /** The picture's address, as the data gives it. */
  iri: string
  title: string
  onClose: () => void
}

/**
 * A picture as large as fits, in a window over the page. It takes the focus when it opens and
 * closes when it loses it: a click anywhere else, another window, or Escape.
 */
export default function PictureWindow({ iri, title, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => ref.current?.focus(), [])
  const page = picturePage(iri)
  const src = pictureUrl(iri, pictureWidth(Math.max(innerWidth, innerHeight) * 0.9, devicePixelRatio))

  return createPortal(
    <div
      ref={ref}
      className="picture-window"
      role="dialog"
      aria-label={`Picture of ${title}`}
      tabIndex={-1}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onClose()
      }}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="picture-window-bar">
        <span className="picture-window-title">{title}</span>
        <button className="link picture-window-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
          ×
        </button>
      </div>
      {failed ? (
        <p className="picture-window-failed muted">The picture could not be loaded.</p>
      ) : (
        <img src={src} alt={title} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      )}
      <div className="picture-window-foot">
        <a href={page ?? iri} target="_blank" rel="noreferrer noopener">
          {page ? 'Its page on Wikimedia Commons, with the author and licence' : 'Open the picture on its own'}
        </a>
      </div>
    </div>,
    document.body,
  )
}
