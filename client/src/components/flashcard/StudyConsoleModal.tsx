import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { useQuery } from '@tanstack/react-query'
import axios from 'axios'
import {
  Brain,
  Flame,
  Zap,
  Headphones,
  BookOpen,
  Sparkles,
  X,
  Shuffle,
  ArrowRightLeft,
  Check,
  Filter,
  FolderKanban
} from 'lucide-react'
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
  scopeCounts?: { all?: number; review?: number; due?: number; new?: number } | null
  subCol?: string | null
  subVal?: string | null
  onSelectFilter?: (scope: 'all' | 'review' | 'new') => void
  onSelectSubGroup?: (col: string | null, val: string | null) => void
  onSelectMode: (mode: string, order: 'sequential' | 'random') => void
}

export const StudyConsoleModal: React.FC<StudyConsoleModalProps> = ({
  isOpen,
  onClose,
  session,
  deckId,
  currentMode = 'fsrs',
  currentOrder = 'sequential',
  currentFilter = 'all',
  scopeCounts,
  subCol,
  subVal,
  onSelectFilter,
  onSelectSubGroup,
  onSelectMode
}) => {
  const [cardOrder, setCardOrder] = useState<'sequential' | 'random'>(currentOrder)
  const [selectedCol, setSelectedCol] = useState<string>(subCol || '')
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
      setSelectedCol(subCol || '')
    }
  }, [isOpen, currentOrder, subCol])

  const isNumericDeck = Boolean(deckId && /^\d+$/.test(String(deckId)))

  const { data: subLessonsData } = useQuery({
    queryKey: ['deck-sub-lessons-console', String(deckId), selectedCol],
    queryFn: async () => {
      const url = selectedCol
        ? `/api/v1/deck/${deckId}/sub-lessons?column=${encodeURIComponent(selectedCol)}`
        : `/api/v1/deck/${deckId}/sub-lessons`
      const res = await axios.get(url)
      return res.data
    },
    enabled: isOpen && isNumericDeck,
    staleTime: 60_000
  })

  const availableColumns: Array<{ key: string; label: string }> = subLessonsData?.available_columns || []
  const activeColumnKey: string = selectedCol || subLessonsData?.active_column || availableColumns[0]?.key || ''
  const subGroups: Array<{ value: string; label?: string; total_cards?: number }> = subLessonsData?.groups || []

  const modes = [
    {
      mode: 'fsrs',
      Icon: Brain,
      iconClass: 'bg-emerald-50 text-emerald-600',
      activeIconClass: 'bg-emerald-500/20 text-emerald-300',
      title: 'FSRS Review',
      desc: 'Smart spaced repetition'
    },
    {
      mode: 'hybrid',
      Icon: Flame,
      iconClass: 'bg-rose-50 text-rose-600',
      activeIconClass: 'bg-rose-500/20 text-rose-300',
      title: 'Hybrid Recall',
      desc: '5-card preview + drill'
    },
    {
      mode: 'skim',
      Icon: Zap,
      iconClass: 'bg-amber-50 text-amber-600',
      activeIconClass: 'bg-amber-500/20 text-amber-300',
      title: 'Speed Skim',
      desc: 'Rapid 1-tap scanning'
    },
    {
      mode: 'autoplay',
      Icon: Headphones,
      iconClass: 'bg-cyan-50 text-cyan-600',
      activeIconClass: 'bg-cyan-500/20 text-cyan-300',
      title: 'Auto Play',
      desc: 'Hands-free audio flip'
    },
    {
      mode: 'review',
      Icon: BookOpen,
      iconClass: 'bg-sky-50 text-sky-600',
      activeIconClass: 'bg-sky-500/20 text-sky-300',
      title: 'Review Due',
      desc: 'Learned & due cards'
    },
    {
      mode: 'new',
      Icon: Sparkles,
      iconClass: 'bg-indigo-50 text-indigo-600',
      activeIconClass: 'bg-indigo-500/20 text-indigo-300',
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
            initial={{ y: '100%', opacity: 0.9 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0.9 }}
            transition={{ type: 'spring', damping: 30, stiffness: 360 }}
            style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
            className="w-full sm:max-w-md bg-white rounded-t-[28px] sm:rounded-[28px] shadow-2xl relative z-10 px-4 pt-2.5 border-t sm:border border-slate-200/80 text-left overflow-hidden flex flex-col max-h-[85dvh] pointer-events-auto text-slate-800"
          >
            {/* Grabber Bar */}
            <div className="w-full flex justify-center pb-2.5 flex-shrink-0">
              <div className="w-12 h-1 rounded-full bg-slate-300/90" />
            </div>

            {/* Header */}
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 flex-shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-black text-slate-900 tracking-tight leading-none">
                  Study Mode & Filters
                </h3>
                <p className="text-[11px] font-semibold text-slate-400 truncate mt-1">
                  {session?.title ? `${session.title} • ${totalCards} cards` : `${totalCards} cards in deck`}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200/80 flex items-center justify-center text-slate-500 hover:text-slate-800 active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Compact Filters & Order Panel */}
            <div className="my-3 p-2.5 rounded-2xl bg-slate-50/90 border border-slate-200/70 space-y-2 flex-shrink-0">
              {/* Row 1: Order + Scope */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                {/* Order Toggle */}
                <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-xl gap-0.5">
                  <button
                    type="button"
                    onClick={() => setCardOrder('sequential')}
                    className={cn(
                      'flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer',
                      cardOrder === 'sequential'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    )}
                  >
                    <ArrowRightLeft className="w-3 h-3" />
                    <span>Seq</span>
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

                {/* Scope Filter */}
                {onSelectFilter && (
                  <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-xl gap-0.5">
                    {([
                      { id: 'all', label: 'All', count: scopeCounts?.all },
                      { id: 'review', label: 'Review', count: scopeCounts?.review ?? scopeCounts?.due },
                      { id: 'new', label: 'New', count: scopeCounts?.new }
                    ] as const).map(item => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectFilter(item.id)}
                        className={cn(
                          'px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer tabular-nums',
                          currentFilter === item.id
                            ? 'bg-white text-indigo-600 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        )}
                      >
                        {item.label}
                        {typeof item.count === 'number' ? ` · ${item.count}` : ''}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Row 2: Category / Sub-Lesson Filter (shown when deck has grouping columns) */}
              {onSelectSubGroup && (availableColumns.length > 0 || subGroups.length > 0) && (
                <div className="flex items-center gap-1.5 pt-1.5 border-t border-slate-200/70">
                  <FolderKanban className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  {availableColumns.length > 1 && (
                    <select
                      value={activeColumnKey}
                      onChange={(e) => {
                        const nextCol = e.target.value
                        setSelectedCol(nextCol)
                        if (subVal !== null && subVal !== undefined) {
                          onSelectSubGroup(null, null)
                        }
                      }}
                      className="text-[11px] font-bold text-slate-700 bg-white border border-slate-200 rounded-xl px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 max-w-[120px] truncate"
                    >
                      {availableColumns.map(col => (
                        <option key={col.key} value={col.key}>
                          {col.label}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="relative flex-1 min-w-0 flex items-center gap-1.5">
                    <Filter className="w-3 h-3 text-slate-400 absolute left-2.5 pointer-events-none" />
                    <select
                      value={subVal ?? ''}
                      onChange={(e) => {
                        const val = e.target.value
                        if (!val) {
                          onSelectSubGroup(null, null)
                        } else {
                          onSelectSubGroup(activeColumnKey, val)
                        }
                        onClose()
                      }}
                      className="w-full text-[11px] font-bold text-slate-700 bg-white border border-slate-200 rounded-xl pl-7 pr-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 truncate cursor-pointer"
                    >
                      <option value="">All Categories ({totalCards})</option>
                      {subGroups.map(g => (
                        <option key={g.value} value={g.value}>
                          {g.label || (g.value === '__empty__' ? '(Uncategorized)' : g.value)}
                          {typeof g.total_cards === 'number' ? ` (${g.total_cards})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* Sleek 2-Column Mode Grid */}
            <div className="grid grid-cols-2 gap-2 overflow-y-auto pb-1">
              {modes.map(item => {
                const Icon = item.Icon
                const isCurrent =
                  currentMode === item.mode ||
                  (currentMode === 'speed_skim' && item.mode === 'skim')
                return (
                  <button
                    key={item.mode}
                    type="button"
                    onClick={() => onSelectMode(item.mode, cardOrder)}
                    className={cn(
                      'group relative flex items-center gap-2.5 p-2.5 rounded-2xl border transition-all text-left cursor-pointer active:scale-[0.98]',
                      isCurrent
                        ? 'bg-slate-900 border-slate-900 text-white shadow-md shadow-slate-900/15'
                        : 'bg-white border-slate-200/90 hover:border-slate-300 hover:bg-slate-50/70 text-slate-800'
                    )}
                  >
                    <div
                      className={cn(
                        'w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105',
                        isCurrent ? item.activeIconClass : item.iconClass
                      )}
                    >
                      <Icon className="w-4.5 h-4.5 stroke-[2.2]" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className={cn(
                          'text-[12.5px] font-extrabold leading-tight truncate',
                          isCurrent ? 'text-white' : 'text-slate-800'
                        )}>
                          {item.title}
                        </span>
                        {isCurrent && (
                          <Check className="w-3.5 h-3.5 text-emerald-400 stroke-[3] shrink-0" />
                        )}
                      </div>
                      <span className={cn(
                        'text-[10px] font-medium block mt-0.5 truncate',
                        isCurrent ? 'text-slate-300' : 'text-slate-400'
                      )}>
                        {item.desc}
                      </span>
                    </div>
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
