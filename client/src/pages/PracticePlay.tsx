import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import confetti from 'canvas-confetti'
import { triggerCelebrationSparkles } from '@/utils/celebration'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { Check, X, Flame, Trophy, Sparkles, Target, BookOpen, HelpCircle, Sliders, Lock } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { FlashcardEditModal } from '@/components/FlashcardEditModal'
import { QuitSessionModal } from '@/components/flashcard/QuitSessionModal'
import { ImageZoomOverlay } from '@/components/flashcard/ImageZoomOverlay'
import { resolveMediaUrl } from '@/components/common/MediaUrlInput'
import axios from 'axios'
import { normalizePlayCards, mergePlayStateIntoCards, filterCardsBySubLesson } from '@/lib/cardNormalizer'
import { getCachedDeck, setCachedDeck } from '@/lib/deckCache'
import { scheduleIdlePrefetch } from '@/lib/playBatchPrefetch'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'
import { useAppStore } from '@/store/useAppStore'
import { playCorrectSound, playIncorrectSound, speakWithEdgeTTS, cancelAllAudio, preloadAudioUrls, registerAudioElement } from '@/lib/audio'
import { parseBBCodeToHtml, isJapanese, formatFrontText } from '@/lib/text'
import { selectDistractors, type SmartDistractorConfig } from '@/lib/distractor'
import {
  parseUTCDate,
  formatRelativeTime,
  formatOverdueTime,
    getFSRSIntervals,
  getMasteryPill
} from '@/lib/flashcard-utils'
import { getCardLifecycleState } from '@/utils/cardLifecycle'
import { MarkdownComponents } from '@/lib/markdown'
import { SessionLoadingScreen } from '@/components/flashcard'
import { FeedbackArea } from '@/components/FeedbackArea'
import { PracticeSetupScreen } from '@/components/PracticeSetupScreen'
import { QuestionMapGrid } from '@/components/QuestionMapGrid'
import type { FilterMapMode } from '@/types/flashcard'
import LearningInsightsModal from '@/components/LearningInsightsModal'
import { usePlaySettings } from '@/hooks/usePlaySettings'
import { getFrontFontSizeStyle } from '@/components/common/study'
import { PlaySessionSummary } from '@/components/PlaySessionSummary'

import { QuestionMapModal } from '@/components/QuestionMapModal'
import { OverdriveStrikeOverlay } from '@/components/OverdriveStrikeOverlay'
import { PlayStatsDrawer } from '@/components/PlayStatsDrawer'
import { useLeaderboard } from '@/hooks/useLeaderboard'
import { type PipelineStepStatus } from '@/components/StudyHeaderTracker'
import { FlashcardHeader } from '@/components/flashcard/FlashcardHeader'
import {
  PracticeMcqCard,
  PracticeTypingCard,
  PracticeListeningCard,
  PracticeBottomBar,
  PracticeQuickControlsSheet,
  type PracticeScope,
  type PracticeSubMode
} from '@/components/practice'
import { resolveAudioConfig, getCardFieldValue } from '@/hooks/usePracticeAudio'
import type { Question, Option } from '@/types/flashcard'


const getBaseMode = (mode: string | undefined): string => {
  if (!mode) return 'mcq';
  if (mode === 'roadmap_test') return 'mcq';
  if (mode.startsWith('roadmap_')) {
    return mode.replace('roadmap_', '');
  }
  if (mode === 'listening-mcq') return 'listening_mcq';
  if (mode === 'listening-typing') return 'listening_typing';
  return mode;
};

const mergeModeSettings = (creatorSettings: any, userSettings: any) => {
  const c = (creatorSettings && typeof creatorSettings === 'object') ? creatorSettings : {};
  const u = (userSettings && typeof userSettings === 'object') ? userSettings : {};
  const merged: any = { ...c, ...u };
  const modes = ['mcq', 'typing', 'listening', 'listening_mcq', 'listening_typing', 'roadmap_test'];
  for (const m of modes) {
    if (u[m] && Array.isArray(u[m].active_pairs) && u[m].active_pairs.length > 0) {
      merged[m] = u[m];
    } else if (c[m] && Array.isArray(c[m].active_pairs) && c[m].active_pairs.length > 0) {
      merged[m] = c[m];
    }
  }
  return merged;
};

