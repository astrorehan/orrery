// From Lumen (UI Collection #001): a number that counts to its value.
import { useEffect, useRef } from 'react'

const number = new Intl.NumberFormat('en-US')
export const formatNumber = (value: number) => number.format(value)

interface CounterProps {
  value: number
  reduced: boolean
  duration?: number
  delay?: number
}

export function Counter({ value, reduced, duration = 980, delay = 0 }: CounterProps) {
  const digits = useRef<HTMLSpanElement>(null)
  const last = useRef(reduced ? value : 0)

  useEffect(() => {
    const node = digits.current!
    const start = last.current
    const render = (next: number) => {
      last.current = next
      node.textContent = formatNumber(next)
    }
    if (reduced || start === value) {
      render(value)
      node.style.filter = ''
      return
    }

    let frame: number
    const from = performance.now() + (start === 0 ? delay : 0)
    const tick = (time: number) => {
      const t = Math.min(1, Math.max(0, (time - from) / duration))
      const ease = 1 - (1 - t) ** 3
      render(Math.round(start + (value - start) * ease))
      node.style.filter = t < 1 ? `blur(${.032 * (1 - t)}em)` : ''
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [delay, duration, reduced, value])

  return (
    <>
      <span className="sr-only">{formatNumber(value)}</span>
      <span aria-hidden="true" ref={digits}>{reduced ? formatNumber(value) : '0'}</span>
    </>
  )
}
