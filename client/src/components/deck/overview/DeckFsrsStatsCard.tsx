import React from 'react'
import { Brain, Clock, CheckCircle2, Play, Sliders } from 'lucide-react'

export interface FsrsMasteryStats {
  total: number
  new_count?: number
  learning_count?: number
  review_count?: number
  mastered_count?: number
  due_count?: number
  avg_stability?: number
  avg_difficulty?: number
  retention_rate?: number
}

export interface DeckFsrsStatsCardProps {
  stats: FsrsMasteryStats | null
  isLoading?: boolean
  totalCards: number
  onStudyAll?: () => void
  onPracticeAll?: () => void
}

export function DeckFsrsStatsCard({
  stats,
  isLoading,
  totalCards,
  onStudyAll,
  onPracticeAll,
}: DeckFsrsStatsCardProps) {
  if (isLoading) {
    return (
      <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-slate-200/70 shadow-2xs animate-pulse space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="h-5 bg-slate-100 rounded-lg w-40" />
          <div className="h-8 bg-slate-100 rounded-xl w-32" />
        </div>
        <div className="h-2.5 bg-slate-100 rounded-full" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 bg-slate-50 rounded-2xl border border-slate-100" />
          ))}
        </div>
      </div>
    )
  }

  const total = totalCards || stats?.total || 0
  const due = stats?.due_count ?? 0
  const learning = stats?.learning_count ?? (stats as any)?.learning ?? 0
  const mastered = stats?.mastered_count ?? (stats as any)?.mastered ?? 0
  const newCount = stats?.new_count ?? (stats as any)?.new ?? Math.max(0, total - (learning + mastered))

  const masteredPct = total > 0 ? Math.round((mastered / total) * 100) : 0
  const learningPct = total > 0 ? Math.round((learning / total) * 100) : 0
  const newPct = total > 0 ? Math.max(0, 100 - (masteredPct + learningPct)) : 100

  const retention = stats?.retention_rate ? Math.round(stats.retention_rate * 100) : null
  const stability = stats?.avg_stability ? stats.avg_stability.toFixed(1) : null

  return (
    <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-slate-200/70 shadow-2xs text-left space-y-4">
      {/* Top Bar: Title + Status + Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center justify-between sm:justify-start gap-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
              <Brain className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs sm:text-sm font-black text-slate-900 leading-tight">
                Memory Overview
              </h2>
              <p className="text-[10.5px] text-slate-400 font-semibold">
                {total.toLocaleString()} cards · FSRS v6
              </p>
            </div>
          </div>

          {due > 0 ? (
            <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200/70 text-amber-700 text-[11px] font-black flex items-center gap-1 tabular-nums">
              <Clock className="w-3 h-3 text-amber-500" />
              {due} due
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200/70 text-emerald-700 text-[11px] font-black flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
              Caught up
            </span>
          )}
        </div>

        {(onStudyAll || onPracticeAll) && (
          <div className="flex items-center gap-2">
            {onStudyAll && (
              <button
                type="button"
                onClick={onStudyAll}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black transition-all cursor-pointer active:scale-95 shadow-xs shadow-indigo-600/20"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                <span>{due > 0 ? `Study Due (${due})` : 'Study All'}</span>
              </button>
            )}
            {onPracticeAll && (
              <button
                type="button"
                onClick={onPracticeAll}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-black transition-all cursor-pointer active:scale-95 border border-slate-200/80"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>Practice</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Progress Multi-Bar */}
      <div className="space-y-2">
        <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden flex">
          <div
            style={{ width: `${masteredPct}%` }}
            className="bg-emerald-500 h-full transition-all duration-500"
            title={`Mastered: ${mastered} (${masteredPct}%)`}
          />
          <div
            style={{ width: `${learningPct}%` }}
            className="bg-amber-400 h-full transition-all duration-500"
            title={`Learning: ${learning} (${learningPct}%)`}
          />
          <div
            style={{ width: `${newPct}%` }}
            className="bg-slate-200/80 h-full transition-all duration-500"
            title={`New: ${newCount} (${newPct}%)`}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-500">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              Mastered <strong className="text-slate-800 tabular-nums">{mastered.toLocaleString()}</strong>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              Learning <strong className="text-slate-800 tabular-nums">{learning.toLocaleString()}</strong>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-slate-300" />
              New <strong className="text-slate-800 tabular-nums">{newCount.toLocaleString()}</strong>
            </span>
          </div>
          <span className="text-indigo-600 font-black tabular-nums">{masteredPct}% mastered</span>
        </div>
      </div>

      {/* 4 Compact KPI Tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
        <div className="px-3 py-2.5 bg-amber-50/50 rounded-2xl border border-amber-100/80">
          <span className="text-[10px] font-black text-amber-700/70 uppercase tracking-wider block">
            Due Recall
          </span>
          <span className="text-base sm:text-lg font-black text-amber-600 tabular-nums block mt-0.5">
            {due.toLocaleString()}
          </span>
        </div>

        <div className="px-3 py-2.5 bg-emerald-50/50 rounded-2xl border border-emerald-100/80">
          <span className="text-[10px] font-black text-emerald-700/70 uppercase tracking-wider block">
            Mastered
          </span>
          <span className="text-base sm:text-lg font-black text-emerald-600 tabular-nums block mt-0.5">
            {mastered.toLocaleString()}
          </span>
        </div>

        <div className="px-3 py-2.5 bg-indigo-50/50 rounded-2xl border border-indigo-100/80">
          <span className="text-[10px] font-black text-indigo-700/70 uppercase tracking-wider block">
            Stability
          </span>
          <span className="text-base sm:text-lg font-black text-indigo-600 tabular-nums block mt-0.5">
            {stability ? `${stability}d` : '--'}
          </span>
        </div>

        <div className="px-3 py-2.5 bg-sky-50/50 rounded-2xl border border-sky-100/80">
          <span className="text-[10px] font-black text-sky-700/70 uppercase tracking-wider block">
            Retention
          </span>
          <span className="text-base sm:text-lg font-black text-sky-600 tabular-nums block mt-0.5">
            {retention !== null ? `${retention}%` : '--'}
          </span>
        </div>
      </div>
    </div>
  )
}

export default DeckFsrsStatsCard
