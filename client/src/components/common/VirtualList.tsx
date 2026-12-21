import React, { useEffect, useMemo, useRef, useState } from 'react'

interface VirtualListProps<T> {
  items: T[]
  /** Scrollable ancestor that owns the scrollbar. */
  scrollRef: React.RefObject<HTMLElement | null>
  getKey: (item: T, index: number) => string | number
  renderItem: (item: T, index: number) => React.ReactNode
  /** Estimated row height (px) before a row is measured. */
  estimateHeight?: number
  /** Vertical gap between rows (px), replaces space-y. */
  gap?: number
  overscan?: number
  /** At or below this many items, render everything (exact legacy layout). */
  renderAllThreshold?: number
  className?: string
}

/**
 * Minimal windowing list with dynamic row heights (measured via
 * ResizeObserver, cached per item key). No external dependency.
 * Rows are absolutely positioned inside a spacer of the total height,
 * so the existing scroll container keeps its scrollbar and behaviour.
 */
export function VirtualList<T>({
  items,
  scrollRef,
  getKey,
  renderItem,
  estimateHeight = 76,
  gap = 6,
  overscan = 6,
  renderAllThreshold = 80,
  className,
}: VirtualListProps<T>) {
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const [heightVersion, setHeightVersion] = useState(0)
  const heightsRef = useRef(new Map<string | number, number>())
  const observersRef = useRef(new Map<string | number, ResizeObserver>())

  const virtualized = items.length > renderAllThreshold

  // Track scroll position + viewport size of the scroll container.
  useEffect(() => {
    if (!virtualized) return
    const el = scrollRef.current
    if (!el) return
    let raf = 0
    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setScrollTop(el.scrollTop))
    }
    const ro = new ResizeObserver(() => setViewportHeight(el.clientHeight))
    ro.observe(el)
    setViewportHeight(el.clientHeight)
    setScrollTop(el.scrollTop)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      el.removeEventListener('scroll', onScroll)
    }
  }, [scrollRef, virtualized])

  // Drop cached heights for keys no longer present (filter/limit changes).
  useEffect(() => {
    const keys = new Set(items.map((item, i) => getKey(item, i)))
    let changed = false
    heightsRef.current.forEach((_, key) => {
      if (!keys.has(key)) {
        heightsRef.current.delete(key)
        changed = true
      }
    })
    if (changed) setHeightVersion((v) => v + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  useEffect(() => {
    const observers = observersRef.current
    return () => {
      observers.forEach((ro) => ro.disconnect())
      observers.clear()
    }
  }, [])

  const { offsets, totalHeight } = useMemo(() => {
    void heightVersion
    const offs = new Array<number>(items.length)
    let acc = 0
    for (let i = 0; i < items.length; i++) {
      offs[i] = acc
      const h = heightsRef.current.get(getKey(items[i], i)) ?? estimateHeight
      acc += h + gap
    }
    return { offsets: offs, totalHeight: Math.max(0, acc - gap) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, estimateHeight, gap, heightVersion])

  if (!virtualized) {
    return (
      <div className={className} style={{ display: 'flex', flexDirection: 'column', gap }}>
        {items.map((item, i) => (
          <React.Fragment key={getKey(item, i)}>{renderItem(item, i)}</React.Fragment>
        ))}
      </div>
    )
  }

  // Binary search first row whose bottom edge is below scrollTop.
  let lo = 0
  let hi = items.length - 1
  let start = items.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const h = heightsRef.current.get(getKey(items[mid], mid)) ?? estimateHeight
    if (offsets[mid] + h >= scrollTop) {
      start = mid
      hi = mid - 1
    } else {
      lo = mid + 1
    }
  }
  start = Math.max(0, start - overscan)
  const viewBottom = scrollTop + (viewportHeight || estimateHeight * 10)
  let end = start
  while (end < items.length && offsets[end] <= viewBottom) end++
  end = Math.min(items.length, end + overscan)

  const measureRef = (key: string | number) => (node: HTMLDivElement | null) => {
    const existing = observersRef.current.get(key)
    if (existing) {
      existing.disconnect()
      observersRef.current.delete(key)
    }
    if (!node) return
    const ro = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height
      if (h && Math.abs((heightsRef.current.get(key) ?? 0) - h) > 0.5) {
        heightsRef.current.set(key, h)
        setHeightVersion((v) => v + 1)
      }
    })
    ro.observe(node)
    observersRef.current.set(key, ro)
  }

  const rows: React.ReactNode[] = []
  for (let i = start; i < end; i++) {
    const key = getKey(items[i], i)
    rows.push(
      <div
        key={key}
        ref={measureRef(key)}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          transform: `translateY(${offsets[i]}px)`,
        }}
      >
        {renderItem(items[i], i)}
      </div>,
    )
  }

  return (
    <div className={className} style={{ position: 'relative', height: totalHeight }}>
      {rows}
    </div>
  )
}
