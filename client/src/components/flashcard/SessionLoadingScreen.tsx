import React, { useState, useEffect } from 'react'
import { Brain, Sparkles, ArrowLeft, CheckCircle2, Check, RotateCcw, Lightbulb } from 'lucide-react'

export interface SessionLoadingScreenProps {
  progress?: number
  statusText?: string
  subText?: string
  modeTitle?: string
  onCancel?: () => void
  onForceRefresh?: () => void | Promise<void>
}

interface StudyTip {
  tag: string
  text: string
}

const STUDY_TIPS: StudyTip[] = [
  {
    tag: 'ACTIVE RECALL',
    text: 'Trying to recall an answer before flipping strengthens neural pathways 3x more than rereading.'
  },
  {
    tag: 'FSRS V6',
    text: 'Spaced repetition schedules each card right before you would forget it — maximizing retention with fewer reviews.'
  },
  {
    tag: 'RANDOMIZATION',
    text: 'Shuffling the full deck prevents pattern memorization and builds genuine exam-ready recall.'
  },
  {
    tag: 'CONSISTENCY',
    text: 'Short daily sessions beat cramming. Keep your streak alive with just 10 focused minutes today.'
  },
  {
    tag: 'SPEED & REFLEX',
    text: 'Trust your first instinct on familiar cards and save your energy for the tricky ones.'
  }
]

