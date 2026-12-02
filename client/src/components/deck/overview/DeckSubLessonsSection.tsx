import React, { useState, useMemo, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import axios from 'axios'
import {
  FolderTree,
  Play,
  Sliders,
  FileText,
  Settings,
  ChevronDown,
  ArrowRight,
  Search,
  Clock,
  X
} from 'lucide-react'
import { cn } from '@/lib/utils'

export interface DeckSubLessonsSectionProps {
  deckId: string | number
  isOwner?: boolean
  onNavigateTab?: (tab: string, params?: Record<string, string>) => void
}

interface AvailableColumn {
  column: string
  label: string
  distinct_count: number
  sample_values: string[]
}

interface SubLessonGroup {
  value: string
  label: string
  total_cards: number
  mastered_count: number
  learning_count: number
  new_count: number
  due_count: number
  mastered_pct: number
}

interface SubLessonsResponse {
  enabled: boolean
  is_configured: boolean
  configured_column: string | null
  active_column: string | null
  active_column_label: string | null
  total_cards: number
  total_groups: number
  groups: SubLessonGroup[]
  available_columns: AvailableColumn[]
}

const INITIAL_VISIBLE = 12

export function DeckSubLessonsSection({
  deckId,
  isOwner,
  onNavigateTab
}: DeckSubLessonsSectionProps) {
  const navigate = useNavigate()
  const [selectedColumnOverride, setSelectedColumnOverride] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [onlyDue, setOnlyDue] = useState(false)
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE)

  const { data: subData, isLoading } = useQuery<SubLessonsResponse>({
    queryKey: ['deck-sub-lessons', String(deckId), selectedColumnOverride],
    queryFn: async () => {
      const url = selectedColumnOverride
        ? `/api/v1/deck/${deckId}/sub-lessons?column=${encodeURIComponent(selectedColumnOverride)}`
        : `/api/v1/deck/${deckId}/sub-lessons`
      const res = await axios.get(url)
      return res.data
    },
    enabled: !!deckId,
    staleTime: 30 * 1000
  })

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE)
  }, [selectedColumnOverride, searchQuery, onlyDue])

  const handleSelectColumn = async (newCol: string) => {
    setSelectedColumnOverride(newCol)
    try {
      await axios.post(`/api/v1/deck/${deckId}/sub-lessons/preference`, { column: newCol })
    } catch (err) {
      console.error('Failed to save sub-lesson preference', err)
    }
  }

  const groups = subData?.groups || []
  const totalDueGroups = useMemo(() => groups.filter((g) => (g.due_count || 0) > 0).length, [groups])

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return groups.filter((g) => {
      if (onlyDue && !(g.due_count > 0)) return false
      if (q && !g.label.toLowerCase().includes(q) && !g.value.toLowerCase().includes(q)) return false
      return true
    })
  }, [groups, searchQuery, onlyDue])

  const visibleGroups = useMemo(
    () => filteredGroups.slice(0, visibleCount),
    [filteredGroups, visibleCount]
  )

  if (isLoading) {
    return (
      <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200/70 p-4 sm:p-5 space-y-3.5 shadow-2xs animate-pulse">
        <div className="flex items-center justify-between">
          <div className="h-5 w-44 bg-slate-100 rounded-lg" />
          <div className="h-7 w-28 bg-slate-100 rounded-xl" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-slate-50 rounded-2xl border border-slate-100" />
          ))}
        </div>
      </div>
    )
  }

  if (!subData || (!subData.enabled && subData.available_columns.length === 0)) {
    return null
  }

  const {
    enabled,
    active_column,
    total_groups,
    available_columns
  } = subData

  if (!enabled && !selectedColumnOverride) {
    if (available_columns.length > 0 && isOwner) {
      return (
        <div className="p-4 sm:p-5 bg-indigo-50/50 rounded-2xl sm:rounded-3xl border border-indigo-100 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <FolderTree className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-black text-slate-900">
                Organize into Sub-Lessons
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">
                Detected {available_columns.length} grouping column{available_columns.length > 1 ? 's' : ''} (e.g. {available_columns[0]?.label}).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab ? onNavigateTab('settings', { subtab: 'columns' }) : navigate(`?tab=settings&subtab=columns`)}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shrink-0 cursor-pointer transition-all flex items-center gap-1.5 self-start sm:self-auto"
          >
            <span>Configure</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )
    }
    return null
  }

  const handleStudySubLesson = (col: string, val: string) => {
    navigate(`/flashcard/${deckId}/play?sub_col=${encodeURIComponent(col)}&sub_val=${encodeURIComponent(val)}`)
  }

  const handlePracticeSubLesson = (col: string, val: string) => {
    navigate(`/practice/${deckId}/mcq?sub_col=${encodeURIComponent(col)}&sub_val=${encodeURIComponent(val)}`)
  }

  const handleViewCards = (col: string, val: string) => {
    if (onNavigateTab) {
      onNavigateTab('cards', { sub_col: col, sub_val: val })
    } else {
      navigate(`?tab=cards&sub_col=${encodeURIComponent(col)}&sub_val=${encodeURIComponent(val)}`)
    }
  }

  return (
    <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200/70 p-4 sm:p-5 space-y-3.5 shadow-2xs text-left">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
            <FolderTree className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-xs sm:text-sm font-black text-slate-900 truncate">
                Lessons & Categories
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-50 text-indigo-700 border border-indigo-100 tabular-nums shrink-0">
                {total_groups}
              </span>
            </div>
            <p className="text-[10.5px] text-slate-400 font-semibold truncate">
              Filter by topic, word form, or part of speech
            </p>
          </div>
        </div>

        {isOwner && (
          <button
            type="button"
            onClick={() => onNavigateTab ? onNavigateTab('settings', { subtab: 'columns' }) : navigate(`?tab=settings&subtab=columns`)}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer shrink-0"
            title="Configure Sub-Lessons"
          >
            <Settings className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Category Dimension Pills + Search + Due Filter */}
      <div className="space-y-2.5 pb-2 border-b border-slate-100">
        {available_columns.length > 1 && (
          available_columns.length <= 6 ? (
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
              {available_columns.map((col) => {
                const isActive = col.column === active_column
                return (
                  <button
                    key={col.column}
                    type="button"
                    onClick={() => handleSelectColumn(col.column)}
                    className={cn(
                      'px-2.5 py-1.5 rounded-xl text-[11px] font-black whitespace-nowrap transition-all cursor-pointer border shrink-0 flex items-center gap-1.5',
                      isActive
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200/70 hover:bg-slate-100'
                    )}
                  >
                    <span>{col.label}</span>
                    <span className={cn(
                      'text-[9.5px] px-1.5 py-0.2 rounded-full tabular-nums',
                      isActive ? 'bg-white/20 text-white' : 'bg-slate-200/70 text-slate-500'
                    )}>
                      {col.distinct_count}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200/80 rounded-xl px-2.5 py-1.5 w-fit">
              <span className="text-[10px] font-bold text-slate-500">Group by:</span>
              <div className="relative">
                <select
                  value={active_column || ''}
                  onChange={(e) => handleSelectColumn(e.target.value)}
                  className="appearance-none bg-transparent pr-5 text-[11px] font-black text-slate-800 focus:outline-none cursor-pointer"
                >
                  {available_columns.map((col) => (
                    <option key={col.column} value={col.column}>
                      {col.label} ({col.distinct_count})
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-0 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          )
        )}

        {(groups.length > 6 || totalDueGroups > 0) && (
          <div className="flex items-center gap-2">
            {groups.length > 6 && (
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search lessons or topics..."
                  className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-300 focus:bg-white transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {totalDueGroups > 0 && (
              <button
                type="button"
                onClick={() => setOnlyDue((v) => !v)}
                className={cn(
                  'px-2.5 py-1.5 rounded-xl text-[11px] font-black border transition-all cursor-pointer shrink-0 flex items-center gap-1',
                  onlyDue
                    ? 'bg-amber-500 text-white border-amber-500'
                    : 'bg-amber-50/70 text-amber-700 border-amber-200/70 hover:bg-amber-100/70'
                )}
              >
                <Clock className="w-3 h-3" />
                <span>Due ({totalDueGroups})</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Sub-Lesson Cards Grid */}
      {filteredGroups.length === 0 ? (
        <div className="py-8 text-center text-xs font-semibold text-slate-400">
          No matching lessons found.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {visibleGroups.map((group) => {
            const colKey = active_column || ''
            const dueCount = group.due_count || 0
            const hasCards = group.total_cards > 0
            const learningPct = hasCards ? (group.learning_count / group.total_cards) * 100 : 0

            return (
              <div
                key={group.value}
                className="bg-slate-50/60 hover:bg-white rounded-2xl border border-slate-200/70 hover:border-indigo-200 p-3 transition-all flex flex-col justify-between gap-2.5 group/card"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-black text-slate-900 truncate" title={group.label}>
                      {group.label}
                    </h3>

                    {dueCount > 0 ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-700 border border-amber-200/70 shrink-0 tabular-nums">
                        {dueCount} due
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-slate-500 border border-slate-200/70 shrink-0 tabular-nums">
                        {group.total_cards}
                      </span>
                    )}
                  </div>

                  {/* Mini Progress Bar */}
                  <div className="w-full bg-slate-200/70 rounded-full h-1.5 overflow-hidden flex">
                    <div
                      className="bg-emerald-500 h-full transition-all"
                      style={{ width: `${group.mastered_pct}%` }}
                    />
                    <div
                      className="bg-amber-400 h-full transition-all"
                      style={{ width: `${learningPct}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500 tabular-nums">
                    <span>
                      <strong className="text-emerald-700">{group.mastered_count}</strong> mastered ·{' '}
                      <strong className="text-amber-700">{group.learning_count}</strong> learning ·{' '}
                      <span>{group.new_count}</span> new
                    </span>
                    <span className="font-black text-slate-600">{group.mastered_pct}%</span>
                  </div>
                </div>

                {/* Compact Action Row */}
                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => handleStudySubLesson(colKey, group.value)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-xl bg-white hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-200/70 hover:border-indigo-600 text-[11px] font-black transition-all cursor-pointer active:scale-95"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Study</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handlePracticeSubLesson(colKey, group.value)}
                    className="inline-flex items-center justify-center p-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-600 text-[11px] font-black transition-all cursor-pointer active:scale-95 border border-slate-200/80"
                    title="Practice MCQ / Typing"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleViewCards(colKey, group.value)}
                    className="inline-flex items-center justify-center p-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-500 text-[11px] font-black transition-all cursor-pointer active:scale-95 border border-slate-200/80"
                    title="View Cards"
                  >
                    <FileText className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Show More / Collapse Footer */}
      {filteredGroups.length > INITIAL_VISIBLE && (
        <div className="flex items-center justify-center gap-2 pt-1">
          {visibleCount < filteredGroups.length ? (
            <>
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + 24)}
                className="px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-slate-700 text-xs font-black transition-colors cursor-pointer"
              >
                Show more ({Math.min(24, filteredGroups.length - visibleCount)})
              </button>
              <button
                type="button"
                onClick={() => setVisibleCount(filteredGroups.length)}
                className="px-3.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-black transition-colors cursor-pointer"
              >
                Show all ({filteredGroups.length})
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setVisibleCount(INITIAL_VISIBLE)}
              className="px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-slate-600 text-xs font-black transition-colors cursor-pointer"
            >
              Collapse list
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export default DeckSubLessonsSection
