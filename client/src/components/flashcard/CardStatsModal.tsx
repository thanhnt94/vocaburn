import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import axios from 'axios'
import {
  X,
  Volume2,
  Clock,
  CheckCircle2,
  XCircle,
  Activity,
  Sparkles,
  Calendar,
  ExternalLink,
  Eye,
  Brain,
  CheckSquare,
  Keyboard,
  Headphones
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePreventPullToRefresh } from '@/hooks/usePreventPullToRefresh'
import { formatOverdueTime, formatRelativeTime, getMasteryPill } from '@/lib/flashcard-utils'

export interface CardStatsModalProps {
  isOpen: boolean
  onClose: () => void
  card: any
  cardIndex: number
  onPlayAudio?: () => void
  onOpenCardHub?: () => void
}

export const CardStatsModal: React.FC<CardStatsModalProps> = ({
  isOpen,
  onClose,
  card,
  cardIndex,
  onPlayAudio,
  onOpenCardHub
}) => {
  const [detailedStats, setDetailedStats] = useState<any | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const drawerRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)

  usePreventPullToRefresh({
    isOpen,
    drawerRef,
    backdropRef,
    onClose
  })

  useEffect(() => {
    if (!isOpen || !card?.id) return
    let mounted = true
    setIsLoading(true)
    axios
      .get(`/api/v1/deck/question/${card.id}/detailed-stats`)
      .then((res) => {
        if (mounted && res.data) setDetailedStats(res.data)
      })
      .catch(() => {
        // Fallback silently to local card.stats
      })
      .finally(() => {
        if (mounted) setIsLoading(false)
      })
    return () => {
      mounted = false
    }
  }, [isOpen, card?.id])

  if (!card) return null

  const displayNum = card.original_index ?? cardIndex + 1
  const logs: any[] = detailedStats?.history_logs || card.history_logs || []
  const cardStats = card.stats || {}
  const apiStats = detailedStats || {}

  // Merge API detailed-stats with card.stats and history_logs so numbers are never 0 when logs exist
  const logAgain = logs.filter((l) => l.rating === 1).length
  const logHard = logs.filter((l) => l.rating === 2).length
  const logGood = logs.filter((l) => l.rating === 3).length
  const logEasy = logs.filter((l) => l.rating === 4).length

  const again = Math.max(apiStats.again_count || 0, cardStats.again_count || 0, logAgain)
  const hard = Math.max(apiStats.hard_count || 0, cardStats.hard_count || 0, logHard)
  const good = Math.max(apiStats.good_count || 0, cardStats.good_count || 0, logGood)
  const easy = Math.max(apiStats.easy_count || 0, cardStats.easy_count || 0, logEasy)

  const sumRatings = again + hard + good + easy
  const practiceSummary = card.practice_summary || {}
  const flashcardViews = Math.max(
    apiStats.flashcard_count || 0,
    apiStats.card_count || 0,
    cardStats.flashcard_count || 0,
    cardStats.card_count || 0,
    sumRatings
  )
  const mcqViews = Math.max(apiStats.mcq_count || 0, cardStats.mcq_count || 0, practiceSummary.mcq_count || 0)
  const mcqCorrect = Math.max(apiStats.mcq_correct || 0, cardStats.mcq_correct || 0, practiceSummary.mcq_correct || 0)
  const typingViews = Math.max(apiStats.typing_count || 0, cardStats.typing_count || 0, practiceSummary.typing_count || 0)
  const typingCorrect = Math.max(apiStats.typing_correct || 0, cardStats.typing_correct || 0, practiceSummary.typing_correct || 0)
  const listeningViews = Math.max(apiStats.listening_count || 0, cardStats.listening_count || 0, practiceSummary.listening_count || 0)
  const listeningCorrect = Math.max(apiStats.listening_correct || 0, cardStats.listening_correct || 0, practiceSummary.listening_correct || 0)
  const totalPracticeViews = Math.max(
    apiStats.total_practice || 0,
    cardStats.total_practice || 0,
    practiceSummary.total_attempts || 0,
    mcqViews + typingViews + listeningViews
  )
  const otherDrillViews = Math.max(0, totalPracticeViews - (mcqViews + typingViews + listeningViews))

  const totalReviews = Math.max(
    apiStats.total_reviews || 0,
    apiStats.encounter_count || 0,
    cardStats.encounter_count || 0,
    cardStats.total || 0,
    logs.length,
    flashcardViews + totalPracticeViews
  )

  const logTimeSec = logs.reduce(
    (sum, l) => sum + (Number(l.active_time || l.time_taken || 0) || 0),
    0
  )
  const totalTimeSec = Math.round(apiStats.total_time_seconds || logTimeSec || 0)
  const avgTimeSec = Math.round(
    apiStats.avg_time_seconds || (totalReviews > 0 ? totalTimeSec / totalReviews : 0)
  )

  const stabilityVal = card.fsrs?.stability
  const difficultyVal = card.fsrs?.difficulty
  const stabilityText = stabilityVal ? `${Number(stabilityVal).toFixed(1)}d` : 'New'
  const difficultyText = difficultyVal ? `${Number(difficultyVal).toFixed(1)}/10` : 'Default'
  const overdueInfo = formatOverdueTime(card.fsrs?.due)
  const firstLearned = card.fsrs?.first_learned ? formatRelativeTime(card.fsrs.first_learned).relative : null
  const lastReviewed = card.fsrs?.last_review ? formatRelativeTime(card.fsrs.last_review).relative : null

  const cleanFrontTitle = String(card.content || card.front || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const ratingBarTotal = Math.max(1, sumRatings)

  const content = (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[2000] flex items-end sm:items-center justify-center sm:p-4 pointer-events-auto">
          <motion.div
            ref={backdropRef}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm pointer-events-auto"
          />

          <motion.div
            ref={drawerRef}
            initial={{ y: '100%', opacity: 0.9 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0.9 }}
            transition={{ type: 'spring', damping: 30, stiffness: 360 }}
            style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
            className="w-full sm:max-w-md bg-slate-50 rounded-t-[28px] sm:rounded-[28px] shadow-2xl relative z-10 overflow-hidden flex flex-col max-h-[86dvh] pointer-events-auto text-slate-800 border-t sm:border border-slate-200/80"
          >
            {/* Grabber Bar */}
            <div className="w-full flex justify-center pt-2.5 pb-2 bg-white flex-shrink-0">
              <div className="w-12 h-1 rounded-full bg-slate-300/90" />
            </div>

            {/* Light Telemetry Hero Section */}
            <div className="bg-gradient-to-b from-white via-white to-slate-50/50 border-b border-slate-200/80 text-slate-900 px-4 pb-4 pt-1 flex-shrink-0">
              {/* Top Controls */}
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/70 text-[11px] font-extrabold tabular-nums">
                    <Activity className="w-3 h-3 text-indigo-500" />
                    #{displayNum}
                  </span>
                  <div className="scale-90 origin-left">{getMasteryPill(card)}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onPlayAudio && (
                    <button
                      type="button"
                      onClick={onPlayAudio}
                      className="w-8 h-8 rounded-full bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-600 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                      title="Play audio"
                    >
                      <Volume2 className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200/80 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                    title="Close"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Card Title */}
              <h3 className="text-base sm:text-lg font-black text-slate-900 tracking-tight line-clamp-2 mb-3">
                {cleanFrontTitle || `Card #${displayNum}`}
              </h3>

              {/* 3-Column Core Telemetry Strip */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-slate-50/90 border border-slate-200/80 p-2.5 text-left">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <Eye className="w-3 h-3 text-slate-400" />
                    Total Views
                  </span>
                  <div className="text-lg font-black text-slate-900 tabular-nums mt-0.5">
                    {totalReviews}
                  </div>
                  <span className="text-[10px] font-semibold text-slate-400 tabular-nums truncate block">
                    {flashcardViews} FC · {totalPracticeViews} Prac
                  </span>
                </div>

                <div className="rounded-2xl bg-slate-50/90 border border-slate-200/80 p-2.5 text-left">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400 block">
                    Stability
                  </span>
                  <div className="text-lg font-black text-indigo-600 tabular-nums mt-0.5">
                    {stabilityText}
                  </div>
                  <span className="text-[10px] font-semibold text-slate-400 tabular-nums">
                    Diff {difficultyText}
                  </span>
                </div>

                <div className="rounded-2xl bg-slate-50/90 border border-slate-200/80 p-2.5 text-left">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400 block">
                    Schedule
                  </span>
                  <div
                    className={cn(
                      'text-lg font-black tabular-nums mt-0.5 truncate',
                      overdueInfo.overdue ? 'text-rose-600' : 'text-emerald-600'
                    )}
                  >
                    {overdueInfo.relative}
                  </div>
                  <span
                    className="text-[10px] font-semibold text-slate-400 truncate block"
                    title={overdueInfo.full}
                  >
                    {overdueInfo.overdue ? 'Overdue' : 'Upcoming'}
                  </span>
                </div>
              </div>
            </div>

            {/* Scrollable Analytics Body */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-3.5 pb-1 space-y-3 custom-scrollbar">
              {/* Time & Memory Metadata Strip */}
              <div className="grid grid-cols-2 gap-2">
                <div className="flex items-center gap-2.5 p-2.5 rounded-2xl bg-white border border-slate-200/80">
                  <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[9.5px] font-bold text-slate-400 uppercase block">
                      Study Time
                    </span>
                    <span className="text-xs font-extrabold text-slate-800 tabular-nums">
                      {totalTimeSec}s <span className="text-slate-400 font-semibold">(avg {avgTimeSec}s)</span>
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 p-2.5 rounded-2xl bg-white border border-slate-200/80">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                    <Calendar className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[9.5px] font-bold text-slate-400 uppercase block">
                      Last / First
                    </span>
                    <span className="text-xs font-extrabold text-slate-800 truncate block">
                      {lastReviewed || 'Never'} {firstLearned ? `· ${firstLearned}` : ''}
                    </span>
                  </div>
                </div>
              </div>

              {/* Views Breakdown by Study Mode */}
              <div className="p-3 rounded-2xl bg-white border border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                    Views by Mode
                  </span>
                  <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                    {totalReviews} total encounters
                  </span>
                </div>
                <div className={cn('grid gap-1.5', otherDrillViews > 0 ? 'grid-cols-5' : 'grid-cols-4')}>
                  <div className="rounded-xl bg-indigo-50/80 p-2 text-center">
                    <Brain className="w-3.5 h-3.5 text-indigo-600 mx-auto mb-0.5" />
                    <span className="text-[9px] font-extrabold text-indigo-700 uppercase block">
                      Flash
                    </span>
                    <span className="text-sm font-black text-indigo-900 tabular-nums">
                      {flashcardViews}
                    </span>
                  </div>
                  <div className="rounded-xl bg-sky-50/80 p-2 text-center">
                    <CheckSquare className="w-3.5 h-3.5 text-sky-600 mx-auto mb-0.5" />
                    <span className="text-[9px] font-extrabold text-sky-700 uppercase block">
                      MCQ
                    </span>
                    <span className="text-sm font-black text-sky-900 tabular-nums">
                      {mcqViews}
                    </span>
                    {mcqViews > 0 && (
                      <span className="text-[8.5px] font-bold text-sky-600 block tabular-nums">
                        {mcqCorrect}/{mcqViews}
                      </span>
                    )}
                  </div>
                  <div className="rounded-xl bg-emerald-50/80 p-2 text-center">
                    <Keyboard className="w-3.5 h-3.5 text-emerald-600 mx-auto mb-0.5" />
                    <span className="text-[9px] font-extrabold text-emerald-700 uppercase block">
                      Type
                    </span>
                    <span className="text-sm font-black text-emerald-900 tabular-nums">
                      {typingViews}
                    </span>
                    {typingViews > 0 && (
                      <span className="text-[8.5px] font-bold text-emerald-600 block tabular-nums">
                        {typingCorrect}/{typingViews}
                      </span>
                    )}
                  </div>
                  <div className="rounded-xl bg-amber-50/80 p-2 text-center">
                    <Headphones className="w-3.5 h-3.5 text-amber-600 mx-auto mb-0.5" />
                    <span className="text-[9px] font-extrabold text-amber-700 uppercase block">
                      Listen
                    </span>
                    <span className="text-sm font-black text-amber-900 tabular-nums">
                      {listeningViews}
                    </span>
                    {listeningViews > 0 && (
                      <span className="text-[8.5px] font-bold text-amber-600 block tabular-nums">
                        {listeningCorrect}/{listeningViews}
                      </span>
                    )}
                  </div>
                  {otherDrillViews > 0 && (
                    <div className="rounded-xl bg-rose-50/80 p-2 text-center">
                      <Sparkles className="w-3.5 h-3.5 text-rose-600 mx-auto mb-0.5" />
                      <span className="text-[9px] font-extrabold text-rose-700 uppercase block">
                        Drill
                      </span>
                      <span className="text-sm font-black text-rose-900 tabular-nums">
                        {otherDrillViews}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Rating Distribution Stacked Bar + Pills */}
              <div className="p-3 rounded-2xl bg-white border border-slate-200/80 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                    Rating Breakdown
                  </span>
                  <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                    {sumRatings} total ratings
                  </span>
                </div>

                {/* Stacked Bar */}
                <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden flex">
                  {sumRatings > 0 ? (
                    <>
                      {again > 0 && (
                        <div
                          className="h-full bg-rose-500"
                          style={{ width: `${(again / ratingBarTotal) * 100}%` }}
                        />
                      )}
                      {hard > 0 && (
                        <div
                          className="h-full bg-amber-400"
                          style={{ width: `${(hard / ratingBarTotal) * 100}%` }}
                        />
                      )}
                      {good > 0 && (
                        <div
                          className="h-full bg-indigo-500"
                          style={{ width: `${(good / ratingBarTotal) * 100}%` }}
                        />
                      )}
                      {easy > 0 && (
                        <div
                          className="h-full bg-emerald-500"
                          style={{ width: `${(easy / ratingBarTotal) * 100}%` }}
                        />
                      )}
                    </>
                  ) : (
                    <div className="h-full w-full bg-slate-200/70" />
                  )}
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { label: 'Again', val: again, cls: 'bg-rose-50 text-rose-600' },
                    { label: 'Hard', val: hard, cls: 'bg-amber-50 text-amber-700' },
                    { label: 'Good', val: good, cls: 'bg-indigo-50 text-indigo-600' },
                    { label: 'Easy', val: easy, cls: 'bg-emerald-50 text-emerald-700' }
                  ].map((r) => (
                    <div key={r.label} className={cn('rounded-xl py-1.5 px-1 text-center', r.cls)}>
                      <span className="text-[9px] font-extrabold uppercase block opacity-80">
                        {r.label}
                      </span>
                      <span className="text-sm font-black tabular-nums">{r.val}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Recent Review Timeline */}
              <div className="p-3 rounded-2xl bg-white border border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                    Review Timeline ({logs.length})
                  </span>
                  {isLoading && (
                    <span className="text-[10px] font-semibold text-indigo-500 animate-pulse">
                      Syncing...
                    </span>
                  )}
                </div>

                {logs.length === 0 ? (
                  <div className="py-5 text-center text-xs font-medium text-slate-400">
                    {isLoading ? 'Loading review history...' : 'No review logs recorded yet for this card.'}
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1 custom-scrollbar">
                    {logs.slice(0, 20).map((log: any, idx: number) => {
                      const rMap: Record<number, { name: string; cls: string }> = {
                        1: { name: 'Again', cls: 'bg-rose-50 text-rose-600' },
                        2: { name: 'Hard', cls: 'bg-amber-50 text-amber-700' },
                        3: { name: 'Good', cls: 'bg-indigo-50 text-indigo-600' },
                        4: { name: 'Easy', cls: 'bg-emerald-50 text-emerald-700' }
                      }
                      const meta = rMap[log.rating] || {
                        name: `Rate ${log.rating ?? '?'}`,
                        cls: 'bg-slate-100 text-slate-600'
                      }
                      return (
                        <div
                          key={log.id || idx}
                          className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-50/80 text-[11px]"
                        >
                          <div className="flex items-center gap-2">
                            <span className={cn('px-2 py-0.5 rounded-lg font-extrabold text-[10px]', meta.cls)}>
                              {meta.name}
                            </span>
                            <span className="font-semibold text-slate-600">
                              {log.created_at ? formatRelativeTime(log.created_at).relative : 'Recent'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 font-bold text-slate-400 tabular-nums">
                            <span>{log.active_time || log.time_taken || 0}s</span>
                            {log.is_correct ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-rose-500" />
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Optional shortcut to full Card Hub */}
              {onOpenCardHub && (
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onOpenCardHub()
                  }}
                  className="w-full py-2 rounded-xl bg-slate-200/70 hover:bg-slate-200 text-slate-600 text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Open Insights & Notes in Card Hub</span>
                  <ExternalLink className="w-3 h-3 opacity-60" />
                </button>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )

  if (typeof document === 'undefined') return null
  return createPortal(content, document.body)
}
