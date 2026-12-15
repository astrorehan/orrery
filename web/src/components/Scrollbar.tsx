// A glass scroll thumb drawn over the content. Native scrollbars are hidden
// (base.css), so no gutter is reserved and nothing shifts. The thumb shows
// while scrolling or when the pointer nears the edge, and it can be dragged.
// Keyboard, wheel and touch scrolling stay native.

import { useEffect, useRef, type ReactNode, type HTMLAttributes } from 'react'

type Axis = 'x' | 'y'

function attach(thumb: HTMLElement, area: HTMLElement | null, axis: Axis) {
  const page = area === null
  const scroller = () => (page ? document.scrollingElement ?? document.documentElement : area!)
  let hide = 0
  let drag: { start: number; from: number } | null = null

  function metrics() {
    const el = scroller()
    const view = page ? (axis === 'y' ? window.innerHeight : window.innerWidth) : axis === 'y' ? el.clientHeight : el.clientWidth
    const total = axis === 'y' ? el.scrollHeight : el.scrollWidth
    const position = page ? (axis === 'y' ? window.scrollY : window.scrollX) : axis === 'y' ? el.scrollTop : el.scrollLeft
    return { el, view, total, position }
  }

  function layout() {
    const { view, total, position } = metrics()
    if (total <= view + 1) {
      thumb.hidden = true
      return
    }
    thumb.hidden = false
    const size = Math.max(36, (view * view) / total)
    const offset = (position / (total - view)) * (view - size)
    if (axis === 'y') {
      thumb.style.height = size + 'px'
      thumb.style.transform = `translate3d(0, ${offset + (page ? 0 : position)}px, 0)`
    } else {
      thumb.style.width = size + 'px'
      thumb.style.transform = `translate3d(${offset + (page ? 0 : position)}px, 0, 0)`
    }
  }

  function show() {
    thumb.dataset.active = ''
    window.clearTimeout(hide)
    hide = window.setTimeout(() => { if (!drag) delete thumb.dataset.active }, 1000)
  }

  const onScroll = () => {
    layout()
    show()
  }
  const onPointer = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    if (page) {
      if (window.innerWidth - event.clientX < 20) show()
    } else show()
  }
  const down = (event: PointerEvent) => {
    const { position } = metrics()
    drag = { start: axis === 'y' ? event.clientY : event.clientX, from: position }
    thumb.dataset.drag = ''
    thumb.setPointerCapture(event.pointerId)
    event.preventDefault()
  }
  const move = (event: PointerEvent) => {
    if (!drag) return
    const { el, view, total } = metrics()
    const size = axis === 'y' ? thumb.offsetHeight : thumb.offsetWidth
    const delta = ((axis === 'y' ? event.clientY : event.clientX) - drag.start) * (total - view) / Math.max(1, view - size)
    const target = drag.from + delta
    if (page) window.scrollTo(axis === 'y' ? { top: target } : { left: target })
    else if (axis === 'y') el.scrollTop = target
    else el.scrollLeft = target
  }
  const up = () => {
    drag = null
    delete thumb.dataset.drag
    show()
  }

  const target: EventTarget = page ? window : area!
  target.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', layout)
  const hover = page ? document : area!
  hover.addEventListener('pointermove', onPointer as EventListener, { passive: true })
  thumb.addEventListener('pointerdown', down)
  thumb.addEventListener('pointermove', move)
  thumb.addEventListener('pointerup', up)
  thumb.addEventListener('pointercancel', up)
  const resize = new ResizeObserver(layout)
  resize.observe(page ? document.body : area!)
  if (!page && area!.firstElementChild) resize.observe(area!.firstElementChild)
  layout()

  return () => {
    window.clearTimeout(hide)
    target.removeEventListener('scroll', onScroll)
    window.removeEventListener('resize', layout)
    hover.removeEventListener('pointermove', onPointer as EventListener)
    thumb.removeEventListener('pointerdown', down)
    thumb.removeEventListener('pointermove', move)
    thumb.removeEventListener('pointerup', up)
    thumb.removeEventListener('pointercancel', up)
    resize.disconnect()
  }
}

/** The page's scrollbar. Render once. */
export function PageScrollbar() {
  const thumb = useRef<HTMLDivElement>(null)
  useEffect(() => attach(thumb.current!, null, 'y'), [])
  return <div className="scroll-thumb" ref={thumb} aria-hidden="true" hidden />
}

/** A scrollable box with the same overlay thumb. */
export function ScrollArea({ axis = 'y', children, className = '', ...props }: {
  axis?: Axis
  children: ReactNode
} & HTMLAttributes<HTMLDivElement>) {
  const area = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  useEffect(() => attach(thumb.current!, area.current!, axis), [axis])
  return (
    <div ref={area} className={`scroll-area ${className}`} {...props}>
      {children}
      <div className="scroll-thumb" data-axis={axis} ref={thumb} aria-hidden="true" hidden />
    </div>
  )
}
