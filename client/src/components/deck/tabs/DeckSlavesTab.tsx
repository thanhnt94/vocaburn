import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import axios from 'axios'
import { toast } from '@/lib/toast'
import {
  GitBranch,
  Plus,
  Play,
  ExternalLink,
  Pencil,
  Unlink,
  Trash2,
  Filter,
  Layers,
  Globe,
  Lock,
  X,
  Check,
  Loader2,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface SlaveItem {
  id: number
  title: string
  description: string | null
  is_public: boolean
  slave_mode: 'dynamic' | 'static'
  slave_filter_json: Record<string, any> | null
  cards_count: number
  mastered_count: number
  due_count: number
  created_at: string | null
}

interface MasterSlavesResponse {
  master: {
    id: number
    title: string
    deck_type: string
    cards_count: number
  }
  slaves: SlaveItem[]
  facets: Record<string, string[]>
}

interface DeckSlavesTabProps {
  deckId: string | number
  canEdit?: boolean
}

function formatFilterChips(filterJson: Record<string, any> | null): string[] {
  if (!filterJson || typeof filterJson !== 'object') return []
  const chips: string[] = []
  if (filterJson.unit) {
    const u = Array.isArray(filterJson.unit) ? filterJson.unit.join(', ') : String(filterJson.unit)
    chips.push(`unit: ${u}`)
  }
  if (filterJson.others_filters && typeof filterJson.others_filters === 'object') {
    for (const [k, v] of Object.entries(filterJson.others_filters)) {
      if (v === null || v === undefined || v === '') continue
      const valStr = Array.isArray(v) ? v.join(', ') : String(v)
      if (valStr) chips.push(`${k}: ${valStr}`)
    }
  }
  if (filterJson.question_type) {
    chips.push(`type: ${filterJson.question_type}`)
  }
  if (filterJson.search) {
    chips.push(`search: "${filterJson.search}"`)
  }
  return chips
}

export default function DeckSlavesTab({ deckId, canEdit = false }: DeckSlavesTabProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const { data, isLoading, isError } = useQuery<MasterSlavesResponse>({
    queryKey: ['master-slaves', String(deckId)],
    queryFn: async () => {
      const res = await axios.get(`/api/v1/deck/${deckId}/slaves`)
      return res.data
    },
    enabled: Boolean(deckId),
  })

  // Modal state for Create / Edit Slave
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null)
  const [editingSlave, setEditingSlave] = useState<SlaveItem | null>(null)
  const [formTitle, setFormTitle] = useState('')
  const [formDesc, setFormDesc] = useState('')
  const [formSlaveMode, setFormSlaveMode] = useState<'dynamic' | 'static'>('dynamic')
  const [formIsPublic, setFormIsPublic] = useState(true)
  const [formFilterKey, setFormFilterKey] = useState('')
  const [formFilterVal, setFormFilterVal] = useState('')
  const [formSearch, setFormSearch] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [busyId, setBusyId] = useState<number | null>(null)

  const facets = data?.facets || {}
  const facetKeys = Object.keys(facets)

  const invalidateMaster = () => {
    queryClient.invalidateQueries({ queryKey: ['master-slaves', String(deckId)] })
    queryClient.invalidateQueries({ queryKey: ['deck-meta', String(deckId)] })
    queryClient.invalidateQueries({ queryKey: ['decks'] })
  }

  const openCreateModal = () => {
    const defaultKey = facetKeys[0] || ''
    const defaultVal = defaultKey && facets[defaultKey]?.[0] ? facets[defaultKey][0] : ''
    setEditingSlave(null)
    setFormTitle('')
    setFormDesc('')
    setFormSlaveMode('dynamic')
    setFormIsPublic(true)
    setFormFilterKey(defaultKey)
    setFormFilterVal(defaultVal)
    setFormSearch('')
    setModalMode('create')
  }

  const openEditModal = (slave: SlaveItem) => {
    const others = slave.slave_filter_json?.others_filters || {}
    const firstKey = Object.keys(others)[0] || facetKeys[0] || ''
    const rawVal = firstKey ? others[firstKey] : ''
    const valStr = Array.isArray(rawVal) ? String(rawVal[0] || '') : String(rawVal || '')

    setEditingSlave(slave)
    setFormTitle(slave.title)
    setFormDesc(slave.description || '')
    setFormSlaveMode(slave.slave_mode)
    setFormIsPublic(slave.is_public)
    setFormFilterKey(firstKey)
    setFormFilterVal(valStr)
    setFormSearch(slave.slave_filter_json?.search || '')
    setModalMode('edit')
  }

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!formTitle.trim()) {
      toast.error('Please enter a slave deck title')
      return
    }
    setIsSaving(true)
    try {
      const filterRules: Record<string, any> = {}
      if (formFilterKey && formFilterVal.trim()) {
        filterRules.others_filters = { [formFilterKey]: formFilterVal.trim() }
      }
      if (formSearch.trim()) {
        filterRules.search = formSearch.trim()
      }

      if (modalMode === 'create') {
        if (formSlaveMode === 'dynamic' && Object.keys(filterRules).length === 0) {
          toast.error('Dynamic filter slave requires at least one filter rule')
          setIsSaving(false)
          return
        }
        await axios.post(`/api/v1/deck/${deckId}/slaves`, {
          title: formTitle.trim(),
          description: formDesc.trim() || null,
          mode: formSlaveMode,
          filter_rules: formSlaveMode === 'dynamic' ? filterRules : null,
          is_public: formIsPublic,
        })
        toast.success('Slave deck created')
      } else if (modalMode === 'edit' && editingSlave) {
        const payload: Record<string, any> = {
          title: formTitle.trim(),
          description: formDesc.trim() || null,
          is_public: formIsPublic,
        }
        if (editingSlave.slave_mode === 'dynamic') {
          if (Object.keys(filterRules).length === 0) {
            toast.error('Dynamic filter slave requires at least one filter rule')
            setIsSaving(false)
            return
          }
          payload.slave_filter_json = filterRules
        }
        await axios.patch(`/api/v1/deck/${editingSlave.id}`, payload)
        toast.success('Slave deck updated')
      }
      setModalMode(null)
      invalidateMaster()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save slave deck')
    } finally {
      setIsSaving(false)
    }
  }

  const handleDetachSlave = async (slave: SlaveItem) => {
    if (!window.confirm(`Detach "${slave.title}" from this Master Deck? It will become a standalone standard deck.`)) {
      return
    }
    setBusyId(slave.id)
    try {
      await axios.patch(`/api/v1/deck/${slave.id}`, { detach_from_master: true })
      toast.success(`Detached "${slave.title}"`)
      invalidateMaster()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to detach slave deck')
    } finally {
      setBusyId(null)
    }
  }

  const handleDeleteSlave = async (slave: SlaveItem) => {
    if (!window.confirm(`Delete slave deck "${slave.title}"? Master cards will NOT be deleted.`)) {
      return
    }
    setBusyId(slave.id)
    try {
      await axios.delete(`/api/v1/deck/${slave.id}`)
      toast.success(`Deleted "${slave.title}"`)
      invalidateMaster()
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to delete slave deck')
    } finally {
      setBusyId(null)
    }
  }

  if (isLoading) {
    return (
      <div className="max-w-5xl mx-auto p-4 flex items-center justify-center py-16">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
      </div>
    )
  }

  if (isError || !data) {
    return (
      <div className="max-w-5xl mx-auto p-4 text-center py-12 text-xs font-bold text-rose-500">
        Failed to load slave decks.
      </div>
    )
  }

  const slaves = data.slaves || []

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-6 py-4 space-y-4">
      {/* Master Summary Header */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 text-white flex items-center justify-center shadow-xs shrink-0">
            <GitBranch className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white truncate">
                Slave Decks Manager
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black">
                {slaves.length} {slaves.length === 1 ? 'Slave' : 'Slaves'}
              </span>
            </div>
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
              Master Pool: <span className="font-extrabold text-indigo-600">{data.master.cards_count} cards</span> • All study progress syncs with Master
            </p>
          </div>
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={openCreateModal}
            className="h-9 px-3.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white text-xs font-black flex items-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>New Slave</span>
          </button>
        )}
      </div>

      {/* Empty State */}
      {slaves.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-2">
          <GitBranch className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-black text-slate-700 dark:text-slate-200">No Slave Decks Yet</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Create dynamic smart-filter slave decks (e.g. by level or difficulty) that share cards & FSRS progress with this Master Deck.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {slaves.map((slave) => {
            const pct = slave.cards_count > 0 ? Math.round((slave.mastered_count / slave.cards_count) * 100) : 0
            const chips = formatFilterChips(slave.slave_filter_json)
            const isBusy = busyId === slave.id

            return (
              <div
                key={slave.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-3.5 shadow-2xs hover:border-indigo-300/80 transition-all flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  {/* Top row: Title & badges */}
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/decks/${slave.id}`)}
                      className="text-left group cursor-pointer min-w-0"
                    >
                      <h3 className="text-sm font-black text-slate-900 dark:text-white group-hover:text-indigo-600 transition-colors truncate">
                        {slave.title}
                      </h3>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={cn(
                          'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold flex items-center gap-1 border',
                          slave.slave_mode === 'dynamic'
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200/80'
                            : 'bg-amber-50 text-amber-700 border-amber-200/80'
                        )}
                      >
                        {slave.slave_mode === 'dynamic' ? (
                          <><Filter className="w-2.5 h-2.5" /> Filter</>
                        ) : (
                          <><Layers className="w-2.5 h-2.5" /> Static</>
                        )}
                      </span>
                      <span
                        className="p-1 rounded-md bg-slate-100 text-slate-500"
                        title={slave.is_public ? 'Public' : 'Private'}
                      >
                        {slave.is_public ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                      </span>
                    </div>
                  </div>

                  {/* Description */}
                  {slave.description && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                      {slave.description}
                    </p>
                  )}

                  {/* Filter Chips */}
                  {chips.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {chips.map((c, idx) => (
                        <span
                          key={idx}
                          className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-bold border border-slate-200/70 dark:border-slate-700"
                        >
                          {c}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Stats & Progress */}
                  <div className="space-y-1 pt-0.5">
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <div className="flex items-center gap-2">
                        <span className="text-slate-700 dark:text-slate-200 font-extrabold">
                          {slave.cards_count} cards
                        </span>
                        {slave.due_count > 0 && (
                          <span className="px-1.5 py-0.2 rounded-full bg-orange-100 text-orange-700 text-[10px] font-black">
                            {slave.due_count} due
                          </span>
                        )}
                      </div>
                      <span className="text-emerald-600 font-extrabold">{pct}% mastered</span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => navigate(`/flashcard/${slave.id}/play?mode=fsrs`)}
                      className="h-7 px-2.5 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-[11px] font-black flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>Study</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/decks/${slave.id}`)}
                      className="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Open</span>
                    </button>
                  </div>

                  {canEdit && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openEditModal(slave)}
                        className="h-7 w-7 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-600 flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
                        title="Edit Slave Deck"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDetachSlave(slave)}
                        className="h-7 w-7 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-600 flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
                        title="Detach from Master"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteSlave(slave)}
                        className="h-7 w-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
                        title="Delete Slave Deck"
                      >
                        {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalMode &&
        createPortal(
          <div className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="w-full sm:max-w-md bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  {modalMode === 'create' ? 'Create Slave Deck' : 'Edit Slave Deck'}
                </h3>
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveModal} className="p-4 space-y-3 max-h-[80dvh] overflow-y-auto">
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1">
                    Title *
                  </label>
                  <input
                    type="text"
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="e.g. JLPT N2 Grammar"
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1">
                    Description
                  </label>
                  <input
                    type="text"
                    value={formDesc}
                    onChange={(e) => setFormDesc(e.target.value)}
                    placeholder="Optional short description"
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                </div>

                {modalMode === 'create' && (
                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-600 mb-1">
                      Slave Mode
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['dynamic', 'static'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setFormSlaveMode(m)}
                          className={cn(
                            'h-9 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all',
                            formSlaveMode === m
                              ? 'bg-indigo-50 border-indigo-400 text-indigo-700'
                              : 'bg-slate-50 border-slate-200 text-slate-500'
                          )}
                        >
                          {m === 'dynamic' ? <Filter className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
                          {m === 'dynamic' ? 'Dynamic Filter' : 'Static Links'}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {((modalMode === 'create' && formSlaveMode === 'dynamic') ||
                  (modalMode === 'edit' && editingSlave?.slave_mode === 'dynamic')) && (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 space-y-2.5">
                    <div className="text-[11px] font-black text-indigo-700 flex items-center gap-1">
                      <Filter className="w-3 h-3" /> Dynamic Filter Rule
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1">Field</label>
                        {facetKeys.length > 0 ? (
                          <select
                            value={formFilterKey}
                            onChange={(e) => {
                              const nextKey = e.target.value
                              setFormFilterKey(nextKey)
                              setFormFilterVal(facets[nextKey]?.[0] || '')
                            }}
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs font-bold"
                          >
                            <option value="">-- Select --</option>
                            {facetKeys.map((k) => (
                              <option key={k} value={k}>
                                {k}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={formFilterKey}
                            onChange={(e) => setFormFilterKey(e.target.value)}
                            placeholder="e.g. cấp_độ"
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs font-bold"
                          />
                        )}
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1">Value</label>
                        {formFilterKey && facets[formFilterKey]?.length ? (
                          <select
                            value={formFilterVal}
                            onChange={(e) => setFormFilterVal(e.target.value)}
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs font-bold"
                          >
                            {facets[formFilterKey].map((v) => (
                              <option key={v} value={v}>
                                {v}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={formFilterVal}
                            onChange={(e) => setFormFilterVal(e.target.value)}
                            placeholder="e.g. N2"
                            className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs font-bold"
                          />
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">
                        Keyword Filter (Optional)
                      </label>
                      <input
                        type="text"
                        value={formSearch}
                        onChange={(e) => setFormSearch(e.target.value)}
                        placeholder="Optional text match"
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium"
                      />
                    </div>
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={formIsPublic}
                    onChange={(e) => setFormIsPublic(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Public visibility
                </label>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalMode(null)}
                    className="h-9 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="h-9 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    <span>Save Changes</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  )
}
