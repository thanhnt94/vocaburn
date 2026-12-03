import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { useQueryClient } from '@tanstack/react-query'
import { Code2, Database, Lock, Plus, Save, Sparkles, Trash2 } from 'lucide-react'
import { useAutoSaveStore } from './useAutoSaveNotifier'

interface DeckTemplateSettingsProps {
  deckId: string
  initialSettings?: Record<string, any>
  availableColumns?: string[]
  onSaved?: () => void
}

interface TagEntry {
  key: string
  html: string
}

interface FormulaEntry {
  col: string
  formula: string
}

export const DeckTemplateSettings: React.FC<DeckTemplateSettingsProps> = ({
  deckId,
  initialSettings,
  availableColumns = [],
  onSaved,
}) => {
  const queryClient = useQueryClient()
  const [frontFormula, setFrontFormula] = useState('')
  const [backFormula, setBackFormula] = useState('')
  const [extraFormulas, setExtraFormulas] = useState<FormulaEntry[]>([])
  const [tagEntries, setTagEntries] = useState<TagEntry[]>([])
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    const ps = initialSettings || {}
    const rawFormulas =
      ps.column_formulas && typeof ps.column_formulas === 'object' ? ps.column_formulas : {}

    setFrontFormula(
      typeof rawFormulas.front === 'string' && rawFormulas.front
        ? rawFormulas.front
        : typeof ps.front_template === 'string'
          ? ps.front_template
          : ''
    )
    setBackFormula(
      typeof rawFormulas.back === 'string' && rawFormulas.back
        ? rawFormulas.back
        : typeof ps.back_template === 'string'
          ? ps.back_template
          : ''
    )

    setExtraFormulas(
      Object.entries(rawFormulas)
        .filter(([col]) => col !== 'front' && col !== 'back')
        .map(([col, formula]) => ({
          col,
          formula: typeof formula === 'string' ? formula : String(formula ?? ''),
        }))
    )

    const rawTags = ps.custom_tags && typeof ps.custom_tags === 'object' ? ps.custom_tags : {}
    setTagEntries(
      Object.entries(rawTags).map(([key, html]) => ({
        key,
        html: typeof html === 'string' ? html : String(html ?? ''),
      }))
    )
  }, [initialSettings])

  const formulaColumnSet = useMemo(() => {
    const set = new Set<string>()
    if (frontFormula.trim()) set.add('front')
    if (backFormula.trim()) set.add('back')
    for (const f of extraFormulas) {
      if (f.col.trim() && f.formula.trim()) set.add(f.col.trim())
    }
    return set
  }, [frontFormula, backFormula, extraFormulas])

  const pureDataColumns = useMemo(() => {
    const baseCols = availableColumns.length > 0 ? availableColumns : ['front', 'back']
    return baseCols.filter((c) => !formulaColumnSet.has(c))
  }, [availableColumns, formulaColumnSet])

  const handleAddExtraFormula = () => {
    setExtraFormulas((prev) => [...prev, { col: '', formula: '=' }])
  }

  const handleUpdateExtraFormula = (idx: number, field: 'col' | 'formula', value: string) => {
    setExtraFormulas((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item))
    )
  }

  const handleRemoveExtraFormula = (idx: number) => {
    setExtraFormulas((prev) => prev.filter((_, i) => i !== idx))
  }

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
    useAutoSaveStore.getState().notifySaving('Saving formulas & custom tags...')

    const columnFormulasObj: Record<string, string> = {}
    if (frontFormula.trim()) columnFormulasObj.front = frontFormula.trim()
    if (backFormula.trim()) columnFormulasObj.back = backFormula.trim()
    for (const item of extraFormulas) {
      const c = item.col.trim()
      const f = item.formula.trim()
      if (c && f) {
        columnFormulasObj[c] = f
      }
    }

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
          front_template: '',
          back_template: '',
          column_formulas: columnFormulasObj,
          custom_tags: customTagsObj,
        },
      })
      queryClient.invalidateQueries({ queryKey: ['deck-practice-settings', String(deckId)] })
      queryClient.invalidateQueries({ queryKey: ['quiz', String(deckId)] })
      useAutoSaveStore.getState().notifySaved('Formulas & custom tags saved')
      if (onSaved) onSaved()
    } catch (err: any) {
      useAutoSaveStore
        .getState()
        .notifyError(err?.response?.data?.error || 'Failed to save formulas & custom tags')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header + Save */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs p-4 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/70 dark:border-indigo-800/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
            <Code2 className="w-4.5 h-4.5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-slate-900 dark:text-white">
              Column Formulas &amp; BBCode Tags
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Write Excel formulas (<code>=IF(...)</code>) for computed columns. All BBCode tags in formulas or data columns render automatically.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          {isSaving ? 'Saving...' : 'Save Changes'}
        </button>
      </div>

      {/* Column Role Split: Formula Columns vs Pure Data Columns */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200/70 dark:border-indigo-900/60 p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-black text-indigo-700 dark:text-indigo-300">
            <Lock className="w-3.5 h-3.5" />
            Formula Columns ({formulaColumnSet.size})
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Locked on individual cards; computed dynamically from pure data columns.
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {formulaColumnSet.size === 0 ? (
              <span className="text-xs text-slate-400 italic">No formula columns configured</span>
            ) : (
              Array.from(formulaColumnSet).map((col) => (
                <span
                  key={col}
                  className="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] font-mono font-bold"
                >
                  {col}
                </span>
              ))
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-emerald-200/70 dark:border-emerald-900/60 p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-black text-emerald-700 dark:text-emerald-300">
            <Database className="w-3.5 h-3.5" />
            Pure Data Columns ({pureDataColumns.length})
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Stored and editable directly on each card.
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {pureDataColumns.map((col) => (
              <span
                key={col}
                className="px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[11px] font-mono font-bold"
              >
                {col}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Excel Formula Columns */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs p-4 space-y-4">
        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 p-2.5 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
          <div className="font-bold flex items-center gap-1 text-slate-700 dark:text-slate-200">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
            Excel Formula &amp; BBCode Syntax
          </div>
          <p>
            Reference columns with <code>{'{{col_name}}'}</code> inside Excel formulas starting with <code>=</code>{' '}
            (supports <code>IF</code>, <code>AND</code>, <code>OR</code>, <code>NOT</code>, <code>SUBSTITUTE</code>,{' '}
            <code>TEXTJOIN</code>, <code>CHAR(10)</code>, <code>&amp;</code>, <code>=</code>, <code>&lt;&gt;</code>).
          </p>
          <p>
            Global BBCode tags: <code>[r]Kanji|reading[/r]</code>, <code>[hl]...[/hl]</code>, <code>[sub]...[/sub]</code>,{' '}
            <code>[ex]JP|VI[/ex]</code>, <code>[box_indigo]...[/box_indigo]</code>,{' '}
            <code>[pill_emerald]...[/pill_emerald]</code>.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Front Column Formula (<code>front</code>)
            </label>
            <textarea
              value={frontFormula}
              onChange={(e) => setFrontFormula(e.target.value)}
              rows={4}
              placeholder='Leave empty for pure data, or enter e.g. =IF({{kanji}}<>"", "[r]" & {{kanji}} & "|" & {{reading}} & "[/r]", {{word}})'
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Back Column Formula (<code>back</code>)
            </label>
            <textarea
              value={backFormula}
              onChange={(e) => setBackFormula(e.target.value)}
              rows={6}
              placeholder='Leave empty for pure data, or enter Excel formula e.g. =IF({{meaning}}<>"", "[box_indigo]" & {{meaning}} & "[/box_indigo]", "")'
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            />
          </div>
        </div>

        {/* Additional Formula Columns */}
        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Other Formula Columns
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Define Excel formulas for any additional columns beyond <code>front</code> and <code>back</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddExtraFormula}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Formula Column
            </button>
          </div>

          {extraFormulas.length === 0 ? (
            <div className="text-xs text-slate-400 italic py-1">
              No extra formula columns.
            </div>
          ) : (
            <div className="space-y-2">
              {extraFormulas.map((item, idx) => (
                <div
                  key={idx}
                  className="flex flex-col sm:flex-row items-stretch sm:items-start gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40"
                >
                  <input
                    type="text"
                    value={item.col}
                    onChange={(e) => handleUpdateExtraFormula(idx, 'col', e.target.value)}
                    placeholder="column_name"
                    className="sm:w-40 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-100"
                  />
                  <textarea
                    value={item.formula}
                    onChange={(e) => handleUpdateExtraFormula(idx, 'formula', e.target.value)}
                    rows={2}
                    placeholder='={{word}} & " - " & {{meaning}}'
                    className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => handleRemoveExtraFormula(idx)}
                    aria-label="Delete formula column"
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

      {/* Deck Custom BBCode Tags */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs p-4 space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
              Deck Custom BBCode Tags
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Override or add tags scoped to this deck. Automatically applied across all card content and formula outputs.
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