export const SessionLoadingScreen: React.FC<SessionLoadingScreenProps> = ({
  progress,
  statusText,
  subText,
  modeTitle = 'PRACTICE SESSION',
  onCancel,
  onForceRefresh
}) => {
  const [tipIndex, setTipIndex] = useState(0)
  const [simulatedProgress, setSimulatedProgress] = useState(8)
  const [displayProgress, setDisplayProgress] = useState(8)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [isRefreshing, setIsRefreshing] = useState(false)

  useEffect(() => {
    const timer = setInterval(() => {
      setTipIndex(prev => (prev + 1) % STUDY_TIPS.length)
    }, 3600)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSec(prev => prev + 1)
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  // Gentle trickle while waiting for server TTFB or /play-state sync so bar never looks frozen
  useEffect(() => {
    if (progress !== undefined && progress >= 95) return

    const cap = progress === undefined
      ? 92
      : progress <= 8
      ? 22
      : Math.min(88, progress + 45)

    setSimulatedProgress(prev => (progress !== undefined ? Math.max(prev, progress) : prev))

    const interval = setInterval(() => {
      setSimulatedProgress(prev => {
        if (progress !== undefined) {
          return prev < cap ? prev + 1 : prev
        }
        if (prev < 40) return prev + 4
        if (prev < 75) return prev + 2
        if (prev < 92) return prev + 1
        return prev
      })
    }, progress !== undefined ? 220 : 120)

    return () => clearInterval(interval)
  }, [progress])

  const target = progress !== undefined
    ? (progress >= 95 ? Math.min(100, progress) : Math.max(progress, simulatedProgress))
    : simulatedProgress

  useEffect(() => {
    const interval = setInterval(() => {
      setDisplayProgress(prev => {
        if (prev < target) {
          const step = Math.max(1, Math.ceil((target - prev) / 3))
          return Math.min(target, prev + step)
        }
        if (prev > target) {
          return target
        }
        return prev
      })
    }, 25)

    return () => clearInterval(interval)
  }, [target])

  const roundedProgress = Math.round(displayProgress)
  const isDone = roundedProgress >= 100
  const stageIndex = isDone ? 3 : roundedProgress >= 95 ? 2 : roundedProgress >= 20 ? 1 : 0

  const stages = [
    { label: 'Connect' },
    { label: 'Download' },
    { label: 'Prepare' }
  ]

  const currentTip = STUDY_TIPS[tipIndex]

  const handleManualRefresh = async () => {
    if (!onForceRefresh || isRefreshing) return
    setIsRefreshing(true)
    setSimulatedProgress(6)
    setDisplayProgress(6)
    setElapsedSec(0)
    try {
      await onForceRefresh()
    } finally {
      setIsRefreshing(false)
    }
  }

  return (
    <div className="h-screen h-[100dvh] w-full flex flex-col items-center justify-center bg-gradient-to-br from-slate-50 via-orange-50/40 to-indigo-50/50 text-slate-800 px-4 py-6 selection:bg-orange-100 overflow-hidden relative">
      {/* Subtle ambient background glow */}
      <div className="absolute -top-20 -left-20 w-72 h-72 bg-orange-300/20 rounded-full blur-3xl pointer-events-none animate-pulse" />
      <div className="absolute -bottom-24 -right-20 w-80 h-80 bg-indigo-300/20 rounded-full blur-3xl pointer-events-none animate-pulse" />
      <div
        className="absolute inset-0 opacity-[0.35] pointer-events-none"
        style={{
          backgroundImage: 'radial-gradient(rgba(148, 163, 184, 0.25) 1px, transparent 1px)',
          backgroundSize: '20px 20px'
        }}
      />

      {/* Main Glass Card */}
      <div className="relative flex flex-col items-center w-full max-w-[360px] text-center p-6 bg-white/90 backdrop-blur-xl rounded-[28px] shadow-[0_20px_50px_-15px_rgba(15,23,42,0.12)] border border-white">

        {/* Top Row: Mode Badge + Elapsed Timer */}
        <div className="w-full flex items-center justify-between gap-2 mb-5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider rounded-full bg-gradient-to-r from-orange-50 to-amber-50 text-orange-600 border border-orange-200/70">
            <Sparkles className="w-3 h-3 text-amber-500 animate-spin" style={{ animationDuration: '4s' }} />
            <span className="truncate max-w-[200px]">{modeTitle}</span>
          </div>
          <span className="text-[11px] font-bold text-slate-400 tabular-nums px-2 py-0.5 rounded-full bg-slate-100/80">
            {elapsedSec}s
          </span>
        </div>

        {/* Stacked 3D Mini Flashcard Hero Emblem */}
        <div className="relative mb-5 flex items-center justify-center animate-float-gentle">
          {/* Back decorative tilted cards */}
          <div className="absolute w-16 h-16 rounded-2xl bg-indigo-100 border border-indigo-200/80 -rotate-12 -translate-x-2.5 translate-y-0.5 shadow-xs" />
          <div className="absolute w-16 h-16 rounded-2xl bg-amber-100 border border-amber-200/80 rotate-12 translate-x-2.5 translate-y-0.5 shadow-xs" />

          {/* Front Hero Card */}
          <div className="relative flex items-center justify-center w-16 h-16 bg-gradient-to-br from-orange-500 via-rose-500 to-indigo-600 rounded-2xl shadow-lg shadow-orange-500/25 text-white ring-4 ring-white">
            {isDone ? (
              <CheckCircle2 className="w-8 h-8 text-white animate-bounce" />
            ) : (
              <Brain className="w-8 h-8 text-white animate-pulse" />
            )}
            <span className="absolute -top-1.5 -right-1.5 flex h-3.5 w-3.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-500 ring-2 ring-white" />
            </span>
          </div>
        </div>

        {/* Percentage + Status Header */}
        <div className="flex items-baseline justify-center mb-1">
          <span className="text-4xl font-black tracking-tight text-slate-800 tabular-nums">
            {roundedProgress}
          </span>
          <span className="text-xl font-black text-orange-500 ml-0.5">%</span>
        </div>

        <h3 className="text-sm font-bold text-slate-800 tracking-tight mb-0.5 tabular-nums">
          {isRefreshing
            ? 'Clearing cache & reloading...'
            : statusText || (isDone ? 'Ready! Launching session...' : 'Loading session data...')}
        </h3>
        <p className="text-[11px] font-medium text-slate-400 mb-4 min-h-[16px]">
          {elapsedSec >= 3 && !isDone
            ? 'Caching full deck for instant flipping & randomizing...'
            : (subText || 'Preparing cards & study session')}
        </p>

        {/* Progress Bar */}
        <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden p-0.5 border border-slate-200/70 shadow-inner mb-3.5">
          <div
            className="h-full rounded-full bg-gradient-to-r from-orange-500 via-pink-500 to-indigo-500 transition-all duration-150 ease-out relative overflow-hidden"
            style={{ width: `${Math.min(100, Math.max(0, displayProgress))}%` }}
          >
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-shimmer-sweep" />
          </div>
        </div>

        {/* 3-Step Pipeline Indicator */}
        <div className="w-full flex items-center justify-between px-1 mb-5">
          {stages.map((st, idx) => {
            const done = stageIndex > idx
            const active = stageIndex === idx
            return (
              <React.Fragment key={st.label}>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold transition-all ${
                      done
                        ? 'bg-emerald-500 text-white'
                        : active
                        ? 'bg-orange-500 text-white ring-3 ring-orange-100'
                        : 'bg-slate-200 text-slate-400'
                    }`}
                  >
                    {done ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : idx + 1}
                  </span>
                  <span
                    className={`text-[11px] font-bold transition-colors ${
                      done
                        ? 'text-emerald-600'
                        : active
                        ? 'text-slate-800'
                        : 'text-slate-400'
                    }`}
                  >
                    {st.label}
                  </span>
                </div>
                {idx < stages.length - 1 && (
                  <div
                    className={`flex-1 h-0.5 mx-2 rounded-full transition-colors ${
                      stageIndex > idx ? 'bg-emerald-400' : 'bg-slate-200'
                    }`}
                  />
                )}
              </React.Fragment>
            )
          })}
        </div>

        {/* Interactive Tip Card (tap to cycle) */}
        <button
          type="button"
          onClick={() => setTipIndex(prev => (prev + 1) % STUDY_TIPS.length)}
          className="w-full text-left p-3.5 rounded-2xl bg-gradient-to-br from-slate-50 to-indigo-50/40 border border-slate-200/70 hover:border-indigo-200/80 active:scale-[0.99] transition-all cursor-pointer group"
          title="Tap for next tip"
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-black tracking-wider text-indigo-600 uppercase">
              <Lightbulb className="w-3 h-3 text-amber-500" />
              {currentTip.tag}
            </span>
            <span className="text-[10px] font-semibold text-slate-400 group-hover:text-indigo-500 transition-colors">
              Tap for next tip
            </span>
          </div>
          <p key={tipIndex} className="text-xs font-medium text-slate-600 leading-relaxed animate-fadeIn">
            {currentTip.text}
          </p>
        </button>
      </div>

      {/* Bottom Action Bar */}
      {(onCancel || onForceRefresh) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-800 bg-white/80 hover:bg-white border border-slate-200/80 shadow-xs transition-all py-2 px-3.5 rounded-xl active:scale-95"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Return to Deck</span>
            </button>
          )}
          {onForceRefresh && (
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              className="flex items-center gap-1.5 text-xs font-bold text-orange-600 hover:text-orange-700 bg-orange-50/90 hover:bg-orange-100/80 border border-orange-200/80 shadow-xs transition-all py-2 px-3.5 rounded-xl active:scale-95 disabled:opacity-60"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{isRefreshing ? 'Reloading...' : 'Clear Cache & Reload'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}
