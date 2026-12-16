/**
 * Schedule non-critical play-data batch prefetching after the first card is
 * visible. The delay keeps it from competing with initial render/audio, and
 * requestIdleCallback (when available) keeps it off the study interaction path.
 */
export function scheduleIdlePrefetch(task: () => void, delayMs = 1500): () => void {
  let cancelled = false
  let idleId: number | null = null

  const timer = window.setTimeout(() => {
    if (cancelled) return
    const requestIdle = (window as any).requestIdleCallback as
      | ((callback: () => void, options?: { timeout: number }) => number)
      | undefined

    if (requestIdle) {
      idleId = requestIdle(() => {
        if (!cancelled) task()
      }, { timeout: 3000 })
    } else {
      task()
    }
  }, delayMs)

  return () => {
    cancelled = true
    window.clearTimeout(timer)
    if (idleId !== null && typeof (window as any).cancelIdleCallback === 'function') {
      ;(window as any).cancelIdleCallback(idleId)
    }
  }
}
