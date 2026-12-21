// Stale-while-revalidate cache for homepage data: render the last known
// dashboard/roadmap immediately on revisit, then refresh in background.
// Stored in IndexedDB (not localStorage) with a 7-day expiry; cleared when
// auth restore finds no logged-in user.
const DB_NAME = 'vocaburn-home-cache'
const STORE = 'kv'
const KEY = 'home-v1'
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export interface HomeCache {
  savedAt: number
  dashboard?: any
  roadmapDecks?: any
  todayReview?: any
  globalFocus?: any
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function loadHomeCache(): Promise<HomeCache | null> {
  try {
    const db = await openDb()
    const value = await new Promise<any>((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get(KEY)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    if (!value || Date.now() - value.savedAt > MAX_AGE_MS) return null
    return value as HomeCache
  } catch {
    return null
  }
}

let pending: HomeCache | null = null
let timer: ReturnType<typeof setTimeout> | null = null

export function saveHomeCache(partial: Partial<HomeCache>) {
  pending = { ...(pending || { savedAt: Date.now() }), ...partial, savedAt: Date.now() }
  if (timer) clearTimeout(timer)
  timer = setTimeout(async () => {
    const snapshot = pending
    pending = null
    if (!snapshot) return
    try {
      // Merge with what is already stored so partial saves keep other keys.
      const existing = await loadHomeCache()
      const db = await openDb()
      const merged = { ...(existing || {}), ...snapshot }
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite')
        tx.objectStore(STORE).put(merged, KEY)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    } catch { /* cache is best-effort */ }
  }, 300)
}

export async function clearHomeCache() {
  try {
    const db = await openDb()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch { /* ignore */ }
}
