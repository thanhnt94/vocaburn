import React, { useState, useMemo, useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { 
  Search, Plus, ChevronRight, ChevronLeft, Archive, 
  RotateCcw, Trophy, X,
  Play, Sparkles, Layers, Eye, Home, Check,
  Compass, ChevronDown, BookOpen, Folder as FolderIcon, FolderPlus,
  Edit3, Trash2,   Zap, Target, Flame, Globe, GraduationCap, Star, Award, Bookmark, ArrowUpDown, Crown, Link2
} from 'lucide-react'
import { useAppStore } from '@/store/useAppStore'
import { cn } from '@/lib/utils'
import { motion, AnimatePresence } from 'framer-motion'
import axios from 'axios'
import { 
  FlashcardModeModal as DeckStudyModal, 
  PracticeModeModal,
  DeckCreateModal,
  FolderModal,
  FolderDetailModal,
  type FolderData
} from '@/components/deck'
import { MergeDecksModal } from '@/components/deck/modals/MergeDecksModal'
import { resolveMediaUrl } from '@/components/common/MediaUrlInput'
import { PageLoadingScreen } from '@/components/common/PageLoadingScreen'
import { toast } from '@/lib/toast'

export interface Quiz {
  id: number
  title: string
  description?: string
  cover_image: string | null
  questions_count: number
  cards_count?: number
  tags: string[]
  creator_id?: number
  creator_name?: string
  is_creator?: boolean
  is_public?: boolean
  owner_id?: number
  has_roadmap?: boolean
  learned_count?: number
  mastered_count?: number
  progress_percent?: number
  created_at?: string | null
  last_studied_at?: string | null
  practice_settings?: any
  default_mode?: string
  deck_type?: 'standard' | 'master' | 'slave'
  master_deck_id?: number | null
  master_title?: string | null
  slave_count?: number
  slave_mode?: 'static' | 'dynamic' | null
  slave_filter_json?: Record<string, any> | null
}

interface DashboardData {
  user: { id: number, username: string, email: string, role?: string }
  my_quizzes: Quiz[]
  archived_quizzes: Quiz[]
  discover_quizzes: Quiz[]
  gamify: { level: number, xp: number, streak: number }
  stats_summary: { avg_accuracy: number, total_time_hours: number, total_questions: number }
}

export type DecksTab = 'my' | 'folders' | 'discover' | 'archived'
export type StatusFilter = 'all' | 'learning' | 'unlearned' | 'mastered'

export interface DeckTheme {
  icon: React.ComponentType<{ className?: string }>
  gradient: string
  iconColor: string
  bgLight: string
  accentColor: string
}

export const DECK_THEMES: DeckTheme[] = [
  { icon: BookOpen, gradient: 'bg-orange-50 border border-orange-200/70', iconColor: 'text-orange-600', bgLight: 'bg-orange-50', accentColor: '#F97316' },
  { icon: Zap, gradient: 'bg-indigo-50 border border-indigo-200/70', iconColor: 'text-indigo-600', bgLight: 'bg-indigo-50', accentColor: '#6366F1' },
  { icon: Sparkles, gradient: 'bg-rose-50 border border-rose-200/70', iconColor: 'text-rose-600', bgLight: 'bg-rose-50', accentColor: '#EC4899' },
  { icon: Target, gradient: 'bg-emerald-50 border border-emerald-200/70', iconColor: 'text-emerald-600', bgLight: 'bg-emerald-50', accentColor: '#10B981' },
  { icon: Flame, gradient: 'bg-amber-50 border border-amber-200/70', iconColor: 'text-amber-600', bgLight: 'bg-amber-50', accentColor: '#F59E0B' },
  { icon: Compass, gradient: 'bg-sky-50 border border-sky-200/70', iconColor: 'text-sky-600', bgLight: 'bg-sky-50', accentColor: '#0284C7' },
  { icon: Trophy, gradient: 'bg-violet-50 border border-violet-200/70', iconColor: 'text-violet-600', bgLight: 'bg-violet-50', accentColor: '#7C3AED' },
  { icon: Globe, gradient: 'bg-blue-50 border border-blue-200/70', iconColor: 'text-blue-600', bgLight: 'bg-blue-50', accentColor: '#2563EB' },
  { icon: GraduationCap, gradient: 'bg-purple-50 border border-purple-200/70', iconColor: 'text-purple-600', bgLight: 'bg-purple-50', accentColor: '#8B5CF6' },
  { icon: Star, gradient: 'bg-yellow-50 border border-yellow-200/70', iconColor: 'text-yellow-600', bgLight: 'bg-yellow-50', accentColor: '#CA8A04' },
  { icon: Award, gradient: 'bg-teal-50 border border-teal-200/70', iconColor: 'text-teal-600', bgLight: 'bg-teal-50', accentColor: '#0D9488' },
  { icon: Bookmark, gradient: 'bg-pink-50 border border-pink-200/70', iconColor: 'text-pink-600', bgLight: 'bg-pink-50', accentColor: '#DB2777' }
]

export function getDeckTheme(quiz: { id: number; title?: string }): DeckTheme {
  const idNum = Math.abs(quiz.id || 0)
  const titleSum = (quiz.title || '').split('').reduce((acc, char) => acc + char.charCodeAt(0), 0)
  const index = (idNum * 17 + titleSum) % DECK_THEMES.length
  return DECK_THEMES[index]
}

export default function DecksPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab') as DecksTab
  const activeTab: DecksTab = ['my', 'discover', 'archived'].includes(tabParam) ? tabParam : 'my'

  const [searchQuery, setSearchQuery] = useState('')
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [activeTag, setActiveTag] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [hierarchyFilter, setHierarchyFilter] = useState<'all' | 'master' | 'slave'>('all')
  const [isMergeMode, setIsMergeMode] = useState(false)
  const [mergeSelectedIds, setMergeSelectedIds] = useState<number[]>([])
  const [isMergeModalOpen, setIsMergeModalOpen] = useState(false)
  const [sortMode, setSortMode] = useState<'recent' | 'progress' | 'name'>('recent')
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false)
  
  // Selection State (Master-Detail matching Home Learning)
  const [selectedDeckId, setSelectedDeckId] = useState<number | null>(null)

  // Folder states
  const [activeFolderId, setActiveFolderId] = useState<number | null>(null)
  const [isFolderModalOpen, setIsFolderModalOpen] = useState(false)
  const [editingFolder, setEditingFolder] = useState<FolderData | null>(null)
  const [isFolderDetailOpen, setIsFolderDetailOpen] = useState(false)
  const [folderForDetail, setFolderForDetail] = useState<FolderData | null>(null)

  // Modals State
  const [selectedStudyQuiz, setSelectedStudyQuiz] = useState<Quiz | null>(null)
  const [isStudyModalOpen, setIsStudyModalOpen] = useState(false)
  const [isPracticeModalOpen, setIsPracticeModalOpen] = useState(false)
  const [studyModalTab, setStudyModalTab] = useState<'flashcard' | 'practice'>('flashcard')

  // Filter tag row & in-app confirmation modals
  const [isTagRowOpen, setIsTagRowOpen] = useState(false)
  const [folderToDelete, setFolderToDelete] = useState<FolderData | null>(null)

  // Track broken cover_image URLs so we gracefully fall back to the themed icon
  const [failedCoverIds, setFailedCoverIds] = useState<Record<number, boolean>>({})

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1)
  const itemsPerPage = 24

  const { setUser, setGamify, userSettings, updateUserSettings } = useAppStore()
  const [isTogglingHome, setIsTogglingHome] = useState(false)

  const { data: publicDashConfig } = useQuery({
    queryKey: ['publicDashboardConfig'],
    queryFn: async () => {
      const res = await axios.get('/api/v1/admin/dashboard-config/public')
      return res.data?.config || null
    },
    staleTime: 5 * 60 * 1000,
  })
  const featuredDeckIds: number[] = useMemo(() => {
    const raw = publicDashConfig?.featured_deck_ids
    return Array.isArray(raw) ? raw.map(Number).filter((n: number) => n > 0) : []
  }, [publicDashConfig?.featured_deck_ids])

  const learningDeckOrder: number[] = useMemo(() => {
    const raw = userSettings?.learning_deck_order
    return Array.isArray(raw) ? raw.map((x: any) => Number(x)).filter((n: number) => !Number.isNaN(n)) : []
  }, [userSettings?.learning_deck_order])

  const handleTogglePinHome = async (deckId: number) => {
    if (!deckId || isTogglingHome || !updateUserSettings) return
    setIsTogglingHome(true)
    const isPinned = learningDeckOrder.includes(deckId)
    try {
      const nextOrder = isPinned
        ? learningDeckOrder.filter((x) => x !== deckId)
        : [deckId, ...learningDeckOrder.filter((x) => x !== deckId)]
      await updateUserSettings({
        learning_deck_order: nextOrder,
        roadmap_deck_order: nextOrder,
      })
      if (navigator.vibrate) navigator.vibrate(8)
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      toast.success(isPinned ? 'Removed from Home' : 'Pinned to Home!')
    } catch {
      toast.error('Failed to update Home')
    } finally {
      setIsTogglingHome(false)
    }
  }
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const { data, isLoading, error } = useQuery<DashboardData>({
    queryKey: ['dashboard'],
    queryFn: async () => {
      const res = await axios.get('/api/v1/dashboard/data')
      if (res.data.user) setUser(res.data.user)
      if (res.data.gamify) setGamify(res.data.gamify)
      return res.data
    },
    staleTime: 30 * 1000,
  })

  const { data: folders = [], refetch: refetchFolders } = useQuery<FolderData[]>({
    queryKey: ['deck_folders'],
    queryFn: async () => {
      const res = await axios.get('/api/v1/folders')
      return res.data || []
    },
    staleTime: 30 * 1000
  })

  const activeFolder = useMemo(() => {
    return folders.find(f => f.id === activeFolderId) || null
  }, [folders, activeFolderId])

  const filteredFolders = useMemo(() => {
    if (!folders) return []
    if (!searchQuery.trim()) return folders
    const q = searchQuery.toLowerCase()
    return folders.filter(f => f.title.toLowerCase().includes(q) || (f.description && f.description.toLowerCase().includes(q)))
  }, [folders, searchQuery])

  const setActiveTab = (tab: DecksTab) => {
    setSearchParams({ tab }, { replace: true })
    setCurrentPage(1)
    if (tab !== 'my' && tab !== 'folders') {
      setActiveFolderId(null)
    }
  }

  // Touch swipe handling for horizontal tab switching between Decks, Folders, Discover, Archived
  const touchStartX = useRef<number | null>(null)
  const touchStartY = useRef<number | null>(null)

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX
    touchStartY.current = e.touches[0].clientY
  }

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || touchStartY.current === null) return
    const diffX = touchStartX.current - e.changedTouches[0].clientX
    const diffY = touchStartY.current - e.changedTouches[0].clientY

    // Swipe left/right with minimum distance (45px) and horizontal dominance (1.4x)
    if (Math.abs(diffX) > 45 && Math.abs(diffX) > Math.abs(diffY) * 1.4) {
      const tabOrder: DecksTab[] = ['my', 'folders', 'discover', 'archived']
      const currentIndex = tabOrder.indexOf(activeTab)
      if (diffX > 0 && currentIndex < tabOrder.length - 1) {
        // Swiped left -> Next tab
        if (navigator.vibrate) navigator.vibrate(8)
        setActiveTab(tabOrder[currentIndex + 1])
      } else if (diffX < 0 && currentIndex > 0) {
        // Swiped right -> Previous tab
        if (navigator.vibrate) navigator.vibrate(8)
        setActiveTab(tabOrder[currentIndex - 1])
      }
    }
    touchStartX.current = null
    touchStartY.current = null
  }

  const deleteFolderMutation = useMutation({
    mutationFn: (folderId: number) => axios.delete(`/api/v1/folders/${folderId}`),
    onSuccess: () => {
      refetchFolders()
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['deck_folders'] })
      if (activeFolderId) setActiveFolderId(null)
    }
  })

  useEffect(() => {
    setCurrentPage(1)
  }, [activeTab, searchQuery, activeTag, statusFilter, activeFolderId])

  const archiveMutation = useMutation({
    mutationFn: (quizId: number) => axios.post(`/api/v1/deck/${quizId}/archive`),
    onSuccess: (res, quizId) => {
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      if (selectedDeckId === quizId) {
        setSelectedDeckId(null)
      }
      const movedTo = res?.data?.moved_to
      if (movedTo === 'discover') {
        toast.success('Removed from My Decks')
      } else if (movedTo === 'archive') {
        toast.success('Moved to Archive (progress kept)')
      } else {
        toast.success('Added to My Decks!')
      }
    },
    onError: () => {
      toast.error('Action failed')
    }
  })

  const enrollMutation = useMutation({
    mutationFn: (quizId: number) => axios.post(`/api/v1/deck/${quizId}/enroll`),
    onSuccess: (_res, quizId) => {
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      if (selectedDeckId === quizId) {
        setSelectedDeckId(null)
      }
      toast.success('Added to My Decks!')
    },
    onError: () => {
      toast.error('Failed to add deck')
    }
  })

  const allAvailableTags = useMemo(() => {
    const tags = new Set<string>()
    const allQuizzes = data ? [...(data.my_quizzes || []), ...(data.archived_quizzes || []), ...(data.discover_quizzes || [])] : []
    allQuizzes.forEach(q => q.tags?.forEach(t => tags.add(t)))
    const list = Array.from(tags)
    if (list.length === 0) {
      return ['JLPT', 'N2', 'N3', 'IELTS', 'TOEIC', 'Vocabulary']
    }
    return list.sort()
  }, [data])

  const filteredData = useMemo(() => {
    if (!data) return []
    if (activeTab === 'folders') return []
    const quizzes = (data[`${activeTab}_quizzes` as keyof DashboardData] || []) as Quiz[]
    const list = quizzes.filter(q => {
      const matchesSearch = q.title.toLowerCase().includes(searchQuery.toLowerCase()) || 
                            (q.creator_name && q.creator_name.toLowerCase().includes(searchQuery.toLowerCase()))
      const matchesTag = !activeTag || q.tags?.includes(activeTag)

      const learned = q.learned_count || 0
      const total = q.questions_count || 1
      const pct = q.progress_percent ?? Math.round((learned / total) * 100)

      let matchesStatus = true
      if (statusFilter === 'learning') {
        matchesStatus = learned > 0 && pct < 100
      } else if (statusFilter === 'unlearned') {
        matchesStatus = learned === 0
      } else if (statusFilter === 'mastered') {
        matchesStatus = pct === 100 || (q.mastered_count || 0) > 0
      }

      let matchesFolder = true
      if (activeFolderId && activeTab === 'my') {
        const curFolder = folders.find(f => f.id === activeFolderId)
        if (curFolder) {
          matchesFolder = curFolder.deck_ids.includes(q.id)
        }
      }

      let matchesHierarchy = true
      if (activeTab === 'my' && hierarchyFilter !== 'all') {
        if (hierarchyFilter === 'master') {
          matchesHierarchy = q.deck_type === 'master' || (q.slave_count ?? 0) > 0
        } else if (hierarchyFilter === 'slave') {
          matchesHierarchy = q.deck_type === 'slave'
        }
      }

      return matchesSearch && matchesTag && matchesStatus && matchesFolder && matchesHierarchy
    })

    // Sort based on selected sortMode (prioritize Featured decks on Discover tab)
    return list.sort((a, b) => {
      if (activeTab === 'discover' && featuredDeckIds.length > 0) {
        const idxA = featuredDeckIds.indexOf(Number(a.id))
        const idxB = featuredDeckIds.indexOf(Number(b.id))
        const featA = idxA !== -1
        const featB = idxB !== -1
        if (featA !== featB) return featA ? -1 : 1
        if (featA && featB && idxA !== idxB) return idxA - idxB
      }
      if (sortMode === 'name') {
        return (a.title || '').localeCompare(b.title || '')
      }
      if (sortMode === 'progress') {
        const pctA = a.progress_percent ?? Math.round(((a.learned_count || 0) / Math.max(1, a.questions_count || 1)) * 100)
        const pctB = b.progress_percent ?? Math.round(((b.learned_count || 0) / Math.max(1, b.questions_count || 1)) * 100)
        if (pctA !== pctB) return pctB - pctA
      }
      const timeA = a.last_studied_at ? new Date(a.last_studied_at).getTime() : 0
      const timeB = b.last_studied_at ? new Date(b.last_studied_at).getTime() : 0
      if (timeA !== timeB) {
        return timeB - timeA
      }
      const createdA = a.created_at ? new Date(a.created_at).getTime() : 0
      const createdB = b.created_at ? new Date(b.created_at).getTime() : 0
      if (createdA !== createdB) {
        return createdB - createdA
      }
      return b.id - a.id
    })
  }, [data, activeTab, searchQuery, activeTag, statusFilter, hierarchyFilter, activeFolderId, folders, sortMode, featuredDeckIds])

  const totalPages = useMemo(() => {
    return Math.max(1, Math.ceil(filteredData.length / itemsPerPage))
  }, [filteredData])

  const paginatedData = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage
    return filteredData.slice(start, start + itemsPerPage)
  }, [filteredData, currentPage, itemsPerPage])

  // Auto-sync selectedDeckId with currently visible paginated data
  useEffect(() => {
    if (paginatedData.length > 0) {
      if (!selectedDeckId || !paginatedData.some(q => q.id === selectedDeckId)) {
        const first = paginatedData[0]
        setSelectedDeckId(first.id)
      }
    } else {
      setSelectedDeckId(null)
    }
  }, [paginatedData, selectedDeckId])

  const selectedDeck = useMemo(() => {
    return paginatedData.find(q => q.id === selectedDeckId) || paginatedData[0] || null
  }, [paginatedData, selectedDeckId])

  const isSelectedDeckPracticeDisabled = useMemo(() => {
    if (!selectedDeck) return false
    const d = selectedDeck as any
    if (d.practice_disabled || d.has_practice_setup === false) return true

    const ps = selectedDeck.practice_settings || {}
    const disabled = (ps.disabled_modes || []) as string[]
    if (disabled.includes('practice') || disabled.includes('all_practice')) return true

    // Check if any active pairs exist in practice settings
    const mcqPairs = ps.mcq?.active_pairs || ps.active_pairs || []
    const typingPairs = ps.typing?.active_pairs || []
    const listeningPairs = ps.listening?.active_pairs || []
    const hasAnyPairs = (Array.isArray(mcqPairs) && mcqPairs.length > 0) ||
                        (Array.isArray(typingPairs) && typingPairs.length > 0) ||
                        (Array.isArray(listeningPairs) && listeningPairs.length > 0)

    if (!hasAnyPairs) return true

    return (
      ['mcq', 'typing', 'listening_mcq', 'listening_typing'].every((m: string) => disabled.includes(m)) ||
      (['mcq', 'typing'].every((m: string) => disabled.includes(m)))
    )
  }, [selectedDeck])

  const tabsConfig: { id: DecksTab; label: string; count: number; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'my', label: 'My Decks', count: data?.my_quizzes?.length || 0, icon: Layers },
    { id: 'discover', label: 'Discover', count: data?.discover_quizzes?.length || 0, icon: Compass },
    { id: 'archived', label: 'Archived', count: data?.archived_quizzes?.length || 0, icon: Archive },
  ]

  const handleStudyTrigger = (quiz: Quiz, tab: 'flashcard' | 'practice') => {
    setSelectedStudyQuiz(quiz)
    if (tab === 'practice') {
      setIsPracticeModalOpen(true)
    } else {
      setIsStudyModalOpen(true)
    }
  }

  const handleLaunchDefaultStudy = (quiz: Quiz) => {
    const defMode = quiz.practice_settings?.study_defaults?.learning_mode || quiz.default_mode || 'fsrs'
    if (defMode === 'mcq') navigate(`/practice/${quiz.id}/mcq`)
    else if (defMode === 'typing') navigate(`/practice/${quiz.id}/typing`)
    else if (defMode === 'listening') navigate(`/practice/${quiz.id}/listening`)
    else if (defMode === 'hybrid') navigate(`/hybrid/${quiz.id}/play`)
    else if (defMode === 'skim' || defMode === 'speed_skim') navigate(`/flashcard/${quiz.id}/play?mode=skim`)
    else if (defMode === 'review') navigate(`/flashcard/${quiz.id}/play?mode=review`)
    else if (defMode === 'new') navigate(`/flashcard/${quiz.id}/play?mode=new`)
    else navigate(`/flashcard/${quiz.id}/play?mode=fsrs`)
  }

  const formatDate = (dateStr?: string | null) => {
    if (!dateStr) return null
    try {
      const d = new Date(dateStr)
      if (isNaN(d.getTime())) return null
      return d.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' })
    } catch {
      return null
    }
  }

  if (error || (data && (data as any).error)) {
    window.location.href = '/login'
    return null
  }

  if (isLoading || !data) return (
    <PageLoadingScreen
      badge="LIBRARY"
      title="Loading your decks..."
      subtitle="Fetching cards, progress & due counts"
      icon={<Layers className="w-7 h-7 text-white animate-pulse" />}
      variant="auto"
    />
  )

  return (
    <div className="fixed inset-0 top-0 bottom-[calc(56px+env(safe-area-inset-bottom))] md:relative md:inset-auto md:top-auto md:bottom-auto md:h-full md:min-h-0 md:w-full flex flex-col bg-[#F8FAFC] dark:bg-[#0b0f19] overflow-hidden text-left select-none">
      {/* ═══════════ TOP UNIFIED HEADER (BRAND + TABS + FILTERS) ═══════════ */}
      <div className="shrink-0 z-30 bg-white/95 dark:bg-slate-900/95 md:bg-[#F8FAFC]/95 md:dark:bg-[#0b0f19]/95 md:backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800 shadow-2xs md:shadow-none">
        <div className="w-full max-w-[1700px] 2xl:max-w-[1900px] mx-auto px-3.5 sm:px-6 lg:px-8 xl:px-10">
          {/* Row 1 Mobile Inline Search (Apple-style instant inline search) */}
          {isSearchOpen && (
            <div className="flex md:hidden items-center gap-2 w-full pt-2 pb-1.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-orange-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  autoFocus
                  type="text"
                  placeholder="Search decks by title, tags..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-8.5 pr-8 py-1.5 rounded-xl bg-slate-100/90 dark:bg-slate-800 border border-orange-200 dark:border-orange-900/50 text-xs font-bold text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/10 shadow-inner"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 p-0.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                onClick={() => {
                  setIsSearchOpen(false)
                  setSearchQuery('')
                }}
                className="text-xs font-black text-orange-600 dark:text-orange-400 hover:text-orange-700 px-1.5 py-1.5 shrink-0 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {/* Row 1: Header Brand, Desktop Tabs, and Quick Actions */}
          <div className={cn("items-center justify-between pt-2.5 pb-1 md:py-2.5", isSearchOpen ? "hidden md:flex" : "flex")}>
            {/* Left: Clean Minimal Branding */}
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 text-orange-500 flex items-center justify-center shrink-0">
                <Layers className="w-4 h-4 md:w-4.5 md:h-4.5 stroke-[2.2]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-base sm:text-lg md:text-xl font-black text-slate-900 dark:text-slate-100 tracking-tight leading-none truncate">
                    Decks Library
                  </h1>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10.5px] font-bold shrink-0 leading-none tabular-nums">
                    {activeTab === 'folders' ? filteredFolders.length : filteredData.length}
                  </span>

                  {/* Desktop Stepper Pagination (Hidden on mobile to eliminate clutter) */}
                  {totalPages > 1 && activeTab !== 'folders' && (
                    <div className="hidden md:flex items-center gap-0.5 bg-slate-100/90 rounded-xl p-0.5 border border-slate-200/70 shrink-0">
                      <button
                        onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                        disabled={currentPage <= 1}
                        className="w-5.5 h-5.5 rounded-lg flex items-center justify-center text-slate-600 hover:bg-white disabled:opacity-25 cursor-pointer transition-all"
                        title="Previous page"
                      >
                        <ChevronLeft className="w-3 h-3" />
                      </button>
                      <span className="px-1 text-[9.5px] font-black font-mono text-slate-700 leading-none">
                        {currentPage}/{totalPages}
                      </span>
                      <button
                        onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                        disabled={currentPage >= totalPages}
                        className="w-5.5 h-5.5 rounded-lg flex items-center justify-center text-slate-600 hover:bg-white disabled:opacity-25 cursor-pointer transition-all"
                        title="Next page"
                      >
                        <ChevronRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
                <p className="hidden md:flex text-xs font-semibold text-slate-400 mt-1 items-center gap-1 leading-none truncate">
                  <span>{activeTab === 'folders' ? 'Manage your deck collections and study groups' : 'Choose a deck to study'}</span>
                  <span className="text-amber-500">✨</span>
                </p>
              </div>
            </div>

            {/* Desktop Navigation Tabs (My Decks, Discover, Archived) */}
            <div className="hidden md:flex items-center gap-8">
              {tabsConfig.map((tab) => {
                const isActive = activeTab === tab.id
                const TabIcon = tab.icon
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      "relative flex items-center gap-2 pb-2 px-0.5 text-sm transition-all select-none cursor-pointer group",
                      isActive 
                        ? "text-slate-900 font-extrabold" 
                        : "text-slate-500 hover:text-slate-900 font-semibold"
                    )}
                  >
                    <TabIcon className={cn(
                      "w-4.5 h-4.5 transition-colors shrink-0",
                      isActive 
                        ? "text-orange-500 stroke-[2.4]" 
                        : "text-slate-400 group-hover:text-slate-600 stroke-[1.8]"
                    )} />
                    <span className="tracking-tight">{tab.label}</span>
                    <span className={cn(
                      "px-2 py-0.5 rounded-full text-[11px] font-black leading-none transition-all",
                      isActive 
                        ? "bg-orange-500 text-white shadow-xs shadow-orange-500/20" 
                        : "bg-slate-100 text-slate-500 group-hover:bg-slate-200 group-hover:text-slate-700"
                    )}>
                      {tab.count}
                    </span>
                    {isActive && (
                      <motion.div
                        layoutId="desktopDecksUnderline"
                        className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-gradient-to-r from-orange-500 to-amber-500 rounded-full"
                        transition={{ type: "spring", stiffness: 450, damping: 32 }}
                      />
                    )}
                  </button>
                )
              })}
            </div>

            {/* Desktop Quick Actions */}
            <div className="hidden md:flex items-center gap-2">
              {/* Quick Search on Desktop */}
              <div className="relative w-48 lg:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search decks..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-white hover:border-slate-300 border border-slate-200 text-xs font-bold text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/10 transition-all shadow-2xs"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* New Deck */}
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="h-8.5 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white flex items-center gap-1.5 text-xs font-bold active:scale-95 transition-all cursor-pointer"
                title="Create new deck"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>New Deck</span>
              </button>
            </div>

            {/* Mobile Actions: Unified Minimal & Cohesive */}
            <div className="flex md:hidden items-center gap-1.5">
              {/* Search Toggle */}
              <button
                onClick={() => setIsSearchOpen(prev => !prev)}
                className={cn(
                  "h-8 w-8 rounded-xl border flex items-center justify-center transition-all active:scale-95 cursor-pointer",
                  isSearchOpen || searchQuery
                    ? "bg-slate-900 border-slate-900 text-white"
                    : "bg-slate-100/80 dark:bg-slate-800 border-slate-200/60 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200/60"
                )}
                title="Search decks"
              >
                <Search className="w-3.5 h-3.5" />
              </button>

              {/* New Deck Primary Action */}
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="h-8 px-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white flex items-center gap-1 text-[11.5px] font-bold active:scale-95 transition-all cursor-pointer"
                title="Create new deck"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>New</span>
              </button>
            </div>
          </div>

          {/* Row 2 on Mobile: Sleek Segmented Pill Tabs */}
          <div className="md:hidden pb-2">
            <div className="grid grid-cols-3 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
              {tabsConfig.map((tab) => {
                const isActive = activeTab === tab.id
                const shortLabel = tab.id === 'my' ? 'Decks' : tab.id === 'folders' ? 'Folders' : tab.id === 'discover' ? 'Discover' : 'Archive'
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      "relative py-1.5 px-1 rounded-[10px] text-[11.5px] transition-all select-none cursor-pointer flex items-center justify-center gap-1 min-w-0 outline-none",
                      isActive
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-bold shadow-2xs"
                        : "text-slate-500 dark:text-slate-400 hover:text-slate-800 font-medium"
                    )}
                  >
                    <span className="truncate tracking-tight leading-none">{shortLabel}</span>
                    <span className={cn(
                      "text-[10px] font-bold leading-none shrink-0 tabular-nums",
                      isActive ? "text-orange-500" : "text-slate-400"
                    )}>
                      {tab.count}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Row 3: Unified Minimal Filter & Sort Bar */}
          {activeTab === 'my' ? (
            <div className="flex items-center justify-between gap-1.5 pb-2 md:border-t md:border-slate-100 md:pt-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 flex-1">
                {/* Status Segmented Group */}
                <div className="flex items-center bg-slate-100/80 p-0.5 rounded-lg border border-slate-200/50 shrink-0">
                  {[
                    { id: 'all' as StatusFilter, label: 'All' },
                    { id: 'learning' as StatusFilter, label: 'Active' },
                    { id: 'unlearned' as StatusFilter, label: 'New' },
                    { id: 'mastered' as StatusFilter, label: 'Mastered' },
                  ].map(st => {
                    const isSelected = statusFilter === st.id
                    return (
                      <button
                        key={st.id}
                        onClick={() => setStatusFilter(st.id)}
                        className={cn(
                          "h-6 px-2.5 rounded-md text-[11px] transition-all shrink-0 cursor-pointer select-none",
                          isSelected
                            ? "bg-white text-slate-900 shadow-2xs font-bold"
                            : "text-slate-500 hover:text-slate-800 font-medium"
                        )}
                      >
                        {st.label}
                      </button>
                    )
                  })}
                </div>

                {/* Hierarchy Filter Pills */}
                <div className="flex items-center bg-slate-100/80 p-0.5 rounded-lg border border-slate-200/50 shrink-0">
                  {[
                    { id: 'all' as const, label: 'All' },
                    { id: 'master' as const, label: 'Master' },
                    { id: 'slave' as const, label: 'Linked' },
                  ].map(hf => {
                    const isSelected = hierarchyFilter === hf.id
                    return (
                      <button
                        key={hf.id}
                        onClick={() => setHierarchyFilter(hf.id)}
                        className={cn(
                          "h-6 px-2 rounded-md text-[11px] transition-all shrink-0 cursor-pointer select-none",
                          isSelected
                            ? "bg-white text-indigo-700 shadow-2xs font-bold"
                            : "text-slate-500 hover:text-slate-800 font-medium"
                        )}
                      >
                        {hf.label}
                      </button>
                    )
                  })}
                </div>

                {/* Merge-to-Master Mode Toggle */}
                <button
                  onClick={() => {
                    setIsMergeMode(prev => !prev)
                    setMergeSelectedIds([])
                  }}
                  className={cn(
                    "h-7 px-2 rounded-lg text-[11px] font-semibold transition-all shrink-0 border cursor-pointer select-none flex items-center gap-1",
                    isMergeMode
                      ? "bg-amber-500 border-amber-500 text-white shadow-2xs"
                      : "bg-slate-100/80 border-slate-200/50 text-slate-600 hover:bg-amber-50 hover:text-amber-700"
                  )}
                  title="Select decks to merge into a Master deck"
                >
                  <Crown className="w-3 h-3 shrink-0" />
                  <span className={cn(!isMergeMode && "hidden sm:inline")}>{isMergeMode ? 'Cancel' : 'Merge'}</span>
                </button>

                {/* Subtle Tags Toggle */}
                {allAvailableTags.length > 0 && (
                  <button
                    onClick={() => setIsTagRowOpen(prev => !prev)}
                    className={cn(
                      "h-7 px-2 rounded-lg text-[11px] font-semibold transition-all shrink-0 border cursor-pointer select-none flex items-center gap-1",
                      activeTag
                        ? "bg-slate-900 border-slate-900 text-white"
                        : isTagRowOpen
                        ? "bg-white border-slate-300 text-slate-900 shadow-2xs"
                        : "bg-slate-100/80 border-slate-200/50 text-slate-600 hover:bg-slate-200/60"
                    )}
                    title={isTagRowOpen ? "Hide tags bar" : "Filter by tags"}
                  >
                    <Bookmark className={cn("w-3 h-3 shrink-0", activeTag ? "text-orange-400" : "text-slate-400")} />
                    <span>{activeTag ? `#${activeTag}` : 'Tags'}</span>
                    {activeTag ? (
                      <span
                        onClick={(e) => {
                          e.stopPropagation()
                          setActiveTag(null)
                        }}
                        className="hover:bg-white/20 rounded-full p-0.5"
                        title="Clear tag filter"
                      >
                        <X className="w-2.5 h-2.5" />
                      </span>
                    ) : (
                      <ChevronDown className={cn("w-3 h-3 transition-transform duration-200 text-slate-400", isTagRowOpen && "rotate-180")} />
                    )}
                  </button>
                )}
              </div>

              {/* Pinned Sort Cycle Pill */}
              <button
                type="button"
                onClick={() => setSortMode(prev => prev === 'recent' ? 'progress' : prev === 'progress' ? 'name' : 'recent')}
                className="h-7 px-2 rounded-lg text-[11px] font-semibold transition-all shrink-0 border border-slate-200/50 bg-slate-100/80 text-slate-600 hover:bg-slate-200/60 cursor-pointer select-none flex items-center gap-1"
                title="Cycle sort order"
              >
                <ArrowUpDown className="w-3 h-3 text-slate-400" />
                <span>{sortMode === 'recent' ? 'Recent' : sortMode === 'progress' ? 'Progress' : 'A–Z'}</span>
              </button>
            </div>
          ) : activeTab === 'folders' ? (
            <div className="flex items-center justify-between gap-2 py-2 md:border-t md:border-slate-100 md:pt-1.5 md:pb-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-bold text-slate-600 truncate hidden md:inline">
                  Organize your decks into folders for combined study sessions
                </span>
                <span className="text-xs font-bold text-slate-500 md:hidden truncate">
                  Study groups & collections
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200/80 text-amber-800 text-[11px] font-extrabold whitespace-nowrap shrink-0">
                  {filteredFolders.length} {filteredFolders.length === 1 ? 'folder' : 'folders'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingFolder(null)
                  setIsFolderModalOpen(true)
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white text-xs font-black shadow-xs shadow-orange-500/20 active:scale-95 transition-all cursor-pointer shrink-0 whitespace-nowrap"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>New Folder</span>
              </button>
            </div>
          ) : null}

          {/* Expandable Custom Tags Bar (animated like the search row) */}
          <AnimatePresence>
            {isTagRowOpen && activeTab === 'my' && allAvailableTags.length > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden pb-2"
              >
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1.5 px-2 bg-slate-100/70 rounded-xl border border-slate-200/70">
                  {allAvailableTags.map(tag => {
                    const isSelected = activeTag === tag
                    return (
                      <button
                        key={tag}
                        onClick={() => setActiveTag(isSelected ? null : tag)}
                        className={cn(
                          "px-2.5 py-0.5 rounded-lg text-[11px] font-semibold transition-all shrink-0 border cursor-pointer select-none flex items-center gap-1",
                          isSelected
                            ? "bg-slate-900 border-slate-900 text-white font-bold"
                            : "bg-white hover:bg-slate-50 border-slate-200/80 text-slate-600 hover:text-slate-900"
                        )}
                      >
                        <span>#{tag}</span>
                        {isSelected && <X className="w-3 h-3 ml-0.5" />}
                      </button>
                    )
                  })}
                  {activeTag && (
                    <button
                      onClick={() => setActiveTag(null)}
                      className="px-2 py-0.5 rounded-lg text-[10.5px] font-bold text-slate-400 hover:text-slate-700 transition-colors shrink-0 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* ═══════════ MAIN DECK SELECTION LIST (SCROLLABLE WITH TOUCH SWIPE) ═══════════ */}
      <div 
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-3.5 sm:px-6 lg:px-8 xl:px-10 py-3.5"
      >
        <div className="w-full max-w-[1700px] 2xl:max-w-[1900px] mx-auto">
          {/* Active Folder Banner (if filtering by folder in My Decks tab) */}
          {activeFolder && activeTab === 'my' && (
            <div className={cn(
              "mb-4 p-3.5 sm:p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm transition-all",
              activeFolder.color === 'purple' 
                ? 'bg-purple-50/70 border-purple-200/80' 
                : activeFolder.color === 'emerald'
                ? 'bg-emerald-50/70 border-emerald-200/80'
                : activeFolder.color === 'sky'
                ? 'bg-sky-50/70 border-sky-200/80'
                : 'bg-amber-50/70 border-amber-200/80'
            )}>
              <div className="flex items-center gap-3 min-w-0">
                <div className={cn(
                  "w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center text-white shadow-sm shrink-0 bg-gradient-to-tr",
                  activeFolder.color === 'purple' 
                    ? 'from-purple-500 to-indigo-500' 
                    : activeFolder.color === 'emerald'
                    ? 'from-emerald-500 to-teal-500'
                    : activeFolder.color === 'sky'
                    ? 'from-sky-500 to-blue-500'
                    : 'from-amber-500 to-orange-500'
                )}>
                  <FolderIcon className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm sm:text-base font-black text-slate-800 tracking-tight truncate">
                      {activeFolder.title}
                    </h3>
                    <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-white/90 border border-slate-200/80 text-slate-600 shrink-0">
                      {activeFolder.deck_ids.length} decks • {activeFolder.total_cards || activeFolder.cards_count || 0} cards
                    </span>
                  </div>
                  {activeFolder.description && (
                    <p className="text-xs text-slate-500 font-medium truncate mt-0.5">
                      {activeFolder.description}
                    </p>
                  )}
                </div>
              </div>

              {/* Folder Quick Actions */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => navigate(`/flashcard/folder_${activeFolder.id}`)}
                  className="h-8.5 px-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-black text-xs shadow-xs shadow-orange-500/20 active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
                  title="Study all cards in this folder"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Study Folder</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/practice/folder_${activeFolder.id}`)}
                  className="h-8.5 px-3 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-black text-xs active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
                  title="Practice all decks in this folder"
                >
                  <Trophy className="w-3.5 h-3.5 text-orange-500" />
                  <span>Practice</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFolderForDetail(activeFolder)
                    setIsFolderDetailOpen(true)
                  }}
                  className="h-8.5 px-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 font-bold text-xs active:scale-95 transition-all flex items-center gap-1 cursor-pointer"
                  title="Folder details and settings"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Details</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveFolderId(null)}
                  className="h-8.5 px-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition-colors cursor-pointer"
                  title="Clear folder filter"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {activeTab === 'folders' ? (
            filteredFolders.length === 0 ? (
              <div className="w-full bg-white border border-slate-200/80 rounded-3xl p-10 sm:p-14 text-center flex flex-col items-center justify-center shadow-sm my-auto">
                <div className="w-20 h-20 rounded-3xl bg-gradient-to-br from-amber-100 to-orange-100 border-2 border-amber-200/80 flex items-center justify-center text-4xl mb-4 shadow-inner">
                  📁
                </div>
                <h3 className="text-lg font-black text-slate-800 tracking-tight mb-1.5">
                  {searchQuery ? `No folders matching "${searchQuery}"` : "No folders created yet"}
                </h3>
                <p className="text-xs sm:text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
                  {searchQuery 
                    ? "Try a different search keyword or clear the search input to see all folders."
                    : "Folders let you group related decks (e.g. Kanji + Grammar, Vocabulary + Practice) and study all cards together with unified FSRS spaced repetition."}
                </p>
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs uppercase tracking-wider rounded-2xl transition-all cursor-pointer active:scale-95"
                  >
                    Clear Search
                  </button>
                ) : (
                  <button 
                    type="button"
                    onClick={() => {
                      setEditingFolder(null)
                      setIsFolderModalOpen(true)
                    }}
                    className="px-6 py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-black text-xs uppercase tracking-wider rounded-2xl shadow-md shadow-orange-500/20 transition-all cursor-pointer active:scale-95 flex items-center gap-2"
                  >
                    <FolderPlus className="w-4 h-4 stroke-[2.5]" />
                    <span>+ Create Your First Folder</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 sm:gap-4 pb-12">
                <AnimatePresence mode="popLayout">
                  {filteredFolders.map((folder, idx) => {
                    const totalCards = folder.total_cards || folder.cards_count || 0
                    const memberQuizzes = (data?.my_quizzes || []).filter(q => folder.deck_ids?.includes(q.id))
                    const colorStyles = {
                      purple: {
                        gradient: 'from-purple-500 to-indigo-500',
                        badgeBg: 'bg-purple-50 text-purple-700 border-purple-200/80',
                        cardBg: 'bg-gradient-to-br from-purple-50/60 via-white to-indigo-50/30 border-purple-200/90 hover:border-purple-300',
                        accent: '#7C3AED',
                        barTrack: 'bg-purple-100/70',
                        barFill: 'bg-gradient-to-r from-purple-500 to-indigo-500'
                      },
                      emerald: {
                        gradient: 'from-emerald-500 to-teal-500',
                        badgeBg: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
                        cardBg: 'bg-gradient-to-br from-emerald-50/60 via-white to-teal-50/30 border-emerald-200/90 hover:border-emerald-300',
                        accent: '#059669',
                        barTrack: 'bg-emerald-100/70',
                        barFill: 'bg-gradient-to-r from-emerald-500 to-teal-500'
                      },
                      sky: {
                        gradient: 'from-sky-500 to-blue-500',
                        badgeBg: 'bg-sky-50 text-sky-700 border-sky-200/80',
                        cardBg: 'bg-gradient-to-br from-sky-50/60 via-white to-blue-50/30 border-sky-200/90 hover:border-sky-300',
                        accent: '#0284C7',
                        barTrack: 'bg-sky-100/70',
                        barFill: 'bg-gradient-to-r from-sky-500 to-blue-500'
                      },
                      amber: {
                        gradient: 'from-amber-500 to-orange-500',
                        badgeBg: 'bg-amber-50 text-amber-800 border-amber-200/80',
                        cardBg: 'bg-gradient-to-br from-amber-50/70 via-white to-orange-50/40 border-amber-200/90 hover:border-amber-300',
                        accent: '#FF7A00',
                        barTrack: 'bg-amber-100/70',
                        barFill: 'bg-gradient-to-r from-orange-400 to-amber-500'
                      }
                    }[folder.color as 'purple' | 'emerald' | 'sky' | 'amber'] || {
                      gradient: 'from-amber-500 to-orange-500',
                      badgeBg: 'bg-amber-50 text-amber-800 border-amber-200/80',
                      cardBg: 'bg-gradient-to-br from-amber-50/70 via-white to-orange-50/40 border-amber-200/90 hover:border-amber-300',
                      accent: '#FF7A00',
                      barTrack: 'bg-amber-100/70',
                      barFill: 'bg-gradient-to-r from-orange-400 to-amber-500'
                    }

                    return (
                      <motion.div
                        key={folder.id}
                        layout
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        transition={{ delay: idx * 0.03 }}
                        className={cn(
                          "rounded-[24px] p-4 sm:p-4.5 border shadow-2xs hover:shadow-md transition-all duration-200 flex flex-col justify-between select-none relative group",
                          colorStyles.cardBg
                        )}
                      >
                        {/* Card Header */}
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={cn(
                                "w-12 h-12 rounded-2xl bg-gradient-to-tr text-white flex items-center justify-center shadow-xs shrink-0",
                                colorStyles.gradient
                              )}>
                                <FolderIcon className="w-6 h-6 fill-white/20" />
                              </div>
                              <div className="min-w-0">
                                <h4 className="text-base font-black text-slate-900 tracking-tight leading-tight truncate">
                                  {folder.title}
                                </h4>
                                <div className="flex items-center gap-2 mt-1">
                                  <span className={cn(
                                    "px-2 py-0.5 rounded-full text-[10.5px] font-black border",
                                    colorStyles.badgeBg
                                  )}>
                                    📚 {folder.deck_ids.length} {folder.deck_ids.length === 1 ? 'deck' : 'decks'}
                                  </span>
                                  <span className="text-[11px] font-bold text-slate-500">
                                    🃏 {totalCards} cards
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Folder Menu: Edit & Delete */}
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setEditingFolder(folder)
                                  setIsFolderModalOpen(true)
                                }}
                                className="w-8 h-8 rounded-xl bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-800 border border-slate-200/80 flex items-center justify-center transition-all cursor-pointer active:scale-95 shadow-2xs"
                                title="Edit Folder"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setFolderToDelete(folder)
                                }}
                                className="w-8 h-8 rounded-xl bg-white hover:bg-rose-50 text-slate-400 hover:text-rose-600 border border-slate-200/80 hover:border-rose-200 flex items-center justify-center transition-all cursor-pointer active:scale-95 shadow-2xs"
                                title="Delete Folder"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Description */}
                          {folder.description && (
                            <p className="text-xs text-slate-600 font-medium line-clamp-2 mt-3 leading-relaxed">
                              {folder.description}
                            </p>
                          )}

                          {/* Member Decks Preview Chips */}
                          <div className="mt-3 pt-3 border-t border-slate-200/60">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5 flex items-center gap-1">
                              <Layers className="w-3 h-3" />
                              <span>Decks in this folder</span>
                            </div>
                            {memberQuizzes.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {memberQuizzes.slice(0, 3).map(mq => (
                                  <span 
                                    key={mq.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/90 border border-slate-200 text-slate-700 text-[11px] font-bold truncate max-w-[160px]"
                                  >
                                    <BookOpen className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                    <span className="truncate">{mq.title}</span>
                                  </span>
                                ))}
                                {memberQuizzes.length > 3 && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-lg bg-slate-100 text-slate-600 text-[10px] font-black">
                                    +{memberQuizzes.length - 3} more
                                  </span>
                                )}
                              </div>
                            ) : (
                              <p className="text-[11px] font-semibold text-slate-400 italic">
                                No decks added yet. Click Edit to add decks.
                              </p>
                            )}
                          </div>

                          {/* Progress bar */}
                          {totalCards > 0 && (
                            <div className="mt-3">
                              <div className="flex items-center justify-between text-[10.5px] font-bold text-slate-500 mb-1">
                                <span>Overall Progress</span>
                                <span className="font-mono font-black text-slate-700">{folder.progress_percent || 0}%</span>
                              </div>
                              <div className={cn("h-1.5 rounded-full overflow-hidden p-0.5 shadow-inner", colorStyles.barTrack)}>
                                <div
                                  className={cn("h-full rounded-full transition-all duration-500", colorStyles.barFill)}
                                  style={{ width: `${Math.max(folder.progress_percent || 0, 3)}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Card Actions Footer */}
                        <div className="mt-4 pt-3 border-t border-slate-200/70 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => navigate(`/flashcard/folder_${folder.id}`)}
                            disabled={totalCards === 0}
                            className="flex-1 h-9 px-3 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-black text-xs shadow-xs shadow-orange-500/20 active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 select-none"
                            title="Study all cards with FSRS Spaced Repetition"
                          >
                            <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                            <span>Study All</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => navigate(`/practice/folder_${folder.id}`)}
                            disabled={totalCards === 0}
                            className="h-9 px-3 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 hover:border-slate-300 font-bold text-xs active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 select-none shadow-2xs"
                            title="Practice Quiz with all cards"
                          >
                            <Trophy className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                            <span>Practice</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setFolderForDetail(folder)
                              setIsFolderDetailOpen(true)
                            }}
                            className="h-9 px-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 hover:border-slate-300 font-bold text-xs active:scale-95 transition-all flex items-center justify-center gap-1 cursor-pointer select-none shadow-2xs"
                            title="View folder details and member decks"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Details</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('my')
                              setActiveFolderId(folder.id)
                            }}
                            className="h-9 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs active:scale-95 transition-all flex items-center justify-center gap-1 cursor-pointer select-none"
                            title="Filter My Decks to this folder"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </motion.div>
                    )
                  })}
                </AnimatePresence>
              </div>
            )
          ) : filteredData.length === 0 ? (
            <div className="w-full bg-white border border-slate-200/80 rounded-3xl p-10 text-center flex flex-col items-center justify-center shadow-sm my-auto">
              <div className="w-16 h-16 rounded-3xl bg-orange-50 flex items-center justify-center text-3xl mb-3 shadow-inner">
                🔍
              </div>
              <h3 className="text-base font-black text-slate-800 tracking-tight mb-1">
                No matching decks found
              </h3>
              <p className="text-xs text-slate-400 max-w-sm mb-5">
                Try searching with different keywords or change the status filter to "All".
              </p>
              {activeTab === 'discover' && (
                <button 
                  onClick={() => setIsCreateModalOpen(true)}
                  className="px-5 py-2.5 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-black text-xs uppercase tracking-wider rounded-2xl shadow-md shadow-orange-500/20 transition-all cursor-pointer active:scale-95"
                >
                  + Create New Deck
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3 sm:gap-3.5">
                <AnimatePresence mode="popLayout">
                  {paginatedData.map((quiz, idx) => {
                    const isSelected = (selectedDeck?.id ?? null) === quiz.id
                    const learned = quiz.learned_count || 0
                    const total = quiz.questions_count || 1
                    const progressPct = quiz.progress_percent ?? Math.min(100, Math.round((learned / total) * 100))
                    const formattedDate = formatDate(quiz.last_studied_at || quiz.created_at)
                    const deckTheme = getDeckTheme(quiz)
                    const ThemeIcon = deckTheme.icon
                    const hasCover = Boolean(quiz.cover_image) && !failedCoverIds[quiz.id]

                    return (
                      <motion.div
                        key={quiz.id}
                        layout
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        transition={{ delay: idx * 0.02 }}
                        onClick={() => {
                          if (navigator.vibrate) navigator.vibrate(6)
                          if (isMergeMode) {
                            if (quiz.deck_type === 'slave') {
                              toast.error('Linked Slave decks cannot be merged directly')
                              return
                            }
                            setMergeSelectedIds(prev =>
                              prev.includes(quiz.id) ? prev.filter(id => id !== quiz.id) : [...prev, quiz.id]
                            )
                            return
                          }
                          if (selectedDeckId === quiz.id) {
                            navigate(`/decks/${quiz.id}`)
                          } else {
                            setSelectedDeckId(quiz.id)
                          }
                        }}
                        className={cn(
                          "relative rounded-2xl p-3 flex items-center gap-3 transition-all duration-200 cursor-pointer select-none active:scale-[0.99] group/deck",
                          isMergeMode && mergeSelectedIds.includes(quiz.id)
                            ? "border border-amber-500 bg-amber-50/60 ring-1 ring-amber-400/50"
                            : isSelected
                            ? "border border-orange-400 bg-orange-50/40 shadow-[0_6px_20px_-6px_rgba(249,115,22,0.22)] ring-1 ring-orange-400/30"
                            : "bg-white border border-slate-200/70 hover:border-slate-300 shadow-[0_1px_3px_rgba(15,23,42,0.03)] hover:shadow-sm"
                        )}
                      >
                        {/* Deck Avatar (Soft Modern Tint or Cover) */}
                        <div className="relative shrink-0">
                          <div className={cn(
                            "w-11 h-11 rounded-xl flex items-center justify-center overflow-hidden transition-transform group-hover/deck:scale-[1.03]",
                            hasCover ? "bg-slate-100 border border-slate-200/60" : deckTheme.gradient
                          )}>
                            {hasCover ? (
                              <img
                                src={resolveMediaUrl(quiz.cover_image!)}
                                alt={quiz.title}
                                onError={() => {
                                  setFailedCoverIds(prev => (prev[quiz.id] ? prev : { ...prev, [quiz.id]: true }))
                                }}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <ThemeIcon className={cn("w-5 h-5 stroke-[2]", deckTheme.iconColor)} />
                            )}
                          </div>
                          {(quiz.deck_type === 'master' || (quiz.slave_count ?? 0) > 0) && (
                            <span
                              title={`Master Deck · ${quiz.slave_count || 0} linked`}
                              className="absolute -top-1 -right-1 w-4.5 h-4.5 rounded-full bg-amber-500 text-white ring-2 ring-white flex items-center justify-center shadow-xs"
                            >
                              <Crown className="w-2.5 h-2.5" />
                            </span>
                          )}
                          {quiz.deck_type === 'slave' && (
                            <span
                              title={quiz.master_title ? `Linked from ${quiz.master_title}` : 'Linked Slave Deck'}
                              className="absolute -top-1 -right-1 w-4.5 h-4.5 rounded-full bg-indigo-500 text-white ring-2 ring-white flex items-center justify-center shadow-xs"
                            >
                              <Link2 className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </div>

                        {/* Deck Details */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {activeTab === 'discover' && featuredDeckIds.includes(Number(quiz.id)) && (
                                <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-700 border border-amber-200/80 text-[9.5px] font-black shrink-0">
                                  ★ Featured
                                </span>
                              )}
                              <h4 className={cn(
                                "text-[13.5px] sm:text-sm font-bold tracking-tight leading-snug truncate transition-colors",
                                isSelected ? "text-orange-700" : "text-slate-900 group-hover/deck:text-orange-600"
                              )}>
                                {quiz.title}
                              </h4>
                            </div>

                            {/* Right Action: + Add (on Discover & Archive) + Clean Details Chevron */}
                            <div className="flex items-center gap-1 shrink-0">
                              {(activeTab === 'discover' || activeTab === 'archived') && (
                                <button
                                  type="button"
                                  disabled={enrollMutation.isPending}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    if (navigator.vibrate) navigator.vibrate(8)
                                    enrollMutation.mutate(quiz.id)
                                  }}
                                  className="h-7 px-2.5 rounded-lg bg-orange-50 hover:bg-orange-500 text-orange-600 hover:text-white border border-orange-200/70 hover:border-orange-500 text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                                  title="Add to My Decks"
                                >
                                  <Plus className="w-3 h-3 stroke-[2.5]" />
                                  <span>Add</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (navigator.vibrate) navigator.vibrate(6)
                                  navigate(`/decks/${quiz.id}`)
                                }}
                                className={cn(
                                  "w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0",
                                  isSelected
                                    ? "text-orange-500 bg-orange-100/70"
                                    : "text-slate-300 hover:text-slate-600 hover:bg-slate-100"
                                )}
                                title="Open deck details"
                              >
                                <ChevronRight className="w-4 h-4 stroke-[2.2]" />
                              </button>
                            </div>
                          </div>

                          {/* Meta + Progress Row */}
                          <div className="flex items-center justify-between gap-2 mt-1">
                            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400 min-w-0">
                              <span className="text-slate-600 font-semibold tabular-nums shrink-0">
                                {quiz.questions_count.toLocaleString()} cards
                              </span>
                              {quiz.deck_type === 'slave' && quiz.master_title ? (
                                <>
                                  <span>·</span>
                                  <span
                                    className="text-indigo-500 font-medium truncate"
                                    title={`Master: ${quiz.master_title}`}
                                  >
                                    ↳ {quiz.master_title}
                                  </span>
                                </>
                              ) : (quiz.deck_type === 'master' || (quiz.slave_count ?? 0) > 0) ? (
                                <>
                                  <span>·</span>
                                  <span className="text-amber-600 font-semibold shrink-0">
                                    {quiz.slave_count || 0} linked
                                  </span>
                                  <span className="hidden sm:inline">·</span>
                                  <span className="hidden sm:inline truncate max-w-[95px]">
                                    @{quiz.creator_name || 'Vocaburn'}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <span>·</span>
                                  <span className="truncate max-w-[95px]">
                                    @{quiz.creator_name || 'Vocaburn'}
                                  </span>
                                </>
                              )}
                              {formattedDate && (
                                <span className="hidden sm:inline text-[10px]">· {formattedDate}</span>
                              )}
                            </div>

                            {activeTab !== 'discover' && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <div className={cn(
                                  "w-14 sm:w-16 h-1 rounded-full overflow-hidden",
                                  isSelected ? "bg-orange-100" : "bg-slate-100"
                                )}>
                                  <div
                                    className={cn(
                                      "h-full rounded-full transition-all duration-500",
                                      progressPct === 100
                                        ? "bg-emerald-500"
                                        : "bg-gradient-to-r from-orange-500 to-rose-500"
                                    )}
                                    style={{ width: `${Math.max(progressPct, total > 0 ? 4 : 0)}%` }}
                                  />
                                </div>
                                <span className={cn(
                                  "text-[10px] font-bold tabular-nums w-7 text-right",
                                  isSelected ? "text-orange-600" : "text-slate-400"
                                )}>
                                  {progressPct}%
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      </motion.div>
                    )
                  })}
                </AnimatePresence>
              </div>

              {/* Bottom In-List Pagination Bar */}
              {totalPages > 1 && (
                <div className="flex items-center justify-center gap-3 pt-6 pb-2">
                  <button
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    disabled={currentPage <= 1}
                    className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-35 cursor-pointer shadow-2xs flex items-center gap-1 transition-all"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <span className="text-xs font-bold text-slate-500 font-mono">
                    Page <strong className="text-slate-800 font-black">{currentPage}</strong> of <strong className="text-slate-800 font-black">{totalPages}</strong>
                  </span>
                  <button
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    disabled={currentPage >= totalPages}
                    className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-35 cursor-pointer shadow-2xs flex items-center gap-1 transition-all"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* ═══════════ APP-STYLE BOTTOM ACTION SHEET DOCK ═══════════ */}
      {selectedDeck && activeTab !== 'folders' && (() => {
        const dockTheme = getDeckTheme(selectedDeck)
        const DockIcon = dockTheme.icon
        const dockPct = selectedDeck.progress_percent ?? Math.min(100, Math.round(((selectedDeck.learned_count || 0) / Math.max(1, selectedDeck.questions_count || 1)) * 100))
        return (
        <div className="shrink-0 z-30 px-2.5 sm:px-6 lg:px-8 xl:px-10 pb-2 pt-1 bg-gradient-to-t from-[#F8FAFC] via-[#F8FAFC]/90 to-transparent">
          <div className="w-full max-w-[1700px] 2xl:max-w-[1900px] mx-auto bg-white/95 backdrop-blur-2xl rounded-2xl border border-slate-200/80 shadow-[0_6px_24px_rgba(15,23,42,0.07)] px-3 py-2 flex flex-col gap-2">
            {/* Selected Deck Identity Strip */}
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <div className={cn(
                  "w-7.5 h-7.5 rounded-lg flex items-center justify-center shrink-0 overflow-hidden",
                  (selectedDeck.cover_image && !failedCoverIds[selectedDeck.id])
                    ? "bg-slate-100 border border-slate-200/60"
                    : dockTheme.gradient
                )}>
                  {(selectedDeck.cover_image && !failedCoverIds[selectedDeck.id]) ? (
                    <img
                      src={resolveMediaUrl(selectedDeck.cover_image)}
                      alt={selectedDeck.title}
                      onError={() => {
                        setFailedCoverIds(prev => (prev[selectedDeck.id] ? prev : { ...prev, [selectedDeck.id]: true }))
                      }}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <DockIcon className={cn("w-3.5 h-3.5 stroke-[2]", dockTheme.iconColor)} />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate leading-tight">
                    {selectedDeck.title}
                  </div>
                  <div className="text-[10px] font-medium text-slate-400 leading-tight mt-0.5 flex items-center gap-1.5">
                    <span className="tabular-nums text-slate-500 font-semibold">{selectedDeck.questions_count.toLocaleString()} cards</span>
                    {activeTab !== 'discover' && (
                      <>
                        <span>·</span>
                        <span className="text-orange-600 font-bold">{dockPct}% learned</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {activeTab === 'my' && (() => {
                  const isPinnedToHome = learningDeckOrder.includes(selectedDeck.id)
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => handleTogglePinHome(selectedDeck.id)}
                        disabled={isTogglingHome}
                        className={cn(
                          "h-7 px-2 rounded-lg border text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50",
                          isPinnedToHome
                            ? "bg-orange-50 border-orange-200 text-orange-600 hover:bg-orange-100/70"
                            : "bg-slate-100/80 border-slate-200/60 text-slate-600 hover:bg-slate-200/70"
                        )}
                        title={isPinnedToHome ? "Pinned on Home (click to remove)" : "Pin to Home Dashboard"}
                      >
                        {isPinnedToHome ? <Check className="w-3 h-3 text-orange-500 stroke-[2.5]" /> : <Home className="w-3 h-3" />}
                        <span className="hidden sm:inline">{isPinnedToHome ? 'On Home' : 'Home'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (navigator.vibrate) navigator.vibrate(8)
                          archiveMutation.mutate(selectedDeck.id)
                        }}
                        disabled={archiveMutation.isPending}
                        className="h-7 px-2 rounded-lg bg-slate-100/80 hover:bg-rose-50 text-slate-500 hover:text-rose-600 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                        title="Remove from My Decks (studied decks are kept in Archive)"
                      >
                        <Archive className="w-3 h-3" />
                        <span className="hidden sm:inline">Remove</span>
                      </button>
                    </>
                  )
                })()}
                <button
                  type="button"
                  onClick={() => navigate(`/decks/${selectedDeck.id}`)}
                  className="h-7 px-2.5 rounded-lg bg-slate-100/80 hover:bg-slate-200/70 text-slate-700 text-[11px] font-bold flex items-center gap-0.5 shrink-0 cursor-pointer transition-colors"
                >
                  <span>Details</span>
                  <ChevronRight className="w-3.5 h-3.5 stroke-[2]" />
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2">
            {activeTab === 'my' && (
              <div className="flex-1 min-w-0 flex items-center gap-2">
                {/* Study */}
                <div className="flex-1 min-w-0 flex items-center rounded-xl bg-orange-500 hover:bg-orange-600 text-white shadow-xs shadow-orange-500/20 transition-colors overflow-hidden">
                  <button
                    onClick={() => handleLaunchDefaultStudy(selectedDeck)}
                    className="flex-1 h-9 pl-3 pr-2 flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition-all min-w-0 select-none"
                    title="Launch default study mode"
                  >
                    <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                    <span className="text-xs font-bold truncate">Study</span>
                  </button>
                  <div className="w-[1px] h-4 bg-white/25 shrink-0" />
                  <button
                    onClick={() => handleStudyTrigger(selectedDeck, 'flashcard')}
                    className="h-9 px-2.5 hover:bg-white/15 flex items-center justify-center cursor-pointer active:scale-[0.98] transition-all shrink-0"
                    title="Choose study mode (FSRS, Flip, Review, New)"
                  >
                    <ChevronDown className="w-3.5 h-3.5 stroke-[2.2]" />
                  </button>
                </div>

                {/* Practice with Dropdown (only when practice is enabled) */}
                {!isSelectedDeckPracticeDisabled && (
                  <div className="flex-1 min-w-0 flex items-center rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs shadow-emerald-600/20 transition-colors overflow-hidden">
                    <button
                      onClick={() => navigate(`/practice/${selectedDeck.id}/mcq`)}
                      className="flex-1 h-9 pl-3 pr-2 flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition-all min-w-0 select-none"
                      title="Launch default Practice (MCQ)"
                    >
                      <Trophy className="w-3.5 h-3.5 text-white shrink-0" />
                      <span className="text-xs font-bold truncate">Practice</span>
                    </button>
                    <div className="w-[1px] h-4 bg-white/25 shrink-0" />
                    <button
                      onClick={() => handleStudyTrigger(selectedDeck, 'practice')}
                      className="h-9 px-2.5 hover:bg-white/15 text-white flex items-center justify-center cursor-pointer active:scale-[0.98] transition-all shrink-0"
                      title="Choose practice mode (MCQ, Typing, Listening)"
                    >
                      <ChevronDown className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'discover' && (
              <div className="flex-1 min-w-0 flex items-center gap-2">
                <button
                  disabled={enrollMutation.isPending}
                  onClick={() => enrollMutation.mutate(selectedDeck.id)}
                  className="flex-1 h-9 px-4 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs shadow-xs shadow-orange-500/20 active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer select-none disabled:opacity-60"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Add to My Decks</span>
                </button>
                <button
                  onClick={() => navigate(`/decks/${selectedDeck.id}`)}
                  className="h-9 px-3.5 rounded-xl bg-slate-100/90 hover:bg-slate-200/70 border border-slate-200/70 text-slate-700 font-bold text-xs active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer select-none"
                >
                  <Eye className="w-3.5 h-3.5 text-slate-500" />
                  <span>Details</span>
                </button>
              </div>
            )}

            {activeTab === 'archived' && (
              <div className="flex-1 min-w-0 flex items-center gap-2">
                <button
                  disabled={enrollMutation.isPending}
                  onClick={() => enrollMutation.mutate(selectedDeck.id)}
                  className="flex-1 h-9 px-4 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs shadow-xs shadow-orange-500/20 active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer select-none disabled:opacity-60"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Add to My Decks</span>
                </button>
                <button
                  onClick={() => navigate(`/decks/${selectedDeck.id}`)}
                  className="h-9 px-3.5 rounded-xl bg-slate-100/90 hover:bg-slate-200/70 border border-slate-200/70 text-slate-700 font-bold text-xs active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer select-none"
                >
                  <Eye className="w-3.5 h-3.5 text-slate-500" />
                  <span>Details</span>
                </button>
              </div>
            )}
            </div>
          </div>
        </div>
        )
      })()}

      {/* ═══════════ MODALS ═══════════ */}
      <DeckCreateModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
      />

      <DeckStudyModal
        isOpen={isStudyModalOpen}
        onClose={() => setIsStudyModalOpen(false)}
        deck={selectedStudyQuiz}
      />

      <PracticeModeModal
        isOpen={isPracticeModalOpen}
        onClose={() => setIsPracticeModalOpen(false)}
        deck={selectedStudyQuiz}
      />

      <FolderModal
        isOpen={isFolderModalOpen}
        onClose={() => {
          setIsFolderModalOpen(false)
          setEditingFolder(null)
        }}
        onSuccess={() => {
          refetchFolders()
          queryClient.invalidateQueries({ queryKey: ['dashboard'] })
        }}
        folder={editingFolder}
        availableDecks={data?.my_quizzes || []}
      />

      <FolderDetailModal
        isOpen={isFolderDetailOpen}
        onClose={() => {
          setIsFolderDetailOpen(false)
          setFolderForDetail(null)
        }}
        folder={folderForDetail}
        memberDecks={(data?.my_quizzes || []).filter(d => folderForDetail?.deck_ids?.includes(d.id))}
        onEdit={(f) => {
          setEditingFolder(f)
          setIsFolderModalOpen(true)
        }}
        onStudy={(folderId) => {
          navigate(`/flashcard/folder_${folderId}`)
        }}
        onPractice={(folderId) => {
          navigate(`/practice/folder_${folderId}`)
        }}
        onSelectDeck={(deckId) => {
          setSelectedDeckId(deckId)
        }}
      />


      {/* ═══════════ IN-APP FOLDER DELETE CONFIRMATION MODAL ═══════════ */}
      <AnimatePresence>
        {folderToDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 15 }}
              transition={{ type: "spring", duration: 0.25 }}
              className="w-full max-w-sm bg-white rounded-3xl p-6 shadow-2xl border border-slate-200/80 text-center select-none"
            >
              <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-rose-50 border border-rose-200/80 text-rose-600 flex items-center justify-center shadow-inner">
                <Trash2 className="w-7 h-7 stroke-[2.2]" />
              </div>

              <h3 className="text-lg font-black text-slate-900 tracking-tight mb-2">
                Delete Folder?
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed mb-6">
                Are you sure you want to delete folder <strong className="text-slate-800">"{folderToDelete.title}"</strong>? The flashcard decks inside will <strong className="text-emerald-700">NOT</strong> be deleted.
              </p>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setFolderToDelete(null)}
                  className="flex-1 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs active:scale-95 transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleteFolderMutation.isPending}
                  onClick={() => {
                    if (navigator.vibrate) navigator.vibrate(8)
                    deleteFolderMutation.mutate(folderToDelete.id, {
                      onSettled: () => setFolderToDelete(null)
                    })
                  }}
                  className="flex-1 h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs shadow-md shadow-rose-600/20 active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{deleteFolderMutation.isPending ? 'Deleting...' : 'Delete Folder'}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Floating Merge-to-Master Bar */}
      <AnimatePresence>
        {isMergeMode && mergeSelectedIds.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed bottom-[calc(72px+env(safe-area-inset-bottom))] md:bottom-6 left-3 right-3 max-w-md mx-auto z-[120] bg-slate-900/95 backdrop-blur-xl text-white rounded-2xl p-3 shadow-2xl border border-slate-700/80 flex items-center justify-between gap-2"
          >
            <div className="text-xs font-bold pl-1">
              <span className="text-amber-400 font-black">{mergeSelectedIds.length}</span> decks selected
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsMergeMode(false)
                  setMergeSelectedIds([])
                }}
                className="h-8 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={mergeSelectedIds.length < 2}
                onClick={() => setIsMergeModalOpen(true)}
                className="h-8 px-3.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-black disabled:opacity-40 flex items-center gap-1"
              >
                <Crown className="w-3.5 h-3.5" />
                <span>Merge ({mergeSelectedIds.length})</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <MergeDecksModal
        isOpen={isMergeModalOpen}
        onClose={() => setIsMergeModalOpen(false)}
        selectedDecks={(data?.my_quizzes || []).filter(q => mergeSelectedIds.includes(q.id))}
        onMerged={(masterDeckId) => {
          setIsMergeMode(false)
          setMergeSelectedIds([])
          queryClient.invalidateQueries({ queryKey: ['dashboardData'] })
          navigate(`/decks/${masterDeckId}`)
        }}
      />
    </div>
  )
}
