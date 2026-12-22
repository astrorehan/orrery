// Numbers, addresses and times as the site shows them.

import { BPS, U, type Payee } from './model.ts'

const formats = new Map<string, Intl.NumberFormat>()
function number(min: number, max: number) {
  const key = min + ':' + max
  let format = formats.get(key)
  if (!format) {
    format = new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max })
    formats.set(key, format)
  }
  return format
}

/**
 * Stroops (7 decimals) as USDC: `99450550n` → `9.95`. Small values keep 4
 * decimals, and dust all 7, so a value that is not zero never reads as zero.
 */
export function usdc(stroops: bigint, digits?: number): string {
  const value = Number(stroops) / Number(U)
  const size = Math.abs(value)
  const places = digits ?? (value === 0 || size >= 0.1 ? 2 : size >= 0.0001 ? 4 : 7)
  return number(places, places).format(value)
}

export const CENT = 100_000n
/** What somebody still has to put in, to the cent above: the cent below would not cover it. */
export const centUp = (stroops: bigint) => (stroops + CENT - 1n) / CENT * CENT

/** Every decimal there is, without trailing zeros: `10098500n` → `1.00985`. */
export const usdcExact = (stroops: bigint) => exact(stroops, 7)

/** Worked out on the integer, so no digit is lost to floating point however large the amount. */
function exact(units: bigint, decimals: number): string {
  const one = 10n ** BigInt(decimals)
  const size = units < 0n ? -units : units
  const fraction = (size % one).toString().padStart(decimals, '0').replace(/0+$/, '').padEnd(2, '0')
  return `${units < 0n ? '-' : ''}${(size / one).toLocaleString('en-US')}.${fraction}`
}

/** Stroops as a plain decimal for files, with no grouping: `-20500000n` → `-2.05`. */
export function usdcPlain(stroops: bigint): string {
  const a = stroops < 0n ? -stroops : stroops
  const cents = (a % U).toString().padStart(7, '0').replace(/0+$/, '').padEnd(2, '0')
  return `${stroops < 0n ? '-' : ''}${a / U}.${cents}`
}

/**
 * An amount as people write it, in digits and a point: `$1,000.50` and
 * `1.000,50` → `1000.50`, `2,5` → `2.5`. A comma before three digits groups
 * them, as it does everywhere on the site.
 */
export function plainAmount(text: string): string | undefined {
  const bare = text.trim().replace(/^\$\s*|\s*USDC$/gi, '')
  if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(bare)) return bare.replaceAll(',', '')
  if (/^[1-9]\d{0,2}(?:\.\d{3})+,\d+$/.test(bare)) return bare.replaceAll('.', '').replace(',', '.')
  return /^\d*[.,]?\d*$/.test(bare) && /\d/.test(bare) ? bare.replace(',', '.').replace(/^\./, '0.') : undefined
}

/** D and gains are weighted stroops (stroops × basis points); below one stroop, still not zero. */
export const weighted = (value: bigint, digits?: number) =>
  value > 0n && value < BPS ? '< 0.0000001' : usdc(value / BPS, digits)

/** A USDC balance with 6 decimals (EVM). */
export const usdc6 = (units: bigint, digits?: number) => usdc(units * 10n, digits)

/** An amount with 6 decimals (EVM) exactly, as an invoice states it: `10000n` → `0.01`, `1234567n` → `1.234567`. */
export const usdc6Exact = (units: bigint) => exact(units, 6)

/** An address, short. The word joiner after the dots keeps it on one line. */
export const short = (value: string, head = 4, tail = 4) =>
  value.length <= head + tail + 1 ? value : value.slice(0, head) + '…\u2060' + value.slice(-tail)

/** Someone's address, short. A 0x one is stored padded to 32 bytes. */
export const shortOf = (p: Payee) => p.tag === 'Stellar' ? short(p.address) : short(`0x${p.address.slice(-40)}`, 6, 4)

export const shortHash = (hash: string) => hash.startsWith('0x') ? hash.slice(0, 10) + '…' : hash.slice(0, 8) + '…'

/** Seconds in words, e.g. `1 h 5 min`. No-break spaces keep a duration on one line. */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return s + '\u00a0s'
  // Whole minutes first, then hours: 5 h 59.6 min reads 6 h, never 5 h 60 min.
  const minutes = Math.round(s / 60)
  if (minutes < 60) return minutes + '\u00a0min'
  if (minutes < 1440) {
    const h = Math.floor(minutes / 60)
    const m = minutes % 60
    return m ? `${h}\u00a0h\u00a0${m}\u00a0min` : `${h}\u00a0h`
  }
  return Math.round(s / 86_400) + '\u00a0d'
}

/** How often something repeats: `daily`, `every 14 d`. */
export const often = (seconds: number) => seconds === 86_400 ? 'daily' : seconds === 604_800 ? 'weekly' : `every ${duration(seconds)}`

export const ago = (seconds: number) => seconds < 5 ? 'just now' : duration(seconds) + ' ago'

/** Countdown text: `2:05` under an hour, otherwise a duration. */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  if (s >= 3600) return duration(s)
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

const utc = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })

export const clockUtc = (unixSeconds: number) => utc.format(unixSeconds * 1000) + ' UTC'
export const dateUtc = (unixSeconds: number) => day.format(unixSeconds * 1000) + ', ' + clockUtc(unixSeconds)

const local = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
const localYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** A time on the visitor's own clock: `14 Jan, 17:00`, or `14 Jan 2028` when it is in another year. */
export function when(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000)
  const far = Math.abs(date.getTime() - Date.now()) > 330 * 86_400_000
  return (far ? localYear : local).format(date)
}

/** The visitor's time zone at a time, as an offset: `UTC+8`, `UTC+5:30`. */
export function zone(unixSeconds = Date.now() / 1000): string {
  const minutes = -new Date(unixSeconds * 1000).getTimezoneOffset()
  const [hours, rest] = [Math.floor(Math.abs(minutes) / 60), Math.abs(minutes) % 60]
  return minutes ? `UTC${minutes > 0 ? '+' : '−'}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}` : 'UTC'
}
