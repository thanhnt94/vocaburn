import React, { useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { X, Layers, Star, EyeOff, ArrowRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePreventPullToRefresh } from '@/hooks/usePreventPullToRefresh'
import { getCardLifecycleState } from '@/utils/cardLifecycle'

export interface DeckLifecycleStatsModalProps {
  isOpen: boolean
  onClose: () => void
  deckTitle?: string
  questions: any[]
  currentCard?: any
  onSelectFilterForMap?: (mapFilter: string) => void
}

export const DeckLifecycleStatsModal: React.FC<DeckLifecycleStatsModalProps> = ({
  isOpen,
  onClose,
  deckTitle,
  questions,
  currentCard,
  onSelectFilterForMap
}) => {
  const drawerRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)

  usePreventPullToRefresh({
    isOpen,
    drawerRef,
    backdropRef,
    onClose
  })

  const currentCardState = useMemo(() => {
    if (!currentCard) return null
    if (currentCard.is_ignored) return 'ignored'
    return getCardLifecycleState(currentCard)
  }, [currentCard])

  const breakdown = useMemo(() => {
    const counts = {
      due: 0,
      learn: 0,
      drill: 0,
      practice: 0,
      skim: 0,
      new: 0,
      ignored: 0,
      starred: 0
    }
    for (const q of questions || []) {
      if (q?.is_starred) counts.starred++
      if (q?.is_ignored) {
        counts.ignored++
        continue
      }
      const st = getCardLifecycleState(q)
      if (st in counts) {
        counts[st as keyof typeof counts]++
      } else {
        counts.new++
      }
    }
    const total = (questions || []).length
    const activeTotal = Math.max(1, total - counts.ignored)
    const masteredTotal = counts.due + counts.learn
    const masteredPct = total > 0 ? Math.round((masteredTotal / activeTotal) * 100) : 0
    return { counts, total, activeTotal, masteredTotal, masteredPct }
  }, [questions])

  const categories = [
    {
      id: 'due',
      mapFilter: 'due',
      label: 'Due Recall',
      desc: 'Ready for FSRS review now',
      count: breakdown.counts.due,
      dotCls: 'bg-rose-500',
      barCls: 'bg-rose-500',
      cardCls: 'bg-rose-50/70 border-rose-200/80 text-rose-700',
      badgeCls: 'bg-rose-100 text-rose-700'
    },
    {
      id: 'learn',
      mapFilter: 'mastered',
      label: 'Retained',
      desc: 'Scheduled in long-term memory',
      count: breakdown.counts.learn,
      dotCls: 'bg-emerald-500',
      barCls: 'bg-emerald-500',
      cardCls: 'bg-emerald-50/70 border-emerald-200/80 text-emerald-700',
      badgeCls: 'bg-emerald-100 text-emerald-700'
    },
    {
      id: 'drill',
      mapFilter: 'learning',
      label: 'Reinforced',
      desc: 'Completed hybrid drill',
      count: breakdown.counts.drill,
      dotCls: 'bg-purple-500',
      barCls: 'bg-purple-500',
      cardCls: 'bg-purple-50/70 border-purple-200/80 text-purple-700',
      badgeCls: 'bg-purple-100 text-purple-700'
    },
    {
      id: 'practice',
      mapFilter: 'learning',
      label: 'Practiced',
      desc: 'Trained in MCQ / Typing / Listening',
      count: breakdown.counts.practice,
      dotCls: 'bg-sky-500',
      barCls: 'bg-sky-500',
      cardCls: 'bg-sky-50/70 border-sky-200/80 text-sky-700',
      badgeCls: 'bg-sky-100 text-sky-700'
    },
    {
      id: 'skim',
      mapFilter: 'skimmed',
      label: 'Previewed',
      desc: 'Scanned in Speed Skim mode',
      count: breakdown.counts.skim,
      dotCls: 'bg-amber-500',
      barCls: 'bg-amber-400',
      cardCls: 'bg-amber-50/70 border-amber-200/80 text-amber-700',
      badgeCls: 'bg-amber-100 text-amber-700'
    },
    {
      id: 'new',
      mapFilter: 'unseen',
      label: 'Fresh',
      desc: 'Unlearned cards in queue',
      count: breakdown.counts.new,
      dotCls: 'bg-slate-400',
      barCls: 'bg-slate-300',
      cardCls: 'bg-slate-100/80 border-slate-200/80 text-slate-700',
      badgeCls: 'bg-slate-200/80 text-slate-700'
    }
  ]

  const denom = Math.max(1, breakdown.total)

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
            className="absolute inset-0 bg-slate-950/55 backdrop-blur-sm pointer-events-auto"
          />

          <motion.div
            ref={drawerRef}
            initial={{ y: '100%', opacity: 0.9 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0.9 }}
            transition={{ type: 'spring', damping: 30, stiffness: 360 }}
            style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
            className="w-full sm:max-w-md bg-slate-50 rounded-t-[28px] sm:rounded-[28px] shadow-2xl relative z-10 overflow-hidden flex flex-col max-h-[85dvh] pointer-events-auto text-slate-800 border-t sm:border border-slate-200/80"
          >
            {/* Grabber Bar */}
            <div className="w-full flex justify-center pt-2.5 pb-2 bg-white flex-shrink-0">
              <div className="w-12 h-1 rounded-full bg-slate-300/90" />
            </div>

            {/* Clean Light Hero Header */}
            <div className="bg-white border-b border-slate-200/80 px-4 pb-4 pt-1 flex-shrink-0">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200/70 text-indigo-600 flex items-center justify-center shrink-0">
                    <Layers className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-slate-900 tracking-tight leading-none">
                      Deck Card Status
                    </h3>
                    <p className="text-[11px] font-semibold text-slate-400 truncate mt-1">
                      {deckTitle ? `${deckTitle} • ${breakdown.total.toLocaleString()} cards` : `${breakdown.total.toLocaleString()} cards`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200/80 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-all active:scale-95 cursor-pointer shrink-0"
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Overall Progress Summary + Multi-Segment Stacked Bar */}
              <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-slate-500">
                    FSRS Coverage ({breakdown.masteredTotal.toLocaleString()} / {breakdown.activeTotal.toLocaleString()})
                  </span>
                  <span className="font-black text-indigo-600 tabular-nums">
                    {breakdown.masteredPct}%
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-200/80 overflow-hidden flex">
                  {categories.map((cat) => {
                    if (cat.count <= 0) return null
                    return (
                      <div
                        key={cat.id}
                        className={cn('h-full transition-all', cat.barCls)}
                        style={{ width: `${(cat.count / denom) * 100}%` }}
                        title={`${cat.label}: ${cat.count}`}
                      />
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Lifecycle Categories Breakdown */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-3.5 pb-1 space-y-2 custom-scrollbar">
              <div className="grid grid-cols-2 gap-2">
                {categories.map((cat) => {
                  const pct = breakdown.total > 0 ? ((cat.count / breakdown.total) * 100).toFixed(1) : '0.0'
                  const isCurrentBucket = currentCardState === cat.id
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        if (onSelectFilterForMap) {
                          onClose()
                          onSelectFilterForMap(cat.mapFilter)
                        }
                      }}
                      className={cn(
                        'relative flex flex-col items-start p-3 rounded-2xl border bg-white text-left transition-all',
                        onSelectFilterForMap ? 'hover:border-indigo-300 active:scale-[0.98] cursor-pointer' : 'cursor-default',
                        isCurrentBucket
                          ? 'border-indigo-400 ring-2 ring-indigo-500/15'
                          : 'border-slate-200/80'
                      )}
                    >
                      <div className="w-full flex items-center justify-between gap-1 mb-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-slate-700">
                          <span className={cn('w-2 h-2 rounded-full shrink-0', cat.dotCls)} />
                          {cat.label}
                        </span>
                        {isCurrentBucket && (
                          <span className="text-[8.5px] font-black uppercase px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-600">
                            This card
                          </span>
                        )}
                      </div>

                      <div className="w-full flex items-baseline justify-between gap-1">
                        <span className="text-lg font-black text-slate-900 tabular-nums leading-none">
                          {cat.count.toLocaleString()}
                        </span>
                        <span className="text-[10.5px] font-bold text-slate-400 tabular-nums">
                          {pct}%
                        </span>
                      </div>

                      <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden mt-2">
                        <div
                          className={cn('h-full rounded-full', cat.barCls)}
                          style={{ width: `${Math.min(100, (cat.count / denom) * 100)}%` }}
                        />
                      </div>

                      <div className="w-full flex items-center justify-between mt-1.5">
                        <span className="text-[9.5px] font-medium text-slate-400 truncate">
                          {cat.desc}
                        </span>
                        {onSelectFilterForMap && (
                          <ArrowRight className="w-3 h-3 text-slate-300 shrink-0 ml-1" />
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>

              {/* Starred & Ignored Secondary Strip */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (onSelectFilterForMap) {
                      onClose()
                      onSelectFilterForMap('starred')
                    }
                  }}
                  className={cn(
                    'flex items-center justify-between p-2.5 rounded-2xl bg-white border border-slate-200/80 transition-all',
                    onSelectFilterForMap && 'hover:border-amber-300 active:scale-[0.98] cursor-pointer'
                  )}
                >
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                    <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                    Starred
                  </span>
                  <span className="text-xs font-black text-slate-800 tabular-nums">
                    {breakdown.counts.starred.toLocaleString()}
                  </span>
                </button>

                <div className="flex items-center justify-between p-2.5 rounded-2xl bg-white border border-slate-200/80">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
                    <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                    Ignored
                  </span>
                  <span className="text-xs font-black text-slate-600 tabular-nums">
                    {breakdown.counts.ignored.toLocaleString()}
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )

  if (typeof document === 'undefined') return null
  return createPortal(content, document.body)
}
