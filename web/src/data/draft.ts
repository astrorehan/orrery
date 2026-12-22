// What was begun on a treasury in this browser and waits for somebody else: an
// owner's plan until it is signed, since a winner who is asked for an address
// may take days to answer; and that answer, so that the link they were asked
// with shows them their payout afterwards.

export interface Begun {
  label: string
  to: string
  amount: string
  /** The network of a 0x address, once it is picked. */
  domain?: number
  /** Somebody was sent a link that asks for this address. */
  asked?: boolean
  /** The first approval after opening a split. Its reply may have been lost. */
  firstBill?: boolean
}

/** Where somebody asked to be paid; `on` is the network's name, when it is not Stellar. */
export interface Reply { to: string; on?: string }

function read<T>(key: string): T | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T ?? undefined } catch { return undefined }
}
function write(key: string, value: unknown) {
  try {
    if (value === undefined) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch { /* It lasts as long as its window. */ }
}

const planKey = (treasury: string) => `orrery.plan.${treasury}`
export const begun = (treasury: string): Begun[] =>
  (read<Partial<Begun>[]>(planKey(treasury)) ?? []).map(({ label = '', to = '', amount = '', domain, asked, firstBill }) => ({ label, to, amount, domain, asked, firstBill }))
export function keepPlan(treasury: string, rows: Begun[]) {
  const worth = rows.filter(r => r.label.trim() || r.to.trim() || r.amount.trim())
  write(planKey(treasury), worth.length ? worth.map(({ label, to, amount, domain, asked, firstBill }) => ({ label, to, amount, domain, asked, firstBill })) : undefined)
}

/** The button that starts a plan, or goes on with the one that waits. */
export const toPlan = (treasury: string) => (begun(treasury).length ? 'Finish your plan' : 'Plan a payout')

const replyKey = (treasury: string, what: string) => `orrery.reply.${treasury}.${what}`
export const replyTo = (treasury: string, what: string) => read<Reply>(replyKey(treasury, what))
export const keepReply = (treasury: string, what: string, reply: Reply) => write(replyKey(treasury, what), reply)
