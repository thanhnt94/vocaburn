import React, { useState, useEffect } from 'react'
import { Brain, Sparkles, ArrowLeft, CheckCircle2, Check } from 'lucide-react'

export interface SessionLoadingScreenProps {
  progress?: number
  statusText?: string
  subText?: string
  modeTitle?: string
  onCancel?: () => void
}

export const SessionLoadingScreen: React.FC<SessionLoadingScreenProps> = ({
  progress,
  statusText,
  subText,
  modeTitle = 'PRACTICE SESSION',
  onCancel
}) => {
  const [tipIndex, setTipIndex] = useState(0)
  const [simulatedProgress, setSimulatedProgress] = useState(8)
  const [displayProgress, setDisplayProgress] = useState(8)
  const [elapsedSec, setElapsedSec] = useState(0)

  const tips = [
    "Full-deck randomization challenges your brain for instant active recall.",
    "Spaced repetition strengthens long-term memory retrieval up to 10x.",
    "Reflex training in MCQ sharpens test response time for JLPT exams.",
    "Consistent daily practice keeps your streak flame burning bright! 🔥",
    "Active recall is proven to be 300% more effective than passive reading."
  ]

  useEffect(() => {
    const timer = setInterval(() => {
      setTipIndex(prev => (prev + 1) % tips.length)
    }, 3200)
    return () => clearInterval(timer)
  }, [tips.length])

  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSec(prev => prev + 1)
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  // Gentle trickle while waiting for server TTFB (progress <= 8) or when progress is undefined
  useEffect(() => {
    if (progress !== undefined && progress > 8) return

    const interval = setInterval(() => {
      setSimulatedProgress(prev => {
        if (progress !== undefined) {
          // Trickle smoothly up to 18% while waiting for first response bytes
          return prev < 18 ? prev + 1 : prev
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
    ? (progress <= 8 ? Math.max(progress, simulatedProgress) : Math.min(100, Math.max(0, progress)))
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

  return (
    <div className="h-screen h-[100dvh] flex flex-col items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/30 to-slate-100 text-slate-800 p-5 selection:bg-indigo-100 overflow-hidden relative">
      {/* Background glow effects */}
      <div className="absolute top-1/4 -left-12 w-64 h-64 bg-indigo-300/15 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 -right-12 w-64 h-64 bg-purple-300/15 rounded-full blur-3xl pointer-events-none" />

      {/* Main Glass Card */}
      <div className="relative flex flex-col items-center w-full max-w-sm text-center p-7 bg-white/90 backdrop-blur-xl rounded-3xl shadow-2xl shadow-indigo-100/70 border border-white/80">

        {/* Mode Pill Badge */}
        <div className="inline-flex items-center gap-1.5 px-3 py-1 mb-4 text-[11px] font-black uppercase tracking-wider rounded-full bg-indigo-50 text-indigo-600 border border-indigo-200/60 shadow-xs">
          <Sparkles className="w-3.5 h-3.5 text-amber-500 animate-spin duration-3000" />
          <span>{modeTitle}</span>
        </div>

        {/* Central Animated Icon */}
        <div className="relative mb-4 flex items-center justify-center w-16 h-16 bg-gradient-to-br from-indigo-500 via-indigo-600 to-purple-600 rounded-2xl shadow-lg shadow-indigo-300/40 text-white transition-transform duration-300">
          {isDone ? (
            <CheckCircle2 className="w-8 h-8 text-white animate-bounce" />
          ) : (
            <Brain className="w-8 h-8 text-white animate-pulse" />
          )}
          <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-500" />
          </span>
        </div>

        {/* Percentage Number Display */}
        <div className="flex items-baseline justify-center mb-2.5">
          <span className="text-5xl font-black tracking-tight text-slate-800 tabular-nums">
            {roundedProgress}
          </span>
          <span className="text-2xl font-black text-indigo-600 ml-1">%</span>
        </div>

        {/* Modern Shimmer Progress Bar */}
        <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden p-0.5 border border-slate-200/80 shadow-inner mb-3.5 relative">
          <div
            className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-purple-500 to-emerald-400 transition-all duration-150 ease-out relative shadow-sm overflow-hidden"
            style={{ width: `${Math.min(100, Math.max(0, displayProgress))}%` }}
          >
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-pulse" />
          </div>
        </div>

        {/* 3-Step Pipeline Indicator */}
        <div className="w-full flex items-center justify-between px-2 mb-4">
          {stages.map((st, idx) => {
            const done = stageIndex > idx
            const active = stageIndex === idx
            return (
              <React.Fragment key={st.label}>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold transition-colors ${
                      done
                        ? 'bg-emerald-500 text-white'
                        : active
                        ? 'bg-indigo-600 text-white ring-4 ring-indigo-100'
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

        {/* Dynamic Status Text */}
        <h3 className="text-sm font-bold text-slate-700 tracking-wide mb-1 tabular-nums">
          {statusText || (isDone ? "Ready! Launching session..." : "Loading session data...")}
        </h3>
        <p className="text-xs font-medium text-slate-400 mb-5">
          {elapsedSec >= 3 && !isDone
            ? "Caching full deck for instant flipping & randomizing..."
            : (subText || "Preparing cards & study session")}
        </p>

        {/* Rotating Inspiring Tip */}
        <div className="w-full pt-3.5 border-t border-slate-100 flex items-center justify-center min-h-[44px]">
          <p key={tipIndex} className="text-xs font-semibold text-slate-500 px-2 leading-relaxed animate-fadeIn">
            {tips[tipIndex]}
          </p>
        </div>
      </div>

      {/* Return Button if loading takes time or user changed mind */}
      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="mt-5 flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-slate-600 transition-colors py-2 px-4 rounded-xl hover:bg-slate-200/50"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Return to Deck</span>
        </button>
      )}
    </div>
  )
}
