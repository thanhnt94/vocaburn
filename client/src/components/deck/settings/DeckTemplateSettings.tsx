import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { useQueryClient } from '@tanstack/react-query'
import { Code2, Plus, Save, Sparkles, Trash2 } from 'lucide-react'
import { useAutoSaveStore } from './useAutoSaveNotifier'

interface DeckTemplateSettingsProps {
  deckId: string
  initialSettings?: Record<string, any>
  onSaved?: () => void
}

interface TagEntry {
  key: string
  html: string
}

export const DeckTemplateSettings: React.FC<DeckTemplateSettingsProps> = ({
  deckId,
  initialSettings,
  onSaved,
}) => {
  const queryClient = useQueryClient()
  const [frontTemplate, setFrontTemplate] = useState('')
  const [backTemplate, setBackTemplate] = useState('')
  const [tagEntries, setTagEntries] = useState<TagEntry[]>([])
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    const ps = initialSettings || {}
    setFrontTemplate(typeof ps.front_template === 'string' ? ps.front_template : '')
    setBackTemplate(typeof ps.back_template === 'string' ? ps.back_template : '')
    const rawTags = ps.custom_tags && typeof ps.custom_tags === 'object' ? ps.custom_tags : {}
    setTagEntries(
      Object.entries(rawTags).map(([key, html]) => ({
        key,
        html: typeof html === 'string' ? html : String(html ?? ''),
      }))
    )
  }, [initialSettings])

  const handleAddTag = () => {
    setTagEntries((prev) => [
      ...prev,
      { key: '', html: '<div style="margin-top: 6px;">$1</div>' },
    ])
  }

  const handleUpdateTag = (idx: number, field: 'key' | 'html', value: string) => {
    setTagEntries((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item))
    )
  }

  const handleRemoveTag = (idx: number) => {
    setTagEntries((prev) => prev.filter((_, i) => i !== idx))
  }

  const handleSave = async () => {
    setIsSaving(true)
    useAutoSaveStore.getState().notifySaving('Saving card templates...')
    const customTagsObj: Record<string, string> = {}
    for (const entry of tagEntries) {
      const k = entry.key.trim()
      if (k) {
        customTagsObj[k] = entry.html
      }
    }

    try {
      await axios.post(`/api/v1/deck/${deckId}/practice-settings`, {
        is_creator: true,
        settings: {
          front_template: frontTemplate,
          back_template: backTemplate,
          custom_tags: customTagsObj,
        },
      })
      queryClient.invalidateQueries({ queryKey: ['deck-practice-settings', String(deckId)] })
      queryClient.invalidateQueries({ queryKey: ['quiz', String(deckId)] })
      useAutoSaveStore.getState().notifySaved('Card templates saved')
      if (onSaved) onSaved()
    } catch (err: any) {
      useAutoSaveStore
        .getState()
        .notifyError(err?.response?.data?.error || 'Failed to save card templates')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs p-4 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/70 dark:border-indigo-800/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
            <Code2 className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Dynamic Card Templates &amp; Custom Tags
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Render cards dynamically from columns using Mustache, BBCode tags, or Excel formulas (=IF...).
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          {isSaving ? 'Saving...' : 'Save Changes'}
        </button>
      </div>

      <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 p-2.5 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
        <div className="font-bold flex items-center gap-1 text-slate-700 dark:text-slate-200">
          <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
          Supported Syntax
        </div>
        <p>
          Placeholders: <code>{'{{front}}'}</code>, <code>{'{{col_name}}'}</code>, conditionals{' '}
          <code>{'{{#col}}...{{/col}}'}</code>, or Excel formulas starting with <code>=</code> (e.g.{' '}
          <code>{'=IF({{note}}<>"", "[box_amber]" & {{note}} & "[/box_amber]", "")'}</code>).
        </p>
        <p>
          Global tags: <code>[r]Kanji|reading[/r]</code>, <code>[hl]...[/hl]</code>,{' '}
          <code>[sub]...[/sub]</code>, <code>[ex]JP|VI[/ex]</code>, <code>[box_indigo]...[/box_indigo]</code>,{' '}
          <code>[pill_emerald]...[/pill_emerald]</code>.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3">
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
            Front Template
          </label>
          <textarea
            value={frontTemplate}
            onChange={(e) => setFrontTemplate(e.target.value)}
            rows={4}
            placeholder='e.g. {{front}} or =IF({{kanji}}<>"", "[r]" & {{kanji}} & "|" & {{reading}} & "[/r]", {{front}})'
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
            Back Template
          </label>
          <textarea
            value={backTemplate}
            onChange={(e) => setBackTemplate(e.target.value)}
            rows={6}
            placeholder='e.g. {{#meaning}}[box_indigo]{{meaning}}[/box_indigo]{{/meaning}} or Excel formula starting with ='
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
        </div>
      </div>

      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
              Deck Custom BBCode Tags
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Override or add tags scoped to this deck. Use <code>$1</code> (full body) or{' '}
              <code>{'{{1}}'}</code>, <code>{'{{2}}'}</code> (split by <code>|</code>).
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddTag}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Tag
          </button>
        </div>

        {tagEntries.length === 0 ? (
          <div className="text-xs text-slate-400 italic py-2">
            No deck-specific custom tags yet. Global default tags remain active.
          </div>
        ) : (
          <div className="space-y-2">
            {tagEntries.map((entry, idx) => (
              <div
                key={idx}
                className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40"
              >
                <input
                  type="text"
                  value={entry.key}
                  onChange={(e) => handleUpdateTag(idx, 'key', e.target.value)}
                  placeholder="tag_name"
                  className="sm:w-36 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={entry.html}
                  onChange={(e) => handleUpdateTag(idx, 'html', e.target.value)}
                  placeholder='<span class="...">$1</span>'
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => handleRemoveTag(idx)}
                  aria-label="Delete tag"
                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 self-end sm:self-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
