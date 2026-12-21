// From Lumen (UI Collection #001): the notched number card.
import type { CSSProperties } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Chip, Orb } from './Glass'
import '../styles/stat.css'

export interface Metric {
  title: string
  label: string
  value: number | string
  unit: string
  link: string
  color: 'blue' | 'indigo' | 'aqua'
  /** Lumen's orb with a line icon, or (Orrery) a glossy 3D picture in the notch. */
  icon?: LucideIcon
  art?: string
  actionIcon: LucideIcon
}

interface StatCardProps {
  metric: Metric
  order?: number
  onInspect: () => void
}

export function StatCard({ metric, order = 0, onInspect }: StatCardProps) {
  const { title, label, value, unit, link, icon: Icon, art, actionIcon: Action, color } = metric
  return (
    <button type="button" className={`lm-stat lm-stat-${color}`}
      style={{ '--order': order } as CSSProperties} onClick={onInspect}>
      <span className="lm-stat-inner">
        <span className="lm-stat-ghost" aria-hidden="true">{value}</span>
        <span className="lm-stat-heading">
          <Chip tone="tint">{label}</Chip>
          <span>{title}</span>
        </span>
        <span className="lm-stat-reading">
          <strong>{value}</strong>
          <span>{unit.replace(' ', '\n')}</span>
        </span>
        <span className="lm-stat-action"><Chip tone="paper"><Action />{link}</Chip></span>
      </span>
      {art ? <img className="lm-stat-art" src={art} alt="" aria-hidden="true" draggable={false} />
        : Icon && <Orb tone="accent"><Icon /></Orb>}
    </button>
  )
}