export default function PracticePlay() {
  const { id, subMode } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const subCol = searchParams.get('sub_col')
  const subVal = searchParams.get('sub_val')
  const isRoadmapTestMode = false
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user, gamify, setUser, setGamify, addXp, userSettings, updateUserSettings } = useAppStore()

  useEffect(() => {
    if (subMode === 'hybrid') {
      navigate(`/hybrid/${id}/play`, { replace: true });
    } else if (subMode === 'columns') {
      navigate(`/practice/${id}/columns`, { replace: true });
    }
  }, [id, subMode, navigate]);

  useEffect(() => {
    if (id && id !== 'quick' && !isNaN(Number(id))) {
      const timer = setTimeout(() => {
        updateUserSettings({ last_deck_id: Number(id) });
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [id]);

  const activeAudioRef = useRef<HTMLAudioElement | null>(null)
  const currentQuestionIdRef = useRef<number | null>(null)
  const lastAnswerSubmittedAtRef = useRef<number>(0)

  const playCardAudio = async (face: string = 'front', rate: number = 1.0, explicitText?: string) => {
    if (!currentQuestion) return;
    const targetQuestionId = currentQuestion.id;
    currentQuestionIdRef.current = targetQuestionId;
    
    // Stop any existing audio or speech synthesis
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    window.speechSynthesis.cancel();
    cancelAllAudio();

    const qAny = currentQuestion as any;
    const effectiveSettings = session?.practice_settings || session?.creator_settings || modeSettings || {};
    const cfg = resolveAudioConfig(face, effectiveSettings);

    // If explicitText is provided (e.g. user manually tapped speaker button), never block playback even if auto-audio is disabled
    if (!explicitText && !cfg.enabled) {
      console.log(`[AUDIO] Column '${face}' is disabled in audio settings.`);
      return;
    }

    // Check if audio URL already exists
    let audioUrl = getCardFieldValue(qAny, cfg.urlCol);
    if (!audioUrl) {
      const normFace = face.trim().toLowerCase();
      if (normFace === 'front' || cfg.dataCol === 'front') {
        audioUrl = qAny.audio || qAny.front_audio_url || qAny.others?.front_audio_url || qAny.others?.audio || '';
      } else if (normFace === 'back' || cfg.dataCol === 'back') {
        audioUrl = qAny.back_audio_url || qAny.others?.back_audio_url || '';
      }
    }

    // Extract text
    let script = explicitText || getCardFieldValue(qAny, cfg.sourceCol);
    if (!script) {
      script = getCardFieldValue(qAny, cfg.dataCol) || getCardFieldValue(qAny, face);
    }
    if (!script) {
      if (face === 'front' || cfg.dataCol === 'front') {
        script = qAny.content || '';
      } else if (face === 'back' || cfg.dataCol === 'back') {
        script = qAny.explanation || '';
      }
    }
    if (!script && explicitText) {
      script = explicitText;
    }
    if (!script && qAny.content) {
      script = qAny.content;
    }

    if (audioUrl) {
      const resolvedUrl = resolveMediaUrl(audioUrl) || audioUrl;
      const cacheBustedUrl = `${resolvedUrl}${resolvedUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
      console.log(`[TTS PLAYBACK] Playing audio: ${cacheBustedUrl}`);
      const audio = new Audio(cacheBustedUrl);
      audio.playbackRate = rate;
      activeAudioRef.current = audio;
      registerAudioElement(audio);
      audio.play().catch(err => {
        console.warn(`[TTS FALLBACK WARNING] Playback of audio failed. Error:`, err?.message);
        if (script && script.trim()) {
          speakWithEdgeTTS(script, cfg.lang || 'multi', rate);
        }
      });
    } else if (script && script.trim()) {
      console.log(`[TTS EDGE STREAM] Streaming Edge TTS for face ${face}: "${script}"`);
      await speakWithEdgeTTS(script, cfg.lang || 'multi', rate);
    }
  };

  const speakPracticeQuestionAndAnswer = async () => {
    if (!currentPracticeData) return;
    const strAudio = String(autoPlayAudio || 'back').toLowerCase();
    if (strAudio === 'none' || strAudio === 'off') return;

    // Check pair-specific configured audio column
    const configuredAudioCol = currentPracticeData.audio_col;
    if (configuredAudioCol === 'none' || configuredAudioCol === 'off' || configuredAudioCol === 'disabled') {
      return;
    }

    const rawAKey = currentPracticeData.answer_key || 'back';
    const aKey = Array.isArray(rawAKey) ? (rawAKey[0] || 'back') : rawAKey;
    const targetAudioFace = (configuredAudioCol && String(configuredAudioCol).trim()) ? String(configuredAudioCol).trim() : aKey;

    await playCardAudio(targetAudioFace);
  };

  const [session, setSession] = useState<any>(null)
  const allSessionAndPoolQuestions = useMemo(() => {
    const list: any[] = [...(session?.questions || [])]
    if (session?.distractor_pool && Array.isArray(session.distractor_pool)) {
      const existing = new Set(list.map((q: any) => q.id))
      for (const d of session.distractor_pool) {
        if (d && d.id && !existing.has(d.id)) {
          existing.add(d.id)
          list.push(d)
        }
      }
    }
    return list
  }, [session?.questions, session?.distractor_pool])
  const [isHeaderSurging, setIsHeaderSurging] = useState(false)
  const [currentIndex, setCurrentIndex] = useState(-1)
  const [showAbsoluteFirst, setShowAbsoluteFirst] = useState(false)
  const [showAbsoluteLast, setShowAbsoluteLast] = useState(false)
  const [starredCards, setStarredCards] = useState<Record<number, boolean>>({})
  const paginationRef = useRef<{ total: number; offset: number; limit: number; has_more: boolean; next_offset: number } | null>(null)
  const isFetchingNextBatchRef = useRef<boolean>(false)
  const practiceSeedRef = useRef<number>(Math.floor(Math.random() * 1000000))
  const playBatchContextRef = useRef<any>(null)
  const fullDeckCacheMetaRef = useRef<any>(null)
  const sessionQuestionsRef = useRef<any[]>([])
  const practiceCardCacheRef = useRef<Record<number, any>>({})
  const [loadingProgress, setLoadingProgress] = useState(0)
  const [loadingStatus, setLoadingStatus] = useState('Connecting to server...')

  useEffect(() => {
    sessionQuestionsRef.current = session?.questions || []
  }, [session?.questions])

  useEffect(() => {
    setShowAbsoluteFirst(false)
    setShowAbsoluteLast(false)
  }, [currentIndex])

  // Asset preloading for the next 2-3 practice cards (audio & image) to guarantee zero-latency playback
  useEffect(() => {
    if (!session?.questions || currentIndex < 0) return;
    const total = session.questions.length;
    const preloadAheadCount = 3;

    const audioUrlsToPreload: string[] = [];
    const imgUrlsToPreload: string[] = [];

    for (let offset = 1; offset <= preloadAheadCount; offset++) {
      const targetIdx = currentIndex + offset;
      if (targetIdx >= total) break;
      const q = session.questions[targetIdx];
      if (!q) continue;

      const cardAudioUrls = [
        resolveMediaUrl(q.front_audio_url),
        resolveMediaUrl(q.back_audio_url),
        resolveMediaUrl(q.audio),
        ...(q.others ? Object.entries(q.others)
            .filter(([k, v]) => (k.includes('audio') || k.includes('sound')) && typeof v === 'string')
            .map(([, v]) => resolveMediaUrl(v as string)) : [])
      ].filter(Boolean) as string[];

      audioUrlsToPreload.push(...cardAudioUrls);

      const cardImgUrls = [
        resolveMediaUrl(q.image),
        resolveMediaUrl(q.front_img),
        resolveMediaUrl(q.back_img),
        ...(q.others ? Object.entries(q.others)
            .filter(([k, v]) => (k.includes('img') || k.includes('image') || k.includes('pic')) && typeof v === 'string')
            .map(([, v]) => resolveMediaUrl(v as string)) : [])
      ].filter(Boolean) as string[];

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
  const [selectedOption, setSelectedOption] = useState<number | null>(null)
  const [showFeedback, setShowFeedback] = useState(false)
  const [isFlipped, setIsFlipped] = useState(false)
  const [zoomedImage, setZoomedImage] = useState<string | null>(null)
  const [badgeVisible, setBadgeVisible] = useState(false)
  const [badgeMessage, setBadgeMessage] = useState("")
  const [streak, setStreak] = useState(0)
  const [sessionXP, setSessionXP] = useState(0)
  const [initialTotalXP, setInitialTotalXP] = useState(0)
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

  const formatHeaderTime = (seconds: number) => {
    if (seconds < 60) return `${seconds}s`
    const mins = Math.floor(seconds / 60)
    const hours = Math.floor(mins / 60)
    if (hours > 0) {
      return `${hours}h ${mins % 60}m`
    }
    return `${mins}m`
  }

  const [isAskingAI, setIsAskingAI] = useState(false)
  const [personalNote, setPersonalNote] = useState('')
  const [isEditingNote, setIsEditingNote] = useState(false)
  const [isEditingAI, setIsEditingAI] = useState(false)
  const [isEditingInsight, setIsEditingInsight] = useState(false)
  const [insightInput, setInsightInput] = useState('')
  const [aiInput, setAiInput] = useState('')
  const [isCopyMenuOpen, setIsCopyMenuOpen] = useState(false)
  const [isCopied, setIsCopied] = useState(false)
  const [isMapOpen, setIsMapOpen] = useState(false)
  const [mobileMapFilterMode, setMobileMapFilterMode] = useState<FilterMapMode>('all')
  const [isStatsOpen, setIsStatsOpen] = useState(false)
  const [activeStatsTab, setActiveStatsTab] = useState<'performance' | 'goals' | 'leaderboard'>('performance')
  const [dailyComparisonData, setDailyComparisonData] = useState<any[] | null>(null)
  const [dailyComparisonAvg, setDailyComparisonAvg] = useState<any | null>(null)
  const [isDailyComparisonLoading, setIsDailyComparisonLoading] = useState(false)
  const [isQuitModalOpen, setIsQuitModalOpen] = useState(false)
  const [activeFeedbackTab, setActiveFeedbackTab] = useState<'stats' | 'insight' | 'note' | 'community'>('insight')
  const [selectedChoiceData, setSelectedChoiceData] = useState<any | null>(null)
  const [isEditModalOpen, setIsEditModalOpen] = useState(false)
  const [isSavingEdit, setIsSavingEdit] = useState(false)
  const [activeMasteryUpgrade, setActiveMasteryUpgrade] = useState<any | null>(null)
  const [editFormData, setEditFormData] = useState<any>(null)
  const [sessionAnswers, setSessionAnswers] = useState<Record<number, number | number[]>>({})
  const [practiceAnswers, setPracticeAnswers] = useState<Record<number, number>>({})
  const [isEditingPrompt, setIsEditingPrompt] = useState(false)
  const [promptInput, setPromptInput] = useState('')
  const [isRoadmapTestFinished, setIsRoadmapTestFinished] = useState(false)
  const [isRetakingTest, setIsRetakingTest] = useState(false)
  const [roadmapSubmitResult, setRoadmapSubmitResult] = useState<any>(null)
  const [isSubmittingTest, setIsSubmittingTest] = useState(false)

  const handleResetRoadmapTest = async () => {
    setIsRetakingTest(true);
    setIsRoadmapTestFinished(false);
    setRoadmapSubmitResult(null);
    setPracticeAnswers({});
    setPracticeTotalAnswered(0);
    setPracticeCorrectCount(0);
    setCurrentIndex(0);
    try {
      await axios.post(`/api/v1/deck/${id}/roadmap-test-reset`);
    } catch (e) {}
    await fetchSession();
  };
  // ── Engagement State ──
  const [answerContext, setAnswerContext] = useState<{
    wasCorrect: boolean
    prevTotal: number
    prevCorrect: number
    timeTaken: number
    avgTime: number
    newStreak: number
    xpGained: number
  } | null>(null)
  const [isSessionSummaryOpen, setIsSessionSummaryOpen] = useState(false)
  const [roadmapTestResult, setRoadmapTestResult] = useState<any>(null)
  const [isSubmittingRoadmapTest, setIsSubmittingRoadmapTest] = useState(false)
  const [xpFloat, setXpFloat] = useState<{ visible: boolean; amount: number }>({ visible: false, amount: 0 })
  const [milestonesHit, setMilestonesHit] = useState<Set<number>>(new Set())
  const [goalToast, setGoalToast] = useState<{
    visible: boolean;
    message: string;
    isTargetMet: boolean;
    justCompleted: boolean;
    streakCount: number;
    doneToday: number;
    dailyTarget: number;
    bonusXP?: number;
  } | null>(null)
  const [activeGoal, setActiveGoal] = useState<any>(null)
  const [isLimitlessStrike, setIsLimitlessStrike] = useState(false)
  const activeMode = userSettings.quiz_learning_mode || 'fsrs'
  const setActiveMode = (mode: string) => updateUserSettings({ quiz_learning_mode: mode as any })
  const [learningModeAlert, setLearningModeAlert] = useState<{
    visible: boolean;
    message: string;
    type?: 'info' | 'warning' | 'success' | 'error';
  } | null>(null)
  const [justAnswered, setJustAnswered] = useState(false)
  const [isQuickControlsOpen, setIsQuickControlsOpen] = useState(false)

  // Toast notification helper
  const showLocalToast = useCallback((message: string, type: 'info' | 'warning' | 'success' | 'error' = 'info') => {
    setLearningModeAlert({ visible: true, message, type });
    setTimeout(() => {
      setLearningModeAlert(prev => prev ? { ...prev, visible: false } : null);
    }, 3500);
  }, []);

  // ── Multi-Modal Practice State Hooks ──
  const mainTab = 'practice' as 'fsrs' | 'practice'
  const setMainTab = (tab: 'fsrs' | 'practice') => { }
  const practiceSubMode = userSettings.practice_submode || 'mcq'
  const setPracticeSubMode = (mode: string) => updateUserSettings({ practice_submode: mode as any })
  const baseMode = getBaseMode(practiceSubMode)

  // Card Scope & Filter State ('all' | 'review' | 'new' | 'learned')
  const [cardScope, setCardScope] = useState<PracticeScope>(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const scopeParam = searchParams.get('scope') || searchParams.get('filter');
    if (scopeParam === 'review' || scopeParam === 'due') return 'review';
    if (scopeParam === 'new') return 'new';
    if (scopeParam === 'learned') return 'learned';
    return (userSettings.practice_range as any) || 'all';
  });
  const practiceRange = cardScope
  const setPracticeRange = (range: any) => setCardScope(range)

  const isCardReview = useCallback((q: any) => {
    if (!q) return false;
    if (q.fsrs) {
      if (q.fsrs.state === 0 && !q.fsrs.last_review) return false;
      if (q.fsrs.due) {
        return new Date(q.fsrs.due).getTime() <= Date.now();
      }
      return q.fsrs.state > 0;
    }
    return !q.is_new && (q.stats?.total || 0) > 0;
  }, []);

  const isCardNew = useCallback((q: any) => {
    if (!q) return false;
    return q.fsrs ? (q.fsrs.state === 0 && q.fsrs.last_review === null) : (q.is_new || !q.stats?.total);
  }, []);

  const isCardLearned = useCallback((q: any) => {
    if (!q) return false;
    return (q.stats?.total || 0) > 0 || (q.fsrs && q.fsrs.state > 0);
  }, []);

  const isCardMatchingScope = useCallback((q: any, scope: PracticeScope) => {
    if (!q) return false;
    if (scope === 'all') return true;
    if (scope === 'review') return isCardReview(q);
    if (scope === 'new') return isCardNew(q);
    if (scope === 'learned') return isCardLearned(q);
    return true;
  }, [isCardReview, isCardNew, isCardLearned]);

  const scopeCounts = useMemo(() => {
    const totalAll = session?.total_cards || session?.pagination?.total || session?.scope_counts?.all || session?.questions?.length || 0;
    if (session?.scope_counts) {
      return {
        all: totalAll,
        review: session.scope_counts.due ?? session.scope_counts.review ?? 0,
        new: session.scope_counts.new ?? 0,
        learned: session.scope_counts.learned ?? 0
      };
    }
    if (!session?.questions) return { all: totalAll, review: 0, new: totalAll, learned: 0 };
    const review = session.questions.filter((q: any) => !q.is_ignored && isCardReview(q)).length;
    const newCount = session.questions.filter((q: any) => !q.is_ignored && isCardNew(q)).length;
    const learned = session.questions.filter((q: any) => !q.is_ignored && isCardLearned(q)).length;
    return { all: totalAll, review, new: newCount, learned };
  }, [session?.scope_counts, session?.total_cards, session?.pagination?.total, session?.questions, isCardReview, isCardNew, isCardLearned]);

  const availableSubLessons = useMemo(() => {
    if (!session?.questions) return [];
    const set = new Set<string>();
    session.questions.forEach((q: any) => {
      const sub = q.sub_lesson || q.subLesson || (q.others && (q.others.sub_lesson || q.others.subLesson || q.others['bài']));
      if (sub && typeof sub === 'string' && sub.trim()) {
        set.add(sub.trim());
      }
    });
    return Array.from(set);
  }, [session?.questions]);

  const [selectedSubLesson, setSelectedSubLesson] = useState<string | null>(null);
  const [practiceNeedsSetup, setPracticeNeedsSetup] = useState(false)
  const [practiceDisabled, setPracticeDisabled] = useState(false)
  const [availableColumns, setAvailableColumns] = useState<string[]>([])
  const [setupPairs, setSetupPairs] = useState<{ q: string, a: string | string[], audio_col?: string }[]>([{ q: 'front', a: 'back' }])
  const [setupNumChoices, setSetupNumChoices] = useState<number>(4)
  const [typingInput, setTypingInput] = useState('')
  const [typingFeedback, setTypingFeedback] = useState<{ checked: boolean; isCorrect: boolean } | null>(null)
  const typingPointsRef = useRef<number>(10)
  const [currentPracticeData, setCurrentPracticeData] = useState<any>(null)

  // Per-mode settings state
  const [modeSettings, setModeSettings] = useState<Record<string, { active_pairs: { q: string, a: string | string[], audio_col?: string, desc?: string, description?: string, name?: string }[], num_choices?: number }>>({
    mcq: { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 },
    typing: { active_pairs: [{ q: 'back', a: ['front'] }] },
    listening_mcq: { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 },
    listening_typing: { active_pairs: [{ q: 'front', a: ['front'] }] },
    listening: { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 },
    roadmap_test: { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 }
  })

  // In-session active Q&A pair selection (filtered per mode)
  const [selectedPairIndicesByMode, setSelectedPairIndicesByMode] = useState<Record<string, number[]>>({})

  const configuredPairs = useMemo(() => {
    const modeKey = baseMode
    const modeData = modeSettings?.[modeKey]
      || (modeKey.startsWith('listening') ? modeSettings?.listening : undefined)
      || modeSettings?.mcq
    const list = modeData?.active_pairs
    return Array.isArray(list) && list.length > 0 ? list : [{ q: 'front', a: 'back' }]
  }, [modeSettings, baseMode])

  const selectedPairIndices = useMemo(() => {
    const saved = selectedPairIndicesByMode[baseMode]
    if (Array.isArray(saved) && saved.length > 0) {
      const valid = saved.filter(i => i >= 0 && i < configuredPairs.length)
      if (valid.length > 0) return valid
    }
    return configuredPairs.map((_, i) => i)
  }, [selectedPairIndicesByMode, baseMode, configuredPairs])

  const {
    sfxEnabled,
    setSfxEnabled,
    quickLearnEnabled,
    setQuickLearnEnabled,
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
    creatorDefaults,
    cardFlipTrigger: deckCardFlipTrigger,
    setCardFlipTrigger,
    cardRatingMode: deckCardRatingMode,
    setCardRatingMode,
    showBottomNavTabs,
    setShowBottomNavTabs,
    isCustomized,
    settingOrigin,
    syncStudySettings,
    saveGeneralSettings,
    resetToCreatorDefaults,
    saveAsCreatorDefaults
  } = usePlaySettings(id || '', modeSettings, setModeSettings);

  const handleToggleBottomNavTabs = useCallback(() => {
    const nextVal = !showBottomNavTabs;
    setShowBottomNavTabs(nextVal);
    showLocalToast(nextVal ? "Bottom Navigation Tabs: SHOWN" : "Bottom Navigation Tabs: HIDDEN (Clean Single-Row Dock)", "info");
  }, [showBottomNavTabs, setShowBottomNavTabs, showLocalToast]);

  const roadmapStatus: any = null
  const refetchRoadmap = async () => null
  const isRoadmapAllDone = false
  const fetchRoadmapStatus = () => null
  const activeBottomTab = isMapOpen ? 'map' : (isStatsOpen ? 'stats' : 'flashcard')
  const shouldShowRoadmapTestSummary = false

  // Practice stats tracking
  const [practiceTotalAnswered, setPracticeTotalAnswered] = useState(0)
  const [practiceCorrectCount, setPracticeCorrectCount] = useState(0)
  const [previewChoiceModal, setPreviewChoiceModal] = useState<{ choiceIdx: number; choiceText: string; wordText: string; explanation: string; audioText: string } | null>(null)
  const [previewInsightCard, setPreviewInsightCard] = useState<any | null>(null)

  // Sync practiceSubMode from URL params
  useEffect(() => {
    if (subMode === 'mcq' || subMode === 'typing' || subMode === 'listening' || subMode === 'roadmap_test' || subMode === 'roadmap_mcq' || subMode === 'roadmap_typing' || (typeof subMode === 'string' && subMode.startsWith('roadmap_'))) {
      setPracticeSubMode(subMode)
    }
  }, [subMode])

  // Redirect to default subMode if not provided in URL
  useEffect(() => {
    if (!subMode) {
      const savedSub = userSettings.practice_submode || 'mcq'
      navigate(`/practice/${id}/${savedSub}`, { replace: true })
    }
  }, [id, subMode, navigate])

  // Sync setup screen fields when practiceSubMode, modeSettings or selected pairs change
  useEffect(() => {
    const active = configuredPairs.filter((_, idx) => selectedPairIndices.includes(idx))
    setSetupPairs(active.length > 0 ? active : configuredPairs)
    if (modeSettings && modeSettings[baseMode]) {
      setSetupNumChoices(modeSettings[baseMode].num_choices || 4)
    }
  }, [configuredPairs, selectedPairIndices, baseMode, modeSettings])

  const getVal = (item: any, key: string): string => {
    if (!item) return "";
    const keyStr = String(key || "").trim();
    if (!keyStr) return "";

    const keyLower = keyStr.toLowerCase();

    // 1. Direct property match on item (e.g. item.front, item.back, item.content, item.explanation)
    if (item[keyStr] !== undefined && item[keyStr] !== null && String(item[keyStr]).trim()) {
      return String(item[keyStr]).trim();
    }

    // 2. Exact, case-insensitive, or semantic match in item.others FIRST!
    // This ensures custom column values (like item.others["nghĩa tiếng việt"] = "Phát hiện bất ngờ") take top priority!
    if (item.others && typeof item.others === 'object') {
      if (item.others[keyStr] !== undefined && item.others[keyStr] !== null && String(item.others[keyStr]).trim()) {
        return String(item.others[keyStr]).trim();
      }
      for (const [k, v] of Object.entries(item.others)) {
        if (k.toLowerCase() === keyLower && v !== undefined && v !== null && String(v).trim()) {
          return String(v).trim();
        }
      }

      // 2b. Semantic match for meaning columns (e.g. key is "nghĩa" / "meaning", matching "nghĩa tiếng việt", "định nghĩa", "ý nghĩa")
      if (keyLower === 'nghĩa' || keyLower.includes('nghĩa') || keyLower.includes('mean')) {
        for (const [k, v] of Object.entries(item.others)) {
          const kLower = k.toLowerCase();
          if ((kLower.includes('nghĩa') || kLower.includes('mean')) && v !== undefined && v !== null && String(v).trim()) {
            return String(v).trim();
          }
        }
      }

      // 2c. Semantic match for IPA / pronunciation columns (e.g. key is "ipa" / "phiên âm", matching "phiên âm ipa", "cách đọc")
      if (keyLower.includes('ipa') || keyLower.includes('phiên âm') || keyLower.includes('phát âm')) {
        for (const [k, v] of Object.entries(item.others)) {
          const kLower = k.toLowerCase();
          if ((kLower.includes('ipa') || kLower.includes('phiên âm') || kLower.includes('phát âm')) && v !== undefined && v !== null && String(v).trim()) {
            return String(v).trim();
          }
        }
      }

      // 2d. Semantic match for part of speech columns (e.g. key is "loại từ" / "pos", matching "loại từ")
      if (keyLower.includes('loại từ') || keyLower.includes('pos')) {
        for (const [k, v] of Object.entries(item.others)) {
          const kLower = k.toLowerCase();
          if ((kLower.includes('loại từ') || kLower.includes('pos')) && v !== undefined && v !== null && String(v).trim()) {
            return String(v).trim();
          }
        }
      }
    }

    // 3. Standard alias mapping: front / content / kanji
    if (keyLower === 'front' || keyLower === 'content' || keyLower.includes('kanji') || keyLower.includes('gốc') || keyLower.includes('từ')) {
      const val = item.content || item.front || (item.others && (item.others.front || item.others.content || item.others.kanji || item.others.Kanji || item.others['từ vựng']));
      if (val) return String(val).trim();
    }

    // 4. IPA / Pronunciation mapping: phiên âm / ipa / phát âm
    if (keyLower.includes('ipa') || keyLower.includes('phiên âm') || keyLower.includes('phát âm') || keyLower.includes('pronun')) {
      const exp = String(item.explanation || item.back || '');
      const ipaMatch = exp.match(/🗣️\s*([^\n💡🌱📢📌🏷️📝]+)/);
      if (ipaMatch && ipaMatch[1].trim()) {
        return ipaMatch[1].trim();
      }
    }

    // 5. Part of speech mapping: loại từ / pos
    if (keyLower.includes('loại từ') || keyLower.includes('pos') || keyLower === 'type') {
      const exp = String(item.explanation || item.back || '');
      const posMatch = exp.match(/\((n|v|adj|adv|phrase|n phrase|v phrase|idiom|prep|pron|conj|interj)[^)]*\)/i);
      if (posMatch && posMatch[0].trim()) {
        return posMatch[0].trim();
      }
    }

    // 6. Standard alias mapping: back / explanation / nghĩa / meaning / definition
    if (keyLower === 'back' || keyLower === 'explanation' || keyLower.includes('nghĩa') || keyLower.includes('mean') || keyLower === 'definition') {
      let val = "";
      if (item.options && item.options.length > 0) {
        const correctOpt = item.options.find((o: any) => o.is_correct);
        if (correctOpt) val = correctOpt.content;
      }
      if (!val) val = item.explanation || item.back || (item.others && (item.others.back || item.others.explanation || item.others.nghĩa || item.others.Nghĩa));

      // Smart extraction if key requested was specifically 'nghĩa' or 'meaning' but fallback was whole composite explanation
      if (val && (keyLower.includes('nghĩa') || keyLower.includes('mean') || keyLower === 'definition')) {
        const strVal = String(val);
        // Priority 1: Label icon 🏷️ (frequent in Japanese / Anki cards, e.g. "🏷️ Hỗn loạn")
        const tagMatch = strVal.match(/🏷️\s*([^\n🌱💡📢📌📝🗣️]+)/);
        if (tagMatch && tagMatch[1].trim()) {
          const res = tagMatch[1].replace(/[*_#`]/g, '').trim();
          if (res && !/^(ý nghĩa|nghĩa|meaning|định nghĩa)[:\s]*$/i.test(res)) {
            return res;
          }
        }
        // Priority 2: Idea/Meaning icon 💡 (frequent in English / IELTS cards, e.g. "💡 Phát hiện bất ngờ")
        const bulbMatch = strVal.match(/💡\s*([^\n🌱📢📌📝🗣️🏷️]+)/);
        if (bulbMatch && bulbMatch[1].trim()) {
          const res = bulbMatch[1].replace(/[*_#`]/g, '').trim();
          if (res && !/^(ý nghĩa|nghĩa|meaning|định nghĩa)[:\s]*$/i.test(res)) {
            return res;
          }
        }
        // Priority 3: Target/Book icons 🎯, 📖 (often has header on line 1 e.g. "🎯 **Ý NGHĨA:**\n**Trong phạm vi...**")
        const targetSectionMatch = strVal.match(/(?:🎯|📖)\s*(?:\*\*)?(?:Ý\s*NGHĨA|Ý\s*nghĩa|Nghĩa|Meaning|Định\s*nghĩa)?(?:\*\*)?[:\s]*\n+([^\n🌱📢📌📝🗣️🏷️💡]+)/i);
        if (targetSectionMatch && targetSectionMatch[1].trim()) {
          const cleanText = targetSectionMatch[1].replace(/[*_#`]/g, '').trim();
          if (cleanText && !/^(ý nghĩa|nghĩa|meaning|định nghĩa)[:\s]*$/i.test(cleanText)) {
            return cleanText;
          }
        }
        const otherTagMatch = strVal.match(/(?:🎯|📖)\s*([^\n🌱📢📌📝🗣️🏷️💡]+)/);
        if (otherTagMatch && otherTagMatch[1].trim()) {
          const cleanText = otherTagMatch[1].replace(/[*_#`]/g, '').trim();
          if (cleanText && !/^(ý nghĩa|nghĩa|meaning|định nghĩa)[:\s]*$/i.test(cleanText)) {
            return cleanText;
          }
        }
      }

      if (val) return String(val).trim();
    }

    return "";
  };

  const getOppositeTextFromCard = (card: any, displayedText: string, qKey?: string, aKey?: string): string => {
    if (!card) return displayedText;

    const targetNorm = String(displayedText || "").trim().toLowerCase();
    const candidates: string[] = [];

    const addCandidate = (val: any) => {
      if (val !== undefined && val !== null) {
        const s = String(val).trim();
        if (s && s.toLowerCase() !== targetNorm && !candidates.includes(s)) {
          candidates.push(s);
        }
      }
    };

    // 1. Try specified column keys (qKey / aKey)
    if (qKey) addCandidate(getVal(card, qKey));
    if (aKey) addCandidate(getVal(card, aKey));

    // 2. Try explicit custom fields in others (nghĩa, kanji, từ vựng, back, front, meaning)
    if (card.others && typeof card.others === 'object') {
      addCandidate(card.others['nghĩa'] || card.others['Nghĩa'] || card.others['NGHĨA']);
      addCandidate(card.others['từ vựng'] || card.others['kanji'] || card.others['Kanji'] || card.others['front']);
      addCandidate(card.others['cách đọc'] || card.others['hán việt']);
      for (const [k, v] of Object.entries(card.others)) {
        if (typeof v === 'string' && k !== 'id' && k !== 'image' && k !== 'audio' && k !== 'front_audio_url' && k !== 'back_audio_url') {
          addCandidate(v);
        }
      }
    }

    // 3. Main content / explanation / front / back
    addCandidate(card.content);
    addCandidate(card.front);
    addCandidate(card.explanation);
    addCandidate(card.back);

    if (card.options && Array.isArray(card.options)) {
      for (const opt of card.options) {
        if (opt && opt.content) addCandidate(opt.content);
      }
    }

    return candidates.length > 0 ? candidates[0] : displayedText;
  };

  // ── Client-side Dynamic Practice Generator ──

  const generatePracticeQuestion = (idx: number, customSubMode?: string, overridePairs?: { q: string, a: string | string[], audio_col?: string }[]) => {
    if (!session || !session.questions || session.questions.length === 0) return;
    if (idx < 0 || idx >= session.questions.length) return;
    const qObj = session.questions[idx];
    if (!qObj) return;

    if (qObj.practice && typeof qObj.practice === 'object' && qObj.practice.question && qObj.practice.correct_answer) {
      setCurrentPracticeData(qObj.practice);
      return;
    }

    if (!overridePairs && practiceCardCacheRef.current[qObj.id]) {
      setCurrentPracticeData(practiceCardCacheRef.current[qObj.id]);
      return;
    }

    const subMode = getBaseMode(customSubMode || (practiceSubMode === 'roadmap_test' ? (qObj.practice_submode || qObj.question_type || 'mcq') : practiceSubMode));

    // Pick a random pair from pairsToUse
    const pairsToUse = overridePairs || setupPairs;
    const activePair = pairsToUse && pairsToUse.length > 0
      ? pairsToUse[Math.floor(Math.random() * pairsToUse.length)]
      : { q: 'front', a: 'back' };

    const question_key = activePair.q;
    const raw_answer_key = activePair.a;
    const primary_answer_key = Array.isArray(raw_answer_key) ? (raw_answer_key[0] || 'back') : (raw_answer_key || 'back');
    const audio_col = (activePair as any).audio_col !== undefined ? (activePair as any).audio_col : undefined;
    const img_col = (activePair as any).img_col !== undefined ? (activePair as any).img_col : undefined;
    const configuredHintCol = (activePair as any)?.hint_col || (activePair as any)?.prompt_hint_col || (activePair as any)?.extra_col;
    const configuredSubtextCol = (activePair as any)?.subtext_col || (activePair as any)?.result_subtext_col || (activePair as any)?.info_col;
    const configuredProgressiveHintCol = (activePair as any)?.progressive_hint_col;
    const configuredCharHintCol = (activePair as any)?.char_hint_col;
    const num_choices = setupNumChoices || 4;

    const questionText = getVal(qObj, question_key);
    const correctAns = getVal(qObj, primary_answer_key);

    let questionSubtext = '';
    if (configuredHintCol) {
      questionSubtext = getVal(qObj, configuredHintCol);
    }

    // Pre-calculate result subtext for feedback display after answering
    let resultSubtext = '';
    if (configuredSubtextCol) {
      resultSubtext = getVal(qObj, configuredSubtextCol);
    }
    if (!resultSubtext) {
      const isJpQuestion = isJapanese(questionText);
      if (isJpQuestion) {
        resultSubtext = getVal(qObj, 'nghĩa') || getVal(qObj, 'meaning') || getVal(qObj, 'dịch_nghĩa') || getVal(qObj, 'back') || '';
      } else {
        resultSubtext = getVal(qObj, 'front') || getVal(qObj, 'từ_vựng') || getVal(qObj, 'mẫu_ngữ_pháp') || getVal(qObj, 'kanji') || getVal(qObj, 'cách_đọc') || '';
      }
      if (!resultSubtext) {
        resultSubtext = correctAns || getVal(qObj, 'back') || '';
      }
    }

    const item_front = getVal(qObj, 'front');
    const item_back = getVal(qObj, 'back');

    if (subMode === 'mcq' || subMode === 'listening_mcq') {
      const correctIsJp = isJapanese(correctAns);

      // Prioritize cards from the current active session (e.g. current Sub-Lesson/Unit)
      // so distractors always come from the SAME card type and SAME lesson first!
      const sameLessonCards = (session?.questions || []).filter((q: any) => q && q.id !== qObj.id);
      const otherDeckCards = (session?.distractor_pool || []).filter(
        (q: any) => q && q.id !== qObj.id && !sameLessonCards.some((s: any) => s.id === q.id)
      );

      // Shuffle same lesson cards
      const shuffledSameLesson = [...sameLessonCards].sort(() => Math.random() - 0.5);
      // Shuffle other deck cards
      const shuffledOther = [...otherDeckCards].sort(() => Math.random() - 0.5);

      // Prioritize same lesson cards first, then other deck cards
      const candidateList = [...shuffledSameLesson, ...shuffledOther];

      const distractor_pool: any[] = [];
      const seenDistractorTexts = new Set<string>();
      seenDistractorTexts.add(correctAns.trim().toLowerCase());

      for (const other of candidateList) {
        if (distractor_pool.length >= 150) break;
        const d_val = getVal(other, primary_answer_key);
        const d_q_val = getVal(other, question_key);
        const d_front = getVal(other, 'front');
        const d_back = getVal(other, 'back');
        if (d_val && d_val.toLowerCase() !== 'nan') {
          const normText = d_val.trim().toLowerCase();
          if (!seenDistractorTexts.has(normText)) {
            // Guarantee language homogeneity: don't mix Japanese answers with Vietnamese answers
            const dIsJp = isJapanese(d_val);
            if (correctIsJp !== dIsJp) {
              continue;
            }

            seenDistractorTexts.add(normText);
            distractor_pool.push({
              text: d_val,
              q_text: d_q_val,
              front: d_front,
              back: d_back,
              id: other.id,
              card: other,
              type: (other.others && typeof other.others === 'object' ? (other.others.type || other.others.pos || '') : '')
            });
          }
        }
      }

      const correct_item_data = {
        text: correctAns,
        q_text: questionText,
        front: item_front,
        back: item_back,
        id: qObj.id,
        card: qObj,
        type: (qObj.others && typeof qObj.others === 'object' ? (qObj.others.type || qObj.others.pos || '') : '')
      };

      const needed = num_choices - 1;
      const distractorConfig = (activePair as any)?.smart_distractor || (modeSettings as any)?.[baseMode]?.smart_distractor || (session as any)?.practice_settings?.smart_distractor;
      const selectedDistractors = selectDistractors(correct_item_data, distractor_pool, needed, distractorConfig);

      // Robust fallback if selectDistractors filtered out candidates
      if (selectedDistractors.length < needed) {
        const selectedIds = new Set([qObj.id, ...selectedDistractors.map(d => d.id)]);
        const selectedTexts = new Set([correctAns.trim().toLowerCase(), ...selectedDistractors.map(d => d.text.trim().toLowerCase())]);
        for (const cand of distractor_pool) {
          if (selectedDistractors.length >= needed) break;
          const candText = cand.text.trim().toLowerCase();
          if (!selectedIds.has(cand.id) && !selectedTexts.has(candText)) {
            selectedDistractors.push(cand);
            selectedIds.add(cand.id);
            selectedTexts.add(candText);
          }
        }
      }

      // Assemble choices
      const choices_data = ([correct_item_data] as any[]).concat(selectedDistractors);
      // Shuffle choices_data using Fisher-Yates algorithm
      for (let i = choices_data.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const temp = choices_data[i];
        choices_data[i] = choices_data[j];
        choices_data[j] = temp;
      }

      // Pre-compute subtext for all choices (revealed upon answering)
      const configuredSubtextCol = (activePair as any)?.subtext_col || (activePair as any)?.info_col || (activePair as any)?.extra_col;
      for (const item of choices_data) {
        const itemCard = item.card;
        let itemSubtext = '';
        if (configuredSubtextCol && itemCard) {
          itemSubtext = getVal(itemCard, configuredSubtextCol);
        }
        if (!itemSubtext && itemCard) {
          const isJpAnswer = isJapanese(item.text) || (typeof primary_answer_key === 'string' && (primary_answer_key.includes('mẫu') || primary_answer_key.includes('front') || primary_answer_key.includes('kanji')));
          if (isJpAnswer) {
            itemSubtext = getVal(itemCard, 'nghĩa') || getVal(itemCard, 'meaning') || getVal(itemCard, 'dịch_nghĩa') || '';
            if (!itemSubtext && itemCard.explanation) {
              itemSubtext = itemCard.explanation.split('\n')[0].replace(/^[#*-\s]+/, '').slice(0, 80);
            }
          } else {
            itemSubtext = getVal(itemCard, 'mẫu_ngữ_pháp') || getVal(itemCard, 'front') || itemCard.content || '';
          }
        }
        if (!itemSubtext && item.q_text && item.q_text !== item.text) {
          itemSubtext = item.q_text;
        }
        item.subtext = itemSubtext;
      }

      const choices = choices_data.map(c => c.text);
      const choice_item_ids = choices_data.map(c => c.id);
      const correct_index = choices.indexOf(correctAns);

      const finalPracticeData = {
        card_id: qObj.id,
        question: questionText,
        question_subtext: questionSubtext,
        hint_col: configuredHintCol,
        result_subtext: resultSubtext,
        choices,
        choice_item_ids,
        choices_data,
        subtext_col: configuredSubtextCol,
        correct_index: correct_index !== -1 ? correct_index : 0,
        correct_answer: correctAns,
        question_key,
        answer_key: primary_answer_key,
        audio_col: audio_col !== undefined ? audio_col : primary_answer_key,
        img_col: img_col !== undefined ? img_col : undefined
      };
      practiceCardCacheRef.current[qObj.id] = finalPracticeData;
      setCurrentPracticeData(finalPracticeData);
    } else if (subMode === 'typing' || subMode === 'listening' || subMode === 'listening_typing') {
      const rawAnswerKey = activePair.a;
      const answer_keys: string[] = Array.isArray(rawAnswerKey)
        ? rawAnswerKey
        : (typeof rawAnswerKey === 'string' && rawAnswerKey.includes(',')
            ? rawAnswerKey.split(',').map((s: string) => s.trim()).filter(Boolean)
            : [typeof rawAnswerKey === 'string' ? rawAnswerKey : 'front']);

      const acceptable_answers: string[] = [];
      const addAnswer = (v: string) => {
        if (!v) return;
        if (v.includes('|')) {
          v.split('|').forEach(part => {
            const clean = part.trim();
            if (clean && !acceptable_answers.includes(clean)) acceptable_answers.push(clean);
          });
        } else {
          const clean = v.trim();
          if (clean && !acceptable_answers.includes(clean)) acceptable_answers.push(clean);
        }
      };

      for (const aKey of answer_keys) {
        const val = getVal(qObj, aKey);
        if (val) addAnswer(val);
      }
      if (correctAns) {
        addAnswer(correctAns);
      }
      const cardRomaji = getVal(qObj, 'romaji') || getVal(qObj, 'romanji');
      if (cardRomaji) addAnswer(cardRomaji);
      const primary_answer = acceptable_answers[0] || correctAns || getVal(qObj, 'front');

      let progressiveHintVal = '';
      let progressiveHintLabel = configuredProgressiveHintCol || '';
      if (configuredProgressiveHintCol) {
        progressiveHintVal = getVal(qObj, configuredProgressiveHintCol);
      }

      let charHintVal = '';
      let charHintLabel = configuredCharHintCol || '';
      if (configuredCharHintCol) {
        charHintVal = getVal(qObj, configuredCharHintCol);
      }

      const finalPracticeData = {
        card_id: qObj.id,
        question: questionText,
        question_subtext: questionSubtext,
        hint_col: configuredHintCol,
        result_subtext: resultSubtext,
        subtext_col: configuredSubtextCol,
        progressive_hint_col: progressiveHintLabel,
        progressive_hint_value: progressiveHintVal,
        char_hint_col: charHintLabel,
        char_hint_value: charHintVal,
        correct_answer: primary_answer,
        acceptable_answers: acceptable_answers.length > 0 ? acceptable_answers : [primary_answer],
        question_key,
        answer_key: answer_keys.length > 1 ? answer_keys : (answer_keys[0] || 'front'),
        audio_col: audio_col !== undefined ? audio_col : (answer_keys[0] || 'front'),
        img_col: img_col !== undefined ? img_col : undefined
      };
      practiceCardCacheRef.current[qObj.id] = finalPracticeData;
      setCurrentPracticeData(finalPracticeData);
    }
  };

  useEffect(() => {
    if (mainTab === 'practice' && session?.questions && session.questions.length > 0 && currentIndex >= 0) {
      generatePracticeQuestion(currentIndex);
    } else if (currentIndex < 0) {
      setCurrentPracticeData(null);
    }
  }, [currentIndex, mainTab, practiceSubMode]);

  const timerRef = useRef<any>(null)
  const aiPollRef = useRef<any>(null)

  // Cleanup audio and background polling timers on component unmount
  useEffect(() => {
    return () => {
      cancelAllAudio();
      if (aiPollRef.current) {
        clearInterval(aiPollRef.current);
        aiPollRef.current = null;
      }
    };
  }, []);
  const currentQuestion: Question | null = session?.questions?.[currentIndex] || null
  currentQuestionIdRef.current = currentQuestion?.id || null
  const [activelyRatedCurrentCard, setActivelyRatedCurrentCard] = useState<boolean>(false)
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

  // Summary-only stats are fetched when Stats/Summary opens, never as a
  // background refresh while answering practice questions.
  const statsPanelWasOpenRef = useRef(false)
  useEffect(() => {
    const isOpen = isStatsOpen || isSessionSummaryOpen
    if (isOpen && !statsPanelWasOpenRef.current && !isDailyComparisonLoading) {
      setIsDailyComparisonLoading(true);
      axios.get('/api/v1/stats/daily-comparison').then(res => {
        setDailyComparisonData(res.data?.days || []);
        setDailyComparisonAvg(res.data?.all_time_avg || null);
        setIsDailyComparisonLoading(false);
      }).catch(e => {
        console.error("Failed to load daily comparison", e);
        setIsDailyComparisonLoading(false);
      });
    }
    statsPanelWasOpenRef.current = isOpen
  }, [isStatsOpen, isSessionSummaryOpen, isDailyComparisonLoading]);

  const isDueInFuture = useMemo(() => {
    if (!currentQuestion || !currentQuestion.fsrs || !currentQuestion.fsrs.due) return false;
    return parseUTCDate(currentQuestion.fsrs.due).getTime() - 30000 > Date.now();
  }, [currentQuestion?.id, currentQuestion?.fsrs?.due]);

  const [currentTime, setCurrentTime] = useState(() => new Date());

  useEffect(() => {
    // Only run 1s timer when current card is actively locked or in feedback countdown
    const needsTimer = isDueInFuture || showFeedback;
    if (!needsTimer) return;

    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, [isDueInFuture, showFeedback]);

  const isCardUnlocked = useMemo(() => {
    if (!currentQuestion || !currentQuestion.fsrs || !currentQuestion.fsrs.due) return true;
    return parseUTCDate(currentQuestion.fsrs.due).getTime() - 30000 <= currentTime.getTime();
  }, [currentQuestion?.id, currentQuestion?.fsrs?.due, currentTime]);

  const [headerViewMode, setHeaderViewMode] = useState<0 | 1>(0);

  const hasRated = activelyRatedCurrentCard || (sessionAnswers[currentIndex] !== undefined && !isCardUnlocked)

  const getCardBoxId = (item: any) => {
    if (item.is_ignored) return 'ignored';
    if (item.is_starred) return 'starred';
    return getCardLifecycleState(item);
  };

  const getFilteredCount = (mode: string) => {
    if (!session?.questions) return 0;
    if (mode === 'all') return session.questions.length;
    if (mode === 'starred') return session.questions.filter((q: any) => Boolean(q.is_starred)).length;
    if (mode === 'ignored') return session.questions.filter((q: any) => Boolean(q.is_ignored)).length;
    return session.questions.filter((q: any) => getCardBoxId(q) === mode).length;
  };

  const getButtonClass = (btnIdx: number) => {
    const isSelected = hasRated && selectedOption === btnIdx;
    const isAnySelected = hasRated && selectedOption !== null && selectedOption !== undefined;

    // Base classes for all buttons
    let classes = "group px-1.5 py-3 sm:px-2 md:px-4 md:py-4 rounded-2xl sm:rounded-3xl border shadow-sm active:scale-[0.97] transition-all flex flex-col items-center justify-center gap-1 flex-1 ";

    if (isSelected) {
      // Active style
      switch (btnIdx) {
        case 0:
          classes += "bg-rose-500 text-white border-rose-600 shadow-lg shadow-rose-200 scale-[1.03] z-10";
          break;
        case 1:
          classes += "bg-amber-500 text-white border-amber-600 shadow-lg shadow-amber-200 scale-[1.03] z-10";
          break;
        case 2:
          classes += "bg-indigo-500 text-white border-indigo-600 shadow-lg shadow-indigo-200 scale-[1.03] z-10 ring-2 ring-indigo-500/20";
          break;
        case 3:
          classes += "bg-emerald-500 text-white border-emerald-600 shadow-lg shadow-emerald-200 scale-[1.03] z-10";
          break;
      }
    } else {
      // Inactive or default styles
      if (isAnySelected) {
        classes += "opacity-60 ";
      }
      switch (btnIdx) {
        case 0:
          classes += "border-rose-100 bg-rose-50/50 hover:bg-rose-50 hover:border-rose-400 text-rose-500";
          break;
        case 1:
          classes += "border-amber-100 bg-amber-50/50 hover:bg-amber-50 hover:border-amber-400 text-amber-500";
          break;
        case 2:
          classes += "border-indigo-100 bg-indigo-50/50 hover:bg-indigo-50 hover:border-indigo-400 text-indigo-500 ring-2 ring-indigo-500/20";
          break;
        case 3:
          classes += "border-emerald-100 bg-emerald-50/50 hover:bg-emerald-50 hover:border-emerald-400 text-emerald-500";
          break;
      }
    }
    return classes;
  }
  const canEdit = user?.role === 'admin' || user?.id === 1 || session?.creator_id === user?.id || session?.is_collaborator


  useEffect(() => {
    setCurrentIndex(-1)
    setSession(null)
    setPracticeAnswers({})
    setSelectedOption(null)
    setShowFeedback(false)
    practiceCardCacheRef.current = {}
    fetchSession(mainTab, subMode || practiceSubMode)
  }, [id, subMode, subCol, subVal])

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
    timerRef.current = setInterval(() => {
      // In practice mode, stop when feedback is shown. 
      // In FSRS mode, stop only when user has actually rated the card.
      if (mainTab === 'practice') {
        if (showFeedback) return
      } else {
        if (hasRated) return
      }
      sessionStudyTimeRef.current += 1
      timeLeftRef.current += 1
    }, 1000)
    return () => clearInterval(timerRef.current)
  }, [showFeedback, hasRated, mainTab])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;

      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }

      const activeElement = document.activeElement;
      if (activeElement) {
        const tagName = activeElement.tagName.toLowerCase();
        if (tagName === 'input' || tagName === 'textarea' || activeElement.getAttribute('contenteditable') === 'true') {
          return;
        }
      }

      if (isSessionSummaryOpen || isQuitModalOpen || isEditModalOpen || isMapOpen || isStatsOpen) {
        return;
      }

      const key = e.key.toLowerCase();

      // Handle toggle images (key 'i')
      if (key === 'i') {
        e.preventDefault();
        setShowImages(showImages === 'none' ? 'always' : 'none');
        return;
      }

      // Practice Mode Hotkeys
      if (mainTab === 'practice') {
        if (['mcq', 'listening'].includes(baseMode)) {
          if (e.key === 'Enter' || key === 'n' || e.key === ' ') {
            if (Date.now() - lastAnswerSubmittedAtRef.current < 400) {
              e.preventDefault();
              return;
            }
            if (showFeedback) {
              e.preventDefault();
              handleNext();
            }
          } else if (!showFeedback && currentPracticeData?.choices) {
            const choicesCount = currentPracticeData.choices.length;
            const keyNum = parseInt(e.key);
            if (!isNaN(keyNum) && keyNum >= 1 && keyNum <= choicesCount) {
              e.preventDefault();
              handleMCQAnswer(keyNum - 1);
            }
          }
        } else if (baseMode === 'typing') {
          if (e.key === 'Enter' || key === 'n' || e.key === ' ') {
            if (Date.now() - lastAnswerSubmittedAtRef.current < 400) {
              e.preventDefault();
              return;
            }
            if (showFeedback) {
              e.preventDefault();
              handleNext();
            }
          }
        }
        return;
      }

      // 3. Handle card flip (Space)
      if (e.key === ' ') {
        e.preventDefault();
        const nextFlipped = !isFlipped;
        setIsFlipped(nextFlipped);
        setShowFeedback(nextFlipped);
      } 
      // Handle next card (Enter or N)
      else if (e.key === 'Enter' || key === 'n') {
        if (hasRated) {
          e.preventDefault();
          handleNext();
        }
      } 
      // Handle ratings (1, 2, 3, 4)
      else if (isFlipped) {
        if (key === '1') { e.preventDefault(); handleReviewRating(1); }
        else if (key === '2') { e.preventDefault(); handleReviewRating(2); }
        else if (key === '3') { e.preventDefault(); handleReviewRating(3); }
        else if (key === '4') { e.preventDefault(); handleReviewRating(4); }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    showFeedback,
    currentQuestion,
    isSessionSummaryOpen,
    isQuitModalOpen,
    isEditModalOpen,
    isMapOpen,
    currentIndex,
    sessionAnswers,
    activeMode,
    isFlipped,
    hasRated,
    mainTab,
    practiceSubMode,
    typingInput,
    showImages,
    setShowImages
  ])

  useEffect(() => {
    if (mainTab === 'practice' && baseMode === 'listening' && currentPracticeData) {
      const { question_key: qKey } = currentPracticeData;
      playCardAudio(qKey || 'front');
    }
  }, [currentIndex, mainTab, practiceSubMode, currentPracticeData])



  // Continuous Streaming Batch Queue for Practice Mode
  const prefetchNextPracticeBatch = useCallback(async () => {
    if (isFetchingNextBatchRef.current) return
    const p = paginationRef.current
    if (!p || !p.has_more) return

    isFetchingNextBatchRef.current = true
    try {
      const ctx = playBatchContextRef.current || {}
      const params = new URLSearchParams({
        mode: ctx.mode || practiceSubMode,
        limit: '30',
        offset: String(p.next_offset),
        order: ctx.order || (randomEnabled ? 'random' : 'sequential'),
        include_distractors: 'true',
      })
      if ((ctx.order || (randomEnabled ? 'random' : 'sequential')) === 'random') {
        params.set('seed', String(ctx.seed ?? practiceSeedRef.current))
      }
      if (ctx.scope && ctx.scope !== 'all') params.set('scope', ctx.scope)
      if (ctx.subCol && ctx.subVal !== null && ctx.subVal !== undefined) {
        params.set('sub_col', ctx.subCol)
        params.set('sub_val', ctx.subVal)
      }
      const res = await axios.get(`/api/v1/deck/${id}/play-data?${params.toString()}`)
      if (res.data?.questions && res.data.questions.length > 0) {
        const newQuestions = normalizePlayCards(res.data.questions)
        paginationRef.current = res.data.pagination

        const existingIds = new Set(sessionQuestionsRef.current.map((q: any) => q.id))
        const fresh = newQuestions.filter((q: any) => !existingIds.has(q.id))
        const combined = fresh.length > 0
          ? [...sessionQuestionsRef.current, ...fresh]
          : sessionQuestionsRef.current
        sessionQuestionsRef.current = combined

        setSession((prev: any) => {
          if (!prev) return prev
          const prevIds = new Set((prev.questions || []).map((q: any) => q.id))
          const prevFresh = newQuestions.filter((q: any) => !prevIds.has(q.id))
          const poolIds = new Set((prev.distractor_pool || []).map((q: any) => q.id))
          const freshPool = (res.data.distractor_pool || []).filter((dp: any) => !poolIds.has(dp.id))
          if (prevFresh.length === 0 && freshPool.length === 0) return prev
          return {
            ...prev,
            questions: [...(prev.questions || []), ...prevFresh],
            distractor_pool: [...(prev.distractor_pool || []), ...freshPool]
          }
        })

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
      } else {
        if (paginationRef.current) paginationRef.current.has_more = false
      }
    } catch (err) {
      console.warn('[PracticePlay] Failed to prefetch next practice batch:', err)
    } finally {
      isFetchingNextBatchRef.current = false
    }
  }, [id, practiceSubMode, randomEnabled])

  useEffect(() => {
    if (!session?.questions || !paginationRef.current?.has_more || isFetchingNextBatchRef.current) return
    const answeredCount = Object.keys(practiceAnswers).length
    const unansweredCount = Math.max(0, session.questions.length - answeredCount)
    const isNearEnd = currentIndex >= session.questions.length - 6

    if (isNearEnd || unansweredCount <= 8) {
      prefetchNextPracticeBatch()
    }
  }, [currentIndex, session?.questions?.length, practiceAnswers, prefetchNextPracticeBatch])

  // Gentle background completion after the first practice card is visible.
  useEffect(() => {
    if (!session?.questions?.length || !paginationRef.current?.has_more) return
    return scheduleIdlePrefetch(() => {
      if (paginationRef.current?.has_more && !isFetchingNextBatchRef.current) {
        prefetchNextPracticeBatch()
      }
    }, 1500)
  }, [session?.questions?.length, prefetchNextPracticeBatch])

  const fetchSession = async (activeTab = mainTab, subMode: string = practiceSubMode, targetScope?: string, forceRandom?: boolean) => {
    try {
      const modeParam = activeTab === 'practice' ? `?mode=${subMode}` : ''
      const isPractice = activeTab === 'practice'
      fetchRoadmapStatus()

      const isRoadmapTestMode = subMode === 'roadmap_test' || subMode === 'roadmap_mcq' || subMode === 'roadmap_typing' || (typeof subMode === 'string' && subMode.startsWith('roadmap_'))
      const isFolder = typeof id === 'string' && id.startsWith('folder_')
      const folderId = isFolder ? id.replace('folder_', '') : null
      let playDataUrl = isFolder
        ? `/api/v1/folder/${folderId}/play-data${modeParam}`
        : (isRoadmapTestMode ? `/api/v1/deck/${id}/roadmap-test-questions` : `/api/v1/deck/${id}/play-data${modeParam}`)

      const urlParams = new URLSearchParams(window.location.search)
      const urlScope = urlParams.get('scope') || urlParams.get('filter')
      let effectiveScope = targetScope !== undefined ? targetScope : cardScope
      if (urlScope && targetScope === undefined) {
        if (urlScope === 'review' || urlScope === 'due') effectiveScope = 'review'
        else if (urlScope === 'new') effectiveScope = 'new'
        else if (urlScope === 'learned') effectiveScope = 'learned'
        else if (urlScope === 'all') effectiveScope = 'all'
      }

      if (effectiveScope && effectiveScope !== 'all') {
        const delimiter = playDataUrl.includes('?') ? '&' : '?'
        playDataUrl += `${delimiter}scope=${encodeURIComponent(effectiveScope)}`
      }

      if (subCol && subVal !== null) {
        const delimiter = playDataUrl.includes('?') ? '&' : '?'
        playDataUrl += `${delimiter}sub_col=${encodeURIComponent(subCol)}&sub_val=${encodeURIComponent(subVal)}`
      }

      const urlOrder = urlParams.get('order')
      const urlRandom = urlParams.get('random')
      let initialRandomCheck = forceRandom
      if (initialRandomCheck === undefined) {
        if (urlOrder === 'random' || urlRandom === 'true' || urlRandom === '1') {
          initialRandomCheck = true
        } else if (urlOrder === 'sequential' || urlRandom === 'false' || urlRandom === '0') {
          initialRandomCheck = false
        } else if (randomEnabled) {
          initialRandomCheck = true
        }
      }

      const batchOrder = (initialRandomCheck ?? randomEnabled) ? 'random' : 'sequential'
      const orderParam = batchOrder === 'random'
        ? `&order=random&seed=${practiceSeedRef.current}`
        : '&order=sequential'
      playBatchContextRef.current = {
        mode: subMode,
        scope: effectiveScope,
        subCol,
        subVal,
        order: batchOrder,
        seed: practiceSeedRef.current,
      }

      if (!isFolder && !isRoadmapTestMode && id !== 'quick') {
        const delimiter = playDataUrl.includes('?') ? '&' : '?'
        playDataUrl += `${delimiter}limit=30&offset=0${orderParam}${isPractice ? '&include_distractors=true' : ''}`
      }

      let currentProgress = 5
      setLoadingProgress(5)
      setLoadingStatus('Connecting to server...')

      let knownTotalBytes = 0
      let knownTotalCards = 0

      const canReadPracticeCache = isPractice && !isFolder && !isRoadmapTestMode && id !== 'quick' && (!effectiveScope || effectiveScope === 'all') && Boolean(id);
      const canWriteFullPracticeCache = canReadPracticeCache && !subCol;
      const practiceCacheKey = `v1:deck:${id}:practice`;

      let results: any[] = [];
      let servedFromCache = false;
      if (canReadPracticeCache) {
        const cached = await getCachedDeck(practiceCacheKey);
        if (cached && cached.content_version && Array.isArray(cached.data?.questions) && cached.data.questions.length > 0) {
          try {
            setLoadingProgress(40);
            setLoadingStatus('Syncing practice progress...');
            const [stateRes, settingsRes] = await Promise.all([
              axios.get(`/api/v1/deck/${id}/play-state`),
              axios.get(`/api/v1/deck/${id}/practice-settings`).catch(e => {
                console.error("Failed to load practice settings", e)
                return { data: null }
              })
            ]);
            if (stateRes.data?.content_version && stateRes.data.content_version === cached.content_version) {
              let mergedQuestions = mergePlayStateIntoCards(cached.data.questions, stateRes.data.mastery_map || {});
              if (subCol && subVal !== null) {
                mergedQuestions = filterCardsBySubLesson(mergedQuestions, subCol, subVal);
              }
              results = [
                {
                  data: {
                    ...cached.data,
                    ...stateRes.data,
                    questions: mergedQuestions,
                  }
                },
                settingsRes,
                { data: [] },
                { data: null }
              ];
              servedFromCache = true;
            }
          } catch {
            // Fall back to full /play-data fetch if /play-state fails
          }
        }
      }

      if (!servedFromCache) {
        try {
          const fetchPromises: Promise<any>[] = [
            axios.get(playDataUrl, {
              onDownloadProgress: (progressEvent) => {
                const xhr = progressEvent.event?.target
                if (!knownTotalBytes && xhr && typeof xhr.getResponseHeader === 'function') {
                  const headerBytes = xhr.getResponseHeader('x-total-bytes') || xhr.getResponseHeader('content-length')
                  if (headerBytes) knownTotalBytes = parseInt(headerBytes, 10)
                  const headerCards = xhr.getResponseHeader('x-total-cards')
                  if (headerCards) knownTotalCards = parseInt(headerCards, 10)
                }

                const effectiveTotal = progressEvent.total || knownTotalBytes

                if (effectiveTotal > 0) {
                  const pct = Math.min(99, Math.max(5, Math.round((progressEvent.loaded * 100) / effectiveTotal)))
                  currentProgress = pct
                  setLoadingProgress(pct)
                  const mbLoaded = (progressEvent.loaded / (1024 * 1024)).toFixed(1)
                  const mbTotal = (effectiveTotal / (1024 * 1024)).toFixed(1)
                  if (knownTotalCards > 0) {
                    const cardsLoaded = Math.min(knownTotalCards, Math.round((progressEvent.loaded / effectiveTotal) * knownTotalCards))
                    setLoadingStatus(`Loading cards: ${cardsLoaded.toLocaleString()} / ${knownTotalCards.toLocaleString()} (${pct}%)...`)
                  } else {
                    setLoadingStatus(`Downloading deck: ${mbLoaded} / ${mbTotal} MB (${pct}%)...`)
                  }
                } else {
                  const mbLoaded = (progressEvent.loaded / (1024 * 1024)).toFixed(1)
                  const estPct = Math.min(95, Math.max(8, Math.round((progressEvent.loaded / (12 * 1024 * 1024)) * 100)))
                  currentProgress = estPct
                  setLoadingProgress(estPct)
                  setLoadingStatus(`Downloading cards (${mbLoaded} MB)...`)
                }
              }
            })
          ]

          if (isPractice) {
            fetchPromises.push(
              isFolder
                ? Promise.resolve({ data: null })
                : axios.get(`/api/v1/deck/${id}/practice-settings`).catch(e => {
                    console.error("Failed to load practice settings", e)
                    return { data: null }
                  })
            )
            fetchPromises.push(Promise.resolve({ data: [] }))
            fetchPromises.push(Promise.resolve({ data: null }))
          }

          results = await Promise.all(fetchPromises)
        } finally {
          // Real progress tracking — no fake timer to clear
        }
      }

      setLoadingProgress(100)
      setLoadingStatus('Ready! Launching practice session...')
      const quizRes = results[0]

      fullDeckCacheMetaRef.current = (!servedFromCache && canWriteFullPracticeCache && quizRes?.data?.content_version)
        ? {
            key: practiceCacheKey,
            deck_id: String(id),
            content_version: quizRes.data.content_version,
            data: { ...quizRes.data },
          }
        : null
      if (!servedFromCache && canWriteFullPracticeCache && quizRes?.data?.content_version && Array.isArray(quizRes.data?.questions) && quizRes.data.questions.length > 0 && !quizRes.data?.pagination?.has_more) {
        setCachedDeck({
          key: practiceCacheKey,
          deck_id: String(id),
          content_version: quizRes.data.content_version,
          cached_at: Date.now(),
          data: {
            ...quizRes.data,
            questions: quizRes.data.questions || [],
          }
        });
      }

      const effectiveStudy = quizRes.data.effective_study_settings || quizRes.data.user_settings || {}
      const creatorStudyDefs = quizRes.data.creator_study_defaults || quizRes.data.study_defaults || {}
      const userStudyOverrides = quizRes.data.user_study_settings || quizRes.data.user_settings || {}
      const isCustom = quizRes.data.is_study_customized
      const origin = quizRes.data.setting_origin
      syncStudySettings(
        effectiveStudy,
        creatorStudyDefs,
        userStudyOverrides,
        isCustom,
        origin
      )

      // Resolve true effectiveRandom after settings are fetched from server
      const isEffectiveRandom = (forceRandom !== undefined)
        ? forceRandom
        : (urlOrder === 'random' || urlRandom === 'true' || urlRandom === '1'
            ? true
            : (urlOrder === 'sequential' || urlRandom === 'false' || urlRandom === '0'
                ? false
                : Boolean(effectiveStudy.random_enabled ?? userStudyOverrides.random_enabled ?? randomEnabled)))

      if (isEffectiveRandom && !randomEnabled) {
        setRandomEnabled(true)
      } else if (!isEffectiveRandom && randomEnabled && (urlOrder === 'sequential' || urlRandom === 'false' || urlRandom === '0')) {
        setRandomEnabled(false)
      }

      let questions = normalizePlayCards(quizRes.data.questions || [])
      // Partial batches already use the server's stable random seed/order;
      // shuffling only the first batch would break batch continuity.
      if (isEffectiveRandom && !quizRes.data.pagination?.has_more && questions.length > 1) {
        // True Fisher-Yates shuffle on client so entire deck is randomized
        questions = [...questions]
        for (let i = questions.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [questions[i], questions[j]] = [questions[j], questions[i]];
        }
        // Strict guarantee: questions[0] is NEVER Card #1
        if (questions[0]?.original_index === 1 && questions.length > 1) {
          const swapIdx = Math.floor(Math.random() * (questions.length - 1)) + 1;
          [questions[0], questions[swapIdx]] = [questions[swapIdx], questions[0]];
        }
      }

      paginationRef.current = quizRes.data.pagination || null
      setSession({ ...quizRes.data, questions })
      if (forceRandom !== undefined) {
        setRandomEnabled(forceRandom);
      }

      const hasLearned = questions.some((q: any) => (q.stats?.total || 0) > 0);
      if (activeTab === 'practice' && practiceRange === 'learned' && !hasLearned) {
        setPracticeRange('all');
      }

      if (isPractice) {
        const settingsRes = results[1]
        if (settingsRes?.data) {
          setAvailableColumns(settingsRes.data.available_columns || [])
          const userSettings = settingsRes.data.user_settings
          const creatorSettings = settingsRes.data.creator_settings
          const parsed = mergeModeSettings(creatorSettings, userSettings)
          if (parsed) {
            setModeSettings(parsed)
            if (!isRoadmapTestMode && (!parsed.mcq?.active_pairs || parsed.mcq.active_pairs.length === 0)) {
              setPracticeNeedsSetup(true)
              if ((subMode as string) !== 'setting') {
                navigate(`/practice/${id}/setting`, { replace: true })
              }
              return
            }
            const currentModeSettings = parsed[subMode] || parsed.mcq || { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 }
            setSetupPairs(currentModeSettings.active_pairs || [{ q: 'front', a: 'back' }])
            setSetupNumChoices(currentModeSettings.num_choices || 4)
          }
        }
      }

      setPromptInput(quizRes.data.ai_prompt || '')
      setInitialTotalXP(quizRes.data.user_total_xp || 0)
      setInitialTodayXP(quizRes.data.user_today_xp || 0)
      setInitialTodayTime(quizRes.data.user_today_time || 0)
      setInitialAllTimeTime(quizRes.data.user_all_time_time || 0)
      setPracticeNeedsSetup(!!quizRes.data.practice_needs_setup)
      setPracticeDisabled(!!quizRes.data.practice_disabled)

      if (isPractice) {
        if (isRoadmapTestMode) {
          let restoredIdx = (quizRes.data.current_index !== undefined && quizRes.data.current_index >= 0) ? quizRes.data.current_index : 0;
          let parsedAns: Record<number, number> = {};
          let totalAnswered = quizRes.data.practiceTotalAnswered || 0;
          let correctCount = quizRes.data.practiceCorrectCount || 0;
          
          if (quizRes.data.sessionXP !== undefined) {
             setSessionXP(quizRes.data.sessionXP);
          }
          if (quizRes.data.streak !== undefined) {
             setStreak(quizRes.data.streak);
          }

          if (quizRes.data.saved_answers) {
            Object.entries(quizRes.data.saved_answers).forEach(([k, v]) => {
              const qIdx = Number(k);
              const chosenOptId = Number(v);
              parsedAns[qIdx] = chosenOptId;
              
              if (quizRes.data.practiceTotalAnswered === undefined) {
                totalAnswered += 1;
                const q = questions[qIdx];
                if (q && q.options) {
                  const chosenOpt = q.options.find((o: any) => o.id === chosenOptId);
                  if (chosenOpt && chosenOpt.is_correct) {
                    correctCount += 1;
                  }
                } else if (chosenOptId === 3) {
                  correctCount += 1;
                }
              }
            });
          }

          setCurrentIndex(restoredIdx);
          setPracticeAnswers(parsedAns);
          setPracticeTotalAnswered(totalAnswered);
          setPracticeCorrectCount(correctCount);
        } else if (currentIndex < 0) {
          const allIndices = questions.map((q: any, i: number) => q.is_ignored ? -1 : i).filter((i: number) => i !== -1);
          const learnedIndices = questions.map((q: any, i: number) => (!q.is_ignored && (q.stats?.total || 0) > 0) ? i : -1).filter((i: number) => i !== -1);
          const activeIndices = (practiceRange === 'learned' && learnedIndices.length > 0) ? learnedIndices : allIndices;
          let initialIdx = activeIndices.length > 0 ? activeIndices[0] : 0;
          if (isEffectiveRandom && activeIndices.length > 1) {
            const nonFirst = activeIndices.filter((idx: number) => idx !== 0 && questions[idx]?.original_index !== 1);
            initialIdx = nonFirst.length > 0
              ? nonFirst[Math.floor(Math.random() * nonFirst.length)]
              : activeIndices[Math.floor(Math.random() * activeIndices.length)];
          }
          if (isEffectiveRandom && questions[initialIdx]?.original_index === 1 && activeIndices.length > 1) {
            const alternate = activeIndices.find((idx: number) => questions[idx]?.original_index !== 1);
            if (alternate !== undefined) initialIdx = alternate;
          }
          setCurrentIndex(initialIdx);
          setLoadingProgress(100);
          setLoadingStatus('Ready!');
        }
      } else {
        // FSRS mode: apply goals + session
        const goalsRes = results[1]
        const sessionRes = results[2]

        const activeGoalData = goalsRes?.data?.find((g: any) => g.quiz_id === Number(id))
        if (activeGoalData) {
          setActiveGoal(activeGoalData)
        }

        if (sessionRes?.data) {
          const restoredAnswers = sessionRes.data.state?.sessionAnswers || {}
          setSessionAnswers(restoredAnswers)
          const restoredPractice = sessionRes.data.state?.practiceAnswers || {}
          setPracticeAnswers(restoredPractice)

          if (sessionRes.data.state?.practiceTotalAnswered !== undefined) {
            setPracticeTotalAnswered(sessionRes.data.state.practiceTotalAnswered)
          }
          if (sessionRes.data.state?.practiceCorrectCount !== undefined) {
            setPracticeCorrectCount(sessionRes.data.state.practiceCorrectCount)
          }

          let curIdx = sessionRes.data.current_index || 0

          // Adjust initial index based on smart learning mode if we are starting a fresh/unanswered question
          if (restoredAnswers[curIdx] === undefined) {
            const savedMode = userSettings.quiz_learning_mode || 'fsrs'
            if (savedMode !== 'sequential') {
              let modeIdx = -1
              if (savedMode === 'fsrs') {
                const now = new Date()
                const scoredQuestions = questions.map((q: any, idx: number) => {
                  const isCurrentlyUnlocked = (() => {
                    if (!q.fsrs || !q.fsrs.due) return true;
                    return parseUTCDate(q.fsrs.due).getTime() - 30000 <= now.getTime();
                  })()
                  const hasAnswered = restoredAnswers[idx] !== undefined && !isCurrentlyUnlocked
                  if (hasAnswered) return { idx, score: -1000 }

                  const fsrs = q.fsrs
                  if (!fsrs || fsrs.state === 0 || fsrs.state === undefined || 
                      fsrs.stability === null || fsrs.stability === undefined || !fsrs.due) {
                    return { idx, score: 2 } // Priority 2: New Card
                  }

                  const dueDate = parseUTCDate(fsrs.due)
                  const isDue = dueDate <= now
                  const isLearning = fsrs.state === 1 || fsrs.state === 3

                  if (isDue || isLearning) {
                    return { idx, score: 3 + 1 / (1 + (fsrs.stability || 0)) } // Priority 3: Due/Learning reviews (lowest stability first)
                  } else {
                    return { idx, score: -1000 } // Not due yet = exclude completely
                  }
                })

                scoredQuestions.sort((a: any, b: any) => b.score - a.score)
                const best = scoredQuestions[0]
                if (best && best.score > -1000) {
                  modeIdx = best.idx
                }
              } else if (savedMode === 'unseen') {
                modeIdx = questions.findIndex((q: any, i: number) => (q.stats?.total || 0) === 0 && restoredAnswers[i] === undefined)
              } else if (savedMode === 'review') {
                modeIdx = questions.findIndex((q: any, i: number) => ((q.stats?.total || 0) - (q.stats?.correct || 0)) > 0 && restoredAnswers[i] === undefined)
              } else if (savedMode === 'hardest') {
                let minRatio = Infinity
                let maxWrongs = -1
                for (let i = 0; i < questions.length; i++) {
                  if (restoredAnswers[i] !== undefined) continue
                  const q = questions[i]
                  const t = q.stats?.total || 0
                  const c = q.stats?.correct || 0
                  const wrongs = t - c
                  if (t > 0) {
                    const ratio = c / t
                    if (ratio < minRatio) {
                      minRatio = ratio
                      maxWrongs = wrongs
                      modeIdx = i
                    } else if (ratio === minRatio && wrongs > maxWrongs) {
                      maxWrongs = wrongs
                      modeIdx = i
                    }
                  }
                }
              } else if (savedMode === 'random') {
                const pool = questions.map((_: any, i: number) => i).filter((i: number) => restoredAnswers[i] === undefined)
                if (pool.length > 0) {
                  const nonFirst = pool.filter((idx: number) => idx !== 0 && questions[idx]?.original_index !== 1);
                  modeIdx = nonFirst.length > 0
                    ? nonFirst[Math.floor(Math.random() * nonFirst.length)]
                    : pool[Math.floor(Math.random() * pool.length)];
                }
              }

              if (modeIdx !== -1) {
                curIdx = modeIdx
              }
            }
          }

          setCurrentIndex(curIdx)

          if (typeof restoredAnswers[curIdx] === 'number') {
            setSelectedOption(restoredAnswers[curIdx] as number);
            setShowFeedback(true);
          } else {
            setSelectedOption(null);
            setShowFeedback(false);
          }

          if (sessionRes.data.state?.sessionXP) {
            const todayStr = new Date().toISOString().slice(0, 10)
            const sessionDate = sessionRes.data.state?.session_date
            if (sessionDate === todayStr) {
              setSessionXP(sessionRes.data.state.sessionXP)
            }
          }
          if (sessionRes.data.state?.streak) {
            setStreak(sessionRes.data.state.streak)
          }
        }
      }
    } catch (e: any) {
      if (e?.response?.data?.error === 'stage_1_not_done') {
        toast.info(e.response.data.message || "You have not completed Step 1: Learn New Words yet!");
        navigate(`/decks/${id}?tab=roadmap`);
        return;
      }
      navigate('/')
    }
  }

  const fetchPracticeSettings = async () => {
    try {
      const res = await axios.get(`/api/v1/deck/${id}/practice-settings`)
      setAvailableColumns(res.data.available_columns || [])

      const userSettings = res.data.user_settings
      const creatorSettings = res.data.creator_settings

      const parsed = mergeModeSettings(creatorSettings, userSettings)
      if (parsed) {
        setModeSettings(parsed)
        const currentModeSettings = parsed[practiceSubMode] || parsed.mcq || { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 }
        setSetupPairs(currentModeSettings.active_pairs || [{ q: 'front', a: 'back' }])
        setSetupNumChoices(currentModeSettings.num_choices || 4)
      } else {
        const fallback = {
          mcq: { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 },
          typing: { active_pairs: [{ q: 'front', a: 'back' }] },
          listening: { active_pairs: [{ q: 'front', a: 'back' }], num_choices: 4 }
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
      practiceCardCacheRef.current = {}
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
      practiceCardCacheRef.current = {}
      await fetchPracticeSettings()
      await fetchSession()
      if (subMode === 'setting') {
        navigate(`/practice/${id}/${practiceSubMode}`)
      }
    } catch (e) {
      toast.error("Failed to restore practice settings.")
    }
  }

  const fetchNote = async () => {
    if (!currentQuestion) return
    try {
      const res = await axios.get(`/api/v1/deck/question/${currentQuestion.id}/note`)
      setPersonalNote(res.data.content || '')
    } catch (e) { }
  }

  const saveNote = async () => {
    if (!currentQuestion) return
    try {
      await axios.post(`/api/v1/deck/question/${currentQuestion.id}/note`, {
        content: personalNote
      })
    } catch (e) {
      toast.error("Failed to save note.")
    }
  }

  const saveSession = async (
    newAnswers: Record<number, any>,
    newIndex: number,
    currentXP: number = sessionXP,
    currentStreak: number = streak,
    newTotalAnswered: number = practiceTotalAnswered,
    newCorrectCount: number = practiceCorrectCount
  ) => {
    // Dynamic realtime queue: answers are persisted directly via /record_answer or /save-rating
  }

  const handleReviewRating = async (rating: number) => {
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

    if (correct) {
      if (sfxEnabled) playCorrectSound()
      triggerCelebrationSparkles({ isBonus: streak >= 5, intensity: streak >= 5 ? 'normal' : 'light' })
      if (alreadyRated) setBadgeMessage("Correct! 🎯")
    } else {
      if (sfxEnabled) playIncorrectSound()
      if (alreadyRated) setBadgeMessage("Keep going! 💪")
    }
    
    if (alreadyRated) {
      setBadgeVisible(true)
      setTimeout(() => setBadgeVisible(false), 2000)
    }

    if (!alreadyRated) {
      const isFirstEver = prevTotal === 0
      const prevRatio = prevTotal > 0 ? prevCorrect / prevTotal : 0
      const usuallyCorrect = prevRatio >= 0.7 && prevTotal >= 2

      if (correct) {
        updatedStreak = streak + 1
        setStreak(updatedStreak)
        let baseXP = 0;
        if (rating === 4) baseXP = 7;
        else if (rating === 3) baseXP = 6;
        else if (rating === 2) baseXP = 5;
        
        let bonusXP = 0;
        if (isFirstEver) bonusXP += 10;
        if (updatedStreak >= 5) bonusXP += 1;
        
        const xpGained = baseXP + bonusXP;
        
        updatedXP = sessionXP + xpGained
        setSessionXP(updatedXP)
        addXp(xpGained)

        // Context-aware success messages
        let msg = ''
        if (isFirstEver) msg = `First Blood! 🎯 +${xpGained} XP`
        else if (updatedStreak >= 10) msg = `UNSTOPPABLE! 🔥 ${updatedStreak}-streak!`
        else if (updatedStreak >= 5) msg = `On Fire! 🔥 ${updatedStreak}-streak bonus!`
        else if (prevRatio < 0.5 && prevTotal >= 2) msg = `Redemption! 📈 You improved!`
        else if (prevRatio >= 0.9 && prevTotal >= 3) msg = `Consistent! ⭐ You always nail this`
        else msg = [`Brilliant! 🚀`, `Perfect! 🎯`, `Nailed it! ✨`, `Excellent! 🌈`][Math.floor(Math.random() * 4)]
        setBadgeMessage(msg)

        // XP float animation
        setXpFloat({ visible: true, amount: xpGained })
        setTimeout(() => setXpFloat({ visible: false, amount: 0 }), 1500)

        setAnswerContext({ wasCorrect: true, prevTotal, prevCorrect, timeTaken, avgTime, newStreak: updatedStreak, xpGained })
      } else {
        updatedStreak = 0
        setStreak(0)
        const xpGained = 1
        updatedXP = sessionXP + xpGained
        setSessionXP(updatedXP)
        addXp(xpGained)
        
        setXpFloat({ visible: true, amount: xpGained })
        setTimeout(() => setXpFloat({ visible: false, amount: 0 }), 1500)

        // Context-aware failure messages
        let msg = ''
        if (isFirstEver) msg = `First try! No worries 💪`
        else if (usuallyCorrect) msg = `Slip! You usually nail this 😅`
        else if (prevRatio === 0 && prevTotal >= 2) msg = `Keep at it! 📚 It'll click soon`
        else msg = [`Nice try! 💪`, `Learning mode! 📚`, `Almost! 🍀`, `Keep going! 🌻`][Math.floor(Math.random() * 4)]
        setBadgeMessage(msg)

        setAnswerContext({ wasCorrect: false, prevTotal, prevCorrect, timeTaken, avgTime, newStreak: 0, xpGained })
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
          if (m === 100) {
            if (isRoadmapTestMode) {
              // Submit roadmap test to backend
              const testAnswers = session?.questions.map((q: any, i: number) => {
                const ansVal = practiceAnswers[i] !== undefined ? practiceAnswers[i] : sessionAnswers[i];
                let isCorrect = false;
                if (q.options && q.options.length > 0) {
                  const selectedOptIdx = typeof ansVal === 'number' ? ansVal : 0;
                  isCorrect = Boolean(q.options[selectedOptIdx]?.is_correct);
                } else if (q.practice?.correct_index !== undefined && q.practice.correct_index !== null) {
                  isCorrect = Number(ansVal) === Number(q.practice.correct_index);
                } else {
                  isCorrect = ansVal === 3 || ansVal === 1 || Boolean(ansVal);
                }
                return {
                  card_id: q.id,
                  is_correct: isCorrect,
                  user_response: String(ansVal ?? ""),
                  active_time: 2.0
                };
              }) || [];

              setIsSubmittingRoadmapTest(true);
              axios.post(`/api/v1/deck/${id}/roadmap-test-submit`, { 
                mode: subMode,
                answers: testAnswers,
                time_spent_seconds: sessionStudyTimeRef.current
              })
                .then(res => {
                  setRoadmapTestResult(res.data);
                  setRoadmapSubmitResult(res.data);
                  setIsRoadmapTestFinished(true);
                  setIsSessionSummaryOpen(true);
                  refetchRoadmap();
                })
                .catch(err => {
                  console.error("Failed to submit roadmap test:", err);
                  setIsRoadmapTestFinished(true);
                  setIsSessionSummaryOpen(true);
                })
                .finally(() => setIsSubmittingRoadmapTest(false));
            } else {
              setTimeout(() => setIsSessionSummaryOpen(true), 800);
            }
          }
        }
      })

      // Immediately update local stats for real-time UI reflection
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
        if (rating === 1) localDue.setMinutes(localDue.getMinutes() + 1)   // Again: ~1m
        else if (rating === 2) localDue.setMinutes(localDue.getMinutes() + 5) // Hard: ~5m
        else if (rating === 3) localDue.setMinutes(localDue.getMinutes() + 10) // Good: ~10m
        else localDue.setDate(localDue.getDate() + 4) // Easy: ~4d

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
        return newSession
      })
    }

    saveSession(newAnswers, currentIndex, updatedXP, updatedStreak)

    try {
      const res = await axios.post('/api/v1/deck/record_answer', {
        question_id: currentQuestion.id,
        is_correct: correct,
        is_practice: true,
        practice_mode: practiceSubMode || 'mcq',
        rating: rating,
        time_spent: timeTaken,
        local_date: new Date().toISOString().slice(0, 10)
      })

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
                last_reviewed: masteryUpdate.last_reviewed !== undefined ? masteryUpdate.last_reviewed : updatedQuestions[currentIndex].fsrs?.last_reviewed,
              }
            }
          }
          return {
            ...prevSession,
            questions: updatedQuestions
          }
        })

        if (masteryUpdate.level_up) {
          confetti({ zIndex: 9999,
            particleCount: 50,
            angle: 90,
            spread: 45,
            origin: { y: 0.5 },
            colors: ['#34D399', '#10B981', '#FBBF24']
          })

          setActiveMasteryUpgrade({
            old_level: masteryUpdate.old_level,
            new_level: masteryUpdate.new_level,
            question_id: currentQuestion.id
          })

          setTimeout(() => {
            setActiveMasteryUpgrade(null)
          }, 3000)
        }
      }



      const goalUpdate = res.data.goal_update
      if (goalUpdate) {
        setGoalToast({
          visible: !goalUpdate.just_completed,
          message: goalUpdate.motivational_message,
          isTargetMet: goalUpdate.is_target_met,
          justCompleted: goalUpdate.just_completed,
          streakCount: goalUpdate.streak_count,
          doneToday: goalUpdate.done_today,
          dailyTarget: goalUpdate.daily_target,
          bonusXP: goalUpdate.bonus_xp
        })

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

        if (goalUpdate.is_target_met) {
          if (correct && goalUpdate.done_today > goalUpdate.daily_target) {
            triggerCelebrationSparkles({ isBonus: true, intensity: 'normal' })
          } else {
            triggerCelebrationSparkles({ isBonus: false, intensity: 'light' })
          }
        }
      }
    } catch (e) {
      console.error("Failed to record answer")
    }
  }

  const handleAnswer = async (optIdx: number) => {
    if (!currentQuestion) return
    const isCorrect = currentQuestion.options[optIdx].is_correct
    const rating = isCorrect ? 3 : 1
    await handleReviewRating(rating)
  }

  const handleMCQAnswer = async (choiceIdx: number) => {
    if (showFeedback || !currentQuestion || !currentPracticeData) return;
    lastAnswerSubmittedAtRef.current = Date.now();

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

    const totalQ = session?.questions?.length || 50;
    const isRoadmapMode = subMode === 'roadmap_test' || subMode === 'roadmap_mcq' || subMode === 'roadmap_typing' || (typeof subMode === 'string' && subMode.startsWith('roadmap_'));
    if (isRoadmapMode) {
      const answeredKeysCount = Object.keys(newAnswers).length;
      axios.post(`/api/v1/deck/${id}/roadmap-test-save-progress`, {
        current_index: currentIndex,
        practiceAnswers: newAnswers,
        practiceTotalAnswered: updatedTotalAnswered,
        practiceCorrectCount: updatedCorrectCount,
        sessionXP: sessionXP,
        streak: streak
      }).catch(() => {});

      if (answeredKeysCount >= totalQ) {
        setTimeout(() => {
          handleNext(newAnswers);
        }, 1200);
      }
    }

    let updatedXP = sessionXP;
    let updatedStreak = streak;
    
    const prevTotal = currentQuestion.stats?.total || 0;
    const isFirstEver = prevTotal === 0;
    
    if (isCorrect) {
      if (sfxEnabled) playCorrectSound();
      updatedStreak = streak + 1;
      setStreak(updatedStreak);

      triggerCelebrationSparkles({ intensity: 'light' });
      setBadgeMessage("Correct! 🎯");
    } else {
      if (sfxEnabled) playIncorrectSound();
      updatedStreak = 0;
      setStreak(0);
      setBadgeMessage("Incorrect! 😅");
    }

    setBadgeVisible(true);
    setTimeout(() => setBadgeVisible(false), 2000);

    saveSession(newAnswers, currentIndex, updatedXP, updatedStreak, updatedTotalAnswered, updatedCorrectCount);

    try {
      const res = await axios.post('/api/v1/deck/record_answer', {
        question_id: currentQuestion.id,
        is_correct: isCorrect,
        is_practice: true,
        practice_mode: practiceSubMode,
        rating: isCorrect ? 3 : 1,
        time_spent: timeLeftRef.current,
        local_date: new Date().toISOString().slice(0, 10),
        session_streak: updatedStreak,
        is_first_ever: isFirstEver
      });
      
      if (currentQuestion) {
        const prevStats = currentQuestion.stats || { total: 0, correct: 0, avg_time: 0 }
        const modeKey = practiceSubMode === 'typing' ? 'typing_count' : (practiceSubMode === 'listening' ? 'listening_count' : 'mcq_count')
        currentQuestion.stats = {
          ...prevStats,
          total: (prevStats.total || 0) + 1,
          encounter_count: ((prevStats.encounter_count ?? prevStats.total) || 0) + 1,
          correct: isCorrect ? (prevStats.correct || 0) + 1 : (prevStats.correct || 0),
          [modeKey]: (((prevStats as any)[modeKey]) || 0) + 1
        }
      }

      const xpGained = res.data.xp_gained || 0;
      if (xpGained > 0) {
        setSessionXP(prev => prev + xpGained);
        addXp(xpGained);
        setXpFloat({ visible: true, amount: xpGained });
        setTimeout(() => setXpFloat({ visible: false, amount: 0 }), 1500);
      }
      
      // Update Goal Toast if returned from backend
      const goalUpdate = res.data.goal_update
      if (goalUpdate) {
        setGoalToast({
          visible: !goalUpdate.just_completed,
          message: goalUpdate.motivational_message,
          isTargetMet: goalUpdate.is_target_met,
          justCompleted: goalUpdate.just_completed,
          streakCount: goalUpdate.streak_count,
          doneToday: goalUpdate.done_today,
          dailyTarget: goalUpdate.daily_target,
          bonusXP: goalUpdate.bonus_xp
        })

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

        setTimeout(() => setGoalToast(null), 4000);
      }

    } catch (e) {
      console.error("Failed to record answer", e);
    }
    speakPracticeQuestionAndAnswer();
  };

  const handleIgnoreQuestion = async () => {
    if (!currentQuestion) return;
    try {
      const newIgnoreState = !currentQuestion.is_ignored;
      
      // Optimitically update local state
      const updatedQuestions = [...session.questions];
      updatedQuestions[currentIndex] = {
        ...currentQuestion,
        is_ignored: newIgnoreState
      };
      setSession({ ...session, questions: updatedQuestions });
      
      await axios.post(`/api/v1/deck/question/${currentQuestion.id}/ignore`, {
        is_ignored: newIgnoreState
      });
      
      // Auto-skip to next card if ignored during practice/learning
      if (newIgnoreState) {
        handleNext();
      }
    } catch (e) {
      console.error("Failed to ignore question", e);
      // Revert on failure
      const revertedQuestions = [...session.questions];
      revertedQuestions[currentIndex] = {
        ...currentQuestion,
        is_ignored: !currentQuestion.is_ignored
      };
      setSession({ ...session, questions: revertedQuestions });
    }
  };

  const handleTypingAnswer = async (forceGiveUp: boolean = false, earnedPoints?: number) => {
    if (showFeedback || !currentQuestion || !currentPracticeData) return;
    lastAnswerSubmittedAtRef.current = Date.now();

    const normalizeAnswer = (str: string) => {
      return str
        .replace(/<[^<]+?>/g, '')
        .trim()
        .toLowerCase()
        .replace(/[\u3000]/g, ' ')
        .replace(/[〜~]/g, '')
        .replace(/[ōóòỏõọ]/g, 'o')
        .replace(/[ūúùủũụ]/g, 'u')
        .replace(/[āáàảãạ]/g, 'a')
        .replace(/[ēéèẻẽẹ]/g, 'e')
        .replace(/[īíìỉĩị]/g, 'i')
        .trim();
    };

    const cleanInput = normalizeAnswer(typingInput);
    const rawAnswers: string[] = (currentPracticeData.acceptable_answers && currentPracticeData.acceptable_answers.length > 0)
      ? currentPracticeData.acceptable_answers
      : [currentPracticeData.correct_answer || ''];

    const acceptableAnswers: string[] = [];
    rawAnswers.forEach(ans => {
      if (!ans) return;
      if (ans.includes('|')) {
        ans.split('|').forEach(p => {
          const c = p.trim();
          if (c && !acceptableAnswers.includes(c)) acceptableAnswers.push(c);
        });
      } else if (ans.trim() && !acceptableAnswers.includes(ans.trim())) {
        acceptableAnswers.push(ans.trim());
      }
    });

    const isCorrect = forceGiveUp ? false : acceptableAnswers.some((ans: string) => {
      if (!ans) return false;
      const cleanTarget = normalizeAnswer(ans);
      return cleanInput === cleanTarget || cleanInput.replace(/\s+/g, '') === cleanTarget.replace(/\s+/g, '');
    });

    const pointsToAward = isCorrect ? (earnedPoints !== undefined ? earnedPoints : typingPointsRef.current) : 0;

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
      updatedStreak = streak + 1;
      setStreak(updatedStreak);

      triggerCelebrationSparkles({ intensity: 'light' });
      setBadgeMessage(`Excellent! +${pointsToAward} PTS ⌨️`);
    } else {
      if (sfxEnabled) playIncorrectSound();
      updatedStreak = 0;
      setStreak(0);
      setBadgeMessage("Almost there! 💪");
    }

    setBadgeVisible(true);
    setTimeout(() => setBadgeVisible(false), 2000);

    saveSession(newAnswers, currentIndex, updatedXP, updatedStreak, updatedTotalAnswered, updatedCorrectCount);

    const totalQ = session?.questions?.length || 50;
    const isRoadmapMode = subMode === 'roadmap_test' || subMode === 'roadmap_mcq' || subMode === 'roadmap_typing' || (typeof subMode === 'string' && subMode.startsWith('roadmap_'));
    if (isRoadmapMode) {
      const answeredKeysCount = Object.keys(newAnswers).length;
      axios.post(`/api/v1/deck/${id}/roadmap-test-save-progress`, {
        current_index: currentIndex,
        practiceAnswers: newAnswers,
        practiceTotalAnswered: updatedTotalAnswered,
        practiceCorrectCount: updatedCorrectCount,
        sessionXP: sessionXP,
        streak: streak
      }).catch(() => {});

      if (answeredKeysCount >= totalQ) {
        setTimeout(() => {
          handleNext(newAnswers);
        }, 1200);
      }
    }

    try {
      const res = await axios.post('/api/v1/deck/record_answer', {
        question_id: currentQuestion.id,
        is_correct: isCorrect,
        is_practice: true,
        practice_mode: practiceSubMode,
        points: pointsToAward,
        xp: pointsToAward,
        rating: isCorrect ? 3 : 1,
        time_spent: timeLeftRef.current,
        local_date: new Date().toISOString().slice(0, 10),
        session_streak: updatedStreak,
        is_first_ever: isFirstEver
      });
      
      if (currentQuestion) {
        const prevStats = currentQuestion.stats || { total: 0, correct: 0, avg_time: 0 }
        const modeKey = practiceSubMode === 'typing' ? 'typing_count' : (practiceSubMode === 'listening' ? 'listening_count' : 'mcq_count')
        currentQuestion.stats = {
          ...prevStats,
          total: (prevStats.total || 0) + 1,
          encounter_count: ((prevStats.encounter_count ?? prevStats.total) || 0) + 1,
          correct: isCorrect ? (prevStats.correct || 0) + 1 : (prevStats.correct || 0),
          [modeKey]: (((prevStats as any)[modeKey]) || 0) + 1
        }
      }

      const xpGained = res.data.xp_gained !== undefined ? res.data.xp_gained : pointsToAward;
      if (xpGained > 0) {
        setSessionXP(prev => prev + xpGained);
        addXp(xpGained);
        setXpFloat({ visible: true, amount: xpGained });
        setTimeout(() => setXpFloat({ visible: false, amount: 0 }), 1500);
      }
      
      const goalUpdate = res.data.goal_update
      if (goalUpdate) {
        setGoalToast({
          visible: !goalUpdate.just_completed,
          message: goalUpdate.motivational_message,
          isTargetMet: goalUpdate.is_target_met,
          justCompleted: goalUpdate.just_completed,
          streakCount: goalUpdate.streak_count,
          doneToday: goalUpdate.done_today,
          dailyTarget: goalUpdate.daily_target,
          bonusXP: goalUpdate.bonus_xp
        })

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

        setTimeout(() => setGoalToast(null), 4000);
      }

    } catch (e) {
      console.error(e);
    }
    speakPracticeQuestionAndAnswer();
  };

  const navigateToQuestion = (idx: number, customPracticeAnswers = practiceAnswers) => {
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    window.speechSynthesis.cancel();

    setCurrentIndex(idx)
    setIsFlipped(false)
    setActivelyRatedCurrentCard(false)
    setJustAnswered(false)
    setTypingInput('')
    typingPointsRef.current = 10
    setTypingFeedback(null)
    setSelectedOption(null)

    // Đóng toàn bộ các popup, toast, thông báo thành tựu khi chuyển sang câu mới
    setGoalToast(prev => prev ? { ...prev, visible: false } : null)
    setBadgeVisible(false)
    setActiveMasteryUpgrade(null)
    setLearningModeAlert(null)

    const isPractice = mainTab === 'practice';
    if (isPractice) {
      const prevAns = customPracticeAnswers[idx]
      if (prevAns !== undefined) {
        setSelectedOption(prevAns)
        setShowFeedback(true)
        if (baseMode === 'typing') {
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

      const prevOpt = sessionAnswers[idx]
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
    saveSession(isPractice ? customPracticeAnswers : sessionAnswers, idx)
  }

  const handleSelectCardScope = (newScope: PracticeScope) => {
    setCardScope(newScope);
    updateUserSettings({ practice_range: newScope as any });
    const searchParams = new URLSearchParams(window.location.search);
    searchParams.set('scope', newScope);
    const newPath = window.location.pathname + '?' + searchParams.toString();
    window.history.replaceState(null, '', newPath);

    if (mainTab === 'practice') {
      setCurrentIndex(-1);
      setPracticeAnswers({});
      practiceCardCacheRef.current = {};
      fetchSession(mainTab, practiceSubMode, newScope);
      return;
    }

    if (!session?.questions || session.questions.length === 0) return;

    if (!isCardMatchingScope(currentQuestion, newScope)) {
      const targetIdx = session.questions.findIndex((q: any) => 
        !q.is_ignored && isCardMatchingScope(q, newScope)
      );
      if (targetIdx !== -1) {
        navigateToQuestion(targetIdx);
      } else {
        showLocalToast(`No ${newScope === 'review' ? 'review due' : newScope} cards in this deck`, 'warning');
      }
    }
  };

  const handleTogglePairIndex = useCallback((idx: number) => {
    const current = selectedPairIndices;
    let next: number[];
    if (current.includes(idx)) {
      if (current.length <= 1) {
        showLocalToast('At least one question pair must remain active', 'warning');
        return;
      }
      next = current.filter(i => i !== idx);
    } else {
      next = [...current, idx].sort((a, b) => a - b);
    }

    setSelectedPairIndicesByMode(prev => ({ ...prev, [baseMode]: next }));
    const newActivePairs = configuredPairs.filter((_, i) => next.includes(i));
    setSetupPairs(newActivePairs);

    // Invalidate card cache so newly selected pairs take effect immediately
    practiceCardCacheRef.current = {};

    // If current question hasn't been submitted/answered, re-generate immediately with newActivePairs
    if (!showFeedback && selectedOption === null && !typingFeedback?.checked && session?.questions?.[currentIndex]) {
      generatePracticeQuestion(currentIndex, undefined, newActivePairs);
    }

    const toastMsg = next.length === configuredPairs.length
      ? `All ${configuredPairs.length} question pairs active`
      : `Active: ${next.length} of ${configuredPairs.length} pairs`;
    showLocalToast(toastMsg, 'info');
  }, [selectedPairIndices, configuredPairs, baseMode, showFeedback, selectedOption, typingFeedback, session, currentIndex, showLocalToast]);

  const handleSelectAllPairs = useCallback(() => {
    const all = configuredPairs.map((_, i) => i);
    setSelectedPairIndicesByMode(prev => ({ ...prev, [baseMode]: all }));
    setSetupPairs(configuredPairs);
    practiceCardCacheRef.current = {};
    if (!showFeedback && selectedOption === null && !typingFeedback?.checked && session?.questions?.[currentIndex]) {
      generatePracticeQuestion(currentIndex, undefined, configuredPairs);
    }
    showLocalToast(`All ${configuredPairs.length} question pairs active`, 'info');
  }, [configuredPairs, baseMode, showFeedback, selectedOption, typingFeedback, session, currentIndex, showLocalToast]);

  const handleUpdatePairSmartDistractor = useCallback((pairIdx: number, newConfig: SmartDistractorConfig) => {
    const nextConfigured = configuredPairs.map((p, idx) => {
      if (idx === pairIdx) {
        return { ...p, smart_distractor: newConfig };
      }
      return p;
    });

    setModeSettings(prev => ({
      ...prev,
      [baseMode]: {
        ...(prev[baseMode] || {}),
        active_pairs: nextConfigured
      }
    }));

    const newActivePairs = nextConfigured.filter((_, i) => selectedPairIndices.includes(i));
    setSetupPairs(newActivePairs);

    practiceCardCacheRef.current = {};
    if (!showFeedback && selectedOption === null && !typingFeedback?.checked && session?.questions?.[currentIndex]) {
      generatePracticeQuestion(currentIndex, undefined, newActivePairs);
    }

    savePracticeSettings(nextConfigured, setupNumChoices, false).catch(() => {});
    showLocalToast('Smart Distractor filters updated', 'info');
  }, [configuredPairs, baseMode, selectedPairIndices, showFeedback, selectedOption, typingFeedback, session, currentIndex, setupNumChoices, showLocalToast]);

  const handleSelectPracticeMode = (targetMode: PracticeSubMode) => {
    practiceCardCacheRef.current = {};
    setPracticeAnswers({});
    setSelectedOption(null);
    setShowFeedback(false);
    navigate(`/practice/${id}/${targetMode}`, { replace: true });
    fetchSession('practice', targetMode as any);
  };

  const handleToggleRandom = async (val?: boolean) => {
    const nextVal = typeof val === 'boolean' ? val : !randomEnabled;
    setRandomEnabled(nextVal);
    practiceSeedRef.current = Math.floor(Math.random() * 1000000);
    practiceCardCacheRef.current = {};
    setPracticeAnswers({});
    setCurrentIndex(-1);
    setSelectedOption(null);
    setShowFeedback(false);
    await saveGeneralSettings({ random_enabled: nextVal });
    await fetchSession(mainTab, subMode || practiceSubMode, cardScope, nextVal);
  };

  const handleNext = async (customAnswers?: Record<number, number>) => {
    if (!session || !session.questions) return

    const questions = session.questions
    const total = questions.length
    const activeAnswers = customAnswers || practiceAnswers

    if (isRoadmapTestMode) {
      if (currentIndex < total - 1) {
        navigateToQuestion(currentIndex + 1);
        return;
      }

      setIsSubmittingTest(true);
      try {
        const answersPayload = questions.map((q: any, qIdx: number) => {
          const chosenOptId = activeAnswers[qIdx];
          const isCorrect = (() => {
            if (chosenOptId === undefined || chosenOptId === null) return false;
            if (q.practice?.correct_index !== undefined && q.practice.correct_index !== null) {
              return Number(chosenOptId) === Number(q.practice.correct_index);
            }
            if (q.options && Array.isArray(q.options) && q.options.length > 0) {
              const chosen = q.options.find((o: any) => o.id === chosenOptId) || q.options[chosenOptId];
              if (chosen && chosen.is_correct !== undefined) return chosen.is_correct;
            }
            return Number(chosenOptId) === 3;
          })();
          return {
            card_id: q.id,
            is_correct: isCorrect,
            user_response: String(chosenOptId ?? ""),
            active_time: 2.0
          };
        });

        const res = await axios.post(`/api/v1/deck/${id}/roadmap-test-submit`, {
          mode: subMode,
          answers: answersPayload,
          time_spent_seconds: sessionStudyTimeRef.current
        });

        setRoadmapSubmitResult(res.data);
        setRoadmapTestResult(res.data);
        setIsRoadmapTestFinished(true);

        // Invalidate & refetch roadmap queries to update UI header and step progress
        await queryClient.invalidateQueries({ queryKey: ['deck-roadmap-status'] });
        await queryClient.invalidateQueries({ queryKey: ['quiz-roadmap-status'] });
        await queryClient.invalidateQueries({ queryKey: ['roadmapDecks'] });
        await queryClient.invalidateQueries({ queryKey: ['roadmap-global-decks'] });
        refetchRoadmap();

        if (res.data?.passed) {
          confetti({ zIndex: 9999, particleCount: 150, spread: 80, origin: { y: 0.5 } });
        }
      } catch (e) {
        console.error("Failed to submit roadmap test", e);
        setIsRoadmapTestFinished(true);
      } finally {
        setIsSubmittingTest(false);
      }
      return;
    }

    const getNextPracticeIndex = (currentIdx: number, scope: PracticeScope, totalQuestions: any[], isRandom: boolean, currentAnswers: Record<number, number> = practiceAnswers): number => {
      let matchedIndices = totalQuestions
        .map((q, i) => (!q.is_ignored && isCardMatchingScope(q, scope)) ? i : -1)
        .filter(i => i !== -1);

      if (selectedSubLesson) {
        const subMatched = matchedIndices.filter(i => {
          const q = totalQuestions[i];
          const sub = q?.sub_lesson || q?.subLesson || (q?.others && (q.others.sub_lesson || q.others.subLesson || q.others['bài']));
          return sub === selectedSubLesson;
        });
        if (subMatched.length > 0) matchedIndices = subMatched;
      }

      const activeIndices = matchedIndices.length > 0 
        ? matchedIndices 
        : totalQuestions.map((q, i) => q.is_ignored ? -1 : i).filter(i => i !== -1);

      if (activeIndices.length <= 1) return activeIndices[0] || 0;

      // Filter for cards not yet answered in this session (excluding currentIdx)
      const unanswered = activeIndices.filter(i => currentAnswers[i] === undefined && i !== currentIdx);

      if (isRandom) {
        if (unanswered.length > 0) {
          const randPos = Math.floor(Math.random() * unanswered.length);
          return unanswered[randPos];
        }
        // If all active cards in memory were answered, pick randomly from other cards
        const otherIndices = activeIndices.filter(i => i !== currentIdx);
        const pool = otherIndices.length > 0 ? otherIndices : activeIndices;
        const randPos = Math.floor(Math.random() * pool.length);
        return pool[randPos] || 0;
      } else {
        const nextUnanswered = activeIndices.find(i => i > currentIdx && currentAnswers[i] === undefined);
        if (nextUnanswered !== undefined) return nextUnanswered;

        const wrapUnanswered = activeIndices.find(i => currentAnswers[i] === undefined && i !== currentIdx);
        if (wrapUnanswered !== undefined) return wrapUnanswered;

        const currentPos = activeIndices.indexOf(currentIdx);
        if (currentPos === -1 || currentPos >= activeIndices.length - 1) {
          return activeIndices[0];
        }
        return activeIndices[currentPos + 1];
      }
    };

    if (mainTab === 'practice') {
      const nextIdx = getNextPracticeIndex(currentIndex, cardScope, questions, Boolean(randomEnabled), practiceAnswers);

      // Keep practiceAnswers[currentIndex] so it stays recorded as answered in this session!
      // Only delete nextIdx so it is clickable and fresh when navigated to.
      const newAnswers = { ...practiceAnswers };
      delete newAnswers[nextIdx];
      setPracticeAnswers(newAnswers);

      navigateToQuestion(nextIdx, newAnswers);
      return;
    }

    let updatedAnswers = { ...sessionAnswers }

    // Fallback function to find the first unanswered card index in this session
    const getFirstUnanswered = (answers = updatedAnswers) => {
      for (let i = 0; i < total; i++) {
        if (answers[i] === undefined) return i
      }
      return -1
    }

    const currentMode = activeMode;

    let nextIdx = -1

    if (currentMode === 'fsrs') {
      const now = new Date()
      
      // 1. Identify studied cards that are due (or learning cards that are due)
      const dueCards = questions.map((q: any, idx: number) => {
        if (q.is_ignored) return null // Ignored card
        const fsrs = q.fsrs
        if (!fsrs || fsrs.state === 0 || fsrs.state === undefined || fsrs.stability === null || fsrs.stability === undefined) {
          return null // New card
        }
        // It is a studied card. Check if it is due.
        // Include clock drift safety buffer of 30 seconds
        const dueDate = parseUTCDate(fsrs.due)
        const isDue = dueDate.getTime() - 30000 <= now.getTime()
        
        // If it has been answered in this session, check if it is still due (unlocked)
        const hasAnswered = updatedAnswers[idx] !== undefined
        if (hasAnswered && !isDue) {
          return null // Answered and not due yet
        }
        
        if (isDue) {
          return { idx, stability: fsrs.stability || 0 }
        }
        return null
      }).filter(Boolean) as { idx: number; stability: number }[]

      if (dueCards.length > 0) {
        // Sort by stability ascending (lowest stability = hardest card first)
        dueCards.sort((a, b) => a.stability - b.stability)
        nextIdx = dueCards[0].idx
      } else {
        // 2. If no due cards, get the first new card sequentially
        const newCardIdx = questions.findIndex((q: any, idx: number) => {
          if (q.is_ignored) return false
          const fsrs = q.fsrs
          const isNew = !fsrs || fsrs.state === 0 || fsrs.state === undefined || fsrs.stability === null || fsrs.stability === undefined
          const hasNotAnswered = updatedAnswers[idx] === undefined
          return isNew && hasNotAnswered
        })
        
        if (newCardIdx !== -1) {
          nextIdx = newCardIdx
        }
      }
    } else if (currentMode === 'sequential') {
      // Find the first unanswered card starting from the next index sequentially
      let found = -1;
      for (let i = currentIndex + 1; i < total; i++) {
        if (updatedAnswers[i] === undefined && !questions[i].is_ignored) {
          found = i;
          break;
        }
      }
      // If not found, wrap around to search from the beginning
      if (found === -1) {
        for (let i = 0; i <= currentIndex; i++) {
          if (updatedAnswers[i] === undefined && !questions[i].is_ignored) {
            found = i;
            break;
          }
        }
      }
      nextIdx = found !== -1 ? found : Math.min(currentIndex + 1, total - 1);
    } else if (currentMode === 'random') {
      // Find a random index not answered in THIS session
      const pool = questions.map((_: any, i: number) => i).filter((i: number) => updatedAnswers[i] === undefined && !questions[i].is_ignored)
      if (pool.length > 0) {
        nextIdx = pool[Math.floor(Math.random() * pool.length)]
      }
    } else if (activeMode === 'unseen') {
      // Find next card with 0 historical attempts and not answered in THIS session
      nextIdx = questions.findIndex((q: any, i: number) =>
        i > currentIndex && !q.is_ignored &&
        (q.stats?.total || 0) === 0 &&
        updatedAnswers[i] === undefined
      )
      if (nextIdx === -1) {
        // Loop back to find any unseen
        nextIdx = questions.findIndex((q: any, i: number) =>
          !q.is_ignored && (q.stats?.total || 0) === 0 &&
          updatedAnswers[i] === undefined
        )
      }
    } else if (activeMode === 'review') {
      // Find next card with historical mistakes (total - correct > 0) and not answered in THIS session
      nextIdx = questions.findIndex((q: any, i: number) =>
        i > currentIndex && !q.is_ignored &&
        ((q.stats?.total || 0) - (q.stats?.correct || 0)) > 0 &&
        updatedAnswers[i] === undefined
      )
      if (nextIdx === -1) {
        // Loop back to find any mistake card not answered in THIS session
        nextIdx = questions.findIndex((q: any, i: number) =>
          !q.is_ignored && ((q.stats?.total || 0) - (q.stats?.correct || 0)) > 0 &&
          updatedAnswers[i] === undefined
        )
      }
    } else if (activeMode === 'hardest') {
      // Find the unanswered card in this session with the lowest correctness ratio.
      let bestIdx = -1
      let minRatio = Infinity
      let maxWrongs = -1

      for (let i = 0; i < total; i++) {
        if (updatedAnswers[i] !== undefined || questions[i].is_ignored) continue

        const q = questions[i]
        const t = q.stats?.total || 0
        const c = q.stats?.correct || 0
        const wrongs = t - c

        if (t > 0) {
          const ratio = c / t
          if (ratio < minRatio) {
            minRatio = ratio
            maxWrongs = wrongs
            bestIdx = i
          } else if (ratio === minRatio && wrongs > maxWrongs) {
            maxWrongs = wrongs
            bestIdx = i
          }
        }
      }

      nextIdx = bestIdx
    }

    // Fallback: If no candidate was found for the active mode, fall back to next unanswered card in this session,
    // or simply currentIndex + 1 if everything is answered
    if (nextIdx === -1) {
      nextIdx = getFirstUnanswered()
    }
    if (nextIdx === -1) {
      nextIdx = Math.min(currentIndex + 1, total - 1)
    }

    navigateToQuestion(nextIdx)
  }

  const applyLearningMode = (mode: string) => {
    setActiveMode(mode)

    if (!session || !session.questions) return

    const questions = session.questions
    const total = questions.length

    // If the current question is already answered (feedback is shown), 
    // we don't jump immediately. The next question will automatically follow the new mode.
    if (showFeedback) return

    let targetIdx = -1
    let alertMsg = ''
    let updatedAnswers = mainTab === 'practice' ? { ...practiceAnswers } : { ...sessionAnswers }

    if (mode === 'fsrs') {
      const now = new Date()
      const scoredQuestions = questions.map((q: any, idx: number) => {
        const isCurrentlyUnlocked = (() => {
          if (!q.fsrs || !q.fsrs.due) return true;
          return parseUTCDate(q.fsrs.due).getTime() - 30000 <= now.getTime();
        })()
        const hasAnswered = updatedAnswers[idx] !== undefined && !isCurrentlyUnlocked
        if (hasAnswered) return { idx, score: -1000 }

        const fsrs = q.fsrs
        if (!fsrs || fsrs.state === 0 || fsrs.state === undefined || 
            fsrs.stability === null || fsrs.stability === undefined || !fsrs.due) {
          return { idx, score: 2 } // Priority 2: New Card
        }

        const dueDate = parseUTCDate(fsrs.due)
        const isDue = dueDate <= now
        const isLearning = fsrs.state === 1 || fsrs.state === 3

        if (isDue || isLearning) {
          return { idx, score: 3 + 1 / (1 + (fsrs.stability || 0)) } // Priority 3: Due reviews
        } else {
          return { idx, score: -1000 } // Not due yet = exclude completely
        }
      })

      scoredQuestions.sort((a: any, b: any) => b.score - a.score)
      const best = scoredQuestions[0]
      if (best && best.score > -1000) {
        targetIdx = best.idx
      }
    } else if (mode === 'unseen') {
      targetIdx = questions.findIndex((q: any, i: number) =>
        (q.stats?.total || 0) === 0 &&
        updatedAnswers[i] === undefined
      )
      if (targetIdx === -1) {
        alertMsg = 'All cards have been attempted! Serving remaining cards sequentially.'
      }
    } else if (mode === 'review') {
      targetIdx = questions.findIndex((q: any, i: number) =>
        ((q.stats?.total || 0) - (q.stats?.correct || 0)) > 0 &&
        updatedAnswers[i] === undefined
      )
      if (targetIdx === -1) {
        alertMsg = "No incorrect cards found yet! We'll serve questions sequentially until mistakes are recorded."
      }
    } else if (mode === 'hardest') {
      let bestIdx = -1
      let minRatio = Infinity
      let maxWrongs = -1

      for (let i = 0; i < total; i++) {
        if (updatedAnswers[i] !== undefined) continue

        const q = questions[i]
        const t = q.stats?.total || 0
        const c = q.stats?.correct || 0
        const wrongs = t - c

        if (t > 0) {
          const ratio = c / t
          if (ratio < minRatio) {
            minRatio = ratio
            maxWrongs = wrongs
            bestIdx = i
          } else if (ratio === minRatio && wrongs > maxWrongs) {
            maxWrongs = wrongs
            bestIdx = i
          }
        }
      }

      if (bestIdx !== -1) {
        targetIdx = bestIdx
      } else {
        alertMsg = 'No attempted cards found yet! Serving sequentially until difficulty stats are gathered.'
      }
    } else if (mode === 'random') {
      if (updatedAnswers[currentIndex] === undefined) {
        targetIdx = currentIndex
      } else {
        const pool = questions.map((_: any, i: number) => i).filter((i: number) => updatedAnswers[i] === undefined)
        if (pool.length > 0) {
          targetIdx = pool[Math.floor(Math.random() * pool.length)]
        }
      }
    } else if (mode === 'sequential') {
      // Find the first unanswered card starting from the next index sequentially
      let found = -1;
      for (let i = currentIndex + 1; i < total; i++) {
        if (updatedAnswers[i] === undefined) {
          found = i;
          break;
        }
      }
      if (found === -1) {
        for (let i = 0; i <= currentIndex; i++) {
          if (updatedAnswers[i] === undefined) {
            found = i;
            break;
          }
        }
      }
      targetIdx = found !== -1 ? found : Math.min(currentIndex + 1, total - 1);
    }

    if (alertMsg) {
      setLearningModeAlert({
        visible: true,
        message: alertMsg,
        type: 'info'
      })
      setTimeout(() => {
        setLearningModeAlert(prev => prev ? { ...prev, visible: false } : null)
      }, 4500)
    }

    if (targetIdx !== -1 && targetIdx !== currentIndex) {
      navigateToQuestion(targetIdx)
    }
  }

  const askAI = async (field: string = "explanation", manualText?: string) => {
    if (!currentQuestion) return
    setIsAskingAI(true)
    try {
      const payload: any = { question_id: currentQuestion.id, field }
      if (typeof manualText === 'string') {
        if (field === 'explanation') payload.ai_explanation = manualText
        else if (field === 'hint') payload.hint = manualText
        else if (field === 'mnemonic') payload.mnemonic = manualText
        else payload.content = manualText
      }

      const res = await axios.post(`/api/v1/deck/${id}/ask-ai`, payload)

      if (res.data.error) {
        toast.error(res.data.error)
        setIsAskingAI(false)
        return
      }

      if (res.data.status === 'processing') {
        // Polling loop
        let attempts = 0
        const maxAttempts = 45 // 90 seconds total (45 * 2) - Gemini can be slow under load
        if (aiPollRef.current) {
          clearInterval(aiPollRef.current)
          aiPollRef.current = null
        }
        aiPollRef.current = setInterval(async () => {
          attempts++
          try {
            const fieldRes = await axios.get(
              `/api/v1/deck/${id}/cards/${currentQuestion.id}/ai-field`,
              { params: { field } }
            )
            const data = fieldRes.data || {}
            const updatedVal =
              data.value ??
              data.content ??
              (field === 'explanation' ? data.ai_explanation : undefined) ??
              (field === 'hint' ? data.hint : undefined) ??
              (field === 'mnemonic' ? data.mnemonic : undefined) ??
              data[field] ??
              data.others?.ai_responses?.[field] ??
              data.others?.[field] ??
              null
            const isReady = data.ready !== undefined ? Boolean(data.ready) : Boolean(updatedVal)

            if (isReady && updatedVal) {
              setSession((prev: any) => {
                if (!prev?.questions) return prev
                const targetIdx = prev.questions.findIndex((q: any) => q.id === currentQuestion.id)
                if (targetIdx === -1) return prev
                const newQs = [...prev.questions]
                const target = { ...newQs[targetIdx] }
                if (field === 'explanation') target.ai_explanation = updatedVal
                else if (field === 'hint') target.hint = updatedVal
                else if (field === 'mnemonic') target.mnemonic = updatedVal
                else {
                  target.others = {
                    ...(target.others || {}),
                    [field]: updatedVal,
                    ai_responses: {
                      ...(target.others?.ai_responses || {}),
                      [field]: updatedVal,
                    },
                  }
                }
                newQs[targetIdx] = target
                return { ...prev, questions: newQs }
              })
              setIsAskingAI(false)
              if (aiPollRef.current) {
                clearInterval(aiPollRef.current)
                aiPollRef.current = null
              }
            }
          } catch (e) { }

          if (attempts >= maxAttempts) {
            if (aiPollRef.current) {
              clearInterval(aiPollRef.current)
              aiPollRef.current = null
            }
            setIsAskingAI(false)
          }
        }, 2000)
      } else {
        const updatedVal = res.data.content || res.data.ai_explanation || res.data.hint || res.data.mnemonic
        setSession((prev: any) => {
          const newQs = [...prev.questions]
          if (field === 'explanation') newQs[currentIndex].ai_explanation = updatedVal
          else if (field === 'hint') newQs[currentIndex].hint = updatedVal
          else if (field === 'mnemonic') newQs[currentIndex].mnemonic = updatedVal
          else {
            if (!newQs[currentIndex].others) newQs[currentIndex].others = {}
            if (!newQs[currentIndex].others.ai_responses) newQs[currentIndex].others.ai_responses = {}
            newQs[currentIndex].others.ai_responses[field] = updatedVal
          }
          return { ...prev, questions: newQs }
        })
        if (typeof manualText === 'string') setIsEditingAI(false)
        setIsAskingAI(false)
      }
    } catch (e) {
      toast.error("AI service unavailable.")
      setIsAskingAI(false)
    }
  }

  const savePrompt = async (field: string = "explanation") => {
    try {
      if (field === 'explanation' || field === 'mnemonic' || field === 'hint') {
        const fieldMap: Record<string, string> = {
          explanation: 'ai_prompt',
          mnemonic: 'ai_prompt_mnemonic',
          hint: 'ai_prompt_hint'
        }
        const fieldName = fieldMap[field]
        await axios.patch(`/api/v1/deck/${id}`, { [fieldName]: promptInput })
        setSession((prev: any) => ({ ...prev, [fieldName]: promptInput }))
      } else {
        const newPrompts = (session.ai_prompts || []).map((p: any) => {
          if (p.id === field) {
             return { ...p, prompt: promptInput }
          }
          return p
        })
        const settingsRes = await axios.get(`/api/v1/deck/${id}/practice-settings`)
        const currentSettings = settingsRes.data.creator_settings || {}
        currentSettings.ai_prompts = newPrompts
        await axios.post(`/api/v1/deck/${id}/practice-settings`, {
          settings: currentSettings,
          is_creator: true
        })
        setSession((prev: any) => ({ ...prev, ai_prompts: newPrompts }))
      }
      setIsEditingPrompt(false)
      toast.success("Prompt saved successfully!")
    } catch (e) {
      toast.error("Failed to save prompt.")
    }
  }

  const clearAIExplanation = async (field: string = "explanation") => {
    if (!currentQuestion) return
    if (!window.confirm("Are you sure you want to delete this AI content?")) return
    try {
      if (field === 'explanation' || field === 'hint' || field === 'mnemonic') {
        const fieldMap: Record<string, string> = {
          explanation: 'ai_explanation',
          mnemonic: 'mnemonic',
          hint: 'hint'
        }
        const dbField = fieldMap[field]
        await axios.patch(`/api/v1/deck/question/${currentQuestion.id}`, { [dbField]: null })
        setSession((prev: any) => {
          const newQs = [...prev.questions]
          const targetIdx = newQs.findIndex(q => q.id === currentQuestion.id)
          if (targetIdx !== -1) {
            newQs[targetIdx][dbField] = null
          }
          return { ...prev, questions: newQs }
        })
      } else {
        const updatedOthers = { ...(currentQuestion.others || {}) }
        if (updatedOthers.ai_responses) {
          delete updatedOthers.ai_responses[field]
        }
        await axios.patch(`/api/v1/deck/question/${currentQuestion.id}`, { others: updatedOthers })
        setSession((prev: any) => {
          const newQs = [...prev.questions]
          const targetIdx = newQs.findIndex(q => q.id === currentQuestion.id)
          if (targetIdx !== -1) {
            newQs[targetIdx].others = updatedOthers
          }
          return { ...prev, questions: newQs }
        })
      }
    } catch (e) {
      toast.error("Failed to delete AI explanation.")
    }
  }

  const getInsightText = () => {
    if (!currentQuestion) return 'No detail.';
    // 1. Prefer others.explain or others.explanation if present
    const othersExplain = currentQuestion.others?.explain || currentQuestion.others?.explanation;
    if (othersExplain) return othersExplain;
    // 2. Try other_content
    if (currentQuestion.others?.other_content && typeof currentQuestion.others.other_content === 'string') {
      return currentQuestion.others.other_content;
    }
    // 3. Fallback to explanation ONLY if it has options (MCQ / Quiz)
    // For flashcards (no options), explanation stores the back of the card, not an extra insight.
    const isFlashcard = !currentQuestion.options || currentQuestion.options.length === 0;
    if (isFlashcard) {
      return 'No detail.';
    }
    return currentQuestion.back || currentQuestion.explanation || 'No detail.';
  }

  const saveInsight = async () => {
    if (!currentQuestion) return
    try {
      const targetKey = currentQuestion.others?.explanation ? 'explanation' : 'explain';
      const updatedOthers = {
        ...(currentQuestion.others || {}),
        [targetKey]: insightInput
      };

      await axios.patch(`/api/v1/deck/question/${currentQuestion.id}`, {
        others: { [targetKey]: insightInput }
      })

      setSession((prev: any) => {
        if (!prev) return prev
        const newQs = [...prev.questions]
        newQs[currentIndex] = {
          ...newQs[currentIndex],
          others: updatedOthers
        }
        return { ...prev, questions: newQs }
      })
      setIsEditingInsight(false)
    } catch (e) {
      toast.error("Failed to save insight.")
    }
  }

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
          // If not valid JSON, save as string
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

      // Update local state in session questions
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

      // Invalidate practiceCardCache for this card
      if (practiceCardCacheRef.current[targetId]) {
        delete practiceCardCacheRef.current[targetId]
      }

      setIsEditModalOpen(false)
      setEditFormData(null)
      showLocalToast('Card updated successfully! ✓', 'success')
    } catch (e) {
      console.error('Failed to save edited question:', e)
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
      <div className="flex-1 bg-white/60 backdrop-blur-xl md:rounded-[2rem] rounded-[1.25rem] border border-slate-100 md:p-8 2xl:p-12 short:md:p-5 p-6 flex flex-col items-center justify-center text-center shadow-2xl shadow-indigo-100/40 min-h-[300px] 2xl:min-h-[400px]">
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
              The deck owner has not configured practice modes (MCQ, Typing, Listening) for this deck yet. Only the deck owner or collaborators can activate practice mode.
            </p>
          </div>

          <div className="pt-2">
            <div className="inline-flex items-center gap-2 px-4 py-2 bg-slate-50 border border-slate-100 rounded-2xl text-[10px] font-black text-slate-400 uppercase tracking-wider">
              <span>Practice Not Configured</span>
            </div>
          </div>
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

    const { question, correct_answer } = practiceData;
    const answered = practiceAnswers[currentIndex] !== undefined;

    if (!question || !correct_answer) {
      return (
        <div className="flex-1 bg-white md:rounded-[2rem] rounded-[1.25rem] border border-slate-100 p-8 flex flex-col items-center justify-center text-center gap-4 shadow-2xl shadow-indigo-100/40">
          <div className="w-16 h-16 bg-amber-50 rounded-2xl border border-amber-100 flex items-center justify-center text-amber-500 mb-2">
            <Sliders className="w-8 h-8 animate-pulse" />
          </div>
          <h3 className="text-lg font-black text-slate-800">Question-Answer Pairs Not Configured</h3>
          <p className="text-xs text-slate-400 max-w-sm leading-relaxed">
            No suitable question-answer data found. Please configure question-answer column pairs to start practice mode!
          </p>
          <button 
            onClick={() => navigate(`/practice/${id}/setting`)}
            className="flex-1 py-4 px-6 bg-slate-50 hover:bg-slate-100 text-slate-700 font-black text-[13px] rounded-2xl transition-all shadow-sm border border-slate-200 flex items-center justify-center gap-2"
          >
            <span>Configure Practice ⚙️</span>
          </button>
        </div>
      );
    }

    const totalDeckCards = session?.total_cards || session?.pagination?.total || session?.questions?.length || 0;
    const currentFrontFontSize = frontFontSize || 'M';

    if (baseMode === 'typing') {
      return (
        <PracticeTypingCard
          currentIndex={currentIndex}
          totalCards={totalDeckCards}
          currentQuestion={currentQuestion}
          practiceData={practiceData}
          answered={answered}
          typingInput={typingInput}
          setTypingInput={setTypingInput}
          typingFeedback={typingFeedback}
          starredCards={starredCards}
          onToggleStar={(cardId) => setStarredCards(prev => ({ ...prev, [cardId]: !prev[cardId] }))}
          onCheckTyping={handleTypingAnswer}
          onGiveUp={() => handleTypingAnswer(true, 0)}
          onPointsChange={(pts) => { typingPointsRef.current = pts; }}
          onNext={() => handleNext()}
          onPlayAudio={playCardAudio}
          onZoomImage={(url) => setZoomedImage(url)}
          frontFontSize={currentFrontFontSize}
          backFontSize={backFontSize || '100%'}
          showImages={showImages}
          onPreviewInsight={setPreviewInsightCard}
          autoFocus={false}
          hideInlineSubmit={true}
        />
      );
    }

    if (baseMode === 'listening' || baseMode === 'listening_mcq' || baseMode === 'listening_typing') {
      const isMcqListening = baseMode === 'listening_mcq' || (baseMode === 'listening' && Array.isArray(practiceData.choices) && practiceData.choices.length > 0);
      return (
        <PracticeListeningCard
          currentIndex={currentIndex}
          totalCards={totalDeckCards}
          currentQuestion={currentQuestion}
          practiceData={practiceData}
          answered={answered}
          listeningType={isMcqListening ? 'mcq' : 'typing'}
          typingInput={typingInput}
          setTypingInput={setTypingInput}
          typingFeedback={typingFeedback}
          onCheckTyping={handleTypingAnswer}
          selectedOption={selectedOption}
          onSelectOption={handleMCQAnswer}
          onPreviewInsight={setPreviewInsightCard}
          sessionQuestions={allSessionAndPoolQuestions}
          starredCards={starredCards}
          onToggleStar={(cardId) => setStarredCards(prev => ({ ...prev, [cardId]: !prev[cardId] }))}
          onPlayAudio={playCardAudio}
          onNext={() => handleNext()}
          onZoomImage={(url) => setZoomedImage(url)}
          frontFontSize={currentFrontFontSize}
          backFontSize={backFontSize || '100%'}
          autoFocus={false}
          hideInlineSubmit={true}
        />
      );
    }

    return (
      <PracticeMcqCard
        currentIndex={currentIndex}
        totalCards={totalDeckCards}
        currentQuestion={currentQuestion}
        practiceData={practiceData}
        answered={answered}
        selectedOption={selectedOption}
        starredCards={starredCards}
        onToggleStar={(cardId) => setStarredCards(prev => ({ ...prev, [cardId]: !prev[cardId] }))}
        onSelectOption={handleMCQAnswer}
        onPreviewInsight={setPreviewInsightCard}
        sessionQuestions={allSessionAndPoolQuestions}
        onPlayAudio={playCardAudio}
        onNext={() => handleNext()}
        onZoomImage={(url) => setZoomedImage(url)}
        frontFontSize={currentFrontFontSize}
        backFontSize={backFontSize || '100%'}
        showImages={showImages}
      />
    );
  };

  const renderSessionStats = () => {
    const isPractice = mainTab === 'practice';

    if (isPractice) {
      const answeredCount = Object.keys(practiceAnswers).length;
      const correctCount = Object.entries(practiceAnswers).filter(([idx, ansIdx]) => {
        const q = session?.questions?.[Number(idx)];
        if (!q || !q.practice) return false;
        if (baseMode === 'typing' || baseMode === 'listening') {
          return ansIdx === 3;
        }
        return ansIdx === q.practice.correct_index;
      }).length;
      const wrongCount = answeredCount - correctCount;
      const accuracy = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;

      return (
        <div className="bg-slate-50/80 rounded-[1.5rem] p-4 mb-4 border border-slate-100">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">PRACTICE SUMMARY</span>
            <div className="flex items-center gap-1.5 px-2 py-0.5 bg-indigo-600 rounded-full text-white">
              <Target className="w-2.5 h-2.5" />
              <span className="text-[9px] font-black">ACCURACY: {accuracy}%</span>
            </div>
          </div>

          <div className="flex items-center justify-between p-3 bg-white rounded-2xl shadow-sm border border-slate-100/50 mb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-indigo-50 flex items-center justify-center text-indigo-600">
                <BookOpen className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-bold text-slate-400 uppercase">QUESTIONS DONE</span>
            </div>
            <span className="text-lg font-black text-slate-700">{answeredCount}</span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col items-center p-2.5 bg-emerald-50 rounded-xl border border-emerald-100/40">
              <span className="text-[14px] font-black text-emerald-600">{correctCount}</span>
              <span className="text-[8px] font-black text-emerald-400 uppercase tracking-wider">CORRECT</span>
            </div>
            <div className="flex flex-col items-center p-2.5 bg-rose-50 rounded-xl border border-rose-100/40">
              <span className="text-[14px] font-black text-rose-600">{wrongCount}</span>
              <span className="text-[8px] font-black text-rose-400 uppercase tracking-wider">WRONG</span>
            </div>
          </div>
        </div>
      );
    }

    const answeredCount = Object.keys(sessionAnswers).length
    const finalRatings = Object.values(sessionAnswers).map(val => Array.isArray(val) ? val[val.length - 1] : val)
    const againCount = finalRatings.filter(val => val === 0).length
    const hardCount = finalRatings.filter(val => val === 1).length
    const goodCount = finalRatings.filter(val => val === 2).length
    const easyCount = finalRatings.filter(val => val === 3).length

    const correctCount = hardCount + goodCount + easyCount
    const accuracy = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0

    return (
      <div className="bg-slate-50/80 rounded-[1.5rem] p-4 mb-4 border border-slate-100">
        <div className="flex items-center justify-between mb-3">
          <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">SESSION SUMMARY</span>
          <div className="flex items-center gap-1.5 px-2 py-0.5 bg-indigo-600 rounded-full text-white">
            <Target className="w-2.5 h-2.5" />
            <span className="text-[9px] font-black">RETENTION: {accuracy}%</span>
          </div>
        </div>

        {/* Total Reviewed */}
        <div className="flex items-center justify-between p-3 bg-white rounded-2xl shadow-sm border border-slate-100/50 mb-3">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-indigo-50 flex items-center justify-center text-indigo-600">
              <BookOpen className="w-4 h-4" />
            </div>
            <span className="text-[10px] font-bold text-slate-400 uppercase">CARDS REVIEWED</span>
          </div>
          <span className="text-lg font-black text-slate-700">{answeredCount}</span>
        </div>

        {/* 4 FSRS Stats Grid */}
        <div className="grid grid-cols-4 gap-1.5">
          <div className="flex flex-col items-center p-2 bg-rose-50 rounded-xl border border-rose-100/40">
            <span className="text-[13px] font-black text-rose-600">{againCount}</span>
            <span className="text-[7px] font-black text-rose-400 uppercase tracking-wider">AGAIN</span>
          </div>
          <div className="flex flex-col items-center p-2 bg-amber-50 rounded-xl border border-amber-100/40">
            <span className="text-[13px] font-black text-amber-600">{hardCount}</span>
            <span className="text-[7px] font-black text-amber-400 uppercase tracking-wider">HARD</span>
          </div>
          <div className="flex flex-col items-center p-2 bg-indigo-50 rounded-xl border border-indigo-100/40">
            <span className="text-[13px] font-black text-indigo-600">{goodCount}</span>
            <span className="text-[7px] font-black text-indigo-400 uppercase tracking-wider">GOOD</span>
          </div>
          <div className="flex flex-col items-center p-2 bg-emerald-50 rounded-xl border border-emerald-100/40">
            <span className="text-[13px] font-black text-emerald-600">{easyCount}</span>
            <span className="text-[7px] font-black text-emerald-400 uppercase tracking-wider">EASY</span>
          </div>
        </div>
      </div>
    )
  }

  const renderPracticeStats = () => {
    const accuracy = practiceTotalAnswered > 0
      ? Math.round((practiceCorrectCount / practiceTotalAnswered) * 100)
      : 0;

    return (
      <div className="bg-slate-50/80 rounded-[1.5rem] p-5 border border-slate-100/50">
        <div className="flex items-center justify-between mb-4">
          <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">PRACTICE SUMMARY</span>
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
                <span className="text-[8px] font-medium text-slate-400">Total questions practiced</span>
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
                <span className="text-[8px] font-medium text-slate-400">Accurate answers</span>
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
                <span className="text-[8px] font-medium text-slate-400">Consecutive correct answers</span>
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
                <span className="text-[10px] font-bold text-slate-700">XP EARNED</span>
                <span className="text-[8px] font-medium text-slate-400">Experience points gained</span>
              </div>
            </div>
            <span className="text-xl font-black text-purple-600">+{sessionXP} XP</span>
          </div>
        </div>
      </div>
    );
  }

  if (!session || currentIndex < 0) {
    const modeLabel = practiceSubMode === 'mcq'
      ? 'MULTIPLE CHOICE (MCQ)'
      : practiceSubMode === 'typing'
      ? 'VOCABULARY TYPING'
      : (practiceSubMode === 'listening' || practiceSubMode === 'listening_mcq' || practiceSubMode === 'listening_typing')
      ? 'LISTENING COMPREHENSION'
      : (practiceSubMode === 'roadmap_test' || practiceSubMode?.startsWith('roadmap_'))
      ? 'ROADMAP MILESTONE TEST'
      : 'PRACTICE SESSION'

    return (
      <SessionLoadingScreen
        progress={loadingProgress}
        statusText={loadingStatus}
        subText={session?.total_cards ? `Preparing ${session.total_cards} cards` : 'Loading practice cards'}
        modeTitle={modeLabel}
        onCancel={() => navigate(`/decks/${id}`)}
      />
    )
  }

  return (
    <div className="h-screen h-[100dvh] flex flex-col bg-gradient-to-br from-slate-50 via-indigo-50/20 to-slate-50 text-slate-900 font-sans overflow-hidden relative">
      {/* Learning Mode Alert Toast */}
      <AnimatePresence>
        {learningModeAlert && learningModeAlert.visible && (
          <motion.div
            initial={{ opacity: 0, x: 200, scale: 0.9 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 200, scale: 0.9 }}
            className="fixed top-24 right-6 z-[1002] max-w-sm w-82 bg-white/95 backdrop-blur-xl border border-slate-100 shadow-[0_20px_50px_rgba(99,102,241,0.15)] rounded-[2rem] p-5 flex items-start gap-4 text-slate-900 transition-all duration-300"
          >
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 flex-shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 mb-1">
                <span className="text-[8px] font-black tracking-widest uppercase px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-600">
                  SMART LEARNING
                </span>
              </div>
              <p className="font-bold text-xs leading-relaxed pr-2 text-slate-600">
                {learningModeAlert.message}
              </p>
            </div>

            <button
              onClick={() => setLearningModeAlert(prev => prev ? { ...prev, visible: false } : null)}
              className="absolute top-4 right-4 w-6 h-6 flex items-center justify-center rounded-full hover:bg-slate-50 text-slate-400 hover:text-slate-600 transition-all"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {(() => {
        const rawPipeline: PipelineStepStatus[] = roadmapStatus?.pipeline || [
          {
            type: 'mcq' as any,
            label: 'Multiple Choice MCQ',
            daily_count: session?.questions?.length || 15,
            done: false,
            url: `/practice/${id}/mcq`,
            progress: {}
          }
        ];

        const subCurr = Object.keys(practiceAnswers).length;
        const subTotal = session?.total_cards || session?.pagination?.total || session?.questions?.length || 15;
        const activePercent = subTotal > 0 ? Math.min(100, Math.round((subCurr / subTotal) * 100)) : 0;

        const answeredCount = Object.keys(practiceAnswers).length;
        const correctCount = Object.entries(practiceAnswers).filter(([idxStr, optIdx]) => {
          const q = session?.questions?.[Number(idxStr)];
          return q && (q.correct_index === optIdx || q.correct_option === optIdx);
        }).length;
        const totalCards = session?.total_cards || session?.pagination?.total || session?.questions?.length || 0;
        const cardsRemaining = Math.max(0, totalCards - currentIndex - 1);

        return (
          <FlashcardHeader
            isHeaderSurging={isHeaderSurging}
            activePercent={activePercent}
            pipeline={rawPipeline}
            displayStepIdx={roadmapStatus?.current_step_index || 0}
            allDone={Boolean(isRoadmapAllDone)}
            deckId={id || ''}
            deckTitle={session?.sub_group ? `${session.title || 'Practice'} • ${session.sub_group.value === '__empty__' ? '(Uncategorized)' : session.sub_group.value}` : (session?.title || session?.deck_title || session?.quiz_title || 'Practice')}
            subCurr={subCurr}
            subTotal={subTotal}
            streakCount={roadmapStatus?.streak || gamify.streak || 0}
            timeMode={timeMode as any}
            scoreMode={scoreMode as any}
            initialTodayTime={initialTodayTime}
            initialAllTimeTime={initialAllTimeTime}
            showFeedback={showFeedback}
            currentIndex={currentIndex}
            xp={gamify.xp}
            todayXP={initialTodayXP + sessionXP}
            sessionXP={sessionXP}
            answeredCount={answeredCount}
            correctCount={correctCount}
            totalCards={totalCards}
            cardsRemaining={cardsRemaining}
            activeMode={subMode || practiceSubMode || 'mcq'}
            isRandom={randomEnabled}
            onToggleOrder={() => handleToggleRandom()}
            onSurgeChange={setIsHeaderSurging}
            onViewModeChange={setHeaderViewMode}
            onExit={() => navigate('/')}
            onToggleTimeMode={toggleTimeMode}
            onToggleScoreMode={toggleScoreMode}
            formatHeaderTime={formatHeaderTime}
            onOpenStudyConsole={() => setIsQuickControlsOpen(true)}
            xpFloat={xpFloat}
            badgeMessage={badgeMessage}
            badgeVisible={badgeVisible}
          />
        );
      })()}

      <main className="flex-1 flex w-full max-w-none justify-center gap-3 lg:gap-4 2xl:gap-8 px-2 lg:px-4 2xl:px-10 md:py-2.5 2xl:py-3 short:md:py-1.5 py-2 overflow-hidden">
        <aside className="hidden xl:flex w-[290px] 2xl:w-[440px] flex-shrink-0 flex-col overflow-hidden bg-white border border-slate-100 rounded-[2.5rem] shadow-sm">
          {showFeedback ? (
            <FeedbackArea
              showFeedback={showFeedback}
              activeFeedbackTab={activeFeedbackTab}
              setActiveFeedbackTab={setActiveFeedbackTab}
              selectedChoiceData={selectedChoiceData}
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
              isMobile={false}
              handleEditCurrentTab={handleEditCurrentTab}
              isCopyMenuOpen={isCopyMenuOpen}
              setIsCopyMenuOpen={setIsCopyMenuOpen}
              copyCurrentTabContent={copyCurrentTabContent}
              isCopied={isCopied}
              handleNext={handleNext}
              deckInfo={session}
            />
          ) : (
            <div className="flex flex-col h-full bg-slate-50/40">
              {/* Header */}
              <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-white sticky top-0 z-10">
                <span className="text-[11px] font-black text-slate-500 uppercase tracking-[0.3em]">
                  {mainTab === 'practice' ? "Practice Details" : "Review & Goals"}
                </span>
                {activeGoal && activeMode !== 'review' && (
                  <span className={cn(
                    "text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider shadow-sm",
                    activeGoal.is_target_met 
                      ? "bg-emerald-100 text-emerald-700 border border-emerald-200" 
                      : "bg-amber-100 text-amber-700 border border-amber-200"
                  )}>
                    {activeGoal.is_target_met ? "Goal Reached" : "In Progress"}
                  </span>
                )}
              </div>
              
              <div className="flex-1 flex flex-col p-5 gap-4 overflow-y-auto">
                {/* 2. Personal Achievement & Streak Card */}
                <div className="bg-white p-5 rounded-[2rem] border border-slate-100 shadow-sm space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-orange-50 flex items-center justify-center text-orange-500">
                        <Flame className="w-4.5 h-4.5" />
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-700">Learning Streak</h4>
                        <p className="text-[10px] text-slate-400 font-medium">Consecutive days</p>
                      </div>
                    </div>
                    <span className="text-xs font-black text-orange-600 bg-orange-50 px-2.5 py-1 rounded-xl border border-orange-100 shadow-sm">
                      {gamify.streak} days 🔥
                    </span>
                  </div>

                  <div className="pt-3 border-t border-slate-50 space-y-3">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-bold text-slate-600">Level {gamify.level}</span>
                      <span className="font-bold text-slate-400">{gamify.xp % 1000} / 1000 XP</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div 
                        className="h-full bg-orange-400 rounded-full"
                        style={{ width: `${(gamify.xp % 1000) / 10}%` }}
                      />
                    </div>
                    <p className="text-[10px] text-slate-400 font-medium">
                      {1000 - (gamify.xp % 1000)} XP more to reach level {gamify.level + 1}!
                    </p>
                  </div>
                </div>

                {/* 3. Leaderboard Recommendation Card */}
                <div className="bg-white p-5 rounded-[2rem] border border-slate-100 shadow-sm space-y-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-amber-50 flex items-center justify-center text-amber-500">
                      <Trophy className="w-4.5 h-4.5" />
                    </div>
                    <div>
                      <h4 className="text-xs font-black text-slate-700">
                        Leaderboard ({leaderboardType === 'xp' ? 'XP' : leaderboardType === 'streak' ? 'Streak' : leaderboardType === 'questions' ? 'Questions' : 'Accuracy'})
                      </h4>
                      <p className="text-[10px] text-slate-400 font-medium">
                        Top ranking ({leaderboardTimeFilter === 'today' ? 'today' : leaderboardTimeFilter === 'week' ? 'this week' : leaderboardTimeFilter === 'month' ? 'this month' : 'all time'})
                      </p>
                    </div>
                  </div>

                  {/* Metric Switcher */}
                  <div className="flex bg-slate-50 p-0.5 rounded-xl border border-slate-100 overflow-x-auto no-scrollbar gap-0.5">
                    {(['xp', 'streak', 'questions', 'accuracy'] as const).map((type) => (
                      <button
                        key={type}
                        onClick={() => setLeaderboardType(type)}
                        className={cn(
                          "flex-1 py-1 px-1.5 rounded-lg text-[8px] font-black uppercase tracking-wider transition-all whitespace-nowrap text-center",
                          leaderboardType === type 
                            ? "bg-white text-indigo-650 shadow-sm border border-slate-100/50" 
                            : "text-slate-400 hover:text-indigo-650"
                        )}
                      >
                        {type === 'xp' ? 'XP' : type === 'streak' ? 'Streak' : type === 'questions' ? 'Questions' : 'Accuracy'}
                      </button>
                    ))}
                  </div>

                  {/* Time Filter Switcher */}
                  <div className="flex bg-slate-50 p-0.5 rounded-xl border border-slate-100 overflow-x-auto no-scrollbar gap-0.5">
                    {(['today', 'week', 'month', 'all_time'] as const).map((filter) => (
                      <button
                        key={filter}
                        onClick={() => setLeaderboardTimeFilter(filter)}
                        className={cn(
                          "flex-1 py-1 px-1.5 rounded-lg text-[8px] font-black uppercase tracking-wider transition-all whitespace-nowrap text-center",
                          leaderboardTimeFilter === filter 
                            ? "bg-slate-900 text-white shadow-sm" 
                            : "text-slate-400 hover:text-slate-700"
                        )}
                      >
                        {filter === 'today' ? 'Today' : filter === 'week' ? 'This Week' : filter === 'month' ? 'This Month' : 'All Time'}
                      </button>
                    ))}
                  </div>

                  {/* Mini Leaderboard List */}
                  {isLeaderboardLoading ? (
                    <p className="text-[10px] text-slate-400 text-center py-4 font-bold animate-pulse">Loading leaderboard...</p>
                  ) : xpLeaderboard.list && xpLeaderboard.list.length > 0 ? (
                    <div className="space-y-1.5 py-1">
                      {xpLeaderboard.list.slice(0, 3).map((u: any, idx: number) => {
                        const displayValue = u.user_id === user?.id ? xpLeaderboard.user_value : u.value;
                        const unit = getUnitName(leaderboardType);
                        return (
                        <div 
                          key={u.user_id} 
                          className={cn(
                            "flex items-center justify-between p-2 rounded-2xl border transition-all text-xs",
                            u.user_id === user?.id 
                              ? "bg-indigo-50/50 border-indigo-100 font-black text-indigo-950" 
                              : "bg-slate-50/30 border-transparent text-slate-700"
                          )}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-base">
                              {idx === 0 ? "🥇" : idx === 1 ? "🥈" : "🥉"}
                            </span>
                            <span className="font-bold truncate text-[11px] uppercase">
                              {u.full_name || u.username}
                            </span>
                            <span className="text-[9px] text-slate-400 font-medium">
                              Lv.{u.user_id === user?.id ? gamify.level : u.level}
                            </span>
                          </div>
                          <span className="font-black text-[11px] text-slate-900 shrink-0">
                            {displayValue.toLocaleString()} {unit}
                          </span>
                        </div>
                      )})}
                      
                      {/* Show user if they are not in Top 3 */}
                      {userRank > 3 && (() => {
                        const currentUserObj = xpLeaderboard.list.find((u: any) => u.user_id === user?.id) || {
                          full_name: user?.username || "",
                          level: gamify.level,
                          value: xpLeaderboard.user_value
                        };
                        const unit = getUnitName(leaderboardType);
                        return (
                          <>
                            <div className="text-center text-[10px] font-black text-slate-300 tracking-widest leading-none my-1">•••</div>
                            <div className="flex items-center justify-between p-2 rounded-2xl border bg-indigo-50 border-indigo-100 font-black text-indigo-950 text-xs">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-black text-indigo-650 w-5 text-center text-[10px]">
                                  #{userRank}
                                </span>
                                <span className="font-bold truncate text-[11px] uppercase">
                                  {currentUserObj.full_name || currentUserObj.username}
                                </span>
                                <span className="text-[9px] text-indigo-400 font-medium">
                                  Lv.{gamify.level}
                                </span>
                              </div>
                              <span className="font-black text-[11px] text-indigo-600 shrink-0">
                                {xpLeaderboard.user_value.toLocaleString()} {unit}
                              </span>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  ) : (
                    <p className="text-[10px] text-slate-400 text-center py-2">No leaderboard data yet.</p>
                  )}

                  <div className="p-3 bg-amber-50/50 rounded-2xl border border-amber-100/50">
                    <p className="text-[11px] text-slate-600 leading-relaxed font-semibold">
                      {leaderboardMsg}
                    </p>
                  </div>
                </div>

                {/* 4. Session Quick Stats */}
                <div className="bg-slate-100/50 p-4 rounded-[1.75rem] border border-slate-100 space-y-3">
                  <div className="flex justify-between text-[9px] font-black text-slate-400 uppercase tracking-wider">
                    <span>Current Session</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="bg-white p-2.5 rounded-xl border border-slate-100 shadow-sm">
                      <span className="block font-black text-slate-700">
                        {mainTab === 'practice' ? Object.keys(practiceAnswers).length : Object.keys(sessionAnswers).length}
                      </span>
                      <span className="text-[8px] font-bold text-slate-400 uppercase">Answered</span>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-slate-100 shadow-sm text-emerald-600">
                      <span className="block font-black">
                        {mainTab === 'practice' ? (
                          Object.entries(practiceAnswers).filter(([idx, ansIdx]) => {
                            const q = session?.questions?.[Number(idx)];
                            if (!q || !q.practice) return false;
                            if (baseMode === 'typing') return ansIdx === 3;
                            return ansIdx === q.practice.correct_index;
                          }).length
                        ) : (
                          Object.entries(sessionAnswers).filter(([idx, optIdx]) => {
                            const q = session.questions[Number(idx)];
                            if (!q) return false;
                            const ratingVal = Array.isArray(optIdx) 
                              ? optIdx[optIdx.length - 1] 
                              : (typeof optIdx === 'number' ? optIdx : 0);
                            return q.options && q.options.length > 0
                              ? q.options[ratingVal]?.is_correct
                              : ratingVal > 1; // 1 (Again) is Wrong, 2/3/4 are Correct
                          }).length
                        )}
                      </span>
                      <span className="text-[8px] font-bold text-emerald-400 uppercase">Correct</span>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-slate-100 shadow-sm text-rose-600">
                      <span className="block font-black">
                        {mainTab === 'practice' ? (
                          Object.keys(practiceAnswers).length - Object.entries(practiceAnswers).filter(([idx, ansIdx]) => {
                            const q = session?.questions?.[Number(idx)];
                            if (!q || !q.practice) return false;
                            if (baseMode === 'typing') return ansIdx === 3;
                            return ansIdx === q.practice.correct_index;
                          }).length
                        ) : (
                          Object.keys(sessionAnswers).length - Object.entries(sessionAnswers).filter(([idx, optIdx]) => {
                            const q = session.questions[Number(idx)];
                            if (!q) return false;
                            const ratingVal = Array.isArray(optIdx) 
                              ? optIdx[optIdx.length - 1] 
                              : (typeof optIdx === 'number' ? optIdx : 0);
                            return q.options && q.options.length > 0
                              ? q.options[ratingVal]?.is_correct
                              : ratingVal > 1;
                          }).length
                        )}
                      </span>
                      <span className="text-[8px] font-bold text-rose-400 uppercase">Wrong</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </aside>

        <div className="w-full max-w-4xl min-w-0 flex flex-col overflow-hidden h-full">
          <div className="flex-1 flex flex-col overflow-hidden md:pr-2 md:pb-2 pr-0 pb-0 xl:pb-0">


            <AnimatePresence mode="wait">
              <motion.div
                key={currentIndex}
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="flex-1 flex flex-col h-full w-full min-h-0"
              >
                {mainTab === 'practice' && practiceDisabled ? (
                  renderPracticeLockScreen()
                ) : mainTab === 'practice' && (practiceNeedsSetup || subMode === 'setting') ? (
                  <PracticeSetupScreen
                    practiceSubMode={baseMode as any}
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
                ) : (
                  <div className="perspective-1000 w-full h-full flex-1 relative min-h-0">
                    <div
                      className="preserve-3d w-full h-full relative transition-transform duration-700 ease-out-quint"
                      style={{
                        transform: isFlipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
                        transformStyle: 'preserve-3d',
                      }}
                    >
                      {/* FRONT SIDE */}
                      <div
                        className="absolute inset-0 backface-hidden bg-white md:rounded-[2rem] rounded-[1.25rem] border border-slate-100 px-4 md:px-6 2xl:px-8 pt-1.5 md:pt-2 pb-3 md:pb-3.5 short:md:pb-2 flex flex-col justify-between shadow-2xl shadow-indigo-100/40"
                        style={{
                          backfaceVisibility: 'hidden',
                          transform: 'none',
                          WebkitFontSmoothing: 'antialiased',
                          MozOsxFontSmoothing: 'grayscale',
                          pointerEvents: 'auto',
                          zIndex: isFlipped ? 1 : 2,
                          visibility: isFlipped ? 'hidden' : 'visible',
                          transition: 'visibility 0s ' + (isFlipped ? '0.7s' : '0s'),
                        }}
                      >
                        {/* Top Stats Banner */}
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-black tracking-widest text-indigo-600 bg-indigo-50 px-3 py-1.5 rounded-xl border border-indigo-100 uppercase shadow-sm">
                              FRONT CARD
                            </span>
                            <span className="text-[10px] font-black tracking-wider text-white bg-indigo-500 px-3 py-1.5 rounded-xl border border-indigo-600 shadow-sm">
                              {currentQuestion?.original_index ?? (currentIndex + 1)}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {currentQuestion && getMasteryPill(currentQuestion)}
                          </div>
                        </div>

                        {/* Word / Question Content */}
                        <div className="flex-1 overflow-y-auto custom-scrollbar my-2 py-2 flex flex-col">
                          <div className={cn(
                            "w-full flex flex-col gap-6",
                            frontValign === 'top' ? "mt-0 mb-auto" : "my-auto",
                            frontHalign === 'center' ? "items-center text-center" : "items-start text-left"
                          )}>
                            {(showImages as any === 'always' || showImages as any === 'front' || showImages as any === true || showImages as any === 'true') && (currentQuestion?.front_img || currentQuestion?.others?.front_img) && (
                              <img
                                src={resolveMediaUrl(currentQuestion.front_img || currentQuestion.others?.front_img) || undefined}
                                alt="Front Visual"
                                className="max-h-40 md:max-h-48 short:md:max-h-32 object-contain rounded-3xl border border-slate-100/80 shadow-md bg-slate-50/50 p-1.5 animate-in zoom-in-95 duration-500 cursor-zoom-in hover:opacity-95 transition-opacity"
                                onClick={() => setZoomedImage(resolveMediaUrl(currentQuestion.front_img || currentQuestion.others?.front_img) || null)}
                              />
                            )}
                            <div 
                              className={cn(
                                "font-black text-slate-800 tracking-tight leading-normal max-w-2xl markdown-content whitespace-pre-wrap flex flex-col",
                                frontHalign === 'center' ? "items-center text-center" : "items-start text-left"
                              )}
                              style={{
                                fontSize: getFrontFontSizeStyle(frontFontSize)
                              }}
                            >
                              <ReactMarkdown
                                remarkPlugins={[remarkGfm]}
                                rehypePlugins={[rehypeRaw]}
                                components={{
                                  ...MarkdownComponents,
                                  p: ({ children }) => <p className="mb-2 last:mb-0 whitespace-pre-wrap">{children}</p>
                                }}
                              >
                                {parseBBCodeToHtml(formatFrontText(currentQuestion?.content || ''))}
                              </ReactMarkdown>
                            </div>
                          </div>
                        </div>

                        {/* Bottom Hint */}
                        <div className="flex flex-col items-center justify-center gap-2">
                          <span className="text-[10px] font-black text-indigo-500 tracking-[0.2em] uppercase animate-pulse">
                            Click card or press Space to reveal answer
                          </span>
                          {currentQuestion?.fsrs?.due && (
                            <span className="text-[8px] font-bold text-slate-400">
                              Next due: {parseUTCDate(currentQuestion.fsrs.due).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* BACK SIDE */}
                      <div
                        onClick={(e) => {
                          const target = e.target as HTMLElement;
                          if (target.closest('button') || target.closest('a') || target.closest('input') || target.closest('textarea') || target.closest('[data-no-flip]')) {
                            return;
                          }
                          if (window.getSelection() && window.getSelection()!.toString().length > 0) {
                            return;
                          }
                          setIsFlipped(false);
                        }}
                        className="absolute inset-0 backface-hidden bg-white md:rounded-[2rem] rounded-[1.25rem] border border-slate-200 px-4 md:px-8 pt-1.5 md:pt-2 pb-3 md:pb-4 flex flex-col justify-between shadow-2xl shadow-indigo-100/40 cursor-pointer"
                        style={{
                          backfaceVisibility: 'hidden',
                          transform: 'rotateY(180deg)',
                          WebkitFontSmoothing: 'antialiased',
                          MozOsxFontSmoothing: 'grayscale',
                          pointerEvents: 'auto',
                          zIndex: isFlipped ? 2 : 1,
                          visibility: isFlipped ? 'visible' : 'hidden',
                          transition: 'visibility 0s ' + (isFlipped ? '0s' : '0.7s'),
                        }}
                      >
                        {/* Top Banner */}
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-black tracking-widest text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-100 uppercase shadow-sm">
                              BACK CARD
                            </span>
                            <span className="text-[10px] font-black tracking-wider text-white bg-indigo-500 px-3 py-1.5 rounded-xl border border-indigo-600 shadow-sm">
                              {currentIndex + 1}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {currentQuestion && getMasteryPill(currentQuestion)}
                          </div>
                        </div>

                        {/* Definition & explanation */}
                        <div className="flex-1 overflow-y-auto custom-scrollbar my-3 md:my-4 flex flex-col pr-1 md:pr-2">
                          <div className={cn(
                            "w-full flex flex-col gap-3 md:gap-4",
                            backValign === 'top' ? "mt-0 mb-auto" : "my-auto",
                            backHalign === 'center' ? "items-center text-center" : "items-start text-left"
                          )}>
                            {/* Show the correct options or direct explanation */}
                            {currentQuestion?.options && currentQuestion.options.length > 0 && (
                              <div className={cn("space-y-2 w-full", backHalign === 'center' ? "flex justify-center" : "")}>
                                <div className="md:p-6 p-4 rounded-3xl bg-emerald-50/50 border border-emerald-100/80 flex items-start gap-4 w-full">
                                  <div className="w-8 h-8 rounded-xl bg-emerald-500 flex items-center justify-center text-white font-black text-lg shadow-md shrink-0 mt-0.5">
                                    ✓
                                  </div>
                                  <div 
                                    className={cn(
                                      "text-slate-800 font-extrabold text-2xl md:text-3xl lg:text-4xl leading-snug markdown-content flex-1 whitespace-pre-wrap",
                                      backHalign === 'center' ? "text-center" : "text-left"
                                    )}
                                    style={{ textAlign: backHalign === 'center' ? 'center' : 'left' }}
                                  >
                                    <ReactMarkdown
                                      remarkPlugins={[remarkGfm]}
                                      rehypePlugins={[rehypeRaw]}
                                      components={{
                                        ...MarkdownComponents,
                                        p: ({ children }) => (
                                          <p 
                                            className={cn("mb-2 last:mb-0 whitespace-pre-wrap w-full", backHalign === 'center' ? "text-center" : "text-left")}
                                            style={{ textAlign: backHalign === 'center' ? 'center' : 'left' }}
                                          >
                                            {children}
                                          </p>
                                        )
                                      }}
                                    >
                                      {parseBBCodeToHtml(currentQuestion.options.find(o => o.is_correct)?.content || "Definition revealed.")}
                                    </ReactMarkdown>
                                  </div>
                                </div>
                              </div>
                            )}

                            {(showImages as any === 'always' || showImages as any === 'back' || showImages as any === true || showImages as any === 'true') && (currentQuestion?.back_img || currentQuestion?.others?.back_img) && (
                              <div className="space-y-2 flex justify-center w-full">
                                <img
                                  src={resolveMediaUrl(currentQuestion.back_img || currentQuestion?.others?.back_img) || undefined}
                                  alt="Back Visual"
                                  className="max-h-40 md:max-h-48 short:md:max-h-32 object-contain rounded-3xl border border-slate-100/80 shadow-md bg-slate-50/50 p-1.5 animate-in zoom-in-95 duration-500 cursor-zoom-in hover:opacity-95 transition-opacity"
                                  onClick={() => setZoomedImage(resolveMediaUrl(currentQuestion.back_img || currentQuestion?.others?.back_img) || null)}
                                />
                              </div>
                            )}

                            {currentQuestion?.explanation && (
                              <div 
                                className={cn("w-full bg-white flex flex-col min-h-0", backHalign === 'center' ? "text-center items-center" : "text-left items-start")}
                                style={{ textAlign: backHalign === 'center' ? 'center' : 'left' }}
                              >
                                <div 
                                  className={cn(
                                    "text-slate-700 font-bold text-xl md:text-2xl leading-relaxed markdown-content w-full whitespace-pre-wrap",
                                    backHalign === 'center' ? "text-center" : "text-left"
                                  )}
                                  style={{ textAlign: backHalign === 'center' ? 'center' : 'left' }}
                                >
                                  <ReactMarkdown
                                    remarkPlugins={[remarkGfm]}
                                    rehypePlugins={[rehypeRaw]}
                                    components={{
                                      ...MarkdownComponents,
                                      p: ({ children }) => (
                                        <p 
                                          className={cn("mb-2 last:mb-0 whitespace-pre-wrap w-full", backHalign === 'center' ? "text-center" : "text-left")}
                                          style={{ textAlign: backHalign === 'center' ? 'center' : 'left' }}
                                        >
                                          {children}
                                        </p>
                                      )
                                    }}
                                  >
                                    {parseBBCodeToHtml(currentQuestion.explanation)}
                                  </ReactMarkdown>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Card Answer Frequency & Statistics Bar */}
                        {(() => {
                          const sessionRatings = Array.isArray(sessionAnswers[currentIndex])
                            ? (sessionAnswers[currentIndex] as number[])
                            : (typeof sessionAnswers[currentIndex] === 'number' ? [sessionAnswers[currentIndex] as number] : []);

                          const stats = currentQuestion?.stats || {
                            total: 0,
                            correct: 0,
                            wrong: 0,
                            avg_time: 0,
                            again_count: 0,
                            hard_count: 0,
                            good_count: 0,
                            easy_count: 0
                          };
                          const allTimeTotal = stats.total || 0;
                          const allTimeCorrect = stats.correct || 0;
                          const allTimeWrong = stats.wrong || 0;
                          const allTimeAccuracy = allTimeTotal > 0 ? Math.round((allTimeCorrect / allTimeTotal) * 100) : 0;

                          return showFsrs ? (
                            <div className="md:mt-3 mt-1.5 p-2.5 bg-slate-50/50 rounded-2xl border border-slate-100 flex flex-col gap-1.5 w-full">
                              <div className="flex items-center justify-between text-[8px] font-black text-slate-400 uppercase tracking-widest px-1">
                                <span>Card Performance Stats</span>
                                <span>{allTimeTotal} reviews {allTimeTotal > 0 && `(Accuracy: ${allTimeAccuracy}%)`}</span>
                              </div>

                              <div className="grid grid-cols-4 gap-2">
                                <div className="flex flex-col items-center justify-center p-1.5 rounded-xl bg-rose-50/80 border border-rose-100/50 text-rose-600 shadow-sm">
                                  <span className="text-[8px] font-black tracking-wider uppercase">Again</span>
                                  <span className="text-xs font-black">{stats.again_count || 0}</span>
                                </div>
                                <div className="flex flex-col items-center justify-center p-1.5 rounded-xl bg-amber-50/80 border border-amber-100/50 text-amber-600 shadow-sm">
                                  <span className="text-[8px] font-black tracking-wider uppercase">Hard</span>
                                  <span className="text-xs font-black">{stats.hard_count || 0}</span>
                                </div>
                                <div className="flex flex-col items-center justify-center p-1.5 rounded-xl bg-indigo-50/80 border border-indigo-100/50 text-indigo-600 shadow-sm">
                                  <span className="text-[8px] font-black tracking-wider uppercase">Good</span>
                                  <span className="text-xs font-black">{stats.good_count || 0}</span>
                                </div>
                                <div className="flex flex-col items-center justify-center p-1.5 rounded-xl bg-emerald-50/80 border border-emerald-100/50 text-emerald-600 shadow-sm">
                                  <span className="text-[8px] font-black tracking-wider uppercase">Easy</span>
                                  <span className="text-xs font-black">{stats.easy_count || 0}</span>
                                </div>
                              </div>
                            </div>
                          ) : null;
                        })()}

                        {/* FSRS Stats Row */}
                        {showFsrs && currentQuestion?.fsrs && (() => {
                          const stateLabels = ['New', 'Learning', 'Review', 'Relearning'];
                          const stateColors = [
                            'bg-blue-500/10 text-blue-600 border-blue-500/20 shadow-sm shadow-blue-500/5',
                            'bg-amber-500/10 text-amber-600 border-amber-500/20 shadow-sm shadow-amber-500/5',
                            'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 shadow-sm shadow-emerald-500/5',
                            'bg-rose-500/10 text-rose-600 border-rose-500/20 shadow-sm shadow-rose-500/5'
                          ];
                          const stateDots = [
                            'bg-blue-500 shadow-blue-500/50',
                            'bg-amber-500 shadow-amber-500/50',
                            'bg-emerald-50 shadow-emerald-500/50',
                            'bg-rose-500 shadow-rose-500/50'
                          ];
                          const stateIdx = currentQuestion.fsrs.state || 0;
                          
                          const firstLearnedInfo = formatRelativeTime(currentQuestion.fsrs.first_learned);
                          const lastReviewedInfo = formatRelativeTime(currentQuestion.fsrs.last_reviewed);
                          
                           return (
                             <div className="flex items-center justify-between bg-gradient-to-r from-slate-50/80 via-white to-slate-50/80 rounded-2xl px-1 py-1.5 sm:px-1.5 sm:py-2 border border-slate-100/90 text-[9px] font-bold shadow-[0_4px_20px_rgba(0,0,0,0.01),inset_0_1px_2px_rgba(255,255,255,0.6)] backdrop-blur-md w-full md:mt-3 mt-1.5 gap-0.5 sm:gap-1.5 animate-fadeIn">
                               {/* Overdue / Quá hạn */}
                               {(() => {
                                 const overdueInfo = formatOverdueTime(currentQuestion.fsrs?.due);
                                 return (
                                   <div className="flex flex-col items-center gap-0.5 flex-1 justify-center min-w-0 cursor-pointer select-none" title={overdueInfo.full}>
                                     <span className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-wider truncate">Overdue</span>
                                     <span className={cn(
                                       "px-1.5 py-0.5 rounded-lg border text-[9.5px] sm:text-[11px] font-black uppercase tracking-wider flex items-center gap-0.5 truncate transition-all duration-300 shadow-2xs",
                                       overdueInfo.overdue
                                         ? (overdueInfo.severe ? "bg-rose-500/10 text-rose-600 border-rose-500/25 shadow-rose-500/5" : "bg-amber-500/10 text-amber-600 border-amber-500/25 shadow-amber-500/5")
                                         : "bg-emerald-500/10 text-emerald-600 border-emerald-500/25 shadow-emerald-500/5"
                                     )}>
                                       {overdueInfo.overdue && (
                                         <span className={cn("w-1 h-1 rounded-full animate-ping", overdueInfo.severe ? "bg-rose-500" : "bg-amber-500")} />
                                       )}
                                       <span>{overdueInfo.relative}</span>
                                     </span>
                                   </div>
                                 );
                               })()}
                               <div className="w-px h-6 bg-gradient-to-b from-slate-100 via-slate-200/60 to-slate-100 flex-shrink-0" />
                           
                               {/* Stability */}
                               <div className="flex flex-col items-center gap-0.5 flex-1 justify-center min-w-0">
                                 <span className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-wider truncate">Stability</span>
                                 <span className="bg-indigo-50/40 text-indigo-600 border border-indigo-100/30 px-1.5 py-0.5 rounded-lg font-black text-[10px] sm:text-[11.5px] shadow-sm flex items-center gap-0.5 truncate">
                                   {currentQuestion.fsrs.stability ? (
                                     <>
                                       <span className="tracking-tight">{currentQuestion.fsrs.stability.toFixed(2)}</span>
                                       <span className="text-[8.5px] font-bold opacity-75">d</span>
                                     </>
                                   ) : (
                                     'none'
                                   )}
                                 </span>
                               </div>
                               <div className="w-px h-6 bg-gradient-to-b from-slate-100 via-slate-200/60 to-slate-100 flex-shrink-0" />
                           
                               {/* Difficulty */}
                               <div className="flex flex-col items-center gap-0.5 flex-1 justify-center min-w-0">
                                 <span className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-wider truncate">Difficulty</span>
                                 <span className="bg-purple-50/40 text-purple-600 border border-purple-100/30 px-1.5 py-0.5 rounded-lg font-black text-[10px] sm:text-[11.5px] shadow-sm flex items-center gap-0.5 truncate">
                                   {currentQuestion.fsrs.difficulty ? (
                                     <span className="tracking-tight">{currentQuestion.fsrs.difficulty.toFixed(2)}</span>
                                   ) : (
                                     'none'
                                   )}
                                 </span>
                               </div>
                               <div className="w-px h-6 bg-gradient-to-b from-slate-100 via-slate-200/60 to-slate-100 flex-shrink-0" />
                           
                               {/* First Learned */}
                               <div 
                                 className="flex flex-col items-center gap-0.5 flex-1 justify-center min-w-0 cursor-pointer select-none hover:opacity-80 transition-opacity"
                                 onClick={() => setShowAbsoluteFirst(!showAbsoluteFirst)}
                                 title={firstLearnedInfo.full}
                               >
                                 <span className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-wider truncate">First</span>
                                 <span className="bg-slate-100/60 text-slate-600 border border-slate-200/40 px-1.5 py-0.5 rounded-lg font-black text-[9.5px] sm:text-[11px] shadow-sm truncate">
                                   {showAbsoluteFirst ? firstLearnedInfo.full : firstLearnedInfo.relative}
                                 </span>
                               </div>
                               <div className="w-px h-6 bg-gradient-to-b from-slate-100 via-slate-200/60 to-slate-100 flex-shrink-0" />
                           
                               {/* Last Reviewed */}
                               <div 
                                 className="flex flex-col items-center gap-0.5 flex-1 justify-center min-w-0 cursor-pointer select-none hover:opacity-80 transition-opacity"
                                 onClick={() => setShowAbsoluteLast(!showAbsoluteLast)}
                                 title={lastReviewedInfo.full}
                               >
                                 <span className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-wider truncate">Last</span>
                                 <span className="bg-slate-100/60 text-slate-600 border border-slate-200/40 px-1.5 py-0.5 rounded-lg font-black text-[9.5px] sm:text-[11px] shadow-sm truncate">
                                   {showAbsoluteLast ? lastReviewedInfo.full : lastReviewedInfo.relative}
                                 </span>
                               </div>
                             </div>
                           );
                        })()}


                        {/* FSRS Buttons Grid (Visible inside card back, hidden after rating until it unlocks) */}
                        {isFlipped && !hasRated && (
                          <div className="grid grid-cols-4 gap-1.5 sm:gap-3 mt-4 relative z-[10]">
                            {/* AGAIN BUTTON */}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleReviewRating(1);
                              }}
                              className={getButtonClass(0)}
                            >
                              <span className={cn("text-[9px] sm:text-[10px] font-black tracking-wider transition-colors duration-200", hasRated && selectedOption === 0 ? "text-white" : "text-rose-500")}>AGAIN</span>
                              <span className={cn("text-[10.5px] sm:text-xs font-black transition-colors duration-200", hasRated && selectedOption === 0 ? "text-rose-100" : "text-rose-600")}>
                                {getFSRSIntervals(currentQuestion?.fsrs)?.[1] || "1m"}
                              </span>
                            </button>

                            {/* HARD BUTTON */}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleReviewRating(2);
                              }}
                              className={getButtonClass(1)}
                            >
                              <span className={cn("text-[9px] sm:text-[10px] font-black tracking-wider transition-colors duration-200", hasRated && selectedOption === 1 ? "text-white" : "text-amber-500")}>HARD</span>
                              <span className={cn("text-[10.5px] sm:text-xs font-black transition-colors duration-200", hasRated && selectedOption === 1 ? "text-amber-100" : "text-amber-600")}>
                                {getFSRSIntervals(currentQuestion?.fsrs)?.[2] || "5m"}
                              </span>
                            </button>

                            {/* GOOD BUTTON */}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleReviewRating(3);
                              }}
                              className={getButtonClass(2)}
                            >
                              <span className={cn("text-[9px] sm:text-[10px] font-black tracking-wider transition-colors duration-200", hasRated && selectedOption === 2 ? "text-white" : "text-indigo-500")}>GOOD</span>
                              <span className={cn("text-[10.5px] sm:text-xs font-black transition-colors duration-200", hasRated && selectedOption === 2 ? "text-indigo-100" : "text-indigo-600")}>
                                {getFSRSIntervals(currentQuestion?.fsrs)?.[3] || "10m"}
                              </span>
                            </button>

                            {/* EASY BUTTON */}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleReviewRating(4);
                              }}
                              className={getButtonClass(3)}
                            >
                              <span className={cn("text-[9px] sm:text-[10px] font-black tracking-wider transition-colors duration-200", hasRated && selectedOption === 3 ? "text-white" : "text-emerald-500")}>EASY</span>
                              <span className={cn("text-[10.5px] sm:text-xs font-black transition-colors duration-200", hasRated && selectedOption === 3 ? "text-emerald-100" : "text-emerald-600")}>
                                {getFSRSIntervals(currentQuestion?.fsrs)?.[4] || "4d"}
                              </span>
                            </button>
                          </div>
                        )}

                        {/* After rating: show colorful dynamic rated badge with real-time unlocking countdown */}
                        {isFlipped && hasRated && selectedOption !== null && selectedOption !== undefined && (() => {
                          const dueTimeStr = currentQuestion?.fsrs?.due;
                          let countdownStr = "";
                          if (dueTimeStr) {
                            const diff = parseUTCDate(dueTimeStr).getTime() - currentTime.getTime();
                            if (diff > 0) {
                              const secs = Math.floor(diff / 1000) % 60;
                              const mins = Math.floor(diff / (1000 * 60)) % 60;
                              const hours = Math.floor(diff / (1000 * 60 * 60)) % 24;
                              const days = Math.floor(diff / (1000 * 60 * 60 * 24));

                              const parts = [];
                              if (days > 0) parts.push(`${days}d`);
                              if (hours > 0 || days > 0) parts.push(`${hours}h`);
                              if (mins > 0 || hours > 0 || days > 0) parts.push(`${mins}m`);
                              parts.push(`${secs}s`);
                              countdownStr = parts.join(' ');
                            }
                          }

                          // Fallback interval label if the API response hasn't arrived/updated the due time yet
                          if (!countdownStr) {
                            const dynamicIntervals = getFSRSIntervals(currentQuestion?.fsrs);
                            if (selectedOption === 0) countdownStr = dynamicIntervals[1] || "1m";
                            else if (selectedOption === 1) countdownStr = dynamicIntervals[2] || "5m";
                            else if (selectedOption === 2) countdownStr = dynamicIntervals[3] || "10m";
                            else countdownStr = dynamicIntervals[4] || "4d";
                          }
                          return (
                            <div
                              className={cn(
                                "mt-4 flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-2xl border transition-all duration-300 font-bold min-h-[44px]",
                                selectedOption === 0 ? "bg-rose-50 border-rose-100 text-rose-600 animate-pulse" :
                                  selectedOption === 1 ? "bg-amber-50 border-amber-100 text-amber-600" :
                                    selectedOption === 2 ? "bg-indigo-50 border-indigo-100 text-indigo-600" :
                                      "bg-emerald-50 border-emerald-100 text-emerald-600"
                              )}
                            >
                              <div className="flex items-center gap-1.5 justify-center text-center">
                                <span className="text-xs sm:text-sm font-black tracking-wide">
                                  ✓ {selectedOption === 0 ? "AGAIN" : selectedOption === 1 ? "HARD" : selectedOption === 2 ? "GOOD" : "EASY"}
                                </span>
                                <span className="opacity-80 text-xs">
                                  — Unlocks in {countdownStr} ⏳
                                </span>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>

        {/* Sidebar */}
        <aside className="hidden lg:flex w-[280px] 2xl:w-[420px] flex-shrink-0 flex-col min-h-0 overflow-hidden">
          <div className="flex-1 bg-white border border-slate-100 rounded-[2.5rem] p-6 shadow-sm flex flex-col overflow-hidden">
            <h4 className="text-[8px] font-black text-slate-300 uppercase tracking-[0.3em] mb-4 flex-shrink-0">
              {mainTab === 'practice' ? 'PRACTICE STATS' : 'CARD MAP'}
            </h4>
            <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar pb-4">
              {mainTab === 'practice' ? (
                renderPracticeStats()
              ) : (
                <>
                  {renderSessionStats()}
                  <QuestionMapGrid
                    questions={session.questions}
                    mainTab={mainTab}
                    practiceAnswers={practiceAnswers}
                    sessionAnswers={sessionAnswers}
                    currentIndex={currentIndex}
                    navigateToQuestion={navigateToQuestion}
                    setIsMapOpen={setIsMapOpen}
                    filterMode={mobileMapFilterMode}
                    setFilterMode={setMobileMapFilterMode}
                    subLessonGrouping={session?.practice_settings?.sub_lesson_grouping}
                  />
                </>
              )}
            </div>
          </div>
        </aside>
      </main>

      {!shouldShowRoadmapTestSummary && (mainTab !== 'practice' || (mainTab === 'practice' && !practiceNeedsSetup)) && (
        <PracticeBottomBar
          activeBottomTab={activeBottomTab}
          showBottomNavTabs={showBottomNavTabs}
          mainTab={mainTab}
          baseMode={baseMode}
          typingInput={typingInput}
          setTypingInput={setTypingInput}
          onCheckTyping={handleTypingAnswer}
          currentIndex={currentIndex}
          practiceAnswers={practiceAnswers}
          sessionAnswers={sessionAnswers}
          currentQuestion={currentQuestion}
          currentPracticeData={currentPracticeData}
          isFlipped={isFlipped}
          hasRated={hasRated}
          justAnswered={justAnswered}
          showFeedback={showFeedback}
          onOpenSettings={() => setIsQuickControlsOpen(true)}
          onPlayAudio={async () => {
            if (mainTab === 'practice') {
              if (showFeedback) {
                speakPracticeQuestionAndAnswer();
              } else {
                const practiceData = currentPracticeData;
                if (practiceData) {
                  const { question: qText } = practiceData;
                  speakWithEdgeTTS(qText);
                }
              }
            } else {
              await playCardAudio(isFlipped ? 'back' : 'front');
            }
          }}
          onOpenFeedback={() => {
            if (currentQuestion) {
              setPreviewInsightCard(currentQuestion);
            }
          }}
          onNext={() => handleNext()}
          onFlip={() => {
            const nextFlipped = !isFlipped;
            setIsFlipped(nextFlipped);
            if (nextFlipped) {
              setShowFeedback(true);
              setJustAnswered(true);
            }
          }}
          onTabChange={(tab) => {
            if (tab === 'map') {
              setIsStatsOpen(false);
              setIsMapOpen(true);
            } else if (tab === 'flashcard') {
              setIsMapOpen(false);
              setIsStatsOpen(false);
            } else if (tab === 'stats') {
              setIsMapOpen(false);
              setIsStatsOpen(true);
            }
          }}
        />
      )}


      {/* ✅ SESSION COMPLETE SUMMARY MODAL */}
      <PlaySessionSummary
        isOpen={isSessionSummaryOpen}
        onClose={() => setIsSessionSummaryOpen(false)}
        sessionAnswers={sessionAnswers}
        questions={session?.questions || []}
        sessionXP={sessionXP}
        milestonesHit={milestonesHit}
        onNavigateToDeck={() => navigate(`/decks/${id}`)}
      />

      {/* Mobile Question Map Modal */}
      <QuestionMapModal
        isOpen={isMapOpen}
        onClose={() => setIsMapOpen(false)}
        questions={session?.questions || []}
        mainTab={mainTab}
        practiceAnswers={practiceAnswers}
        sessionAnswers={sessionAnswers}
        currentIndex={currentIndex}
        navigateToQuestion={navigateToQuestion}
        filterMode={mobileMapFilterMode}
        setFilterMode={setMobileMapFilterMode}
        getFilteredCount={getFilteredCount}
        subLessonGrouping={session?.practice_settings?.sub_lesson_grouping}
      />

      {/* Mobile Stats Drawer */}
      <PlayStatsDrawer
        isOpen={isStatsOpen}
        onClose={() => setIsStatsOpen(false)}
        activeStatsTab={activeStatsTab}
        setActiveStatsTab={setActiveStatsTab}
        dailyComparisonData={dailyComparisonData || []}
        dailyComparisonAvg={dailyComparisonAvg}
        isDailyComparisonLoading={isDailyComparisonLoading}
        activeGoal={activeGoal}
        activeMode={activeMode}
        gamify={gamify}
        xpLeaderboard={xpLeaderboard}
        userRank={userRank}
        leaderboardMsg={leaderboardMsg}
        user={user}
        currentCard={currentQuestion}
        currentIndex={currentIndex}
        session={session}
        onOpenCardHub={() => setPreviewInsightCard(currentQuestion)}
        practiceStatsNode={mainTab === 'practice' && renderPracticeStats()}
        sessionStatsNode={
          <div className="grid grid-cols-3 gap-2 text-center text-xs text-slate-700">
            <div className="bg-white p-2.5 rounded-xl border border-slate-100 shadow-sm">
              <span className="block font-black">
                {mainTab === 'practice' ? Object.keys(practiceAnswers).length : Object.keys(sessionAnswers).length}
              </span>
              <span className="text-[8px] font-bold text-slate-400 uppercase">Answered</span>
            </div>
            <div className="bg-white p-2.5 rounded-xl border border-slate-100 shadow-sm text-emerald-600">
              <span className="block font-black">
                {mainTab === 'practice' ? practiceCorrectCount : Object.values(sessionAnswers).filter(Boolean).length}
              </span>
              <span className="text-[8px] font-bold text-slate-400 uppercase">Correct</span>
            </div>
            <div className="bg-white p-2.5 rounded-xl border border-slate-100 shadow-sm text-rose-500">
              <span className="block font-black">
                {mainTab === 'practice' 
                  ? (practiceTotalAnswered - practiceCorrectCount) 
                  : Object.values(sessionAnswers).filter(x => !x).length
                }
              </span>
              <span className="text-[8px] font-bold text-slate-400 uppercase">Incorrect</span>
            </div>
          </div>
        }
      />

      {/* ⚡ LIMITLESS MODE SCREEN FLASH OVERLAY */}
      <OverdriveStrikeOverlay isVisible={isLimitlessStrike} />

      {/* Exit Confirmation Modal */}
      <QuitSessionModal
        isOpen={isQuitModalOpen}
        onClose={() => setIsQuitModalOpen(false)}
        onConfirmQuit={() => navigate(`/decks/${id}`)}
      />

      {/* Choice Preview Modal when clicking options post-answer */}
      {/* Learning Insights Modal when clicking MCQ options */}
      <LearningInsightsModal
        card={previewInsightCard}
        onClose={() => setPreviewInsightCard(null)}
        allQuestions={allSessionAndPoolQuestions}
        onSelectCard={(c) => setPreviewInsightCard(c)}
        canEdit={canEdit}
        onEditCard={(c) => {
          openEditModal(c)
        }}
        insightsColumns={
          (modeSettings as any)?.insight_columns ??
          (modeSettings as any)?.insights_columns ??
          session?.practice_settings?.insight_columns ??
          session?.practice_settings?.insights_columns ??
          session?.creator_settings?.insight_columns ??
          session?.creator_settings?.insights_columns ??
          session?.insight_columns ??
          session?.insights_columns ??
          session?.deck?.practice_settings?.insight_columns ??
          session?.deck?.practice_settings?.insights_columns
        }
      />

      {/* Modern Standard Flashcard Edit Modal */}
      <FlashcardEditModal
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false)
          setEditFormData(null)
        }}
        flashcard={editFormData}
        onSave={handleSaveEdit}
        isSaving={isSavingEdit}
        availableColumns={availableColumns}
        practiceSettings={session?.practice_settings || session?.creator_settings}
      />

      {/* Zoomed Image Modal Overlay */}
      <ImageZoomOverlay
        zoomedImage={zoomedImage}
        onClose={() => setZoomedImage(null)}
      />



      {/* Practice Quick Controls Sheet (Unified with Flashcard Quick Controls) */}
      <PracticeQuickControlsSheet
        isOpen={isQuickControlsOpen}
        onClose={() => setIsQuickControlsOpen(false)}
        practiceSubMode={(subMode as PracticeSubMode) || (practiceSubMode as PracticeSubMode) || 'mcq'}
        onSelectPracticeMode={handleSelectPracticeMode}
        cardScope={cardScope}
        onSelectCardScope={handleSelectCardScope}
        scopeCounts={scopeCounts}
        randomEnabled={Boolean(randomEnabled)}
        onToggleRandom={(val) => handleToggleRandom(val)}
        autoPlayAudio={autoPlayAudio}
        setAutoPlayAudio={setAutoPlayAudio}
        sfxEnabled={Boolean(sfxEnabled)}
        setSfxEnabled={setSfxEnabled}
        hapticEnabled={Boolean(hapticEnabled)}
        setHapticEnabled={setHapticEnabled}
        frontFontSize={frontFontSize}
        setFrontFontSize={setFrontFontSize}
        backFontSize={backFontSize}
        setBackFontSize={setBackFontSize}
        fontSize={frontFontSize}
        setFontSize={setFrontFontSize}
        showImages={showImages}
        setShowImages={setShowImages}
        currentQuestion={currentQuestion}
        currentPracticeData={currentPracticeData}
        configuredPairs={configuredPairs}
        selectedPairIndices={selectedPairIndices}
        onTogglePairIndex={handleTogglePairIndex}
        onSelectAllPairs={handleSelectAllPairs}
        canEdit={Boolean(canEdit)}
        onOpenEditModal={() => openEditModal()}
        onToggleIgnoreCard={handleIgnoreQuestion}
        isIgnored={Boolean(currentQuestion?.is_ignored)}
        deckId={id}
        onRestartSession={() => {
          practiceCardCacheRef.current = {};
          setPracticeAnswers({});
          setSessionAnswers({});
          setSelectedOption(null);
          setShowFeedback(false);
          if (randomEnabled && session?.questions && session.questions.length > 1) {
            const nonFirst = session.questions.map((_: any, i: number) => i).filter((i: number) => session.questions[i]?.original_index !== 1 && !session.questions[i]?.is_ignored);
            const nextIdx = nonFirst.length > 0 ? nonFirst[Math.floor(Math.random() * nonFirst.length)] : 0;
            setCurrentIndex(nextIdx);
          } else {
            setCurrentIndex(0);
          }
        }}
        onExitSession={() => setIsQuitModalOpen(true)}
        showLocalToast={showLocalToast}
        subLessons={availableSubLessons}
        selectedSubLesson={selectedSubLesson}
        onSelectSubLesson={(sub) => {
          practiceCardCacheRef.current = {};
          setSelectedSubLesson(sub);
          if (sub && session?.questions) {
            const matchIdx = session.questions.findIndex((q: any) => {
              const qSub = q.sub_lesson || q.subLesson || (q.others && (q.others.sub_lesson || q.others.subLesson || q.others['bài']));
              return qSub === sub;
            });
            if (matchIdx !== -1) navigateToQuestion(matchIdx);
          }
        }}
        showBottomNavTabs={showBottomNavTabs}
        onToggleBottomNavTabs={handleToggleBottomNavTabs}
        onOpenMap={() => setIsMapOpen(true)}
        onOpenStats={() => setIsStatsOpen(true)}
      />
    </div>
  )
}

