import React, { useState, useRef, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { 
  ChevronRight, 
    BookOpen, 
    Brain, 
  Trophy, 
  Sparkles,
  SlidersHorizontal,
  User,
  Calendar,
  Clock
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'

interface DashboardRoadmapSectionProps {
  roadmapDecks: any[] | undefined
  selectedRoadmapIdx?: number
  onSelectRoadmapIdx?: (idx: number) => void
  onOpenStudyModal?: (deck: any, tab: 'flashcard' | 'practice') => void
  navigate: (url: string) => void
  isDesktop?: boolean
  displayMode?: string
  onOpenCustomize?: () => void
}

const CHEER_QUOTES = [
  "Keep it up! You're on fire with this streak! 🔥",
  "Every word learned today is a major leap forward! 🚀",
  "With dedication like this, you'll reach your goal in no time! 🌟",
  "I'm here cheering you on every single day! 💪",
  "Outstanding work! Let's conquer all your flashcards! 🎉",
  "Your brain is absorbing vocabulary at lightning speed! 🧠⚡"
]

export interface MascotProfile {
  img: string
  headline: string
  alt: string
}

export const ACTIVE_MASCOTS: MascotProfile[] = [
  { img: '/mascot/excited.png', headline: 'Keep your memory burning! 🔥', alt: 'Hero Flame' },
  { img: '/mascot/ninja.png', headline: 'Fast as lightning, sharp as steel! ⚡', alt: 'Ninja Flame' },
  { img: '/mascot/detective.png', headline: 'Investigate and discover new words! 🔍', alt: 'Detective Flame' },
  { img: '/mascot/dj.png', headline: 'Groove to the rhythm of learning! 🎧', alt: 'DJ Flame' },
  { img: '/mascot/reading.png', headline: 'Deep focus, unstoppable growth! 📖', alt: 'Scholar Flame' },
  { img: '/mascot/astronaut.png', headline: 'Explore new horizons of knowledge! 🚀', alt: 'Astronaut Flame' },
  { img: '/mascot/wizard.png', headline: 'Unlock the magic of words! ✨', alt: 'Wizard Flame' },
]

export const CELEBRATING_MASCOTS: MascotProfile[] = [
  { img: '/mascot/celebrating.png', headline: 'All caught up! Magnificent! 🎉', alt: 'Victory Flame' },
  { img: '/mascot/dj.png', headline: 'Vibe time! Today review complete! 🎶', alt: 'Party DJ Flame' },
  { img: '/mascot/excited.png', headline: 'High score achievement unlocked! 🌟', alt: 'Super Flame' },
]

export const MASTERED_MASCOTS: MascotProfile[] = [
  { img: '/mascot/celebrating.png', headline: 'All Mastered! Legendary! 👑', alt: 'Crown Flame' },
  { img: '/mascot/ninja.png', headline: 'Complete Deck Mastery achieved! ⚡', alt: 'Ninja Master Flame' },
]

export const SLEEPY_MASCOTS: MascotProfile[] = [
  { img: '/mascot/sleepy.png', headline: 'Ready to study whenever you are! 💤', alt: 'Resting Flame' },
]

export interface MascotConfigMap {
  active: MascotProfile[]
  celebrating: MascotProfile[]
  mastered: MascotProfile[]
  sleepy: MascotProfile[]
  cheer_quotes: string[]
}

let cachedMascotConfig: MascotConfigMap | null = null
let cachedEstConfig: { minutes_per_due_card: number; min_estimated_minutes: number } = {
  minutes_per_due_card: 0.12,
  min_estimated_minutes: 2,
}

export function computeDeckData(
  deck: any,
  userSettings: any,
  user: any,
  estConfig: { minutes_per_due_card: number; min_estimated_minutes: number } = cachedEstConfig
) {
  const st = deck?.status || {}
  const totalCards = Number(st.total_cards || deck?.total_cards || deck?.questions_count || 0)
  const learnedCards = Number(st.learned_cards || deck?.learned_cards || 0)
  const unlearnedCards = Math.max(0, totalCards - learnedCards)
  const dueRemaining = Number(st.review_due_today ?? deck?.review_remaining ?? 0)
  const streak = Number(st.streak || deck?.streak || 0)
  const masteredCount = Number(st.mastered_count ?? st.mastered ?? deck?.mastered_count ?? 0)
  const hasExplicitMastered = masteredCount > 0
  const pct = totalCards > 0 ? Math.min(100, Math.round((learnedCards / totalCards) * 100)) : 0
  const isMastered = (hasExplicitMastered && masteredCount >= totalCards) || (totalCards > 0 && learnedCards >= totalCards)
  const estimatedMins = Math.max(estConfig.min_estimated_minutes, Math.round(dueRemaining * estConfig.minutes_per_due_card))
  const retentionRate = Math.min(100, Math.max(70, Number(st.retention_rate || 90)))

  // Option 2 (Action-Oriented) Unified Waterfall Priority Lifecycle
  const dueRecallCount = Number(st.due_recall_count ?? st.review_due_today ?? deck?.review_remaining ?? 0)
  const retainedCount = Number(st.retained_count ?? Math.max(0, learnedCards - dueRecallCount))
  const reinforcedCount = Number(st.reinforced_count ?? 0)
  const practicedCount = Number(st.practiced_count ?? 0)
  const previewedCount = Number(st.previewed_count ?? st.skimmed_count ?? 0)
  const freshCount = Number(st.fresh_count ?? Math.max(0, totalCards - (retainedCount + dueRecallCount + reinforcedCount + practicedCount + previewedCount)))

  const authorName = deck?.creator_name || deck?.creator_username || deck?.creator?.username || user?.username || 'tnhnaht'
  const createdAtStr = deck?.created_at 
    ? new Date(deck.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) 
    : 'Oct 2026'
  const deckDescription = deck?.description || (
    deck?.title?.includes('Danh Động Từ') 
      ? 'Comprehensive N2 verbal nouns for the JLPT exam with rich examples and FSRS practice.' 
      : 'Intelligent flashcard deck optimized with FSRS v6 spaced repetition for deep memory retention.'
  )

  const rawDisabled = [
    ...(st.disabled_modes || []),
    ...(deck?.practice_settings?.disabled_modes || []),
    ...(deck?.disabled_modes || [])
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

  const isPracticeDisabled = Boolean(
    st.is_practice_disabled ||
    deck?.is_practice_disabled ||
    isPracticeGloballyDisabled ||
    (isMcqDisabled && isTypingDisabled && isListeningDisabled)
  )

  const rawStudyMode = (
    deck?.user_study_settings?.learning_mode ||
    deck?.study_defaults?.learning_mode ||
    deck?.practice_settings?.default_learning_mode ||
    deck?.creator_settings?.learning_mode ||
    userSettings?.quiz_learning_mode ||
    'fsrs'
  )
  let activeStudyMode = (rawStudyMode === 'speed_skim' || rawStudyMode === 'flip') ? 'skim' : rawStudyMode
  if (disabledModes.includes(activeStudyMode) || (activeStudyMode === 'skim' && (disabledModes.includes('skim') || disabledModes.includes('speed_skim')))) {
    const validModes = ['fsrs', 'hybrid', 'skim', 'autoplay'].filter(m => !disabledModes.includes(m))
    if (validModes.length > 0) activeStudyMode = validModes[0]
  }

  const studyModeLabel = (() => {
    switch (activeStudyMode) {
      case 'hybrid':
        return 'Hybrid Recall'
      case 'skim':
        return 'Speed Skim'
      case 'autoplay':
        return 'AutoPlay'
      case 'review':
        return 'FSRS Review'
      case 'new':
        return 'Learn New'
      case 'fsrs':
      default:
        return 'FSRS v6'
    }
  })()

  const rawPracticeMode = (
    deck?.practice_settings?.default_mode ||
    deck?.practice_settings?.active_mode ||
    userSettings?.practice_submode ||
    'mcq'
  )
  let activePracticeMode = rawPracticeMode || 'mcq'
  if (activePracticeMode === 'typing' && isTypingDisabled) {
    activePracticeMode = !isMcqDisabled ? 'mcq' : (!isListeningDisabled ? 'listening' : 'mcq')
  } else if ((activePracticeMode === 'listening' || activePracticeMode === 'listening_mcq' || activePracticeMode === 'listening_typing') && isListeningDisabled) {
    activePracticeMode = !isMcqDisabled ? 'mcq' : (!isTypingDisabled ? 'typing' : 'mcq')
  } else if (activePracticeMode === 'mcq' && isMcqDisabled) {
    activePracticeMode = !isTypingDisabled ? 'typing' : (!isListeningDisabled ? 'listening' : 'mcq')
  }

  const practiceModeLabel = (() => {
    switch (activePracticeMode) {
      case 'typing':
        return 'Typing'
      case 'listening':
      case 'listening_mcq':
        return 'Listening'
      case 'listening_typing':
        return 'Listen Typing'
      case 'mcq':
      default:
        return 'MCQ Quiz'
    }
  })()

  return {
    st,
    totalCards,
    learnedCards,
    unlearnedCards,
    dueRemaining: dueRecallCount,
    waitingReview: retainedCount,
    practicedCount,
    skimmedCount: previewedCount,
    newCardsCount: freshCount,
    freshCount,
    previewedCount,
    reinforcedCount,
    retainedCount,
    dueRecallCount,
    streak,
    masteredCount,
    hasExplicitMastered,
    pct,
    isMastered,
    estimatedMins,
    retentionRate,
    authorName,
    createdAtStr,
    deckDescription,
    isPracticeDisabled,
    activeStudyMode,
    studyModeLabel,
    activePracticeMode,
    practiceModeLabel
  }
}

export function DashboardRoadmapSection({
  roadmapDecks,
  selectedRoadmapIdx,
  onSelectRoadmapIdx,
  onOpenStudyModal,
  navigate,
  isDesktop = false,
  onOpenCustomize,
  displayMode
}: DashboardRoadmapSectionProps) {
  const user = useAppStore(s => s.user)
  const userSettings = useAppStore(s => s.userSettings)
  const [mascotCheer, setMascotCheer] = useState<string | null>(null)
  const [mascotOverride, setMascotOverride] = useState<MascotProfile | null>(null)
  const [internalIdx, setInternalIdx] = useState(0)
  type SwipeDirection = 'up' | 'down' | 'none'
  const [swipeDir, setSwipeDir] = useState<SwipeDirection>('up')

  // Touch swipe handling strictly for vertical axis
  const touchStartY = useRef<number | null>(null)
  const touchEndY = useRef<number | null>(null)

  const [mascotConfig, setMascotConfig] = useState<MascotConfigMap>(() => cachedMascotConfig || {
    active: ACTIVE_MASCOTS,
    celebrating: CELEBRATING_MASCOTS,
    mastered: MASTERED_MASCOTS,
    sleepy: SLEEPY_MASCOTS,
    cheer_quotes: CHEER_QUOTES,
  })
  const [estConfig, setEstConfig] = useState(cachedEstConfig)

  useEffect(() => {
    let cancelled = false
    fetch('/api/v1/admin/mascots/public')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.mascots) return
        const m = data.mascots
        const next: MascotConfigMap = {
          active: Array.isArray(m.active) && m.active.length > 0 ? m.active : ACTIVE_MASCOTS,
          celebrating: Array.isArray(m.celebrating) && m.celebrating.length > 0 ? m.celebrating : CELEBRATING_MASCOTS,
          mastered: Array.isArray(m.mastered) && m.mastered.length > 0 ? m.mastered : MASTERED_MASCOTS,
          sleepy: Array.isArray(m.sleepy) && m.sleepy.length > 0 ? m.sleepy : SLEEPY_MASCOTS,
          cheer_quotes: Array.isArray(m.cheer_quotes) && m.cheer_quotes.length > 0 ? m.cheer_quotes : CHEER_QUOTES,
        }
        cachedMascotConfig = next
        setMascotConfig(next)
      })
      .catch(() => {})

    fetch('/api/v1/admin/dashboard-config/public')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.config) return
        const nextEst = {
          minutes_per_due_card: Number(data.config.minutes_per_due_card ?? 0.12),
          min_estimated_minutes: Number(data.config.min_estimated_minutes ?? 2),
        }
        cachedEstConfig = nextEst
        setEstConfig(nextEst)
      })
      .catch(() => {})

    return () => { cancelled = true }
  }, [])

  const safeDecks = roadmapDecks || []
  const totalDecks = safeDecks.length
  const currentIdx = selectedRoadmapIdx !== undefined ? selectedRoadmapIdx : internalIdx
  const safeIdx = totalDecks > 0 ? Math.min(Math.max(0, currentIdx), totalDecks - 1) : 0
  const deck = safeDecks[safeIdx] || null

  // Track external index changes (e.g. from header < 1/3 > buttons)
  const lastSelectedIdxRef = useRef<number>(safeIdx)
  useEffect(() => {
    if (selectedRoadmapIdx !== undefined && selectedRoadmapIdx !== lastSelectedIdxRef.current) {
      setSwipeDir(selectedRoadmapIdx > lastSelectedIdxRef.current ? 'up' : 'down')
      lastSelectedIdxRef.current = selectedRoadmapIdx
    }
  }, [selectedRoadmapIdx])

  const setIndex = (idx: number, dir: SwipeDirection = 'up') => {
    setSwipeDir(dir)
    setInternalIdx(idx)
    lastSelectedIdxRef.current = idx
    setMascotOverride(null)
    if (onSelectRoadmapIdx) onSelectRoadmapIdx(idx)
  }

  const prevDeck = (dir: SwipeDirection = 'down') => {
    if (safeIdx > 0) {
      if (typeof window !== 'undefined' && window.navigator?.vibrate) window.navigator.vibrate(8)
      setIndex(safeIdx - 1, dir)
    }
  }

  const nextDeck = (dir: SwipeDirection = 'up') => {
    if (safeIdx < totalDecks - 1) {
      if (typeof window !== 'undefined' && window.navigator?.vibrate) window.navigator.vibrate(8)
      setIndex(safeIdx + 1, dir)
    }
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartY.current = e.targetTouches[0].clientY
  }

  const handleTouchMove = (e: React.TouchEvent) => {
    touchEndY.current = e.targetTouches[0].clientY
  }

  const handleTouchEnd = () => {
    if (touchStartY.current !== null && touchEndY.current !== null) {
      const diffY = touchStartY.current - touchEndY.current
      const threshold = 35

      if (diffY > threshold && safeIdx < totalDecks - 1) {
        nextDeck('up')
      } else if (diffY < -threshold && safeIdx > 0) {
        prevDeck('down')
      }
    }
    touchStartY.current = null
    touchEndY.current = null
  }

  // Wheel scroll handling strictly along vertical Y axis
  const wheelCooldown = useRef(false)
  const handleWheel = (e: React.WheelEvent) => {
    if (wheelCooldown.current) return
    const delta = e.deltaY

    if (Math.abs(delta) > 18) {
      wheelCooldown.current = true
      if (delta > 0 && safeIdx < totalDecks - 1) {
        nextDeck('up')
      } else if (delta < 0 && safeIdx > 0) {
        prevDeck('down')
      }
      setTimeout(() => {
        wheelCooldown.current = false
      }, 350)
    }
  }

  const handleMascotTap = () => {
    if (typeof window !== 'undefined' && window.navigator && window.navigator.vibrate) {
      window.navigator.vibrate([15, 30, 15])
    }
    const quotes = mascotConfig.cheer_quotes?.length > 0 ? mascotConfig.cheer_quotes : CHEER_QUOTES
    const randomQuote = quotes[Math.floor(Math.random() * quotes.length)]
    setMascotCheer(randomQuote)

    // Randomize to a different lively mascot pose on tap for joyful interactivity
    const availableMascots = mascotConfig.active.concat(mascotConfig.celebrating)
    const nextRandomMascot = availableMascots[Math.floor(Math.random() * availableMascots.length)]
    setMascotOverride(nextRandomMascot)

    setTimeout(() => {
      setMascotCheer(null)
    }, 4500)
  }

  // Empty state if no decks are active on Home
  if (totalDecks === 0 || !deck) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center max-w-sm mx-auto my-auto select-none">
        <div className="w-18 h-18 rounded-3xl bg-orange-50 border border-orange-200/80 flex items-center justify-center text-orange-500 mb-4 shadow-2xs">
          <BookOpen className="w-8 h-8 stroke-[2.2]" />
        </div>
        <h3 className="text-base font-black text-slate-800 tracking-tight">No Active Decks on Home</h3>
        <p className="text-xs text-slate-500 mt-1 mb-5 leading-relaxed">
          Select decks from your Library or turn on decks in Manage to display them here!
        </p>
        <div className="flex items-center gap-2">
          {onOpenCustomize && (
            <button
              type="button"
              onClick={onOpenCustomize}
              className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-black hover:border-orange-300 transition-all cursor-pointer shadow-2xs"
            >
              Manage Decks
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/decks')}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 text-white text-xs font-black shadow-xs active:scale-95 transition-all cursor-pointer"
          >
            Explore Library →
          </button>
        </div>
      </div>
    )
  }

  // Render unified dual actions (Study & Practice) with configured modes
  const renderDualActions = (targetDeck: any, data: ReturnType<typeof computeDeckData>) => {
    return (
      <div className={cn("grid gap-2", data.isPracticeDisabled ? "grid-cols-1" : "grid-cols-2")}>
        {/* Flashcard Action Group */}
        <div className="flex items-center rounded-xl bg-orange-500 hover:bg-orange-600 transition-colors shadow-xs shadow-orange-500/20 overflow-hidden">
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined' && window.navigator?.vibrate) window.navigator.vibrate(12)
              const id = targetDeck.deck_id ?? targetDeck.id
              if (data.activeStudyMode === 'hybrid') {
                navigate(`/hybrid/${id}/play`)
              } else {
                navigate(`/flashcard/${id}/play?mode=${data.activeStudyMode}`)
              }
            }}
            className="flex-1 h-11 px-3 flex items-center justify-center gap-2 text-white active:scale-[0.98] transition-all cursor-pointer min-w-0"
            title={`Start studying with ${data.studyModeLabel}`}
          >
            <Brain className="w-4 h-4 text-white shrink-0" />
            <div className="text-left min-w-0">
              <span className="text-xs font-bold text-white block leading-tight truncate">
                Study
              </span>
              <span className="text-[9.5px] text-orange-100 font-medium block leading-tight truncate">
                {data.studyModeLabel}
              </span>
            </div>
          </button>

          <div className="w-[1px] h-5 bg-white/25 shrink-0" />
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined' && window.navigator?.vibrate) window.navigator.vibrate(8)
              onOpenStudyModal?.(targetDeck, 'flashcard')
            }}
            className="w-9 h-11 hover:bg-white/15 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
            title="Quick Study Mode Settings"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Practice Action Group */}
        {!data.isPracticeDisabled && (
          <div className="flex items-center rounded-xl bg-emerald-600 hover:bg-emerald-700 transition-colors shadow-xs shadow-emerald-600/20 overflow-hidden">
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined' && window.navigator?.vibrate) window.navigator.vibrate(12)
                const id = targetDeck.deck_id ?? targetDeck.id
                navigate(`/practice/${id}/${data.activePracticeMode}`)
              }}
              className="flex-1 h-11 px-3 flex items-center justify-center gap-2 text-white active:scale-[0.98] transition-all cursor-pointer min-w-0"
              title={`Start practice with ${data.practiceModeLabel}`}
            >
              <Trophy className="w-4 h-4 text-white shrink-0" />
              <div className="text-left min-w-0">
                <span className="text-xs font-bold text-white block leading-tight truncate">
                  Practice
                </span>
                <span className="text-[9.5px] text-emerald-100 font-medium block leading-tight truncate">
                  {data.practiceModeLabel}
                </span>
              </div>
            </button>

            <div className="w-[1px] h-5 bg-white/25 shrink-0" />
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined' && window.navigator?.vibrate) window.navigator.vibrate(8)
                onOpenStudyModal?.(targetDeck, 'practice')
              }}
              className="w-9 h-11 hover:bg-white/15 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
              title="Quick Practice Mode Settings"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    )
  }

  // ══════════════ SPOTLIGHT HERO REEL ══════════════
  const deckData = computeDeckData(deck, userSettings, user, estConfig)
  const {
    totalCards,
    learnedCards,
    unlearnedCards,
    dueRemaining,
    freshCount,
    previewedCount,
    practicedCount,
    reinforcedCount,
    retainedCount,
    dueRecallCount,
    masteredCount,
    hasExplicitMastered,
    pct,
    isMastered,
    estimatedMins,
    retentionRate,
    authorName,
    createdAtStr,
    deckDescription
  } = deckData

  // Mascot expression & speech - Deterministically seeded per deck with tap override
  const deckSeed = Math.abs(Number(deck.deck_id ?? deck.id ?? safeIdx))

  let baseMascot: MascotProfile = mascotConfig.sleepy[0] || SLEEPY_MASCOTS[0]
  if (isMastered) {
    baseMascot = mascotConfig.mastered[deckSeed % mascotConfig.mastered.length]
  } else if (dueRemaining === 0 && learnedCards > 0) {
    baseMascot = mascotConfig.celebrating[deckSeed % mascotConfig.celebrating.length]
  } else if (dueRemaining > 0) {
    baseMascot = mascotConfig.active[deckSeed % mascotConfig.active.length]
  }

  const currentMascot = mascotOverride || baseMascot
  const mascotImg = currentMascot.img
  const mascotHeadline = currentMascot.headline
  const mascotAlt = currentMascot.alt

  return (
    <div 
      className="flex-1 flex flex-col justify-between min-h-0 w-full p-2.5 sm:p-3 short:p-2 select-none touch-pan-y"
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* ── 2. ANIMATED DECK SLIDE (HERO STAGE + STATS + ACTIONS) ── */}
      <AnimatePresence mode="wait" custom={swipeDir}>
        <motion.div
          key={deck.deck_id ?? deck.id ?? safeIdx}
          custom={swipeDir}
          drag={isDesktop ? false : 'y'}
          dragDirectionLock={true}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={0.25}
          onDragEnd={(_, info) => {
            const swipeThreshold = 35
            const velocityThreshold = 250
            if (info.offset.y < -swipeThreshold || info.velocity.y < -velocityThreshold) {
              if (safeIdx < totalDecks - 1) nextDeck('up')
            } else if (info.offset.y > swipeThreshold || info.velocity.y > velocityThreshold) {
              if (safeIdx > 0) prevDeck('down')
            }
          }}
          variants={{
            enter: (direction: SwipeDirection) => ({
              opacity: 0,
              y: direction === 'down' ? -40 : 40,
              x: 0,
              scale: 0.98
            }),
            center: {
              opacity: 1,
              x: 0,
              y: 0,
              scale: 1,
              transition: {
                duration: 0.22,
                ease: [0.25, 1, 0.5, 1]
              }
            },
            exit: (direction: SwipeDirection) => ({
              opacity: 0,
              y: direction === 'down' ? 40 : -40,
              x: 0,
              scale: 0.98,
              transition: { duration: 0.18, ease: 'easeOut' }
            })
          }}
          initial="enter"
          animate="center"
          exit="exit"
          className="flex-1 flex flex-col justify-between gap-2.5 short:gap-1.5 min-h-0 cursor-grab active:cursor-grabbing touch-pan-y"
        >
          {/* ── 2A. CLEAN FLAT HERO CARD (HEADER + PROGRESS STRIP + MASCOT STAGE + 3x2 GRID) ── */}
          <div className="bg-white border border-slate-200/80 rounded-2xl p-3.5 sm:p-4 short:p-2.5 relative overflow-y-auto overflow-x-hidden custom-scrollbar shadow-[0_2px_12px_rgba(15,23,42,0.04)] flex-1 flex flex-col justify-between gap-2.5 short:gap-1.5 min-h-0">
            
            {/* 1. TOP HEADER + FULL-WIDTH PROGRESS STRIP */}
            <div className="w-full shrink-0 space-y-2.5 short:space-y-1.5">
              <Link
                to={`/decks/${deck.deck_id ?? deck.id}`}
                className="flex items-center justify-between gap-2 max-w-full group cursor-pointer"
              >
                <div className="flex items-center gap-2.5 short:gap-2 min-w-0">
                  <div className="w-9 h-9 short:w-7 short:h-7 rounded-xl bg-orange-50 border border-orange-200/70 text-orange-600 flex items-center justify-center shrink-0">
                    <BookOpen className="w-4 h-4 short:w-3.5 short:h-3.5 stroke-[2]" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate group-hover:text-orange-600 transition-colors">
                        {deck.title}
                      </h3>
                      {deck.level && (
                        <span className="px-1.5 py-0.2 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold shrink-0">
                          {deck.level}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-medium mt-0.5 short:hidden">
                      <span>@{authorName}</span>
                      <span>·</span>
                      <span>{createdAtStr}</span>
                    </div>
                  </div>
                </div>
                <span className="h-7 short:h-6 px-2.5 rounded-lg bg-slate-100/80 group-hover:bg-slate-200/70 text-slate-700 text-[11px] font-bold flex items-center gap-0.5 transition-colors shrink-0">
                  <span>Details</span>
                  <ChevronRight className="w-3.5 h-3.5 stroke-[2]" />
                </span>
              </Link>

              {/* Full-Width Clean Progress Bar */}
              <div className="space-y-1.5 short:space-y-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 tabular-nums">
                  <span>
                    <strong className="text-slate-800 font-bold">{learnedCards.toLocaleString()}</strong> / {totalCards.toLocaleString()} learned
                  </span>
                  <div className="flex items-center gap-2">
                    {dueRecallCount > 0 ? (
                      <span className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200/80 text-rose-600 text-[10.5px] font-bold flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>{dueRecallCount} due</span>
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[10.5px] font-bold flex items-center gap-1">
                        <Sparkles className="w-3 h-3" />
                        <span>{pct}% retained</span>
                      </span>
                    )}
                    <span className="text-orange-600 font-bold">{pct}%</span>
                  </div>
                </div>

                <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden flex gap-px">
                  {freshCount > 0 && (
                    <div style={{ width: `${(freshCount / Math.max(1, totalCards)) * 100}%` }} className="h-full bg-slate-300" title={`Fresh: ${freshCount.toLocaleString()} cards`} />
                  )}
                  {previewedCount > 0 && (
                    <div style={{ width: `${(previewedCount / Math.max(1, totalCards)) * 100}%` }} className="h-full bg-amber-400" title={`Previewed: ${previewedCount.toLocaleString()} cards`} />
                  )}
                  {practicedCount > 0 && (
                    <div style={{ width: `${(practicedCount / Math.max(1, totalCards)) * 100}%` }} className="h-full bg-sky-500" title={`Practiced: ${practicedCount.toLocaleString()} cards`} />
                  )}
                  {reinforcedCount > 0 && (
                    <div style={{ width: `${(reinforcedCount / Math.max(1, totalCards)) * 100}%` }} className="h-full bg-purple-500" title={`Reinforced: ${reinforcedCount.toLocaleString()} cards`} />
                  )}
                  {retainedCount > 0 && (
                    <div style={{ width: `${(retainedCount / Math.max(1, totalCards)) * 100}%` }} className="h-full bg-emerald-500" title={`Retained: ${retainedCount.toLocaleString()} cards`} />
                  )}
                  {dueRecallCount > 0 && (
                    <div style={{ width: `${(dueRecallCount / Math.max(1, totalCards)) * 100}%` }} className="h-full bg-rose-500" title={`Due Recall: ${dueRecallCount.toLocaleString()} cards`} />
                  )}
                </div>
              </div>
            </div>

            {/* 2. MIDDLE MASCOT STAGE: MASCOT-ANCHORED BUBBLE ON MOBILE, 50/50 SPLIT ON DESKTOP */}
            <div
              onClick={handleMascotTap}
              title="Tap Vocaburn mascot for extra motivation!"
              className="relative flex-1 min-h-0 overflow-hidden w-full flex items-stretch justify-end py-1 md:grid md:grid-cols-12 md:grid-rows-[minmax(0,1fr)] md:gap-4 md:items-center md:px-2 cursor-pointer group select-none"
            >
              {/* Left Info Column: Desktop 50% column + Mobile bottom-left Session Glance */}
              <div className="contents md:col-span-6 md:flex md:flex-col md:justify-center md:gap-3 md:min-w-0">
                {/* Desktop Speech Popup */}
                <div className="hidden md:block md:relative md:w-full bg-white/95 backdrop-blur-xs border border-slate-200/90 rounded-2xl px-4 py-3 text-left shadow-sm">
                  <p className="text-sm font-bold text-slate-700 leading-snug line-clamp-3">
                    {mascotCheer || mascotHeadline}
                  </p>
                  <span
                    aria-hidden="true"
                    className="absolute -right-1.5 top-1/2 -translate-y-1/2 w-2.5 h-2.5 bg-white border-t border-r border-slate-200/90 rotate-45 rounded-[1px]"
                  />
                </div>

                {/* Desktop-only Deck Description */}
                {deckDescription && (
                  <p className="hidden md:block text-xs text-slate-500 leading-relaxed line-clamp-2 px-0.5 text-left">
                    {deckDescription}
                  </p>
                )}

                {/* Session Glance (Bottom-Left z-10 on Mobile, side-by-side on short/square screens, 2-col grid on Desktop) */}
                <div className="absolute left-0 bottom-1.5 z-10 flex flex-col short:flex-row gap-1.5 short:gap-1 md:static md:max-w-none md:grid md:grid-cols-2 md:gap-2 pointer-events-none">
                  <div className="inline-flex items-center gap-1.5 md:gap-2 bg-slate-50/95 backdrop-blur-xs border border-slate-200/75 rounded-xl px-2.5 py-1.5 short:px-2 short:py-1 md:px-3 md:py-2 shadow-2xs">
                    <Clock className="w-3.5 h-3.5 md:w-4 md:h-4 text-amber-500 shrink-0" />
                    <div className="min-w-0 leading-tight">
                      <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">Est. Time</span>
                      <span className="block text-[11px] md:text-xs font-bold text-slate-800 tabular-nums truncate">
                        {dueRemaining > 0 ? `~${estimatedMins}m` : unlearnedCards > 0 ? `${unlearnedCards} new` : 'Caught up'}
                      </span>
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1.5 md:gap-2 bg-slate-50/95 backdrop-blur-xs border border-slate-200/75 rounded-xl px-2.5 py-1.5 short:px-2 short:py-1 md:px-3 md:py-2 shadow-2xs">
                    <Brain className="w-3.5 h-3.5 md:w-4 md:h-4 text-emerald-500 shrink-0" />
                    <div className="min-w-0 leading-tight">
                      <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">Retention</span>
                      <span className="block text-[11px] md:text-xs font-bold text-slate-800 tabular-nums truncate">
                        {retentionRate}%
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Mascot Stage: 100% full height & width; on Mobile the speech bubble anchors directly to Mascot's bounding box */}
              <div className="self-stretch min-h-0 max-h-full w-full flex items-center justify-end md:col-span-6 md:justify-center">
                <div className="relative inline-flex h-full max-h-full items-center justify-end">
                  {/* Mobile Speech Popup anchored right beside Mascot's head */}
                  <div className="md:hidden absolute right-[86%] top-2 z-10 w-max max-w-[155px] sm:max-w-[220px] bg-white/95 backdrop-blur-xs border border-slate-200/90 rounded-2xl px-3 py-1.5 text-left shadow-sm">
                    <p className="text-[11px] sm:text-xs font-bold text-slate-700 leading-snug line-clamp-3">
                      {mascotCheer || mascotHeadline}
                    </p>
                    <span
                      aria-hidden="true"
                      className="absolute -right-1.5 top-3.5 w-2.5 h-2.5 bg-white border-t border-r border-slate-200/90 rotate-45 rounded-[1px]"
                    />
                  </div>
                  <motion.img
                    key={mascotImg}
                    initial={{ scale: 0.88, opacity: 0, rotate: -3 }}
                    animate={{ scale: 1, opacity: 1, rotate: 0 }}
                    transition={{ type: 'spring', stiffness: 350, damping: 22 }}
                    src={mascotImg.startsWith('/mascot/') ? `${mascotImg}?v=3` : mascotImg}
                    alt={mascotAlt}
                    className="h-full max-h-full w-auto max-w-full object-contain drop-shadow-lg transition-transform group-hover:scale-105 active:scale-95"
                  />
                </div>
              </div>
            </div>

            {/* 3. BOTTOM FULL-WIDTH 3x2 CARD PROGRESSION GRID */}
            <div className="w-full shrink-0 space-y-1.5 short:space-y-1 text-left">
              <div className="flex items-center justify-between px-0.5 short:hidden">
                <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                  Card Progression
                </span>
                <span className="text-[9.5px] font-medium text-slate-400 tabular-nums">
                  {totalCards.toLocaleString()} total
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5 sm:gap-2 short:gap-1">
                <div className="bg-slate-50/70 border border-slate-200/60 rounded-xl px-2.5 py-1.5 short:py-1 2xl:py-2.5">
                  <div className="flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300 shrink-0" />
                    <span className="text-[9.5px] font-semibold text-slate-500 truncate">Fresh</span>
                  </div>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 tabular-nums block leading-tight mt-0.5">{freshCount.toLocaleString()}</span>
                </div>

                <div className="bg-slate-50/70 border border-slate-200/60 rounded-xl px-2.5 py-1.5 short:py-1 2xl:py-2.5">
                  <div className="flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                    <span className="text-[9.5px] font-semibold text-slate-500 truncate">Previewed</span>
                  </div>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 tabular-nums block leading-tight mt-0.5">{previewedCount.toLocaleString()}</span>
                </div>

                <div className="bg-slate-50/70 border border-slate-200/60 rounded-xl px-2.5 py-1.5 short:py-1 2xl:py-2.5">
                  <div className="flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />
                    <span className="text-[9.5px] font-semibold text-slate-500 truncate">Practiced</span>
                  </div>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 tabular-nums block leading-tight mt-0.5">{practicedCount.toLocaleString()}</span>
                </div>

                <div className="bg-slate-50/70 border border-slate-200/60 rounded-xl px-2.5 py-1.5 short:py-1 2xl:py-2.5">
                  <div className="flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-purple-500 shrink-0" />
                    <span className="text-[9.5px] font-semibold text-slate-500 truncate">Reinforced</span>
                  </div>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 tabular-nums block leading-tight mt-0.5">{reinforcedCount.toLocaleString()}</span>
                </div>

                <div className="bg-slate-50/70 border border-slate-200/60 rounded-xl px-2.5 py-1.5 short:py-1 2xl:py-2.5">
                  <div className="flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                    <span className="text-[9.5px] font-semibold text-slate-500 truncate">Retained</span>
                  </div>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 tabular-nums block leading-tight mt-0.5">{retainedCount.toLocaleString()}</span>
                </div>

                <div className={cn(
                  "rounded-xl px-2.5 py-1.5 short:py-1 2xl:py-2.5 border transition-colors",
                  dueRecallCount > 0
                    ? "bg-rose-50/80 border-rose-200/80"
                    : "bg-slate-50/70 border-slate-200/60"
                )}>
                  <div className="flex items-center gap-1">
                    <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", dueRecallCount > 0 ? "bg-rose-500 animate-pulse" : "bg-slate-300")} />
                    <span className={cn("text-[9.5px] font-semibold truncate", dueRecallCount > 0 ? "text-rose-600" : "text-slate-500")}>Due Recall</span>
                  </div>
                  <span className={cn("text-xs sm:text-sm font-bold tabular-nums block leading-tight mt-0.5", dueRecallCount > 0 ? "text-rose-700" : "text-slate-900")}>{dueRecallCount.toLocaleString()}</span>
                </div>
              </div>
            </div>
          </div>

          {/* ── 2B. DUAL STUDY ACTIONS (INSTANT PLAY + QUICK MODE POPUP) ── */}
          <div className="shrink-0">
            {renderDualActions(deck, deckData)}
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
