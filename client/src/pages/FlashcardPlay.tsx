import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import confetti from 'canvas-confetti'
import { triggerCelebrationSparkles } from '@/utils/celebration'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { Flame, Trophy, Check, X, Sparkles, Play, Target, HelpCircle, Sliders, Lock } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import axios from 'axios'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'
import { useAppStore } from '@/store/useAppStore'
import { playCorrectSound, playIncorrectSound, speakWithEdgeTTS, cancelAllAudio, preloadAudioUrls } from '@/lib/audio'
import { triggerHaptic } from '@/lib/haptic'
import { parseBBCodeToHtml } from '@/lib/text'
import { compileGrammarBackFormula } from '@/lib/grammar-formula'
import { normalizePlayCards, mergePlayStateIntoCards, filterCardsBySubLesson } from '@/lib/cardNormalizer'
import { getCachedDeck, setCachedDeck, invalidateDeckCache } from '@/lib/deckCache'
import { scheduleIdlePrefetch } from '@/lib/playBatchPrefetch'
import {
  parseUTCDate,
        getCardBoxId,
    formatHeaderTime,
  getFSRSIntervals
} from '@/lib/flashcard-utils'
import type { Option, Question } from '@/types/flashcard'
import { TypewriterText } from '@/components/TypewriterText'
import { PracticeSetupScreen } from '@/components/PracticeSetupScreen'
import { usePracticeAudio } from '@/hooks/usePracticeAudio'
import { useSessionStats } from '@/hooks/useSessionStats'
import { usePracticeMode } from '@/hooks/usePracticeMode'
import { resolveMediaUrl } from '@/components/common/MediaUrlInput'
import { splitImageUrls } from '@/lib/image-utils'
import { usePlaySettings } from '@/hooks/usePlaySettings'
import { PlaySessionSummary } from '@/components/PlaySessionSummary'
import { type PipelineStepStatus } from '@/components/StudyHeaderTracker'
import {
  SessionLoadingScreen,
  FsrsCompleteScreen,
  FloatingToasts,
  SessionStatsWidget,
  FlashcardHeader,
  FlashcardActionDock,
  FlashcardQuickControlsSheet,
  Flashcard3DCard,
  FlashcardDesktopLeftAside,
  FlashcardDesktopRightAside,
  FlashcardModalsContainer,
  CardStatsModal,
  DeckLifecycleStatsModal
} from '@/components/flashcard'
import LearningInsightsModal from '@/components/LearningInsightsModal'
import { useLeaderboard } from '@/hooks/useLeaderboard'
import { useCardAI } from '@/hooks/useCardAI'
import { useFlashcardGestures } from '@/hooks/useFlashcardGestures'
import { useFlashcardKeyboard } from '@/hooks/useFlashcardKeyboard'

interface LocalNextCardParams {
  questions: any[]
  mode: string
  scope: 'all' | 'review' | 'new'
  stepType?: string
  answeredIndexes: number[]
  answeredIds: (number | string)[]
  currentIndex: number
  currentCardId?: number | string | null
  randomEnabled: boolean
  roadmapStatus?: any
}

function formatDurationShortLocal(waitSec: number): string {
  const hours = Math.floor(waitSec / 3600)
  const minutes = Math.floor((waitSec % 3600) / 60)
  const days = Math.floor(hours / 24)
  if (days > 0) {
    const remH = hours % 24
    return remH > 0 ? `${days}d ${remH}h` : `${days}d`
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  }
  return `${Math.max(1, minutes)}m`
}

function pickRandomItem<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

/**
 * Selects the next card synchronously in browser memory when the full deck
 * is loaded, matching play_session.py rules to avoid blocking network hops on Next.
 */
function pickNextCardLocal({
  questions,
  mode,
  scope,
  stepType,
  answeredIndexes,
  answeredIds,
  currentIndex,
  randomEnabled,
  roadmapStatus,
}: LocalNextCardParams): any | null {
  const total = questions?.length || 0
  if (total === 0) return null

  const targetMode = mode === 'roadmap' && stepType ? stepType : mode
  const answeredIdSet = new Set(answeredIds || [])
  const answeredIdxSet = new Set(answeredIndexes || [])
  const hasAnsweredIds = answeredIdSet.size > 0
  const isAnswered = (idx: number, q: any) =>
    hasAnsweredIds ? answeredIdSet.has(q?.id) || answeredIdxSet.has(idx) : answeredIdxSet.has(idx)

  if (targetMode === 'skim' || targetMode === 'speed_skim' || targetMode === 'flip') {
    if (mode === 'roadmap' && stepType === 'speed_skim') {
      const allNew: number[] = []
      const unansweredNew: number[] = []
      for (let idx = 0; idx < total; idx++) {
        const q = questions[idx]
        if (!q || q.is_ignored) continue
        const isLearned = Boolean(q.fsrs?.last_review || (q.fsrs?.state !== undefined && q.fsrs?.state > 0))
        if (!isLearned) {
          allNew.push(idx)
          if (!isAnswered(idx, q)) unansweredNew.push(idx)
        }
      }
      if (unansweredNew.length > 0) {
        const nonCurrent = unansweredNew.filter((idx) => idx !== currentIndex)
        const pool = nonCurrent.length > 0 ? nonCurrent : unansweredNew
        const chosen = randomEnabled
          ? pickRandomItem(pool)
          : (pool.find((idx) => idx > currentIndex) ?? pool[0])
        return { next_index: chosen, card_id: questions[chosen]?.id, phase: 'speed_skim' }
      }
      if (allNew.length > 0) {
        const nonCurrent = allNew.filter((idx) => idx !== currentIndex)
        const pool = nonCurrent.length > 0 ? nonCurrent : allNew
        const chosen = randomEnabled
          ? pickRandomItem(pool)
          : (pool.find((idx) => idx > currentIndex) ?? pool[0])
        return { next_index: chosen, card_id: questions[chosen]?.id, phase: 'speed_skim' }
      }
      return {
        next_index: -1,
        phase: 'completed',
        is_all_completed: true,
        message: 'All new cards skimmed!',
      }
    }

    const allNonIgnored: number[] = []
    const learnedAll: number[] = []
    const newAll: number[] = []
    for (let idx = 0; idx < total; idx++) {
      const q = questions[idx]
      if (!q || q.is_ignored) continue
      allNonIgnored.push(idx)
      const isLearned = Boolean(q.fsrs?.last_review || (q.fsrs?.state !== undefined && q.fsrs?.state > 0))
      if (isLearned) learnedAll.push(idx)
      else newAll.push(idx)
    }

    let scopePool = allNonIgnored
    if ((scope === 'review' || (scope as string) === 'due') && learnedAll.length > 0) {
      scopePool = learnedAll
    } else if (scope === 'new' && newAll.length > 0) {
      scopePool = newAll
    }

    const unansweredAll = scopePool.filter((idx) => !isAnswered(idx, questions[idx]))
    if (unansweredAll.length > 0) {
      const nonCurrent = unansweredAll.filter((idx) => idx !== currentIndex)
      const candidates = nonCurrent.length > 0 ? nonCurrent : unansweredAll
      const isFirstPick = (answeredIndexes?.length || 0) === 0 && (answeredIds?.length || 0) === 0
      const chosen = randomEnabled
        ? pickRandomItem(candidates)
        : isFirstPick
          ? candidates[0]
          : (candidates.find((idx) => idx > currentIndex) ?? candidates[0])
      return { next_index: chosen, card_id: questions[chosen]?.id, phase: 'skim' }
    }

    let allCandidates = scopePool.filter((idx) => idx !== currentIndex)
    if (allCandidates.length === 0) allCandidates = scopePool
    if (allCandidates.length === 0) allCandidates = allNonIgnored
    if (allCandidates.length === 0) allCandidates = [0]

    const chosen = randomEnabled
      ? pickRandomItem(allCandidates)
      : (allCandidates.find((idx) => idx > currentIndex) ?? allCandidates[0])
    return { next_index: chosen, card_id: questions[chosen]?.id, phase: 'skim' }
  }

  if (targetMode === 'fsrs' || targetMode === 'fsrs_review') {
    const isRoadmapReview = targetMode === 'fsrs_review' || mode === 'roadmap'
    const nowMs = Date.now()
    const nowUtc = new Date(nowMs)
    const todayStartUtc = Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate(), 0, 0, 0, 0)
    const todayEndUtc = todayStartUtc + 86400000

    let cutoffTimeMs = nowMs
    if (isRoadmapReview) {
      const pipeline = roadmapStatus?.pipeline || []
      const fsrsStep = pipeline.find((st: any) => st.type === 'fsrs_review')
      let overdueDays = 1
      if (fsrsStep) {
        if (fsrsStep.overdue_days !== undefined) {
          overdueDays = Math.max(1, Number(fsrsStep.overdue_days) || 1)
        } else if (fsrsStep.overdue_hours !== undefined) {
          overdueDays = Math.max(1, Math.round((Number(fsrsStep.overdue_hours) || 24) / 24))
        }
      }
      cutoffTimeMs = todayEndUtc - (overdueDays - 1) * 86400000
    }

    const dueCards: { idx: number; dueMs: number | null; stability: number }[] = []
    const allNewCards: number[] = []
    const allLearnedCards: { idx: number; dueMs: number | null; stability: number }[] = []
    let minFutureDueMs: number | null = null

    for (let idx = 0; idx < total; idx++) {
      const q = questions[idx]
      if (!q || q.is_ignored) continue
      const m = q.fsrs
      if (!m || (m.state === 0 && !m.last_review)) {
        allNewCards.push(idx)
        continue
      }

      const dueMs = m.due ? parseUTCDate(m.due).getTime() : null
      const stability = Number(m.stability) || 0
      const info = { idx, dueMs, stability }
      allLearnedCards.push(info)

      if (isRoadmapReview) {
        if (m.first_learned && parseUTCDate(m.first_learned).getTime() >= todayStartUtc) continue
        if (m.last_review && parseUTCDate(m.last_review).getTime() >= todayStartUtc) continue
      }

      if (dueMs !== null) {
        if (dueMs <= cutoffTimeMs) {
          dueCards.push(info)
        } else if (minFutureDueMs === null || dueMs < minFutureDueMs) {
          minFutureDueMs = dueMs
        }
      }
    }

    const unansweredDue = dueCards.filter((c) => !isAnswered(c.idx, questions[c.idx]))
    if (unansweredDue.length > 0) {
      const nonCurrent = unansweredDue.filter((c) => c.idx !== currentIndex)
      const candidates = nonCurrent.length > 0 ? nonCurrent : unansweredDue
      const isFirstPick = (answeredIndexes?.length || 0) === 0 && (answeredIds?.length || 0) === 0

      let selected = candidates[0]
      if (randomEnabled) {
        if (isFirstPick && candidates.length > 1) {
          const nonFirst = candidates.filter((c) => c.idx !== 0 && c.idx !== candidates[0].idx)
          selected = pickRandomItem(nonFirst.length > 0 ? nonFirst : candidates)
        } else {
          selected = pickRandomItem(candidates)
        }
      } else {
        candidates.sort((a, b) => a.stability - b.stability || (a.dueMs ?? nowMs) - (b.dueMs ?? nowMs))
        selected = candidates[0]
      }

      return {
        next_index: selected.idx,
        card_id: questions[selected.idx]?.id,
        phase: 'review',
        due_count: unansweredDue.length,
        total_due: dueCards.length,
        unlearned_count: allNewCards.length,
        total_cards: total,
        learned_cards: allLearnedCards.length,
      }
    }

    if (isRoadmapReview) {
      const fallbackDue = minFutureDueMs ?? allLearnedCards[0]?.dueMs ?? null
      const waitSec = fallbackDue ? Math.max(60, Math.floor((fallbackDue - nowMs) / 1000)) : 600
      const waitText = fallbackDue ? formatDurationShortLocal(waitSec) : 'No cards due'
      return {
        next_index: -1,
        phase: 'completed',
        is_all_completed: true,
        next_due_in_seconds: waitSec,
        next_due_text: waitText,
        next_due_date: fallbackDue ? new Date(fallbackDue).toISOString() : null,
        due_count: 0,
        total_due: dueCards.length,
        unlearned_count: allNewCards.length,
        total_cards: total,
        learned_cards: allLearnedCards.length,
        message: allLearnedCards.length > 0 ? 'All due review cards completed!' : 'No cards due for review in this deck!',
      }
    }

    if (allNewCards.length > 0) {
      const unansweredNew = allNewCards.filter((idx) => !isAnswered(idx, questions[idx]))
      if (unansweredNew.length > 0) {
        const isFirstPick = (answeredIndexes?.length || 0) === 0 && (answeredIds?.length || 0) === 0
        const nonCurrent = unansweredNew.filter((idx) => idx !== currentIndex)
        const pool = nonCurrent.length > 0 ? nonCurrent : unansweredNew
        let nextIdx: number
        if (randomEnabled) {
          if (isFirstPick && pool.length > 1) {
            const nonFirst = pool.filter((idx) => idx !== 0 && idx !== pool[0])
            nextIdx = pickRandomItem(nonFirst.length > 0 ? nonFirst : pool)
          } else {
            nextIdx = pickRandomItem(pool)
          }
        } else {
          nextIdx = pool.find((idx) => idx > currentIndex) ?? pool[0]
        }

        return {
          next_index: nextIdx,
          card_id: questions[nextIdx]?.id,
          phase: 'new',
          due_count: 0,
          total_due: dueCards.length,
          unlearned_count: allNewCards.length,
          total_cards: total,
          learned_cards: allLearnedCards.length,
        }
      }
    }

    const fallbackDue = minFutureDueMs ?? allLearnedCards[0]?.dueMs ?? null
    const waitSec = fallbackDue ? Math.max(60, Math.floor((fallbackDue - nowMs) / 1000)) : 600
    const waitText = fallbackDue ? formatDurationShortLocal(waitSec) : '10m'
    return {
      next_index: -1,
      phase: 'completed',
      is_all_completed: true,
      next_due_in_seconds: waitSec,
      next_due_text: waitText,
      next_due_date: fallbackDue ? new Date(fallbackDue).toISOString() : null,
      due_count: 0,
      total_due: dueCards.length,
      unlearned_count: allNewCards.length,
      total_cards: total,
      learned_cards: allLearnedCards.length,
      message: 'All cards in deck learned and no cards due for review!',
    }
  }

  return null
}

