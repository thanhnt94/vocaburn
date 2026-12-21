import { parseUTCDate } from '@/lib/flashcard-utils'

export interface NextCardQuestion {
  id?: number | string
  is_ignored?: boolean
  fsrs?: {
    state?: number
    last_review?: string | null
    first_learned?: string | null
    due?: string | null
    stability?: number
  } | null
}

export interface LocalNextCardResult {
  next_index: number
  card_id?: number | string
  phase?: string
  is_all_completed?: boolean
  message?: string
  due_count?: number
  total_due?: number
  unlearned_count?: number
  total_cards?: number
  learned_cards?: number
  next_due_in_seconds?: number
  next_due_text?: string
  next_due_date?: string | null
}

export interface LocalNextCardParams {
  questions: NextCardQuestion[]
  mode: string
  scope: 'all' | 'review' | 'new'
  stepType?: string
  answeredIndexes: number[]
  answeredIds: (number | string)[]
  currentIndex: number
  currentCardId?: number | string | null
  randomEnabled: boolean
  roadmapStatus?: { pipeline?: { type?: string; overdue_days?: number; overdue_hours?: number }[] } | null
}

export function formatDurationShortLocal(waitSec: number): string {
  const hours = Math.floor(waitSec / 3600)
  const minutes = Math.floor((waitSec % 3600) / 60)
  const days = Math.floor(hours / 24)
  if (days > 0) {
    const remH = hours % 24
    return remH > 0 ? `${days}d ${remH}h` : `${days}d`
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  }
  return `${Math.max(1, minutes)}m`
}

export function pickRandomItem<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

/**
 * Selects the next card synchronously in browser memory when the full deck
 * is loaded, matching play_session.py rules to avoid blocking network hops on Next.
 */
