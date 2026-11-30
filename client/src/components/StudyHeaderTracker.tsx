import React, { useState, useEffect, useRef, useMemo } from 'react'
import { Clock, Flame, Trophy, Zap, X, Target, Sparkles, Brain, Gauge, ArrowRightLeft, ArrowUpDown, Shuffle, RotateCcw, Filter, ChevronDown, ChevronsUpDown } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { cn } from '@/lib/utils'

export interface PipelineStepStatus {
  type: string
  done: boolean
  label: string
  url?: string
  progress?: Record<string, any>
  daily_count?: number
}

export interface StudyHeaderTrackerProps {
  pipeline?: PipelineStepStatus[]
  currentStepIndex?: number
  allDone?: boolean
  deckId?: string | number
  deckTitle?: string
  className?: string
  subProgressCurr?: number
  subProgressTotal?: number
  streakCount?: number
  onSurgeChange?: (isSurging: boolean) => void
  onViewModeChange?: (viewMode: 0 | 1) => void

  // Navigation & Exit
  onExit?: () => void
  onForceRefresh?: () => void | Promise<void>
  filterScope?: string

  // Timer Props
  timeMode?: 'card' | 'today' | 'all'
  onToggleTimeMode?: () => void
  initialTodayTime?: number
  initialAllTimeTime?: number
  showFeedback?: boolean
  hasRated?: boolean
  currentIndex?: number
  timeLeftRef?: React.MutableRefObject<number>
  sessionStudyTimeRef?: React.MutableRefObject<number>
  formatHeaderTime?: (secs: number) => string

  // XP & Gamification Props
  scoreMode?: 'all' | 'today'
  onToggleScoreMode?: () => void
  xp?: number
  todayXP?: number
  sessionXP?: number

  // Live Study Performance Stats
  answeredCount?: number
  correctCount?: number
  totalCards?: number
  cardsRemaining?: number
  activeMode?: string
  modeBadge?: { emoji: string; label: string; short: string; style: string }
  progressPillText?: string
  comboStreak?: number
  isRandom?: boolean
  onToggleOrder?: () => void
  onOpenStudyConsole?: () => void
  xpFloat?: { visible: boolean; amount: number }
  badgeMessage?: string
  badgeVisible?: boolean
}

