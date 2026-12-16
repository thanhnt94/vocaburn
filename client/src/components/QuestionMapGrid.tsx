import React, { useState, useMemo, useRef, useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import axios from 'axios'
import { cn } from '@/lib/utils'
import {
  LayoutGrid,
          Star,
  EyeOff,
  Search,
  Sparkles,
    ChevronDown,
  ArrowRight,
  X,
  Zap,
  Clock,
  Target,
  ShieldCheck,
  Eye,
  Filter
} from 'lucide-react'
import type { FilterMapMode, CardLifecycleState } from '@/types/flashcard'
import { getCardLifecycleState } from '@/utils/cardLifecycle'

interface Question {
  id?: number
  content?: string
  explanation?: string
  others?: Record<string, any>
  options?: any[]
  stats?: {
    total?: number
    again_count?: number
    hard_count?: number
    good_count?: number
    easy_count?: number
    last_answered?: string | null
  }
  box_level?: number
  fsrs?: {
    state?: number
    stability?: number | null
    difficulty?: number | null
    due?: string | null
    first_learned?: string | null
    last_review?: string | null
  }
  practice?: {
    correct_index?: number
  }
  is_ignored?: boolean
  is_starred?: boolean
  [key: string]: any
}

interface QuestionMapGridProps {
  questions: Question[]
  mainTab: 'fsrs' | 'practice'
  practiceAnswers: Record<number, number>
  sessionAnswers: Record<number, number | number[]>
  currentIndex: number
  navigateToQuestion: (index: number) => void
  setIsMapOpen: (open: boolean) => void
  filterMode?: FilterMapMode
  setFilterMode?: (mode: FilterMapMode) => void
  showFiltersInline?: boolean
  subLessonGrouping?: { enabled?: boolean; column?: string; hide_uncategorized?: boolean }
  onSwitchGroup?: (col: string | null, val: string | null) => void
}

const MAP_VIRTUAL_THRESHOLD = 120
const MAP_VIRTUAL_OVERSCAN_ROWS = 4

function computeVirtualGridWindow(
  totalItems: number,
  scrollTop: number,
  metrics: { cols: number; rowStride: number; viewportHeight: number }
) {
  if (totalItems <= MAP_VIRTUAL_THRESHOLD) {
    return {
      isVirtualized: false,
      startIndex: 0,
      endIndex: totalItems,
      topPadPx: 0,
      bottomPadPx: 0,
    }
  }
  const cols = Math.max(1, metrics.cols || 4)
  const rowStride = Math.max(24, metrics.rowStride || 52)
  const viewportHeight = Math.max(200, metrics.viewportHeight || 560)
  const totalRows = Math.ceil(totalItems / cols)
  const maxScroll = Math.max(0, totalRows * rowStride - viewportHeight)
  const clampedScroll = Math.max(0, Math.min(scrollTop, maxScroll))
  const startRow = Math.max(0, Math.floor(clampedScroll / rowStride) - MAP_VIRTUAL_OVERSCAN_ROWS)
  const endRow = Math.min(
    totalRows,
    Math.ceil((clampedScroll + viewportHeight) / rowStride) + MAP_VIRTUAL_OVERSCAN_ROWS
  )
  return {
    isVirtualized: true,
    startIndex: startRow * cols,
    endIndex: Math.min(totalItems, endRow * cols),
    topPadPx: startRow * rowStride,
    bottomPadPx: Math.max(0, (totalRows - endRow) * rowStride),
  }
}

export const QuestionMapGrid: React.FC<QuestionMapGridProps> = ({
  questions,
  mainTab,
  practiceAnswers,
  sessionAnswers,
  currentIndex,
  navigateToQuestion,
  setIsMapOpen,
  filterMode,
  setFilterMode,
  showFiltersInline = true,
  subLessonGrouping,
  onSwitchGroup,
}) => {
  const isPractice = mainTab === 'practice'
  const { id: deckId } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeSessionSubCol = searchParams.get('sub_col')
  const activeSessionSubVal = searchParams.get('sub_val')

  const [internalFilterMode, setInternalFilterMode] = useState<FilterMapMode>('all')
  const [jumpInput, setJumpInput] = useState('')
  const [locatedSessionIndex, setLocatedSessionIndex] = useState<number | null>(null)
  const activeCardRef = useRef<HTMLButtonElement | null>(null)
  const cardRefsMap = useRef<Map<number, HTMLButtonElement>>(new Map())
  const locateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const activeFilterMode = filterMode !== undefined ? filterMode : internalFilterMode
  const activeSetFilterMode = setFilterMode !== undefined ? setFilterMode : setInternalFilterMode

  // ── 1. Fetch Deck Sub-Lessons (all groups & candidate columns in deck) ──
  const isDeckValid = !!deckId && deckId !== 'quick' && deckId !== 'global-focus' && !deckId.startsWith('folder_')
  const { data: subLessonsData } = useQuery({
    queryKey: ['deck-sub-lessons', deckId],
    queryFn: async () => {
      const res = await axios.get(`/api/v1/deck/${deckId}/sub-lessons`)
      return res.data
    },
    enabled: isDeckValid,
    staleTime: 60 * 1000,
  })

  // ── 2. Discover Available Grouping Columns ──
  const availableColumns = useMemo(() => {
    const priorityKeywords = [
      'unit', 'lesson', 'chapter', 'bai', 'nhom', 'chuong',
      'topic', 'chu_de', 'category', 'danh_muc', 'level', 'cap_do',
      'part_of_speech', 'pos', 'loai_tu', 'type'
    ]
    const getPriority = (col: string) => {
      const lower = col.toLowerCase().replace(/[\s-]/g, '_')
      for (let i = 0; i < priorityKeywords.length; i++) {
        if (lower.includes(priorityKeywords[i])) return i
      }
      return 999
    }

    if (subLessonsData?.available_columns && subLessonsData.available_columns.length > 0) {
      return [...subLessonsData.available_columns]
        .map((c: any) => ({
          column: c.column,
          label: c.label || c.column.replace(/_/g, ' ').toUpperCase(),
          distinctCount: c.distinct_count || 0,
        }))
        .sort((a, b) => {
          const pA = getPriority(a.column)
          const pB = getPriority(b.column)
          if (pA !== pB) return pA - pB
          return a.label.localeCompare(b.label)
        })
    }

    // Local discovery from current questions' others object + question_type
    const colMap: Record<string, Set<string>> = {}
    const excluded = new Set([
      'id', 'item_id', 'order_in_container', 'other_content',
      'front_audio_url', 'back_audio_url', 'front_audio_content', 'back_audio_content',
      'front_img', 'back_img', '_formulas', '_formula', 'formulas'
    ])

    questions?.forEach((q) => {
      if (q.others && typeof q.others === 'object') {
        Object.entries(q.others).forEach(([k, v]) => {
          if (!excluded.has(k) && !k.startsWith('_') && v !== null && v !== undefined) {
            const strVal = String(v).trim()
            if (strVal) {
              if (!colMap[k]) colMap[k] = new Set()
              colMap[k].add(strVal)
            }
          }
        })
      }
      if (q.question_type && typeof q.question_type === 'string') {
        const qt = q.question_type.trim()
        if (qt) {
          if (!colMap['question_type']) colMap['question_type'] = new Set()
          colMap['question_type'].add(qt)
        }
      }
    })

    return Object.entries(colMap)
      .filter(([_, set]) => set.size >= 1)
      .map(([col, set]) => ({
        column: col,
        label: col.replace(/_/g, ' ').toUpperCase(),
        distinctCount: set.size,
      }))
      .sort((a, b) => {
        const pA = getPriority(a.column)
        const pB = getPriority(b.column)
        if (pA !== pB) return pA - pB
        return a.label.localeCompare(b.label)
      })
  }, [subLessonsData, questions])

  // ── 3. Active Column to Group by ──
  // Only auto-enable if user is in an active sub-group session or grouping is explicitly enabled in deck settings
  const isGroupingConfigured = Boolean(
    activeSessionSubCol || 
    (subLessonGrouping?.enabled && subLessonGrouping.column) || 
    (subLessonsData?.enabled && subLessonsData.configured_column)
  )
  const initialActiveCol = activeSessionSubCol || (
    isGroupingConfigured ? (subLessonGrouping?.column || subLessonsData?.configured_column || null) : null
  )
  const [selectedCol, setSelectedCol] = useState<string | null>(initialActiveCol)

  useEffect(() => {
    if (activeSessionSubCol) {
      setSelectedCol(activeSessionSubCol)
    } else if (subLessonGrouping?.enabled && subLessonGrouping.column) {
      setSelectedCol(subLessonGrouping.column)
    } else if (subLessonsData?.enabled && subLessonsData.configured_column) {
      setSelectedCol(subLessonsData.configured_column)
    }
  }, [activeSessionSubCol, subLessonGrouping?.enabled, subLessonGrouping?.column, subLessonsData?.enabled, subLessonsData?.configured_column])

  const activeCol = selectedCol

  // Dynamically fetch lightweight {card_id: val} map if user picks a Group column that wasn't preloaded in `others`
  const needsRemoteGroupValues = useMemo(() => {
    if (!activeCol || !questions || questions.length === 0) return false
    return !questions.slice(0, 20).some((q: any) => {
      if (q[activeCol] !== undefined && q[activeCol] !== null && String(q[activeCol]).trim() !== '') return true
      return q.others && typeof q.others === 'object' && q.others[activeCol] !== undefined
    })
  }, [activeCol, questions])

  const { data: remoteGroupValues } = useQuery({
    queryKey: ['deck-sub-lesson-values', deckId, activeCol],
    queryFn: async () => {
      const res = await axios.get(`/api/v1/deck/${deckId}/sub-lessons/card-values`, {
        params: { column: activeCol }
      })
      return (res.data?.values || {}) as Record<string, string>
    },
    enabled: isDeckValid && !!activeCol && needsRemoteGroupValues,
    staleTime: 60 * 1000,
  })

  const getCardColVal = (q: Question, col: string): string => {
    if (!col) return ''
    const qAny = q as Record<string, any>
    if (q.others && typeof q.others === 'object' && q.others[col] !== undefined && q.others[col] !== null) {
      return String(q.others[col]).trim()
    }
    if (qAny[col] !== undefined && qAny[col] !== null) {
      return String(qAny[col]).trim()
    }
    if (col === activeCol && remoteGroupValues && q.id !== undefined) {
      return String(remoteGroupValues[String(q.id)] || '').trim()
    }
    return ''
  }

  const getCardGroupVal = (q: Question): string => {
    if (!activeCol) return ''
    return getCardColVal(q, activeCol)
  }

  // ── 5. Multi-Condition Category Filter State (within Card Map) ──
  const [multiFilters, setMultiFilters] = useState<Record<string, string>>(() => {
    if (activeSessionSubCol && activeSessionSubVal && activeSessionSubVal !== 'all') {
      return { [activeSessionSubCol]: activeSessionSubVal }
    }
    return {}
  })

  useEffect(() => {
    if (activeSessionSubCol && activeSessionSubVal && activeSessionSubVal !== 'all') {
      setMultiFilters((prev) => ({ ...prev, [activeSessionSubCol]: activeSessionSubVal }))
    }
  }, [activeSessionSubCol, activeSessionSubVal])

  const selectedGroupVal = activeCol ? (multiFilters[activeCol] || 'all') : 'all'

  const setFilterForCol = (col: string, val: string) => {
    setMultiFilters((prev) => {
      const next = { ...prev }
      if (!val || val === 'all') {
        delete next[col]
      } else {
        next[col] = val
      }
      return next
    })
  }

  const matchesOtherFilters = (q: Question, excludeCol?: string | null): boolean => {
    for (const [fCol, fVal] of Object.entries(multiFilters)) {
      if (excludeCol && fCol === excludeCol) continue
      const val = getCardColVal(q, fCol)
      if (fVal === '__empty__') {
        if (val) return false
      } else if (val !== fVal) {
        return false
      }
    }
    return true
  }

  // ── 4. Groups List for Active Column (scoped to other active multi-filters) ──
  const groupsList = useMemo(() => {
    if (!activeCol) return []
    const hasOtherFilters = Object.keys(multiFilters).some((k) => k !== activeCol)

    // Use precomputed deck groups only when no other filters narrow down the pool
    if (
      !hasOtherFilters &&
      subLessonsData?.groups &&
      subLessonsData.groups.length > 0 &&
      (subLessonsData.active_column === activeCol || subLessonsData.configured_column === activeCol)
    ) {
      return subLessonsData.groups.map((g: any) => ({
        value: g.value,
        label: g.label || (g.value === '__empty__' ? '(Uncategorized)' : g.value),
        totalCards: g.total_cards,
      }))
    }

    const counts: Record<string, number> = {}
    questions?.forEach((q) => {
      if (hasOtherFilters && !matchesOtherFilters(q, activeCol)) return
      const val = getCardGroupVal(q)
      const key = val || '__empty__'
      counts[key] = (counts[key] || 0) + 1
    })

    return Object.entries(counts)
      .map(([val, cnt]) => ({
        value: val,
        label: val === '__empty__' ? '(Uncategorized)' : val,
        totalCards: cnt,
      }))
      .sort((a, b) => {
        if (a.value === '__empty__') return 1
        if (b.value === '__empty__') return -1
        return a.label.localeCompare(b.label, undefined, { numeric: true })
      })
  }, [activeCol, subLessonsData, questions, remoteGroupValues, multiFilters])

  // Handle switching active study session to a specific sub-group
  const handleSwitchStudyGroup = (col: string | null, val: string | null) => {
    if (onSwitchGroup) {
      onSwitchGroup(col, val)
      setIsMapOpen(false)
      return
    }

    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (col && val !== null) {
        next.set('sub_col', col)
        next.set('sub_val', val)
      } else {
        next.delete('sub_col')
        next.delete('sub_val')
      }
      return next
    })
    setIsMapOpen(false)
  }

  // ── 6. Multi-Condition Category-Filtered Questions ──
  const categoryFilteredQuestions = useMemo(() => {
    if (!questions) return []
    const mapped = questions.map((q, idx) => ({
      ...q,
      sessionIndex: idx,
      originalIndex: idx,
      deckNumber: typeof q.original_index === 'number' && q.original_index > 0 ? q.original_index : idx + 1,
    }))

    const hasFilters = Object.keys(multiFilters).length > 0
    const filtered = !hasFilters
      ? mapped
      : mapped.filter((q) => matchesOtherFilters(q))

    return filtered.sort((a, b) => a.deckNumber - b.deckNumber)
  }, [questions, multiFilters, remoteGroupValues])

  const maxDeckNumber = useMemo(() => {
    if (categoryFilteredQuestions.length === 0) return 0
    return categoryFilteredQuestions[categoryFilteredQuestions.length - 1].deckNumber
  }, [categoryFilteredQuestions])

  const virtualScrollContainerRef = React.useRef<HTMLDivElement | null>(null)
  const virtualGridRef = React.useRef<HTMLDivElement | null>(null)
  const filteredQuestionsRef = React.useRef<any[]>([])
  const virtualScrollRafRef = React.useRef<number | null>(null)
  const [virtualGridNode, setVirtualGridNode] = React.useState<HTMLDivElement | null>(null)
  const handleVirtualGridRef = React.useCallback((node: HTMLDivElement | null) => {
    virtualGridRef.current = node
    setVirtualGridNode(node)
  }, [])
  const [virtualScrollTop, setVirtualScrollTop] = React.useState(0)
  const [virtualMetrics, setVirtualMetrics] = React.useState({
    cols: 4,
    rowStride: 52,
    viewportHeight: 560,
  })

  const measureGridMetrics = React.useCallback(() => {
    const container = virtualScrollContainerRef.current
    const grid = virtualGridRef.current
    if (!container || !grid) return
    const computedCols = window
      .getComputedStyle(grid)
      .gridTemplateColumns.trim()
      .split(/\s+/)
      .filter(Boolean).length
    const cols = Math.max(1, computedCols || 4)
    const firstBtn = grid.querySelector('button')
    const btnHeight = firstBtn ? firstBtn.getBoundingClientRect().height : 0
    const rowStride = btnHeight > 16 ? Math.round(btnHeight + 6) : 52
    const viewportHeight = Math.max(200, container.clientHeight || 560)
    setVirtualMetrics((prev) =>
      prev.cols === cols &&
      Math.abs(prev.rowStride - rowStride) <= 1 &&
      Math.abs(prev.viewportHeight - viewportHeight) <= 4
        ? prev
        : { cols, rowStride, viewportHeight }
    )
  }, [])

  useEffect(() => {
    const container = virtualScrollContainerRef.current
    const grid = virtualGridNode || virtualGridRef.current
    if (!container || !grid) return
    measureGridMetrics()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => measureGridMetrics())
    ro.observe(container)
    ro.observe(grid)
    return () => {
      ro.disconnect()
      if (virtualScrollRafRef.current !== null) {
        cancelAnimationFrame(virtualScrollRafRef.current)
        virtualScrollRafRef.current = null
      }
    }
  }, [virtualGridNode, measureGridMetrics])

  const handleVirtualScroll = React.useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop
    if (virtualScrollRafRef.current !== null) {
      cancelAnimationFrame(virtualScrollRafRef.current)
    }
    virtualScrollRafRef.current = requestAnimationFrame(() => {
      virtualScrollRafRef.current = null
      setVirtualScrollTop(nextTop)
    })
  }, [])

  // Automatically scroll to active card ONLY when it is outside the visible viewport
  useEffect(() => {
    const timer = setTimeout(() => {
      const container = virtualScrollContainerRef.current
      const list = filteredQuestionsRef.current
      if (container && list && list.length > MAP_VIRTUAL_THRESHOLD) {
        const activePos = list.findIndex((item: any) => item.sessionIndex === currentIndex)
        if (activePos === -1) return
        const grid = virtualGridRef.current
        const cols = grid
          ? Math.max(
              1,
              window
                .getComputedStyle(grid)
                .gridTemplateColumns.trim()
                .split(/\s+/)
                .filter(Boolean).length || virtualMetrics.cols
            )
          : virtualMetrics.cols
        const rowStride = virtualMetrics.rowStride || 52
        const targetRow = Math.floor(activePos / cols)
        const rowTop = targetRow * rowStride + 4
        const rowBottom = rowTop + rowStride
        const viewTop = container.scrollTop
        const viewHeight = container.clientHeight || virtualMetrics.viewportHeight
        if (rowTop < viewTop + 4 || rowBottom > viewTop + viewHeight - 4) {
          const targetTop = Math.max(0, rowTop - viewHeight / 2 + rowStride / 2)
          container.scrollTo({ top: targetTop, behavior: 'smooth' })
        }
        return
      }
      if (activeCardRef.current) {
        activeCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
    }, 150)
    return () => clearTimeout(timer)
  }, [currentIndex, activeFilterMode, selectedGroupVal])

  useEffect(() => {
    return () => {
      if (locateTimerRef.current) clearTimeout(locateTimerRef.current)
    }
  }, [])

  const handleLocate = () => {
    const trimmed = jumpInput.trim()
    if (trimmed) {
      const targetNum = parseInt(trimmed, 10)
      if (!Number.isNaN(targetNum)) {
        const allMapped = (questions || []).map((q, idx) => ({
          sessionIndex: idx,
          deckNumber: typeof q.original_index === 'number' && q.original_index > 0 ? q.original_index : idx + 1,
        }))
        const match = allMapped.find((item) => item.deckNumber === targetNum)
        if (match) {
          const isCurrentlyVisible = filteredQuestions.some((q) => q.sessionIndex === match.sessionIndex)
          if (!isCurrentlyVisible) {
            activeSetFilterMode('all')
            setMultiFilters({})
          }
          setLocatedSessionIndex(match.sessionIndex)
          if (locateTimerRef.current) clearTimeout(locateTimerRef.current)
          locateTimerRef.current = setTimeout(() => setLocatedSessionIndex(null), 2400)
          setTimeout(() => {
            const el = cardRefsMap.current.get(match.sessionIndex)
            el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
          }, isCurrentlyVisible ? 30 : 120)
          return
        }
      }
    }

    // Empty input: locate current active card (reset filter if hidden)
    const isActiveVisible = filteredQuestions.some((q) => q.sessionIndex === currentIndex)
    if (!isActiveVisible) {
      activeSetFilterMode('all')
      setMultiFilters({})
    }
    setTimeout(() => {
      activeCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, isActiveVisible ? 30 : 120)
  }

  const getBaseLearningStatus = (item: Question): CardLifecycleState => {
    return getCardLifecycleState(item)
  }

  const getCardStatus = (item: Question): 'ignored' | 'starred' | CardLifecycleState => {
    if (item.is_ignored) return 'ignored'
    if (item.is_starred) return 'starred'
    return getBaseLearningStatus(item)
  }

  // Status distribution calculated on categoryFilteredQuestions
  const statusCounts = useMemo(() => {
    let due = 0
    let learn = 0
    let drill = 0
    let practice = 0
    let skim = 0
    let fresh = 0
    let starred = 0
    let ignored = 0

    categoryFilteredQuestions.forEach((q) => {
      if (q.is_starred) starred++
      if (q.is_ignored) ignored++
      const st = getBaseLearningStatus(q)
      if (st === 'due') due++
      else if (st === 'learn') learn++
      else if (st === 'drill') drill++
      else if (st === 'practice') practice++
      else if (st === 'skim') skim++
      else fresh++
    })

    return {
      all: categoryFilteredQuestions.length,
      due,
      learn,
      drill,
      practice,
      skim,
      new: fresh,
      starred,
      ignored,
    }
  }, [categoryFilteredQuestions])

  const totalCards = categoryFilteredQuestions.length
  const duePct = totalCards > 0 ? Math.round((statusCounts.due / totalCards) * 100) : 0
  const learnPct = totalCards > 0 ? Math.round((statusCounts.learn / totalCards) * 100) : 0
  const drillPct = totalCards > 0 ? Math.round((statusCounts.drill / totalCards) * 100) : 0
  const practicePct = totalCards > 0 ? Math.round((statusCounts.practice / totalCards) * 100) : 0
  const skimPct = totalCards > 0 ? Math.round((statusCounts.skim / totalCards) * 100) : 0
  const freshPct = Math.max(0, 100 - duePct - learnPct - drillPct - practicePct - skimPct)

  // Filtered list with active status mode applied
  const filteredQuestions = useMemo(() => {
    return categoryFilteredQuestions.filter((item) => {
      if (activeFilterMode === 'all') return true
      if (activeFilterMode === 'starred') return Boolean(item.is_starred)
      if (activeFilterMode === 'ignored') return Boolean(item.is_ignored)
      return getBaseLearningStatus(item) === activeFilterMode
    })
  }, [categoryFilteredQuestions, activeFilterMode])

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const targetNum = parseInt(jumpInput, 10)
    if (!isNaN(targetNum) && targetNum >= 1) {
      const targetCard =
        categoryFilteredQuestions.find((c) => c.deckNumber === targetNum) ||
        categoryFilteredQuestions[targetNum - 1]
      if (targetCard) {
        navigateToQuestion(targetCard.sessionIndex)
        setIsMapOpen(false)
        setJumpInput('')
      }
    }
  }

  const FILTER_PILLS = [
    { id: 'all' as const, label: 'All', icon: LayoutGrid, count: statusCounts.all, activeColor: 'bg-slate-900 text-white shadow-xs' },
    ...(statusCounts.starred > 0 || activeFilterMode === 'starred' ? [{ id: 'starred' as const, label: 'Starred', icon: Star, count: statusCounts.starred, activeColor: 'bg-amber-500 text-white shadow-xs' }] : []),
    ...(statusCounts.due > 0 || activeFilterMode === 'due' ? [{ id: 'due' as const, label: 'Due', icon: Clock, count: statusCounts.due, activeColor: 'bg-rose-600 text-white shadow-xs' }] : []),
    ...(statusCounts.learn > 0 || activeFilterMode === 'learn' ? [{ id: 'learn' as const, label: 'Retained', icon: ShieldCheck, count: statusCounts.learn, activeColor: 'bg-emerald-600 text-white shadow-xs' }] : []),
    ...(statusCounts.drill > 0 || activeFilterMode === 'drill' ? [{ id: 'drill' as const, label: 'Drill', icon: Zap, count: statusCounts.drill, activeColor: 'bg-purple-600 text-white shadow-xs' }] : []),
    ...(statusCounts.practice > 0 || activeFilterMode === 'practice' ? [{ id: 'practice' as const, label: 'Practice', icon: Target, count: statusCounts.practice, activeColor: 'bg-sky-600 text-white shadow-xs' }] : []),
    ...(statusCounts.skim > 0 || activeFilterMode === 'skim' ? [{ id: 'skim' as const, label: 'Preview', icon: Eye, count: statusCounts.skim, activeColor: 'bg-amber-600 text-white shadow-xs' }] : []),
    ...(statusCounts.new > 0 || activeFilterMode === 'new' ? [{ id: 'new' as const, label: 'Fresh', icon: Sparkles, count: statusCounts.new, activeColor: 'bg-slate-600 text-white shadow-xs' }] : []),
    ...(statusCounts.ignored > 0 || activeFilterMode === 'ignored' ? [{ id: 'ignored' as const, label: 'Ignored', icon: EyeOff, count: statusCounts.ignored, activeColor: 'bg-slate-500 text-white shadow-xs' }] : []),
  ]

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* ── Pinned Control Header (Crisp white surface separated from card grid) ── */}
      <div className="flex flex-col gap-2 flex-shrink-0 bg-white px-3 pt-2.5 pb-2.5 border-b border-slate-200/80 shadow-[0_4px_12px_-6px_rgba(15,23,42,0.08)] z-10">
        {/* Row 1: Jump to Card Input + Locate */}
        {showFiltersInline && (
          <div className="flex items-center gap-1.5">
            <form onSubmit={handleJumpSubmit} className="relative flex items-center flex-1 min-w-0">
              <input
                type="number"
                min="1"
                max={maxDeckNumber || totalCards}
                value={jumpInput}
                onChange={(e) => setJumpInput(e.target.value)}
                placeholder={`Jump to #1–${maxDeckNumber || totalCards}...`}
                className="w-full h-8 pl-7.5 pr-2 text-[11.5px] font-bold bg-slate-100/80 border border-slate-200/70 rounded-xl placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/10 text-slate-800 tabular-nums transition-all"
              />
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
            </form>
            <button
              type="button"
              onClick={handleLocate}
              className="h-8 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-all whitespace-nowrap"
              title={jumpInput.trim() ? `Locate card #${jumpInput.trim()}` : 'Scroll to current card'}
            >
              <Target className="w-3.5 h-3.5" />
              <span>Locate</span>
            </button>
          </div>
        )}

        {/* Row 2: Sleek Horizontal Status Filter Pills */}
        {showFiltersInline && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {FILTER_PILLS.map((pill) => {
              const Icon = pill.icon
              const isSelected = activeFilterMode === pill.id
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => activeSetFilterMode(pill.id)}
                  className={cn(
                    "inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-bold shrink-0 whitespace-nowrap transition-all cursor-pointer active:scale-95",
                    isSelected
                      ? pill.activeColor
                      : "bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 border border-slate-200/70"
                  )}
                >
                  <Icon className="w-3 h-3 shrink-0" />
                  <span>{pill.label}</span>
                  <span className={cn("tabular-nums text-[10px] opacity-80", isSelected ? "font-black" : "font-semibold")}>
                    {pill.count}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        {/* Row 3: Multi-Condition Category Filter Bar */}
        {availableColumns.length > 0 && (
          <div className="flex flex-col gap-1.5 pt-0.5">
            {/* Column Switcher Pills */}
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-slate-400 shrink-0 mr-0.5">
                <Filter className="w-3 h-3" />
                Filter
              </span>
              <button
                type="button"
                onClick={() => setSelectedCol(null)}
                className={cn(
                  "h-6.5 px-2.5 rounded-lg text-[10.5px] font-bold shrink-0 whitespace-nowrap transition-all cursor-pointer",
                  !activeCol
                    ? "bg-slate-800 text-white shadow-2xs"
                    : "bg-slate-100/80 text-slate-500 hover:bg-slate-200/70"
                )}
              >
                None
              </button>
              {availableColumns.map((c: any) => {
                const isActiveTab = activeCol === c.column
                const hasFilter = Boolean(multiFilters[c.column])
                return (
                  <button
                    key={c.column}
                    type="button"
                    onClick={async () => {
                      const nextVal = isActiveTab ? null : c.column
                      setSelectedCol(nextVal)
                      if (isDeckValid && nextVal) {
                        try {
                          await axios.post(`/api/v1/deck/${deckId}/sub-lessons/preference`, { column: nextVal })
                        } catch (err) {
                          console.error('Failed to save sub-lesson preference', err)
                        }
                      }
                    }}
                    className={cn(
                      "inline-flex items-center gap-1.5 h-6.5 px-2.5 rounded-lg text-[10.5px] font-bold shrink-0 whitespace-nowrap transition-all cursor-pointer",
                      isActiveTab
                        ? "bg-indigo-600 text-white shadow-2xs"
                        : hasFilter
                          ? "bg-indigo-50 text-indigo-700 border border-indigo-300"
                          : "bg-slate-100/80 text-slate-600 hover:bg-slate-200/70"
                    )}
                  >
                    <span>{c.label}</span>
                    {hasFilter && (
                      <span className={cn("w-1.5 h-1.5 rounded-full", isActiveTab ? "bg-amber-300" : "bg-indigo-500")} />
                    )}
                  </button>
                )
              })}
            </div>

            {/* Active Multi-Filter Chips */}
            {Object.keys(multiFilters).length > 0 && (
              <div className="flex items-center flex-wrap gap-1.5">
                {Object.entries(multiFilters).map(([fCol, fVal]) => {
                  const colObj = availableColumns.find((c: any) => c.column === fCol)
                  const colLabel = colObj?.label || fCol.replace(/_/g, ' ').toUpperCase()
                  const displayVal = fVal === '__empty__' ? '(Uncategorized)' : fVal
                  return (
                    <span
                      key={fCol}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10.5px] font-bold max-w-full"
                    >
                      <span className="text-indigo-500 font-black uppercase text-[9.5px]">{colLabel}:</span>
                      <span className="truncate max-w-[160px]">{displayVal}</span>
                      <button
                        type="button"
                        onClick={() => setFilterForCol(fCol, 'all')}
                        className="p-0.5 rounded hover:bg-indigo-200/60 text-indigo-600 cursor-pointer"
                        title="Remove filter"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  )
                })}
                <button
                  type="button"
                  onClick={() => {
                    setMultiFilters({})
                    if (activeSessionSubCol && activeSessionSubVal) {
                      handleSwitchStudyGroup(null, null)
                    }
                  }}
                  className="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-600 text-[10.5px] font-bold cursor-pointer transition-colors"
                >
                  Clear all
                </button>
                {Object.keys(multiFilters).length === 1 && (() => {
                  const [[singleCol, singleVal]] = Object.entries(multiFilters)
                  if (activeSessionSubCol === singleCol && activeSessionSubVal === singleVal) return null
                  return (
                    <button
                      type="button"
                      onClick={() => handleSwitchStudyGroup(singleCol, singleVal)}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[10.5px] font-black cursor-pointer active:scale-95 transition-all"
                      title="Study this filtered group only"
                    >
                      <span>Study ({categoryFilteredQuestions.length})</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )
                })()}
              </div>
            )}

            {/* Group Value Picker: Direct Pill Chips for <= 14 items, Clean Dropdown for larger lists */}
            {activeCol && groupsList.length > 0 && (
              groupsList.length <= 14 ? (
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                  <button
                    type="button"
                    onClick={() => setFilterForCol(activeCol, 'all')}
                    className={cn(
                      "h-6.5 px-2.5 rounded-lg text-[10.5px] font-bold shrink-0 whitespace-nowrap transition-all cursor-pointer",
                      selectedGroupVal === 'all'
                        ? "bg-indigo-100 text-indigo-800 border border-indigo-300"
                        : "bg-slate-50 text-slate-500 hover:bg-slate-100 border border-slate-200/70"
                    )}
                  >
                    All
                  </button>
                  {groupsList.map((g: any) => {
                    const isPicked = selectedGroupVal === g.value
                    return (
                      <button
                        key={g.value}
                        type="button"
                        onClick={() => setFilterForCol(activeCol, isPicked ? 'all' : g.value)}
                        className={cn(
                          "inline-flex items-center gap-1 h-6.5 px-2.5 rounded-lg text-[10.5px] font-bold shrink-0 whitespace-nowrap transition-all cursor-pointer active:scale-95",
                          isPicked
                            ? "bg-indigo-600 text-white shadow-2xs"
                            : "bg-slate-50 text-slate-700 hover:bg-indigo-50/70 border border-slate-200/80"
                        )}
                      >
                        <span className="max-w-[190px] truncate">{g.label}</span>
                        <span className={cn("tabular-nums text-[9.5px]", isPicked ? "text-indigo-100" : "text-slate-400")}>
                          ({g.totalCards})
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <select
                      value={selectedGroupVal}
                      onChange={(e) => setFilterForCol(activeCol, e.target.value)}
                      className="w-full h-7.5 appearance-none bg-indigo-50/60 hover:bg-indigo-50 border border-indigo-200/80 rounded-xl pl-2.5 pr-6 font-bold text-indigo-800 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer text-[11px] truncate tabular-nums"
                    >
                      <option value="all">All in {activeCol.replace(/_/g, ' ')} ({groupsList.length} groups)</option>
                      {groupsList.map((g: any) => (
                        <option key={g.value} value={g.value}>
                          {g.label} ({g.totalCards})
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-3.5 h-3.5 text-indigo-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>
              )
            )}
          </div>
        )}
      </div>

      {/* ── Modern Flat Card Grid on Contrast Canvas ── */}
      <div
        ref={virtualScrollContainerRef}
        onScroll={handleVirtualScroll}
        className="flex-1 min-h-0 overflow-y-auto px-3 py-3 custom-scrollbar"
      >
        {filteredQuestions.length === 0 ? (
          categoryFilteredQuestions.length === 0 && selectedGroupVal !== 'all' ? (
            <div className="py-12 flex flex-col items-center justify-center text-center p-4 gap-3 bg-indigo-50/50 rounded-2xl border border-indigo-100/80 my-4">
              <div className="w-12 h-12 rounded-2xl bg-indigo-100 flex items-center justify-center text-indigo-600 text-xl shadow-xs">
                📁
              </div>
              <div className="space-y-1">
                <p className="text-xs font-black text-slate-800">
                  Group "{groupsList.find((g: any) => g.value === selectedGroupVal)?.label || selectedGroupVal}" not loaded in current session
                </p>
                <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                  Your current session is focused on a different group. Tap below to switch your study session to this group!
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleSwitchStudyGroup(activeCol, selectedGroupVal)}
                className="mt-1 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>Switch Study Session to this Group</span>
              </button>
            </div>
          ) : (
            <div className="py-16 flex flex-col items-center justify-center text-center text-slate-400 gap-2.5">
              <div className={cn(
                "w-12 h-12 rounded-2xl flex items-center justify-center text-xl shadow-xs",
                activeFilterMode === 'starred'
                  ? "bg-amber-50 text-amber-500 border border-amber-200"
                  : "bg-slate-100 text-slate-400"
              )}>
                {activeFilterMode === 'starred' ? "★" : "🔍"}
              </div>
              <p className="text-xs font-bold text-slate-700">
                {activeFilterMode === 'starred'
                  ? "No starred cards in this session"
                  : "No cards match this filter"}
              </p>
              {activeFilterMode === 'starred' && (
                <p className="text-[11px] text-slate-400 max-w-xs leading-relaxed">
                  Tap the Star button (★) while studying cards to bookmark them for quick access here.
                </p>
              )}
              <button
                onClick={() => activeSetFilterMode('all')}
                className="text-xs font-black text-indigo-600 hover:text-indigo-700 underline cursor-pointer mt-1"
              >
                Reset to All Cards
              </button>
            </div>
          )
        ) : (
          <div
            ref={handleVirtualGridRef}
            style={(() => {
              const win = computeVirtualGridWindow(filteredQuestions.length, virtualScrollTop, virtualMetrics)
              return win.isVirtualized
                ? { paddingTop: `${win.topPadPx + 4}px`, paddingBottom: `${win.bottomPadPx + 24}px` }
                : undefined
            })()}
            className="grid grid-cols-5 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-4 2xl:grid-cols-5 gap-1.5 p-1 pb-6"
          >
            {(() => {
              filteredQuestionsRef.current = filteredQuestions
              const win = computeVirtualGridWindow(filteredQuestions.length, virtualScrollTop, virtualMetrics)
              return win.isVirtualized
                ? filteredQuestions.slice(win.startIndex, win.endIndex)
                : filteredQuestions
            })().map((item) => {
              const i = item.sessionIndex
              const displayNum = item.deckNumber
              const q = item
              const isActive = currentIndex === i
              const st = getCardStatus(q)

              const hasAttemptedThisSession = isPractice
                ? practiceAnswers[i] !== undefined
                : sessionAnswers[i] !== undefined

              const selectedOptIdx = isPractice
                ? practiceAnswers[i]
                : (() => {
                    const attemptedRatings = Array.isArray(sessionAnswers[i])
                      ? (sessionAnswers[i] as number[])
                      : (typeof sessionAnswers[i] === 'number' ? [sessionAnswers[i] as number] : [])
                    return attemptedRatings.length > 0 ? attemptedRatings[attemptedRatings.length - 1] : null
                  })()

              const isCorrectAnswer = (() => {
                if (selectedOptIdx === undefined || selectedOptIdx === null) return false
                if (q.practice?.correct_index !== undefined && q.practice.correct_index !== null) {
                  return Number(selectedOptIdx) === Number(q.practice.correct_index)
                }
                if (q.options && Array.isArray(q.options) && q.options.length > 0) {
                  const chosen = q.options.find((o: any) => o.id === selectedOptIdx) || q.options[selectedOptIdx]
                  if (chosen && chosen.is_correct !== undefined) return chosen.is_correct
                }
                return Number(selectedOptIdx) === 3
              })()

              // Tile Styling Decision (Clean flat tiles on slate-100 canvas)
              let tileClass = "bg-white border-slate-200/80 text-slate-800 hover:border-indigo-300 hover:bg-slate-50"
              if (q.is_ignored) {
                tileClass = "bg-slate-200/60 border-slate-200/80 text-slate-400 opacity-60 line-through cursor-not-allowed"
              } else if (hasAttemptedThisSession) {
                if (isPractice) {
                  tileClass = isCorrectAnswer
                    ? "bg-emerald-500 border-emerald-600 text-white font-bold"
                    : "bg-rose-500 border-rose-600 text-white font-bold"
                } else {
                  tileClass = "bg-indigo-50 border-indigo-200 text-indigo-950 font-bold"
                }
              } else if (st === 'due') {
                tileClass = "bg-rose-50/90 border-rose-200/90 text-rose-950 hover:bg-rose-100/80"
              } else if (st === 'learn') {
                tileClass = "bg-emerald-50/80 border-emerald-200/80 text-emerald-950 hover:bg-emerald-100/70"
              } else if (st === 'drill') {
                tileClass = "bg-purple-50/80 border-purple-200/80 text-purple-950 hover:bg-purple-100/70"
              } else if (st === 'practice') {
                tileClass = "bg-sky-50/80 border-sky-200/80 text-sky-950 hover:bg-sky-100/70"
              } else if (st === 'skim') {
                tileClass = "bg-amber-50/90 border-amber-200/80 text-amber-950 hover:bg-amber-100/70"
              }

              const isLocated = locatedSessionIndex === i

              return (
                <button
                  key={i}
                  ref={(el) => {
                    if (el) cardRefsMap.current.set(i, el)
                    else cardRefsMap.current.delete(i)
                    if (isActive) activeCardRef.current = el
                  }}
                  onClick={(e) => {
                    e.stopPropagation()
                    navigateToQuestion(i)
                    setIsMapOpen(false)
                  }}
                  className={cn(
                    "relative aspect-square rounded-xl border flex flex-col items-center justify-center p-1 transition-all duration-150 active:scale-95 group cursor-pointer select-none",
                    isActive
                      ? "bg-indigo-600 text-white border-indigo-600 ring-2 ring-indigo-500/25 z-10"
                      : isLocated
                      ? "bg-orange-50 border-orange-400 text-orange-950 ring-2 ring-orange-400/50 z-10"
                      : tileClass
                  )}
                >
                  {/* Star Badge */}
                  {q.is_starred && (
                    <span className="absolute top-1 right-1 text-[9px] text-amber-500 leading-none drop-shadow-xs">
                      ★
                    </span>
                  )}

                  {/* Card Number (canonical deck order) */}
                  <span className={cn(
                    "font-black tracking-tight leading-none tabular-nums",
                    displayNum >= 1000 ? "text-[11px]" : "text-xs sm:text-sm",
                    isActive
                      ? "text-white"
                      : (hasAttemptedThisSession && isPractice ? "text-white" : "text-slate-800")
                  )}>
                    {displayNum}
                  </span>

                  {/* Micro Status Indicator */}
                  {isActive ? (
                    <span className="text-[7.5px] font-black uppercase tracking-wider text-indigo-200 mt-1 leading-none">
                      HERE
                    </span>
                  ) : hasAttemptedThisSession ? (
                    isPractice ? (
                      <span className="text-[7.5px] font-black uppercase tracking-tight text-white mt-1 leading-none">
                        {isCorrectAnswer ? "✓ OK" : "✕ FAIL"}
                      </span>
                    ) : (
                      <span className="text-[7.5px] font-extrabold uppercase tracking-tight text-indigo-700 mt-1 leading-none">
                        {selectedOptIdx === -2 ? "SKIM" :
                         selectedOptIdx === 0 ? "AGAIN" :
                         selectedOptIdx === 1 ? "HARD" :
                         selectedOptIdx === 2 ? "GOOD" : "EASY"}
                      </span>
                    )
                  ) : st === 'due' ? (
                    <span className="flex items-center gap-0.5 text-[7.5px] font-extrabold uppercase tracking-tight text-rose-600 mt-1 leading-none animate-pulse">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                      Due
                    </span>
                  ) : st === 'learn' ? (
                    <span className="flex items-center gap-0.5 text-[7.5px] font-extrabold uppercase tracking-tight text-emerald-700 mt-1 leading-none">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                      Retain
                    </span>
                  ) : st === 'drill' ? (
                    <span className="flex items-center gap-0.5 text-[7.5px] font-extrabold uppercase tracking-tight text-purple-700 mt-1 leading-none">
                      <span className="w-1.5 h-1.5 rounded-full bg-purple-500 shrink-0" />
                      Drill
                    </span>
                  ) : st === 'practice' ? (
                    <span className="flex items-center gap-0.5 text-[7.5px] font-extrabold uppercase tracking-tight text-sky-700 mt-1 leading-none">
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />
                      Prac
                    </span>
                  ) : st === 'skim' ? (
                    <span className="flex items-center gap-0.5 text-[7.5px] font-extrabold uppercase tracking-tight text-amber-600 mt-1 leading-none">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                      Skim
                    </span>
                  ) : (
                    <span className="flex items-center gap-0.5 text-[7.5px] font-bold tracking-tight text-slate-400 mt-1 leading-none">
                      <span className="w-1.5 h-1.5 rounded-full bg-slate-200 shrink-0" />
                      Fresh
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
