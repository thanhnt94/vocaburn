import React from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import axios from 'axios'
import { X, Trophy, BrainCircuit, LayoutGrid, Zap, Play, ChevronRight, ArrowUpDown, Shuffle, Filter, Columns3 } from 'lucide-react'
import { useAppStore } from '@/store/useAppStore'
import { cn } from '@/lib/utils'

export interface PracticeModeModalProps {
  isOpen: boolean
  onClose: () => void
  deck?: any
  selectedPracticeQuiz?: any
  onSelectMode?: (mode: string, options?: { order?: 'sequential' | 'random'; filter?: string }) => void
}

export function PracticeModeModal({
  isOpen,
  onClose,
  deck: propDeck,
  selectedPracticeQuiz,
  onSelectMode
}: PracticeModeModalProps) {
  const navigate = useNavigate()
  const { userSettings, updateUserSettings } = useAppStore()
  const deck = propDeck || selectedPracticeQuiz

  const [cardOrder, setCardOrder] = React.useState<'sequential' | 'random'>(
    userSettings.random_enabled ? 'random' : 'sequential'
  )
  const [cardFilter, setCardFilter] = React.useState<'all' | 'due' | 'new' | 'learned'>(
    (userSettings.practice_range as any) || 'all'
  )

  React.useEffect(() => {
    if (isOpen) {
      setCardOrder(userSettings.random_enabled ? 'random' : 'sequential')
      setCardFilter((userSettings.practice_range as any) || 'all')
    }
  }, [isOpen, userSettings.random_enabled, userSettings.practice_range])

  const deckId = deck?.id || deck?.deck_id

  const { data: practiceSettingsData } = useQuery({
    queryKey: ['deck-practice-settings-modal', deckId],
    queryFn: async () => {
      if (!deckId) return null
      const res = await axios.get(`/api/v1/deck/${deckId}/practice-settings`)
      return res.data
    },
    enabled: Boolean(isOpen && deckId),
    staleTime: 60 * 1000
  })

  if (!isOpen || !deck) return null

  const rawDisabled = [
    ...(practiceSettingsData?.disabled_modes || []),
    ...(deck?.practice_settings?.disabled_modes || []),
    ...(deck?.disabled_modes || []),
    ...(deck?.status?.disabled_modes || [])
  ]
  const disabledModes = Array.from(new Set(rawDisabled.map(x => String(x).toLowerCase().trim())))

  const isPracticeGloballyDisabled = (
    disabledModes.includes('practice') ||
    disabledModes.includes('all_practice')
  )

  const isMcqDisabled = (
    isPracticeGloballyDisabled ||
    disabledModes.includes('mcq')
  )

  const isTypingDisabled = (
    isPracticeGloballyDisabled ||
    disabledModes.includes('typing')
  )

  const isListeningDisabled = (
    isPracticeGloballyDisabled ||
    disabledModes.includes('listening') ||
    disabledModes.includes('audio') ||
    (disabledModes.includes('listening_mcq') && disabledModes.includes('listening_typing')) ||
    (disabledModes.includes('audio_mcq') && disabledModes.includes('audio_typing')) ||
    (disabledModes.includes('listening_mcq') && disabledModes.includes('audio_typing')) ||
    (disabledModes.includes('audio_mcq') && disabledModes.includes('listening_typing'))
  )

  const isColumnsDisabled = (
    isPracticeGloballyDisabled ||
    disabledModes.includes('columns')
  )

  const practiceModes = [
    {
      mode: 'mcq',
      disabled: isMcqDisabled,
      icon: LayoutGrid,
      iconColor: 'text-indigo-600 bg-indigo-50 border-indigo-100',
      hoverColor: 'hover:border-indigo-500/40 hover:bg-indigo-50/15',
      title: 'Multiple Choice (MCQ)',
      desc: 'Quick 4-choice response reflex training',
      badge: 'Reflex'
    },
    {
      mode: 'typing',
      disabled: isTypingDisabled,
      icon: Zap,
      iconColor: 'text-purple-600 bg-purple-50 border-purple-100',
      hoverColor: 'hover:border-purple-500/40 hover:bg-purple-50/15',
      title: 'Vocabulary Typing',
      desc: 'Type vocabulary characters for deep spelling recall',
      badge: 'Spelling'
    },
    {
      mode: 'columns',
      disabled: isColumnsDisabled,
      icon: Columns3,
      iconColor: 'text-amber-600 bg-amber-50 border-amber-100',
      hoverColor: 'hover:border-amber-500/40 hover:bg-amber-50/15',
      title: 'Column Drill (Luyện 2 Cột)',
      desc: 'Blind-mask & tap to reveal pre-set pairs',
      badge: 'Drill'
    },
    {
      mode: 'listening',
      disabled: isListeningDisabled,
      icon: Play,
      iconColor: 'text-sky-600 bg-sky-50 border-sky-100',
      hoverColor: 'hover:border-sky-500/40 hover:bg-sky-50/15',
      title: 'Listening Test',
      desc: 'Listen to native audio and select the correct answer',
      badge: 'Audio'
    },
  ].filter(item => !item.disabled)

  const handleSelect = (mode: string) => {
    onClose()
    const isRandom = cardOrder === 'random'
    updateUserSettings({
      random_enabled: isRandom,
      practice_range: cardFilter as any,
      practice_submode: mode as any
    })

    const queryParams = new URLSearchParams()
    queryParams.set('order', cardOrder)
    if (cardFilter !== 'all') {
      queryParams.set('scope', cardFilter)
      queryParams.set('filter', cardFilter)
    }
    const qStr = queryParams.toString() ? `?${queryParams.toString()}` : ''

    if (onSelectMode) {
      onSelectMode(mode, { order: cardOrder, filter: cardFilter })
    } else {
      navigate(`/practice/${deck.id}/${mode}${qStr}`)
    }
  }

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 sm:p-6">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-slate-900/60 backdrop-blur-md"
        />
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="w-full max-w-lg bg-white rounded-3xl shadow-2xl relative z-10 p-5 sm:p-6 border border-slate-100 text-left overflow-hidden flex flex-col max-h-[90vh]"
        >
          {/* Header */}
          <div className="flex items-center justify-between mb-3 relative z-10 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shadow-2xs">
                <Trophy className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-black text-slate-800 uppercase tracking-tight leading-tight">
                  Practice Console
                </h3>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider mt-0.5">
                  Select interactive practice exercise
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-slate-50 border border-slate-200/50 flex items-center justify-center text-slate-400 hover:text-rose-500 hover:scale-105 active:scale-95 transition-all cursor-pointer" aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Deck Info Banner */}
          <div className="bg-slate-50 border border-slate-100 rounded-2xl p-3 mb-3 shrink-0 text-left">
            <h4 className="text-xs sm:text-sm font-black text-emerald-700 tracking-wide line-clamp-1">
              {deck.title}
            </h4>
            <p className="text-[10px] text-slate-400 font-black uppercase tracking-wider mt-0.5 flex items-center gap-1.5">
              <BrainCircuit className="w-3.5 h-3.5 text-slate-400" />
              {deck.questions_count ?? '--'} questions available
            </p>
          </div>

          {/* Queue Filter & Card Order Bar */}
          <div className="space-y-2 mb-3.5 shrink-0">
            {/* 1. Queue Filter */}
            <div className="flex items-center justify-between p-2 rounded-2xl bg-slate-50 border border-slate-200/70">
              <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider pl-1.5 flex items-center gap-1">
                <Filter className="w-3 h-3 text-emerald-600" />
                Card Scope
              </span>
              <div className="flex items-center p-0.5 bg-slate-200/70 rounded-xl gap-0.5">
                {[
                  { id: 'all', label: 'All Cards' },
                  { id: 'due', label: 'Due Only' },
                  { id: 'new', label: 'New Only' },
                  { id: 'learned', label: 'Learned' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setCardFilter(f.id as any)}
                    className={cn(
                      "px-2 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer",
                      cardFilter === f.id
                        ? "bg-white text-emerald-700 shadow-2xs font-black"
                        : "text-slate-500 hover:text-slate-800"
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Card Order */}
            <div className="flex items-center justify-between p-2 rounded-2xl bg-slate-50 border border-slate-200/70">
              <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider pl-1.5 flex items-center gap-1">
                <ArrowUpDown className="w-3 h-3 text-emerald-600" />
                Card Order
              </span>
              <div className="flex items-center p-0.5 bg-slate-200/70 rounded-xl gap-1">
                <button
                  type="button"
                  onClick={() => setCardOrder('sequential')}
                  className={cn(
                    "px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer",
                    cardOrder === 'sequential'
                      ? "bg-white text-emerald-700 shadow-2xs font-black"
                      : "text-slate-500 hover:text-slate-800"
                  )}
                >
                  📋 Sequential
                </button>
                <button
                  type="button"
                  onClick={() => setCardOrder('random')}
                  className={cn(
                    "px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer flex items-center gap-1",
                    cardOrder === 'random'
                      ? "bg-white text-emerald-700 shadow-2xs font-black"
                      : "text-slate-500 hover:text-slate-800"
                  )}
                >
                  <Shuffle className="w-3 h-3" />
                  Random
                </button>
              </div>
            </div>
          </div>

          {/* Practice Modes List */}
          <div className="flex-1 overflow-y-auto pr-1 space-y-2.5 custom-scrollbar min-h-0">
            {practiceModes.length === 0 ? (
              <div className="py-8 text-center text-slate-400 bg-slate-50 rounded-2xl border border-dashed border-slate-200 p-4">
                <p className="text-xs font-bold text-slate-600">All interactive practice modes are currently disabled for this deck.</p>
                <p className="text-[10px] text-slate-400 mt-1">You can enable them in Deck Settings &gt; Modes tab.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {practiceModes.map(item => {
                const IconComp = item.icon
                return (
                  <button
                    key={item.mode}
                    onClick={() => handleSelect(item.mode)}
                    className={cn(
                      "group w-full flex items-center gap-3.5 p-3.5 sm:p-4 rounded-2xl border border-slate-100 bg-white hover:shadow-xs active:scale-[0.99] transition-all text-left shadow-2xs cursor-pointer",
                      item.hoverColor
                    )}
                  >
                    <div className={cn("w-11 h-11 rounded-xl border flex items-center justify-center group-hover:scale-105 transition-all shrink-0", item.iconColor)}>
                      <IconComp className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs sm:text-sm font-extrabold text-slate-800 block group-hover:text-emerald-600 transition-colors truncate">
                          {item.title}
                        </span>
                        {item.badge && (
                          <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 group-hover:bg-emerald-100 group-hover:text-emerald-700 transition-colors">
                            {item.badge}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] font-semibold text-slate-400 block mt-0.5 leading-relaxed">
                        {item.desc}
                      </span>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-500 group-hover:translate-x-0.5 transition-all ml-auto shrink-0" />
                  </button>
                )
              })}
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  )
}

export default PracticeModeModal