const MODE_META_DICT: Record<string, { emoji: string; label: string; short: string; style: string }> = {
  autoplay: { 
    emoji: '🎧', 
    label: 'Auto Play (Hands-Free)', 
    short: 'AUTO',
    style: 'bg-cyan-50 text-cyan-950 border border-cyan-300/80 shadow-2xs hover:bg-cyan-100/90'
  },
  play: { 
    emoji: '🎧', 
    label: 'Auto Play (Hands-Free)', 
    short: 'AUTO',
    style: 'bg-cyan-50 text-cyan-950 border border-cyan-300/80 shadow-2xs hover:bg-cyan-100/90'
  },
  speed_skim: { 
    emoji: '⚡', 
    label: 'Speed Skim', 
    short: 'SKIM',
    style: 'bg-amber-50 text-amber-950 border border-amber-300/80 shadow-2xs hover:bg-amber-100/90'
  },
  skim: { 
    emoji: '⚡', 
    label: 'Speed Skim', 
    short: 'SKIM',
    style: 'bg-amber-50 text-amber-950 border border-amber-300/80 shadow-2xs hover:bg-amber-100/90'
  },
  roadmap: { 
    emoji: '🛣️', 
    label: 'Roadmap Guided', 
    short: 'RM',
    style: 'bg-teal-50 text-teal-950 border border-teal-300/80 shadow-2xs hover:bg-teal-100/90'
  },
  roadmap_new: { 
    emoji: '🛣️', 
    label: 'Roadmap - New Cards', 
    short: 'RM',
    style: 'bg-teal-50 text-teal-950 border border-teal-300/80 shadow-2xs hover:bg-teal-100/90'
  },
  roadmap_review: { 
    emoji: '🛣️', 
    label: 'Roadmap - Review', 
    short: 'RM',
    style: 'bg-teal-50 text-teal-950 border border-teal-300/80 shadow-2xs hover:bg-teal-100/90'
  },
  new_cards: { 
    emoji: '✨', 
    label: 'Learn New Cards', 
    short: 'NEW',
    style: 'bg-indigo-50 text-indigo-950 border border-indigo-300/80 shadow-2xs hover:bg-indigo-100/90'
  },
  new: { 
    emoji: '✨', 
    label: 'Learn New Cards', 
    short: 'NEW',
    style: 'bg-indigo-50 text-indigo-950 border border-indigo-300/80 shadow-2xs hover:bg-indigo-100/90'
  },
  fsrs_review: { 
    emoji: '🧠', 
    label: 'FSRS Review', 
    short: 'FSRS',
    style: 'bg-emerald-50 text-emerald-950 border border-emerald-300/80 shadow-2xs hover:bg-emerald-100/90'
  },
  fsrs: { 
    emoji: '🧠', 
    label: 'FSRS v6 Spaced Repetition', 
    short: 'FSRS',
    style: 'bg-emerald-50 text-emerald-950 border border-emerald-300/80 shadow-2xs hover:bg-emerald-100/90'
  },
  review: { 
    emoji: '📚', 
    label: 'Review Only', 
    short: 'REV',
    style: 'bg-sky-50 text-sky-950 border border-sky-300/80 shadow-2xs hover:bg-sky-100/90'
  },
  rev: { 
    emoji: '📚', 
    label: 'Review Only', 
    short: 'REV',
    style: 'bg-sky-50 text-sky-950 border border-sky-300/80 shadow-2xs hover:bg-sky-100/90'
  },
  flip: { 
    emoji: '⚡', 
    label: 'Speed Skim', 
    short: 'SKIM',
    style: 'bg-amber-50 text-amber-950 border border-amber-300/80 shadow-2xs hover:bg-amber-100/90'
  },
  mcq: { 
    emoji: '🎯', 
    label: 'Multiple Choice MCQ', 
    short: 'MCQ',
    style: 'bg-rose-50 text-rose-950 border border-rose-300/80 shadow-2xs hover:bg-rose-100/90'
  },
  roadmap_mcq: { 
    emoji: '🎯', 
    label: 'Roadmap MCQ', 
    short: 'MCQ',
    style: 'bg-rose-50 text-rose-950 border border-rose-300/80 shadow-2xs hover:bg-rose-100/90'
  },
  typing: { 
    emoji: '⌨️', 
    label: 'Typing Mode', 
    short: 'TYP',
    style: 'bg-purple-50 text-purple-950 border border-purple-300/80 shadow-2xs hover:bg-purple-100/90'
  },
  roadmap_typing: { 
    emoji: '⌨️', 
    label: 'Roadmap Typing', 
    short: 'TYP',
    style: 'bg-purple-50 text-purple-950 border border-purple-300/80 shadow-2xs hover:bg-purple-100/90'
  },
  listening: { 
    emoji: '🎧', 
    label: 'Listening Mode', 
    short: 'LIS',
    style: 'bg-cyan-50 text-cyan-950 border border-cyan-300/80 shadow-2xs hover:bg-cyan-100/90'
  },
  audio: { 
    emoji: '🎧', 
    label: 'Listening Mode', 
    short: 'LIS',
    style: 'bg-cyan-50 text-cyan-950 border border-cyan-300/80 shadow-2xs hover:bg-cyan-100/90'
  },
  study_time: { 
    emoji: '⏱️', 
    label: 'Study Time', 
    short: 'TIME',
    style: 'bg-amber-50 text-amber-950 border border-amber-300/80 shadow-2xs hover:bg-amber-100/90'
  },
  roadmap_test: { 
    emoji: '🏆', 
    label: 'Roadmap Test', 
    short: 'TEST',
    style: 'bg-amber-50 text-amber-950 border border-amber-300/80 shadow-2xs hover:bg-amber-100/90'
  }
}

const OVERACHIEVE_PRAISES = [
  "⚡ OUTSTANDING EFFORT!",
  "🚀 GOAL CRUSHED!",
  "👑 LIMIT BREAKER!",
  "🔥 ON FIRE!"
]

