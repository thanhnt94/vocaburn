import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { Brain, X, Shuffle, ArrowRightLeft, Check, Filter } from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePreventPullToRefresh } from '@/hooks/usePreventPullToRefresh'

export interface StudyConsoleModalProps {
  isOpen: boolean
  onClose: () => void
  session: any
  deckId: string | undefined
  currentMode?: string
  currentOrder?: 'sequential' | 'random'
  currentFilter?: 'all' | 'review' | 'new'
  onSelectFilter?: (scope: 'all' | 'review' | 'new') => void
  onSelectMode: (mode: string, order: 'sequential' | 'random') => void
}

export const StudyConsoleModal: React.FC<StudyConsoleModalProps> = ({
  isOpen,
  onClose,
  session,
  currentMode = 'fsrs',
  currentOrder = 'sequential',
  currentFilter = 'all',
  onSelectFilter,
  onSelectMode
}) => {
  const [cardOrder, setCardOrder] = useState<'sequential' | 'random'>(currentOrder)
  const drawerRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)

  usePreventPullToRefresh({
    isOpen,
    drawerRef,
    backdropRef,
    onClose
  })

  useEffect(() => {
    if (isOpen) {
      setCardOrder(currentOrder)
    }
  }, [isOpen, currentOrder])

  const modes = [
    {
      mode: 'fsrs',
      icon: '🧠',
      title: 'FSRS Review',
      desc: '4-button spaced repetition'
    },
    {
      mode: 'hybrid',
      icon: '🔥',
      title: 'Hybrid Recall',
      desc: '5-card preview + drill'
    },
    {
      mode: 'skim',
      icon: '⚡',
      title: 'Speed Skim',
      desc: '1-tap rapid scanning'
    },
    {
      mode: 'autoplay',
      icon: '🎧',
      title: 'Auto Play',
      desc: 'Hands-free audio flip'
    },
    {
      mode: 'review',
      icon: '📚',
      title: 'Review Due',
      desc: 'Learned & due cards only'
    },
    {
      mode: 'new',
      icon: '✨',
      title: 'Learn New',
      desc: 'Unlearned cards only'
    }
  ]

  const totalCards = session?.total_cards || session?.questions?.length || 0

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
            initial={{ y: '100%', opacity: 0.85 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0.85 }}
            transition={{ type: 'spring', damping: 30, stiffness: 360 }}
            style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
            className="w-full sm:max-w-md bg-white rounded-t-[28px] sm:rounded-[28px] shadow-2xl relative z-10 px-4 pt-2.5 border-t sm:border border-slate-200/80 text-left overflow-hidden flex flex-col max-h-[82dvh] pointer-events-auto text-slate-800"
          >
            {/* Android-style wide grabber bar */}
            <div className="w-full flex justify-center pb-2.5 flex-shrink-0">
              <div className="w-14 h-1.5 rounded-full bg-slate-300/80" />
            </div>

            {/* Compact Header */}
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 flex-shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-200/70 flex items-center justify-center text-orange-500 shrink-0">
                  <Brain className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-slate-800 uppercase tracking-tight leading-none">
                    Study Mode
                  </h3>
                  <p className="text-[11px] font-bold text-slate-400 truncate mt-1">
                    {session?.title ? `${session.title} • ${totalCards} cards` : `${totalCards} cards in deck`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200/80 flex items-center justify-center text-slate-500 hover:text-slate-800 active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Compact Card Order & Filter Controls */}
            <div className="space-y-2 py-2.5 flex-shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black text-slate-500 uppercase tracking-wider">
                  Card Order
                </span>
                <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-xl border border-slate-200/70 gap-0.5">
                  <button
                    type="button"
                    onClick={() => setCardOrder('sequential')}
                    className={cn(
                      'flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer',
                      cardOrder === 'sequential'
                        ? 'bg-white text-slate-800 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    )}
                  >
                    <ArrowRightLeft className="w-3 h-3" />
                    <span>Sequential</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCardOrder('random')}
                    className={cn(
                      'flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer',
                      cardOrder === 'random'
                        ? 'bg-white text-violet-600 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    )}
                  >
                    <Shuffle className="w-3 h-3" />
                    <span>Random</span>
                  </button>
                </div>
              </div>

              {onSelectFilter && (
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black text-slate-500 uppercase tracking-wider inline-flex items-center gap-1">
                    <Filter className="w-3 h-3 text-amber-500" />
                    Card Filter
                  </span>
                  <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-xl border border-slate-200/70 gap-0.5">
                    {(['all', 'review', 'new'] as const).map(scope => (
                      <button
                        key={scope}
                        type="button"
                        onClick={() => onSelectFilter(scope)}
                        className={cn(
                          'px-2.5 py-1 rounded-lg text-[11px] font-bold capitalize transition-all cursor-pointer',
                          currentFilter === scope
                            ? 'bg-white text-orange-600 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        )}
                      >
                        {scope === 'all' ? 'All' : scope === 'review' ? 'Review' : 'New'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Compact 2-Column Mode Grid */}
            <div className="grid grid-cols-2 gap-2 overflow-y-auto pb-1">
              {modes.map(item => {
                const isCurrent =
                  currentMode === item.mode ||
                  (currentMode === 'speed_skim' && item.mode === 'skim')
                return (
                  <button
                    key={item.mode}
                    type="button"
                    onClick={() => onSelectMode(item.mode, cardOrder)}
                    className={cn(
                      'group relative flex flex-col items-start p-3 rounded-2xl border transition-all text-left cursor-pointer active:scale-[0.98]',
                      isCurrent
                        ? 'border-orange-400 bg-orange-50/70 ring-1 ring-orange-300/60'
                        : 'border-slate-200/80 bg-slate-50/50 hover:bg-white hover:border-indigo-300'
                    )}
                  >
                    <div className="w-full flex items-center justify-between mb-1.5">
                      <span className="text-lg leading-none">{item.icon}</span>
                      {isCurrent && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-orange-500 text-white text-[9px] font-black uppercase tracking-wider">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                          Active
                        </span>
                      )}
                    </div>
                    <span className={cn(
                      'text-xs font-extrabold leading-tight',
                      isCurrent ? 'text-orange-900' : 'text-slate-800 group-hover:text-indigo-700'
                    )}>
                      {item.title}
                    </span>
                    <span className="text-[10px] font-medium text-slate-400 mt-0.5 leading-snug line-clamp-1">
                      {item.desc}
                    </span>
                  </button>
                )
              })}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )

  if (typeof document === 'undefined') return null
  return createPortal(content, document.body)
}
