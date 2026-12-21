import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Link2, Sparkles, Layers, Check } from 'lucide-react'
import { usePreventPullToRefresh } from '@/hooks/usePreventPullToRefresh'
import { createSlaveDeck, type SlaveFilterRules, type SlaveMode } from '@/lib/masterSlaveApi'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'

interface CreateSlaveModalProps {
  isOpen: boolean
  onClose: () => void
  masterDeckId: number
  masterTitle?: string
  selectedCardIds: number[]
  filteredCardIds: number[]
  activeFilterRules?: SlaveFilterRules | null
  suggestedTitle?: string
  onCreated?: (newSlaveId: number) => void
}

export function CreateSlaveModal({
  isOpen,
  onClose,
  masterDeckId,
  masterTitle,
  selectedCardIds,
  filteredCardIds,
  activeFilterRules,
  suggestedTitle,
  onCreated,
}: CreateSlaveModalProps) {
  const drawerRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)

  const hasFilterRules = Boolean(
    activeFilterRules &&
      (activeFilterRules.unit ||
        (activeFilterRules.others_filters && Object.keys(activeFilterRules.others_filters).length > 0) ||
        activeFilterRules.search)
  )

  const [title, setTitle] = useState('')
  const [mode, setMode] = useState<SlaveMode>(selectedCardIds.length > 0 ? 'static' : hasFilterRules ? 'dynamic' : 'static')
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (isOpen) {
      setTitle(suggestedTitle || (masterTitle ? `${masterTitle} · Subset` : 'New Linked Deck'))
      setMode(selectedCardIds.length > 0 ? 'static' : hasFilterRules ? 'dynamic' : 'static')
    }
  }, [isOpen, suggestedTitle, masterTitle, selectedCardIds.length, hasFilterRules])

  usePreventPullToRefresh({ isOpen, drawerRef, backdropRef, onClose })

  if (!isOpen) return null

  const staticIds = selectedCardIds.length > 0 ? selectedCardIds : filteredCardIds

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) {
      toast.error('Please enter a deck title')
      return
    }
    if (mode === 'static' && staticIds.length === 0) {
      toast.error('No cards selected or matched for static snapshot')
      return
    }
    setIsSubmitting(true)
    try {
      const res = await createSlaveDeck(masterDeckId, {
        title: title.trim(),
        mode,
        card_ids: mode === 'static' ? staticIds : undefined,
        filter_rules: mode === 'dynamic' ? activeFilterRules || undefined : undefined,
      })
      toast.success(`Created linked deck "${res.title}"`)
      onCreated?.(res.id)
      onClose()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to create linked deck')
    } finally {
      setIsSubmitting(false)
    }
  }

  return createPortal(
    <div
      ref={backdropRef}
      onClick={(e) => {
        if (e.target === backdropRef.current) onClose()
      }}
      className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
    >
      <div
        ref={drawerRef}
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90dvh] flex flex-col"
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Link2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Create Linked Slave Deck</h3>
              {masterTitle && (
                <p className="text-[11px] text-slate-500 truncate max-w-[230px]">From: {masterTitle}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100" aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4 overflow-y-auto">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Deck Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Shinkanzen N2 Core"
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">Sync Mode</label>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => setMode('static')}
                className={cn(
                  'flex items-start gap-2.5 p-3 rounded-xl border text-left transition-all',
                  mode === 'static'
                    ? 'border-indigo-500 bg-indigo-50/70'
                    : 'border-slate-200 hover:border-slate-300'
                )}
              >
                <Layers className={cn('w-4 h-4 mt-0.5 shrink-0', mode === 'static' ? 'text-indigo-600' : 'text-slate-400')} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">Static Snapshot</span>
                    {mode === 'static' && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Links {staticIds.length} {selectedCardIds.length > 0 ? 'selected' : 'matched'} cards. Edits sync with Master; you can add/unlink cards manually.
                  </p>
                </div>
              </button>

              <button
                type="button"
                disabled={!hasFilterRules}
                onClick={() => hasFilterRules && setMode('dynamic')}
                className={cn(
                  'flex items-start gap-2.5 p-3 rounded-xl border text-left transition-all',
                  !hasFilterRules && 'opacity-50 cursor-not-allowed',
                  mode === 'dynamic'
                    ? 'border-indigo-500 bg-indigo-50/70'
                    : 'border-slate-200 hover:border-slate-300'
                )}
              >
                <Sparkles className={cn('w-4 h-4 mt-0.5 shrink-0', mode === 'dynamic' ? 'text-indigo-600' : 'text-slate-400')} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">Dynamic Smart Filter</span>
                    {mode === 'dynamic' && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {hasFilterRules
                      ? 'Auto-updates whenever Master adds cards matching the current filter.'
                      : 'Apply a category or search filter first to enable Smart Filter.'}
                  </p>
                </div>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 py-2.5 px-3 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50"
            >
              {isSubmitting ? 'Creating...' : 'Create Linked Deck'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}
