// From Lumen (UI Collection #001): a glass folder with papers sticking out.
// Here the whole folder is one link, a glossy picture stands in for the orb,
// and the papers say what is inside.
import { ArrowUpRight } from 'lucide-react'
import { useId } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import '../styles/folder.css'

function FolderBack() {
  const id = useId()
  return (
    <svg viewBox="0 0 360 264" fill="none" aria-hidden="true" className="lm-folder-back">
      <defs>
        <linearGradient id={id + '-face'} x1="28%" y1="0" x2="52%" y2="100%">
          <stop stopColor="var(--back-top, #91c9ff)" />
          <stop offset=".55" stopColor="var(--back-mid, #387cec)" />
          <stop offset="1" stopColor="var(--back-end, #194fc4)" />
        </linearGradient>
        <linearGradient id={id + '-rim'} x1="35%" y1="0" x2="53%" y2="100%">
          <stop stopColor="white" stopOpacity=".95" />
          <stop offset=".66" stopColor="#c2e4ff" stopOpacity=".48" />
          <stop offset="1" stopColor="#93c5ff" stopOpacity=".2" />
        </linearGradient>
      </defs>
      <path d="M1 26 Q1 1 26 1 H114 Q124 1 132 9 L148 25 Q154 31 165 31 H334 Q359 31 359 56 V239 Q359 263 335 263 H25 Q1 263 1 239 Z"
        fill={`url(#${id}-face)`} stroke={`url(#${id}-rim)`} strokeWidth="1.4" />
    </svg>
  )
}

export function Folder({ href, title, note, art, papers, order = 0, onClick, pressed }: {
  /** Without it, the folder is a button. */
  href?: string
  title: string
  note: ReactNode
  /** The picture on the pocket. */
  art: { src: string; srcSet: string; sizes: string }
  /** Up to three, the middle one highest. */
  papers: ReactNode[]
  order?: number
  onClick?: () => void
  pressed?: boolean
}) {
  const inside = (
    <>
      <FolderBack />
      <span className="lm-inserts" aria-hidden="true">
        {papers.slice(0, 3).map((paper, i) => <span key={i} className="lm-insert"><span className="lm-sheet">{paper}</span></span>)}
      </span>
      <span className="lm-pocket lm-rim">
        <span className="lm-pocket-glass" />
        <img className="lm-folder-art" {...art} alt="" draggable={false} />
        <span className="lm-folder-info">
          <span>{title}</span>
          <small>{note}</small>
        </span>
        <span className="lm-folder-arrow"><ArrowUpRight aria-hidden="true" /></span>
      </span>
    </>
  )
  return (
    <div className="lm-folder" style={{ '--order': order } as CSSProperties}>
      {href
        ? <a className="lm-folder-object" href={href} onClick={onClick}>{inside}</a>
        : <button type="button" className="lm-folder-object" onClick={onClick} aria-pressed={pressed}>{inside}</button>}
    </div>
  )
}
