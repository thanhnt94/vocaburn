import React, { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Star, RotateCcw, Check, AlertCircle, Zap, ChevronRight, ChevronLeft, ChevronDown, ChevronUp, Undo2, Eye, Layers, LayoutGrid } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import { cn } from '@/lib/utils'
import { MarkdownComponents } from '@/lib/markdown'
import { parseBBCodeToHtml, formatFrontText, resolveCardTemplate } from '@/lib/text'
import {
  parseUTCDate,
  formatRelativeTime,
  formatOverdueTime,
  getMasteryPill,
  getFSRSIntervals
} from '@/lib/flashcard-utils'
import { getFrontFontSizeStyle, getBackFontSizeStyle } from '@/components/common/study'
import type { BackPageItem } from '@/components/common/study/StudyConstants'
import { CardImageGallery } from '@/components/common/CardImageGallery'
import { extractCardImages } from '@/lib/image-utils'

export const getCardColumnValue = (card: any, colName: string): string => {
  if (!card || !colName) return ''
  const cleanCol = colName.trim()

  if (card[cleanCol] !== undefined && card[cleanCol] !== null && String(card[cleanCol]).trim() !== '') {
    return String(card[cleanCol])
  }

  // Parse others if string
  let othersObj = card.others
  if (typeof othersObj === 'string') {
    try {
      othersObj = JSON.parse(othersObj)
    } catch {
      othersObj = null
    }
  }

  if (othersObj && typeof othersObj === 'object') {
    if (othersObj[cleanCol] !== undefined && othersObj[cleanCol] !== null && String(othersObj[cleanCol]).trim() !== '') {
      return String(othersObj[cleanCol])
    }
    const lowerCol = cleanCol.toLowerCase()
    for (const [k, v] of Object.entries(othersObj)) {
      if (k.toLowerCase() === lowerCol && v !== undefined && v !== null && String(v).trim() !== '') {
        return String(v)
      }
    }
    // Smart alias fallback for cong_thuc <-> cách_kết_hợp
    if (lowerCol === 'cong_thuc' || lowerCol === 'công_thức' || lowerCol === 'congthuc' || lowerCol === 'cách_kết_hợp' || lowerCol === 'cach_ket_hop') {
      if (othersObj['cách_kết_hợp']) return String(othersObj['cách_kết_hợp'])
      if (othersObj['cong_thuc']) return String(othersObj['cong_thuc'])
      if (othersObj['cach_ket_hop']) return String(othersObj['cach_ket_hop'])
      if (othersObj['kết_hợp']) return String(othersObj['kết_hợp'])
      if (othersObj['ket_hop']) return String(othersObj['ket_hop'])
    }
  }

  if (cleanCol === 'back' || cleanCol === 'explanation') return card.explanation || card.back || ''
  if (cleanCol === 'front' || cleanCol === 'content') return card.content || card.front || ''

  return ''
}

export interface Flashcard3DCardProps {
  currentQuestion: any
  currentIndex: number
  isFlipped: boolean
  setIsFlipped: (val: boolean) => void
  isSelectMode: boolean
  effectiveCardFlipTrigger: string
  setIsFlyToolbarOpen: (open: boolean) => void
  setShowFeedback: (val: boolean) => void
  setJustAnswered: (val: boolean) => void
  handleStarQuestion: () => void
  frontValign: 'center' | 'top'
  frontHalign: 'left' | 'center'
  frontFontSize?: string
  backValign: 'center' | 'top'
  backHalign: 'left' | 'center'
  backFontSize?: string
  showImages: any
  setZoomedImage: (url: string | null) => void
  effectiveShowFsrs: boolean
  selectedOption: number | null
  hasRated: boolean
  activeDragGrade: any
  dragOffset: { x: number; y: number }
  canDragRate: boolean
  hasBackOverflow: boolean
  backScrollRef: React.RefObject<HTMLDivElement | null>
  handleCardDrag: (event: any, info: any) => void
  handleCardDragEnd: (event: any, info: any) => void
  cardDragControls: any
  activeMasteryUpgrade: any
  currentTime: Date
  showAbsoluteFirst: boolean
  setShowAbsoluteFirst: React.Dispatch<React.SetStateAction<boolean>>
  showAbsoluteLast: boolean
  setShowAbsoluteLast: React.Dispatch<React.SetStateAction<boolean>>
  activeMode?: string
  handleNext?: () => void
  isFlyingOut?: boolean
  flipSides?: boolean
  showFurigana?: boolean
  onToggleFurigana?: () => void
  handleOpenCardHub?: (tab?: 'stats' | 'insight' | 'note' | 'community') => void
  onOpenInsights?: () => void
  onTriggerPlayAudio?: () => void
  isLoadingAudio?: boolean
  isPlayingAudio?: boolean
  onOpenQuickSettings?: () => void
  onOpenStudySettings?: () => void
  onOpenMap?: () => void
  onOpenDeckLifecycleStats?: () => void
  backPages?: BackPageItem[]
  deckPracticeSettings?: any
}

