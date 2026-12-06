import React, { useState, useMemo, useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { motion, AnimatePresence } from 'framer-motion'
import axios from 'axios'
import { DeckCardItem, type CardData } from '../cards/DeckCardItem'
import { DeckCardQuickAdd, type QuickAddCardPayload } from '../cards/DeckCardQuickAdd'
import { DeckCardFilterBar, type CardFilterStatus } from '../cards/DeckCardFilterBar'
import { DeckCardBatchPasteModal } from '../cards/DeckCardBatchPasteModal'
import { FlashcardEditModal } from '@/components/FlashcardEditModal'
import { DeckPagination } from '../DeckPagination'
import { CreateSlaveModal } from '../modals/CreateSlaveModal'
import { unlinkCardFromSlave, type SlaveFilterRules } from '@/lib/masterSlaveApi'
import { toast } from '@/lib/toast'
import { Trash2, Star, EyeOff, X, Link2 } from 'lucide-react'

export interface DeckCardsTabProps {
  embedded?: boolean
  deckId?: string | number
  currentPage?: number
  onPageChange?: (page: number) => void
  onTotalPagesChange?: (total: number) => void
  onSelectionChange?: (hasSelection: boolean) => void
  search?: string
  isQuickAddOpen?: boolean
  onCloseQuickAdd?: () => void
  isBatchPasteOpen?: boolean
  onCloseBatchPaste?: () => void
  isEditModalOpen?: boolean
  onCloseEditModal?: () => void
}

export function DeckCardsTab({
  embedded = false,
  deckId,
  currentPage: controlledPage,
  onPageChange: controlledOnPageChange,
  onTotalPagesChange,
  onSelectionChange,
  search: externalSearch = '',
  isQuickAddOpen: externalQuickAddOpen,
  onCloseQuickAdd: externalOnCloseQuickAdd,
  isBatchPasteOpen: externalBatchPasteOpen,
  onCloseBatchPaste: externalOnCloseBatchPaste,
  isEditModalOpen: externalEditModalOpen,
  onCloseEditModal: externalOnCloseEditModal,
}: DeckCardsTabProps) {
  const { id: paramId } = useParams()
  const id = deckId ? String(deckId) : paramId
  const [searchParams, setSearchParams] = useSearchParams()
  const subCol = searchParams.get('sub_col')
  const subVal = searchParams.get('sub_val')
  const queryClient = useQueryClient()

  const [internalSearch, setInternalSearch] = useState('')
  const search = externalSearch !== undefined ? externalSearch : internalSearch

  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<CardFilterStatus>('all')
  const [internalPage, setInternalPage] = useState(1)
  const pageSize = 50
  const [customColumns, setCustomColumns] = useState<string[] | null>(null)

  const currentPage = controlledPage !== undefined ? controlledPage : internalPage
  const setCurrentPage = (p: number) => {
    if (controlledOnPageChange) {
      controlledOnPageChange(p)
    } else {
      setInternalPage(p)
    }
  }

  // Debounce search input for snappy typing
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search)
      setCurrentPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [search])

  // Modals state (internal fallback if not controlled)
  const [internalQuickAddOpen, setInternalQuickAddOpen] = useState(false)
  const isQuickAddOpen = externalQuickAddOpen !== undefined ? externalQuickAddOpen : internalQuickAddOpen
  const handleCloseQuickAdd = () => {
    if (externalOnCloseQuickAdd) externalOnCloseQuickAdd()
    else setInternalQuickAddOpen(false)
  }

  const [internalBatchPasteOpen, setInternalBatchPasteOpen] = useState(false)
  const isBatchPasteOpen = externalBatchPasteOpen !== undefined ? externalBatchPasteOpen : internalBatchPasteOpen
  const handleCloseBatchPaste = () => {
    if (externalOnCloseBatchPaste) externalOnCloseBatchPaste()
    else setInternalBatchPasteOpen(false)
  }
  const [isCreateSlaveOpen, setIsCreateSlaveOpen] = useState(false)

  const [internalEditModalOpen, setInternalEditModalOpen] = useState(false)
  const isEditModalOpen = externalEditModalOpen !== undefined ? externalEditModalOpen : internalEditModalOpen
  const [editingCard, setEditingCard] = useState<CardData | null>(null)
  const handleCloseEditModal = () => {
    if (externalOnCloseEditModal) externalOnCloseEditModal()
    else setInternalEditModalOpen(false)
    setEditingCard(null)
  }

  const [isSavingCard, setIsSavingCard] = useState(false)
  const [isQuickAdding, setIsQuickAdding] = useState(false)

  // Multi-select state
  const [selectedCardIds, setSelectedCardIds] = useState<Set<number>>(new Set())
  const [isBulkProcessing, setIsBulkProcessing] = useState(false)

  useEffect(() => {
    if (onSelectionChange) {
      onSelectionChange(selectedCardIds.size > 0)
    }
  }, [selectedCardIds.size, onSelectionChange])

  // 1. Fetch server-side paginated questions list with keepPreviousData
  const { data, isLoading } = useQuery({
    queryKey: ['quiz-questions', id, currentPage, debouncedSearch, subCol, subVal],
    queryFn: async () => {
      if (!id) return { questions: [], total: 0 }
      const res = await axios.get(`/api/v1/deck/${id}/questions`, {
        params: {
          page: currentPage,
          size: pageSize,
          search: debouncedSearch.trim(),
          sub_col: subCol || undefined,
          sub_val: subVal !== null ? subVal : undefined
        }
      })
      return res.data
    },
    enabled: !!id,
    placeholderData: (previousData) => previousData,
    staleTime: 30 * 1000,
  })

  // 2. Fetch deck settings for practice settings & available columns
  const { data: deckData } = useQuery({
    queryKey: ['quiz', id],
    queryFn: async () => {
      if (!id) return null
      const res = await axios.get(`/api/v1/deck/${id}/data`)
      return res.data
    },
    enabled: !!id,
    staleTime: 60 * 1000,
  })

  const { data: practiceSettingsData } = useQuery({
    queryKey: ['deck-practice-settings', id],
    queryFn: async () => {
      if (!id) return null
      const res = await axios.get(`/api/v1/deck/${id}/practice-settings`)
      return res.data
    },
    enabled: !!id,
    staleTime: 60 * 1000,
  })

  useEffect(() => {
    const saved = practiceSettingsData?.user_settings?.cards_columns
    if (Array.isArray(saved) && saved.length > 0) {
      setCustomColumns(saved)
    }
  }, [practiceSettingsData])

  const availableColumns: string[] = useMemo(() => {
    const fromServer: string[] = Array.isArray(practiceSettingsData?.available_columns)
      ? practiceSettingsData.available_columns
      : []
    if (fromServer.length > 0) return fromServer
    const keys = new Set<string>()
    const rawList: CardData[] = data?.questions || []
    for (const c of rawList.slice(0, 10)) {
      if (c.others && typeof c.others === 'object') {
        for (const k of Object.keys(c.others)) {
          if (k && !k.startsWith('_')) keys.add(k)
        }
      }
    }
    return Array.from(keys)
  }, [practiceSettingsData, data?.questions])

  const defaultColumns: string[] = useMemo(() => {
    const firstCard: CardData | undefined = (data?.questions || [])[0]
    const hasPlainBack = Boolean(firstCard?.back || firstCard?.explanation)
    if (!hasPlainBack && availableColumns.includes('nghĩa')) {
      const preferred = ['front', 'nghĩa', 'cách_kết_hợp', 'cấp_độ']
      return preferred.filter((c) => c === 'front' || availableColumns.includes(c))
    }
    return ['front', 'back']
  }, [data?.questions, availableColumns])

  const visibleColumns: string[] = customColumns && customColumns.length > 0 ? customColumns : defaultColumns

  const persistVisibleColumns = async (cols: string[]) => {
    if (!id) return
    try {
      await axios.post(`/api/v1/deck/${id}/practice-settings`, {
        settings: { cards_columns: cols },
      })
      queryClient.invalidateQueries({ queryKey: ['deck-practice-settings', id] })
    } catch {
      toast.error('Failed to save column preference')
    }
  }

  const handleToggleColumn = (col: string) => {
    const base = visibleColumns
    const exists = base.includes(col)
    if (exists && base.length <= 1) {
      toast.error('At least 1 column must remain visible')
      return
    }
    const next = exists ? base.filter((c) => c !== col) : [...base, col]
    setCustomColumns(next)
    persistVisibleColumns(next)
  }

  const handleResetColumns = () => {
    setCustomColumns(defaultColumns)
    persistVisibleColumns(defaultColumns)
  }

  // Giữ lại tổng số thẻ đã biết gần nhất để không bao giờ bị reset về 0/1 trang trong lúc đang tải trang mới
  const lastKnownTotalRef = React.useRef(0)
  if (data?.total && data.total > 0) {
    lastKnownTotalRef.current = data.total
  }

  const rawCards: CardData[] = data?.questions || []
  const totalCards: number = data?.total ?? (lastKnownTotalRef.current || deckData?.questions_count || 0)

  // Filter Status Logic (Client-side refinement for starred / ignored)
  const displayedCards = useMemo(() => {
    return rawCards.filter((card) => {
      if (statusFilter === 'starred') return !!card.is_starred
      if (statusFilter === 'ignored') return !!card.is_ignored
      return true
    })
  }, [rawCards, statusFilter])

  // Total pages based on server total
  const totalPages = useMemo(() => {
    const effectiveTotal = totalCards > 0 ? totalCards : lastKnownTotalRef.current
    return Math.max(1, Math.ceil(effectiveTotal / pageSize))
  }, [totalCards, pageSize])

  useEffect(() => {
    if (onTotalPagesChange && totalPages > 0) {
      onTotalPagesChange(totalPages)
    }
  }, [totalPages, onTotalPagesChange])

  // Multi-selection helpers
  const isAllSelected = displayedCards.length > 0 && selectedCardIds.size === displayedCards.length

  const handleToggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedCardIds(new Set())
    } else {
      setSelectedCardIds(new Set(displayedCards.map((c) => c.id)))
    }
  }

  const handleToggleSelect = (cardId: number) => {
    setSelectedCardIds((prev) => {
      const next = new Set(prev)
      if (next.has(cardId)) next.delete(cardId)
      else next.add(cardId)
      return next
    })
  }

  const handleClearSelection = () => {
    setSelectedCardIds(new Set())
  }

  // Handlers
  const handleQuickAdd = async (payload: QuickAddCardPayload): Promise<boolean> => {
    setIsQuickAdding(true)
    try {
      await axios.post(`/api/v1/deck/${id}/flashcard`, {
        ...payload,
        options: []
      })
      queryClient.invalidateQueries({ queryKey: ['quiz-questions', id] })
      queryClient.invalidateQueries({ queryKey: ['quiz', id] })
      return true
    } catch (e) {
      alert('Failed to add card. Please try again.')
      return false
    } finally {
      setIsQuickAdding(false)
    }
  }

  const isStaticSlave = deckData?.deck_type === 'slave' && deckData?.slave_mode === 'static'

  const handleDeleteCard = async (cardId: number) => {
    if (isStaticSlave) {
      if (!window.confirm('Unlink this card from the Slave deck? (Original Master card remains untouched)')) return
      try {
        await unlinkCardFromSlave(Number(id), cardId)
        toast.success('Card unlinked from Slave deck')
        queryClient.invalidateQueries({ queryKey: ['quiz-questions', id] })
        queryClient.invalidateQueries({ queryKey: ['quiz', id] })
      } catch (e) {
        toast.error('Failed to unlink card')
      }
      return
    }
    if (!window.confirm('Are you sure you want to delete this card?')) return
    try {
      await axios.delete(`/api/v1/deck/question/${cardId}`)
      queryClient.invalidateQueries({ queryKey: ['quiz-questions', id] })
      queryClient.invalidateQueries({ queryKey: ['quiz', id] })
    } catch (e) {
      alert('Failed to delete card')
    }
  }

  const handleToggleStar = async (cardId: number) => {
    try {
      await axios.post(`/api/v1/deck/question/${cardId}/star`)
      queryClient.invalidateQueries({ queryKey: ['quiz-questions', id] })
    } catch (e) {
      console.error('Failed to toggle star', e)
    }
  }

  const handleToggleIgnore = async (cardId: number) => {
    try {
      await axios.post(`/api/v1/deck/question/${cardId}/ignore`)
      queryClient.invalidateQueries({ queryKey: ['quiz-questions', id] })
    } catch (e) {
      console.error('Failed to toggle ignore', e)
    }
  }

  const handleOpenEdit = (card: CardData) => {
    setEditingCard(card)
    if (externalEditModalOpen !== undefined) {
      // Handled via state in parent if needed
    } else {
      setInternalEditModalOpen(true)
    }
  }

  const handleSaveCardEdit = async (updatedData: any) => {
    setIsSavingCard(true)
    try {
      if (editingCard) {
        await axios.put(`/api/v1/deck/question/${editingCard.id}`, updatedData)
      } else {
        await axios.post(`/api/v1/deck/${id}/flashcard`, updatedData)
      }
      queryClient.invalidateQueries({ queryKey: ['quiz-questions', id] })
      queryClient.invalidateQueries({ queryKey: ['quiz', id] })
      handleCloseEditModal()
    } catch (e) {
      alert('Failed to save card. Please try again.')
    } finally {
      setIsSavingCard(false)
    }
  }

  // Bulk Actions
  const handleBulkDelete = async () => {
    if (selectedCardIds.size === 0) return
    if (!window.confirm(`Are you sure you want to delete ${selectedCardIds.size} selected cards?`)) return

    setIsBulkProcessing(true)
    try {
      const deletePromises = Array.from(selectedCardIds).map((cardId) =>
        axios.delete(`/api/v1/deck/question/${cardId}`)
      )
      await Promise.all(deletePromises)
      setSelectedCardIds(new Set())
      queryClient.invalidateQueries({ queryKey: ['quiz-questions', id] })
      queryClient.invalidateQueries({ queryKey: ['quiz', id] })
    } catch (e) {
      alert('Failed to delete selected cards')
    } finally {
      setIsBulkProcessing(false)
    }
  }

  const handleBulkStar = async () => {
    if (selectedCardIds.size === 0) return
    setIsBulkProcessing(true)
    try {
      const starPromises = Array.from(selectedCardIds).map((cardId) =>
        axios.post(`/api/v1/deck/question/${cardId}/star`)
      )
      await Promise.all(starPromises)
      queryClient.invalidateQueries({ queryKey: ['quiz-questions', id] })
    } catch (e) {
      console.error('Failed to star selected cards', e)
    } finally {
      setIsBulkProcessing(false)
    }
  }

  const handleBulkIgnore = async () => {
    if (selectedCardIds.size === 0) return
    setIsBulkProcessing(true)
    try {
      const ignorePromises = Array.from(selectedCardIds).map((cardId) =>
        axios.post(`/api/v1/deck/question/${cardId}/ignore`)
      )
      await Promise.all(ignorePromises)
      queryClient.invalidateQueries({ queryKey: ['quiz-questions', id] })
    } catch (e) {
      console.error('Failed to ignore selected cards', e)
    } finally {
      setIsBulkProcessing(false)
    }
  }

  return (
    <div className="w-full max-w-[1700px] 2xl:max-w-[1900px] mx-auto px-3.5 sm:px-6 lg:px-8 xl:px-10 py-2.5 space-y-2.5 text-left animate-in fade-in duration-200 relative pb-32">
      {/* 1. Sticky Filter Bar (Tất cả, Có sao, Đang ẩn, Chọn tất cả, Bulk actions) */}
      <div className="sticky top-0 z-20 bg-[#F8FAFC]/95 dark:bg-[#0b0f19]/95 backdrop-blur-md pt-0.5 pb-0.5">
        <DeckCardFilterBar
          status={statusFilter}
          onStatusChange={setStatusFilter}
          totalCount={totalCards}
          filteredCount={displayedCards.length}
          selectedCount={selectedCardIds.size}
          isAllSelected={isAllSelected}
          onToggleSelectAll={handleToggleSelectAll}
          onBulkDelete={handleBulkDelete}
          onBulkIgnore={handleBulkIgnore}
          onBulkStar={handleBulkStar}
          onClearSelection={handleClearSelection}
          availableColumns={availableColumns}
          visibleColumns={visibleColumns}
          onToggleColumn={handleToggleColumn}
          onResetColumns={handleResetColumns}
        />
      </div>

      {/* Active Sub-Lesson Filter Pill Banner */}
      {subCol && subVal !== null && (
        <div className="flex items-center justify-between p-2.5 px-3 bg-indigo-50/80 border border-indigo-100 rounded-2xl text-xs font-bold text-indigo-900 animate-in fade-in duration-150">
          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase font-black text-indigo-500">Group filter:</span>
            <span>{subCol}:</span>
            <span className="font-black bg-white px-2 py-0.5 rounded-lg border border-indigo-200/80 text-indigo-700">
              {subVal === '__empty__' ? '(Uncategorized)' : subVal}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {deckData?.deck_type !== 'slave' && (
              <button
                type="button"
                onClick={() => setIsCreateSlaveOpen(true)}
                className="text-[11px] font-black bg-indigo-600 text-white hover:bg-indigo-700 px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer"
              >
                <Link2 className="w-3 h-3" />
                <span>Create Slave</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSearchParams((prev) => {
                  const u = new URLSearchParams(prev)
                  u.delete('sub_col')
                  u.delete('sub_val')
                  return u
                }, { replace: true })
              }}
              className="text-[11px] font-black text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear filter</span>
            </button>
          </div>
        </div>
      )}

      {/* 2. Cards List */}
      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-24 bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 animate-pulse" />
          ))}
        </div>
      ) : displayedCards.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
          <span className="text-3xl block mb-2">🎴</span>
          <h3 className="text-sm font-black text-slate-800 dark:text-slate-100">No flashcards found</h3>
          <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
            {search ? 'Try searching with different keywords' : 'Tap "+ Quick Add" below to create your first card!'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {displayedCards.map((card, idx) => (
            <DeckCardItem
              key={card.id}
              card={card}
              index={(currentPage - 1) * pageSize + idx}
              isSelected={selectedCardIds.has(card.id)}
              visibleColumns={visibleColumns}
              onToggleSelect={() => handleToggleSelect(card.id)}
              onEdit={handleOpenEdit}
              onDelete={handleDeleteCard}
              onToggleStar={handleToggleStar}
              onToggleIgnore={handleToggleIgnore}
            />
          ))}
        </div>
      )}

      {/* 3. Docked Quick Add Panel */}
      <DeckCardQuickAdd
        isOpen={isQuickAddOpen}
        onClose={handleCloseQuickAdd}
        deckId={id!}
        onAddCard={handleQuickAdd}
        isAdding={isQuickAdding}
        onOpenFullEdit={() => {
          setEditingCard(null)
          if (externalEditModalOpen !== undefined) {
            // Handled via external trigger
          } else {
            setInternalEditModalOpen(true)
          }
        }}
      />

      {/* 4. Standalone Pagination Fallback (When not inside DeckDetailPage) */}
      {!controlledOnPageChange && (
        <div className="flex items-center justify-between pt-3 text-slate-400 text-xs font-bold">
          <span>
            Page {currentPage} / {totalPages} ({totalCards} cards)
          </span>

          <DeckPagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={setCurrentPage}
          />
        </div>
      )}

      {/* ═══════════ FLOATING BULK ACTION TOOLBAR ═══════════ */}
      <AnimatePresence>
        {selectedCardIds.size > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            transition={{ type: "spring", bounce: 0.15, duration: 0.3 }}
            className="fixed bottom-[calc(64px+env(safe-area-inset-bottom))] md:bottom-28 left-3 right-3 sm:left-6 sm:right-6 max-w-md mx-auto z-[150] bg-slate-900/95 backdrop-blur-xl text-white rounded-2xl p-2.5 shadow-2xl border border-slate-700/80 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 pl-1.5 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white text-xs font-black flex items-center justify-center shrink-0">
                {selectedCardIds.size}
              </span>
              <span className="text-xs font-bold text-slate-200 truncate">
                Selected {selectedCardIds.size} cards
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {deckData?.deck_type !== 'slave' && (
                <button
                  onClick={() => setIsCreateSlaveOpen(true)}
                  disabled={isBulkProcessing}
                  className="h-8 px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  title="Create Linked Slave Deck from selected cards"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Create Slave</span>
                </button>
              )}

              <button
                onClick={handleBulkStar}
                disabled={isBulkProcessing}
                className="h-8 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-400 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                title="Star selected cards"
              >
                <Star className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">Star</span>
              </button>

              <button
                onClick={handleBulkIgnore}
                disabled={isBulkProcessing}
                className="h-8 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                title="Hide selected cards"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Hide</span>
              </button>

              <button
                onClick={handleBulkDelete}
                disabled={isBulkProcessing}
                className="h-8 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50 shadow-sm shadow-rose-900/40"
                title="Delete selected cards"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>

              <button
                onClick={handleClearSelection}
                className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-all flex items-center justify-center cursor-pointer ml-1"
                title="Clear selection"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 5. Modals */}
      <DeckCardBatchPasteModal
        isOpen={isBatchPasteOpen}
        onClose={handleCloseBatchPaste}
        deckId={id!}
      />

      <FlashcardEditModal
        isOpen={isEditModalOpen || (editingCard !== null)}
        onClose={handleCloseEditModal}
        flashcard={editingCard}
        onSave={handleSaveCardEdit}
        isSaving={isSavingCard}
        practiceSettings={deckData?.practice_settings}
        masterDeckTitle={deckData?.deck_type === 'slave' ? (deckData?.master_title || 'Master Deck') : null}
      />

      <CreateSlaveModal
        isOpen={isCreateSlaveOpen}
        onClose={() => setIsCreateSlaveOpen(false)}
        masterDeckId={Number(deckData?.master_deck_id || id)}
        masterTitle={deckData?.title}
        selectedCardIds={Array.from(selectedCardIds)}
        filteredCardIds={displayedCards.map((c) => c.id)}
        activeFilterRules={(() => {
          const rules: SlaveFilterRules = {}
          if (subCol && subVal !== null) {
            if (subCol === 'unit') rules.unit = subVal
            else rules.others_filters = { [subCol]: subVal }
          }
          if (debouncedSearch.trim()) {
            rules.search = debouncedSearch.trim()
          }
          return Object.keys(rules).length > 0 ? rules : null
        })()}
        suggestedTitle={
          subCol && subVal
            ? `${deckData?.title || 'Deck'} · ${subVal === '__empty__' ? 'Uncategorized' : subVal}`
            : undefined
        }
        onCreated={() => {
          setSelectedCardIds(new Set())
          queryClient.invalidateQueries({ queryKey: ['quiz', id] })
          queryClient.invalidateQueries({ queryKey: ['dashboardData'] })
        }}
      />
    </div>
  )
}

export default DeckCardsTab
