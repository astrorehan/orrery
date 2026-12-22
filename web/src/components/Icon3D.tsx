// Orrery's glossy icons: modelled in code and rendered with Blender
// (art/render.py, see art/README.md), 256 px WebP on a transparent background.
// Decorative unless given `alt`: the text next to each one says what it means.

import antenna from '../assets/3d/antenna.webp'
import bolt from '../assets/3d/bolt.webp'
import calendar from '../assets/3d/calendar.webp'
import chart from '../assets/3d/chart.webp'
import clock from '../assets/3d/clock.webp'
import coins from '../assets/3d/coins.webp'
import comet from '../assets/3d/comet.webp'
import dollar from '../assets/3d/dollar.webp'
import graph from '../assets/3d/graph.webp'
import guardian from '../assets/3d/guardian.webp'
import invoice from '../assets/3d/invoice.webp'
import key from '../assets/3d/key.webp'
import logo from '../assets/3d/logo.webp'
import magnet from '../assets/3d/magnet.webp'
import mandate from '../assets/3d/mandate.webp'
import orbit from '../assets/3d/orbit.webp'
import passkey from '../assets/3d/passkey.webp'
import people from '../assets/3d/people.webp'
import planet from '../assets/3d/planet.webp'
import plane from '../assets/3d/plane.webp'
import robot from '../assets/3d/robot.webp'
import shield from '../assets/3d/shield.webp'
import stop from '../assets/3d/stop.webp'
import tin from '../assets/3d/tin.webp'
import trophy from '../assets/3d/trophy.webp'
import vault from '../assets/3d/vault.webp'

const ICONS = {
  antenna, bolt, calendar, chart, clock, coins, comet, dollar, graph, guardian, invoice, key,
  logo, magnet, mandate, orbit, passkey, people, planet, plane, robot, shield, stop, tin, trophy, vault,
} as const
export type IconName = keyof typeof ICONS

// The hub is 720px, the rest 256px. Keep originals available for large
// pictures and high-density displays. Smaller files come from art/thumbnails.py.
const small = import.meta.glob<string>('../assets/3d/small/*.webp', { eager: true, import: 'default' })
export function sources(name: string, src: string) {
  const at = (width: number) => small[`../assets/3d/small/${name}-${width}.webp`]
  const candidates = [128, 256].filter(width => at(width)).map(width => `${at(width)} ${width}w`)
  return [...candidates, `${src} ${name === 'hub' ? 720 : 256}w`].join(', ')
}

export function iconImage(name: IconName, size: number) {
  return { src: ICONS[name], srcSet: sources(name, ICONS[name]), sizes: `${size}px` }
}

export function Icon3D({ name, size = 48, className = '', alt = '' }: { name: IconName; size?: number; className?: string; alt?: string }) {
  return (
    <img className={`icon3d ${className}`.trim()} {...iconImage(name, size)} width={size} height={size} alt={alt}
      aria-hidden={alt ? undefined : true} loading="lazy" decoding="async" draggable={false} />
  )
}
