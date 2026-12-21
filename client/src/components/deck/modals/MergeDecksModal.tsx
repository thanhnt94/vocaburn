import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Crown, Link2 } from 'lucide-react'
import { usePreventPullToRefresh } from '@/hooks/usePreventPullToRefresh'
import { mergeDecksToMaster } from '@/lib/masterSlaveApi'
import { toast } from '@/lib/toast'

export interface MergeSourceDeck {
  id: number
  title: string
  questions_count: number
}

interface MergeDecksModalProps {
  isOpen: boolean
  onClose: () => void
  selectedDecks: MergeSourceDeck[]
  onMerged?: (masterDeckId: number) => void
}

export function MergeDecksModal({
  isOpen,
  onClose,
  selectedDecks,
  onMerged,
}: MergeDecksModalProps) {
  const drawerRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const [targetTitle, setTargetTitle] = useState('')
  const [keepSourcesAsSlaves, setKeepSourcesAsSlaves] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (isOpen && selectedDecks.length > 0) {
      setTargetTitle(`${selectedDecks[0].title} (Master)`)
      setKeepSourcesAsSlaves(true)
    }
  }, [isOpen, selectedDecks])

  usePreventPullToRefresh({ isOpen, drawerRef, backdropRef, onClose })

  if (!isOpen) return null

  const totalCards = selectedDecks.reduce((acc, d) => acc + (d.questions_count || 0), 0)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (selectedDecks.length < 2) {
      toast.error('Select at least 2 decks to merge')
      return
    }
    if (!targetTitle.trim()) {
      toast.error('Please enter a Master deck title')
      return
    }
    setIsSubmitting(true)
    try {
      const res = await mergeDecksToMaster({
        source_deck_ids: selectedDecks.map((d) => d.id),
        target_title: targetTitle.trim(),
        keep_sources_as_slaves: keepSourcesAsSlaves,
      })
      toast.success(`Merged ${res.moved_cards} cards into Master "${res.master_title}"`)
      onMerged?.(res.master_deck_id)
      onClose()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to merge decks')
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
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <Crown className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Merge into Master Deck</h3>
              <p className="text-[11px] text-slate-500">
                {selectedDecks.length} decks · {totalCards} total cards (FSRS preserved)
              </p>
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
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Master Deck Title</label>
            <input
              type="text"
              value={targetTitle}
              onChange={(e) => setTargetTitle(e.target.value)}
              placeholder="Master deck title"
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
              autoFocus
            />
          </div>

          <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/80 space-y-1 max-h-32 overflow-y-auto">
            {selectedDecks.map((d) => (
              <div key={d.id} className="flex items-center justify-between text-xs text-slate-700">
                <span className="truncate pr-2 font-medium">{d.title}</span>
                <span className="text-[11px] text-slate-500 shrink-0">{d.questions_count} cards</span>
              </div>
            ))}
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-indigo-50/40 cursor-pointer">
            <input
              type="checkbox"
              checked={keepSourcesAsSlaves}
              onChange={(e) => setKeepSourcesAsSlaves(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <div className="text-xs">
              <div className="font-semibold text-slate-900 flex items-center gap-1">
                <Link2 className="w-3.5 h-3.5 text-indigo-600" />
                Keep original decks as Linked Slaves
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Original decks stay on your dashboard linked to the new Master deck, keeping all card IDs and FSRS progress intact.
              </p>
            </div>
          </label>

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
              className="flex-1 py-2.5 px-3 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-50"
            >
              {isSubmitting ? 'Merging...' : 'Merge into Master'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}