export const Flashcard3DCard: React.FC<Flashcard3DCardProps> = ({
  currentQuestion,
  currentIndex,
  isFlipped,
  setIsFlipped,
  isSelectMode,
  effectiveCardFlipTrigger,
  isFlyingOut = false,
  flipSides = false,
  showFurigana = true,
  onToggleFurigana,
  backPages,
  setIsFlyToolbarOpen,
  setShowFeedback,
  setJustAnswered,
  handleStarQuestion,
  frontValign,
  frontHalign,
  frontFontSize,
  backValign,
  backHalign,
  backFontSize,
  showImages,
  setZoomedImage,
  effectiveShowFsrs,
  selectedOption,
  hasRated,
  activeDragGrade,
  dragOffset,
  canDragRate,
  hasBackOverflow: _hasBackOverflow,
  backScrollRef,
  handleCardDrag,
  handleCardDragEnd,
  cardDragControls,
  activeMasteryUpgrade,
  currentTime,
  showAbsoluteFirst,
  setShowAbsoluteFirst,
  showAbsoluteLast,
  setShowAbsoluteLast,
  activeMode,
  handleNext,
  handleOpenCardHub,
  onOpenInsights,
  onTriggerPlayAudio,
  isLoadingAudio,
  isPlayingAudio,
  onOpenQuickSettings,
  onOpenStudySettings,
  onOpenMap,
  onOpenDeckLifecycleStats,
  deckPracticeSettings: propDeckPracticeSettings
}) => {
  useEffect(() => {
    if (cardDragControls && !isFlyingOut) {
      cardDragControls.set({ x: 0, y: 0, opacity: 1, rotate: 0 });
    }
  }, [currentIndex, currentQuestion?.id, isFlyingOut, cardDragControls]);

  if (!currentQuestion) return null;

  const renderCardTopHeader = (face: 'front' | 'back') => {
    const isFront = face === 'front';
    const originalIndex = currentQuestion?.original_index ?? (currentIndex + 1);
    const stats = currentQuestion?.stats;
    const reviewCount = stats?.total || 0;
    const correctCount = stats?.correct || 0;
    const accuracy = reviewCount > 0 ? Math.round((correctCount / reviewCount) * 100) : null;

    return (
      <div 
        className="flex items-center justify-between select-none w-full gap-2"
        style={isFront ? undefined : { touchAction: 'none' }}
      >
        {/* Left Cluster: Card Number (Tap to open CardMap) + Review Count */}
        <div className="flex items-center gap-1.5 min-w-0">
          {/* Card Number & CardMap Trigger (Front vs Back distinguished by color) */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMap?.();
            }}
            className={cn(
              "inline-flex items-center gap-1 h-7 px-2.5 rounded-full font-extrabold text-[11px] ring-1 ring-inset transition-all active:scale-95 cursor-pointer shrink-0",
              isFront
                ? (flipSides
                    ? "bg-violet-50/90 hover:bg-violet-100/80 ring-violet-200/70 text-violet-700"
                    : "bg-indigo-50/90 hover:bg-indigo-100/80 ring-indigo-200/70 text-indigo-700")
                : "bg-emerald-50/90 hover:bg-emerald-100/80 ring-emerald-200/70 text-emerald-700"
            )}
            title="Open Card Map"
          >
            <LayoutGrid className="w-3 h-3 opacity-80 shrink-0" />
            <span className="tabular-nums tracking-tight">#{originalIndex}</span>
          </button>

          {/* Deck Source Badge for Global Focus */}
          {currentQuestion?.deck_title && (
            <div 
              className="inline-flex items-center gap-1 h-7 px-2.5 max-w-[120px] sm:max-w-[170px] rounded-full bg-amber-50/90 ring-1 ring-inset ring-amber-200/70 text-amber-800 font-bold text-[10px] truncate"
              title={`From deck: ${currentQuestion.deck_title}`}
            >
              <span className="truncate">{currentQuestion.deck_title}</span>
            </div>
          )}

          {/* Review Frequency / View Count Chip (total encounters across all modes) */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleOpenCardHub?.('stats');
            }}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-slate-100/75 hover:bg-slate-200/70 text-[11px] font-bold text-slate-600 transition-all active:scale-95 cursor-pointer group"
            title={`Viewed ${reviewCount} times across all study modes. Click for detailed breakdown.`}
          >
            <Eye className="w-3.5 h-3.5 shrink-0 text-slate-400 group-hover:text-indigo-500 transition-colors" />
            <span className="font-extrabold text-slate-700 tabular-nums">
              {reviewCount}
            </span>
          </button>
        </div>

        {/* Right Cluster: Furigana Toggle + Mastery Status Pill + Star Bookmark */}
        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleFurigana && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFurigana();
              }}
              className={cn(
                "inline-flex items-center gap-1 h-7 px-2 rounded-full text-[11px] font-black ring-1 ring-inset transition-all active:scale-95 cursor-pointer",
                showFurigana
                  ? "bg-amber-50/90 text-amber-700 ring-amber-200/80 hover:bg-amber-100/80"
                  : "bg-slate-100 text-slate-400 ring-slate-200/80 hover:bg-slate-200/70"
              )}
              title={showFurigana ? "Hide Furigana (あ)" : "Show Furigana (あ)"}
            >
              <span>あ</span>
              <span className="hidden sm:inline text-[9.5px] uppercase tracking-wider">
                {showFurigana ? 'On' : 'Off'}
              </span>
            </button>
          )}
          {currentQuestion && (
            <div 
              className="cursor-pointer active:scale-95 transition-transform"
              onClick={(e) => {
                e.stopPropagation();
                onOpenDeckLifecycleStats?.();
              }}
              title="Click to view deck card status breakdown"
            >
              {getMasteryPill(currentQuestion)}
            </div>
          )}
          {currentQuestion && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleStarQuestion();
              }}
              className={cn(
                "w-7 h-7 flex items-center justify-center rounded-full transition-all active:scale-90 cursor-pointer",
                currentQuestion.is_starred
                  ? "bg-amber-50 ring-1 ring-inset ring-amber-300/80 text-amber-500"
                  : "bg-slate-100/80 hover:bg-amber-50 text-slate-400 hover:text-amber-500"
              )}
              title={currentQuestion.is_starred ? "Unstar Card" : "Star Card"}
            >
              <Star className={cn("w-3.5 h-3.5", currentQuestion.is_starred && "fill-amber-500 text-amber-500")} />
            </button>
          )}
        </div>
      </div>
    );
  };

  const isNonRatingMode = activeMode === 'speed_skim' || activeMode === 'skim' || activeMode === 'flip';
  const isHorizontalOnlyDrag = isFlipped && isNonRatingMode;

  const deckPracticeSettings = (currentQuestion as any)?.deck_practice_settings || (currentQuestion as any)?.practice_settings || propDeckPracticeSettings || {};
  const deckCustomTags = deckPracticeSettings?.custom_tags as Record<string, string> | undefined;
  const deckColFormulas = deckPracticeSettings?.column_formulas && typeof deckPracticeSettings.column_formulas === 'object' ? deckPracticeSettings.column_formulas : {};
  const deckFrontFormula = (typeof deckColFormulas.front === 'string' && deckColFormulas.front) || (typeof deckPracticeSettings?.front_template === 'string' ? deckPracticeSettings.front_template : '');
  const deckBackFormula = (typeof deckColFormulas.back === 'string' && deckColFormulas.back) || (typeof deckPracticeSettings?.back_template === 'string' ? deckPracticeSettings.back_template : '');

  const rawFrontText = flipSides
    ? (currentQuestion?.options?.find((o: any) => o.is_correct)?.content || currentQuestion?.explanation || currentQuestion?.others?.back || currentQuestion?.back || '')
    : (currentQuestion?.content || '');
  const frontText = flipSides
    ? (deckBackFormula ? resolveCardTemplate(deckBackFormula, currentQuestion, deckCustomTags) : parseBBCodeToHtml(formatFrontText(rawFrontText), deckCustomTags))
    : (deckFrontFormula ? resolveCardTemplate(deckFrontFormula, currentQuestion, deckCustomTags) : parseBBCodeToHtml(formatFrontText(rawFrontText), deckCustomTags));

  const imageSettings = (currentQuestion as any)?.deck_image_configs || (currentQuestion as any)?.practice_settings?.image_configs
  const frontImages = React.useMemo(() => {
    return extractCardImages(currentQuestion, 'front', imageSettings, flipSides)
  }, [currentQuestion, imageSettings, flipSides])

  const frontImg = frontImages[0] || (flipSides
    ? (currentQuestion?.back_img || currentQuestion?.others?.back_img || currentQuestion?.img_url)
    : (currentQuestion?.front_img || currentQuestion?.others?.front_img));

  // Determine clean back content without duplicate text
  const correctOptionText = currentQuestion?.options?.find((o: any) => o.is_correct)?.content;
  const explanationText = currentQuestion?.explanation;
  
  let primaryBackText = '';
  let secondaryExplanation = '';

  if (flipSides) {
    // When flipSides is true, back face is the front prompt (word/kanji)
    primaryBackText = deckFrontFormula
      ? resolveCardTemplate(deckFrontFormula, currentQuestion, deckCustomTags)
      : parseBBCodeToHtml(formatFrontText(currentQuestion?.content || ''), deckCustomTags);
    secondaryExplanation = '';
  } else if (deckBackFormula) {
    primaryBackText = resolveCardTemplate(deckBackFormula, currentQuestion, deckCustomTags, true);
    secondaryExplanation = '';
  } else {
    // Standard mode: Front is word/kanji, Back is definition/explanation
    const norm = (str?: string | null) => (str || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const optNorm = norm(correctOptionText);
    const expNorm = norm(explanationText);

    if (optNorm && expNorm) {
      if (optNorm === expNorm || expNorm.includes(optNorm)) {
        // Option is identical to or already inside explanation: just render explanation once
        primaryBackText = explanationText || '';
        secondaryExplanation = '';
      } else if (optNorm.includes(expNorm)) {
        // Explanation is already inside option: just render option once
        primaryBackText = correctOptionText || '';
        secondaryExplanation = '';
      } else {
        // Distinct values (e.g. option is short answer, explanation is detailed notes/examples)
        primaryBackText = correctOptionText || '';
        secondaryExplanation = explanationText || '';
      }
    } else {
      primaryBackText = correctOptionText || explanationText || currentQuestion?.others?.back || currentQuestion?.back || "Definition revealed.";
      secondaryExplanation = '';
    }
  }

  const backImages = React.useMemo(() => {
    return extractCardImages(currentQuestion, 'back', imageSettings, flipSides)
  }, [currentQuestion, imageSettings, flipSides])

  const backImg = backImages[0] || (flipSides
    ? (currentQuestion?.front_img || currentQuestion?.others?.front_img)
    : (currentQuestion?.back_img || currentQuestion?.others?.back_img || currentQuestion?.img_url));

  const [activeBackPageIndex, setActiveBackPageIndex] = useState(0)
  const [showMoreBack, setShowMoreBack] = useState(false)
  useEffect(() => {
    setShowMoreBack(false)
  }, [currentQuestion?.id])

  // Reset to first page when question changes or when flipped back to front
  useEffect(() => {
    setActiveBackPageIndex(0)
  }, [currentIndex, isFlipped])

  const rawBackPages = (backPages && backPages.length > 0)
    ? backPages
    : (
        ((currentQuestion as any)?.deck_practice_settings?.study_defaults?.back_pages?.length > 0)
          ? (currentQuestion as any).deck_practice_settings.study_defaults.back_pages
          : (((currentQuestion as any)?.deck_practice_settings?.back_pages?.length > 0)
              ? (currentQuestion as any).deck_practice_settings.back_pages
              : [])
      )

  const resolvedBackPages = React.useMemo(() => {
    const list: { id: string; column: string; label: string }[] = [
      { id: 'page_1_default', column: 'back', label: (rawBackPages?.[0]?.column === 'back' && rawBackPages?.[0]?.label) ? rawBackPages[0].label : 'Back' }
    ]
    if (Array.isArray(rawBackPages) && rawBackPages.length > 0) {
      for (let i = 0; i < rawBackPages.length; i++) {
        const p = rawBackPages[i]
        if (!p || !p.column) continue
        if (i === 0 && (p.column === 'back' || p.column === 'explanation')) {
          if (p.label) list[0].label = p.label
          continue
        }
        list.push({
          id: p.id || `page_${i + 1}`,
          column: p.column,
          label: p.label || p.column.replace(/[_-]/g, ' ')
        })
      }
    }
    return list
  }, [rawBackPages])

  return (
    <div className={cn("flex-1 flex flex-col justify-center items-center w-full min-h-0 relative perspective-1000", !showFurigana && "hide-furigana")}>
      <motion.div
        key={currentQuestion?.id ?? currentIndex}
        initial={{ x: 0, y: 0, opacity: 1, rotate: 0 }}
        className="w-full h-full relative cursor-grab active:cursor-grabbing"
        drag={canDragRate ? (isHorizontalOnlyDrag ? "x" : true) : false}
        dragDirectionLock={isHorizontalOnlyDrag}
        dragElastic={0.75}
        onDrag={handleCardDrag}
        onDragEnd={handleCardDragEnd}
        animate={cardDragControls}
        style={{
          rotate: canDragRate && !isFlyingOut ? `${(dragOffset?.x || 0) * 0.11}deg` : undefined,
          touchAction: isSelectMode
            ? 'auto'
            : (isHorizontalOnlyDrag ? 'pan-y' : (canDragRate ? 'none' : 'pan-y')),
        }}
      >
        <div
          className="preserve-3d w-full h-full relative transition-transform duration-700 ease-out-quint"
          style={{
            transform: isFlipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
            transformStyle: 'preserve-3d',
          }}
        >
          {/* ═══════════ FRONT SIDE ═══════════ */}
          <div
            onClick={(e) => {
              if (isSelectMode) return;
              const target = e.target as HTMLElement;
              if (target.closest('button') || target.closest('a') || target.closest('input') || target.closest('textarea') || target.closest('[data-no-flip]')) {
                return;
              }
              if (!showFurigana) {
                const rubyEl = target.closest('ruby') as HTMLElement | null;
                if (rubyEl) {
                  e.stopPropagation();
                  rubyEl.classList.toggle('ruby-peek');
                  return;
                }
              }
              if (Math.hypot(dragOffset?.x || 0, dragOffset?.y || 0) > 10 || isFlyingOut) {
                return;
              }
              if (window.getSelection() && window.getSelection()!.toString().length > 0) {
                return;
              }
              if (effectiveCardFlipTrigger !== 'button_only') {
                setIsFlipped(true);
                setIsFlyToolbarOpen(false);
                setShowFeedback(true);
                setJustAnswered(true);
              }
            }}
            className={cn(
              "absolute inset-0 backface-hidden bg-white md:rounded-[2rem] rounded-[1.25rem] border px-3 md:px-6 2xl:px-8 pt-2.5 md:pt-2 pb-2.5 md:pb-3.5 short:md:pb-2 flex flex-col justify-between shadow-2xl transition-all duration-200",
              !isSelectMode && effectiveCardFlipTrigger !== 'button_only' && "cursor-pointer",
              isSelectMode && "cursor-text select-text",
              activeDragGrade?.direction === 'next' ? "border-emerald-400 shadow-emerald-200/60 ring-2 ring-emerald-400/20" :
              activeDragGrade?.direction === 'undo' ? "border-amber-400 shadow-amber-200/60 ring-2 ring-amber-400/20" :
              "border-slate-100 shadow-indigo-100/40"
            )}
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
            {renderCardTopHeader('front')}

            {/* Word / Question Content */}
            <div className="flex-1 overflow-y-auto custom-scrollbar my-2 py-2 flex flex-col">
              <div className={cn(
                "w-full flex flex-col gap-6",
                frontValign === 'top' ? "mt-0 mb-auto" : "my-auto",
                frontHalign === 'center' ? "items-center text-center" : "items-start text-left"
              )}>
                {(showImages as any === 'always' || showImages as any === 'front' || showImages as any === true || showImages as any === 'true') && frontImages.length > 0 && (
                  <CardImageGallery
                    images={frontImages}
                    onZoom={setZoomedImage}
                    maxHeight="max-h-40 md:max-h-48 short:md:max-h-32"
                  />
                )}
                <div 
                  className={cn(
                    "font-black text-slate-800 tracking-tight leading-normal markdown-content whitespace-pre-wrap flex flex-col w-full",
                    frontHalign === 'center' ? "items-center text-center" : "items-stretch text-left"
                  )}
                  style={{
                    textAlign: frontHalign === 'center' ? 'center' : 'left',
                    fontSize: getFrontFontSizeStyle(frontFontSize)
                  }}
                >
                  <ReactMarkdown 
                    remarkPlugins={[remarkGfm]} 
                    rehypePlugins={[rehypeRaw]} 
                    components={{
                      ...MarkdownComponents,
                      p: ({ children }) => (
                        <p 
                          className={cn("mb-2 last:mb-0 whitespace-pre-wrap w-full", frontHalign === 'center' ? "text-center" : "text-left")}
                          style={{ textAlign: frontHalign === 'center' ? 'center' : 'left' }}
                        >
                          {children}
                        </p>
                      )
                    }}
                  >
                    {parseBBCodeToHtml(frontText, deckCustomTags)}
                  </ReactMarkdown>
                </div>
              </div>
            </div>
          </div>

          {/* ═══════════ BACK SIDE ═══════════ */}
          <div
            onClick={(e) => {
              if (isSelectMode) return;
              const target = e.target as HTMLElement;
              if (target.closest('button') || target.closest('a') || target.closest('input') || target.closest('textarea') || target.closest('[data-no-flip]')) {
                return;
              }
              if (!showFurigana) {
                const rubyEl = target.closest('ruby') as HTMLElement | null;
                if (rubyEl) {
                  e.stopPropagation();
                  rubyEl.classList.toggle('ruby-peek');
                  return;
                }
              }
              if (Math.hypot(dragOffset?.x || 0, dragOffset?.y || 0) > 10 || isFlyingOut) {
                return;
              }
              if (window.getSelection() && window.getSelection()!.toString().length > 0) {
                return;
              }
              if (effectiveCardFlipTrigger !== 'button_only') {
                setIsFlipped(false);
                setIsFlyToolbarOpen(false);
              }
            }}
            className={cn(
              "absolute inset-0 backface-hidden bg-white md:rounded-[2rem] rounded-[1.25rem] border px-3 md:px-6 2xl:px-8 pt-2.5 md:pt-2 pb-2.5 md:pb-3.5 short:md:pb-2 flex flex-col justify-between shadow-2xl transition-all duration-200",
              !isSelectMode && effectiveCardFlipTrigger !== 'button_only' && "cursor-pointer",
              isSelectMode && "cursor-text select-text",
              activeDragGrade?.direction === 'again' ? "border-rose-400 shadow-rose-200/60 ring-2 ring-rose-400/20" :
              activeDragGrade?.direction === 'good' ? "border-indigo-400 shadow-indigo-200/60 ring-2 ring-indigo-400/20" :
              activeDragGrade?.direction === 'hard' ? "border-amber-400 shadow-amber-200/60 ring-2 ring-amber-400/20" :
              activeDragGrade?.direction === 'easy' ? "border-emerald-400 shadow-emerald-200/60 ring-2 ring-emerald-400/20" :
              activeDragGrade?.direction === 'next' ? "border-emerald-400 shadow-emerald-200/60 ring-2 ring-emerald-400/20" :
              activeDragGrade?.direction === 'undo' ? "border-amber-400 shadow-amber-200/60 ring-2 ring-amber-400/20" :
              "border-slate-200 shadow-indigo-100/40"
            )}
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
            {renderCardTopHeader('back')}

            {/* Definition & explanation */}
            <div 
              ref={backScrollRef}
              className={cn("flex-1 overflow-y-auto custom-scrollbar my-2 md:my-3 flex flex-col pr-1 md:pr-2 pb-16", isSelectMode && "select-text cursor-text")}
              style={{
                touchAction: isSelectMode ? 'auto' : (canDragRate ? 'none' : 'pan-y'),
                WebkitOverflowScrolling: 'touch',
                overscrollBehavior: 'contain'
              }}
            >
              <div className={cn(
                "w-full flex flex-col gap-3 md:gap-4",
                backValign === 'top' ? "mt-0 mb-auto" : "my-auto",
                backHalign === 'center' ? "items-center text-center" : "items-start text-left",
                isSelectMode && "select-text cursor-text"
              )}>
                {activeBackPageIndex === 0 ? (
                  <>
                    {/* Primary Back / Definition Content */}
                    {primaryBackText && (() => {
                      const showMoreRegex = /(?:\[showmore\]|<showmore>)([\s\S]*?)(?:\[\/showmore\]|<\/showmore>)/i;
                      const match = primaryBackText.match(showMoreRegex);
                      const extraPart = match ? match[1].trim() : '';
                      const hasExtra = Boolean(match && extraPart.length > 0);
                      const renderedText = match
                        ? (showMoreBack
                            ? primaryBackText.replace(showMoreRegex, '$1')
                            : primaryBackText.replace(showMoreRegex, ''))
                        : primaryBackText;

                      return (
                        <>
                          <div 
                            className={cn(
                              "text-slate-800 leading-snug markdown-content w-full whitespace-pre-wrap flex flex-col",
                              primaryBackText.includes('<div') || primaryBackText.includes('<span') ? "font-normal" : "font-extrabold",
                              backHalign === 'center' ? "items-center text-center" : "items-stretch text-left",
                              isSelectMode && "select-text cursor-text"
                            )}
                            style={{
                              textAlign: backHalign === 'center' ? 'center' : 'left',
                              fontSize: getBackFontSizeStyle(backFontSize || '100%')
                            }}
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
                              {parseBBCodeToHtml(renderedText, deckCustomTags)}
                            </ReactMarkdown>
                          </div>
                          {hasExtra && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setShowMoreBack((prev) => !prev);
                              }}
                              className="w-full py-2.5 px-4 rounded-xl border border-indigo-200/80 bg-indigo-50/70 hover:bg-indigo-100/80 text-indigo-700 font-extrabold text-xs flex items-center justify-center gap-1.5 transition-all active:scale-98"
                            >
                              {showMoreBack ? (
                                <>
                                  <ChevronUp className="w-4 h-4" />
                                  <span>Hide Details</span>
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="w-4 h-4" />
                                  <span>Show More</span>
                                </>
                              )}
                            </button>
                          )}
                        </>
                      );
                    })()}

                    {(showImages as any === 'always' || showImages as any === 'back' || showImages as any === true || showImages as any === 'true') && backImages.length > 0 && (
                      <CardImageGallery
                        images={backImages}
                        onZoom={setZoomedImage}
                        maxHeight="max-h-40 md:max-h-48 short:md:max-h-32"
                      />
                    )}

                    {currentQuestion?.mnemonic && (
                      <div className={cn("p-4 rounded-2xl bg-amber-50/50 border border-amber-100/60 flex items-start gap-3 shadow-inner mt-2 animate-in slide-in-from-bottom-3 duration-500 w-full text-left", isSelectMode && "select-text cursor-text")}>
                        <div className="w-7 h-7 rounded-xl bg-amber-500 flex items-center justify-center text-white font-black text-sm shadow-md shrink-0 mt-0.5">
                          💡
                        </div>
                        <div className={cn("text-slate-700 font-bold text-xs md:text-sm leading-relaxed flex-1 whitespace-pre-wrap", isSelectMode && "select-text cursor-text")}>
                          <span className="font-black text-[9px] uppercase tracking-wider text-amber-500 block mb-0.5">AI Mnemonic</span>
                          {currentQuestion.mnemonic}
                        </div>
                      </div>
                    )}

                    {/* Secondary Explanation (only if distinct and not duplicated) */}
                    {secondaryExplanation && (
                      <div 
                        className={cn(
                          "w-full flex flex-col min-h-0 pt-3 border-t border-slate-100/80",
                          backHalign === 'center' ? "text-center items-center" : "text-left items-start",
                          isSelectMode && "select-text cursor-text"
                        )}
                        style={{ textAlign: backHalign === 'center' ? 'center' : 'left' }}
                      >
                        <div 
                          className={cn(
                            "text-slate-700 font-semibold leading-relaxed markdown-content w-full whitespace-pre-wrap",
                            backHalign === 'center' ? "text-center" : "text-left",
                            isSelectMode && "select-text cursor-text"
                          )}
                          style={{
                            textAlign: backHalign === 'center' ? 'center' : 'left',
                            fontSize: `calc(${getBackFontSizeStyle(backFontSize || '100%')} * 0.9)`
                          }}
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
                            {parseBBCodeToHtml(secondaryExplanation)}
                          </ReactMarkdown>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  /* ═══════════ SUB-PAGE CONTENT (Trang 2, 3...) ═══════════ */
                  (() => {
                    const currentSubPage = resolvedBackPages[activeBackPageIndex];
                    const pageContent = getCardColumnValue(currentQuestion, currentSubPage?.column);

                    return (
                      <div className="w-full flex flex-col gap-2.5">
                        <div className="flex items-center justify-between pb-2 border-b border-slate-100/90">
                          <span className="text-[10px] font-black uppercase tracking-wider text-indigo-600 bg-indigo-50 border border-indigo-100/60 px-2.5 py-0.5 rounded-full flex items-center gap-1.5 shadow-2xs">
                            <Layers className="w-3 h-3" />
                            <span>{currentSubPage.label || currentSubPage.column}</span>
                          </span>
                          <span className="text-[9px] font-bold text-slate-400">
                            Trang {activeBackPageIndex + 1} / {resolvedBackPages.length}
                          </span>
                        </div>

                        {pageContent ? (
                          <div 
                            className={cn(
                              "text-slate-800 font-extrabold leading-snug markdown-content w-full whitespace-pre-wrap flex flex-col",
                              backHalign === 'center' ? "items-center text-center" : "items-start text-left",
                              isSelectMode && "select-text cursor-text"
                            )}
                            style={{
                              textAlign: backHalign === 'center' ? 'center' : 'left',
                              fontSize: getBackFontSizeStyle(backFontSize || '100%')
                            }}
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
                              {parseBBCodeToHtml(pageContent)}
                            </ReactMarkdown>
                          </div>
                        ) : (
                          <div className="flex flex-col items-center justify-center py-10 text-slate-400 gap-1.5 text-center">
                            <span className="text-xl opacity-60">📭</span>
                            <span className="text-xs font-semibold">Chưa có dữ liệu cho mục &ldquo;{currentSubPage.label || currentSubPage.column}&rdquo;</span>
                            <span className="text-[10px] text-slate-400">Thẻ này hiện chưa có nội dung ở cột này</span>
                          </div>
                        )}
                      </div>
                    );
                  })()
                )}
              </div>
            </div>

            {/* ═══════════ MULTI-PAGE BACK PAGINATION BAR ═══════════ */}
            {resolvedBackPages.length > 1 && (
              <div 
                data-no-flip="true"
                onClick={(e) => e.stopPropagation()}
                className="my-1 py-1 px-1 border-t border-slate-100 flex items-center justify-between gap-1 w-full shrink-0 select-none bg-slate-50/50 rounded-xl"
              >
                {/* Prev Button */}
                <button
                  type="button"
                  data-no-flip="true"
                  disabled={activeBackPageIndex === 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveBackPageIndex(prev => Math.max(0, prev - 1));
                  }}
                  className={cn(
                    "w-7 h-7 rounded-lg border flex items-center justify-center transition-all cursor-pointer shrink-0",
                    activeBackPageIndex === 0
                      ? "opacity-25 border-transparent text-slate-300 cursor-not-allowed"
                      : "border-slate-200/80 bg-white hover:bg-slate-50 text-slate-600 shadow-2xs active:scale-95"
                  )}
                  title="Trang trước"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>

                {/* Page Pills */}
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 px-0.5 max-w-[calc(100%-64px)] justify-center">
                  {resolvedBackPages.map((page, idx) => {
                    const isActive = activeBackPageIndex === idx;
                    return (
                      <button
                        key={page.id || idx}
                        type="button"
                        data-no-flip="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveBackPageIndex(idx);
                        }}
                        className={cn(
                          "flex items-center gap-1 px-2.5 py-1 rounded-full text-[10.5px] font-black transition-all cursor-pointer shrink-0 truncate max-w-[120px]",
                          isActive
                            ? "bg-indigo-600 text-white shadow-xs scale-102"
                            : "bg-white hover:bg-slate-100 border border-slate-200/70 text-slate-600 hover:text-slate-900"
                        )}
                        title={page.label || page.column}
                      >
                        <span className="opacity-80">{idx + 1}.</span>
                        <span className="truncate">{page.label || page.column}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Next Button */}
                <button
                  type="button"
                  data-no-flip="true"
                  disabled={activeBackPageIndex === resolvedBackPages.length - 1}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveBackPageIndex(prev => Math.min(resolvedBackPages.length - 1, prev + 1));
                  }}
                  className={cn(
                    "w-7 h-7 rounded-lg border flex items-center justify-center transition-all cursor-pointer shrink-0",
                    activeBackPageIndex === resolvedBackPages.length - 1
                      ? "opacity-25 border-transparent text-slate-300 cursor-not-allowed"
                      : "border-slate-200/80 bg-white hover:bg-slate-50 text-slate-600 shadow-2xs active:scale-95"
                  )}
                  title="Trang tiếp theo"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Card Answer Frequency & Statistics Bar */}
            {(() => {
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
              const allTimeAccuracy = allTimeTotal > 0 ? Math.round((allTimeCorrect / allTimeTotal) * 100) : 0;

              return effectiveShowFsrs ? (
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
            {effectiveShowFsrs && currentQuestion?.fsrs && (() => {
              const firstLearnedInfo = formatRelativeTime(currentQuestion.fsrs.first_learned);
              const lastReviewedInfo = formatRelativeTime(currentQuestion.fsrs.last_reviewed);
              
              return (
                <div className="flex items-center justify-between bg-gradient-to-r from-slate-50/80 via-white to-slate-50/80 rounded-2xl px-1 py-1.5 sm:px-1.5 sm:py-2 border border-slate-100/90 text-[9px] font-bold shadow-[0_4px_20px_rgba(0,0,0,0.01),inset_0_1px_2px_rgba(255,255,255,0.6)] backdrop-blur-md w-full md:mt-3 mt-1.5 gap-0.5 sm:gap-1.5 animate-fadeIn">
                  {/* Overdue */}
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
                    onClick={() => setShowAbsoluteFirst(prev => !prev)}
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
                    onClick={() => setShowAbsoluteLast(prev => !prev)}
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

            {/* Bottom Slot on BACK Face */}
            {(() => {
              const isCardRated = isFlipped && hasRated && selectedOption !== null && selectedOption !== undefined;
              let countdownStr = "";
              if (isCardRated) {
                const dueTimeStr = currentQuestion?.fsrs?.due;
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
                
                if (!countdownStr) {
                  const dynamicIntervals = getFSRSIntervals(currentQuestion?.fsrs);
                  if (selectedOption === 0) countdownStr = dynamicIntervals[1] || "1m";
                  else if (selectedOption === 1) countdownStr = dynamicIntervals[2] || "5m";
                  else if (selectedOption === 2) countdownStr = dynamicIntervals[3] || "10m";
                  else countdownStr = dynamicIntervals[4] || "4d";
                }
              }

              if (!isCardRated) return null;

              return (
                <div className={cn(
                  "mt-2 shrink-0 relative w-full h-[42px] select-none flex items-center justify-center rounded-full border transition-all duration-300 px-3",
                  selectedOption === 0 ? "bg-rose-50 border-rose-200 text-rose-600 animate-pulse" :
                  selectedOption === 1 ? "bg-amber-50 border-amber-200 text-amber-700" :
                  selectedOption === 2 ? "bg-indigo-50 border-indigo-200 text-indigo-700" :
                  "bg-emerald-50 border-emerald-200 text-emerald-700"
                )}>
                  <div 
                    onClick={(e) => {
                      e.stopPropagation();
                      handleNext?.();
                    }}
                    className="flex items-center justify-center gap-1.5 text-center min-w-0 truncate cursor-pointer hover:opacity-90 active:scale-98 transition-all group"
                    title="Click or Swipe Right to Next Card"
                  >
                    <span className="text-xs sm:text-sm font-black tracking-wide shrink-0">
                      ✓ {selectedOption === 0 ? "AGAIN" : selectedOption === 1 ? "HARD" : selectedOption === 2 ? "GOOD" : "EASY"}
                    </span>
                    <span className="opacity-80 text-[11px] sm:text-xs font-semibold truncate">
                      — Unlocks in {countdownStr} ⏳
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all shrink-0" />
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        {/* Floating Dynamic Stamp Badge */}
        {activeDragGrade && (
          <div 
            className="absolute inset-0 pointer-events-none z-50 flex items-center justify-center"
            style={{ opacity: Math.min(Math.max((Math.hypot(dragOffset.x, dragOffset.y) - 35) / 55, 0), 1) }}
          >
            <div
              className={cn(
                "px-6 py-3 rounded-2xl border-4 font-black text-2xl md:text-3xl tracking-widest shadow-2xl backdrop-blur-md transform uppercase flex items-center gap-3",
                activeDragGrade.direction === 'again' && "border-rose-500 text-rose-600 bg-rose-50/95 -rotate-12 shadow-rose-500/30",
                activeDragGrade.direction === 'good' && "border-indigo-500 text-indigo-600 bg-indigo-50/95 rotate-12 shadow-indigo-500/30",
                activeDragGrade.direction === 'hard' && "border-amber-500 text-amber-600 bg-amber-50/95 shadow-amber-500/30",
                activeDragGrade.direction === 'easy' && "border-emerald-500 text-emerald-600 bg-emerald-50/95 -rotate-6 shadow-emerald-500/30",
                activeDragGrade.direction === 'next' && "border-emerald-500 text-emerald-600 bg-emerald-50/95 rotate-12 shadow-emerald-500/30",
                activeDragGrade.direction === 'undo' && "border-amber-500 text-amber-600 bg-amber-50/95 -rotate-12 shadow-amber-500/30",
              )}
            >
              {activeDragGrade.direction === 'again' && <RotateCcw className="w-7 h-7 stroke-[2.5]" />}
              {activeDragGrade.direction === 'good' && <Check className="w-7 h-7 stroke-[2.5]" />}
              {activeDragGrade.direction === 'hard' && <AlertCircle className="w-7 h-7 stroke-[2.5]" />}
              {activeDragGrade.direction === 'easy' && <Zap className="w-7 h-7 stroke-[2.5]" />}
              {activeDragGrade.direction === 'next' && <ChevronRight className="w-7 h-7 stroke-[2.5]" />}
              {activeDragGrade.direction === 'undo' && <Undo2 className="w-7 h-7 stroke-[2.5]" />}
              <span>{activeDragGrade.label}</span>
            </div>
          </div>
        )}
      </motion.div>

      {/* Level Up Celebration Overlay */}
      <AnimatePresence>
        {activeMasteryUpgrade && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            className="absolute inset-0 bg-white/95 backdrop-blur-md z-[250] flex flex-col items-center justify-center text-center p-6 md:rounded-[2rem] rounded-[1.25rem] border-2 border-indigo-200/50 shadow-2xl"
          >
            <motion.div 
              initial={{ rotate: -15, scale: 0 }}
              animate={{ rotate: 0, scale: 1 }}
              transition={{ delay: 0.15, type: "spring", stiffness: 150 }}
              className="text-6xl mb-3 drop-shadow-lg"
            >
              🎉
            </motion.div>
            <h3 className="text-xl font-black text-indigo-600 uppercase tracking-widest mb-1.5 animate-pulse">
              Card Leveled Up!
            </h3>
            <p className="text-[10px] font-black text-slate-400 mb-6 uppercase tracking-[0.2em]">
              Memory Stability Upgraded
            </p>
            
            <div className="flex items-center gap-5 bg-slate-50/80 px-5 py-4 rounded-3xl border border-slate-100 shadow-inner">
              <div className="text-center">
                <span className="text-[8px] font-black text-slate-400 block mb-1 uppercase tracking-widest">Previous Level</span>
                <span className="px-3.5 py-1.5 bg-slate-200/80 text-slate-600 rounded-xl text-xs font-black">Level {activeMasteryUpgrade.old_level}</span>
              </div>
              <div className="text-indigo-500 font-black text-lg animate-pulse">➔</div>
              <div className="text-center">
                <span className="text-[8px] font-black text-emerald-400 block mb-1 uppercase tracking-widest">New Level</span>
                <span className="px-3.5 py-1.5 bg-gradient-to-r from-emerald-400 to-emerald-500 text-white rounded-xl text-xs font-black shadow-md shadow-emerald-200/60 flex items-center gap-1">
                  Level {activeMasteryUpgrade.new_level} ⚡
                </span>
              </div>
            </div>
            <p className="text-[9px] font-bold text-slate-300 italic mt-6">Card Mastered Successfully!</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