export default function FlashcardPlay() {
  const { id, mode, subMode } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const subCol = searchParams.get('sub_col')
  const subVal = searchParams.get('sub_val')
  const { user, gamify, setUser, setGamify, addXp } = useAppStore()

  const [isHeaderSurging, setIsHeaderSurging] = useState(false)

  const roadmapStatus: any = null
  const refetchRoadmap = async (): Promise<any> => null
  const nextActionUrl = ''
  const nextActionLabel = ''
  
  const { userSettings, updateUserSettings } = useAppStore()
  const [session, setSession] = useState<any>(null)
  const [currentIndex, setCurrentIndex] = useState(-1)
  const [showAbsoluteFirst, setShowAbsoluteFirst] = useState(false)
  const [showAbsoluteLast, setShowAbsoluteLast] = useState(false)
  const [isUtilityMenuOpen, setIsUtilityMenuOpen] = useState(false)

  useEffect(() => {
    if (id && id !== 'quick' && !isNaN(Number(id))) {
      const timer = setTimeout(() => {
        updateUserSettings({ last_deck_id: Number(id) });
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [id]);

  useEffect(() => {
    if (!isUtilityMenuOpen) return;
    const handleGlobalClick = () => setIsUtilityMenuOpen(false);
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, [isUtilityMenuOpen]);

  useEffect(() => {
    setShowAbsoluteFirst(false)
    setShowAbsoluteLast(false)
  }, [currentIndex])

  // Asset preloading for the next 2-3 cards (image & audio) to ensure instant playback without delay
  useEffect(() => {
    if (!session?.questions || currentIndex < 0) return;
    const total = session.questions.length;
    const preloadAheadCount = 3; // Preload up to 3 cards ahead

    const audioUrlsToPreload: string[] = [];
    const imgUrlsToPreload: string[] = [];

    for (let offset = 1; offset <= preloadAheadCount; offset++) {
      const targetIdx = currentIndex + offset;
      if (targetIdx >= total) break;
      const q = session.questions[targetIdx];
      if (!q) continue;

      // Extract all audio URLs from standard and custom columns
      const cardAudioUrls = [
        resolveMediaUrl(q.front_audio_url),
        resolveMediaUrl(q.back_audio_url),
        resolveMediaUrl(q.audio),
        ...(q.others ? Object.entries(q.others)
            .filter(([k, v]) => (k.includes('audio') || k.includes('sound')) && typeof v === 'string')
            .map(([, v]) => resolveMediaUrl(v as string)) : [])
      ].filter(Boolean) as string[];

      audioUrlsToPreload.push(...cardAudioUrls);

      // Extract image URLs
      const rawImgs = [
        q.image,
        q.front_img,
        q.back_img,
        ...(q.others ? Object.entries(q.others)
            .filter(([k, v]) => (k.includes('img') || k.includes('image') || k.includes('pic')) && typeof v === 'string')
            .map(([, v]) => v as string) : [])
      ];
      const cardImgUrls = rawImgs
        .flatMap(img => splitImageUrls(img))
        .map(url => resolveMediaUrl(url))
        .filter(Boolean) as string[];

      imgUrlsToPreload.push(...cardImgUrls);
    }

    if (audioUrlsToPreload.length > 0) {
      preloadAudioUrls(audioUrlsToPreload);
    }

    imgUrlsToPreload.forEach(url => {
      try {
        const img = new window.Image();
        img.src = url;
      } catch (e) {
        // Silently ignore
      }
    });
  }, [currentIndex, session?.questions]);
  const currentQuestion: Question | null = session?.questions?.[currentIndex] || null
  const [selectedOption, setSelectedOption] = useState<number | null>(null)
  const [showFeedback, setShowFeedback] = useState(false)
  const [isFlipped, setIsFlipped] = useState(false)
  const [zoomedImage, setZoomedImage] = useState<string | null>(null)
  const [badgeVisible, setBadgeVisible] = useState(false)
  const [badgeMessage, setBadgeMessage] = useState("")
  const [isSelectMode, setIsSelectMode] = useState(false)
  
  // Toast Notification System
  const [localToast, setLocalToast] = useState<{
    visible: boolean;
    message: string;
    type: 'success' | 'warning' | 'error' | 'info';
  }>({ visible: false, message: '', type: 'success' })

  const showLocalToast = (message: string, type: 'success' | 'warning' | 'error' | 'info' = 'success') => {
    setLocalToast({ visible: true, message, type })
    setTimeout(() => {
      setLocalToast(prev => ({ ...prev, visible: false }))
    }, 4000)
  }
  
  const mainTab = 'fsrs' as 'fsrs' | 'practice'
  const setMainTab = (tab: 'fsrs' | 'practice') => {}

  // --- Custom Hooks ---


  const {
    streak,
    setStreak,
    sessionXP,
    setSessionXP,
    xpFloat,
    setXpFloat,
    milestonesHit,
    setMilestonesHit,
    goalToast,
    setGoalToast,
    activeMilestone,
    setActiveMilestone,
    answerContext,
    setAnswerContext,
    resetStats,
    updateXPFlow,
    triggerStreakConfetti,
    checkSessionMilestones,
    showGoalToastUpdate
  } = useSessionStats()

  const {
    practiceSubMode,
    setPracticeSubMode,
    practiceRange,
    setPracticeRange,
    practiceNeedsSetup,
    setPracticeNeedsSetup,
    practiceDisabled,
    setPracticeDisabled,
    setupPairs,
    setSetupPairs,
    setupNumChoices,
    setSetupNumChoices,
    typingInput,
    setTypingInput,
    typingFeedback,
    setTypingFeedback,
    currentPracticeData,
    setCurrentPracticeData,
    modeSettings,
    setModeSettings,
    practiceTotalAnswered,
    setPracticeTotalAnswered,
    practiceCorrectCount,
    setPracticeCorrectCount,
    practiceAnswers,
    setPracticeAnswers,
    generatePracticeQuestion,
    resetPractice
  } = usePracticeMode(session, currentIndex, mainTab)

  const {
    sfxEnabled,
    setSfxEnabled,
    quickLearnEnabled,
    setQuickLearnEnabled,
    autoNextDelay,
    setAutoNextDelay,
    autoFrontDelay,
    setAutoFrontDelay,
    autoBackDelay,
    setAutoBackDelay,
    hapticEnabled,
    setHapticEnabled,
    showImages,
    setShowImages,
    showFsrs,
    setShowFsrs,
    randomEnabled,
    setRandomEnabled,
    autoPlayAudio,
    setAutoPlayAudio,
    learningMode,
    setLearningMode,
    frontValign,
    setFrontValign,
    frontHalign,
    setFrontHalign,
    frontFontSize,
    setFrontFontSize,
    backValign,
    setBackValign,
    backHalign,
    setBackHalign,
    backFontSize,
    setBackFontSize,
    cardFlipTrigger: deckCardFlipTrigger,
    setCardFlipTrigger,
    cardRatingMode: deckCardRatingMode,
    setCardRatingMode,
    showActionDock,
    setShowActionDock,
    swipeToRate,
    setSwipeToRate,
    audioSpeed,
    setAudioSpeed,
    flipSides,
    setFlipSides,
    backPages,
    tapToFlip: deckTapToFlip,
    setTapToFlip,
    showBottomNavTabs,
    setShowBottomNavTabs,
    creatorDefaults,
    isCustomized,
    settingOrigin,
    syncStudySettings,
    saveGeneralSettings,
    resetToCreatorDefaults,
    saveAsCreatorDefaults
  } = usePlaySettings(id || '', modeSettings, setModeSettings);

  const tapToFlip = deckTapToFlip ?? true;
  const effectiveCardFlipTrigger = tapToFlip ? 'both' : 'button_only';

  const effectiveCardRatingMode: 'both' | 'swipe_4way' | 'buttons' =
    (deckCardRatingMode as any) || (showActionDock && swipeToRate ? 'both' : showActionDock ? 'buttons' : 'swipe_4way');
  const effectiveShowFsrs = showFsrs;

  const [showFurigana, setShowFurigana] = useState<boolean>(() => {
    const val = (userSettings as any)?.show_furigana;
    return val === undefined ? true : Boolean(val);
  });

  useEffect(() => {
    const val = (session as any)?.effective_study_settings?.show_furigana ?? (userSettings as any)?.show_furigana;
    if (val !== undefined) {
      setShowFurigana(Boolean(val));
    }
  }, [(session as any)?.effective_study_settings?.show_furigana, (userSettings as any)?.show_furigana]);

  const handleToggleFurigana = useCallback(() => {
    const nextVal = !showFurigana;
    setShowFurigana(nextVal);
    saveGeneralSettings({ show_furigana: nextVal } as any);
    showLocalToast(nextVal ? "Furigana: ON (あ)" : "Furigana: OFF", "info");
  }, [showFurigana, saveGeneralSettings, showLocalToast]);

  const handleToggleBottomNavTabs = useCallback(() => {
    const nextVal = !showBottomNavTabs;
    setShowBottomNavTabs(nextVal);
    showLocalToast(nextVal ? "Bottom Navigation Tabs: SHOWN" : "Bottom Navigation Tabs: HIDDEN (Clean Single-Row Dock)", "info");
  }, [showBottomNavTabs, setShowBottomNavTabs, showLocalToast]);

  const handleToggleActionDock = useCallback(() => {
    if (showActionDock && !swipeToRate) {
      showLocalToast("Cannot hide Rating Buttons while Swipe to Rate is disabled. At least one rating method must remain active!", "warning");
      return;
    }
    const nextDock = !showActionDock;
    const nextRatingMode = nextDock ? (swipeToRate ? 'both' : 'buttons') : 'swipe_4way';
    saveGeneralSettings({ card_rating_mode: nextRatingMode, show_action_dock: nextDock });
    showLocalToast(nextDock ? "Rating Buttons: ON" : "Rating Buttons: OFF", "info");
  }, [showActionDock, swipeToRate, saveGeneralSettings, showLocalToast]);

  const handleToggleSwipeToRate = useCallback(() => {
    if (swipeToRate && !showActionDock) {
      showLocalToast("Cannot disable Swipe to Rate while Rating Buttons are hidden. At least one rating method must remain active!", "warning");
      return;
    }
    const nextSwipe = !swipeToRate;
    const nextRatingMode = nextSwipe ? (showActionDock ? 'both' : 'swipe_4way') : 'buttons';
    saveGeneralSettings({ card_rating_mode: nextRatingMode, swipe_to_rate: nextSwipe });
    showLocalToast(nextSwipe ? "Swipe to Rate: ON" : "Swipe to Rate: OFF", "info");
  }, [swipeToRate, showActionDock, saveGeneralSettings, showLocalToast]);

  const handleCycleRatingMode = useCallback(() => {
    let nextMode: 'both' | 'swipe_4way' | 'buttons' = 'both';
    let nextDock = true;
    let nextSwipe = true;

    if (effectiveCardRatingMode === 'both') {
      nextMode = 'swipe_4way';
      nextDock = false;
      nextSwipe = true;
    } else if (effectiveCardRatingMode === 'swipe_4way') {
      nextMode = 'buttons';
      nextDock = true;
      nextSwipe = false;
    } else {
      nextMode = 'both';
      nextDock = true;
      nextSwipe = true;
    }

    saveGeneralSettings({ card_rating_mode: nextMode, show_action_dock: nextDock, swipe_to_rate: nextSwipe });

    const toastLabel = nextMode === 'both' ? 'Both (Buttons & Swipe)' : nextMode === 'swipe_4way' ? 'Swipe Gestures Only' : 'Buttons Only';
    showLocalToast(`Rating Mode: ${toastLabel}`, "info");
  }, [effectiveCardRatingMode, saveGeneralSettings, showLocalToast]);

  const {
    playCardAudio,
    stopAudio,
    activeAudioRef,
    isLoadingAudio,
    isPlayingAudio
  } = usePracticeAudio({
    currentQuestion,
    session,
    practiceSettings: modeSettings,
    audioSpeed
  })

  const [initialTotalXP, setInitialTotalXP] = useState(0)
  const [comboStreak, setComboStreak] = useState(0)
  const timeLeftRef = useRef(0)
  const sessionStudyTimeRef = useRef(0)
  const [initialTodayXP, setInitialTodayXP] = useState(0)
  const [initialTodayTime, setInitialTodayTime] = useState(0)
  const [initialAllTimeTime, setInitialAllTimeTime] = useState(0)
  const scoreMode = userSettings.score_mode || 'all'
  const timeMode = userSettings.time_mode || 'card'

  const toggleScoreMode = () => {
    const nextMode = scoreMode === 'all' ? 'today' : 'all'
    updateUserSettings({ score_mode: nextMode })
  }

  const toggleTimeMode = () => {
    let nextMode: 'card' | 'today' | 'all' = 'today'
    if (timeMode === 'card') nextMode = 'today'
    else if (timeMode === 'today') nextMode = 'all'
    else nextMode = 'card'
    updateUserSettings({ time_mode: nextMode })
  }

  const {
    isAskingAI,
    personalNote,
    setPersonalNote,
    isEditingNote,
    setIsEditingNote,
    isEditingAI,
    setIsEditingAI,
    isEditingInsight,
    setIsEditingInsight,
    insightInput,
    setInsightInput,
    aiInput,
    setAiInput,
    isEditingPrompt,
    setIsEditingPrompt,
    promptInput,
    setPromptInput,
    fetchNote,
    saveNote,
    askAI,
    savePrompt,
    clearAIExplanation,
    getInsightText,
    saveInsight
  } = useCardAI({
    deckId: id,
    session,
    setSession,
    currentQuestion,
    currentIndex
  })

  const [isCopyMenuOpen, setIsCopyMenuOpen] = useState(false)
  const [isCopied, setIsCopied] = useState(false)
  const [isMapOpen, setIsMapOpen] = useState(false)
  const [mobileMapFilterMode, setMobileMapFilterMode] = useState<'all' | 'unseen' | 'learning' | 'mastered' | 'hard' | 'starred' | 'ignored'>('all')
  const [isStatsOpen, setIsStatsOpen] = useState(false)
  const [activeStatsTab, setActiveStatsTab] = useState<'performance' | 'goals' | 'leaderboard'>('performance')
  const [dailyComparisonData, setDailyComparisonData] = useState<any[] | null>(null)
  const [dailyComparisonAvg, setDailyComparisonAvg] = useState<any | null>(null)
  const [isDailyComparisonLoading, setIsDailyComparisonLoading] = useState(true)
  const [isQuitModalOpen, setIsQuitModalOpen] = useState(false)
  const [activeFeedbackTab, setActiveFeedbackTab] = useState<'stats' | 'insight' | 'note' | 'community'>('stats')
  const [previewInsightCard, setPreviewInsightCard] = useState<any | null>(null)
  const [previewInsightTab, setPreviewInsightTab] = useState<'insight' | 'note' | 'social' | 'stats'>('insight')

  const handleOpenInsights = (card: any = currentQuestion, tab: 'insight' | 'content' | 'note' | 'social' | 'community' | 'stats' = 'insight') => {
    const resolvedTab = (tab === 'content' ? 'insight' : (tab === 'community' ? 'social' : tab)) as 'insight' | 'note' | 'social' | 'stats';
    setPreviewInsightTab(resolvedTab);
    setPreviewInsightCard(card || currentQuestion);
  };

  const [isCardStatsOpen, setIsCardStatsOpen] = useState(false)
  const [isDeckLifecycleStatsOpen, setIsDeckLifecycleStatsOpen] = useState(false)

  const handleOpenCardHub = (subTab: 'stats' | 'insight' | 'content' | 'note' | 'social' | 'community' = 'insight') => {
    if (subTab === 'stats') {
      setIsCardStatsOpen(true);
      return;
    }
    handleOpenInsights(currentQuestion, subTab as any);
  };
  const [isEditModalOpen, setIsEditModalOpen] = useState(false)
  const [isSavingEdit, setIsSavingEdit] = useState(false)
  const [activeMasteryUpgrade, setActiveMasteryUpgrade] = useState<any | null>(null)
  const [editFormData, setEditFormData] = useState<any>(null)
  const [sessionAnswers, setSessionAnswers] = useState<Record<number, number | number[]>>({})
  
  // ── Engagement State ──
  const [isSessionSummaryOpen, setIsSessionSummaryOpen] = useState(false)
  const [activeGoal, setActiveGoal] = useState<any>(null)
  const [isLimitlessStrike, setIsLimitlessStrike] = useState(false)
  const [activeMode, setActiveMode] = useState<string>(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const rawUrlMode = searchParams.get('mode');
    const urlMode = (rawUrlMode === 'speed_skim' || rawUrlMode === 'flip') ? 'skim' : rawUrlMode;
    if (urlMode === 'new' || urlMode === 'fsrs' || urlMode === 'roadmap' || urlMode === 'review' || urlMode === 'skim' || urlMode === 'autoplay') {
      return urlMode;
    }
    return 'fsrs';
  })

  // Card Scope state for Skim and AutoPlay ('all' | 'review' | 'new')
  const [cardScope, setCardScope] = useState<'all' | 'review' | 'new'>(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const scopeParam = searchParams.get('scope') || searchParams.get('filter');
    if (scopeParam === 'review' || scopeParam === 'due') return 'review';
    if (scopeParam === 'new') return 'new';
    return 'all';
  });

  const paginationRef = useRef<{ total: number; offset: number; limit: number; has_more: boolean; next_offset: number } | null>(null);
  const isFetchingNextBatchRef = useRef<boolean>(false);
  const playBatchSeedRef = useRef<number>(Math.floor(Math.random() * 1000000));
  const playBatchContextRef = useRef<any>(null);
  const fullDeckCacheMetaRef = useRef<any>(null);
  const sessionQuestionsRef = useRef<any[]>([]);
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [loadingStatus, setLoadingStatus] = useState('Connecting to server...');

  useEffect(() => {
    sessionQuestionsRef.current = session?.questions || [];
  }, [session?.questions]);

  const isCardReview = useCallback((q: any) => {
    if (!q || q.is_ignored) return false;
    // Card has officially entered FSRS spaced repetition
    const hasReviewed = Boolean(q.fsrs?.last_review || (q.fsrs?.state !== undefined && q.fsrs?.state > 0));
    if (!hasReviewed) return false;

    // Check if card is currently due for review right now (due <= Date.now())
    if (q.fsrs?.due) {
      return parseUTCDate(q.fsrs.due).getTime() <= Date.now();
    }
    return false;
  }, []);

  const isCardNew = useCallback((q: any) => {
    if (!q || q.is_ignored) return false;
    // INVARIANT: If a card has NOT been rated/reviewed in FSRS yet,
    // it MUST be pulled out for initial learning & evaluation in FSRS,
    // regardless of whether it was fresh, previewed, practiced, or drilled in Hybrid!
    const hasReviewed = Boolean(q.fsrs?.last_review || (q.fsrs?.state !== undefined && q.fsrs?.state > 0));
    return !hasReviewed;
  }, []);

  const isCardMatchingScope = useCallback((q: any, scope: 'all' | 'review' | 'new') => {
    if (!q) return false;
    if (scope === 'all') return true;
    if (scope === 'review') return isCardReview(q);
    if (scope === 'new') return isCardNew(q);
    return true;
  }, [isCardReview, isCardNew]);

  const scopeCounts = useMemo(() => {
    if (session?.scope_counts) {
      return {
        all: session.scope_counts.all || (session.total_cards || 0),
        review: session.scope_counts.due ?? 0,
        new: session.scope_counts.new ?? 0
      };
    }
    if (!session?.questions) return { all: 0, review: 0, new: 0 };
    const all = session.total_cards || session.questions.length;
    let review = 0
    let newCount = 0
    for (const q of session.questions) {
      if (q.is_ignored) continue
      if (isCardReview(q)) review += 1
      else if (isCardNew(q)) newCount += 1
    }
    return { all, review, new: newCount };
  }, [session?.scope_counts, session?.total_cards, session?.questions, isCardReview, isCardNew]);

  const handleSelectCardScope = (newScope: 'all' | 'review' | 'new') => {
    setCardScope(newScope);
    const searchParams = new URLSearchParams(window.location.search);
    searchParams.set('scope', newScope);
    const newPath = window.location.pathname + '?' + searchParams.toString();
    window.history.replaceState(null, '', newPath);

    if (!session?.questions || session.questions.length === 0) return;

    if (!isCardMatchingScope(currentQuestion, newScope)) {
      const targetIdx = session.questions.findIndex((q: any) => 
        !q.is_ignored && isCardMatchingScope(q, newScope)
      );
      if (targetIdx !== -1) {
        navigateToQuestion(targetIdx);
      } else {
        showLocalToast(`No ${newScope === 'review' ? 'review due' : 'new'} cards in this deck`, 'warning');
      }
    }
  };

  const [showRoadmapCompleteModal, setShowRoadmapCompleteModal] = useState<boolean>(false);
  const [headerViewMode, setHeaderViewMode] = useState<0 | 1>(0);

  // AutoPlay Mode state & Screen Wake Lock
  const [isAutoPlayPaused, setIsAutoPlayPaused] = useState(false);
  const [isWakeLockActive, setIsWakeLockActive] = useState(false);
  const wakeLockRef = useRef<any>(null);

  const requestWakeLock = async () => {
    if (typeof window === 'undefined' || !('wakeLock' in navigator)) return;
    try {
      if (!wakeLockRef.current) {
        wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
        setIsWakeLockActive(true);
        wakeLockRef.current.addEventListener('release', () => {
          setIsWakeLockActive(false);
        });
      }
    } catch (err) {
      // Wake Lock may fail if battery saver is active or tab not active
      setIsWakeLockActive(false);
    }
  };

  const releaseWakeLock = () => {
    if (wakeLockRef.current) {
      try {
        wakeLockRef.current.release().catch(() => {});
      } catch (err) {}
      wakeLockRef.current = null;
      setIsWakeLockActive(false);
    }
  };

  // Keep screen awake while AutoPlay is active and not paused
  useEffect(() => {
    if (activeMode === 'autoplay' && !isAutoPlayPaused) {
      requestWakeLock();

      const handleVisibility = () => {
        if (document.visibilityState === 'visible' && activeMode === 'autoplay' && !isAutoPlayPaused) {
          requestWakeLock();
        }
      };
      document.addEventListener('visibilitychange', handleVisibility);
      return () => {
        document.removeEventListener('visibilitychange', handleVisibility);
        releaseWakeLock();
      };
    } else {
      releaseWakeLock();
    }
  }, [activeMode, isAutoPlayPaused]);

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const rawUrlMode = searchParams.get('mode');
    if (rawUrlMode === 'hybrid' || rawUrlMode === 'hybrid_recall' || rawUrlMode === 'hybrid_drill') {
      navigate(`/hybrid/${id}/play${window.location.search}`, { replace: true });
      return;
    }
    const urlMode = (rawUrlMode === 'speed_skim' || rawUrlMode === 'flip') ? 'skim' : rawUrlMode;
    if (urlMode && ['new', 'fsrs', 'roadmap', 'review', 'skim', 'autoplay'].includes(urlMode)) {
      setActiveMode(urlMode);
    }
    const urlOrder = searchParams.get('order');
    if (urlOrder === 'random') {
      setRandomEnabled(true);
    } else if (urlOrder === 'sequential') {
      setRandomEnabled(false);
    }
  }, [])

  const handleToggleRandom = (nextVal: boolean) => {
    setRandomEnabled(nextVal);
    saveGeneralSettings({ random_enabled: nextVal });

    const searchParams = new URLSearchParams(window.location.search);
    searchParams.set('order', nextVal ? 'random' : 'sequential');
    const newPath = window.location.pathname + '?' + searchParams.toString();
    window.history.replaceState(null, '', newPath);

    if (nextVal && session && session.questions && session.questions.length > 1) {
      const hasAnswers = Object.keys(sessionAnswers).length > 0;
      if (!hasAnswers) {
        const shuffled = [...session.questions];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        if (shuffled[0]?.original_index === 1 && shuffled.length > 1) {
          const swapIdx = Math.floor(Math.random() * (shuffled.length - 1)) + 1;
          [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
        }
        setSession((prev: any) => ({ ...prev, questions: shuffled }));
        setCurrentIndex(0);
        setIsFlipped(false);
        setSelectedOption(null);
        setShowFeedback(false);
      }
    }

    showLocalToast(nextVal ? "Card Order: Random (Shuffle ON)" : "Card Order: Sequential (Shuffle OFF)", "info");
  };

  useEffect(() => {
    cancelAllAudio();
  }, [currentIndex]);

  // Cleanup audio playback on component unmount
  useEffect(() => {
    return () => {
      cancelAllAudio();
    };
  }, []);

  const fetchRoadmapStatus = () => refetchRoadmap();

  const activeBottomTab = isMapOpen ? 'map' : (isStatsOpen ? 'stats' : 'flashcard');

  const [learningModeAlert, setLearningModeAlert] = useState<{
    visible: boolean;
    message: string;
    type?: 'info' | 'warning';
  } | null>(null)
  const [justAnswered, setJustAnswered] = useState(false)
  const [availableColumns, setAvailableColumns] = useState<string[]>([])

  const undoInProgressRef = useRef<boolean>(false)
  const [lastRatedCard, setLastRatedCard] = useState<{ index: number; cardId: number; prevStreak: number; optionIndex: number } | null>(null)
  const prefetchedAudioUrlsRef = useRef<Set<string>>(new Set())
  const edgeSwipeStartRef = useRef<{ x: number; y: number } | null>(null)
  const touchStartXRef = useRef<number | null>(null)
  const touchStartYRef = useRef<number | null>(null)

  const [isFlyToolbarOpen, setIsFlyToolbarOpen] = useState(false)
  const [isAutoAdvance, setIsAutoAdvance] = useState(false)
  const [autoNextSec, setAutoNextSec] = useState<number | null>(null)
  const autoAdvanceTimerRef = useRef<any>(null)

  useEffect(() => {
    return () => {
      if (autoAdvanceTimerRef.current) {
        clearTimeout(autoAdvanceTimerRef.current)
        autoAdvanceTimerRef.current = null
      }
    }
  }, [])

  // Sync initial state from backend setting
  useEffect(() => {
    if (quickLearnEnabled !== undefined) {
      setIsAutoAdvance(Boolean(quickLearnEnabled))
    }
  }, [quickLearnEnabled])

  const backScrollRef = useRef<HTMLDivElement>(null)
  const [hasBackOverflow, setHasBackOverflow] = useState(false)

  useEffect(() => {
    if (isFlipped && backScrollRef.current) {
      const el = backScrollRef.current
      const checkOverflow = () => {
        if (el) {
          const isOverflowing = el.scrollHeight > el.clientHeight + 4
          setHasBackOverflow(isOverflowing)
        }
      }
      checkOverflow()
      const t1 = setTimeout(checkOverflow, 120)
      const t2 = setTimeout(checkOverflow, 350)
      const t3 = setTimeout(checkOverflow, 750)

      let observer: ResizeObserver | null = null
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => {
          checkOverflow()
        })
        observer.observe(el)
      }

      return () => {
        clearTimeout(t1)
        clearTimeout(t2)
        clearTimeout(t3)
        if (observer) observer.disconnect()
      }
    } else {
      setHasBackOverflow(false)
    }
  }, [isFlipped, currentIndex, currentQuestion?.id, effectiveShowFsrs])

  // Ensure native pull-to-refresh works freely on mobile browsers when quick settings/modals are closed
  useEffect(() => {
    document.body.style.overscrollBehavior = 'auto'
    document.documentElement.style.overscrollBehavior = 'auto'
    return () => {
      document.body.style.overscrollBehavior = 'auto'
      document.documentElement.style.overscrollBehavior = 'auto'
    }
  }, [])

  const handleTouchStart = (e: React.TouchEvent) => {
    if (isSelectMode) return;
    const touch = e.touches[0];
    touchStartXRef.current = touch.clientX;
    touchStartYRef.current = touch.clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (isSelectMode || touchStartXRef.current === null || touchStartYRef.current === null) return;
    
    const touch = e.changedTouches[0];
    const diffX = touch.clientX - touchStartXRef.current;
    const diffY = touch.clientY - touchStartYRef.current;
    
    // Swipe horizontal to flip card
    if (effectiveCardFlipTrigger === 'both') {
      if (Math.abs(diffX) > 50 && Math.abs(diffY) < 60) {
        if (!isFlipped) {
          setIsFlipped(true);
          setShowFeedback(true);
          setJustAnswered(true);
        } else if (!isCardDraggable) {
          setIsFlipped(false);
        }
      }
    }
    
    touchStartXRef.current = null;
    touchStartYRef.current = null;
  };



  const [activelyRatedCurrentCard, setActivelyRatedCurrentCard] = useState<boolean>(false)
  const [prevStreakBeforeRating, setPrevStreakBeforeRating] = useState<number>(0)
  const [fsrsCompletionData, setFsrsCompletionData] = useState<any>(null)

  const {
    leaderboardTimeFilter,
    setLeaderboardTimeFilter,
    leaderboardType,
    setLeaderboardType,
    leaderboardData,
    setLeaderboardData,
    isLeaderboardLoading,
    xpLeaderboard,
    userRank,
    userValue,
    leaderboardMsg,
    getUnitName
  } = useLeaderboard(isStatsOpen || isSessionSummaryOpen)

  // Leaderboard/daily comparison are summary-only data; do not refresh them
  // in the background while the learner is answering cards.
  const statsPanelWasOpenRef = useRef(false)
  useEffect(() => {
    const isOpen = isStatsOpen || isSessionSummaryOpen
    if (isOpen && !statsPanelWasOpenRef.current) {
      axios.get('/api/v1/stats/daily-comparison')
        .then(dcRes => {
          setDailyComparisonData(dcRes.data?.days || [])
          setDailyComparisonAvg(dcRes.data?.all_time_avg || null)
        })
        .catch(e => console.error("Failed to load daily comparison", e))
    }
    statsPanelWasOpenRef.current = isOpen
  }, [isStatsOpen, isSessionSummaryOpen])



  // Autoplay Audio Effect
  const lastAutoplayKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!currentQuestion) return;

    const autoplayKey = `${currentQuestion.id}_${isFlipped ? 'back' : 'front'}`;
    if (lastAutoplayKeyRef.current === autoplayKey) {
      return;
    }

    const targetFace = isFlipped ? (flipSides ? 'front' : 'back') : (flipSides ? 'back' : 'front');
    if (isFlipped) {
      if (autoPlayAudio === 'always' || autoPlayAudio === 'back' || (activeMode === 'autoplay' && autoPlayAudio !== 'none')) {
        lastAutoplayKeyRef.current = autoplayKey;
        playCardAudio(targetFace);
      }
    } else {
      if (autoPlayAudio === 'always' || autoPlayAudio === 'front' || (activeMode === 'autoplay' && autoPlayAudio !== 'none')) {
        lastAutoplayKeyRef.current = autoplayKey;
        playCardAudio(targetFace);
      }
    }
  }, [currentIndex, isFlipped, currentQuestion?.id, autoPlayAudio, activeMode, flipSides]);

  const isDueInFuture = useMemo(() => {
    if (!currentQuestion || !currentQuestion.fsrs || !currentQuestion.fsrs.due) return false;
    return parseUTCDate(currentQuestion.fsrs.due).getTime() - 30000 > Date.now();
  }, [currentQuestion?.id, currentQuestion?.fsrs?.due]);

  const [currentTime, setCurrentTime] = useState(() => new Date());

  useEffect(() => {
    // Only run 1s timer when current card is actively locked or in rated countdown
    const needsTimer = isDueInFuture || (activelyRatedCurrentCard && isFlipped && selectedOption !== null);
    if (!needsTimer) return;

    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, [isDueInFuture, activelyRatedCurrentCard, isFlipped, selectedOption]);

  const isCardUnlocked = useMemo(() => {
    if (!currentQuestion || !currentQuestion.fsrs || !currentQuestion.fsrs.due) return true;
    return parseUTCDate(currentQuestion.fsrs.due).getTime() - 30000 <= currentTime.getTime();
  }, [currentQuestion?.id, currentQuestion?.fsrs?.due, currentTime]);

  const dueCardsCount = useMemo(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const urlStep = searchParams.get('step');
    const isRoadmapReview = activeMode === 'roadmap' && (urlStep === 'fsrs_review' || roadmapStatus?.pipeline?.[roadmapStatus?.current_step_index || 0]?.type === 'fsrs_review');
    const isFsrsMode = activeMode === 'fsrs' || isRoadmapReview;
    if (!session || !session.questions || !isFsrsMode) return 0;
    const now = Date.now();
    const currentStep = roadmapStatus?.pipeline?.find((s: any) => s.type === 'fsrs_review');
    const overdueDays = currentStep?.overdue_days 
      ?? (currentStep?.overdue_hours ? Math.max(1, Math.round(currentStep.overdue_hours / 24)) : 1);

    // Tính toán mốc ngày theo chuẩn UTC +0
    const nowUtc = new Date(now);
    const utcYear = nowUtc.getUTCFullYear();
    const utcMonth = nowUtc.getUTCMonth();
    const utcDate = nowUtc.getUTCDate();
    const todayStartUtc = Date.UTC(utcYear, utcMonth, utcDate, 0, 0, 0, 0);
    const todayEndUtc = Date.UTC(utcYear, utcMonth, utcDate + 1, 0, 0, 0, 0);
    const cutoffTimeUtc = todayEndUtc - (overdueDays - 1) * 86400000;

    return session.questions.filter((q: any, idx: number) => {
      if (q.is_ignored) return false;
      const isFsrsRecord = q.fsrs && q.fsrs.state !== 0 && q.fsrs.stability !== null;
      if (!isFsrsRecord) return false;
      
      // Exclude cards first learned today in roadmap review
      if (isRoadmapReview) {
        if (q.fsrs?.first_learned) {
          const firstLearnedDate = parseUTCDate(q.fsrs.first_learned).getTime();
          if (firstLearnedDate >= todayStartUtc) return false;
        }

        // Exclude cards already answered in this session
        if (sessionAnswers[idx] !== undefined) return false;

        // Exclude cards already reviewed today
        if (q.fsrs?.last_review) {
          const lastRevDate = parseUTCDate(q.fsrs.last_review).getTime();
          if (lastRevDate >= todayStartUtc && lastRevDate < todayEndUtc) {
            return false;
          }
        }

        // Card is due on or before cutoffTimeUtc
        const dueDate = parseUTCDate(q.fsrs.due).getTime();
        return dueDate <= cutoffTimeUtc;
      }

      if (!q.fsrs?.due) return false;
      const isDue = parseUTCDate(q.fsrs.due).getTime() - 30000 <= now;
      const hasAnswered = sessionAnswers[idx] !== undefined;
      
      if (hasAnswered && !isDue) return false;
      return isDue;
    }).length;
  }, [session, activeMode, sessionAnswers, roadmapStatus]);

  const isSpeedSkimMode = useMemo(() => {
    if (activeMode === 'speed_skim' || activeMode === 'skim') return true;
    if (activeMode === 'roadmap') {
      const searchParams = new URLSearchParams(window.location.search);
      const urlStep = searchParams.get('step');
      const curStep = roadmapStatus?.pipeline?.[roadmapStatus?.current_step_index || 0];
      if (urlStep === 'speed_skim' || urlStep === 'skim' || curStep?.type === 'speed_skim') return true;
    }
    return false;
  }, [activeMode, roadmapStatus]);

  const effectiveCardMode = isSpeedSkimMode ? 'speed_skim' : activeMode;

  const effectiveAutoNextSec = useMemo(() => {
    if (autoNextSec !== null) return autoNextSec;
    if (autoNextDelay !== undefined && autoNextDelay !== null) {
      return autoNextDelay;
    }
    return quickLearnEnabled ? 1 : 0;
  }, [autoNextSec, autoNextDelay, quickLearnEnabled]);

  const effectiveAutoAdvance = effectiveAutoNextSec > 0;

  const handleCycleAutoNext = useCallback((nextSec: number) => {
    setAutoNextSec(nextSec);
    const isEnabled = nextSec > 0;
    setIsAutoAdvance(isEnabled);
    saveGeneralSettings({
      auto_next_delay: nextSec,
      quick_learn_enabled: isEnabled,
    });
    showLocalToast?.(nextSec === 0 ? 'Auto Next: OFF' : `Auto Next: ${nextSec}s`, 'info');
  }, [saveGeneralSettings, showLocalToast]);

  const hasRated = activelyRatedCurrentCard || (sessionAnswers[currentIndex] !== undefined && !isCardUnlocked)

  const isNonRatingMode = isSpeedSkimMode || activeMode === 'flip';
  const canDragSkim = Boolean(swipeToRate && !isSelectMode && isFlipped && isNonRatingMode);
  const canDragRate = Boolean(swipeToRate && !isSelectMode && isFlipped && !hasRated && !isNonRatingMode && activeMode !== 'autoplay');
  const canDragPostRate = Boolean(swipeToRate && !isSelectMode && hasRated && !isNonRatingMode && activeMode !== 'autoplay');
  const isCardDraggable = canDragRate || canDragPostRate || canDragSkim;

  const {
    cardDragControls,
    dragOffset,
    setDragOffset,
    activeDragGrade,
    setActiveDragGrade,
    isFlyingOut,
    setIsFlyingOut,
    resetDragState,
    handleCardDrag,
    handleCardDragEnd
  } = useFlashcardGestures({
    isSelectMode,
    isCardDraggable,
    isNonRatingMode,
    hasRated: Boolean(hasRated),
    effectiveAutoAdvance: Boolean(effectiveAutoAdvance),
    onRate: (grade: number, autoAdvance?: boolean) => handleReviewRating(grade, autoAdvance),
    onNext: () => handleNext(),
    onUndo: () => handleUndoRating(),
    onFlipBack: () => setIsFlipped(false)
  });

  useEffect(() => {
    resetDragState();
  }, [currentIndex, isFlipped, resetDragState]);

  const getFilteredCount = (mode: string) => {
    if (!session?.questions) return 0;
    if (mode === 'all') return session.questions.length;
    if (mode === 'starred') return session.questions.filter((q: any) => Boolean(q.is_starred)).length;
    if (mode === 'ignored') return session.questions.filter((q: any) => Boolean(q.is_ignored)).length;
    return session.questions.filter((q: any) => getCardBoxId(q) === mode).length;
  };

  const canEdit = user?.role === 'admin' || user?.id === 1 || session?.creator_id === user?.id || session?.is_collaborator


  useEffect(() => {
    setCurrentIndex(-1)
    setSession(null)
    setFsrsCompletionData(null)
    setSessionAnswers({})
    setSelectedOption(null)
    setShowFeedback(false)
    setIsFlipped(false)
    fetchSession()
    fetchRoadmapStatus()
  }, [id, subCol, subVal])

  // Tự động đóng toàn bộ các popup/toast khi người dùng click mở bất kỳ khung thông tin hoặc modal phụ nào
  useEffect(() => {
    if (isMapOpen || isStatsOpen || isEditModalOpen || isQuitModalOpen || isSessionSummaryOpen) {
      setGoalToast(prev => prev ? { ...prev, visible: false } : null)
      setBadgeVisible(false)
      setActiveMasteryUpgrade(null)
      setLearningModeAlert(null)
    }
  }, [isMapOpen, isStatsOpen, isEditModalOpen, isQuitModalOpen, isSessionSummaryOpen])

  useEffect(() => {
    const qs = session?.questions;
    if (!Array.isArray(qs) || currentIndex < 0) return;
    for (let offset = 1; offset <= 2; offset++) {
      const nextQ = qs[currentIndex + offset];
      if (!nextQ) continue;
      for (const rawUrl of [nextQ.front_audio_url, nextQ.back_audio_url, nextQ.audio]) {
        if (typeof rawUrl === 'string' && rawUrl.startsWith('/') || typeof rawUrl === 'string' && rawUrl.startsWith('http')) {
          if (!prefetchedAudioUrlsRef.current.has(rawUrl)) {
            prefetchedAudioUrlsRef.current.add(rawUrl);
            try {
              const audio = new Audio(rawUrl);
              audio.preload = 'auto';
            } catch {
              // Ignore prefetch errors
            }
          }
        }
      }
    }
  }, [currentIndex, session]);

  useEffect(() => {
    if (mainTab === 'practice' && practiceSubMode === 'listening' && currentPracticeData) {
      const { question, question_key } = currentPracticeData;
      if (question_key === 'front') {
        playCardAudio('front');
      } else if (question_key === 'back') {
        playCardAudio('back');
      } else {
        speakWithEdgeTTS(question);
      }
    }
  }, [currentIndex, mainTab, practiceSubMode, currentPracticeData])



  const fetchSeqRef = useRef(0);

  const fetchSession = async (activeTab: 'fsrs' | 'practice' = mainTab, subMode = practiceSubMode, forceRefresh = false) => {
    const seq = ++fetchSeqRef.current;
    try {
      const modeParam = activeTab === 'practice' ? `?mode=${subMode}` : ''
      const isPractice = activeTab === 'practice'
      const currentSearchParams = new URLSearchParams(window.location.search)
      
      // 1. Core quiz data load: fetched immediately to show flashcards instantly
      const isFolder = typeof id === 'string' && id.startsWith('folder_')
      const folderId = isFolder ? id.replace('folder_', '') : null
      const isGlobalFocus = id === 'global-focus'
      let fetchUrl = id === 'quick' 
        ? '/api/v1/deck/quick-play-data' 
        : isGlobalFocus
          ? '/api/v1/deck/global-focus/play-data'
          : isFolder
            ? `/api/v1/folder/${folderId}/play-data${modeParam}`
            : `/api/v1/deck/${id}/play-data${modeParam}`

      // Apply Target Card Scope & Intelligent Interleaving
      const urlScope = currentSearchParams.get('scope') || currentSearchParams.get('filter') || cardScope || 'all'
      const initialOrder = currentSearchParams.get('order') || (userSettings?.random_enabled ? 'random' : 'sequential')
      const isRandom = isGlobalFocus || initialOrder === 'random'
      const rawMode = currentSearchParams.get('mode') || activeMode || 'fsrs'
      const isFsrsMode = rawMode === 'fsrs' || rawMode === 'review' || rawMode === 'new'

      if (subCol && subVal !== null) {
        const delimiter = fetchUrl.includes('?') ? '&' : '?'
        fetchUrl += `${delimiter}sub_col=${encodeURIComponent(subCol)}&sub_val=${encodeURIComponent(subVal)}`
      }

      // First paint only needs the first batch. Remaining batches are
      // prefetched gently in the background (see effect below), so map,
      // search and completion still converge on the full deck without
      // blocking the first card on a multi-MB download. A valid full-deck
      // IndexedDB cache, when present, is still used instead.
      const isRegularDeck = !isFolder && !isGlobalFocus && id !== 'quick'
      playBatchSeedRef.current = Math.floor(Math.random() * 1000000)
      const batchOrder = isRandom ? 'random' : 'sequential'
      playBatchContextRef.current = {
        mode: isPractice ? subMode : rawMode,
        scope: urlScope,
        subCol,
        subVal,
        order: batchOrder,
        seed: playBatchSeedRef.current,
        includeDistractors: isPractice,
      }
      if (isRegularDeck) {
        const delimiter = fetchUrl.includes('?') ? '&' : '?'
        const extraParams: string[] = ['limit=50', 'offset=0']
        if (urlScope && urlScope !== 'all') {
          extraParams.push(`scope=${encodeURIComponent(urlScope)}`)
        }
        if (!isPractice && rawMode) {
          extraParams.push(`mode=${encodeURIComponent(rawMode)}`)
        }
        extraParams.push(`order=${batchOrder}`)
        if (batchOrder === 'random') {
          extraParams.push(`seed=${playBatchSeedRef.current}`)
        }
        if (isPractice) {
          extraParams.push('include_distractors=true')
        }
        fetchUrl += `${delimiter}${extraParams.join('&')}`
      }

      let currentProgress = 5;
      setLoadingProgress(5);
      setLoadingStatus('Connecting to server...');

      let knownTotalBytes = 0;
      let knownTotalCards = 0;

      const isSpecialDeck = id === 'global-focus' || id === 'quick' || (typeof id === 'string' && id.startsWith('folder_'));
      const rawUrlMode = currentSearchParams.get('mode');
      const urlMode = (rawUrlMode === 'speed_skim' || rawUrlMode === 'flip') ? 'skim' : rawUrlMode;
      const effectiveMode = urlMode || rawMode || activeMode || userSettings?.quiz_learning_mode || 'fsrs';

      // The first batch (or full cache) already contains enough FSRS state
      // to choose the starting card locally. Roadmap is the exception: the
      // active pipeline step is not known reliably on the client here, so
      // keep the server decision for that mode only.
      const nextCardPromise = (isSpecialDeck || isPractice || effectiveMode !== 'roadmap')
        ? Promise.resolve({ data: null })
        : axios.post(`/api/v1/deck/${id}/next-card`, {
            mode: effectiveMode,
            step_type: undefined,
            answered_indexes: [],
            answered_ids: [],
            current_index: 0,
            current_card_id: undefined,
            random_enabled: isRandom
          }).catch(err => {
            console.error("Failed to fetch initial next card from backend", err);
            return { data: null };
          });

      let quizRes: any, nextCardRes: any;
      const canReadDeckCache = !isPractice && !isSpecialDeck && Boolean(id);
      const canWriteFullDeckCache = canReadDeckCache && !subCol;
      const fullCacheKey = `v1:deck:${id}:cards`;

      let servedFromCache = false;
      if (canReadDeckCache && !forceRefresh) {
        const cached = await getCachedDeck(fullCacheKey);
        if (seq !== fetchSeqRef.current) return;
        if (cached && cached.content_version && Array.isArray(cached.data?.questions) && cached.data.questions.length > 0) {
          try {
            setLoadingProgress(35);
            setLoadingStatus('Syncing study progress...');
            const [stateRes, nextRes] = await Promise.all([
              axios.get(`/api/v1/deck/${id}/play-state`),
              nextCardPromise
            ]);
            if (seq !== fetchSeqRef.current) return;
            if (stateRes.data?.content_version && stateRes.data.content_version === cached.content_version) {
              let mergedQuestions = mergePlayStateIntoCards(cached.data.questions, stateRes.data.mastery_map || {});
              if (subCol && subVal !== null) {
                mergedQuestions = filterCardsBySubLesson(mergedQuestions, subCol, subVal);
              }
              quizRes = {
                data: {
                  ...cached.data,
                  ...stateRes.data,
                  questions: mergedQuestions,
                }
              };
              nextCardRes = nextRes;
              servedFromCache = true;
            }
          } catch {
            // Fall back to full /play-data fetch if /play-state fails
          }
        }
      }

      if (!servedFromCache) {
        try {
          const results = await Promise.all([
            axios.get(fetchUrl, {
              onDownloadProgress: (progressEvent) => {
                const xhr = progressEvent.event?.target;
                if (!knownTotalBytes && xhr && typeof xhr.getResponseHeader === 'function') {
                  const headerBytes = xhr.getResponseHeader('x-total-bytes') || xhr.getResponseHeader('content-length');
                  if (headerBytes) knownTotalBytes = parseInt(headerBytes, 10);
                  const headerCards = xhr.getResponseHeader('x-total-cards');
                  if (headerCards) knownTotalCards = parseInt(headerCards, 10);
                }

                const effectiveTotal = progressEvent.total || knownTotalBytes;

                if (effectiveTotal > 0) {
                  const pct = Math.min(99, Math.max(5, Math.round((progressEvent.loaded * 100) / effectiveTotal)));
                  currentProgress = pct;
                  setLoadingProgress(pct);
                  const mbLoaded = (progressEvent.loaded / (1024 * 1024)).toFixed(1);
                  const mbTotal = (effectiveTotal / (1024 * 1024)).toFixed(1);
                  if (knownTotalCards > 0) {
                    const cardsLoaded = Math.min(knownTotalCards, Math.round((progressEvent.loaded / effectiveTotal) * knownTotalCards));
                    setLoadingStatus(`Downloading ${cardsLoaded.toLocaleString()} / ${knownTotalCards.toLocaleString()} cards...`);
                  } else {
                    setLoadingStatus(`Downloading deck (${mbLoaded} / ${mbTotal} MB)...`);
                  }
                } else {
                  const mbLoaded = (progressEvent.loaded / (1024 * 1024)).toFixed(1);
                  const estPct = Math.min(95, Math.max(8, Math.round((progressEvent.loaded / (12 * 1024 * 1024)) * 100)));
                  currentProgress = estPct;
                  setLoadingProgress(estPct);
                  setLoadingStatus(`Downloading cards (${mbLoaded} MB)...`);
                }
              }
            }),
            nextCardPromise
          ]);
          quizRes = results[0];
          nextCardRes = results[1];
          if (seq !== fetchSeqRef.current) return;
        } finally {
          // Real progress tracking — no fake timer to clear
        }
      }
      setLoadingProgress(100);
      setLoadingStatus('Ready! Launching study session...');
      paginationRef.current = quizRes.data?.pagination || null;
      let questions = normalizePlayCards(quizRes.data.questions || quizRes.data.cards || []);

      const hasMoreBatches = Boolean(quizRes.data?.pagination?.has_more)
      // Never write a partial/filtered batch into the full-deck cache. When
      // background prefetch completes, prefetchNextBatch writes the cache.
      fullDeckCacheMetaRef.current = (!servedFromCache && canWriteFullDeckCache && urlScope === 'all' && quizRes.data?.content_version)
        ? {
            key: fullCacheKey,
            deck_id: String(id),
            content_version: quizRes.data.content_version,
            data: { ...quizRes.data },
          }
        : null
      if (!servedFromCache && canWriteFullDeckCache && urlScope === 'all' && !hasMoreBatches && quizRes.data?.content_version && questions.length > 0) {
        setCachedDeck({
          key: fullCacheKey,
          deck_id: String(id),
          content_version: quizRes.data.content_version,
          cached_at: Date.now(),
          data: {
            ...quizRes.data,
            questions: quizRes.data.questions || quizRes.data.cards || [],
          }
        });
      }

      const effectiveStudy = quizRes.data.effective_study_settings || quizRes.data.user_settings || {};
      const creatorStudyDefs = quizRes.data.creator_study_defaults || quizRes.data.study_defaults || {};
      const userStudyOverrides = quizRes.data.user_study_settings || quizRes.data.user_settings || {};
      const isCustom = quizRes.data.is_study_customized;
      const origin = quizRes.data.setting_origin;
      syncStudySettings(effectiveStudy, creatorStudyDefs, userStudyOverrides, isCustom, origin);

      let targetActiveMode = activeMode;
      if (urlMode && ['new', 'fsrs', 'roadmap', 'review', 'skim', 'autoplay'].includes(urlMode)) {
        setActiveMode(urlMode);
        targetActiveMode = urlMode;
      } else if (effectiveStudy.learning_mode) {
        const rawEff = effectiveStudy.learning_mode;
        const eff = (rawEff === 'speed_skim' || rawEff === 'flip') ? 'skim' : rawEff;
        setActiveMode(eff);
        targetActiveMode = eff;
      }

      const urlOrder = currentSearchParams.get('order');
      let effectiveRandom = Boolean(effectiveStudy.random_enabled);
      if (urlOrder === 'random') {
        setRandomEnabled(true);
        saveGeneralSettings({ random_enabled: true });
        effectiveRandom = true;
      } else if (urlOrder === 'sequential') {
        setRandomEnabled(false);
        saveGeneralSettings({ random_enabled: false });
        effectiveRandom = false;
      } else if (effectiveStudy.random_enabled !== undefined) {
        effectiveRandom = Boolean(effectiveStudy.random_enabled);
        setRandomEnabled(effectiveRandom);
      }

      const shuffleCards = (arr: any[]) => {
        const copy = [...arr]
        for (let i = copy.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy
      }

      if (hasMoreBatches) {
        // Trust the server's global scope/order/seed for partial data.
        // Client-side filtering/shuffling is only valid once the full deck
        // (or full cache) is present; otherwise later batches could be
        // duplicated, skipped, or ordered ahead of higher-priority cards.
      } else if (isGlobalFocus) {
        // Daily Focus Queue: thoroughly shuffle cards across all active decks
        questions = shuffleCards(questions)
      } else if (urlScope === 'new') {
        const newCards = questions.filter((q: any) => isCardNew(q))
        questions = effectiveRandom ? shuffleCards(newCards) : newCards
      } else if (urlScope === 'due' || urlScope === 'review') {
        const dueCards = questions.filter((q: any) => isCardReview(q))
        if (effectiveRandom) {
          questions = shuffleCards(dueCards)
        } else {
          questions = dueCards.sort((a: any, b: any) => {
            const timeA = a.fsrs?.due ? parseUTCDate(a.fsrs.due).getTime() : 0
            const timeB = b.fsrs?.due ? parseUTCDate(b.fsrs.due).getTime() : 0
            return timeA - timeB
          })
        }
      } else if (urlScope === 'hard') {
        const hardCards = questions.filter((q: any) => {
          const diff = q.fsrs?.difficulty || 0
          const laps = q.fsrs?.lapses || 0
          return diff >= 6 || laps > 0 || q.is_hard
        })
        questions = effectiveRandom ? shuffleCards(hardCards) : hardCards
      } else {
        // urlScope === 'all'
        if (isFsrsMode) {
          // FSRS All mode: Strict spaced repetition queue
          // Priority 1: ALL due cards (due <= now) MUST be reviewed first
          // Priority 2: Only after all due cards are reviewed do new cards appear
          // Priority 3: Retained cards (not due yet) placed at the end
          let dueCards = questions.filter((q: any) => isCardReview(q))
          let newCards = questions.filter((q: any) => isCardNew(q))
          let retainedCards = questions.filter((q: any) => !isCardReview(q) && !isCardNew(q))

          if (effectiveRandom) {
            dueCards = shuffleCards(dueCards)
            newCards = shuffleCards(newCards)
            retainedCards = shuffleCards(retainedCards)
          } else {
            dueCards.sort((a: any, b: any) => {
              const timeA = a.fsrs?.due ? parseUTCDate(a.fsrs.due).getTime() : 0
              const timeB = b.fsrs?.due ? parseUTCDate(b.fsrs.due).getTime() : 0
              return timeA - timeB
            })
          }

          // Strict priority: ALL due cards first, followed by new cards, then retained cards
          questions = [...dueCards, ...newCards, ...retainedCards]
        } else {
          // Skim or AutoPlay All mode: scan all cards
          if (effectiveRandom) {
            questions = shuffleCards(questions)
          }
        }
      }

      // CRITICAL DIRECTIVE: If Random order is active, NEVER start from Card #1 (original_index === 1)!
      if (effectiveRandom && questions.length > 1 && questions[0]?.original_index === 1) {
        const dueCount = isFsrsMode ? questions.reduce((count: number, q: any) => count + (isCardReview(q) ? 1 : 0), 0) : 0
        const activeGroupCount = dueCount > 1 ? dueCount : questions.length;
        if (activeGroupCount > 1) {
          const swapIdx = Math.floor(Math.random() * (activeGroupCount - 1)) + 1;
          [questions[0], questions[swapIdx]] = [questions[swapIdx], questions[0]];
        }
      }
      
      setPromptInput(quizRes.data.ai_prompt || '')
      setInitialTotalXP(quizRes.data.user_total_xp || 0)
      setInitialTodayXP(quizRes.data.user_today_xp || 0)
      setInitialTodayTime(quizRes.data.user_today_time || 0)
      setInitialAllTimeTime(quizRes.data.user_all_time_time || 0)
      setPracticeNeedsSetup(!!quizRes.data.practice_needs_setup)
      setPracticeDisabled(!!quizRes.data.practice_disabled)

      // Determine initial starting card index BEFORE revealing session/card to eliminate visual jitter
      let curIdx = 0;
      let completionData: any = null;

      if (questions.length === 0) {
        completionData = {
          is_all_completed: true,
          next_index: -1,
          total_cards: 0,
          learned_cards: 0,
          message: isGlobalFocus 
            ? 'Splendid! All due FSRS cards from all active decks are completed for today 🎉' 
            : 'No cards match this filter.'
        };
      } else if (id === 'global-focus' || id === 'quick' || (typeof id === 'string' && id.startsWith('folder_'))) {
        curIdx = 0;
      } else if (nextCardRes?.data) {
        if (nextCardRes.data.is_all_completed || nextCardRes.data.next_index === -1) {
          completionData = nextCardRes.data;
          curIdx = 0;
        } else if (nextCardRes.data.card_id) {
          const targetIdx = questions.findIndex((q: any) => q.id === nextCardRes.data.card_id);
          if (effectiveRandom && questions.length > 1 && questions[targetIdx]?.original_index === 1) {
            curIdx = 0; // questions[0] is guaranteed not to be Card #1
          } else {
            curIdx = targetIdx !== -1 ? targetIdx : 0;
          }
        } else if (isFsrsMode) {
          // In FSRS mode, start with questions[0] (which is randomized and guaranteed not to be card #1)
          curIdx = 0;
        } else if (nextCardRes.data.next_index !== undefined && nextCardRes.data.next_index >= 0 && nextCardRes.data.next_index < questions.length) {
          curIdx = nextCardRes.data.next_index;
        }
      } else if (!isPractice) {
        // Local start-card selection from the first batch/full cache. This
        // preserves FSRS due-before-new and completion behavior without a
        // separate next-card request. It relies on play-data returning a
        // globally ordered first batch for the requested mode/scope/seed.
        const localStart = pickNextCardLocal({
          questions,
          mode: effectiveMode,
          scope: (urlScope === 'due' ? 'review' : urlScope) as 'all' | 'review' | 'new',
          answeredIndexes: [],
          answeredIds: [],
          currentIndex: -1,
          randomEnabled: effectiveRandom,
          roadmapStatus: null,
        })
        if (localStart?.is_all_completed || localStart?.next_index === -1) {
          completionData = {
            ...localStart,
            total_cards: quizRes.data.total_cards || quizRes.data.pagination?.total || questions.length,
          }
          curIdx = 0
        } else if (localStart?.next_index !== undefined && localStart.next_index >= 0) {
          curIdx = localStart.next_index
        } else if (effectiveMode === 'review') {
          const learnedIdx = questions.findIndex((q: any) => !q.is_ignored && Boolean(q.fsrs?.last_review || (q.fsrs?.state !== undefined && q.fsrs.state > 0)))
          curIdx = learnedIdx >= 0 ? learnedIdx : 0
        } else if (effectiveMode === 'new') {
          const newIdx = questions.findIndex((q: any) => isCardNew(q))
          if (newIdx >= 0) {
            curIdx = newIdx
          } else if (!hasMoreBatches) {
            completionData = {
              is_all_completed: true,
              next_index: -1,
              total_cards: quizRes.data.total_cards || questions.length,
              learned_cards: questions.length,
              message: 'All cards in this deck have been learned!',
            }
          }
        }
      }

      // Batch all initial states together so React renders directly at the correct target card in a single tick
      if (effectiveRandom && questions[curIdx]?.original_index === 1 && questions.length > 1) {
        const alternate = questions.findIndex((q: any, i: number) => i !== curIdx && q?.original_index !== 1);
        if (alternate !== -1) curIdx = alternate;
      }
      setFsrsCompletionData(completionData);
      setSession({ ...quizRes.data, questions });
      setCurrentIndex(curIdx);
      setLoadingProgress(100);
      setLoadingStatus('Ready!');
      setSelectedOption(null);
      setShowFeedback(false);
      setIsFlipped(false);
    } catch (e) {
      console.error("Failed to load deck data:", e)
      showLocalToast("Failed to load deck data. Please check your connection.", "error")
      setTimeout(() => {
        navigate('/decks?tab=library')
      }, 2500)
    }
  }

  // Continuous Streaming Batch Queue for Flashcard / FSRS Play
  const prefetchNextBatch = useCallback(async (): Promise<any[]> => {
    if (isFetchingNextBatchRef.current) return sessionQuestionsRef.current;
    const p = paginationRef.current;
    if (!p || !p.has_more || p.next_offset === null || p.next_offset === undefined) return sessionQuestionsRef.current;

    isFetchingNextBatchRef.current = true;
    try {
      const ctx = playBatchContextRef.current || {}
      const params = new URLSearchParams({
        limit: '50',
        offset: String(p.next_offset),
      })
      if (ctx.mode) params.set('mode', ctx.mode)
      if (ctx.scope && ctx.scope !== 'all') params.set('scope', ctx.scope)
      if (ctx.subCol && ctx.subVal !== null && ctx.subVal !== undefined) {
        params.set('sub_col', ctx.subCol)
        params.set('sub_val', ctx.subVal)
      }
      params.set('order', ctx.order || 'sequential')
      if ((ctx.order || 'sequential') === 'random') params.set('seed', String(ctx.seed ?? playBatchSeedRef.current))
      if (ctx.includeDistractors) params.set('include_distractors', 'true')

      const res = await axios.get(`/api/v1/deck/${id}/play-data?${params.toString()}`);
      if (res.data?.questions && res.data.questions.length > 0) {
        const newQuestions = normalizePlayCards(res.data.questions);
        paginationRef.current = res.data.pagination || null;

        const existingIds = new Set(sessionQuestionsRef.current.map((q: any) => q.id));
        const fresh = newQuestions.filter((q: any) => !existingIds.has(q.id));
        const combined = fresh.length > 0
          ? [...sessionQuestionsRef.current, ...fresh]
          : sessionQuestionsRef.current;
        sessionQuestionsRef.current = combined;

        setSession((prev: any) => {
          if (!prev) return prev;
          const prevIds = new Set((prev.questions || []).map((q: any) => q.id));
          const prevFresh = newQuestions.filter((q: any) => !prevIds.has(q.id));
          const poolIds = new Set((prev.distractor_pool || []).map((q: any) => q.id));
          const freshPool = (res.data.distractor_pool || []).filter((q: any) => !poolIds.has(q.id));
          if (prevFresh.length === 0 && freshPool.length === 0) return prev;
          return {
            ...prev,
            questions: [...(prev.questions || []), ...prevFresh],
            distractor_pool: [...(prev.distractor_pool || []), ...freshPool],
          };
        });

        const meta = fullDeckCacheMetaRef.current
        const expectedTotal = res.data.pagination?.total || res.data.total_cards || meta?.data?.pagination?.total || meta?.data?.total_cards
        if (meta && !res.data.pagination?.has_more && (!expectedTotal || combined.length >= expectedTotal)) {
          setCachedDeck({
            key: meta.key,
            deck_id: meta.deck_id,
            content_version: meta.content_version,
            cached_at: Date.now(),
            data: { ...meta.data, questions: combined, pagination: res.data.pagination || null },
          })
          fullDeckCacheMetaRef.current = null
        }
        return combined;
      } else {
        if (paginationRef.current) paginationRef.current.has_more = false;
      }
    } catch (err) {
      console.warn('[FlashcardPlay] Failed to prefetch next batch:', err);
    } finally {
      isFetchingNextBatchRef.current = false;
    }
    return sessionQuestionsRef.current;
  }, [id]);

  useEffect(() => {
    if (session?.questions && session.questions.length > 0 && currentIndex >= session.questions.length - 10) {
      if (paginationRef.current?.has_more && !isFetchingNextBatchRef.current) {
        prefetchNextBatch();
      }
    }
  }, [currentIndex, session?.questions?.length, prefetchNextBatch]);

  // Gentle background completion after first paint. Each appended batch
  // retriggers this effect, but the idle delay prevents a request burst.
  useEffect(() => {
    if (!session?.questions?.length || !paginationRef.current?.has_more) return
    return scheduleIdlePrefetch(() => {
      if (paginationRef.current?.has_more && !isFetchingNextBatchRef.current) {
        prefetchNextBatch()
      }
    }, 1500)
  }, [session?.questions?.length, prefetchNextBatch]);


  const fetchPracticeSettings = async () => {
    try {
      const res = await axios.get(`/api/v1/deck/${id}/practice-settings`)
      setAvailableColumns(res.data.available_columns || [])
      
      const userSettings = res.data.user_settings
      const creatorSettings = res.data.creator_settings
      
      const isObjEmpty = (obj: any) => !obj || Object.keys(obj).length === 0;
      const parsed = !isObjEmpty(userSettings) ? userSettings : (!isObjEmpty(creatorSettings) ? creatorSettings : null)
      if (parsed) {
        setModeSettings(parsed)
        const currentModeSettings = parsed[practiceSubMode] || parsed.mcq || { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 }
        setSetupPairs(currentModeSettings.active_pairs || [{ q: 'front', a: 'back' }])
        setSetupNumChoices(currentModeSettings.num_choices || 4)
      } else {
        const fallback = {
          mcq: { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 },
          typing: { active_pairs: [{ q: 'front', a: 'back' }] },
          listening: { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 },
          flip: { active_pairs: [{ q: 'front', a: 'back' }] }
        }
        setModeSettings(fallback)
        setSetupPairs([{ q: 'front', a: 'back' }])
        setSetupNumChoices(4)
      }
    } catch (e) {
      console.error("Failed to load practice settings", e)
    }
  }

  const savePracticeSettings = async (customPairs: { q: string, a: string | string[] }[] = setupPairs, numChoices = setupNumChoices, isCreator = false) => {
    try {
      const updatedModeSettings = {
        ...modeSettings,
        [practiceSubMode]: {
          active_pairs: customPairs,
          ...(practiceSubMode !== 'typing' ? { num_choices: numChoices } : {})
        }
      }
      await axios.post(`/api/v1/deck/${id}/practice-settings`, {
        settings: updatedModeSettings,
        is_creator: isCreator
      })
      setModeSettings(updatedModeSettings)
      setPracticeNeedsSetup(false)
      await fetchSession()
      if (subMode === 'setting') {
        navigate(`/practice/${id}/${practiceSubMode}`)
      }
    } catch (e) {
      toast.error("Failed to save practice settings.")
    }
  }

  const resetPracticeSettings = async () => {
    try {
      await axios.post(`/api/v1/deck/${id}/practice-settings`, {
        settings: {},
        is_creator: false
      })
      setPracticeNeedsSetup(false)
      await fetchPracticeSettings()
      await fetchSession()
      if (subMode === 'setting') {
        navigate(`/practice/${id}/${practiceSubMode}`)
      }
    } catch (e) {
      toast.error("Failed to restore practice settings.")
    }
  }

  const saveSession = async (
    _newAnswers: Record<number, any>,
    _newIndex: number,
    _currentXP: number = sessionXP,
    _currentStreak: number = streak,
    _newTotalAnswered: number = practiceTotalAnswered,
    _newCorrectCount: number = practiceCorrectCount
  ) => {
    // Dynamic realtime queue: answers are persisted directly via /record_answer or /save-rating
  }

  const handleReviewRating = async (rating: number, autoAdvance?: boolean) => {
    if (!currentQuestion) return
    
    // Blur any focused element (like FSRS rating buttons) to prevent Space/Enter keys from triggering repeat clicks
    if (document.activeElement && typeof (document.activeElement as any).blur === 'function') {
      (document.activeElement as HTMLElement).blur();
    }
    const alreadyRated = sessionAnswers[currentIndex] !== undefined;
    setSelectedOption(rating - 1)
    setJustAnswered(true)
    const correct = rating > 1
    setShowFeedback(true)
    setIsFlipped(true)
    setActivelyRatedCurrentCard(true)
    setPrevStreakBeforeRating(streak)

    // Update Combo Streak
    if (rating >= 3) {
      setComboStreak(prev => prev + 1);
    } else if (rating === 1) {
      setComboStreak(0);
    }

    // Snapshot BEFORE updating stats (for context display)
    const prevTotal = currentQuestion.stats?.total || 0
    const prevCorrect = currentQuestion.stats?.correct || 0
    const avgTime = currentQuestion.stats?.avg_time || 0
    const timeTaken = timeLeftRef.current
    
    const prevRatings = Array.isArray(sessionAnswers[currentIndex]) 
      ? (sessionAnswers[currentIndex] as number[]) 
      : (typeof sessionAnswers[currentIndex] === 'number' ? [sessionAnswers[currentIndex] as number] : [])
    const newRatings = [...prevRatings, rating - 1]
    const newAnswers = { ...sessionAnswers, [currentIndex]: newRatings }
    setSessionAnswers(newAnswers)
    
    let updatedXP = sessionXP
    let updatedStreak = streak
    const isFirstEver = prevTotal === 0 && !alreadyRated

    if (correct) {
      if (sfxEnabled) playCorrectSound()
      if (hapticEnabled) triggerHaptic('success')
      triggerCelebrationSparkles({ isBonus: streak >= 5, intensity: streak >= 5 ? 'normal' : 'light' })
      if (alreadyRated) setBadgeMessage("Correct! 🎯")
    } else {
      if (sfxEnabled) playIncorrectSound()
      if (hapticEnabled) triggerHaptic('error')
      if (alreadyRated) setBadgeMessage("Keep going! 💪")
    }
    
    if (alreadyRated) {
      setBadgeVisible(true)
      setTimeout(() => setBadgeVisible(false), 2000)
    }

    if (!alreadyRated) {
      const prevRatio = prevTotal > 0 ? prevCorrect / prevTotal : 0
      const usuallyCorrect = prevRatio >= 0.7 && prevTotal >= 2

      // Trigger background AI generation if user struggled (rating is Again or Hard)
      if (!correct || rating === 2) {
        if (!currentQuestion.hint) {
          axios.post(`/api/v1/deck/${id}/ask-ai`, { question_id: currentQuestion.id, field: 'hint' })
            .then(res => {
              if (res.data.hint) {
                setSession((prev: any) => {
                  if (!prev) return prev;
                  const newQs = [...prev.questions];
                  const targetIdx = newQs.findIndex(q => q.id === currentQuestion.id);
                  if (targetIdx !== -1) {
                    newQs[targetIdx] = { ...newQs[targetIdx], hint: res.data.hint };
                  }
                  return { ...prev, questions: newQs };
                });
              }
            })
            .catch(err => console.error("Error generating background hint:", err));
        }
        if (!currentQuestion.mnemonic) {
          axios.post(`/api/v1/deck/${id}/ask-ai`, { question_id: currentQuestion.id, field: 'mnemonic' })
            .then(res => {
              if (res.data.mnemonic) {
                setSession((prev: any) => {
                  if (!prev) return prev;
                  const newQs = [...prev.questions];
                  const targetIdx = newQs.findIndex(q => q.id === currentQuestion.id);
                  if (targetIdx !== -1) {
                    newQs[targetIdx] = { ...newQs[targetIdx], mnemonic: res.data.mnemonic };
                  }
                  return { ...prev, questions: newQs };
                });
              }
            })
            .catch(err => console.error("Error generating background mnemonic:", err));
        }
      }

      if (correct) {
        updatedStreak = streak + 1
        setStreak(updatedStreak)

        // Context-aware success messages
        let msg = ''
        if (isFirstEver) msg = `First Blood! 🎯`
        else if (updatedStreak >= 10) msg = `UNSTOPPABLE! 🔥 ${updatedStreak}-streak!`
        else if (updatedStreak >= 5) msg = `On Fire! 🔥 ${updatedStreak}-streak bonus!`
        else if (prevRatio < 0.5 && prevTotal >= 2) msg = `Redemption! 📈 You improved!`
        else if (prevRatio >= 0.9 && prevTotal >= 3) msg = `Consistent! ⭐ You always nail this`
        else msg = [`Brilliant! 🚀`, `Perfect! 🎯`, `Nailed it! ✨`, `Excellent! 🌈`][Math.floor(Math.random() * 4)]
        setBadgeMessage(msg)

        setAnswerContext({ wasCorrect: true, prevTotal, prevCorrect, timeTaken, avgTime, newStreak: updatedStreak, xpGained: 0 })
      } else {
        updatedStreak = 0
        setStreak(0)
        
        // Context-aware failure messages
        let msg = ''
        if (isFirstEver) msg = `First try! No worries 💪`
        else if (usuallyCorrect) msg = `Slip! You usually nail this 😅`
        else if (prevRatio === 0 && prevTotal >= 2) msg = `Keep at it! 📚 It'll click soon`
        else msg = [`Nice try! 💪`, `Learning mode! 📚`, `Almost! 🍀`, `Keep going! 🌻`][Math.floor(Math.random() * 4)]
        setBadgeMessage(msg)

        setAnswerContext({ wasCorrect: false, prevTotal, prevCorrect, timeTaken, avgTime, newStreak: 0, xpGained: 0 })
      }

      setBadgeVisible(true)
      setTimeout(() => setBadgeVisible(false), 2500)

      // Check session progress milestones
      const answered = Object.keys(newAnswers).length
      const total = session?.questions?.length || 1
      const pct = Math.round((answered / total) * 100)
      const milestones = [25, 50, 75, 100]
      milestones.forEach(m => {
        if (pct >= m && !milestonesHit.has(m)) {
          setMilestonesHit(prev => new Set([...prev, m]))
          if (m === 100) setTimeout(() => setIsSessionSummaryOpen(true), 800)
        }
      })
    }

    // Immediately update local stats for real-time UI reflection (always run this, even if already rated this session)
    setSession((prev: any) => {
      if (!prev) return prev
      const newSession = { ...prev }
      const newQs = [...newSession.questions]
      const q = { ...newQs[currentIndex] }
      
      const currentStats = q.stats || { 
        total: 0, 
        correct: 0, 
        avg_time: 0,
        again_count: 0,
        hard_count: 0,
        good_count: 0,
        easy_count: 0
      }
      const newTotal = currentStats.total + 1
      const newCorrect = currentStats.correct + (correct ? 1 : 0)
      
      const oldTotalTime = (currentStats.avg_time || 0) * currentStats.total
      const newAvgTime = Math.round((oldTotalTime + timeTaken) / newTotal)
      
      q.stats = {
        total: newTotal,
        correct: newCorrect,
        wrong: newTotal - newCorrect,
        avg_time: newAvgTime,
        again_count: (currentStats.again_count || 0) + (rating === 1 ? 1 : 0),
        hard_count: (currentStats.hard_count || 0) + (rating === 2 ? 1 : 0),
        good_count: (currentStats.good_count || 0) + (rating === 3 ? 1 : 0),
        easy_count: (currentStats.easy_count || 0) + (rating === 4 ? 1 : 0)
      }

      // Estimate future due date locally to prevent immediate queue re-selection before API response
      const localDue = new Date()
      if (rating === 1) localDue.setMinutes(localDue.getMinutes() + 1)
      else if (rating === 2) localDue.setMinutes(localDue.getMinutes() + 5)
      else if (rating === 3) localDue.setMinutes(localDue.getMinutes() + 10)
      else localDue.setDate(localDue.getDate() + 4)

      let nextState = 1 // default to learning state
      if (rating === 4) {
        nextState = 2 // Review
      } else if (q.fsrs?.state === 2 || q.fsrs?.state === 3) {
        nextState = 3 // Relearning
      }

      const nowStr = new Date().toISOString()
      q.fsrs = {
        ...(q.fsrs || { stability: null, difficulty: null, intervals: {} }),
        state: nextState,
        due: localDue.toISOString(),
        first_learned: q.fsrs?.first_learned || nowStr,
        last_reviewed: nowStr
      }

      newQs[currentIndex] = q
      newSession.questions = newQs
      setLastRatedCard({ index: currentIndex, cardId: q.id, prevStreak: prevStreakBeforeRating, optionIndex: rating - 1 })
      return newSession
    })

    saveSession(newAnswers, currentIndex, updatedXP, updatedStreak)

    // Advance to the next card only if Auto Next is enabled (or explicitly requested via autoAdvance)
    const shouldAutoAdvance = autoAdvance !== undefined ? autoAdvance : effectiveAutoAdvance;

    if (shouldAutoAdvance) {
      const advanceDelay = autoAdvance === true 
        ? 180 
        : Math.max(0.5, effectiveAutoNextSec > 0 ? effectiveAutoNextSec : 2) * 1000;

      if (autoAdvanceTimerRef.current) {
        clearTimeout(autoAdvanceTimerRef.current);
      }
      autoAdvanceTimerRef.current = setTimeout(() => {
        handleNext(newAnswers);
      }, advanceDelay);
    }

    try {
      const res = await axios.post('/api/v1/deck/record_answer', {
        question_id: currentQuestion.id,
        is_correct: correct,
        rating: rating,
        time_spent: timeTaken,
        local_date: new Date().toISOString().slice(0, 10),
        session_streak: updatedStreak,
        is_first_ever: isFirstEver,
        mode: activeMode
      })
      
      // If undo was triggered while waiting for this API response, skip all state updates
      // to prevent overwriting the reverted state
      if (undoInProgressRef.current) return;

      const xpGained = res.data.xp_gained || 0;
      if (xpGained > 0) {
        setSessionXP(prev => prev + xpGained);
        addXp(xpGained);
        setXpFloat({ visible: true, amount: xpGained });
        setTimeout(() => setXpFloat({ visible: false, amount: 0 }), 1500);
        
        setAnswerContext(prev => prev ? { ...prev, xpGained } : null);
      }
      
      if (!alreadyRated) {
        if (res.data.goal_update) {
          // Disabled goal completed popup as requested
          // setGoalToast(res.data.goal_update);
          // setTimeout(() => setGoalToast(null), 4000);

          // Real-time update for goals
          setActiveGoal((prev: any) => {
            if (!prev) return prev;
            return {
              ...prev,
              done_today: res.data.goal_update.done_today,
              is_target_met: res.data.goal_update.is_target_met,
              streak_count: res.data.goal_update.streak_count
            };
          });
        }
      }
      // Spaced Repetition Mastery Level Up
      const masteryUpdate = res.data.mastery_update
      if (masteryUpdate) {
        setSession((prevSession: any) => {
          if (!prevSession) return prevSession
          const updatedQuestions = [...prevSession.questions]
          if (updatedQuestions[currentIndex]) {
            updatedQuestions[currentIndex] = {
              ...updatedQuestions[currentIndex],
              box_level: masteryUpdate.new_level,
              fsrs: {
                ...updatedQuestions[currentIndex].fsrs,
                state: masteryUpdate.state !== undefined ? masteryUpdate.state : updatedQuestions[currentIndex].fsrs?.state,
                stability: masteryUpdate.stability !== undefined ? masteryUpdate.stability : updatedQuestions[currentIndex].fsrs?.stability,
                difficulty: masteryUpdate.difficulty !== undefined ? masteryUpdate.difficulty : updatedQuestions[currentIndex].fsrs?.difficulty,
                due: masteryUpdate.due !== undefined ? masteryUpdate.due : updatedQuestions[currentIndex].fsrs?.due,
                first_learned: masteryUpdate.first_learned !== undefined ? masteryUpdate.first_learned : updatedQuestions[currentIndex].fsrs?.first_learned,
                last_review: masteryUpdate.last_review !== undefined ? masteryUpdate.last_review : (masteryUpdate.last_reviewed !== undefined ? masteryUpdate.last_reviewed : updatedQuestions[currentIndex].fsrs?.last_review),
                last_reviewed: masteryUpdate.last_reviewed !== undefined ? masteryUpdate.last_reviewed : updatedQuestions[currentIndex].fsrs?.last_reviewed,
                intervals: masteryUpdate.intervals !== undefined ? masteryUpdate.intervals : updatedQuestions[currentIndex].fsrs?.intervals,
              }
            }
          }
          return {
            ...prevSession,
            questions: updatedQuestions
          }
        })
      }

      const goalUpdate = res.data.goal_update
      if (goalUpdate) {
        
        setActiveGoal((prev: any) => {
          if (!prev) return {
            goal_id: goalUpdate.goal_id,
            quiz_id: Number(id),
            quiz_title: session?.title || "",
            cover_image: session?.cover_image || null,
            total_questions: session?.questions?.length || 0,
            total_learned: goalUpdate.is_new_question ? 1 : 0,
            daily_target: goalUpdate.daily_target,
            done_today: goalUpdate.done_today,
            is_target_met: goalUpdate.is_target_met,
            streak_count: goalUpdate.streak_count,
            days_remaining_est: Math.ceil(Math.max(0, (session?.questions?.length || 0) - (goalUpdate.is_new_question ? 1 : 0)) / goalUpdate.daily_target)
          }
          const updatedLearned = goalUpdate.is_new_question ? prev.total_learned + 1 : prev.total_learned
          const remainingQs = Math.max(0, prev.total_questions - updatedLearned)
          return {
            ...prev,
            done_today: goalUpdate.done_today,
            is_target_met: goalUpdate.is_target_met,
            streak_count: goalUpdate.streak_count,
            total_learned: updatedLearned,
            days_remaining_est: Math.ceil(remainingQs / prev.daily_target)
          }
        })

        // Auto-dismiss milestone toast after 4.5 seconds
        setTimeout(() => {
          setGoalToast(prev => prev ? { ...prev, visible: false } : null)
        }, 4500)

        if (goalUpdate.just_completed) {
          triggerCelebrationSparkles({ isBonus: true, intensity: 'grand' })
        } else if (goalUpdate.is_target_met) {
          if (correct && goalUpdate.done_today > goalUpdate.daily_target) {
            triggerCelebrationSparkles({ isBonus: true, intensity: 'normal' })
          } else {
            triggerCelebrationSparkles({ isBonus: false, intensity: 'light' })
          }
        }
      }



    } catch (e) {
      console.error("Failed to record answer to server:", e)
      showLocalToast("Warning: Your answer was not saved to the server.", "warning")
    }
  }

  const handleUndoRating = async () => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    const targetUndo = (activelyRatedCurrentCard && currentQuestion)
      ? { index: currentIndex, cardId: currentQuestion.id, prevStreak: prevStreakBeforeRating, optionIndex: selectedOption ?? 0 }
      : lastRatedCard;
    if (!targetUndo || undoInProgressRef.current) return;
    undoInProgressRef.current = true;
    try {
      const res = await axios.post('/api/v1/deck/undo_answer', {
        card_id: targetUndo.cardId
      });
      
      if (res.data.status === 'ok') {
        const optionToRevert = targetUndo.optionIndex;
        if (targetUndo.index !== currentIndex) {
          setCurrentIndex(targetUndo.index);
        }
        setLastRatedCard(null);
        // 1. Revert local state — ensure isFlipped=true so FSRS buttons appear on the back face
        setIsFlipped(true);
        setActivelyRatedCurrentCard(false);
        setJustAnswered(false);
        setSelectedOption(null);
        setStreak(targetUndo.prevStreak);
        // Reset showFeedback so the card is in "awaiting rating" state
        setShowFeedback(true);
        
        // Remove this rating from sessionAnswers (handle both array and legacy number formats)
        const prevRatings = sessionAnswers[targetUndo.index];
        const newAnswers = { ...sessionAnswers };
        if (Array.isArray(prevRatings) && prevRatings.length > 0) {
          const newRatings = prevRatings.slice(0, -1);
          if (newRatings.length > 0) {
            newAnswers[targetUndo.index] = newRatings;
          } else {
            delete newAnswers[targetUndo.index];
          }
        } else if (prevRatings !== undefined) {
          // Handle legacy single-number format
          delete newAnswers[targetUndo.index];
        }
        setSessionAnswers(newAnswers);
        
        // 2. Revert XP locally
        const xpDeducted = res.data.xp_deducted || 0;
        if (xpDeducted > 0) {
          setSessionXP(prev => Math.max(0, prev - xpDeducted));
          addXp(-xpDeducted);
        }
        
        // 3. Revert daily goals
        const goalUpdate = res.data.goal_update;
        if (goalUpdate) {
          setGoalToast(prev => {
            if (!prev) return null;
            return {
              ...prev,
              visible: false,
              doneToday: goalUpdate.done_today,
              streakCount: goalUpdate.streak_count,
              isTargetMet: goalUpdate.is_target_met
            };
          });
          
          setActiveGoal((prev: any) => {
            if (!prev) return null;
            const updatedLearned = goalUpdate.is_new_question ? Math.max(0, prev.total_learned - 1) : prev.total_learned;
            const remainingQs = Math.max(0, prev.total_questions - updatedLearned);
            return {
              ...prev,
              done_today: goalUpdate.done_today,
              is_target_met: goalUpdate.is_target_met,
              streak_count: goalUpdate.streak_count,
              total_learned: updatedLearned,
              days_remaining_est: Math.ceil(remainingQs / prev.daily_target)
            };
          });
        }
        
        // 4. Update the card FSRS properties locally
        setSession((prev: any) => {
          if (!prev) return prev;
          const newSession = { ...prev };
          const newQs = [...newSession.questions];
          const q = { ...newQs[currentIndex] };
          
          if (res.data.fsrs) {
            q.fsrs = {
              ...q.fsrs,
              state: res.data.fsrs.state,
              stability: res.data.fsrs.stability,
              difficulty: res.data.fsrs.difficulty,
              due: res.data.fsrs.due,
              last_review: res.data.fsrs.last_review,
              first_learned: res.data.fsrs.first_learned !== undefined ? res.data.fsrs.first_learned : q.fsrs?.first_learned,
              last_reviewed: res.data.fsrs.last_reviewed !== undefined ? res.data.fsrs.last_reviewed : q.fsrs?.last_reviewed,
              intervals: res.data.fsrs.intervals
            };
          }
          
          if (res.data.box_level !== undefined) {
            q.box_level = res.data.box_level;
          }
          
          const isCorrect = optionToRevert !== 0;
          if (q.stats) {
            const currentStats = q.stats;
            const newTotal = Math.max(0, currentStats.total - 1);
            const newCorrect = Math.max(0, currentStats.correct - (isCorrect ? 1 : 0));
            q.stats = {
              ...currentStats,
              total: newTotal,
              correct: newCorrect,
              wrong: Math.max(0, newTotal - newCorrect),
              again_count: Math.max(0, (currentStats.again_count || 0) - (optionToRevert === 0 ? 1 : 0)),
              hard_count: Math.max(0, (currentStats.hard_count || 0) - (optionToRevert === 1 ? 1 : 0)),
              good_count: Math.max(0, (currentStats.good_count || 0) - (optionToRevert === 2 ? 1 : 0)),
              easy_count: Math.max(0, (currentStats.easy_count || 0) - (optionToRevert === 3 ? 1 : 0))
            };
          }
          
          newQs[targetUndo.index] = q;
          newSession.questions = newQs;
          return newSession;
        });

        // Dismiss any remaining toasts/celebrations
        setBadgeVisible(false);
        setActiveMasteryUpgrade(null);
      }
    } catch (e) {
      console.error("Failed to undo rating:", e);
      toast.error("Undo failed. Please try again.");
    } finally {
      undoInProgressRef.current = false;
    }
  };

  const handleAnswer = async (optIdx: number) => {
    if (!currentQuestion) return
    const isCorrect = currentQuestion.options[optIdx].is_correct
    const rating = isCorrect ? 3 : 1
    await handleReviewRating(rating)
  }

  const handleMCQAnswer = async (choiceIdx: number) => {
    if (showFeedback || !currentQuestion || !currentPracticeData) return;
    
    setSelectedOption(choiceIdx);
    setShowFeedback(true);
    setJustAnswered(true);
    
    const isCorrect = choiceIdx === currentPracticeData.correct_index;
    
    const updatedTotalAnswered = practiceTotalAnswered + 1;
    const updatedCorrectCount = isCorrect ? practiceCorrectCount + 1 : practiceCorrectCount;

    setPracticeTotalAnswered(updatedTotalAnswered);
    if (isCorrect) {
      setPracticeCorrectCount(updatedCorrectCount);
    }

    const newAnswers = { ...practiceAnswers, [currentIndex]: choiceIdx };
    setPracticeAnswers(newAnswers);
    
    let updatedXP = sessionXP;
    let updatedStreak = streak;
    
    const prevTotal = currentQuestion.stats?.total || 0;
    const isFirstEver = prevTotal === 0;
    
    if (isCorrect) {
      if (sfxEnabled) playCorrectSound();
      triggerHaptic('success');
      updatedStreak = streak + 1;
      setStreak(updatedStreak);
      
      let bonusXP = 0;
      if (isFirstEver) bonusXP += 10;
      if (updatedStreak >= 5) bonusXP += 1;
      const xpGained = 6 + bonusXP;
      updatedXP = sessionXP + xpGained;
      setSessionXP(updatedXP);
      addXp(xpGained);
      
      setXpFloat({ visible: true, amount: xpGained });
      setTimeout(() => setXpFloat({ visible: false, amount: 0 }), 1500);
      
      triggerCelebrationSparkles({ intensity: 'light' });
      setBadgeMessage("Correct! 🎯");
    } else {
      if (sfxEnabled) playIncorrectSound();
      triggerHaptic('error');
      updatedStreak = 0;
      setStreak(0);
      const xpGained = 1;
      updatedXP = sessionXP + xpGained;
      setSessionXP(updatedXP);
      addXp(xpGained);
      
      setXpFloat({ visible: true, amount: xpGained });
      setTimeout(() => setXpFloat({ visible: false, amount: 0 }), 1500);
      
      setBadgeMessage("Incorrect! 😅");
    }
    
    setBadgeVisible(true);
    setTimeout(() => setBadgeVisible(false), 2000);
    
    saveSession(newAnswers, currentIndex, updatedXP, updatedStreak, updatedTotalAnswered, updatedCorrectCount);
    
    try {
      await axios.post('/api/v1/deck/record_answer', {
        question_id: currentQuestion.id,
        is_correct: isCorrect,
        is_practice: true,
        rating: isCorrect ? 3 : 1,
        time_spent: timeLeftRef.current,
        local_date: new Date().toISOString().slice(0, 10)
      });
    } catch (e) {
      console.error(e);
    }
  };

  const handleTypingAnswer = async () => {
    if (showFeedback || !currentQuestion || !currentPracticeData) return;
    
    const correctAns = currentPracticeData.correct_answer || '';
    const cleanCorrect = correctAns.replace(/<[^<]+?>/g, '').trim().toLowerCase();
    const cleanInput = typingInput.trim().toLowerCase();
    
    const isCorrect = cleanInput === cleanCorrect;
    
    const updatedTotalAnswered = practiceTotalAnswered + 1;
    const updatedCorrectCount = isCorrect ? practiceCorrectCount + 1 : practiceCorrectCount;

    setPracticeTotalAnswered(updatedTotalAnswered);
    if (isCorrect) {
      setPracticeCorrectCount(updatedCorrectCount);
    }

    setShowFeedback(true);
    setJustAnswered(true);
    setTypingFeedback({ checked: true, isCorrect });
    
    const newAnswers = { ...practiceAnswers, [currentIndex]: isCorrect ? 3 : 0 };
    setPracticeAnswers(newAnswers);
    
    let updatedXP = sessionXP;
    let updatedStreak = streak;
    
    const prevTotal = currentQuestion.stats?.total || 0;
    const isFirstEver = prevTotal === 0;
    
    if (isCorrect) {
      if (sfxEnabled) playCorrectSound();
      triggerHaptic('success');
      updatedStreak = streak + 1;
      setStreak(updatedStreak);
      
      let bonusXP = 0;
      if (isFirstEver) bonusXP += 10;
      if (updatedStreak >= 5) bonusXP += 1;
      const xpGained = 6 + bonusXP;
      updatedXP = sessionXP + xpGained;
      setSessionXP(updatedXP);
      addXp(xpGained);
      
      setXpFloat({ visible: true, amount: xpGained });
      setTimeout(() => setXpFloat({ visible: false, amount: 0 }), 1500);
      
      triggerCelebrationSparkles({ intensity: 'light' });
      setBadgeMessage("Excellent! ⌨️");
    } else {
      if (sfxEnabled) playIncorrectSound();
      triggerHaptic('error');
      updatedStreak = 0;
      setStreak(0);
      const xpGained = 1;
      updatedXP = sessionXP + xpGained;
      setSessionXP(updatedXP);
      addXp(xpGained);
      
      setXpFloat({ visible: true, amount: xpGained });
      setTimeout(() => setXpFloat({ visible: false, amount: 0 }), 1500);
      
      setBadgeMessage("Not quite! 💪");
    }
    
    setBadgeVisible(true);
    setTimeout(() => setBadgeVisible(false), 2000);
    
    saveSession(newAnswers, currentIndex, updatedXP, updatedStreak, updatedTotalAnswered, updatedCorrectCount);
    
    try {
      await axios.post('/api/v1/deck/record_answer', {
        question_id: currentQuestion.id,
        is_correct: isCorrect,
        is_practice: true,
        rating: isCorrect ? 3 : 1,
        time_spent: timeLeftRef.current,
        local_date: new Date().toISOString().slice(0, 10)
      });
    } catch (e) {
      console.error(e);
    }
  };

  const navigateToQuestion = (idx: number, customAnswers?: Record<number, any>) => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    setCurrentIndex(idx)
    setIsFlipped(false)
    setActivelyRatedCurrentCard(false)
    setJustAnswered(false)
    setTypingInput('')
    setTypingFeedback(null)
    setSelectedOption(null)
    setIsFlyingOut(false)
    setActiveDragGrade(null)
    setDragOffset({ x: 0, y: 0 })
    cardDragControls.set({ x: 0, y: 0, opacity: 1, rotate: 0 })

    // Đóng toàn bộ các popup, toast, thông báo thành tựu khi chuyển sang câu mới
    setGoalToast(prev => prev ? { ...prev, visible: false } : null)
    setBadgeVisible(false)
    setActiveMasteryUpgrade(null)
    setLearningModeAlert(null)
    
    const isPractice = mainTab === 'practice';
    const activeAnswers = customAnswers || (isPractice ? practiceAnswers : sessionAnswers);
    if (isPractice) {
      const prevAns = activeAnswers[idx]
      if (prevAns !== undefined) {
        setSelectedOption(prevAns)
        setShowFeedback(true)
        if (practiceSubMode === 'typing') {
          setTypingFeedback({ checked: true, isCorrect: prevAns === 3 })
        }
      } else {
        setSelectedOption(null)
        setShowFeedback(false)
        timeLeftRef.current = 0
      }
    } else {
      // Check if the card is unlocked (clock drift buffered) to reset selectedOption for new reviews
      const q = session?.questions?.[idx]
      const isUnlocked = (() => {
        if (!q || !q.fsrs || !q.fsrs.due) return true;
        return parseUTCDate(q.fsrs.due).getTime() - 30000 <= new Date().getTime();
      })()

      const prevOpt = activeAnswers[idx]
      const hasRatedThisSession = prevOpt !== undefined
      const lastRating = Array.isArray(prevOpt) 
        ? prevOpt[prevOpt.length - 1] 
        : (typeof prevOpt === 'number' ? prevOpt : null)

      if (hasRatedThisSession && lastRating !== null && !isUnlocked) {
        setSelectedOption(lastRating)
        setShowFeedback(false)
      } else {
        setSelectedOption(null)
        setShowFeedback(false)
        timeLeftRef.current = 0
      }
    }
    
    setIsEditingNote(false)
    setIsEditingAI(false)
    saveSession(activeAnswers, idx)
  }

  const handlePrev = () => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    cancelAllAudio();
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    if (!session || !session.questions || session.questions.length === 0) return;
    const total = session.questions.length;
    const prevIdx = currentIndex > 0 ? currentIndex - 1 : total - 1;
    navigateToQuestion(prevIdx);
  };

  const handleNext = async (customAnswers?: Record<number, any> | React.MouseEvent) => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    cancelAllAudio();
    // Immediately stop any actively playing server audio and clear speech synthesis queues when transitioning
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }

    if (!session || !session.questions) return

    const questions = session.questions
    const total = questions.length

    // Auto Play mode: purely hands-free navigation with zero grading/XP (respecting cardScope)
    if (activeMode === 'autoplay') {
      const validIndices = questions
        .map((q: any, i: number) => (!q.is_ignored && isCardMatchingScope(q, cardScope)) ? i : -1)
        .filter((i: number) => i !== -1);

      if (validIndices.length === 0) {
        const nextIdx = (currentIndex + 1 < total) ? currentIndex + 1 : 0;
        navigateToQuestion(nextIdx);
        return;
      }

      let nextIdx = validIndices[0];
      if (randomEnabled && validIndices.length > 1) {
        const candidates = validIndices.filter((i: number) => i !== currentIndex);
        nextIdx = candidates[Math.floor(Math.random() * candidates.length)] ?? validIndices[0];
      } else {
        const forward = validIndices.filter((i: number) => i > currentIndex);
        nextIdx = forward.length > 0 ? forward[0] : validIndices[0];
      }
      navigateToQuestion(nextIdx);
      return;
    }

    if ((activeMode === 'flip' || isSpeedSkimMode) && currentQuestion) {
      const alreadyRated = sessionAnswers[currentIndex] !== undefined;
      if (!alreadyRated) {
        const isSkim = isSpeedSkimMode;
        const optimisticXp = isSkim ? 3 : 0;
        if (isSkim) {
          setSessionXP(prev => prev + optimisticXp);
          addXp(optimisticXp);
        }
        // Record view in background so advancing to the next card is instant
        axios.post('/api/v1/deck/record_answer', {
          question_id: currentQuestion.id,
          is_correct: true,
          is_practice: !isSkim, // Flip mode is practice-like; speed_skim is introduction mode with XP & goal tracking
          mode: isSkim ? 'speed_skim' : activeMode,
          attempt_mode: isSkim ? 'speed_skim' : activeMode,
          rating: 3, // count as 'Good' / seen
          time_spent: timeLeftRef.current,
          local_date: new Date().toISOString().slice(0, 10)
        }).then(res => {
          if (isSkim && typeof res.data?.xp_gained === 'number' && res.data.xp_gained !== optimisticXp) {
            const delta = res.data.xp_gained - optimisticXp;
            setSessionXP(prev => prev + delta);
            addXp(delta);
          }
        }).catch(e => {
          console.error(`Failed to record ${activeMode} view:`, e);
        });

        // Update local state and stats
        const prevRatings = Array.isArray(sessionAnswers[currentIndex]) 
          ? (sessionAnswers[currentIndex] as number[]) 
          : (typeof sessionAnswers[currentIndex] === 'number' ? [sessionAnswers[currentIndex] as number] : [])
        const newRatings = [...prevRatings, -2] // index -2 (studied but not evaluated/rated in flip/speed_skim mode)
        const newAnswers = { ...sessionAnswers, [currentIndex]: newRatings }
        setSessionAnswers(newAnswers)

        setSession((prev: any) => {
          if (!prev) return prev
          const newSession = { ...prev }
          const newQs = [...newSession.questions]
          const q = { ...newQs[currentIndex] }
          if (q) {
            const currentStats = q.stats || { 
              total: 0, 
              correct: 0, 
              avg_time: 0,
              again_count: 0,
              hard_count: 0,
              good_count: 0,
              easy_count: 0
            }
            if (isSkim) {
              q.stats = {
                ...currentStats,
                last_answered: new Date().toISOString()
              }
            } else {
              const newTotal = currentStats.total + 1
              const newCorrect = currentStats.correct + 1
              const oldTotalTime = (currentStats.avg_time || 0) * currentStats.total
              const newAvgTime = Math.round((oldTotalTime + timeLeftRef.current) / newTotal)
              q.stats = {
                total: newTotal,
                correct: newCorrect,
                wrong: newTotal - newCorrect,
                avg_time: newAvgTime,
                again_count: currentStats.again_count || 0,
                hard_count: currentStats.hard_count || 0,
                good_count: (currentStats.good_count || 0) + 1,
                easy_count: currentStats.easy_count || 0,
                last_answered: new Date().toISOString()
              }
            }
            newQs[currentIndex] = q
          }
          newSession.questions = newQs
          return newSession
        })
      }
    }

    const getNextPracticeIndex = (currentIdx: number, range: 'all' | 'learned', totalQuestions: any[]): number => {
      const allIndices = totalQuestions.map((_, i) => i);
      const learnedIndices = totalQuestions.map((q, i) => (q.stats?.total || 0) > 0 ? i : -1).filter(i => i !== -1);
      
      const activeIndices = (range === 'learned' && learnedIndices.length > 0) ? learnedIndices : allIndices;
      
      if (activeIndices.length <= 1) return activeIndices[0] || 0;
      
      const otherIndices = activeIndices.filter(i => i !== currentIdx);
      const pool = otherIndices.length > 0 ? otherIndices : activeIndices;
      return pool[Math.floor(Math.random() * pool.length)];
    };

    if (mainTab === 'practice') {
      const nextIdx = getNextPracticeIndex(currentIndex, practiceRange as any, questions);
      
      // Clear the answer for both the current and next card so they are always clickable and reusable
      const newAnswers = { ...practiceAnswers };
      delete newAnswers[currentIndex];
      delete newAnswers[nextIdx];
      setPracticeAnswers(newAnswers);
      
      navigateToQuestion(nextIdx, newAnswers);
      return;
    }

    let nextIdx = -1
    const isEvent = customAnswers && typeof customAnswers === 'object' && ('nativeEvent' in customAnswers || 'target' in customAnswers)
    const updatedAnswers = (customAnswers && !isEvent) ? (customAnswers as Record<number, any>) : { ...sessionAnswers }
    const answeredIndexes = Object.keys(updatedAnswers).map(Number)
    
    const searchParams = new URLSearchParams(window.location.search);
    const urlMode = searchParams.get('mode');
    const urlStep = searchParams.get('step');
    const effectiveMode = urlMode || activeMode || userSettings.quiz_learning_mode || 'fsrs';
    
    try {
      const rmStatus = roadmapStatus;
      const rawIdx = rmStatus?.current_step_index || 0;
      const rawStep = rmStatus?.pipeline?.[rawIdx];
      const activeStepType = effectiveMode === 'roadmap' ? (urlStep || rawStep?.type) : undefined;

      if (id === 'global-focus' || id === 'quick' || (typeof id === 'string' && id.startsWith('folder_'))) {
        if (currentIndex + 1 < total) {
          nextIdx = currentIndex + 1;
        } else {
          setIsFlyingOut(false);
          try {
            cardDragControls.set({ x: 0, y: 0, opacity: 1, rotate: 0 });
          } catch (e) {}
          setFsrsCompletionData({
            is_all_completed: true,
            next_index: -1,
            total_cards: total,
            learned_cards: total,
            message: id === 'global-focus'
              ? 'Splendid! All due FSRS cards from all active decks are completed for today 🎉'
              : 'Session completed! All cards have been reviewed.'
          });
          return;
        }
        navigateToQuestion(nextIdx, updatedAnswers);
        return;
      }

      const answeredIds = answeredIndexes.map(idx => questions[idx]?.id).filter(Boolean);
      const currentCardId = currentQuestion?.id;

      const canPickLocally = Boolean(
        session?.questions?.length &&
        id &&
        id !== 'global-focus' &&
        id !== 'quick' &&
        !String(id).startsWith('folder_')
      );
      let localQuestions = session?.questions || questions
      let localNextData = canPickLocally
        ? pickNextCardLocal({
            questions: localQuestions,
            mode: effectiveMode,
            scope: cardScope,
            stepType: activeStepType,
            answeredIndexes,
            answeredIds,
            currentIndex,
            currentCardId,
            randomEnabled: Boolean(randomEnabled),
            roadmapStatus: rmStatus,
          })
        : null;

      // A completion result from a partial deck is not trustworthy for
      // skim/roadmap-style queues: later batches may contain eligible
      // cards. Fetch batches only in that case, rather than calling
      // next-card after every answer.
      while (
        localNextData?.is_all_completed &&
        paginationRef.current?.has_more &&
        effectiveMode !== 'fsrs'
      ) {
        const beforeLength = localQuestions.length
        localQuestions = await prefetchNextBatch()
        if (localQuestions.length === beforeLength) break
        localNextData = pickNextCardLocal({
          questions: localQuestions,
          mode: effectiveMode,
          scope: cardScope,
          stepType: activeStepType,
          answeredIndexes,
          answeredIds,
          currentIndex,
          currentCardId,
          randomEnabled: Boolean(randomEnabled),
          roadmapStatus: rmStatus,
        })
      }

      if (!localNextData && effectiveMode !== 'roadmap') {
        const answeredSet = new Set(answeredIndexes)
        let candidate = localQuestions.findIndex((q: any, idx: number) => idx > currentIndex && !q.is_ignored && !answeredSet.has(idx))
        if (candidate === -1 && paginationRef.current?.has_more) {
          localQuestions = await prefetchNextBatch()
          candidate = localQuestions.findIndex((q: any, idx: number) => idx > currentIndex && !q.is_ignored && !answeredSet.has(idx))
        }
        if (candidate === -1) {
          candidate = localQuestions.findIndex((q: any, idx: number) => idx !== currentIndex && !q.is_ignored && !answeredSet.has(idx))
        }
        if (candidate >= 0) {
          localNextData = { next_index: candidate, card_id: localQuestions[candidate]?.id }
        }
      }

      const res = localNextData
        ? { data: localNextData }
        : await axios.post(`/api/v1/deck/${id}/next-card`, {
            mode: effectiveMode,
            scope: cardScope,
            step_type: activeStepType,
            answered_indexes: answeredIndexes,
            answered_ids: answeredIds,
            current_index: currentIndex,
            current_card_id: currentCardId,
            random_enabled: Boolean(randomEnabled)
          });
      if (res.data) {
        if (res.data.is_all_completed || res.data.next_index === -1) {
          setIsFlyingOut(false);
          try {
            cardDragControls.set({ x: 0, y: 0, opacity: 1, rotate: 0 });
          } catch (e) {}
          setFsrsCompletionData(res.data);
          if (activeMode === 'roadmap' && refetchRoadmap) {
            refetchRoadmap();
          }
          return;
        } else {
          setFsrsCompletionData(null);
          if (res.data.card_id) {
            const currentQuestions = sessionQuestionsRef.current.length > 0 ? sessionQuestionsRef.current : questions;
            let mapped = currentQuestions.findIndex((q: any) => q.id === res.data.card_id);
            if (mapped === -1 && paginationRef.current?.has_more) {
              const updatedQs = await prefetchNextBatch();
              mapped = updatedQs.findIndex((q: any) => q.id === res.data.card_id);
            }
            if (mapped !== -1) {
              nextIdx = mapped;
            } else if (res.data.next_index !== undefined && res.data.next_index >= 0 && res.data.next_index < (sessionQuestionsRef.current.length || questions.length)) {
              nextIdx = res.data.next_index;
            }
          } else if (res.data.next_index !== undefined && res.data.next_index >= 0 && res.data.next_index < (sessionQuestionsRef.current.length || questions.length)) {
            nextIdx = res.data.next_index;
          }
        }
      }
      if (nextIdx === -1 || nextIdx === currentIndex) {
        if (effectiveMode === 'fsrs_review' || effectiveMode === 'new' || (effectiveMode === 'review' && res?.data?.learned_cards === 0)) {
          setFsrsCompletionData(res?.data || { is_all_completed: true, next_index: -1 });
          return;
        }
        if (isSpeedSkimMode && cardScope !== 'all') {
          const validIndices = questions
            .map((q: any, i: number) => (!q.is_ignored && isCardMatchingScope(q, cardScope)) ? i : -1)
            .filter((i: number) => i !== -1);
          const forward = validIndices.filter((i: number) => i > currentIndex);
          nextIdx = forward.length > 0 ? forward[0] : (validIndices[0] ?? 0);
        } else {
          nextIdx = (currentIndex + 1 < total) ? currentIndex + 1 : 0;
        }
      }
    } catch (err) {
      console.error("Failed to fetch next card from backend", err)
      setIsFlyingOut(false);
      try {
        cardDragControls.set({ x: 0, y: 0, opacity: 1, rotate: 0 });
      } catch (e) {}
      if (effectiveMode === 'fsrs_review' || effectiveMode === 'new') {
        setFsrsCompletionData({ is_all_completed: true, next_index: -1 });
        return;
      }
      if (isSpeedSkimMode && cardScope !== 'all') {
        const validIndices = questions
          .map((q: any, i: number) => (!q.is_ignored && isCardMatchingScope(q, cardScope)) ? i : -1)
          .filter((i: number) => i !== -1);
        const forward = validIndices.filter((i: number) => i > currentIndex);
        nextIdx = forward.length > 0 ? forward[0] : (validIndices[0] ?? 0);
      } else {
        nextIdx = (currentIndex + 1 < total) ? currentIndex + 1 : 0;
      }
    }

    if (nextIdx === currentIndex) {
      setIsFlyingOut(false);
      try {
        cardDragControls.set({ x: 0, y: 0, opacity: 1, rotate: 0 });
      } catch (e) {}
    }

    navigateToQuestion(nextIdx, updatedAnswers)
  }

  // Auto-advance timer in Skim Mode (when card is flipped to back face)
  useEffect(() => {
    if (!isSpeedSkimMode || effectiveAutoNextSec <= 0 || !isFlipped || hasRated || isFlyToolbarOpen || isQuitModalOpen) {
      return;
    }

    if (isPlayingAudio || isLoadingAudio) {
      // Audio is actively playing or loading. Once audio finishes, isPlayingAudio will transition to false.
      return;
    }

    // Auto-advance based on user-selected delay (1s, 2s, or 3s)
    const advanceDelay = effectiveAutoNextSec * 1000;
    const timer = setTimeout(() => {
      handleNext();
    }, advanceDelay);

    return () => {
      clearTimeout(timer);
    };
  }, [
    isSpeedSkimMode,
    effectiveAutoNextSec,
    isFlipped,
    hasRated,
    isPlayingAudio,
    isLoadingAudio,
    isFlyToolbarOpen,
    isQuitModalOpen,
    currentIndex
  ]);

  // Auto Play Hands-Free Loop Effect
  useEffect(() => {
    if (activeMode !== 'autoplay' || isAutoPlayPaused) {
      return;
    }
    if (
      isFlyToolbarOpen ||
      isQuitModalOpen ||
      isMapOpen ||
      isStatsOpen ||
      isSessionSummaryOpen
    ) {
      return;
    }

    if (isPlayingAudio || isLoadingAudio) {
      // Audio is actively playing or loading; wait for it to finish
      return;
    }

    if (!isFlipped) {
      // Front face -> Auto-flip to Back face
      const frontDelayMs = Math.max(500, Math.round((autoFrontDelay || 2.0) * 1000));
      const timer = setTimeout(() => {
        setIsFlipped(true);
        setJustAnswered(true);
      }, frontDelayMs);
      return () => clearTimeout(timer);
    } else {
      // Back face -> Auto-advance to Next card
      const backDelayMs = Math.max(500, Math.round((autoBackDelay || 3.0) * 1000));
      const timer = setTimeout(() => {
        handleNext();
      }, backDelayMs);
      return () => clearTimeout(timer);
    }
  }, [
    activeMode,
    isAutoPlayPaused,
    isFlipped,
    isPlayingAudio,
    isLoadingAudio,
    autoPlayAudio,
    autoFrontDelay,
    autoBackDelay,
    isFlyToolbarOpen,
    isQuitModalOpen,
    isMapOpen,
    isStatsOpen,
    isSessionSummaryOpen,
    currentIndex
  ]);

  const applyLearningMode = async (mode: string, order?: 'sequential' | 'random') => {
    setAutoNextSec(null)
    setFsrsCompletionData(null)

    let effectiveRandom = randomEnabled
    if (order !== undefined) {
      effectiveRandom = (order === 'random')
      setRandomEnabled(effectiveRandom)
      saveGeneralSettings({ random_enabled: effectiveRandom })
    }

    if (mode === 'hybrid') {
      const orderParam = order ? `&order=${order}` : (effectiveRandom ? '&order=random' : '&order=sequential')
      navigate(`/hybrid/${id}/play?${orderParam}`, { replace: true })
      return
    }

    setActiveMode(mode)
    saveGeneralSettings({ learning_mode: mode })

    const orderParam = order ? `&order=${order}` : (effectiveRandom ? '&order=random' : '&order=sequential')
    navigate(`/flashcard/${id}/play?mode=${mode}${orderParam}`, { replace: true })

    if (!session || !session.questions) return

    // If the current question is already answered (feedback is shown), 
    // we don't jump immediately. The next question will automatically follow the new mode.
    if (showFeedback) return

    const updatedAnswers = { ...sessionAnswers }
    const answeredIndexes = Object.keys(updatedAnswers).map(Number)

    let targetIdx = -1
    if (id === 'global-focus' || id === 'quick' || (typeof id === 'string' && id.startsWith('folder_'))) {
      targetIdx = currentIndex
    } else {
      try {
        const answeredIds = answeredIndexes.map(idx => session.questions[idx]?.id).filter(Boolean);
        const currentCardId = currentQuestion?.id;
        const localNext = mode !== 'roadmap'
          ? pickNextCardLocal({
              questions: session.questions,
              mode,
              scope: cardScope,
              answeredIndexes,
              answeredIds,
              currentIndex,
              currentCardId,
              randomEnabled: effectiveRandom,
              roadmapStatus: null,
            })
          : null
        const res = localNext
          ? { data: localNext }
          : mode === 'roadmap'
            ? await axios.post(`/api/v1/deck/${id}/next-card`, {
                mode: mode,
                answered_indexes: answeredIndexes,
                answered_ids: answeredIds,
                current_index: currentIndex,
                current_card_id: currentCardId,
                random_enabled: effectiveRandom
              })
            : { data: { next_index: currentIndex, card_id: currentCardId } }
        if (res.data) {
          if (res.data.is_all_completed || res.data.next_index === -1) {
            setFsrsCompletionData(res.data);
            setCurrentIndex(-1);
            return;
          } else {
            setFsrsCompletionData(null);
            if (res.data.card_id) {
              const mapped = session.questions.findIndex((q: any) => q.id === res.data.card_id);
              if (mapped !== -1) {
                targetIdx = mapped;
              } else if (res.data.next_index !== undefined && res.data.next_index >= 0 && res.data.next_index < session.questions.length) {
                targetIdx = res.data.next_index;
              }
            } else if (res.data.next_index !== undefined && res.data.next_index >= 0 && res.data.next_index < session.questions.length) {
              targetIdx = res.data.next_index;
            }
          }
        }
      } catch (err) {
        console.error("Failed to fetch next card from backend for mode update", err)
        targetIdx = currentIndex
      }
    }

    if (targetIdx !== -1 && targetIdx !== currentIndex) {
      navigateToQuestion(targetIdx, updatedAnswers)
    }
  }

  const handleIgnoreQuestion = async () => {
    if (!currentQuestion) return;
    try {
      const newIgnoreState = !currentQuestion.is_ignored;
      
      const updatedQuestions = [...session.questions];
      updatedQuestions[currentIndex] = {
        ...currentQuestion,
        is_ignored: newIgnoreState
      };
      setSession({ ...session, questions: updatedQuestions });
      
      await axios.post(`/api/v1/deck/question/${currentQuestion.id}/ignore`, {
        is_ignored: newIgnoreState
      });
      
      if (newIgnoreState) {
        handleNext();
      }
    } catch (e) {
      console.error("Failed to ignore question", e);
      const revertedQuestions = [...session.questions];
      revertedQuestions[currentIndex] = {
        ...currentQuestion,
        is_ignored: !currentQuestion.is_ignored
      };
      setSession({ ...session, questions: revertedQuestions });
    }
  };

  const handleStarQuestion = async () => {
    if (!currentQuestion) return;
    try {
      const newStarState = !currentQuestion.is_starred;
      
      const updatedQuestions = [...session.questions];
      updatedQuestions[currentIndex] = {
        ...currentQuestion,
        is_starred: newStarState
      };
      setSession({ ...session, questions: updatedQuestions });
      
      await axios.post(`/api/v1/deck/question/${currentQuestion.id}/star`, {
        is_starred: newStarState
      });
    } catch (e) {
      console.error("Failed to star question", e);
      const revertedQuestions = [...session.questions];
      revertedQuestions[currentIndex] = {
        ...currentQuestion,
        is_starred: !currentQuestion.is_starred
      };
      setSession({ ...session, questions: revertedQuestions });
    }
  };

  // ── Desktop Keyboard Navigation Shortcuts ──
  useFlashcardKeyboard({
    isModalOpen: Boolean(
      isMapOpen ||
      isStatsOpen ||
      isEditModalOpen ||
      isQuitModalOpen ||
      isSessionSummaryOpen
    ),
    activeMode,
    isFlipped,
    hasRated: Boolean(hasRated),
    isSpeedSkimMode,
    activelyRatedCurrentCard,
    toggleAutoPlayPause: () => setIsAutoPlayPaused(prev => !prev),
    onFlip: () => {
      setIsFlipped(true);
      setShowFeedback(true);
      setJustAnswered(true);
    },
    onFlipBack: () => setIsFlipped(false),
    onNext: handleNext,
    onPrev: handlePrev,
    onRate: handleReviewRating,
    onReplayAudio: () => {
      if (isFlipped) playCardAudio('back');
      else playCardAudio('front');
    },
    onUndo: handleUndoRating,
    onToggleStar: handleStarQuestion,
    onToggleHint: () => handleOpenInsights(currentQuestion, 'content')
  });

  const openEditModal = (targetCard?: any) => {
    const cardToEdit = targetCard || currentQuestion
    if (!cardToEdit) return
    
    const others = cardToEdit.others ? { ...cardToEdit.others } : {};
    // Strip out column fields from others if they leaked in
    const systemFields = ['front_img', 'back_img', 'front_audio_url', 'back_audio_url', 'front_audio_content', 'back_audio_content'];
    systemFields.forEach(f => delete others[f]);

    setEditFormData({
      id: cardToEdit.id,
      deck_id: cardToEdit.deck_id || id,
      content: cardToEdit.content || cardToEdit.front || '',
      explanation: cardToEdit.explanation || cardToEdit.back || '',
      front: cardToEdit.content || cardToEdit.front || '',
      back: cardToEdit.explanation || cardToEdit.back || '',
      ai_explanation: cardToEdit.ai_explanation,
      image: cardToEdit.image || '',
      audio: cardToEdit.audio || '',
      front_img: cardToEdit.front_img || '',
      back_img: cardToEdit.back_img || '',
      front_audio_url: cardToEdit.front_audio_url || '',
      back_audio_url: cardToEdit.back_audio_url || '',
      front_audio_content: cardToEdit.front_audio_content || '',
      back_audio_content: cardToEdit.back_audio_content || '',
      options: (cardToEdit.options || []).map((o: any) => ({ id: o.id, content: o.content, is_correct: o.is_correct })),
      others: others
    })
    setIsEditModalOpen(true)

    if (cardToEdit.id && session?.others_pruned) {
      axios.get(`/api/v1/deck/card/${cardToEdit.id}`).then((res) => {
        if (res.data?.others) {
          const fullOthers = { ...res.data.others };
          systemFields.forEach(f => delete fullOthers[f]);
          setEditFormData((prev: any) => prev && prev.id === cardToEdit.id ? { ...prev, others: fullOthers } : prev);
        }
      }).catch(() => {});
    }
  }

  const handleSaveEdit = async (updatedCardData: any) => {
    if (!updatedCardData) return
    const targetId = updatedCardData.id || currentQuestion?.id
    if (!targetId) return
    setIsSavingEdit(true)
    
    try {
      // Safely parse other_content JSON if provided
      const finalOthers = { ...(updatedCardData.others || {}) };
      const systemFields = ['front_img', 'back_img', 'front_audio_url', 'back_audio_url', 'front_audio_content', 'back_audio_content'];
      systemFields.forEach(f => delete finalOthers[f]);
      
      if (finalOthers.other_content) {
        try {
          // If valid JSON, parse it for database storage
          finalOthers.other_content = typeof finalOthers.other_content === 'string'
            ? JSON.parse(finalOthers.other_content)
            : finalOthers.other_content;
        } catch (je) {
          console.warn("other_content is not JSON, saving as raw string:", je)
        }
      }

      // Auto-recompile grammar back formula if card has grammar formula components
      if (finalOthers.cách_kết_hợp || finalOthers.cong_thuc) {
        const formulaKetHop = finalOthers.cách_kết_hợp || finalOthers.cong_thuc || ''
        const formulaNghia = finalOthers.nghĩa || updatedCardData.back || updatedCardData.explanation || ''
        const formulaVd1 = finalOthers.ví_dụ_1 || ''
        const formulaDich1 = finalOthers.dịch_ví_dụ_1 || ''
        const formulaTag = finalOthers.tag || finalOthers.chú_ý || ''
        if (formulaNghia && formulaKetHop && formulaVd1) {
          const compiledBack = compileGrammarBackFormula(formulaNghia, formulaKetHop, formulaVd1, formulaDich1, formulaTag)
          updatedCardData.back = compiledBack
          updatedCardData.explanation = compiledBack
          finalOthers.cong_thuc = formulaKetHop
          delete finalOthers.back
        }
      }

      // Sync correctness explanation to options content
      const updatedOptions = (updatedCardData.options || []).map((opt: any) => {
        if (opt.is_correct && (updatedCardData.explanation || updatedCardData.back)) {
          return { ...opt, content: updatedCardData.explanation || updatedCardData.back }
        }
        return opt
      })

      const payload = {
        content: updatedCardData.content || updatedCardData.front || '',
        explanation: updatedCardData.explanation || updatedCardData.back || '',
        ai_explanation: updatedCardData.ai_explanation,
        hint: updatedCardData.hint || null,
        mnemonic: updatedCardData.mnemonic || null,
        image: updatedCardData.image || null,
        audio: updatedCardData.audio || null,
        front_img: updatedCardData.front_img || '',
        back_img: updatedCardData.back_img || '',
        front_audio_url: updatedCardData.front_audio_url || '',
        back_audio_url: updatedCardData.back_audio_url || '',
        front_audio_content: updatedCardData.front_audio_content || '',
        back_audio_content: updatedCardData.back_audio_content || '',
        others: finalOthers,
        options: updatedOptions
      };

      await axios.patch(`/api/v1/deck/question/${targetId}`, payload)
      if (id) invalidateDeckCache(id)
      
      // Update local state
      setSession((prev: any) => {
        if (!prev?.questions) return prev
        const targetIdx = prev.questions.findIndex((q: any) => q.id === targetId)
        if (targetIdx === -1) return prev
        const newQs = [...prev.questions]
        newQs[targetIdx] = {
          ...newQs[targetIdx],
          ...payload,
          front: payload.content,
          back: payload.explanation,
          options: updatedOptions
        }
        return { ...prev, questions: newQs }
      })
      
      // Update previewInsightCard if open
      setPreviewInsightCard((prev: any) => {
        if (prev && prev.id === targetId) {
          return {
            ...prev,
            ...payload,
            front: payload.content,
            back: payload.explanation,
            options: updatedOptions
          }
        }
        return prev
      })

      setEditFormData(null)
      setIsEditModalOpen(false)
      showLocalToast("Card updated successfully! ✓", "success")
    } catch (e) {
      console.error("Failed to save edited question:", e)
      toast.error("Failed to save changes.")
    } finally {
      setIsSavingEdit(false)
    }
  }

  const copyCurrentTabContent = (type: 'default' | 'prompt' | 'question' = 'default', activeTabId?: string) => {
    let content = ''
    if (activeFeedbackTab === 'insight') {
      if (type === 'question') {
        content = currentQuestion?.content || ''
      } else if (type === 'prompt') {
        const targetPrompt = session.ai_prompts?.find((p: any) => p.column === activeTabId || p.id === activeTabId)
        const promptTemplate = targetPrompt?.prompt || ''
        
        if (promptTemplate) {
          const optionsText = currentQuestion?.options ? currentQuestion.options.map((opt, i) => `${String.fromCharCode(65 + i)}. ${opt.content}`).join('\n') : ''
          const correctOpt = currentQuestion?.options?.find(o => o.is_correct)
          const correctAnswerText = correctOpt ? `${String.fromCharCode(65 + (currentQuestion?.options?.indexOf(correctOpt) ?? 0))}. ${correctOpt.content}` : 'Unknown'
          
          content = promptTemplate
            .replace(/{{question}}/g, currentQuestion?.content || '')
            .replace(/{{options}}/g, optionsText)
            .replace(/{{correct_answer}}/g, correctAnswerText)
            .replace(/{{global_instruction}}/g, session.instruction || '')
            .replace(/{{quiz_title}}/g, session.title || '')
            .replace(/{{quiz_description}}/g, session.description || '')
        }
      } else {
        if (activeTabId === 'explanation' || activeTabId === 'back') {
          content = currentQuestion?.explanation || ''
        } else {
          content = currentQuestion?.others?.ai_responses?.[activeTabId || ''] || currentQuestion?.others?.[activeTabId || ''] || ''
        }
      }
    }
    else if (activeFeedbackTab === 'note') content = personalNote || ''
    
    if (content) {
      navigator.clipboard.writeText(content)
      setIsCopied(true)
      setTimeout(() => setIsCopied(false), 1500)
      setIsCopyMenuOpen(false)
    }
  }

  const handleEditCurrentTab = () => {
    if (activeFeedbackTab === 'note') {
      if (isEditingNote) saveNote()
      setIsEditingNote(!isEditingNote)
    } else {
      openEditModal()
    }
  }

  const copyQuestionToClipboard = () => {
    if (!currentQuestion) return
    const text = `Question: ${currentQuestion.content}\n` + 
                 currentQuestion.options.map((opt, i) => `${String.fromCharCode(65 + i)}: ${opt.content}`).join('\n')
    navigator.clipboard.writeText(text)
    toast.success("Copied to clipboard!")
  }

  const renderPracticeLockScreen = () => {
    return (
      <div className="flex-1 bg-white/60 backdrop-blur-xl md:rounded-[2rem] rounded-[1.25rem] border border-slate-100 md:p-12 p-6 flex flex-col items-center justify-center text-center shadow-2xl shadow-indigo-100/40 min-h-[400px]">
        <div className="max-w-md mx-auto space-y-6">
          <motion.div 
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", damping: 15 }}
            className="w-20 h-20 bg-indigo-50 border border-indigo-100/80 rounded-[2rem] flex items-center justify-center text-indigo-500 mx-auto shadow-inner"
          >
            <Lock className="w-10 h-10" />
          </motion.div>
          
          <div className="space-y-2">
            <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight italic">
              Practice Mode Not Configured
            </h2>
            <p className="text-xs text-slate-400 font-medium leading-relaxed max-w-sm mx-auto">
              The deck creator has not configured practice modes (MCQ, Typing, Listening) for this deck yet.
            </p>
          </div>
          
          <div className="pt-2">
            <div className="inline-flex items-center gap-2 px-4 py-2 bg-slate-50 border border-slate-100 rounded-2xl text-[10px] font-black text-slate-400 uppercase tracking-wider">
              <span>Practice Setup Pending</span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderPracticeSetupScreen = () => {
    return (
      <div className="flex-1 bg-white md:rounded-[2rem] rounded-[1.25rem] border border-slate-100 md:p-8 p-6 flex flex-col justify-between shadow-2xl shadow-indigo-100/40 min-h-0 overflow-y-auto">
        <div className="max-w-2xl mx-auto w-full py-4">
          <div className="text-center mb-6">
            <div className="w-14 h-14 bg-indigo-50 rounded-2xl flex items-center justify-center text-indigo-600 mx-auto mb-3 border border-indigo-100">
              <Sliders className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-black text-slate-800">
              Practice Configuration: {practiceSubMode === 'mcq' ? 'Multiple Choice' : practiceSubMode === 'typing' ? 'Typing' : 'Listening'}
            </h2>
            <p className="text-xs text-slate-400 mt-1">Select the question and answer column pairs for practice mode.</p>
          </div>

          <div className="space-y-4 mb-6">
            <span className="text-[10px] font-black text-slate-400 tracking-wider uppercase block">Active Question-Answer Pairs</span>
            {setupPairs.map((pair, idx) => (
              <div key={idx} className="flex items-center gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-100">
                <div className="flex-1">
                  <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider block mb-1">Question Column</label>
                  <select
                    value={pair.q}
                    onChange={(e) => {
                      const newPairs = [...setupPairs];
                      newPairs[idx].q = e.target.value;
                      setSetupPairs(newPairs);
                    }}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:border-indigo-500 transition-all"
                  >
                    {availableColumns.map(col => (
                      <option key={col} value={col}>{col.toUpperCase()}</option>
                    ))}
                  </select>
                </div>

                <div className="text-slate-300 font-bold text-xs mt-4">➔</div>

                <div className="flex-1">
                  <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider block mb-1">Answer Column</label>
                  <select
                    value={pair.a}
                    onChange={(e) => {
                      const newPairs = [...setupPairs];
                      newPairs[idx].a = e.target.value;
                      setSetupPairs(newPairs);
                    }}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:border-indigo-500 transition-all"
                  >
                    {availableColumns.map(col => (
                      <option key={col} value={col}>{col.toUpperCase()}</option>
                    ))}
                  </select>
                </div>

                {setupPairs.length > 1 && (
                  <button
                    onClick={() => {
                      const newPairs = setupPairs.filter((_, i) => i !== idx);
                      setSetupPairs(newPairs);
                    }}
                    className="mt-4 p-2 rounded-xl bg-rose-50 text-rose-500 hover:bg-rose-100 transition-all border border-rose-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}

            <button
              onClick={() => setSetupPairs([...setupPairs, { q: 'front', a: 'back' }])}
              className="w-full py-3 rounded-2xl border border-dashed border-slate-200 text-slate-500 hover:text-indigo-600 hover:border-indigo-300 hover:bg-indigo-50/20 text-xs font-bold transition-all flex items-center justify-center gap-1.5"
            >
              <span>+ Add Pair</span>
            </button>
          </div>

          {(practiceSubMode === 'mcq' || practiceSubMode === 'listening') && (
            <div className="mb-6 bg-slate-50 p-4 rounded-2xl border border-slate-100">
              <label className="text-[10px] font-black text-slate-400 tracking-wider uppercase block mb-2">Number of MCQ Choices</label>
              <div className="grid grid-cols-4 gap-2">
                {[3, 4, 5, 6].map(num => (
                  <button
                    key={num}
                    onClick={() => setSetupNumChoices(num)}
                    className={cn(
                      "py-2 rounded-xl text-xs font-black transition-all border",
                      setupNumChoices === num
                        ? "bg-white border-indigo-500 text-indigo-600 shadow-sm shadow-indigo-100"
                        : "bg-white border-slate-200 text-slate-500 hover:text-slate-700 hover:border-slate-300"
                    )}
                  >
                    {num} Choices {num === 4 && "(Recommended)"}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="max-w-2xl mx-auto w-full flex flex-col md:flex-row gap-3 pt-4 border-t border-slate-50">
          {canEdit && (
            <button
              onClick={() => savePracticeSettings(setupPairs, setupNumChoices, true)}
              className="flex-1 py-4 rounded-2xl bg-slate-50 border border-slate-200 text-slate-600 font-black text-xs uppercase hover:bg-slate-100 active:scale-95 transition-all shadow-sm flex items-center justify-center gap-1.5"
            >
              <Sliders className="w-4 h-4" />
              <span>Set as Deck Default</span>
            </button>
          )}

          <button
            onClick={() => savePracticeSettings(setupPairs, setupNumChoices, false)}
            className="flex-[2] py-4 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 text-white font-black text-xs uppercase hover:shadow-lg hover:shadow-indigo-100 active:scale-95 transition-all flex items-center justify-center gap-1.5"
          >
            <Sparkles className="w-4 h-4" />
            <span>Save & Start Practice 🚀</span>
          </button>
        </div>
      </div>
    );
  };

  const renderPracticeScreen = () => {
    const practiceData = currentPracticeData;
    if (!currentQuestion || !practiceData) {
      return (
        <div className="flex-1 bg-white md:rounded-[2rem] rounded-[1.25rem] border border-slate-100 flex items-center justify-center font-bold text-slate-400">
          No practice questions ready...
        </div>
      );
    }

    const { question, choices, correct_index, correct_answer, question_key, answer_key } = practiceData;
    const answered = practiceAnswers[currentIndex] !== undefined;

    if (!question || !correct_answer) {
      return (
        <div className="flex-1 bg-white md:rounded-[3rem] rounded-[2rem] border border-slate-100 p-8 flex flex-col items-center justify-center text-center gap-4 shadow-2xl shadow-indigo-100/40">
          <div className="w-16 h-16 bg-amber-50 rounded-2xl border border-amber-100 flex items-center justify-center text-amber-500 mb-2">
            <Sliders className="w-8 h-8 animate-pulse" />
          </div>
          <h3 className="text-lg font-black text-slate-800">Question-Answer Pairs Not Configured</h3>
          <p className="text-xs text-slate-400 max-w-sm leading-relaxed">
            No question-answer pair found. Please configure question-answer column pairs to start practice mode!
          </p>
          <button
            onClick={() => navigate(`/practice/${id}/setting`)}
            className="mt-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 text-white font-black text-xs uppercase hover:shadow-lg active:scale-95 transition-all flex items-center gap-1.5"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Configure Practice ⚙️</span>
          </button>
        </div>
      );
    }

    return (
      <div className="flex-1 bg-white md:rounded-[2rem] rounded-[1.25rem] border border-slate-100 md:p-8 p-6 flex flex-col justify-between shadow-2xl shadow-indigo-100/40 min-h-0 overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <span className="text-[9px] font-black tracking-wider text-indigo-600 bg-indigo-50/80 px-2.5 py-1.5 rounded-lg border border-indigo-100/50 uppercase shadow-sm flex items-center gap-1">
              <span>{question_key.toUpperCase()}</span>
              <span className="opacity-60">➔</span>
              <span className="font-extrabold">{answer_key.toUpperCase()}</span>
            </span>
          </div>
          <span className="text-[10px] font-black tracking-wider text-slate-500 bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-100 shadow-sm">
            Practice: #{practiceTotalAnswered + 1}
          </span>
        </div>

        <div className="flex-1 flex flex-col items-center justify-center py-6 text-center">
          {showImages && currentQuestion.image && practiceSubMode !== 'listening' && (
            <img 
              src={resolveMediaUrl(currentQuestion.image) || undefined} 
              alt="Question" 
              className="max-h-36 object-contain rounded-2xl mb-4 border border-slate-100 shadow-sm cursor-zoom-in hover:opacity-95 transition-opacity" 
              onClick={() => setZoomedImage(resolveMediaUrl(currentQuestion.image) || null)}
            />
          )}
          
          {practiceSubMode === 'listening' ? (
            <div className="flex flex-col items-center gap-4">
              <div 
                onClick={() => {
                  const { question: qText, question_key: qKey } = practiceData!;
                  if (qKey === 'front') {
                    playCardAudio('front');
                  } else if (qKey === 'back') {
                    playCardAudio('back');
                  } else {
                    speakWithEdgeTTS(qText);
                  }
                }}
                className="relative w-24 h-24 rounded-full bg-indigo-50 border border-indigo-100 flex items-center justify-center shadow-lg shadow-indigo-100/50 hover:bg-indigo-100/30 active:scale-95 transition-all cursor-pointer group"
                title="Click to replay audio"
              >
                <div className="absolute inset-0 rounded-full bg-indigo-400/10 animate-ping" />
                <div className="absolute inset-2 rounded-full bg-indigo-300/20 animate-pulse" />
                <Play className="w-8 h-8 text-indigo-600 fill-indigo-600 group-hover:scale-110 transition-transform" />
              </div>
              <span className="text-[10px] font-black text-slate-400 tracking-wider uppercase mt-2">Click to replay</span>
            </div>
          ) : (
            <h2 className="text-2xl md:text-3xl font-black text-slate-800 leading-normal max-w-2xl px-4">
              <TypewriterText text={question} />
            </h2>
          )}
        </div>

        <div className="w-full max-w-2xl mx-auto pt-4 border-t border-slate-50">
          {['mcq', 'listening'].includes(practiceSubMode) && choices && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
              {choices.map((choice: string, idx: number) => {
                const isSelected = selectedOption === idx;
                const isCorrectChoice = idx === correct_index;
                
                let btnStyle = "border-slate-200 hover:bg-slate-50 text-slate-700 active:scale-[0.98] ";
                
                if (answered) {
                  if (isCorrectChoice) {
                    btnStyle = "bg-emerald-700 border-emerald-800 text-white shadow-lg shadow-emerald-700/25 scale-[1.02] ";
                  } else if (isSelected) {
                    btnStyle = "bg-rose-600 border-rose-700 text-white shadow-lg shadow-rose-600/25 ";
                  } else {
                    btnStyle = "border-slate-100 bg-slate-50 opacity-40 text-slate-400 pointer-events-none ";
                  }
                }

                return (
                  <button
                    key={idx}
                    onClick={() => handleMCQAnswer(idx)}
                    disabled={answered}
                    className={cn(
                      "group p-4 rounded-2xl border text-left font-bold text-sm transition-all duration-200 flex items-center justify-between gap-3 min-h-[56px] shadow-sm",
                      btnStyle
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <span className={cn(
                        "w-5 h-5 rounded-lg flex items-center justify-center text-[10px] font-black border",
                        answered && isCorrectChoice ? "bg-white text-emerald-600 border-emerald-400" :
                        answered && isSelected ? "bg-white text-rose-600 border-rose-400" :
                        "bg-white border-slate-200 text-slate-400"
                      )}>
                        {idx + 1}
                      </span>
                      <span dangerouslySetInnerHTML={{ __html: parseBBCodeToHtml(choice) }} />
                    </div>

                    {answered && isCorrectChoice && (
                      <Check className="w-4 h-4 stroke-[3] text-white flex-shrink-0" />
                    )}
                    {answered && isSelected && !isCorrectChoice && (
                      <X className="w-4 h-4 stroke-[3] text-white flex-shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {practiceSubMode === 'typing' && (
            <div className="space-y-4 mb-4">
              {!answered ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typingInput && typingInput.trim()) {
                      handleTypingAnswer();
                    }
                  }}
                  className="w-full flex flex-col gap-2"
                >
                  <input
                    type="text"
                    value={typingInput}
                    onChange={(e) => setTypingInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (typingInput && typingInput.trim()) {
                          handleTypingAnswer();
                        }
                      }
                    }}
                    placeholder="Type your answer..."
                    enterKeyHint="go"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 text-sm font-bold text-slate-800 outline-none focus:border-indigo-500 focus:bg-white transition-all shadow-inner"
                  />
                  <div className="flex items-center justify-between px-1 text-[11px] font-bold text-slate-400 select-none">
                    <span>Tip: Press <kbd className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono text-[10px]">Enter ↵</kbd> to submit</span>
                  </div>
                </form>
              ) : typingFeedback && (
                <div className="space-y-3">
                  <div className={cn(
                    "flex items-center gap-3 p-4 rounded-2xl border",
                    typingFeedback.isCorrect 
                      ? "bg-emerald-50/50 border-emerald-200 text-emerald-800" 
                      : "bg-rose-50/50 border-rose-200 text-rose-800"
                  )}>
                    <div className={cn(
                      "w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 text-white shadow-sm",
                      typingFeedback.isCorrect ? "bg-emerald-500" : "bg-rose-500"
                    )}>
                      {typingFeedback.isCorrect ? <Check className="w-4 h-4 stroke-[3]" /> : <X className="w-4 h-4 stroke-[3]" />}
                    </div>
                    <div className="text-xs">
                      <p className="font-black uppercase tracking-wider text-[9px] opacity-60">Your answer</p>
                      <p className="font-bold text-sm">{typingInput || "(Empty)"}</p>
                    </div>
                  </div>

                  {!typingFeedback.isCorrect && (
                    <div className="p-4 bg-emerald-50/50 border border-emerald-100 rounded-2xl text-emerald-800 text-xs">
                      <p className="font-black uppercase tracking-wider text-[9px] opacity-60">Correct answer</p>
                      <p className="font-bold text-sm mt-0.5" dangerouslySetInnerHTML={{ __html: parseBBCodeToHtml(correct_answer || '') }} />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}


        </div>
      </div>
    );
  };

  const renderSessionStats = () => {
    return (
      <SessionStatsWidget
        isPractice={mainTab === 'practice'}
        practiceAnswers={practiceAnswers}
        sessionAnswers={sessionAnswers}
        session={session}
        practiceSubMode={practiceSubMode}
      />
    )
  }

  const renderPracticeStats = () => {
    const accuracy = practiceTotalAnswered > 0 
      ? Math.round((practiceCorrectCount / practiceTotalAnswered) * 100) 
      : 0;

    return (
      <div className="bg-slate-50/80 rounded-[1.5rem] p-5 border border-slate-100/50">
        <div className="flex items-center justify-between mb-4">
          <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">PRACTICE STATS</span>
          <div className="flex items-center gap-1.5 px-2 py-0.5 bg-gradient-to-r from-indigo-500 to-purple-600 rounded-full text-white">
            <Target className="w-2.5 h-2.5" />
            <span className="text-[9px] font-black">ACCURACY: {accuracy}%</span>
          </div>
        </div>

        {/* Stats Grid */}
        <div className="space-y-3">
          {/* Questions answered */}
          <div className="flex items-center justify-between p-3.5 bg-white rounded-2xl shadow-sm border border-slate-100/50">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600">
                <HelpCircle className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-[10px] font-bold text-slate-700">ANSWERED</span>
                <span className="text-[8px] font-medium text-slate-400">Questions practiced</span>
              </div>
            </div>
            <span className="text-xl font-black text-slate-700">{practiceTotalAnswered}</span>
          </div>

          {/* Correct count */}
          <div className="flex items-center justify-between p-3.5 bg-white rounded-2xl shadow-sm border border-slate-100/50">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600">
                <Check className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-[10px] font-bold text-slate-700">CORRECT</span>
                <span className="text-[8px] font-medium text-slate-400">Correct answers</span>
              </div>
            </div>
            <span className="text-xl font-black text-emerald-600">{practiceCorrectCount}</span>
          </div>

          {/* Current streak */}
          <div className="flex items-center justify-between p-3.5 bg-white rounded-2xl shadow-sm border border-slate-100/50">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600">
                <Flame className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-[10px] font-bold text-slate-700">CURRENT STREAK</span>
                <span className="text-[8px] font-medium text-slate-400">Consecutive correct streak</span>
              </div>
            </div>
            <span className="text-xl font-black text-amber-600">{streak}</span>
          </div>

          {/* XP Gained */}
          <div className="flex items-center justify-between p-3.5 bg-white rounded-2xl shadow-sm border border-slate-100/50">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-purple-50 flex items-center justify-center text-purple-600">
                <Trophy className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-[10px] font-bold text-slate-700">SESSION XP</span>
                <span className="text-[8px] font-medium text-slate-400">XP earned this session</span>
              </div>
            </div>
            <span className="text-xl font-black text-purple-600">+{sessionXP} XP</span>
          </div>
        </div>
      </div>
    );
  }

  const renderQuestionMapGrid = () => {
    const isPractice = mainTab === 'practice';
    return (
      <div className="grid grid-cols-8 md:grid-cols-10 lg:grid-cols-5 gap-3 p-1 pb-4">
        {session.questions?.map((q: any, i: number) => {
          const hasAttemptedThisSession = isPractice 
            ? practiceAnswers[i] !== undefined 
            : sessionAnswers[i] !== undefined;
            
          const selectedOptIdx = isPractice 
            ? practiceAnswers[i] 
            : (() => {
                const attemptedRatings = Array.isArray(sessionAnswers[i]) 
                  ? (sessionAnswers[i] as number[]) 
                  : (typeof sessionAnswers[i] === 'number' ? [sessionAnswers[i] as number] : []);
                return attemptedRatings.length > 0 ? attemptedRatings[attemptedRatings.length - 1] : null;
              })();

          const isActive = currentIndex === i

          let fsrsClass = "border-slate-100 hover:border-indigo-200 bg-white text-slate-500 hover:bg-slate-50/50 font-bold"
          let fsrsStyle: any = {}

          const stats = q.stats || { total: 0, again_count: 0, hard_count: 0, good_count: 0, easy_count: 0 }
          const totalReviews = stats.total || 0

          if (totalReviews > 0) {
            const again = stats.again_count || 0
            const hard = stats.hard_count || 0
            const good = stats.good_count || 0
            const easy = stats.easy_count || 0
            const total = again + hard + good + easy

            if (total > 0) {
              const segments: string[] = []
              let currentPct = 0
              if (again > 0) {
                const nextPct = currentPct + (again / total) * 100
                segments.push(`#ffe4e6 ${currentPct.toFixed(1)}%, #ffe4e6 ${nextPct.toFixed(1)}%`)
                currentPct = nextPct
              }
              if (hard > 0) {
                const nextPct = currentPct + (hard / total) * 100
                segments.push(`#fef3c7 ${currentPct.toFixed(1)}%, #fef3c7 ${nextPct.toFixed(1)}%`)
                currentPct = nextPct
              }
              if (good > 0) {
                const nextPct = currentPct + (good / total) * 100
                segments.push(`#e0e7ff ${currentPct.toFixed(1)}%, #e0e7ff ${nextPct.toFixed(1)}%`)
                currentPct = nextPct
              }
              if (easy > 0) {
                const nextPct = currentPct + (easy / total) * 100
                segments.push(`#d1fae5 ${currentPct.toFixed(1)}%, #d1fae5 ${nextPct.toFixed(1)}%`)
                currentPct = nextPct
              }

              fsrsStyle = {
                background: `linear-gradient(to top, ${segments.join(', ')})`,
                color: '#1e293b',
                borderColor: '#cbd5e1'
              }
              fsrsClass = "shadow-sm animate-in zoom-in-95 duration-200 font-bold text-slate-800 border-slate-300"
            } else {
              const box = q.box_level || 1
              if (box === 5) {
                fsrsClass = "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/60"
              } else if (box === 4) {
                fsrsClass = "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100/60"
              } else if (box === 3 || box === 2) {
                fsrsClass = "border-amber-200 bg-amber-50/70 text-amber-700 hover:bg-amber-100/60"
              } else {
                fsrsClass = "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100/60"
              }
            }
          } else if (q.stats?.last_answered || q.fsrs?.first_learned) {
            fsrsClass = "border-amber-200 bg-amber-50/70 text-amber-700 hover:bg-amber-100/60"
          }

          return (
            <button 
              key={i} 
              onClick={() => {
                navigateToQuestion(i)
                setIsMapOpen(false)
              }}
              className={cn(
                "relative aspect-square rounded-xl border flex flex-col items-center justify-center font-black text-[11px] transition-all duration-200",
                isActive 
                  ? "border-indigo-600 ring-4 ring-indigo-500/30 z-10 scale-105 shadow-md" 
                  : "",
                fsrsClass
              )}
              style={fsrsStyle}
            >
              <span className={cn("relative z-10 text-[12px] text-slate-800")}>{i + 1}</span>
              {hasAttemptedThisSession && (
                <span className={cn(
                  "text-[6px] font-black tracking-tighter opacity-90 mt-0.5 uppercase z-10 relative",
                  isPractice
                    ? (selectedOptIdx === q.practice?.correct_index ? "text-emerald-600" : "text-rose-600")
                    : (selectedOptIdx === -2 ? "text-amber-600" :
                       selectedOptIdx === 0 ? "text-rose-600" :
                       selectedOptIdx === 1 ? "text-amber-600" :
                       selectedOptIdx === 2 ? "text-indigo-600" :
                       "text-emerald-600")
                )}>
                  {isPractice
                    ? (selectedOptIdx === q.practice?.correct_index ? "CORRECT" : "WRONG")
                    : (selectedOptIdx === -2 ? "SKIM" : selectedOptIdx === 0 ? "AGAIN" : selectedOptIdx === 1 ? "HARD" : selectedOptIdx === 2 ? "GOOD" : "EASY")}
                </span>
              )}
            </button>
          )
        })}
      </div>
    );
  }

  const [isStudyConsoleOpen, setIsStudyConsoleOpen] = useState(false);

  const shouldShowFsrsCompleteScreen = useMemo(() => {
    return Boolean(
      (activeMode === 'fsrs' || activeMode === 'new' || activeMode === 'roadmap' || activeMode === 'fsrs_review' || (activeMode === 'review' && fsrsCompletionData?.learned_cards === 0)) &&
      (fsrsCompletionData?.is_all_completed || fsrsCompletionData?.next_index === -1)
    );
  }, [activeMode, fsrsCompletionData]);

  useEffect(() => {
    if (shouldShowFsrsCompleteScreen) {
      confetti({ zIndex: 9999, particleCount: 36, spread: 55, origin: { y: 0.2 }, scalar: 0.75, shapes: ['circle', 'star'], ticks: 140 });
    }
  }, [shouldShowFsrsCompleteScreen]);

  const renderFsrsCompleteScreen = () => {
    return (
      <FsrsCompleteScreen
        fsrsCompletionData={fsrsCompletionData}
        session={session}
        deckId={id}
        activeMode={activeMode}
        onFreeReview={() => {
          setFsrsCompletionData(null)
          applyLearningMode('skim')
        }}
        onSwitchMode={(nextMode) => {
          setFsrsCompletionData(null)
          applyLearningMode(nextMode)
        }}
        onViewDeckDetail={() => navigate(`/decks/${id}`)}
        onBackToLibrary={() => navigate('/decks?tab=library')}
      />
    )
  };

  const handleForceRefreshCache = async () => {
    setCurrentIndex(-1);
    setSession(null);
    if (id) {
      await invalidateDeckCache(id);
    }
    await fetchSession(mainTab, practiceSubMode, true);
  };

  if (!session || currentIndex < 0) {
    const rawMode = searchParams.get('mode') || activeMode || 'fsrs';
    const modeLabel = rawMode === 'skim' || rawMode === 'speed_skim' || rawMode === 'flip'
      ? 'SPEED SKIM MODE'
      : rawMode === 'review' || rawMode === 'due'
      ? 'CONTINUOUS REVIEW'
      : rawMode === 'new'
      ? 'LEARN NEW CARDS'
      : rawMode === 'leitner'
      ? 'LEITNER BOX'
      : 'FSRS SPACED REPETITION';

    return (
      <SessionLoadingScreen
        progress={loadingProgress}
        statusText={loadingStatus}
        subText={session?.total_cards ? `Preparing ${session.total_cards} cards` : 'Loading study cards'}
        modeTitle={modeLabel}
        onCancel={() => navigate(`/decks/${id}`)}
        onForceRefresh={handleForceRefreshCache}
      />
    )
  }

  return (
    <div
      className="h-[100dvh] max-h-[100dvh] w-full max-w-[100vw] flex flex-col bg-gradient-to-br from-slate-50 via-indigo-50/20 to-slate-50 text-slate-900 font-sans overflow-hidden relative touch-manipulation"
      onTouchStart={(e) => {
        if (
          e.touches.length === 1 &&
          e.touches[0].clientX <= 28 &&
          !isMapOpen &&
          !isStatsOpen &&
          !isFlyToolbarOpen &&
          !isStudyConsoleOpen
        ) {
          edgeSwipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
        } else {
          edgeSwipeStartRef.current = null
        }
      }}
      onTouchEnd={(e) => {
        const start = edgeSwipeStartRef.current
        edgeSwipeStartRef.current = null
        if (!start || e.changedTouches.length === 0) return
        const dx = e.changedTouches[0].clientX - start.x
        const dy = Math.abs(e.changedTouches[0].clientY - start.y)
        if (dx >= 45 && dy < 60) {
          setIsMapOpen(true)
        }
      }}
    >
      <FloatingToasts
        badgeVisible={badgeVisible}
        selectedOption={selectedOption}
        currentQuestion={currentQuestion}
        badgeMessage={badgeMessage}
        xpFloat={xpFloat}
        activeGoal={activeGoal}
        goalToast={goalToast}
        setGoalToast={setGoalToast}
        learningModeAlert={learningModeAlert}
        setLearningModeAlert={setLearningModeAlert}
      />

      {(() => {
          const rawPipeline: PipelineStepStatus[] = roadmapStatus?.pipeline || [
            {
              type: (activeMode === 'new' ? 'new_cards' : 'fsrs_review') as any,
              label: activeMode === 'new' ? 'Learn New Cards' : (activeMode === 'review' ? 'Review Due Cards' : 'FSRS Review'),
              daily_count: session?.questions?.length || 20,
              done: false,
              url: `/flashcard/${id}/play`,
              progress: {}
            }
          ];

          const rawIdx = roadmapStatus?.current_step_index || 0;
          let displayStepIdx = rawIdx;
          const isStage1Done = roadmapStatus?.stage_1_done || false;
          const isStage2Done = roadmapStatus?.stage_2_done || false;
          const firstCard = session?.questions?.[0];
          const isNewCardSession = firstCard ? (firstCard.is_new || firstCard.state === 0 || firstCard.repetition === 0) : true;

          let modeBadge: { emoji: string; label: string; short: string; style: string } | undefined = undefined;
          let subCurr = 0;
          let subTotal = session?.questions?.length || 20;
          let progressPillText: string | undefined = undefined;

          if (activeMode === 'fsrs') {
            const fsrsIdx = rawPipeline.findIndex((s: any) => s.type === 'fsrs_review');
            if (fsrsIdx !== -1) displayStepIdx = fsrsIdx;
            modeBadge = {
              emoji: '🧠',
              label: 'FSRS Spaced Repetition v6',
              short: 'FSRS',
              style: 'bg-emerald-50 text-emerald-950 border border-emerald-300/80 shadow-2xs hover:bg-emerald-100/90'
            };

            const totalDeckCards = session?.total_cards || session?.questions?.length || 0;
            const nowTime = new Date().getTime();

            // 1. Count total learned cards in the whole deck (from DB + session)
            const totalLearnedCards = session?.questions ? session.questions.filter((q: any, idx: number) => {
              const box = getCardBoxId(q);
              const isLearnedInDB = box !== 'unseen';
              const isAnsweredThisSession = sessionAnswers[idx] !== undefined;
              return isLearnedInDB || isAnsweredThisSession;
            }).length : 0;

            // 2. Identify due review cards
            const dueCardsIndices = session?.questions ? session.questions.map((q: any, idx: number) => {
              if (q.is_ignored) return -1;
              const box = getCardBoxId(q);
              if (box === 'unseen' || !q.fsrs?.due) return -1;
              const isDue = (parseUTCDate(q.fsrs.due).getTime() - 30000) <= nowTime;
              return isDue ? idx : -1;
            }).filter((idx: number) => idx !== -1) : [];

            // 3. Determine if current card being viewed is an active due review card or in new cards phase
            const isCurrentCardActiveReview = dueCardsIndices.includes(currentIndex);

            if (isCurrentCardActiveReview) {
              const totalDueInDeck = session?.scope_counts?.due ?? dueCardsIndices.length;
              const unreviewedDueCount = dueCardsIndices.filter((idx: number) => sessionAnswers[idx] === undefined).length;
              subCurr = unreviewedDueCount;
              subTotal = totalDueInDeck > 0 ? totalDueInDeck : totalDeckCards;
              progressPillText = `${unreviewedDueCount} left`;
            } else {
              subCurr = totalLearnedCards;
              subTotal = totalDeckCards;
              progressPillText = undefined;
            }
          } else if (activeMode === 'review') {
            const fsrsIdx = rawPipeline.findIndex((s: any) => s.type === 'fsrs_review');
            if (fsrsIdx !== -1) displayStepIdx = fsrsIdx;
            modeBadge = {
              emoji: '📚',
              label: 'Review Due Cards Only',
              short: 'REV',
              style: 'bg-sky-50 text-sky-950 border border-sky-300/80 shadow-2xs hover:bg-sky-100/90'
            };
            const learnedTotal = session?.questions ? session.questions.filter((q: any) => {
              return q.fsrs ? (q.fsrs.state > 0 || q.fsrs.last_review !== null) : (!q.is_new && q.is_new !== undefined);
            }).length : (roadmapStatus?.learned_cards || session?.questions?.length || 0);
            
            const reviewedCount = (roadmapStatus?.review_completed_today ?? 0) + Object.keys(sessionAnswers).length;
            subTotal = learnedTotal > 0 ? learnedTotal : (session?.questions?.length || 15);
            subCurr = reviewedCount;
            progressPillText = `${Math.max(0, subTotal - subCurr)} due`;
          } else if (activeMode === 'new') {
            const newCardsIdx = rawPipeline.findIndex((s: any) => s.type === 'new_cards');
            if (newCardsIdx !== -1) displayStepIdx = newCardsIdx;
            modeBadge = {
              emoji: '✨',
              label: 'Learn New Cards',
              short: 'NEW',
              style: 'bg-indigo-50 text-indigo-950 border border-indigo-300/80 shadow-2xs hover:bg-indigo-100/90'
            };
            
            subTotal = session?.questions?.length || roadmapStatus?.total_cards || 0;
            const initialLearnedCount = session?.questions ? session.questions.filter((q: any) => {
              const isLearned = q.fsrs ? (q.fsrs.state > 0 || q.fsrs.last_review !== null) : (!q.is_new && q.is_new !== undefined);
              return isLearned;
            }).length : (roadmapStatus?.learned_cards || 0);

            const newlyAnsweredCount = session?.questions ? session.questions.filter((q: any, idx: number) => {
              const isLearnedBefore = q.fsrs ? (q.fsrs.state > 0 || q.fsrs.last_review !== null) : (!q.is_new && q.is_new !== undefined);
              return !isLearnedBefore && sessionAnswers[idx] !== undefined;
            }).length : Object.keys(sessionAnswers).length;

            subCurr = initialLearnedCount + newlyAnsweredCount;
            progressPillText = `${Math.max(0, subTotal - subCurr)} new`;
          } else if (activeMode === 'autoplay') {
            modeBadge = {
              emoji: '🎧',
              label: 'Auto Play (Hands-Free)',
              short: 'AUTO',
              style: 'bg-cyan-50 text-cyan-950 border border-cyan-300/80 shadow-2xs hover:bg-cyan-100/90'
            };
            subTotal = session?.questions?.length || 1;
            subCurr = (currentIndex >= 0 ? currentIndex + 1 : 1);
          } else if (activeMode === 'speed_skim' || activeMode === 'skim' || activeMode === 'flip') {
            modeBadge = {
              emoji: '⚡',
              label: 'Speed Skim',
              short: 'SKIM',
              style: 'bg-amber-50 text-amber-950 border border-amber-300/80 shadow-2xs hover:bg-amber-100/90'
            };
            subTotal = session?.questions?.length || 1;
            subCurr = Object.keys(sessionAnswers).length;
          } else {
            // Standard guided Roadmap mode (mode === 'roadmap')
            const searchParams = new URLSearchParams(window.location.search);
            const urlStep = searchParams.get('step');
            if (urlStep) {
              const explicitIdx = rawPipeline.findIndex((s: any) => s.type === urlStep);
              if (explicitIdx !== -1) displayStepIdx = explicitIdx;
            } else if (!isStage1Done || isNewCardSession || !isStage2Done) {
              const step1Idx = rawPipeline.findIndex((s: any) => s.type === 'speed_skim' || s.type === 'new_cards');
              if (step1Idx !== -1) displayStepIdx = step1Idx;
            } else {
              const fsrsIdx = rawPipeline.findIndex((s: any) => s.type === 'fsrs_review');
              if (fsrsIdx !== -1) displayStepIdx = fsrsIdx;
            }

            const currentStep = rawPipeline?.[displayStepIdx];
            if (currentStep?.type === 'speed_skim') {
              modeBadge = {
                emoji: '⚡',
                label: 'Roadmap - Speed Skim',
                short: 'SKIM',
                style: 'bg-amber-50 text-amber-950 border border-amber-300/80 shadow-2xs hover:bg-amber-100/90'
              };
              const targetCount = currentStep.daily_count || currentStep.progress?.target || 20;
              const skimmedToday = currentStep.progress?.learned ?? 0;
              const skimmedInSession = Object.keys(sessionAnswers).length;
              subTotal = targetCount;
              subCurr = Math.max(skimmedToday, skimmedInSession);
              progressPillText = undefined;
            } else if (currentStep?.type === 'new_cards') {
              modeBadge = {
                emoji: '🛣️',
                label: 'Roadmap - New Cards',
                short: 'RM',
                style: 'bg-teal-50 text-teal-950 border border-teal-300/80 shadow-2xs hover:bg-teal-100/90'
              };
              const targetNew = currentStep.daily_count || currentStep.progress?.target || roadmapStatus?.new_target_today || 20;
              const learnedToday = currentStep.progress?.learned ?? roadmapStatus?.new_learned_today ?? 0;
              const newCardsInSession = Object.keys(sessionAnswers).filter(idxStr => {
                const q = session?.questions?.[Number(idxStr)];
                return q && isCardNew(q);
              }).length;
              subTotal = targetNew;
              subCurr = Math.max(learnedToday, newCardsInSession);
              progressPillText = undefined;
            } else {
              modeBadge = {
                emoji: '🛣️',
                label: 'Roadmap - Review',
                short: 'RM',
                style: 'bg-teal-50 text-teal-950 border border-teal-300/80 shadow-2xs hover:bg-teal-100/90'
              };
              const reviewedToday = currentStep?.progress?.reviewed_today ?? roadmapStatus?.review_completed_today ?? 0;
              const dueRemaining = currentStep?.progress?.still_due ?? currentStep?.progress?.due_count ?? roadmapStatus?.review_due_today ?? 0;
              const fsrsTarget = currentStep?.progress?.target || (reviewedToday + dueRemaining);
              subTotal = fsrsTarget > 0 ? fsrsTarget : (session?.questions?.length || 15);

              const sessionAnsweredCount = Object.keys(sessionAnswers).length;
              const unreviewedDueCount = Math.max(0, dueRemaining - sessionAnsweredCount);
              const totalCompletedToday = Math.min(subTotal, reviewedToday + sessionAnsweredCount);

              subCurr = totalCompletedToday;
              progressPillText = `${unreviewedDueCount} left`;
            }
          }

          const activePercent = subTotal > 0 ? Math.min(100, Math.round((subCurr / subTotal) * 100)) : 0;
          const answeredCount = Object.keys(sessionAnswers).length;
          const correctCount = Object.values(sessionAnswers).filter(val => {
            const r = Array.isArray(val) ? val[val.length - 1] : val;
            return typeof r === 'number' && r >= 3;
          }).length;
          const totalCards = session?.total_cards || session?.questions?.length || 0;
          const cardsRemaining = Math.max(0, totalCards - currentIndex - 1);

          return (
            <FlashcardHeader
              isHeaderSurging={isHeaderSurging}
              activeMode={activeMode}
              activePercent={activePercent}
              pipeline={rawPipeline}
              displayStepIdx={displayStepIdx}
              allDone={Boolean(roadmapStatus?.all_done)}
              deckId={id || ''}
              deckTitle={id === 'global-focus'
                ? (currentQuestion?.deck_title ? `[${currentQuestion.deck_title}] • Daily Focus` : 'Daily Focus Queue')
                : (session?.sub_group ? `${session.title} • ${session.sub_group.value === '__empty__' ? '(Uncategorized)' : session.sub_group.value}` : session?.title)}
              subCurr={subCurr}
              subTotal={subTotal}
              progressPillText={progressPillText}
              streakCount={roadmapStatus?.streak || gamify.streak || 0}
              modeBadge={modeBadge}
              onSurgeChange={setIsHeaderSurging}
              onViewModeChange={setHeaderViewMode}
              onExit={() => navigate('/')}
              onForceRefresh={handleForceRefreshCache}
              timeMode={timeMode as any}
              onToggleTimeMode={toggleTimeMode}
              initialTodayTime={initialTodayTime}
              initialAllTimeTime={initialAllTimeTime}
              showFeedback={showFeedback}
              hasRated={selectedOption !== null}
              currentIndex={currentIndex}
              timeLeftRef={timeLeftRef}
              sessionStudyTimeRef={sessionStudyTimeRef}
              formatHeaderTime={formatHeaderTime}
              scoreMode={scoreMode as any}
              onToggleScoreMode={toggleScoreMode}
              xp={gamify.xp}
              todayXP={initialTodayXP + sessionXP}
              sessionXP={sessionXP}
              answeredCount={answeredCount}
              correctCount={correctCount}
              totalCards={totalCards}
              cardsRemaining={cardsRemaining}
              comboStreak={comboStreak}
              isRandom={randomEnabled}
              filterScope={cardScope !== 'all' ? cardScope : (subCol ? 'sub' : 'all')}
              onToggleOrder={() => handleToggleRandom(!randomEnabled)}
              onOpenStudyConsole={() => setIsStudyConsoleOpen(true)}
              xpFloat={xpFloat}
              badgeMessage={badgeMessage}
              badgeVisible={badgeVisible}
            />
          );
        })()}

      {/* Decoupled - Practice mode moved to standalone /practice/:id page */}

      <main className="flex-1 min-h-0 flex w-full max-w-none justify-center gap-3 lg:gap-4 2xl:gap-8 px-2 lg:px-4 2xl:px-10 md:py-2.5 2xl:py-3 short:md:py-1.5 py-2 overflow-hidden touch-pan-y">
        <FlashcardDesktopLeftAside
          showFeedback={showFeedback}
          activeFeedbackTab={activeFeedbackTab}
          setActiveFeedbackTab={setActiveFeedbackTab}
          getInsightText={getInsightText}
          isEditingInsight={isEditingInsight}
          insightInput={insightInput}
          setInsightInput={setInsightInput}
          currentQuestion={currentQuestion}
          canEdit={canEdit}
          clearAIExplanation={clearAIExplanation}
          isEditingAI={isEditingAI}
          setIsEditingAI={setIsEditingAI}
          isEditingPrompt={isEditingPrompt}
          setIsEditingPrompt={setIsEditingPrompt}
          askAI={askAI}
          isAskingAI={isAskingAI}
          aiInput={aiInput}
          setAiInput={setAiInput}
          promptInput={promptInput}
          setPromptInput={setPromptInput}
          savePrompt={savePrompt}
          saveNote={saveNote}
          personalNote={personalNote}
          setPersonalNote={setPersonalNote}
          isEditingNote={isEditingNote}
          setIsEditingNote={setIsEditingNote}
          handleEditCurrentTab={handleEditCurrentTab}
          isCopyMenuOpen={isCopyMenuOpen}
          setIsCopyMenuOpen={setIsCopyMenuOpen}
          copyCurrentTabContent={copyCurrentTabContent}
          isCopied={isCopied}
          handleNext={handleNext}
          session={session}
          mainTab={mainTab}
          activeGoal={activeGoal}
          activeMode={activeMode}
          leaderboardType={leaderboardType}
          setLeaderboardType={setLeaderboardType}
          leaderboardTimeFilter={leaderboardTimeFilter}
          setLeaderboardTimeFilter={setLeaderboardTimeFilter}
          isLeaderboardLoading={isLeaderboardLoading}
          xpLeaderboard={xpLeaderboard}
          user={user}
          gamify={gamify}
          userRank={userRank}
          getUnitName={getUnitName}
          leaderboardMsg={leaderboardMsg}
          practiceAnswers={practiceAnswers}
          sessionAnswers={sessionAnswers}
          practiceSubMode={practiceSubMode}
          renderPracticeStats={renderPracticeStats}
          renderSessionStats={renderSessionStats}
          currentIndex={currentIndex}
          navigateToQuestion={navigateToQuestion}
          setIsMapOpen={setIsMapOpen}
          mobileMapFilterMode={mobileMapFilterMode}
          setMobileMapFilterMode={setMobileMapFilterMode}
        />

        <div className="w-full max-w-3xl min-w-0 flex flex-col min-h-0 overflow-hidden h-full touch-pan-y">
          <div className="flex-1 flex flex-col overflow-hidden md:pr-2 md:pb-2 pr-0 pb-0 xl:pb-0 min-h-0 touch-pan-y">
            

          <AnimatePresence initial={false}>
            <motion.div 
              key={currentIndex}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="flex-1 flex flex-col h-full w-full min-h-0"
            >
              {mainTab === 'practice' && practiceDisabled ? (
                renderPracticeLockScreen()
              ) : mainTab === 'practice' && (practiceNeedsSetup || subMode === 'setting') ? (
                <PracticeSetupScreen
                  practiceSubMode={practiceSubMode as any}
                  setupPairs={setupPairs}
                  setSetupPairs={setSetupPairs}
                  availableColumns={availableColumns}
                  setupNumChoices={setupNumChoices}
                  setSetupNumChoices={setSetupNumChoices}
                  canEdit={canEdit}
                  savePracticeSettings={savePracticeSettings}
                  resetPracticeSettings={resetPracticeSettings}
                />
              ) : mainTab === 'practice' ? (
                renderPracticeScreen()
              ) : shouldShowFsrsCompleteScreen ? (
                renderFsrsCompleteScreen()
              ) : (
                <Flashcard3DCard
                  currentQuestion={currentQuestion}
                  deckPracticeSettings={(session as any)?.practice_settings || (session as any)?.deck?.practice_settings}
                  currentIndex={currentIndex}
                  isFlipped={isFlipped}
                  setIsFlipped={setIsFlipped}
                  isSelectMode={isSelectMode}
                  effectiveCardFlipTrigger={effectiveCardFlipTrigger}
                  isFlyingOut={isFlyingOut}
                  flipSides={flipSides}
                  showFurigana={showFurigana}
                  onToggleFurigana={handleToggleFurigana}
                  backPages={backPages}
                  setIsFlyToolbarOpen={setIsFlyToolbarOpen}
                  setShowFeedback={setShowFeedback}
                  setJustAnswered={setJustAnswered}
                  handleStarQuestion={handleStarQuestion}
                  frontValign={frontValign}
                  frontHalign={frontHalign}
                  frontFontSize={frontFontSize}
                  backValign={backValign}
                  backHalign={backHalign}
                  backFontSize={backFontSize}
                  showImages={showImages}
                  setZoomedImage={setZoomedImage}
                  effectiveShowFsrs={effectiveShowFsrs}
                  selectedOption={selectedOption}
                  hasRated={hasRated || selectedOption !== null}
                  activeDragGrade={activeDragGrade}
                  dragOffset={dragOffset}
                  canDragRate={isCardDraggable}
                  hasBackOverflow={hasBackOverflow}
                  backScrollRef={backScrollRef}
                  handleCardDrag={handleCardDrag}
                  handleCardDragEnd={handleCardDragEnd}
                  cardDragControls={cardDragControls}
                  activeMasteryUpgrade={activeMasteryUpgrade}
                  currentTime={currentTime}
                  showAbsoluteFirst={showAbsoluteFirst}
                  setShowAbsoluteFirst={setShowAbsoluteFirst}
                  showAbsoluteLast={showAbsoluteLast}
                  setShowAbsoluteLast={setShowAbsoluteLast}
                  activeMode={effectiveCardMode}
                  handleNext={handleNext}
                  handleOpenCardHub={handleOpenCardHub}
                  onOpenInsights={() => handleOpenInsights(currentQuestion, 'content')}
                  onTriggerPlayAudio={() => {
                    const targetFace = isFlipped ? (flipSides ? 'front' : 'back') : (flipSides ? 'back' : 'front');
                    playCardAudio(targetFace);
                  }}
                  isLoadingAudio={isLoadingAudio}
                  isPlayingAudio={isPlayingAudio}
                  onOpenQuickSettings={() => {
                    setIsFlyToolbarOpen(true);
                  }}
                  onOpenMap={() => setIsMapOpen(true)}
                  onOpenDeckLifecycleStats={() => setIsDeckLifecycleStatsOpen(true)}
                />
              )}
            </motion.div>
          </AnimatePresence>
          </div>
        </div>

        <FlashcardDesktopRightAside
          mainTab={mainTab}
          renderPracticeStats={renderPracticeStats}
          renderSessionStats={renderSessionStats}
          session={session}
          practiceAnswers={practiceAnswers}
          sessionAnswers={sessionAnswers}
          currentIndex={currentIndex}
          navigateToQuestion={navigateToQuestion}
          setIsMapOpen={setIsMapOpen}
          mobileMapFilterMode={mobileMapFilterMode}
          setMobileMapFilterMode={setMobileMapFilterMode}
        />
      </main>


      <FlashcardActionDock
        shouldShowFsrsCompleteScreen={shouldShowFsrsCompleteScreen}
        mainTab={mainTab}
        practiceNeedsSetup={practiceNeedsSetup}
        practiceSubMode={practiceSubMode}
        typingInput={typingInput}
        handleTypingAnswer={handleTypingAnswer}
        practiceAnswers={practiceAnswers}
        currentIndex={currentIndex}
        totalCards={session?.questions?.length || 0}
        activeBottomTab={activeBottomTab}
        showActionDock={showActionDock}
        showBottomNavTabs={showBottomNavTabs}
        currentQuestion={currentQuestion}
        isFlipped={isFlipped}
        setIsFlipped={setIsFlipped}
        setJustAnswered={setJustAnswered}
        hasRated={selectedOption !== null}
        activeMode={effectiveCardMode}
        effectiveCardRatingMode={effectiveCardRatingMode}
        handleReviewRating={handleReviewRating}
        handleNext={handleNext}
        handleUndoRating={handleUndoRating}
        activelyRatedCurrentCard={activelyRatedCurrentCard}
        canUndoLastRating={Boolean(lastRatedCard) || (activelyRatedCurrentCard && selectedOption !== null)}
        isAutoPlayPaused={isAutoPlayPaused}
        onToggleAutoPlayPause={() => setIsAutoPlayPaused(prev => !prev)}
        onPrevCard={handlePrev}
        isWakeLockActive={isWakeLockActive}
        onOpenMap={() => {
          setIsMapOpen(true);
          setIsStatsOpen(false);
        }}
        onOpenFlashcard={() => {
          setIsMapOpen(false);
          setIsStatsOpen(false);
        }}
        onOpenStats={() => {
          setIsStatsOpen(true);
          setIsMapOpen(false);
        }}
        onOpenQuickSettings={() => {
          setIsFlyToolbarOpen(true);
        }}
        onOpenInsights={() => {
          handleOpenInsights(currentQuestion, 'content');
        }}
        onTriggerPlayAudio={() => {
          const targetFace = isFlipped ? (flipSides ? 'front' : 'back') : (flipSides ? 'back' : 'front');
          playCardAudio(targetFace);
        }}
        isLoadingAudio={isLoadingAudio}
        isPlayingAudio={isPlayingAudio}
        getFSRSIntervals={getFSRSIntervals}
      />


      {/* ✅ SESSION COMPLETE SUMMARY MODAL */}
      <PlaySessionSummary
        isOpen={isSessionSummaryOpen}
        onClose={() => setIsSessionSummaryOpen(false)}
        sessionAnswers={sessionAnswers}
        questions={session.questions}
        sessionXP={sessionXP}
        milestonesHit={milestonesHit}
        onNavigateToDeck={() => navigate(`/decks/${id}`)}
      />

      {/* 💡 LEARNING INSIGHTS MODAL (When clicking Lightbulb or Card Insights) */}
      <LearningInsightsModal
        card={previewInsightCard}
        deckPracticeSettings={(session as any)?.practice_settings || (session as any)?.deck?.practice_settings}
        onClose={() => setPreviewInsightCard(null)}
        allQuestions={session?.questions || []}
        onSelectCard={(c) => {
          setPreviewInsightCard(c);
        }}
        canEdit={canEdit}
        onEditCard={(c) => {
          openEditModal(c);
        }}
        initialTab={previewInsightTab}
        insightsColumns={
          (session as any)?.practice_settings?.insight_columns ??
          (session as any)?.practice_settings?.insights_columns ??
          (session as any)?.creator_settings?.insight_columns ??
          (session as any)?.creator_settings?.insights_columns ??
          (session as any)?.insight_columns ??
          (session as any)?.insights_columns ??
          (session as any)?.deck?.practice_settings?.insight_columns ??
          (session as any)?.deck?.practice_settings?.insights_columns
        }
      />

      <FlashcardModalsContainer
        id={id!}
        session={session}
        user={user}
        gamify={gamify}
        currentIndex={currentIndex}
        mainTab={mainTab}
        practiceAnswers={practiceAnswers}
        sessionAnswers={sessionAnswers}
        navigateToQuestion={navigateToQuestion}
        userSettings={userSettings}
        updateUserSettings={updateUserSettings}
        setActiveMode={setActiveMode}
        navigate={navigate}

        // Question Map Modal
        isMapOpen={isMapOpen}
        setIsMapOpen={setIsMapOpen}
        mobileMapFilterMode={mobileMapFilterMode}
        setMobileMapFilterMode={setMobileMapFilterMode}
        getFilteredCount={getFilteredCount}

        // Stats Drawer
        isStatsOpen={isStatsOpen}
        setIsStatsOpen={setIsStatsOpen}
        activeStatsTab={activeStatsTab}
        setActiveStatsTab={setActiveStatsTab}
        dailyComparisonData={dailyComparisonData || []}
        dailyComparisonAvg={dailyComparisonAvg}
        isDailyComparisonLoading={isDailyComparisonLoading}
        activeGoal={activeGoal}
        activeMode={activeMode}
        xpLeaderboard={xpLeaderboard}
        userRank={userRank}
        leaderboardMsg={leaderboardMsg}
        currentQuestion={currentQuestion}
        renderSessionStats={renderSessionStats}
        onOpenCardHub={handleOpenCardHub}

        // Overdrive Strike
        isLimitlessStrike={isLimitlessStrike}

        // Study Console & Navigation
        applyLearningMode={applyLearningMode}
        randomEnabled={randomEnabled}

        // Quit Modal
        isQuitModalOpen={isQuitModalOpen}
        setIsQuitModalOpen={setIsQuitModalOpen}

        // Edit Modal
        isEditModalOpen={isEditModalOpen}
        setIsEditModalOpen={setIsEditModalOpen}
        editFormData={editFormData}
        handleSaveEdit={handleSaveEdit}
        isSavingEdit={isSavingEdit}

        // Local Toast
        localToast={localToast}

        // Zoomed Image
        zoomedImage={zoomedImage}
        setZoomedImage={setZoomedImage}

        // Study Console
        isStudyConsoleOpen={isStudyConsoleOpen}
        setIsStudyConsoleOpen={setIsStudyConsoleOpen}
        cardScope={cardScope}
        onSelectCardScope={handleSelectCardScope}
        scopeCounts={scopeCounts}
        subCol={subCol}
        subVal={subVal}
        onSelectSubGroup={(col, val) => {
          const nextParams = new URLSearchParams(searchParams);
          if (col && val !== null && val !== '') {
            nextParams.set('sub_col', col);
            nextParams.set('sub_val', val);
          } else {
            nextParams.delete('sub_col');
            nextParams.delete('sub_val');
          }
          setSearchParams(nextParams, { replace: true });
        }}
      />

      {/* ═══════════ FLOATING EXIT BUTTON FOR SELECT TEXT MODE ═══════════ */}
      <AnimatePresence>
        {isSelectMode && (
          <motion.button
            type="button"
            initial={{ scale: 0.8, opacity: 0, y: 15 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.8, opacity: 0, y: 15 }}
            whileTap={{ scale: 0.94 }}
            onClick={() => {
              setIsSelectMode(false);
              showLocalToast("Exited Select Text mode", "info");
            }}
            className="fixed bottom-20 sm:bottom-24 right-4 sm:right-6 z-[350] flex items-center gap-2 px-3.5 py-2.5 rounded-full bg-slate-900/95 backdrop-blur-md text-white shadow-xl shadow-slate-900/30 border border-slate-700/60 font-black text-xs cursor-pointer hover:bg-slate-800 transition-all active:scale-95 select-none"
            title="Exit Select Text Mode and resume gestures"
          >
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
            <span className="tracking-tight">Done Selecting</span>
            <div className="w-5 h-5 rounded-full bg-white/20 flex items-center justify-center ml-0.5 shrink-0">
              <X className="w-3.5 h-3.5 text-white" />
            </div>
          </motion.button>
        )}
      </AnimatePresence>

      {/* ═══════════ QUICK ACTION BOTTOM SHEET (Root-level Global Portal) ═══════════ */}
      <FlashcardQuickControlsSheet
        isOpen={isFlyToolbarOpen}
        onClose={() => setIsFlyToolbarOpen(false)}
        autoPlayAudio={autoPlayAudio}
        setAutoPlayAudio={setAutoPlayAudio}
        sfxEnabled={sfxEnabled}
        setSfxEnabled={setSfxEnabled}
        effectiveAutoAdvance={effectiveAutoAdvance}
        autoNextSec={effectiveAutoNextSec}
        onCycleAutoNext={handleCycleAutoNext}
        setIsAutoAdvance={(val) => {
          handleCycleAutoNext(val ? (effectiveAutoNextSec > 0 ? effectiveAutoNextSec : 2) : 0);
        }}
        showImages={showImages}
        setShowImages={setShowImages}
        randomEnabled={randomEnabled}
        setRandomEnabled={setRandomEnabled}
        onToggleRandom={handleToggleRandom}
        showLocalToast={showLocalToast}
        currentQuestion={currentQuestion}
        isFlipped={isFlipped}
        setIsFlipped={setIsFlipped}
        activeMode={activeMode}
        onSelectMode={(targetMode) => {
          applyLearningMode(targetMode, randomEnabled ? 'random' : 'sequential')
          showLocalToast(`Switched to ${targetMode.toUpperCase()} mode`, 'info')
        }}
        ratingMode={effectiveCardRatingMode}
        onCycleRatingMode={handleCycleRatingMode}
        showActionDock={showActionDock}
        onToggleActionDock={handleToggleActionDock}
        hapticEnabled={hapticEnabled}
        setHapticEnabled={setHapticEnabled}
        triggerHaptic={triggerHaptic}
        frontFontSize={frontFontSize}
        setFrontFontSize={setFrontFontSize}
        frontHalign={frontHalign}
        setFrontHalign={setFrontHalign}
        backFontSize={backFontSize}
        setBackFontSize={setBackFontSize}
        backHalign={backHalign}
        setBackHalign={setBackHalign}
        canEdit={canEdit}
        onOpenEditModal={openEditModal}
        onOpenCardHub={handleOpenCardHub}
        showFsrs={effectiveShowFsrs}
        setShowFsrs={setShowFsrs}
        cardScope={cardScope}
        onSelectCardScope={handleSelectCardScope}
        scopeCounts={scopeCounts}
        autoFrontDelay={autoFrontDelay}
        autoBackDelay={autoBackDelay}
        onChangeAutoFrontDelay={setAutoFrontDelay}
        onChangeAutoBackDelay={setAutoBackDelay}
        audioSpeed={audioSpeed}
        onChangeAudioSpeed={setAudioSpeed}
        flipSides={flipSides}
        onToggleFlipSides={() => {
          const nextVal = !flipSides;
          setFlipSides(nextVal);
          showLocalToast(`Card Sides: ${nextVal ? 'INVERT (Meaning First)' : 'NORMAL (Front First)'}`, 'info');
        }}
        tapToFlip={tapToFlip}
        onToggleTapToFlip={() => {
          const nextVal = !tapToFlip;
          setTapToFlip(nextVal);
          saveGeneralSettings({ tap_to_flip: nextVal, card_flip_trigger: nextVal ? 'both' : 'button_only' });
          showLocalToast(`Tap Card to Flip: ${nextVal ? 'ON' : 'OFF (Buttons Only)'}`, 'info');
        }}
        showBottomNavTabs={showBottomNavTabs}
        onToggleBottomNavTabs={handleToggleBottomNavTabs}
        onOpenMap={() => setIsMapOpen(true)}
        onOpenStats={() => handleOpenCardHub('stats')}
      />

      <CardStatsModal
        isOpen={isCardStatsOpen}
        onClose={() => setIsCardStatsOpen(false)}
        card={currentQuestion}
        cardIndex={currentIndex}
        onPlayAudio={() => {
          const targetFace = isFlipped ? (flipSides ? 'front' : 'back') : (flipSides ? 'back' : 'front');
          playCardAudio(targetFace);
        }}
        onOpenCardHub={() => handleOpenInsights(currentQuestion, 'insight')}
      />

      <DeckLifecycleStatsModal
        isOpen={isDeckLifecycleStatsOpen}
        onClose={() => setIsDeckLifecycleStatsOpen(false)}
        deckTitle={session?.title}
        questions={session?.questions || []}
        currentCard={currentQuestion}
        onSelectFilterForMap={(mapFilter) => {
          setMobileMapFilterMode(mapFilter as any);
          setIsMapOpen(true);
        }}
      />
    </div>
  )
}