export const StudyHeaderTracker: React.FC<StudyHeaderTrackerProps> = ({
  pipeline,
  currentStepIndex = 0,
  allDone,
  deckId,
  deckTitle,
  className,
  subProgressCurr,
  subProgressTotal,
  streakCount = 0,
  filterScope = 'all',
  onSurgeChange,
  onViewModeChange,
  onExit,
  onForceRefresh,
  timeMode = 'card',
  onToggleTimeMode,
  initialTodayTime = 0,
  initialAllTimeTime = 0,
  showFeedback = false,
  hasRated = false,
  currentIndex = 0,
  timeLeftRef,
  sessionStudyTimeRef,
  formatHeaderTime,
  scoreMode = 'today',
  onToggleScoreMode,
  xp = 0,
  todayXP = 0,
  sessionXP = 0,
  answeredCount = 0,
  correctCount = 0,
  totalCards = 0,
  cardsRemaining = 0,
  activeMode,
  modeBadge,
  progressPillText,
  comboStreak = 0,
  isRandom = false,
  onToggleOrder,
  onOpenStudyConsole,
  xpFloat,
  badgeMessage,
  badgeVisible
}) => {
  // 0 = Mặt 1 (Tên bộ thẻ & Chế độ học), 1 = Mặt 2 (Toàn bộ các thông số chi tiết HUD)
  const [viewMode, setViewMode] = useState<0 | 1>(0)
  const [isSurging, setIsSurging] = useState(false)
  const prevCurrRef = useRef(subProgressCurr)

  // Local Timer tracking
  const [localCardTime, setLocalCardTime] = useState(0)
  const [localSessionStudyTime, setLocalSessionStudyTime] = useState(0)

  useEffect(() => {
    setLocalCardTime(0)
    if (timeLeftRef) timeLeftRef.current = 0
  }, [currentIndex, timeLeftRef])

  useEffect(() => {
    if (timeLeftRef) timeLeftRef.current = localCardTime
  }, [localCardTime, timeLeftRef])

  useEffect(() => {
    if (sessionStudyTimeRef) sessionStudyTimeRef.current = localSessionStudyTime
  }, [localSessionStudyTime, sessionStudyTimeRef])

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.hidden || !document.hasFocus()) return
      if (showFeedback || hasRated) return

      setLocalCardTime(prev => prev + 1)
      setLocalSessionStudyTime(prev => prev + 1)
    }, 1000)

    return () => clearInterval(timer)
  }, [showFeedback, hasRated])

  const defaultFormatTime = (secs: number) => {
    if (secs < 60) return `${secs}s`
    const m = Math.floor(secs / 60)
    const s = secs % 60
    if (m < 60) return `${m}m ${s < 10 ? '0' : ''}${s}s`
    const h = Math.floor(m / 60)
    const remM = m % 60
    return `${h}h ${remM}m`
  }

  const formatTime = formatHeaderTime || defaultFormatTime

  const displayCardTime = useMemo(() => `${localCardTime}s`, [localCardTime])
  const displayTodayTime = useMemo(() => formatTime(initialTodayTime + localSessionStudyTime), [initialTodayTime, localSessionStudyTime, formatTime])

  const displayTotalXP = useMemo(() => {
    if (xp >= 1000000) return `${(xp / 1000000).toFixed(1)}M`
    if (xp >= 10000) return `${(xp / 1000).toFixed(1)}k`
    return xp.toLocaleString()
  }, [xp])

  // Accuracy calculation
  const accuracyPercent = useMemo(() => {
    if (answeredCount === 0) return null
    return Math.round((correctCount / answeredCount) * 100)
  }, [answeredCount, correctCount])

  // Average speed (seconds per card)
  const avgSpeed = useMemo(() => {
    if (answeredCount === 0 || localSessionStudyTime === 0) return null
    const secPerCard = (localSessionStudyTime / answeredCount).toFixed(1)
    return `${secPerCard}s`
  }, [answeredCount, localSessionStudyTime])

  // Universal Fallback Pipeline (Always active for any deck or study mode)
  const effectivePipeline: PipelineStepStatus[] = useMemo(() => {
    if (pipeline && pipeline.length > 0) return pipeline;
    const modeKey = activeMode || 'fsrs';
    const meta = MODE_META_DICT[modeKey] || MODE_META_DICT.fsrs_review;
    return [{
      type: (['new_cards', 'fsrs_review', 'mcq', 'typing', 'study_time'].includes(modeKey) ? modeKey : 'fsrs_review') as any,
      label: meta.label,
      daily_count: subProgressTotal || totalCards || 20,
      done: false,
      url: '',
      progress: {}
    }];
  }, [pipeline, activeMode, subProgressTotal, totalCards]);

  const currentStep = effectivePipeline[Math.min(currentStepIndex || 0, effectivePipeline.length - 1)] || null
  const meta = modeBadge || (activeMode && MODE_META_DICT[activeMode]) || (currentStep ? (MODE_META_DICT[currentStep.type] || MODE_META_DICT.new_cards) : MODE_META_DICT.new_cards)

  const hasSubProg = typeof subProgressCurr === 'number' && typeof subProgressTotal === 'number' && subProgressTotal > 0
  const subPercent = hasSubProg ? Math.min(100, Math.round((subProgressCurr / subProgressTotal) * 100)) : 0
  const isGoalReached = hasSubProg && subProgressCurr >= subProgressTotal
  const extraCount = hasSubProg && subProgressCurr > subProgressTotal ? subProgressCurr - subProgressTotal : 0
  const isOverachieved = extraCount > 0

  const praiseMsg = isOverachieved 
    ? OVERACHIEVE_PRAISES[(extraCount - 1) % OVERACHIEVE_PRAISES.length] 
    : (isGoalReached ? 'DAILY GOAL REACHED!' : 'VOCAB PROGRESS!')

  useEffect(() => {
    if (
      typeof subProgressCurr === 'number' &&
      typeof prevCurrRef.current === 'number' &&
      subProgressCurr > prevCurrRef.current
    ) {
      setIsSurging(true)
      onSurgeChange?.(true)
      const t = setTimeout(() => {
        setIsSurging(false)
        onSurgeChange?.(false)
      }, 2000)
      return () => {
        clearTimeout(t)
        onSurgeChange?.(false)
      }
    }
    prevCurrRef.current = subProgressCurr
  }, [subProgressCurr, onSurgeChange])

  const toggleViewMode = () => {
    setViewMode((prev) => {
      const next = prev === 0 ? 1 : 0
      onViewModeChange?.(next)
      return next
    })
  }

  const [reloadMode, setReloadMode] = useState(false)
  const [showModeCount, setShowModeCount] = useState(false)
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reloadResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const skipNextExitClickRef = useRef(false)
  const modeLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const modeResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const skipNextModeClickRef = useRef(false)

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
      if (reloadResetTimerRef.current) clearTimeout(reloadResetTimerRef.current)
      if (modeLongPressTimerRef.current) clearTimeout(modeLongPressTimerRef.current)
      if (modeResetTimerRef.current) clearTimeout(modeResetTimerRef.current)
    }
  }, [])

  const clearModeLongPressTimer = () => {
    if (modeLongPressTimerRef.current) {
      clearTimeout(modeLongPressTimerRef.current)
      modeLongPressTimerRef.current = null
    }
  }

  const handleModePointerDown = (e: React.PointerEvent) => {
    e.stopPropagation()
    clearModeLongPressTimer()
    modeLongPressTimerRef.current = setTimeout(() => {
      skipNextModeClickRef.current = true
      setShowModeCount(prev => !prev)
      try {
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          navigator.vibrate(15)
        }
      } catch {
        // Ignore vibration errors
      }
      if (modeResetTimerRef.current) clearTimeout(modeResetTimerRef.current)
      modeResetTimerRef.current = setTimeout(() => {
        setShowModeCount(false)
      }, 3500)
    }, 400)
  }

  const handleModeClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (skipNextModeClickRef.current) {
      skipNextModeClickRef.current = false
      return
    }
    onOpenStudyConsole?.()
  }

  const hasActiveFilter = Boolean(filterScope && filterScope !== 'all')
  const modeProgressLabel = progressPillText
    ? progressPillText
    : `${hasSubProg ? subProgressCurr : (currentIndex + 1)}/${hasSubProg ? subProgressTotal : (totalCards || '--')}`

  const modeAccent = useMemo(() => {
    switch (activeMode) {
      case 'fsrs':
        return { dot: 'bg-emerald-500', text: 'text-emerald-700', ring: 'border-emerald-200/70' }
      case 'new':
        return { dot: 'bg-indigo-500', text: 'text-indigo-700', ring: 'border-indigo-200/70' }
      case 'review':
        return { dot: 'bg-sky-500', text: 'text-sky-700', ring: 'border-sky-200/70' }
      case 'skim':
      case 'speed_skim':
      case 'flip':
        return { dot: 'bg-amber-500', text: 'text-amber-700', ring: 'border-amber-200/70' }
      case 'autoplay':
        return { dot: 'bg-cyan-500', text: 'text-cyan-700', ring: 'border-cyan-200/70' }
      default:
        return { dot: 'bg-teal-500', text: 'text-teal-700', ring: 'border-teal-200/70' }
    }
  }, [activeMode])

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }

  const handleExitPointerDown = () => {
    if (!onForceRefresh || reloadMode) return
    clearLongPressTimer()
    longPressTimerRef.current = setTimeout(() => {
      skipNextExitClickRef.current = true
      setReloadMode(true)
      try {
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          navigator.vibrate(20)
        }
      } catch {
        // Ignore vibration errors
      }
      if (reloadResetTimerRef.current) clearTimeout(reloadResetTimerRef.current)
      reloadResetTimerRef.current = setTimeout(() => {
        setReloadMode(false)
      }, 4000)
    }, 500)
  }

  const handleExitClick = () => {
    if (skipNextExitClickRef.current) {
      skipNextExitClickRef.current = false
      return
    }
    if (reloadMode && onForceRefresh) {
      if (reloadResetTimerRef.current) clearTimeout(reloadResetTimerRef.current)
      setReloadMode(false)
      onForceRefresh()
      return
    }
    onExit?.()
  }

  return (
    <div className={cn("relative w-full flex items-center gap-2 select-none min-w-0 h-9", className)}>
      {/* 1. LEFT: Exit button (hold 500ms to morph into Clear Cache & Reload) */}
      <div className="flex items-center shrink-0 z-[260] relative pointer-events-auto">
        {onExit && (
          <button
            type="button"
            onPointerDown={handleExitPointerDown}
            onPointerUp={clearLongPressTimer}
            onPointerLeave={clearLongPressTimer}
            onPointerCancel={clearLongPressTimer}
            onContextMenu={(e) => {
              if (onForceRefresh) e.preventDefault()
            }}
            onClick={handleExitClick}
            className={cn(
              "w-8.5 h-8.5 rounded-full border flex items-center justify-center transition-all active:scale-95 shrink-0 cursor-pointer",
              reloadMode
                ? "bg-orange-500 hover:bg-orange-600 text-white border-orange-400 shadow-sm shadow-orange-500/25"
                : "bg-slate-100/90 hover:bg-rose-50 text-slate-500 hover:text-rose-600 border-slate-200/70 hover:border-rose-200"
            )}
            title={reloadMode ? "Tap to clear cache & reload" : "Exit session (Hold to reload cache)"}
          >
            {reloadMode ? <RotateCcw className="w-3.5 h-3.5" /> : <X className="w-4 h-4" />}
          </button>
        )}
      </div>

      {/* 2. FULL BAR FLIP CONTAINER */}
      <div 
        onClick={toggleViewMode}
        className="flex-1 flex items-center min-w-0 h-full cursor-pointer z-[140] group"
        title="Click to toggle between Deck Info ⇄ Live HUD Stats"
      >
        <div className="w-full h-full flex items-center rounded-full bg-slate-100/85 hover:bg-slate-100 border border-slate-200/75 p-1 backdrop-blur-md shadow-[inset_0_1px_1px_rgba(255,255,255,0.8)] transition-all overflow-hidden relative">
          {/* Micro Dynamic Reward Banner inside Quick Bar */}
          <AnimatePresence>
            {badgeVisible && (badgeMessage || (xpFloat?.visible && (xpFloat?.amount ?? 0) > 0)) && (
              <motion.div
                key="header-reward-banner"
                initial={{ opacity: 0, y: -24, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -24, scale: 0.95 }}
                transition={{ duration: 0.22, ease: "easeOut" }}
                className={cn(
                  "absolute inset-0 z-[160] flex items-center justify-between px-3 font-black text-xs sm:text-sm tracking-wide shadow-xs",
                  badgeMessage && (badgeMessage.toLowerCase().includes('incorrect') || badgeMessage.toLowerCase().includes('slip') || badgeMessage.toLowerCase().includes('almost') || badgeMessage.toLowerCase().includes('keep going'))
                    ? "bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white"
                    : "bg-gradient-to-r from-emerald-600 via-teal-600 to-indigo-600 text-white"
                )}
              >
                <div className="flex items-center gap-1.5 min-w-0 truncate">
                  <Sparkles className="w-3.5 h-3.5 text-amber-300 animate-spin shrink-0" />
                  <span className="truncate drop-shadow-xs font-black uppercase text-[11px] sm:text-xs">
                    {badgeMessage || "POINT BONUS!"}
                  </span>
                </div>
                {xpFloat && (xpFloat.amount ?? 0) > 0 ? (
                  <motion.span
                    initial={{ scale: 0.7, opacity: 0 }}
                    animate={{ scale: [1, 1.15, 1], opacity: 1 }}
                    className="px-2 py-0.5 rounded-full bg-white/25 text-white text-[10.5px] font-black tracking-tight shrink-0 shadow-xs backdrop-blur-xs ml-2"
                  >
                    +{xpFloat.amount} XP ✨
                  </motion.span>
                ) : null}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence mode="wait" initial={false}>
            {viewMode === 0 ? (
              /* ========================================================================= */
              /* FACE 1: DECK TITLE & MODE                                                 */
              /* ========================================================================= */
              <motion.div
                key="face-deck-title"
                initial={{ opacity: 0, rotateX: 90 }}
                animate={{ opacity: 1, rotateX: 0 }}
                exit={{ opacity: 0, rotateX: -90 }}
                transition={{ duration: 0.18, ease: "easeInOut" }}
                className="w-full h-full flex items-center justify-between gap-2 min-w-0"
              >
                {/* Left side of Face 1: Deck Title + subtle flip hint */}
                <div className="flex items-center min-w-0 flex-1 pl-2 gap-1.5">
                  <ChevronsUpDown className="w-3 h-3 text-slate-400/80 shrink-0 group-hover:text-indigo-500 transition-colors" />
                  <h1 className="text-xs sm:text-[13px] font-bold text-slate-700 tracking-tight truncate" title={deckTitle}>
                    {deckTitle || 'Vocaburn Study Session'}
                  </h1>
                </div>

                {/* Right side of Face 1: Step Dots + Combo + Elevated Inset Mode Pill */}
                <div className="flex items-center gap-1.5 shrink-0 h-full">
                  {/* Step Stepper Dots */}
                  {effectivePipeline.length > 1 && (
                    <div className="flex items-center gap-1 shrink-0" title={`Step ${(currentStepIndex || 0) + 1}/${effectivePipeline.length}`}>
                      {effectivePipeline.map((_, idx) => (
                        <div
                          key={idx}
                          className={cn(
                            "h-1.5 rounded-full transition-all duration-300",
                            idx === currentStepIndex
                              ? "w-3.5 bg-gradient-to-r from-indigo-500 to-purple-600 shadow-[0_0_8px_rgba(99,102,241,0.5)]"
                              : idx < (currentStepIndex || 0)
                                ? "w-1.5 bg-emerald-500 shadow-[0_0_4px_rgba(16,185,129,0.4)]"
                                : "w-1.5 bg-slate-200"
                          )}
                        />
                      ))}
                    </div>
                  )}

                  {/* Combo Streak Flame Badge */}
                  {comboStreak >= 3 && (
                    <div 
                      className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-gradient-to-r from-amber-500 to-rose-500 text-white text-[10px] font-black shrink-0 animate-pulse shadow-2xs"
                      title={`${comboStreak} consecutive correct answers!`}
                    >
                      <Flame className="w-2.5 h-2.5 fill-white text-white" />
                      <span>{comboStreak}x</span>
                    </div>
                  )}

                  {/* Inset Elevated Mode Pill (Tap: switch mode, Hold: show card count) */}
                  <button 
                    type="button"
                    onPointerDown={handleModePointerDown}
                    onPointerUp={clearModeLongPressTimer}
                    onPointerLeave={clearModeLongPressTimer}
                    onPointerCancel={clearModeLongPressTimer}
                    onContextMenu={(e) => e.preventDefault()}
                    onClick={handleModeClick}
                    className={cn(
                      "h-full flex items-center gap-1.5 px-2.5 rounded-full border text-xs font-extrabold shrink-0 tracking-tight transition-all cursor-pointer active:scale-95 shadow-xs",
                      showModeCount
                        ? "bg-slate-900 text-white border-slate-800"
                        : cn("bg-white hover:bg-slate-50/90", modeAccent.text, modeAccent.ring)
                    )}
                    title={showModeCount ? `${modeProgressLabel} • Tap to switch mode` : `${currentStep?.label || meta.label} (${modeProgressLabel}) • Tap: switch mode • Hold: show progress`}
                  >
                    {showModeCount ? (
                      <span className="text-[11px] font-black tracking-tight tabular-nums whitespace-nowrap">
                        {modeProgressLabel}
                      </span>
                    ) : (
                      <>
                        <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", modeAccent.dot)} />
                        {isRandom ? (
                          <Shuffle className="w-3 h-3 stroke-[2.4] text-violet-500 shrink-0" />
                        ) : (
                          <ArrowRightLeft className="w-3 h-3 stroke-[2] text-slate-400 shrink-0" />
                        )}
                        {hasActiveFilter && (
                          <Filter className="w-2.5 h-2.5 text-amber-500 shrink-0" />
                        )}
                        <span className="text-[11px] font-extrabold tracking-tight whitespace-nowrap">
                          {meta.short}
                        </span>
                        <ChevronDown className="w-3 h-3 opacity-50 shrink-0 -ml-0.5" />
                      </>
                    )}
                  </button>
                </div>
              </motion.div>
            ) : (
              /* ========================================================================= */
              /* FACE 2: SLEEK & HARMONIOUS LIVE HUD STATS                                 */
              /* ========================================================================= */
              <motion.div
                key="face-stats-hud"
                initial={{ opacity: 0, rotateX: -90 }}
                animate={{ opacity: 1, rotateX: 0 }}
                exit={{ opacity: 0, rotateX: 90 }}
                transition={{ duration: 0.18, ease: "easeInOut" }}
                className="w-full flex items-center justify-around gap-1 text-xs min-w-0 font-mono py-0.5"
              >
                {/* 1. Timer */}
                <div 
                  className="flex items-center justify-center gap-1.5 px-2 py-0.5 rounded-lg bg-emerald-50/80 border border-emerald-200/50 hover:bg-emerald-100/80 transition-colors shrink-0" 
                  title={`Card: ${displayCardTime} • Today: ${displayTodayTime}`}
                >
                  <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="font-black text-[11px] text-emerald-700 tracking-tight">{displayCardTime}</span>
                  <span className="text-emerald-700/60 text-[9.5px] hidden md:inline font-bold">({displayTodayTime})</span>
                </div>

                <div className="w-[1px] h-3.5 bg-slate-200/80 shrink-0" />

                {/* 2. Progress */}
                <div 
                  className="flex items-center justify-center gap-1.5 px-2 py-0.5 rounded-lg bg-indigo-50/80 border border-indigo-200/50 hover:bg-indigo-100/80 transition-colors shrink-0" 
                  title="Current card progress"
                >
                  <Target className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                  <span className="font-black text-[11px] text-indigo-800 tracking-tight">
                    {hasSubProg ? `${subProgressCurr}/${subProgressTotal}` : `${currentIndex + 1}/${totalCards || '--'}`}
                  </span>
                  {cardsRemaining > 0 && (
                    <span className="text-indigo-600/70 text-[9px] hidden lg:inline font-bold">({cardsRemaining} left)</span>
                  )}
                </div>

                {/* 3. Accuracy (if available) */}
                {accuracyPercent !== null && (
                  <>
                    <div className="w-[1px] h-3.5 bg-slate-200/80 hidden sm:block shrink-0" />
                    <div 
                      className="hidden sm:flex items-center justify-center gap-1.5 px-2 py-0.5 rounded-lg bg-teal-50/80 border border-teal-200/50 hover:bg-teal-100/80 transition-colors shrink-0" 
                      title={`Accuracy: ${correctCount}/${answeredCount} correct`}
                    >
                      <Gauge className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span className={cn(
                        "font-black text-[11px] tracking-tight",
                        accuracyPercent >= 80 ? "text-emerald-700" : accuracyPercent >= 60 ? "text-amber-700" : "text-rose-700"
                      )}>
                        {accuracyPercent}%
                      </span>
                    </div>
                  </>
                )}

                {/* 4. Avg Speed (large screens) */}
                {avgSpeed && (
                  <>
                    <div className="w-[1px] h-3.5 bg-slate-200/80 hidden xl:block shrink-0" />
                    <div 
                      className="hidden xl:flex items-center justify-center gap-1 px-2 py-0.5 rounded-lg bg-cyan-50/80 border border-cyan-200/50 hover:bg-cyan-100/80 transition-colors shrink-0" 
                      title="Average speed per card"
                    >
                      <Zap className="w-3.5 h-3.5 text-cyan-600 shrink-0" />
                      <span className="font-black text-[10.5px] text-cyan-700">{avgSpeed}/c</span>
                    </div>
                  </>
                )}

                <div className="w-[1px] h-3.5 bg-slate-200/80 shrink-0" />

                {/* 5. XP Score */}
                <div 
                  className="flex items-center justify-center gap-1.5 px-2 py-0.5 rounded-lg bg-amber-50/80 border border-amber-200/50 hover:bg-amber-100/80 transition-colors shrink-0 relative" 
                  title={`Session: +${sessionXP} XP | Total: ${xp.toLocaleString()} XP`}
                >
                  <Trophy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span className="font-black text-[11px] text-amber-800 tracking-tight">
                    {sessionXP > 0 ? `+${sessionXP}` : displayTotalXP}
                  </span>
                  <span className="text-[9px] text-amber-600/80 font-black">XP</span>

                  {/* Micro floating particle when XP is gained */}
                  <AnimatePresence>
                    {xpFloat?.visible && (xpFloat.amount ?? 0) > 0 && (
                      <motion.div
                        initial={{ opacity: 0, y: 0, scale: 0.6 }}
                        animate={{ opacity: 1, y: -16, scale: 1 }}
                        exit={{ opacity: 0, y: -24, scale: 0.8 }}
                        transition={{ duration: 0.8, ease: "easeOut" }}
                        className="absolute -top-3 left-1/2 -translate-x-1/2 px-1.5 py-0.2 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 text-white font-black text-[9px] shadow-sm pointer-events-none whitespace-nowrap z-[170]"
                      >
                        +{xpFloat.amount}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* 6. Streak or Combo */}
                {(streakCount > 0 || comboStreak >= 3) && (
                  <>
                    <div className="w-[1px] h-3.5 bg-slate-200/80 shrink-0" />
                    <div 
                      className="flex items-center justify-center gap-1.5 px-2 py-0.5 rounded-lg bg-orange-50/80 border border-orange-200/50 hover:bg-orange-100/80 transition-colors shrink-0" 
                      title={comboStreak >= 3 ? `Combo: ${comboStreak} correct streak | Streak: ${streakCount}d` : `Streak: ${streakCount} consecutive days`}
                    >
                      <Flame className="w-3.5 h-3.5 text-orange-500 fill-orange-500 shrink-0" />
                      <span className="font-black text-[11px] text-orange-700 tracking-tight">
                        {comboStreak >= 3 ? `${comboStreak}x` : `${streakCount}d`}
                      </span>
                    </div>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  )
}
