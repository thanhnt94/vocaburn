import React from 'react'
import { StudyHeaderTracker, type PipelineStepStatus } from '@/components/StudyHeaderTracker'

export interface FlashcardHeaderProps {
  isHeaderSurging: boolean
  activeMode: string
  activePercent: number
  pipeline: PipelineStepStatus[]
  displayStepIdx: number
  allDone: boolean
  deckId: string | number
  deckTitle?: string
  subCurr: number
  subTotal: number
  progressPillText?: string
  streakCount: number
  modeBadge?: { emoji: string; label: string; short: string; style: string }
  onSurgeChange: (isSurging: boolean) => void
  onViewModeChange?: (viewMode: 0 | 1) => void
  onExit: () => void
  onForceRefresh?: () => void | Promise<void>
  timeMode?: 'card' | 'today' | 'all'
  onToggleTimeMode?: () => void
  initialTodayTime?: number
  initialAllTimeTime?: number
  showFeedback?: boolean
  hasRated?: boolean
  currentIndex?: number
  timeLeftRef?: React.MutableRefObject<number>
  sessionStudyTimeRef?: React.MutableRefObject<number>
  formatHeaderTime?: (secs: number) => string
  scoreMode?: 'today' | 'all'
  onToggleScoreMode?: () => void
  xp?: number
  todayXP?: number
  sessionXP?: number
  answeredCount?: number
  correctCount?: number
  totalCards?: number
  cardsRemaining?: number
  comboStreak?: number
  isRandom?: boolean
  filterScope?: string
  onToggleOrder?: () => void
  onCreateNewCard?: () => void
  rightAction?: React.ReactNode
  onOpenStudyConsole?: () => void
  xpFloat?: { visible: boolean; amount: number }
  badgeMessage?: string
  badgeVisible?: boolean
}

export const FlashcardHeader: React.FC<FlashcardHeaderProps> = ({
  isHeaderSurging,
  activeMode,
  activePercent,
  pipeline,
  displayStepIdx,
  allDone,
  deckId,
  deckTitle,
  subCurr,
  subTotal,
  progressPillText,
  streakCount,
  modeBadge,
  onSurgeChange,
  onViewModeChange,
  onExit,
  onForceRefresh,
  timeMode,
  onToggleTimeMode,
  initialTodayTime,
  initialAllTimeTime,
  showFeedback,
  hasRated,
  currentIndex,
  timeLeftRef,
  sessionStudyTimeRef,
  formatHeaderTime,
  scoreMode,
  onToggleScoreMode,
  xp,
  todayXP,
  sessionXP,
  answeredCount,
  correctCount,
  totalCards,
  cardsRemaining,
  comboStreak,
  isRandom = false,
  filterScope = 'all',
  onToggleOrder,
  onCreateNewCard,
  rightAction,
  onOpenStudyConsole,
  xpFloat,
  badgeMessage,
  badgeVisible
}) => {
  return (
    <header
      style={{ paddingTop: 'max(6px, env(safe-area-inset-top))' }}
      className="sticky top-0 flex-shrink-0 z-[120] backdrop-blur-2xl px-2.5 md:px-4 pb-1.5 flex items-center justify-between gap-2.5 transition-colors duration-300 relative overflow-hidden bg-white/90 border-b border-indigo-100/70 text-slate-800 shadow-[0_4px_20px_-4px_rgba(99,102,241,0.07)]"
    >
      <div className="flex-1 min-w-0 relative z-[140] flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <StudyHeaderTracker
            pipeline={pipeline}
            currentStepIndex={displayStepIdx}
            allDone={allDone}
            deckId={deckId}
            deckTitle={deckTitle}
            subProgressCurr={subCurr}
            subProgressTotal={subTotal}
            progressPillText={progressPillText}
            streakCount={streakCount}
            activeMode={activeMode}
            modeBadge={modeBadge}
            onSurgeChange={onSurgeChange}
            onViewModeChange={onViewModeChange}
            onExit={onExit}
            onForceRefresh={onForceRefresh}
            timeMode={timeMode}
            onToggleTimeMode={onToggleTimeMode}
            initialTodayTime={initialTodayTime}
            initialAllTimeTime={initialAllTimeTime}
            showFeedback={showFeedback}
            hasRated={hasRated}
            currentIndex={currentIndex}
            timeLeftRef={timeLeftRef}
            sessionStudyTimeRef={sessionStudyTimeRef}
            formatHeaderTime={formatHeaderTime}
            scoreMode={scoreMode}
            onToggleScoreMode={onToggleScoreMode}
            xp={xp}
            todayXP={todayXP}
            sessionXP={sessionXP}
            answeredCount={answeredCount}
            correctCount={correctCount}
            totalCards={totalCards}
            cardsRemaining={cardsRemaining}
            comboStreak={comboStreak}
            isRandom={isRandom}
            filterScope={filterScope}
            onToggleOrder={onToggleOrder}
            onOpenStudyConsole={onOpenStudyConsole}
            xpFloat={xpFloat}
            badgeMessage={badgeMessage}
            badgeVisible={badgeVisible}
          />
        </div>

        {onCreateNewCard && (
          <button
            onClick={onCreateNewCard}
            className="w-8.5 h-8.5 ml-1 flex items-center justify-center bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-md active:scale-90 transition-all flex-shrink-0 cursor-pointer"
            title="Quick Add Card"
          >
            <span className="text-lg font-bold leading-none">+</span>
          </button>
        )}

        {rightAction}
      </div>
    </header>
  )
}
