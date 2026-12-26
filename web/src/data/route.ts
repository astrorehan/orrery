// Where in the site an address points. No imports from the page, so
// web/test/route.test.ts checks it without a browser.
//
//   #/app                              treasuries: yours, and the examples
//   #/new?kind=prizes                  open one
//   #/t/<address>[/<section>]          one treasury
//   #/t/<address>/networks/<tab>       or a network's window, over the tab it was opened from
//
// `#/treasury/…` was the live treasury's address before there could be others.

export const SECTIONS = ['overview', 'payouts', 'activity', 'people', 'networks'] as const
export type SectionId = (typeof SECTIONS)[number]
export const NETWORK_TABS = ['balances', 'transfers', 'helpers'] as const
export type NetworkTab = (typeof NETWORK_TABS)[number]

export interface Place {
  id: string
  section: SectionId
  tab: NetworkTab
  /** The network whose window is open. */
  pocket?: string
}

const isIn = <T extends string>(list: readonly T[], name?: string): name is T => (list as readonly string[]).includes(name ?? '')

/** The old sections, and what holds their contents now. */
const OLD: Record<string, [SectionId, string?]> = { pockets: ['networks'], payments: ['people'], movers: ['networks', 'helpers'] }

/** The tab under a window that was opened from a link. */
let lastTab: NetworkTab = 'balances'

/** `['t', 'CA…', 'payouts']` as a place in a treasury; undefined for any other page. */
export function placeOf(route: string[], live: string): Place | undefined {
  const [page, ...parts] = route.map(part => decodeURIComponent(part))
  let [id, section, rest]: (string | undefined)[] = parts
  if (page === 'treasury') {
    const name = id
    id = live
    if (!name || isIn(SECTIONS, name)) section = name
    else [section, rest] = OLD[name] ?? ['networks', name]
  } else if (page !== 't' || !id) return undefined
  if (section !== undefined && !isIn(SECTIONS, section)) return undefined
  if (section !== 'networks') return { id, section: section ?? 'overview', tab: lastTab }
  if (rest === undefined || isIn(NETWORK_TABS, rest)) lastTab = rest ?? 'balances'
  return { id, section, tab: lastTab, pocket: isIn(NETWORK_TABS, rest) ? undefined : rest }
}

/** The address of a treasury, or of a part of it. */
export const treasuryHref = (id: string, section: SectionId = 'overview', rest?: string) =>
  ['#/t', id, ...(section === 'overview' ? [] : [section]), ...(rest ? [encodeURIComponent(rest)] : [])].join('/')

/** The replay follows one recorded treasury, including after a migration. */
export const REPLAY_HUB = 'CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP'
export const isSpeaker = (treasury: string, payout: string) => treasury === REPLAY_HUB && payout === '4'

const SITE = 'useorrery.xyz'
const DOCS = `docs.${SITE}`

/** `#/docs/laws` → `['docs', 'laws']`. The docs' own address opens on them. */
export function routeOf(host: string, hash: string): string[] {
  if (host === DOCS && hash === '') return ['docs']
  return hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean)
}

/** Where a page lives when it is on the other of the site's two addresses. The
 *  docs have their own; accounts are kept per address, so the app stays on one.
 *  Any other host (a local build, the console, GitHub Pages) serves both. */
export function elsewhere(host: string, hash: string): string | undefined {
  const home = routeOf(host, hash)[0] === 'docs' ? DOCS : SITE
  return (host === SITE || host === DOCS) && host !== home ? `https://${home}/${hash}` : undefined
}

/** What follows `?` in the address. */
export const queryOf = (hash: string) => new URLSearchParams(hash.split('?')[1] ?? '')
