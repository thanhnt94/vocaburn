import React, { useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronLeft } from 'lucide-react'
import { QuestionMapGrid } from '@/components/QuestionMapGrid'
import { getMapTitleInfo } from '@/lib/flashcard-utils'
import { usePreventPullToRefresh } from '@/hooks/usePreventPullToRefresh'
import type { FilterMapMode } from '@/types/flashcard'

export interface QuestionMapModalProps {
  isOpen: boolean
  onClose: () => void
  questions: any[]
  mainTab: any
  practiceAnswers?: Record<number, any>
  sessionAnswers?: Record<number, any>
  currentIndex: number
  navigateToQuestion: (idx: number) => void
  filterMode: FilterMapMode | any
  setFilterMode: (mode: any) => void
  getFilteredCount: (mode: any) => number
  subLessonGrouping?: { enabled?: boolean; column?: string; hide_uncategorized?: boolean } | any
  onSwitchGroup?: (col: string | null, val: string | null) => void
}

export const QuestionMapModal: React.FC<QuestionMapModalProps> = ({
  isOpen,
  onClose,
  questions,
  mainTab,
  practiceAnswers = {},
  sessionAnswers = {},
  currentIndex,
  navigateToQuestion,
  filterMode,
  setFilterMode,
  getFilteredCount,
  subLessonGrouping,
  onSwitchGroup
}) => {
  const drawerRef = useRef<HTMLDivElement | null>(null)
  const backdropRef = useRef<HTMLDivElement | null>(null)
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null)

  usePreventPullToRefresh({
    isOpen,
    drawerRef,
    backdropRef,
  })

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return
    swipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
  }

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!swipeStartRef.current) return
    const t = e.changedTouches[0]
    const dx = t.clientX - swipeStartRef.current.x
    const dy = t.clientY - swipeStartRef.current.y
    swipeStartRef.current = null
    // Horizontal swipe (left-to-right or right-to-left) to dismiss Card Map; vertical scrolling never closes it
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      onClose()
    }
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[200] lg:hidden flex">
          {/* Backdrop */}
          <motion.div
            ref={backdropRef}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-900/35 backdrop-blur-[2px]"
          />

          {/* Left-Edge Slide Drawer */}
          <motion.div
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            className="relative z-10 w-[88vw] max-w-[380px] h-full bg-[#F8FAFC] shadow-2xl border-r border-slate-200/80 flex flex-col overflow-hidden"
          >
            {/* Header */}
            <header
              style={{ paddingTop: 'max(10px, env(safe-area-inset-top))' }}
              className="flex-shrink-0 z-[120] bg-white/95 backdrop-blur-2xl border-b border-slate-100/80 px-3.5 pb-2.5 flex items-center justify-between shadow-[0_1px_16px_rgba(99,102,241,0.04)]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="w-8 h-8 flex items-center justify-center bg-slate-50 border border-slate-200/60 rounded-xl text-slate-600 shadow-sm hover:bg-indigo-50 hover:text-indigo-600 active:scale-90 transition-all flex-shrink-0 cursor-pointer"
                  title="Back to Study"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                {(() => {
                  const info = getMapTitleInfo(filterMode)
                  const count = getFilteredCount(filterMode)
                  return (
                    <div className="flex flex-col min-w-0">
                      <h2 className="text-xs font-extrabold text-slate-800 tracking-tight leading-snug truncate">
                        {info.title} ({count})
                      </h2>
                      <p className="text-[9.5px] text-slate-400 font-bold truncate">
                        {info.subtitle}
                      </p>
                    </div>
                  )
                })()}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-7.5 h-7.5 rounded-xl bg-slate-100 text-slate-500 hover:bg-slate-200 flex items-center justify-center transition-all active:scale-95 cursor-pointer text-xs font-bold shrink-0"
                title="Close"
              >
                ✕
              </button>
            </header>

            {/* Grid Area (controls pinned, grid scrolls) */}
            <div
              ref={drawerRef}
              style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
              className="flex-1 min-h-0 flex flex-col px-3 pt-3 overflow-y-auto custom-scrollbar"
            >
              <QuestionMapGrid
                questions={questions}
                mainTab={mainTab}
                practiceAnswers={practiceAnswers}
                sessionAnswers={sessionAnswers}
                currentIndex={currentIndex}
                navigateToQuestion={navigateToQuestion}
                setIsMapOpen={(val) => {
                  if (!val) onClose()
                }}
                filterMode={filterMode}
                setFilterMode={setFilterMode}
                showFiltersInline={true}
                subLessonGrouping={subLessonGrouping}
                onSwitchGroup={onSwitchGroup}
              />
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}

export default QuestionMapModal
