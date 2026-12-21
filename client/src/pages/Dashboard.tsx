import { useState, useEffect, useMemo, lazy, Suspense } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Trophy, ChevronRight, ChevronLeft, LayoutGrid, Zap, Flame, Target, User, BookOpen, Clock, Layers, SlidersHorizontal, Megaphone, X, type LucideIcon } from 'lucide-react'
import { useAppStore } from '@/store/useAppStore'
import { cn } from '@/lib/utils'
import { AnimatePresence } from 'framer-motion'
import axios from 'axios'
import { VocaburnLogo } from '@/components/VocaburnLogo'
import { DashboardRoadmapSection } from '@/components/dashboard/DashboardRoadmapSection'
import { DashboardQuickDecksWidget } from '@/components/dashboard/DashboardQuickDecksWidget'
import { DashboardDailyActivityHUD } from '@/components/dashboard/DashboardDailyActivityHUD'

// Heavy, rarely-opened surfaces load on demand so they (and anything they
// drag in) stay out of the homepage's initial bundle.
const PracticeModeModal = lazy(() => import('@/components/deck/modals/PracticeModeModal').then(m => ({ default: m.PracticeModeModal })))
const StudyModeModal = lazy(() => import('@/components/deck/modals/FlashcardModeModal').then(m => ({ default: m.FlashcardModeModal })))
const HomeCustomizeModal = lazy(() => import('@/components/dashboard/HomeCustomizeModal').then(m => ({ default: m.HomeCustomizeModal })))
const DashboardDailyDrawer = lazy(() => import('@/components/dashboard/DashboardDailyDrawer').then(m => ({ default: m.DashboardDailyDrawer })))



interface ActiveGoal {
  goal_id: number
  deck_id: number
  quiz_id: number
  deck_title: string
  quiz_title: string
  cover_image: string | null
  total_cards: number
  total_questions: number
  total_learned: number
  daily_target: number
  daily_time_target: number
  daily_card_target: number
  daily_new_card_target: number
  actual_time_minutes: number
  actual_cards_completed: number
  actual_new_cards_completed: number
  done_today: number
  is_target_met: boolean
  streak_count: number
  days_remaining_est: number
}

interface DashboardData {
  user: { id: number, username: string, email: string }
  gamify: { level: number, xp: number, streak: number }
  stats_summary: { avg_accuracy: number, total_time_hours: number, total_questions: number }
  my_decks?: any[]
  created_decks?: any[]
  discover_decks?: any[]
}

interface HeatmapDay {
  date: string
  count: number
}

interface LeaderboardEntry {
  rank: number
  user_id: number
  username: string
  xp: number
  level: number
  streak: number
  is_current_user: boolean
  out_of_top_10?: boolean
  full_name?: string
  value?: number
  total_time?: number
  total_cards?: number
  active_status?: string
  active_text?: string
}

