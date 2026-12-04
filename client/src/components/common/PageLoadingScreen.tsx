import React, { useState, useEffect } from 'react'
import { Brain, Sparkles, Lightbulb, RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'

const CALM_TIPS = [
  { tag: 'ACTIVE RECALL', text: 'Pausing for 2 seconds to recall before peeking builds 3x stronger memory.' },
  { tag: 'FSRS V6', text: 'Each review is timed right before forgetting to minimize your daily workload.' },
  { tag: 'CONSISTENCY', text: 'Just 10 focused minutes a day outperforms hours of last-minute cramming.' },
  { tag: 'DEEP FOCUS', text: 'Relax your pace — steady accuracy compounds faster than rushing through cards.' },
]

export interface PageLoadingScreenProps {
  badge?: string
  title?: string
  subtitle?: string
  icon?: React.ReactNode
  variant?: 'light' | 'dark' | 'auto'
  fullScreen?: boolean
  showTips?: boolean
  onRetry?: () => void
  className?: string
}

/**
 * Unified, soothing page-level loading screen matching Vocaburn's 3D card & glassmorphism aesthetic.
 * Adapts smoothly to slow networks with elapsed-time reassurance and interactive study tips.
 */
export const PageLoadingScreen: React.FC<PageLoadingScreenProps> = ({
  badge = 'VOCABURN',
  title = 'Loading your workspace...',
  subtitle = 'Preparing cards & syncing progress',
  icon,
  variant = 'light',
  fullScreen = false,
  showTips = true,
  onRetry,
  className,
}) => {
  const [elapsedSec, setElapsedSec] = useState(0)
  const [tipIndex, setTipIndex] = useState(() => Math.floor(Math.random() * CALM_TIPS.length))

  useEffect(() => {
    const secTimer = setInterval(() => {
      setElapsedSec((prev) => prev + 1)
    }, 1000)
    return () => clearInterval(secTimer)
  }, [])

  useEffect(() => {
    if (!showTips) return
    const tipTimer = setInterval(() => {
      setTipIndex((prev) => (prev + 1) % CALM_TIPS.length)
    }, 4200)
    return () => clearInterval(tipTimer)
  }, [showTips])

  const isDark = variant === 'dark'
  const isAuto = variant === 'auto'

  const dynamicSubtitle =
    elapsedSec >= 9
      ? 'Network is a bit slow — still syncing safely...'
      : elapsedSec >= 4
      ? 'Taking a little longer than usual — hang tight...'
      : subtitle

  const currentTip = CALM_TIPS[tipIndex]

  return (
    <div
      className={cn(
        'w-full flex flex-col items-center justify-center px-4 py-6 overflow-hidden relative select-none font-sans',
        fullScreen ? 'min-h-[100dvh]' : 'min-h-[calc(100dvh-4.5rem)] md:h-full',
        isDark
          ? 'bg-gradient-to-br from-[#0b0f19] via-[#101626] to-[#171226] text-slate-100'
          : isAuto
          ? 'bg-gradient-to-br from-slate-50 via-orange-50/40 to-indigo-50/50 dark:from-[#0b0f19] dark:via-[#101626] dark:to-[#171226] text-slate-800 dark:text-slate-100'
          : 'bg-gradient-to-br from-slate-50 via-orange-50/40 to-indigo-50/50 text-slate-800',
        className
      )}
    >
      {/* Ambient soft background glow */}
      <div
        className={cn(
          'absolute -top-24 -left-24 w-72 h-72 rounded-full blur-3xl pointer-events-none animate-pulse',
          isDark
            ? 'bg-orange-500/15'
            : isAuto
            ? 'bg-orange-300/20 dark:bg-orange-500/15'
            : 'bg-orange-300/20'
        )}
      />
      <div
        className={cn(
          'absolute -bottom-24 -right-24 w-80 h-80 rounded-full blur-3xl pointer-events-none animate-pulse',
          isDark
            ? 'bg-indigo-500/15'
            : isAuto
            ? 'bg-indigo-300/20 dark:bg-indigo-500/15'
            : 'bg-indigo-300/20'
        )}
      />
      <div
        className="absolute inset-0 opacity-[0.3] pointer-events-none"
        style={{
          backgroundImage: 'radial-gradient(rgba(148, 163, 184, 0.25) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      />

      {/* Main Glass Card */}
      <div
        className={cn(
          'relative flex flex-col items-center w-full max-w-[340px] text-center p-6 backdrop-blur-xl rounded-[28px] transition-all',
          isDark
            ? 'bg-slate-900/80 border border-white/10 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.5)]'
            : isAuto
            ? 'bg-white/90 dark:bg-slate-900/85 border border-white dark:border-white/10 shadow-[0_20px_50px_-15px_rgba(15,23,42,0.12)]'
            : 'bg-white/90 border border-white shadow-[0_20px_50px_-15px_rgba(15,23,42,0.12)]'
        )}
      >
        {/* Top Row: Badge + Elapsed Timer (appears gently when >1s) */}
        <div className="w-full flex items-center justify-between gap-2 mb-5">
          <div
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider rounded-full border',
              isDark
                ? 'bg-orange-500/10 text-orange-300 border-orange-500/25'
                : isAuto
                ? 'bg-gradient-to-r from-orange-50 to-amber-50 dark:from-orange-500/10 dark:to-amber-500/10 text-orange-600 dark:text-orange-300 border-orange-200/70 dark:border-orange-500/25'
                : 'bg-gradient-to-r from-orange-50 to-amber-50 text-orange-600 border-orange-200/70'
            )}
          >
            <Sparkles className="w-3 h-3 text-amber-500 animate-spin" style={{ animationDuration: '4s' }} />
            <span className="truncate max-w-[180px]">{badge}</span>
          </div>
          <span
            className={cn(
              'text-[11px] font-bold tabular-nums px-2 py-0.5 rounded-full transition-opacity duration-300',
              elapsedSec >= 2 ? 'opacity-100' : 'opacity-0',
              isDark
                ? 'text-slate-400 bg-white/5'
                : isAuto
                ? 'text-slate-400 bg-slate-100/80 dark:bg-white/5'
                : 'text-slate-400 bg-slate-100/80'
            )}
          >
            {elapsedSec}s
          </span>
        </div>

        {/* Stacked 3D Mini Flashcard Hero Emblem */}
        <div className="relative mb-5 flex items-center justify-center animate-float-gentle">
          <div
            className={cn(
              'absolute w-14 h-14 rounded-2xl border -rotate-12 -translate-x-2.5 translate-y-0.5',
              isDark
                ? 'bg-indigo-500/20 border-indigo-400/25'
                : isAuto
                ? 'bg-indigo-100 dark:bg-indigo-500/20 border-indigo-200/80 dark:border-indigo-400/25'
                : 'bg-indigo-100 border-indigo-200/80'
            )}
          />
          <div
            className={cn(
              'absolute w-14 h-14 rounded-2xl border rotate-12 translate-x-2.5 translate-y-0.5',
              isDark
                ? 'bg-amber-500/20 border-amber-400/25'
                : isAuto
                ? 'bg-amber-100 dark:bg-amber-500/20 border-amber-200/80 dark:border-amber-400/25'
                : 'bg-amber-100 border-amber-200/80'
            )}
          />

          <div
            className={cn(
              'relative flex items-center justify-center w-14 h-14 bg-gradient-to-br from-orange-500 via-rose-500 to-indigo-600 rounded-2xl shadow-lg shadow-orange-500/25 text-white ring-4',
              isDark ? 'ring-slate-900' : isAuto ? 'ring-white dark:ring-slate-900' : 'ring-white'
            )}
          >
            {icon || <Brain className="w-7 h-7 text-white animate-pulse" />}
            <span className="absolute -top-1 -right-1 flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span
                className={cn(
                  'relative inline-flex rounded-full h-3 w-3 bg-emerald-500 ring-2',
                  isDark ? 'ring-slate-900' : isAuto ? 'ring-white dark:ring-slate-900' : 'ring-white'
                )}
              />
            </span>
          </div>
        </div>

        {/* Title & Calm Subtitle */}
        <h3
          className={cn(
            'text-sm font-black tracking-tight mb-1',
            isDark ? 'text-white' : isAuto ? 'text-slate-800 dark:text-white' : 'text-slate-800'
          )}
        >
          {title}
        </h3>
        <p
          className={cn(
            'text-[11px] font-medium mb-4 min-h-[16px] transition-colors',
            isDark ? 'text-slate-400' : 'text-slate-400'
          )}
        >
          {dynamicSubtitle}
        </p>

        {/* Smooth Indeterminate Shimmer Bar (never looks frozen) */}
        <div
          className={cn(
            'w-full h-2 rounded-full overflow-hidden p-0.5 border shadow-inner relative mb-4',
            isDark
              ? 'bg-slate-800 border-white/10'
              : isAuto
              ? 'bg-slate-100 dark:bg-slate-800 border-slate-200/70 dark:border-white/10'
              : 'bg-slate-100 border-slate-200/70'
          )}
        >
          <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-orange-500 via-rose-500 to-indigo-500 animate-loading-bar relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-shimmer-sweep" />
          </div>
        </div>

        {/* Interactive Tip Card (shown during loading to make waits pleasant) */}
        {showTips && (
          <button
            type="button"
            onClick={() => setTipIndex((prev) => (prev + 1) % CALM_TIPS.length)}
            className={cn(
              'w-full text-left p-3 rounded-2xl border transition-all cursor-pointer active:scale-[0.99] group',
              isDark
                ? 'bg-white/[0.04] border-white/10 hover:border-indigo-400/30'
                : isAuto
                ? 'bg-gradient-to-br from-slate-50 to-indigo-50/40 dark:from-white/[0.04] dark:to-indigo-500/10 border-slate-200/70 dark:border-white/10 hover:border-indigo-200/80'
                : 'bg-gradient-to-br from-slate-50 to-indigo-50/40 border-slate-200/70 hover:border-indigo-200/80'
            )}
            title="Tap for next tip"
          >
            <div className="flex items-center justify-between mb-1">
              <span
                className={cn(
                  'inline-flex items-center gap-1 text-[9.5px] font-black tracking-wider uppercase',
                  isDark ? 'text-orange-300' : isAuto ? 'text-indigo-600 dark:text-orange-300' : 'text-indigo-600'
                )}
              >
                <Lightbulb className="w-3 h-3 text-amber-500" />
                {currentTip.tag}
              </span>
              <span className="text-[9.5px] font-semibold text-slate-400 group-hover:text-orange-500 transition-colors">
                Tap for tip
              </span>
            </div>
            <p
              key={tipIndex}
              className={cn(
                'text-[11px] font-medium leading-relaxed',
                isDark ? 'text-slate-300' : isAuto ? 'text-slate-600 dark:text-slate-300' : 'text-slate-600'
              )}
            >
              {currentTip.text}
            </p>
          </button>
        )}

        {/* Optional Retry Action if lagging for >= 8s */}
        {onRetry && elapsedSec >= 8 && (
          <button
            type="button"
            onClick={onRetry}
            className={cn(
              'mt-3.5 inline-flex items-center gap-1.5 text-[11px] font-bold px-3.5 py-1.5 rounded-xl border transition-all active:scale-95 cursor-pointer',
              isDark
                ? 'bg-white/5 hover:bg-white/10 text-orange-300 border-white/10'
                : 'bg-orange-50 hover:bg-orange-100 text-orange-600 border-orange-200/80'
            )}
          >
            <RotateCcw className="w-3 h-3" />
            <span>Retry Connection</span>
          </button>
        )}
      </div>
    </div>
  )
}

export interface InlineLoadingStateProps {
  label?: string
  sublabel?: string
  icon?: React.ReactNode
  className?: string
}

/**
 * Compact, soothing loading indicator for drawers, charts, and embedded panels.
 */
export const InlineLoadingState: React.FC<InlineLoadingStateProps> = ({
  label = 'Loading data...',
  sublabel,
  icon,
  className,
}) => {
  return (
    <div className={cn('flex flex-col items-center justify-center text-center py-10 px-4 select-none', className)}>
      <div className="relative mb-3.5 flex items-center justify-center animate-float-gentle">
        <div className="absolute w-10 h-10 rounded-xl bg-indigo-100 border border-indigo-200/70 -rotate-12 -translate-x-1.5" />
        <div className="absolute w-10 h-10 rounded-xl bg-amber-100 border border-amber-200/70 rotate-12 translate-x-1.5" />
        <div className="relative w-10 h-10 rounded-xl bg-gradient-to-br from-orange-500 via-rose-500 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-orange-500/20 ring-2 ring-white">
          {icon || <Sparkles className="w-4 h-4 animate-pulse" />}
        </div>
      </div>
      <span className="text-xs font-extrabold text-slate-700 tracking-tight mb-1">{label}</span>
      {sublabel && <span className="text-[11px] font-medium text-slate-400 mb-2.5">{sublabel}</span>}
      <div className="w-36 h-1.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200/60 mt-1">
        <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-orange-500 via-rose-500 to-indigo-500 animate-loading-bar" />
      </div>
    </div>
  )
}

export default PageLoadingScreen
