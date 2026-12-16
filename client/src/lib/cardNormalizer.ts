const DEFAULT_NEW_INTERVALS = Object.freeze({ '1': '1m', '2': '5m', '3': '10m', '4': '4d' });

const DEFAULT_PRACTICE_SUMMARY = Object.freeze({
  total_attempts: 0,
  drill_correct: 0,
  mcq_count: 0,
  mcq_correct: 0,
  typing_count: 0,
  typing_correct: 0,
  listening_count: 0,
  listening_correct: 0,
  has_hybrid_drill: false,
  has_practice: false,
  last_practiced: null,
});

const DEFAULT_STATS = Object.freeze({
  total: 0,
  correct: 0,
  wrong: 0,
  encounter_count: 0,
  card_count: 0,
  flashcard_count: 0,
  mcq_count: 0,
  mcq_correct: 0,
  typing_count: 0,
  typing_correct: 0,
  listening_count: 0,
  listening_correct: 0,
  total_practice: 0,
  consecutive_correct: 0,
  last_answered: null,
});

const DEFAULT_FRESH_FSRS = Object.freeze({
  state: 0,
  stability: null,
  difficulty: null,
  due: null,
  last_review: null,
  intervals: DEFAULT_NEW_INTERVALS,
});

const EMPTY_OPTIONS: readonly any[] = Object.freeze([]);

/**
 * Restore omitted default fields on trimmed card payloads so all UI components
 * receive the exact expected shape with zero undefined access risk.
 */
export function normalizePlayCard<T extends Record<string, any>>(q: T): T {
  if (!q) return q;
  if (!q.front && q.content) (q as any).front = q.content;
  if (!q.content && q.front) (q as any).content = q.front;
  if (!q.explanation && q.back) (q as any).explanation = q.back;
  if (!q.image && q.back_img) (q as any).image = q.back_img;
  if (!q.audio && q.front_audio_url) (q as any).audio = q.front_audio_url;
  if (!q.options) (q as any).options = EMPTY_OPTIONS;
  if (q.box_level === undefined) (q as any).box_level = 1;
  if (q.is_ignored === undefined) (q as any).is_ignored = false;
  if (q.is_starred === undefined) (q as any).is_starred = false;
  if (!q.practice_summary) (q as any).practice_summary = DEFAULT_PRACTICE_SUMMARY;
  if (!q.stats) (q as any).stats = DEFAULT_STATS;
  if (!q.fsrs) (q as any).fsrs = DEFAULT_FRESH_FSRS;
  return q;
}

export function normalizePlayCards<T extends Record<string, any>>(cards: T[]): T[] {
  if (!Array.isArray(cards)) return [];
  for (let i = 0; i < cards.length; i++) {
    normalizePlayCard(cards[i]);
  }
  return cards;
}

/**
 * Filter cached full-deck cards by sub-lesson column & value client-side in O(N) without server round-trip.
 */
export function filterCardsBySubLesson<T extends Record<string, any>>(
  cards: T[],
  subCol?: string | null,
  subVal?: string | null
): T[] {
  if (!Array.isArray(cards) || !subCol || subVal === null || subVal === undefined) {
    return cards;
  }
  const cleanTarget = String(subVal).trim();
  const isEmptyTarget = cleanTarget === '__empty__';
  return cards.filter((c) => {
    const othersVal = c?.others && typeof c.others === 'object' ? c.others[subCol] : undefined;
    const rawVal = othersVal !== undefined ? othersVal : c?.[subCol];
    const strVal = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : '';
    return isEmptyTarget ? strVal === '' : strVal === cleanTarget;
  });
}

/**
 * Merge fresh per-user mastery/stats from /play-state onto cached static deck cards.
 */
export function mergePlayStateIntoCards(
  cachedCards: Record<string, any>[],
  masteryMap: Record<string, any>
): Record<string, any>[] {
  const out = new Array(cachedCards.length);
  for (let i = 0; i < cachedCards.length; i++) {
    const raw = cachedCards[i];
    const m = masteryMap?.[String(raw.id)];
    const card: Record<string, any> = {
      ...raw,
      box_level: m ? m.box_level : 1,
      is_ignored: m ? Boolean(m.is_ignored) : false,
      is_starred: m ? Boolean(m.is_starred) : false,
      stats: m?.stats || DEFAULT_STATS,
      practice_summary: m?.practice_summary || DEFAULT_PRACTICE_SUMMARY,
      fsrs: m?.fsrs || DEFAULT_FRESH_FSRS,
    };
    out[i] = normalizePlayCard(card);
  }
  return out;
}
