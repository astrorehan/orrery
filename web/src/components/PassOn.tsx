// Handing a link, or a line of text, to somebody else: with a phone's own
// share sheet, where people pick whom and how, or by copying it.

import { Send } from 'lucide-react'
import { CopyButton, copyValue } from '../lumen/components/Copy.tsx'

const SHEET = typeof window !== 'undefined' && !!navigator.share && window.matchMedia('(hover: none) and (pointer: coarse)').matches

/** What became of it. `dropped`: the visitor closed the share sheet. */
export async function give(what: { url: string } | { text: string }): Promise<'given' | 'copied' | 'dropped' | 'failed'> {
  if (SHEET) {
    try {
      await navigator.share(what)
      return 'given'
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'dropped'
    }
  }
  return await copyValue('url' in what ? what.url : what.text) ? 'copied' : 'failed'
}

export function PassOn({ link, text = '', name, copy }: { link?: string; text?: string; name: string; copy: string }) {
  return (
    <span className="pass-on">
      {SHEET && <button type="button" className="glass-button lm-rim head-action" onClick={() => void give(link ? { url: link } : { text })}><Send size={16} aria-hidden="true" />Send it</button>}
      <CopyButton value={link ?? text} name={name} withText={copy} />
    </span>
  )
}
