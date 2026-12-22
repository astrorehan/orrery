// From Lumen (UI Collection #001): copy with a fallback for plain-HTTP previews.
import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'

// HTTPS supports the Clipboard API. A private-network HTTP preview also
// needs the browser's selection-based copy path, including inside a dialog.
export async function copyValue(value: string): Promise<boolean> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch { /* Try a selected text field next. */ }
  }

  const text = document.createElement('textarea')
  text.value = value
  text.readOnly = true
  text.style.cssText = 'position:fixed;left:-100vw;top:0;opacity:0'
  const previous = document.activeElement
  const root = document.querySelector('dialog[open]') ?? document.body
  root.append(text)
  text.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    text.remove()
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
  }
}

export function CopyButton({ value, name, withText = false, onCopied }: { value: string; name: string; withText?: boolean | string; onCopied?: () => void }) {
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(''), 2100)
    return () => window.clearTimeout(timeout)
  }, [notice])
  return (
    <button type="button" className={`lm-copy${withText ? ' with-text' : ''}`}
      aria-label={'Copy ' + name} title={'Copy ' + name}
      onClick={async () => {
        const copied = await copyValue(value)
        setNotice(copied ? 'Copied' : 'Select the text to copy it')
        if (copied) onCopied?.()
      }}>
      {notice === 'Copied' ? <Check size={17} /> : <Copy size={16} />}
      {withText === true ? 'Copy' : withText}
      <span role="status">{notice}</span>
    </button>
  )
}