export function pickNextCardLocal({
  questions,
  mode,
  scope,
  stepType,
  answeredIndexes,
  answeredIds,
  currentIndex,
  randomEnabled,
  roadmapStatus,
}: LocalNextCardParams): LocalNextCardResult | null {
  const total = questions?.length || 0
  if (total === 0) return null

  const targetMode = mode === 'roadmap' && stepType ? stepType : mode
  const answeredIdSet = new Set(answeredIds || [])
  const answeredIdxSet = new Set(answeredIndexes || [])
  const hasAnsweredIds = answeredIdSet.size > 0
  const isAnswered = (idx: number, q: NextCardQuestion) =>
    hasAnsweredIds ? answeredIdSet.has(q?.id as number | string) || answeredIdxSet.has(idx) : answeredIdxSet.has(idx)

  if (targetMode === 'skim' || targetMode === 'speed_skim' || targetMode === 'flip') {
    if (mode === 'roadmap' && stepType === 'speed_skim') {
      const allNew: number[] = []
      const unansweredNew: number[] = []
      for (let idx = 0; idx < total; idx++) {
        const q = questions[idx]
        if (!q || q.is_ignored) continue
        const isLearned = Boolean(q.fsrs?.last_review || (q.fsrs?.state !== undefined && q.fsrs?.state > 0))
        if (!isLearned) {
          allNew.push(idx)
          if (!isAnswered(idx, q)) unansweredNew.push(idx)
        }
      }
      if (unansweredNew.length > 0) {
        const nonCurrent = unansweredNew.filter((idx) => idx !== currentIndex)
        const pool = nonCurrent.length > 0 ? nonCurrent : unansweredNew
        const chosen = randomEnabled
          ? pickRandomItem(pool)
          : (pool.find((idx) => idx > currentIndex) ?? pool[0])
        return { next_index: chosen, card_id: questions[chosen]?.id, phase: 'speed_skim' }
      }
      if (allNew.length > 0) {
        const nonCurrent = allNew.filter((idx) => idx !== currentIndex)
        const pool = nonCurrent.length > 0 ? nonCurrent : allNew
        const chosen = randomEnabled
          ? pickRandomItem(pool)
          : (pool.find((idx) => idx > currentIndex) ?? pool[0])
        return { next_index: chosen, card_id: questions[chosen]?.id, phase: 'speed_skim' }
      }
      return {
        next_index: -1,
        phase: 'completed',
        is_all_completed: true,
        message: 'All new cards skimmed!',
      }
    }

    const allNonIgnored: number[] = []
    const learnedAll: number[] = []
    const newAll: number[] = []
    for (let idx = 0; idx < total; idx++) {
      const q = questions[idx]
      if (!q || q.is_ignored) continue
      allNonIgnored.push(idx)
      const isLearned = Boolean(q.fsrs?.last_review || (q.fsrs?.state !== undefined && q.fsrs?.state > 0))
      if (isLearned) learnedAll.push(idx)
      else newAll.push(idx)
    }

    let scopePool = allNonIgnored
    if ((scope === 'review' || (scope as string) === 'due') && learnedAll.length > 0) {
      scopePool = learnedAll
    } else if (scope === 'new' && newAll.length > 0) {
      scopePool = newAll
    }

    const unansweredAll = scopePool.filter((idx) => !isAnswered(idx, questions[idx]))
    if (unansweredAll.length > 0) {
      const nonCurrent = unansweredAll.filter((idx) => idx !== currentIndex)
      const candidates = nonCurrent.length > 0 ? nonCurrent : unansweredAll
      const isFirstPick = (answeredIndexes?.length || 0) === 0 && (answeredIds?.length || 0) === 0
      const chosen = randomEnabled
        ? pickRandomItem(candidates)
        : isFirstPick
          ? candidates[0]
          : (candidates.find((idx) => idx > currentIndex) ?? candidates[0])
      return { next_index: chosen, card_id: questions[chosen]?.id, phase: 'skim' }
    }

    let allCandidates = scopePool.filter((idx) => idx !== currentIndex)
    if (allCandidates.length === 0) allCandidates = scopePool
    if (allCandidates.length === 0) allCandidates = allNonIgnored
    if (allCandidates.length === 0) allCandidates = [0]

    const chosen = randomEnabled
      ? pickRandomItem(allCandidates)
      : (allCandidates.find((idx) => idx > currentIndex) ?? allCandidates[0])
    return { next_index: chosen, card_id: questions[chosen]?.id, phase: 'skim' }
  }

  if (targetMode === 'fsrs' || targetMode === 'fsrs_review') {
    const isRoadmapReview = targetMode === 'fsrs_review' || mode === 'roadmap'
    const nowMs = Date.now()
    const nowUtc = new Date(nowMs)
    const todayStartUtc = Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate(), 0, 0, 0, 0)
    const todayEndUtc = todayStartUtc + 86400000

    let cutoffTimeMs = nowMs
    if (isRoadmapReview) {
      const pipeline = roadmapStatus?.pipeline || []
      const fsrsStep = pipeline.find((st) => st.type === 'fsrs_review')
      let overdueDays = 1
      if (fsrsStep) {
        if (fsrsStep.overdue_days !== undefined) {
          overdueDays = Math.max(1, Number(fsrsStep.overdue_days) || 1)
        } else if (fsrsStep.overdue_hours !== undefined) {
          overdueDays = Math.max(1, Math.round((Number(fsrsStep.overdue_hours) || 24) / 24))
        }
      }
      cutoffTimeMs = todayEndUtc - (overdueDays - 1) * 86400000
    }

    const dueCards: { idx: number; dueMs: number | null; stability: number }[] = []
    const allNewCards: number[] = []
    const allLearnedCards: { idx: number; dueMs: number | null; stability: number }[] = []
    let minFutureDueMs: number | null = null

    for (let idx = 0; idx < total; idx++) {
      const q = questions[idx]
      if (!q || q.is_ignored) continue
      const m = q.fsrs
      if (!m || (m.state === 0 && !m.last_review)) {
        allNewCards.push(idx)
        continue
      }

      const dueMs = m.due ? parseUTCDate(m.due).getTime() : null
      const stability = Number(m.stability) || 0
      const info = { idx, dueMs, stability }
      allLearnedCards.push(info)

      if (isRoadmapReview) {
        if (m.first_learned && parseUTCDate(m.first_learned).getTime() >= todayStartUtc) continue
        if (m.last_review && parseUTCDate(m.last_review).getTime() >= todayStartUtc) continue
      }

      if (dueMs !== null) {
        if (dueMs <= cutoffTimeMs) {
          dueCards.push(info)
        } else if (minFutureDueMs === null || dueMs < minFutureDueMs) {
          minFutureDueMs = dueMs
        }
      }
    }

    const unansweredDue = dueCards.filter((c) => !isAnswered(c.idx, questions[c.idx]))
    if (unansweredDue.length > 0) {
      const nonCurrent = unansweredDue.filter((c) => c.idx !== currentIndex)
      const candidates = nonCurrent.length > 0 ? nonCurrent : unansweredDue
      const isFirstPick = (answeredIndexes?.length || 0) === 0 && (answeredIds?.length || 0) === 0

      let selected = candidates[0]
      if (randomEnabled) {
        if (isFirstPick && candidates.length > 1) {
          const nonFirst = candidates.filter((c) => c.idx !== 0 && c.idx !== candidates[0].idx)
          selected = pickRandomItem(nonFirst.length > 0 ? nonFirst : candidates)
        } else {
          selected = pickRandomItem(candidates)
        }
      } else {
        candidates.sort((a, b) => a.stability - b.stability || (a.dueMs ?? nowMs) - (b.dueMs ?? nowMs))
        selected = candidates[0]
      }

      return {
        next_index: selected.idx,
        card_id: questions[selected.idx]?.id,
        phase: 'review',
        due_count: unansweredDue.length,
        total_due: dueCards.length,
        unlearned_count: allNewCards.length,
        total_cards: total,
        learned_cards: allLearnedCards.length,
      }
    }

    if (isRoadmapReview) {
      const fallbackDue = minFutureDueMs ?? allLearnedCards[0]?.dueMs ?? null
      const waitSec = fallbackDue ? Math.max(60, Math.floor((fallbackDue - nowMs) / 1000)) : 600
      const waitText = fallbackDue ? formatDurationShortLocal(waitSec) : 'No cards due'
      return {
        next_index: -1,
        phase: 'completed',
        is_all_completed: true,
        next_due_in_seconds: waitSec,
        next_due_text: waitText,
        next_due_date: fallbackDue ? new Date(fallbackDue).toISOString() : null,
        due_count: 0,
        total_due: dueCards.length,
        unlearned_count: allNewCards.length,
        total_cards: total,
        learned_cards: allLearnedCards.length,
        message: allLearnedCards.length > 0 ? 'All due review cards completed!' : 'No cards due for review in this deck!',
      }
    }

    if (allNewCards.length > 0) {
      const unansweredNew = allNewCards.filter((idx) => !isAnswered(idx, questions[idx]))
      if (unansweredNew.length > 0) {
        const isFirstPick = (answeredIndexes?.length || 0) === 0 && (answeredIds?.length || 0) === 0
        const nonCurrent = unansweredNew.filter((idx) => idx !== currentIndex)
        const pool = nonCurrent.length > 0 ? nonCurrent : unansweredNew
        let nextIdx: number
        if (randomEnabled) {
          if (isFirstPick && pool.length > 1) {
            const nonFirst = pool.filter((idx) => idx !== 0 && idx !== pool[0])
            nextIdx = pickRandomItem(nonFirst.length > 0 ? nonFirst : pool)
          } else {
            nextIdx = pickRandomItem(pool)
          }
        } else {
          nextIdx = pool.find((idx) => idx > currentIndex) ?? pool[0]
        }

        return {
          next_index: nextIdx,
          card_id: questions[nextIdx]?.id,
          phase: 'new',
          due_count: 0,
          total_due: dueCards.length,
          unlearned_count: allNewCards.length,
          total_cards: total,
          learned_cards: allLearnedCards.length,
        }
      }
    }

    const fallbackDue = minFutureDueMs ?? allLearnedCards[0]?.dueMs ?? null
    const waitSec = fallbackDue ? Math.max(60, Math.floor((fallbackDue - nowMs) / 1000)) : 600
    const waitText = fallbackDue ? formatDurationShortLocal(waitSec) : '10m'
    return {
      next_index: -1,
      phase: 'completed',
      is_all_completed: true,
      next_due_in_seconds: waitSec,
      next_due_text: waitText,
      next_due_date: fallbackDue ? new Date(fallbackDue).toISOString() : null,
      due_count: 0,
      total_due: dueCards.length,
      unlearned_count: allNewCards.length,
      total_cards: total,
      learned_cards: allLearnedCards.length,
      message: 'All cards in deck learned and no cards due for review!',
    }
  }

  return null
}