// ─── Mini Contribution Heatmap ────────────────────────────────────────────────
function MiniHeatmap({ data }: { data: HeatmapDay[] }) {
  const WEEKS = 15 // show 15 weeks = ~3.5 months
  const today = new Date()
  // Build a day map for O(1) lookup
  const dayMap = useMemo(() => {
    const m: Record<string, number> = {}
    data.forEach(d => { m[d.date] = d.count })
    return m
  }, [data])

  // Build grid: weeks columns (oldest left), 7 rows (Mon→Sun)
  const cells: { date: string; count: number }[][] = useMemo(() => {
    const cols: { date: string; count: number }[][] = []
    // Start from (WEEKS * 7) days ago, rounded to Monday of that week
    const startDate = new Date(today)
    startDate.setDate(startDate.getDate() - (WEEKS * 7 - 1))
    // Align to Sunday
    const dayOfWeek = startDate.getDay()
    startDate.setDate(startDate.getDate() - dayOfWeek)

    for (let w = 0; w < WEEKS; w++) {
      const weekCells: { date: string; count: number }[] = []
      for (let d = 0; d < 7; d++) {
        const cell = new Date(startDate)
        cell.setDate(startDate.getDate() + w * 7 + d)
        const ds = cell.toISOString().split('T')[0]
        weekCells.push({ date: ds, count: dayMap[ds] || 0 })
      }
      cols.push(weekCells)
    }
    return cols
  }, [dayMap])

  const getColor = (count: number) => {
    if (count === 0) return 'bg-slate-100'
    if (count < 5) return 'bg-indigo-200'
    if (count < 15) return 'bg-indigo-400'
    if (count < 30) return 'bg-indigo-600'
    return 'bg-indigo-800'
  }

  const totalThisMonth = useMemo(() => {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0]
    return data.filter(d => d.date >= monthStart).reduce((sum, d) => sum + d.count, 0)
  }, [data])

  return (
    <div className="bg-white border border-slate-200/75 rounded-2xl p-3.5 shadow-2xs flex flex-col gap-2.5 text-left flex-shrink-0">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Study History</span>
        <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-lg border border-indigo-100/80 tabular-nums">
          {totalThisMonth} this month
        </span>
      </div>
      <div className="grid gap-1 w-full py-0.5" style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }}>
        {cells.map((week, wi) => (
          <div key={wi} className="flex flex-col gap-1">
            {week.map((cell, di) => (
              <div
                key={di}
                title={`${cell.date}: ${cell.count} cards`}
                className={cn(
                  'w-full aspect-square rounded-[3px] transition-transform hover:scale-125 cursor-default',
                  getColor(cell.count)
                )}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-end gap-1 border-t border-slate-100 pt-2">
        <span className="text-[9px] font-semibold text-slate-400 mr-0.5">Less</span>
        {['bg-slate-100', 'bg-indigo-200', 'bg-indigo-400', 'bg-indigo-600', 'bg-indigo-800'].map((c, i) => (
          <div key={i} className={cn('w-2.5 h-2.5 rounded-[2px]', c)} />
        ))}
        <span className="text-[9px] font-semibold text-slate-400 ml-0.5">More</span>
      </div>
    </div>
  )
}

// ─── Leaderboard Widget ────────────────────────────────────────────────────────
// ─── Ultra-Modern App Leaderboard Widget ───────────────────────────────────────
// ─── Luxury Minimalist Leaderboard Widget (White & Flame Gold) ──────────────────
export type LeaderboardCategory = 'xp' | 'streak' | 'questions' | 'time'
export type LeaderboardTimeFilter = 'today' | 'week' | 'month' | 'all_time'

// ─── Ultra-Modern App Leaderboard Widget (Matching Stats Leaderboard) ───────────
function LeaderboardWidget({ 
  data, 
  activeFilter, 
  onFilterChange 
}: { 
  data: any, 
  activeFilter: LeaderboardTimeFilter, 
  onFilterChange: (f: LeaderboardTimeFilter) => void 
}) {
  const [activeCategory, setActiveCategory] = useState<LeaderboardCategory>('xp')

  const formatStudyTime = (seconds: number): string => {
    if (!seconds || seconds <= 0) return '0m'
    const totalMinutes = Math.floor(seconds / 60)
    if (totalMinutes < 60) {
      return totalMinutes === 0 ? `${seconds}s` : `${totalMinutes}m`
    }
    const hours = Math.floor(totalMinutes / 60)
    const remainingMinutes = totalMinutes % 60
    if (remainingMinutes === 0) {
      return `${hours}h`
    }
    return `${hours}h ${remainingMinutes}m`
  }

  const categoryMeta: Record<LeaderboardCategory, { label: string, icon: LucideIcon, unit: string }> = {
    xp: { label: 'XP', icon: Zap, unit: 'XP' },
    streak: { label: 'Streak', icon: Flame, unit: 'days' },
    questions: { label: 'Cards', icon: Target, unit: 'cards' },
    time: { label: 'Time', icon: Clock, unit: '' }
  }

  // Handle both data formats (Stats format: data[category] = { list, user_rank, user_value } or legacy fallback)
  const categoryData = data?.[activeCategory] || (
    activeCategory === 'xp'
      ? { list: data?.leaderboard || [], user_rank: data?.current_user_rank, user_value: 0 }
      : activeCategory === 'time'
        ? { list: data?.time_leaderboard || [], user_rank: data?.current_user_time_rank, user_value: 0 }
        : activeCategory === 'questions'
          ? { list: data?.cards_leaderboard || [], user_rank: data?.current_user_cards_rank, user_value: 0 }
          : { list: data?.new_cards_leaderboard || [], user_rank: data?.current_user_new_cards_rank, user_value: 0 }
  )

  const currentList = categoryData.list || []
  const userRank = categoryData.user_rank
  const userValue = categoryData.user_value

  return (
    <div className="bg-white border border-slate-200/75 rounded-2xl p-3.5 shadow-2xs flex flex-col gap-2.5 text-left flex-shrink-0">
      {/* Header Row: Title + Compact Your Rank + Time Filter */}
      <div className="flex flex-col gap-2 pb-2 border-b border-slate-100">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-amber-50 border border-amber-200/70 flex items-center justify-center text-amber-500 shrink-0">
              <Trophy className="w-3.5 h-3.5" />
            </div>
            <h3 className="text-xs font-bold text-slate-800 tracking-tight truncate">
              Leaderboard
            </h3>
            {userRank && userRank > 0 && (
              <span className="text-[10px] font-bold text-orange-600 bg-orange-50 border border-orange-200/70 px-1.5 py-0.5 rounded-md tabular-nums shrink-0" title={userValue ? `${userValue}` : undefined}>
                #{userRank}
              </span>
            )}
          </div>

          <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200/50 gap-0.5 shrink-0">
            {[
              { id: 'today', label: '1D' },
              { id: 'week', label: '7D' },
              { id: 'month', label: '1M' },
              { id: 'all_time', label: 'All' }
            ].map(filter => (
              <button
                key={filter.id}
                onClick={() => {
                  if (navigator.vibrate) navigator.vibrate(6)
                  onFilterChange(filter.id as LeaderboardTimeFilter)
                }}
                className={cn(
                  "px-1.5 py-0.5 rounded-md text-[9.5px] font-bold transition-all cursor-pointer",
                  activeFilter === filter.id
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                )}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>

        {/* Metric Switcher Segmented Control (XP, Streak, Cards, Time) */}
        <div className="grid grid-cols-4 bg-slate-100/90 p-0.5 rounded-xl border border-slate-200/50 gap-0.5 w-full">
          {(['xp', 'streak', 'questions', 'time'] as const).map(cat => {
            const meta = categoryMeta[cat]
            const Icon = meta.icon
            const isActive = activeCategory === cat
            return (
              <button
                key={cat}
                onClick={() => {
                  if (navigator.vibrate) navigator.vibrate(6)
                  setActiveCategory(cat)
                }}
                className={cn(
                  "flex items-center justify-center gap-1 py-1 rounded-lg text-[9.5px] font-bold transition-all cursor-pointer",
                  isActive
                    ? "bg-white text-orange-600 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                )}
                title={meta.label}
              >
                <Icon className="w-2.5 h-2.5 shrink-0" />
                <span>{meta.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* User Rank List (Natural Unconstrained Height with Presence Indicators) */}
      <div className="flex flex-col gap-1.5">
        {currentList.map((entry: LeaderboardEntry) => {
          const isRank1 = entry.rank === 1
          const isRank2 = entry.rank === 2
          const isRank3 = entry.rank === 3
          const isCurrentUser = entry.is_current_user || entry.user_id === data?.current_user_id
          const displayName = entry.full_name || entry.username || 'User'
          const val = entry.value !== undefined ? entry.value : (activeCategory === 'xp' ? entry.xp : activeCategory === 'time' ? entry.total_time || 0 : entry.total_cards || 0)

          return (
            <div
              key={entry.user_id}
              className={cn(
                'flex items-center gap-2 px-2.5 py-1.5 rounded-2xl border transition-all relative overflow-hidden',
                isCurrentUser
                  ? 'bg-amber-50/80 border-amber-300 shadow-xs ring-1 ring-amber-400/30'
                  : isRank1
                    ? 'bg-amber-50/40 border-amber-200/60 shadow-2xs'
                    : isRank2
                      ? 'bg-slate-50/70 border-slate-200/60'
                      : isRank3
                        ? 'bg-amber-900/5 border-amber-900/10'
                        : 'bg-white border-slate-100 hover:border-slate-200'
              )}
            >
              {/* Rank Icon Badge */}
              <div className="w-5 h-5 rounded-lg flex items-center justify-center font-black shrink-0 text-xs">
                {isRank1 ? (
                  <span className="text-sm">👑</span>
                ) : isRank2 ? (
                  <span className="text-sm">🥈</span>
                ) : isRank3 ? (
                  <span className="text-sm">🥉</span>
                ) : (
                  <span className="text-[10px] font-bold text-slate-400">#{entry.rank}</span>
                )}
              </div>

              {/* Avatar Circle with Presence Dot */}
              <div className="relative shrink-0">
                <div className={cn(
                  'w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 shadow-2xs',
                  isCurrentUser
                    ? 'bg-amber-500 text-white'
                    : isRank1
                      ? 'bg-amber-400 text-white'
                      : isRank2
                        ? 'bg-slate-300 text-slate-700'
                        : isRank3
                          ? 'bg-amber-700 text-white'
                          : 'bg-slate-200 text-slate-600'
                )}>
                  {displayName.slice(0, 2).toUpperCase()}
                </div>
                {/* Active Status Badge Dot */}
                <span
                  className={cn(
                    "absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white shadow-2xs flex items-center justify-center",
                    entry.active_status === 'online'
                      ? "bg-emerald-500"
                      : entry.active_status === 'away'
                        ? "bg-amber-400"
                        : "bg-slate-300"
                  )}
                  title={entry.active_text || (entry.active_status === 'online' ? 'Active now' : entry.active_status === 'away' ? 'Away' : 'Offline')}
                >
                  {entry.active_status === 'online' && (
                    <span className="w-full h-full rounded-full bg-emerald-400 animate-ping opacity-75" />
                  )}
                </span>
              </div>

              {/* User Details */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1">
                  <span className={cn(
                    'text-xs font-bold truncate',
                    isCurrentUser ? 'text-amber-950' : 'text-slate-800'
                  )}>
                    {displayName}
                  </span>
                  {isCurrentUser && (
                    <span className="text-[7px] font-black px-1.5 py-0.2 bg-amber-500 text-white rounded-full uppercase tracking-wider">
                      You
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 mt-0.5">
                  <span className="text-[9px] font-semibold text-slate-400">
                    Lv {entry.level || 1}
                  </span>
                  <span className="text-slate-300 text-[8px]">•</span>
                  <span className={cn(
                    "text-[8px] font-bold tracking-tight",
                    entry.active_status === 'online'
                      ? "text-emerald-600 font-bold"
                      : entry.active_status === 'away'
                        ? "text-amber-600"
                        : "text-slate-400"
                  )}>
                    {entry.active_status === 'online' ? 'Online' : entry.active_text || 'Offline'}
                  </span>
                </div>
              </div>

              {/* Value Badge */}
              <div className="shrink-0 text-right">
                <span className={cn(
                  'text-xs font-black block leading-tight',
                  isRank1 ? 'text-amber-600' : isCurrentUser ? 'text-amber-600' : 'text-slate-800'
                )}>
                  {activeCategory === 'time'
                    ? formatStudyTime(val)
                    : `${val.toLocaleString()} ${categoryMeta[activeCategory].unit}`}
                </span>
              </div>
            </div>
          )
        })}
        
        {currentList.length === 0 && (
          <div className="py-4 text-center text-xs font-medium text-slate-400">
            No leaderboard data for this period.
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Main Dashboard Component ─────────────────────────────────────────────────
export default function Dashboard() {
  const { setUser, setGamify, updateUserSettings, userSettings } = useAppStore()
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const [isCustomizeModalOpen, setIsCustomizeModalOpen] = useState(false)
  const [isDailyDrawerOpen, setIsDailyDrawerOpen] = useState(false)
  const [isAnnouncementDismissed, setIsAnnouncementDismissed] = useState(false)
  const [homeViewMode, setHomeViewMode] = useState<'spotlight' | 'grid'>(userSettings.home_view_mode === 'grid' ? 'grid' : 'spotlight')

  const { data: publicDashConfig } = useQuery({
    queryKey: ['publicDashboardConfig'],
    queryFn: async () => {
      const res = await axios.get('/api/v1/admin/dashboard-config/public')
      return res.data?.config || null
    },
    staleTime: 5 * 60 * 1000,
  })

  const announcement = publicDashConfig?.announcement
  const showAnnouncement = Boolean(
    announcement?.enabled &&
    !isAnnouncementDismissed &&
    (announcement?.title || announcement?.message)
  )

  const renderAnnouncementBanner = () => {
    if (!showAnnouncement) return null
    const toneClasses: Record<string, string> = {
      indigo: 'bg-indigo-50 border-indigo-200/80 text-indigo-900',
      emerald: 'bg-emerald-50 border-emerald-200/80 text-emerald-900',
      amber: 'bg-amber-50 border-amber-200/80 text-amber-900',
      rose: 'bg-rose-50 border-rose-200/80 text-rose-900',
    }
    const badgeClasses: Record<string, string> = {
      indigo: 'bg-indigo-600 text-white hover:bg-indigo-500',
      emerald: 'bg-emerald-600 text-white hover:bg-emerald-500',
      amber: 'bg-amber-600 text-white hover:bg-amber-500',
      rose: 'bg-rose-600 text-white hover:bg-rose-500',
    }
    const tone = announcement.tone || 'indigo'
    return (
      <div className={cn('mx-2.5 mt-2 mb-0.5 rounded-2xl border px-3 py-2 flex items-center justify-between gap-2.5 shadow-2xs shrink-0', toneClasses[tone] || toneClasses.indigo)}>
        <div className="flex items-center gap-2 min-w-0">
          <Megaphone className="w-3.5 h-3.5 shrink-0 opacity-80" />
          <div className="min-w-0 text-[11px] leading-snug truncate">
            {announcement.title && <span className="font-black mr-1.5">{announcement.title}</span>}
            {announcement.message && <span className="font-medium opacity-90">{announcement.message}</span>}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {announcement.cta_label && announcement.cta_url && (
            announcement.cta_url.startsWith('/') ? (
              <button
                type="button"
                onClick={() => navigate(announcement.cta_url)}
                className={cn('px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer active:scale-95', badgeClasses[tone] || badgeClasses.indigo)}
              >
                {announcement.cta_label}
              </button>
            ) : (
              <a
                href={announcement.cta_url}
                target="_blank"
                rel="noopener noreferrer"
                className={cn('px-2.5 py-1 rounded-lg text-[10px] font-black transition-all', badgeClasses[tone] || badgeClasses.indigo)}
              >
                {announcement.cta_label}
              </a>
            )
          )}
          <button
            type="button"
            onClick={() => setIsAnnouncementDismissed(true)}
            className="p-1 rounded-lg opacity-60 hover:opacity-100 transition-opacity cursor-pointer"
            aria-label="Dismiss"
            title="Dismiss"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    )
  }

  useEffect(() => {
    if (userSettings?.home_view_mode) {
      setHomeViewMode(userSettings.home_view_mode === 'grid' ? 'grid' : 'spotlight')
    }
  }, [userSettings?.home_view_mode])

  const handleSetHomeViewMode = (mode: 'spotlight' | 'grid') => {
    setHomeViewMode(mode)
    updateUserSettings({ home_view_mode: mode })
    if (typeof window !== 'undefined' && window.navigator?.vibrate) {
      window.navigator.vibrate(8)
    }
  }

  const [selectedStudyQuiz, setSelectedStudyQuiz] = useState<any | null>(null)
  const [isStudyModalOpen, setIsStudyModalOpen] = useState(false)
  const [studyModalTab, setStudyModalTab] = useState<'flashcard' | 'practice'>('flashcard')
  const [selectedPracticeQuiz, setSelectedPracticeQuiz] = useState<any | null>(null)
  const [isPracticeModalOpen, setIsPracticeModalOpen] = useState(false)
  const [timeFilter, setTimeFilter] = useState<LeaderboardTimeFilter>('week')
  const [selectedRoadmapIdx, setSelectedRoadmapIdx] = useState(0)

  const { data: roadmapDecks, isLoading: isRoadmapDecksLoading, refetch: refetchRoadmapDecks } = useQuery<any[]>({
    queryKey: ['roadmapDecks'],
    queryFn: async () => {
      const res = await axios.get('/api/v1/deck/roadmap/decks')
      return res.data?.decks || []
    }
  })

  const { data: todayReview, isLoading: isTodayReviewLoading } = useQuery({
    queryKey: ['todayReview'],
    queryFn: async () => {
      const res = await axios.get('/api/v1/deck/today-review')
      return res.data
    }
  })

  const { data: globalFocus } = useQuery({
    queryKey: ['global-focus-summary'],
    queryFn: async () => {
      const res = await axios.get('/api/v1/deck/global-focus/summary')
      return res.data
    },
    staleTime: 15 * 1000
  })

  const { data, isLoading } = useQuery<DashboardData>({
    queryKey: ['dashboard'],
    queryFn: async () => {
      const res = await axios.get('/api/v1/dashboard/data')
      setUser(res.data.user)
      setGamify(res.data.gamify)
      return res.data
    },
    staleTime: 60 * 1000,
    retry: false
  })

  const activeDecks = useMemo(() => {
    const list: any[] = [];
    const seenIds = new Set<number>();
    
    // Add roadmap decks first
    if (roadmapDecks) {
      roadmapDecks.forEach(d => {
        if (!seenIds.has(d.deck_id)) {
          seenIds.add(d.deck_id);
          const status = d.status || {};
          list.push({
            ...d,
            deck_id: d.deck_id,
            title: d.title,
            cover_image: d.cover_image,
            total_cards: status.total_cards || d.total_cards || 0,
            learned_cards: status.learned_cards || d.learned_cards || 0,
            new_remaining: Math.max(0, (status.new_target_today || 0) - (status.new_learned_today || 0)),
            review_remaining: Math.max(0, (status.review_due_today || 0) - (status.review_completed_today || 0)),
            total_pct: status.total_cards > 0 ? Math.min(100, Math.round((status.learned_cards / status.total_cards) * 100)) : 0,
            has_due: ((status.new_target_today || 0) - (status.new_learned_today || 0) > 0) || ((status.review_due_today || 0) - (status.review_completed_today || 0) > 0),
            practice_settings: d.practice_settings,
            disabled_modes: d.disabled_modes || d.practice_settings?.disabled_modes || status.disabled_modes || [],
            status: d.status
          });
        }
      });
    }
    
    // Add FSRS due decks from todayReview
    if (todayReview?.decks_summary) {
      todayReview.decks_summary.forEach((d: any) => {
        const totalCards = d.total_cards || d.cards_count || d.questions_count || 0;
        const learnedCards = d.learned_cards || d.learned_count || 0;
        if (!seenIds.has(d.deck_id)) {
          seenIds.add(d.deck_id);
          list.push({
            ...d,
            deck_id: d.deck_id,
            title: d.title,
            cover_image: d.cover_image,
            total_cards: totalCards,
            learned_cards: learnedCards,
            new_remaining: d.new_count || 0,
            review_remaining: d.due_count || 0,
            total_pct: totalCards > 0 ? Math.min(100, Math.round(((learnedCards || 0) / totalCards) * 100)) : 0,
            has_due: (d.new_count > 0 || d.due_count > 0),
            practice_settings: d.practice_settings,
            disabled_modes: d.disabled_modes || d.practice_settings?.disabled_modes || []
          });
        } else {
          const existing = list.find(item => item.deck_id === d.deck_id);
          if (existing) {
            if (!existing.total_cards && totalCards) existing.total_cards = totalCards;
            if (!existing.learned_cards && learnedCards) existing.learned_cards = learnedCards;
            if (!existing.cover_image && d.cover_image) existing.cover_image = d.cover_image;
            if (!existing.practice_settings && d.practice_settings) existing.practice_settings = d.practice_settings;
            if (!existing.disabled_modes && (d.disabled_modes || d.practice_settings?.disabled_modes)) {
              existing.disabled_modes = d.disabled_modes || d.practice_settings?.disabled_modes;
            }
            existing.new_remaining += d.new_count || 0;
            existing.review_remaining += d.due_count || 0;
            existing.has_due = existing.has_due || (d.new_count > 0 || d.due_count > 0);
          }
        }
      });
    }

    // Add all decks from dashboard data (my_decks / created_decks)
    const allDashDecks = [...(data?.my_decks || []), ...(data?.created_decks || [])];
    allDashDecks.forEach((d: any) => {
      const id = d.id || d.deck_id;
      if (!id) return;
      const cardCnt = d.total_cards || d.cards_count || d.questions_count || 0;
      const learnedCnt = d.learned_cards ?? d.learned_count ?? 0;
      
      if (!seenIds.has(id)) {
        seenIds.add(id);
        list.push({
          ...d,
          deck_id: id,
          id: id,
          title: d.title,
          cover_image: d.cover_image,
          total_cards: cardCnt,
          learned_cards: learnedCnt,
          new_remaining: 0,
          review_remaining: 0,
          total_pct: cardCnt > 0 ? Math.min(100, Math.round((learnedCnt / cardCnt) * 100)) : 0,
          has_due: false,
          practice_settings: d.practice_settings,
          disabled_modes: d.disabled_modes || d.practice_settings?.disabled_modes || []
        });
      } else {
        const existing = list.find(item => item.deck_id === id);
        if (existing) {
          if (!existing.total_cards && cardCnt) existing.total_cards = cardCnt;
          if (!existing.learned_cards && learnedCnt) existing.learned_cards = learnedCnt;
          if (!existing.cover_image && d.cover_image) existing.cover_image = d.cover_image;
          if (!existing.practice_settings && d.practice_settings) existing.practice_settings = d.practice_settings;
          if (!existing.disabled_modes && (d.disabled_modes || d.practice_settings?.disabled_modes)) {
            existing.disabled_modes = d.disabled_modes || d.practice_settings?.disabled_modes;
          }
          if (existing.total_cards > 0 && !existing.total_pct) {
            existing.total_pct = Math.min(100, Math.round(((existing.learned_cards || 0) / existing.total_cards) * 100));
          }
        }
      }
    });

    // Sort by deck_id ascending so older decks are at top and NEWEST DECKS ARE AT THE BOTTOM
    return list.sort((a, b) => a.deck_id - b.deck_id);
  }, [roadmapDecks, todayReview, data]);

  // Merge all unique decks from roadmapDecks and activeDecks so all configured decks are available
  const allHomeDecks = useMemo(() => {
    const list: any[] = []
    const seen = new Set<string>()

    const addDeck = (d: any) => {
      const id = String(d.deck_id ?? d.id ?? '')
      if (!id) return
      if (!seen.has(id)) {
        seen.add(id)
        list.push(d)
      } else {
        const existing = list.find(item => String(item.deck_id ?? item.id) === id)
        if (existing) {
          const tot = d.total_cards || d.cards_count || d.questions_count || d.status?.total_cards || 0
          const lrn = d.learned_cards || d.learned_count || d.status?.learned_cards || 0
          if (!existing.total_cards && tot) existing.total_cards = tot
          if (!existing.learned_cards && lrn) existing.learned_cards = lrn
          if (!existing.cover_image && d.cover_image) existing.cover_image = d.cover_image
          if (d.status && !existing.status) existing.status = d.status
          if (d.practice_settings && !existing.practice_settings) existing.practice_settings = d.practice_settings
          if (d.description && !existing.description) existing.description = d.description
          if (d.tags && !existing.tags) existing.tags = d.tags
        }
      }
    }

    ;(roadmapDecks || []).forEach(addDeck)
    ;(activeDecks || []).forEach(addDeck)
    return list
  }, [activeDecks, roadmapDecks])

  const displayDecks = useMemo(() => {
    const order = (userSettings?.learning_deck_order || userSettings?.roadmap_deck_order || []).map((x: unknown) => String(x))
    const source = allHomeDecks
    if (!source || source.length === 0) return []
    
    if (order.length > 0) {
      const deckMap = new Map(source.map((d: any) => [String(d.deck_id ?? d.id), d]))
      const ordered = order.map(id => deckMap.get(id)).filter(Boolean) as any[]
      if (ordered.length > 0) return ordered
    }
    return source
  }, [allHomeDecks, userSettings?.learning_deck_order, userSettings?.roadmap_deck_order])

  const sortedRoadmapDecks = displayDecks
  const sortedActiveDecks = displayDecks

  const { data: heatmapData } = useQuery<HeatmapDay[]>({
    queryKey: ['stats-heatmap'],
    queryFn: async () => {
      const res = await axios.get('/api/v1/deck/stats/heatmap')
      return res.data
    },
    staleTime: 5 * 60 * 1000,
    enabled: typeof window !== 'undefined' && window.innerWidth >= 768,
  })

  const { data: leaderboardData } = useQuery({
    queryKey: ['stats-leaderboard', timeFilter],
    queryFn: async () => {
      const res = await axios.get('/api/v1/stats/leaderboard', { params: { time_filter: timeFilter } })
      return res.data
    },
    staleTime: 60 * 1000,
    enabled: typeof window !== 'undefined' && window.innerWidth >= 768,
  })

  // Lock scroll on desktop
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 768) {
        document.body.style.overflow = 'hidden'
        document.body.style.height = '100vh'
        document.documentElement.style.overflow = 'hidden'
        document.documentElement.style.height = '100vh'
      } else {
        document.body.style.overflow = ''
        document.body.style.height = ''
        document.documentElement.style.overflow = ''
        document.documentElement.style.height = ''
      }
    }

    handleResize()
    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('resize', handleResize)
      document.body.style.overflow = ''
      document.body.style.height = ''
      document.documentElement.style.overflow = ''
      document.documentElement.style.height = ''
    }
  }, [])

  const handleOpenStudyModal = (deck: any, tab: 'flashcard' | 'practice') => {
    const id = deck.deck_id || deck.id
    const status = deck.status || {}
    const practiceSettings = deck.practice_settings || (status.disabled_modes ? { disabled_modes: status.disabled_modes } : undefined)
    const disabledModes = deck.disabled_modes || practiceSettings?.disabled_modes || status.disabled_modes || []
    const quizData = {
      ...deck,
      id: id,
      title: deck.title,
      questions_count: status.total_cards || deck.total_cards || deck.questions_count || 0,
      practice_settings: practiceSettings,
      disabled_modes: disabledModes
    }
    if (tab === 'practice') {
      setSelectedPracticeQuiz(quizData)
      setIsPracticeModalOpen(true)
    } else {
      setSelectedStudyQuiz(quizData)
      setIsStudyModalOpen(true)
    }
  }

  if (isLoading || !data) return (
    <div className="flex flex-col bg-[#f8fafc] min-h-[calc(100dvh-4.5rem)] md:h-full overflow-hidden">
      {/* Mobile Skeleton */}
      <div className="flex md:hidden flex-col h-full">
        <div className="bg-white border-b border-slate-200/70 px-3.5 pt-2.5 pb-2.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <div className="h-7 w-28 rounded-xl bg-slate-200/70 animate-pulse" />
            <div className="flex items-center gap-2">
              <div className="h-7 w-14 rounded-full bg-orange-100/80 animate-pulse" />
              <div className="h-8 w-8 rounded-full bg-slate-200/70 animate-pulse" />
            </div>
          </div>
          <div className="h-16 w-full rounded-2xl bg-slate-100 border border-slate-200/60 animate-pulse" />
          <div className="flex items-center justify-between pt-1">
            <div className="h-6 w-24 rounded-lg bg-slate-100 animate-pulse" />
            <div className="h-7 w-20 rounded-lg bg-slate-100 animate-pulse" />
          </div>
        </div>
        <div className="flex-1 p-3.5 flex flex-col gap-3">
          <div className="flex-1 max-h-[420px] rounded-3xl bg-white border border-slate-200/70 p-5 shadow-2xs flex flex-col justify-between animate-pulse">
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-2 flex-1">
                <div className="h-4 w-20 rounded-full bg-orange-100/80" />
                <div className="h-6 w-3/4 rounded-xl bg-slate-200/80" />
                <div className="h-3.5 w-1/2 rounded-lg bg-slate-100" />
              </div>
              <div className="w-12 h-12 rounded-2xl bg-slate-100 shrink-0" />
            </div>
            <div className="flex flex-col gap-2.5 my-4">
              <div className="h-3 w-full rounded-full bg-slate-100" />
              <div className="grid grid-cols-3 gap-2">
                <div className="h-14 rounded-2xl bg-slate-100" />
                <div className="h-14 rounded-2xl bg-slate-100" />
                <div className="h-14 rounded-2xl bg-slate-100" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="h-11 rounded-2xl bg-orange-200/70" />
              <div className="h-11 rounded-2xl bg-slate-100" />
            </div>
          </div>
        </div>
      </div>

      {/* Desktop Skeleton */}
      <div className="hidden md:grid md:grid-cols-12 w-full h-full px-5 py-4 gap-5 overflow-hidden">
        <div className="col-span-3 flex flex-col gap-4 animate-pulse">
          <div className="h-28 rounded-3xl bg-white border border-slate-200/70" />
          <div className="h-44 rounded-3xl bg-white border border-slate-200/70" />
          <div className="flex-1 rounded-3xl bg-white border border-slate-200/70" />
        </div>
        <div className="col-span-9 flex flex-col gap-4 animate-pulse">
          <div className="h-20 rounded-3xl bg-white border border-slate-200/70" />
          <div className="flex-1 rounded-3xl bg-white border border-slate-200/70" />
        </div>
      </div>
    </div>
  )

  return (
    <div className="flex flex-col bg-white md:bg-gradient-to-br md:from-[#f8fafc] md:via-[#f1f6fa] md:to-[#f8fafc] min-h-[calc(100vh-6rem)] relative overflow-x-hidden md:overflow-hidden md:min-h-0 md:h-full">

      {/* Soft blobs - desktop only */}
      <div className="hidden md:block absolute top-[20%] left-[-10%] w-[40vw] h-[40vw] rounded-full bg-indigo-200/10 blur-[130px] pointer-events-none" />
      <div className="hidden md:block absolute bottom-[20%] right-[-10%] w-[40vw] h-[40vw] rounded-full bg-pink-200/10 blur-[130px] pointer-events-none" />


      {/* DESKTOP 3-COLUMN ZERO-WINDOW-SCROLL LAYOUT */}
      <div className="hidden md:grid md:grid-cols-12 w-full h-full overflow-hidden px-4 xl:px-5 2xl:px-6 py-3 2xl:py-4 short:py-2 gap-4 2xl:gap-6">

        {/* COLUMN 1: Profile, Level/Streak/XP, Heatmap, Rich Leaderboard (Col 3 of 12) */}
        <aside className="col-span-3 h-full overflow-y-auto custom-scrollbar flex flex-col gap-2.5 pr-1 pb-4">
          {/* Sleek Compact Profile & XP Card */}
          <div className="bg-white border border-slate-200/75 rounded-2xl p-3.5 shadow-2xs flex flex-col gap-2.5 text-left flex-shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-orange-500 to-amber-500 flex items-center justify-center text-white font-black text-sm shadow-xs shrink-0">
                  {(data.user?.username || 'U').slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <span className="text-[9.5px] font-semibold text-slate-400 block leading-none">Welcome back</span>
                  <h2 className="text-[13.5px] font-bold text-slate-900 leading-tight mt-0.5 truncate">
                    {data.user?.username}
                  </h2>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-orange-600 bg-orange-50 px-2 py-1 rounded-lg border border-orange-200/70 tabular-nums">
                  <Flame className="w-3 h-3 fill-orange-500 text-orange-500" />
                  {data.gamify?.streak || 0}d
                </span>
                <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded-lg border border-indigo-200/70 tabular-nums">
                  Lv {data.gamify?.level || 1}
                </span>
              </div>
            </div>

            {/* Compact XP progress bar */}
            <div>
              <div className="flex justify-between text-[9.5px] font-semibold text-slate-400 mb-1 tabular-nums">
                <span>{(data.gamify?.xp || 0).toLocaleString()} XP</span>
                <span>Next lv: {((data.gamify?.level || 1) * 1000).toLocaleString()} XP</span>
              </div>
              <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-orange-500 via-amber-500 to-indigo-500 rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(100, ((data.gamify?.xp || 0) % 1000) / 10)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Action Button: Global Focus Review (Daily Focus Queue) */}
          <button
            type="button"
            onClick={() => navigate('/flashcard/global-focus/play?mode=fsrs&order=random')}
            className="w-full flex items-center justify-between px-3.5 py-2.5 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white rounded-2xl transition-all cursor-pointer group shadow-xs active:scale-[0.99] shrink-0"
            title="Global focus review: all due FSRS cards combined across decks"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-xl bg-white/20 text-white flex items-center justify-center shrink-0">
                <Zap className="w-3.5 h-3.5 fill-current" />
              </div>
              <div className="text-left min-w-0">
                <span className="text-xs font-bold block leading-tight truncate">Global Focus Review</span>
                <span className="text-[10px] font-medium text-orange-50">
                  {globalFocus ? (globalFocus.total_due > 0 ? `${globalFocus.total_due} FSRS cards due` : 'All completed today') : 'Daily Focus Queue'}
                </span>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-white/90 group-hover:translate-x-0.5 transition-transform shrink-0" />
          </button>

          {/* Rich Leaderboard */}
          {leaderboardData && (
            <LeaderboardWidget data={leaderboardData} activeFilter={timeFilter} onFilterChange={setTimeFilter} />
          )}

          {/* Heatmap (Study History) */}
          {heatmapData && heatmapData.length > 0 && <MiniHeatmap data={heatmapData} />}
        </aside>

        {/* DESKTOP CONTENT COLUMNS (Col 5 + Col 4) */}
        {/* COLUMN 2: Roadmap Hub (Center Stage - Col 5 of 12) */}
        <section className="col-span-5 h-full overflow-hidden flex flex-col">
          {renderAnnouncementBanner()}
          {/* Daily Activity Summary HUD */}
          <div className="p-2 pb-0 shrink-0">
            <DashboardDailyActivityHUD
              onOpenDrawer={() => setIsDailyDrawerOpen(true)}
              navigate={navigate}
              globalFocus={globalFocus}
            />
          </div>
          <DashboardRoadmapSection
            roadmapDecks={sortedRoadmapDecks}
            selectedRoadmapIdx={selectedRoadmapIdx}
            onSelectRoadmapIdx={setSelectedRoadmapIdx}
            onOpenStudyModal={handleOpenStudyModal}
            navigate={navigate}
            isDesktop={true}
            displayMode={userSettings?.roadmap_display_mode || 'carousel'}
            onOpenCustomize={() => setIsCustomizeModalOpen(true)}
          />
        </section>

        {/* COLUMN 3: Quick Decks Hub (Col 4 of 12) */}
        <section className="col-span-4 h-full overflow-hidden flex flex-col">
          <DashboardQuickDecksWidget
            todayReview={todayReview}
            activeDecks={sortedActiveDecks}
            allDecksCount={activeDecks?.length || 0}
            onOpenStudyModal={handleOpenStudyModal}
            navigate={navigate}
            displayMode={userSettings?.learning_display_mode || 'shortcuts'}
            onOpenCustomize={() => setIsCustomizeModalOpen(true)}
            selectedDeckId={sortedRoadmapDecks[selectedRoadmapIdx]?.deck_id ?? sortedRoadmapDecks[selectedRoadmapIdx]?.id ?? null}
            onSelectDeck={(deckId) => {
              const idx = sortedRoadmapDecks.findIndex((d: any) => String(d.deck_id ?? d.id) === String(deckId))
              if (idx !== -1) {
                setSelectedRoadmapIdx(idx)
              }
            }}
          />
        </section>
      </div>

      {/* MOBILE FEED — Exact Mockup Design with Unified Header & Flame Logo */}
      <div 
        className="md:hidden flex flex-col bg-[#f8fafc] fixed inset-0 top-0 bottom-[calc(56px+env(safe-area-inset-bottom))] z-[100] overflow-hidden select-none font-sans"
        onTouchStart={(e) => {
          (window as unknown as Record<string, number | undefined>)._touchStartX = e.touches[0].clientX;
          (window as unknown as Record<string, number | undefined>)._touchStartY = e.touches[0].clientY;
        }}
        onTouchEnd={(e) => {
          const startX = (window as unknown as Record<string, number | undefined>)._touchStartX;
          const startY = (window as unknown as Record<string, number | undefined>)._touchStartY;
          if (startX === undefined || startY === undefined) return;
          const endX = e.changedTouches[0].clientX;
          const endY = e.changedTouches[0].clientY;
          const diffX = endX - startX;
          const diffY = endY - startY;

          // Pull to refresh detection
          if (diffY > 120 && Math.abs(diffX) < 50) {
            if (navigator.vibrate) navigator.vibrate(20);
            queryClient.invalidateQueries();
            return;
          }

          // Horizontal Swipe detection (Swipe left: Spotlight -> Grid, Swipe right: Grid -> Spotlight)
          if (Math.abs(diffX) > 40 && Math.abs(diffX) > Math.abs(diffY) * 1.2) {
            if (diffX < -40) {
              if (homeViewMode === 'spotlight') {
                handleSetHomeViewMode('grid')
              }
            } else if (diffX > 40) {
              if (homeViewMode === 'grid') {
                handleSetHomeViewMode('spotlight')
              }
            }
          }
        }}
      >
        {/* UNIFIED TOP APP HEADER */}
        <div className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-b border-slate-200/70 dark:border-slate-800 flex flex-col flex-shrink-0 z-30 shadow-2xs">
          {/* Top Bar: Brand Logo + Purposeful Utility Cluster */}
          <div className="flex items-center justify-between px-3.5 pt-2 pb-1.5 w-full max-w-[1700px] mx-auto">
            <Link to="/" aria-label="Vocaburn home" className="active:scale-95 transition-transform flex items-center">
              <VocaburnLogo height="md" />
            </Link>
            
            <div className="flex items-center gap-2">
              {/* Quick Global Focus Pill when cards are due */}
              {globalFocus && globalFocus.total_due > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (navigator.vibrate) navigator.vibrate(8)
                    navigate('/flashcard/global-focus/play?mode=fsrs&order=random')
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-200/80 text-amber-700 rounded-full text-[11px] font-black shadow-2xs active:scale-95 transition-all cursor-pointer"
                  title="Global Focus Review"
                >
                  <Zap className="w-3 h-3 text-amber-500 fill-amber-500" />
                  <span className="tabular-nums">{globalFocus.total_due} due</span>
                </button>
              )}

              {/* Streak Badge (Opens Today's Activity Report) */}
              <button 
                type="button"
                onClick={() => {
                  if (navigator.vibrate) navigator.vibrate(8)
                  setIsDailyDrawerOpen(true)
                }}
                className="flex items-center gap-1 px-2.5 py-1 bg-orange-500 hover:bg-orange-600 text-white rounded-full text-xs font-bold active:scale-95 transition-all cursor-pointer tabular-nums"
                title="Daily Streak & Activity"
              >
                <Flame className="w-3 h-3 fill-white text-white" />
                {data?.gamify?.streak || 0}d
              </button>

              <Link 
                to="/profile" 
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200/70 border border-slate-200/70 flex items-center justify-center text-slate-700 active:scale-95 transition-all shadow-2xs"
                title="Profile"
                aria-label="Profile"
              >
                <User className="w-4 h-4" />
              </Link>
            </div>
          </div>

          {/* Daily Activity Summary HUD */}
          <div className="px-3 pb-2 pt-0.5 w-full max-w-[1700px] mx-auto">
            <DashboardDailyActivityHUD
              onOpenDrawer={() => setIsDailyDrawerOpen(true)}
              navigate={navigate}
              globalFocus={globalFocus}
              compact
            />
          </div>

          {/* ═══════════ UNIFIED LEARNING DECKS SUBHEADER ═══════════ */}
          <div className="bg-white border-t border-slate-100/90 px-3.5 flex items-center justify-between w-full select-none flex-shrink-0 h-10">
            {/* Title & Carousel Paging in Spotlight mode */}
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-lg bg-slate-100 border border-slate-200/70 text-orange-500 flex items-center justify-center shrink-0">
                <BookOpen className="w-3.5 h-3.5 stroke-[2.2]" />
              </div>
              <span className="text-xs font-bold text-slate-900 tracking-tight">Decks</span>

              {homeViewMode === 'spotlight' && displayDecks.length > 0 ? (
                <div className="flex items-center bg-slate-100/90 px-1.5 py-0.5 rounded-full border border-slate-200/90 gap-1 ml-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedRoadmapIdx(prev => Math.max(0, prev - 1))}
                    disabled={selectedRoadmapIdx === 0}
                    className={cn(
                      "w-4.5 h-4.5 rounded-full flex items-center justify-center transition-all",
                      selectedRoadmapIdx === 0 ? "text-slate-300 cursor-not-allowed" : "text-slate-700 hover:bg-white cursor-pointer active:scale-90"
                    )}
                    aria-label="Previous deck"
                    title="Previous deck"
                  >
                    <ChevronLeft className="w-3 h-3 stroke-[2.5]" />
                  </button>
                  <span className="text-[10.5px] font-black text-slate-800 px-0.5 tabular-nums">
                    {selectedRoadmapIdx + 1}/{displayDecks.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedRoadmapIdx(prev => Math.min(displayDecks.length - 1, prev + 1))}
                    disabled={selectedRoadmapIdx >= displayDecks.length - 1}
                    className={cn(
                      "w-4.5 h-4.5 rounded-full flex items-center justify-center transition-all",
                      selectedRoadmapIdx >= displayDecks.length - 1 ? "text-slate-300 cursor-not-allowed" : "text-slate-700 hover:bg-white cursor-pointer active:scale-90"
                    )}
                    aria-label="Next deck"
                    title="Next deck"
                  >
                    <ChevronRight className="w-3 h-3 stroke-[2.5]" />
                  </button>
                </div>
              ) : (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-50 text-orange-600 border border-orange-200/60 tabular-nums">
                  {displayDecks.length} active
                </span>
              )}
            </div>

            {/* View Switcher + Manage Button (Icon-only) */}
            <div className="flex items-center gap-1.5">
              <div className="flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200/70 gap-0.5">
                <button
                  type="button"
                  onClick={() => handleSetHomeViewMode('spotlight')}
                  className={cn(
                    "w-7 h-6 rounded-md flex items-center justify-center transition-all cursor-pointer",
                    homeViewMode === 'spotlight' ? "bg-white text-orange-600 shadow-2xs" : "text-slate-400 hover:text-slate-700"
                  )}
                  aria-label="Spotlight View"
                  title="Spotlight View"
                >
                  <Layers className="w-3.5 h-3.5 stroke-[2.3]" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSetHomeViewMode('grid')}
                  className={cn(
                    "w-7 h-6 rounded-md flex items-center justify-center transition-all cursor-pointer",
                    homeViewMode === 'grid' ? "bg-white text-orange-600 shadow-2xs" : "text-slate-400 hover:text-slate-700"
                  )}
                  aria-label="Grid View"
                  title="Grid View"
                >
                  <LayoutGrid className="w-3.5 h-3.5 stroke-[2.3]" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (navigator.vibrate) navigator.vibrate(6)
                  setIsCustomizeModalOpen(true)
                }}
                className="w-7 h-7 rounded-lg bg-slate-50 hover:bg-orange-50 text-slate-600 hover:text-orange-600 border border-slate-200 flex items-center justify-center transition-all cursor-pointer active:scale-95 shadow-2xs"
                aria-label="Manage active decks & reorder"
                title="Manage active decks & reorder"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 stroke-[2.2]" />
              </button>
            </div>
          </div>
        </div>

        {/* MOBILE MAIN CONTENT */}
        <div className="flex-1 bg-[#f8fafc] overflow-hidden relative flex flex-col min-h-0">
          {renderAnnouncementBanner()}

          {homeViewMode === 'spotlight' ? (
            <DashboardRoadmapSection
              roadmapDecks={displayDecks}
              selectedRoadmapIdx={selectedRoadmapIdx}
              onSelectRoadmapIdx={setSelectedRoadmapIdx}
              onOpenStudyModal={handleOpenStudyModal}
              navigate={navigate}
              isDesktop={false}
              displayMode={userSettings?.roadmap_display_mode || 'carousel'}
              onOpenCustomize={() => setIsCustomizeModalOpen(true)}
            />
          ) : (
            <div className="flex-1 overflow-hidden p-2.5 sm:p-3 flex flex-col min-h-0">
              <DashboardQuickDecksWidget
                todayReview={todayReview}
                activeDecks={displayDecks}
                allDecksCount={activeDecks?.length || 0}
                onOpenStudyModal={handleOpenStudyModal}
                navigate={navigate}
                displayMode={userSettings?.learning_display_mode || 'shortcuts'}
                onOpenCustomize={() => setIsCustomizeModalOpen(true)}
              />
            </div>
          )}
        </div>

      </div>
      {/* MODALS */}
      <AnimatePresence>
        {isPracticeModalOpen && (
        <Suspense fallback={null}>
        <PracticeModeModal
          isOpen={isPracticeModalOpen}
          onClose={() => setIsPracticeModalOpen(false)}
          selectedPracticeQuiz={selectedPracticeQuiz}
          onSelectMode={(mode, options) => {
            setIsPracticeModalOpen(false)
            const order = options?.order || (userSettings.random_enabled ? 'random' : 'sequential')
            const scope = options?.filter || (userSettings.practice_range || 'all')
            const queryParams = new URLSearchParams()
            if (order) queryParams.set('order', order)
            if (scope && scope !== 'all') {
              queryParams.set('scope', scope)
              queryParams.set('filter', scope)
            }
            const qStr = queryParams.toString() ? `?${queryParams.toString()}` : ''
            navigate(`/practice/${selectedPracticeQuiz.id}/${mode}${qStr}`)
          }}
        />
        </Suspense>
        )}

        {isStudyModalOpen && (
        <Suspense fallback={null}>
        <StudyModeModal
          isOpen={isStudyModalOpen}
          onClose={() => setIsStudyModalOpen(false)}
          deck={selectedStudyQuiz}
        />
        </Suspense>
        )}

        {isCustomizeModalOpen && (
        <Suspense fallback={null}>
        <HomeCustomizeModal
          isOpen={isCustomizeModalOpen}
          onClose={() => setIsCustomizeModalOpen(false)}
          roadmapDecks={roadmapDecks || []}
          activeDecks={activeDecks || []}
        />
        </Suspense>
        )}

        {isDailyDrawerOpen && (
        <Suspense fallback={null}>
        <DashboardDailyDrawer
          isOpen={isDailyDrawerOpen}
          onClose={() => setIsDailyDrawerOpen(false)}
          navigate={navigate}
          onSwitchTab={(tab) => {
            setHomeViewMode(tab === 'learning' ? 'grid' : 'spotlight')
            setIsDailyDrawerOpen(false)
          }}
        />
        </Suspense>
        )}

      </AnimatePresence>
    </div>
  )
}
