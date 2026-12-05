import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import axios from 'axios'
import { motion, AnimatePresence } from 'framer-motion'
import { useAppStore } from '@/store/useAppStore'
import {
  DeckGeneralForm,
  DeckColumnSettings,
  DeckPracticeConfig,
  DeckAISettings,
  DeckAudioSettings,
  DeckExcelManager,
  DeckDangerZone,
  DeckCollaboratorsSettings,
  DeckPersonalSettings,
  DeckStudyDefaults,
  DeckSubLessonSettings,
  DeckTemplateSettings,
} from '../settings'
import {
  Settings,
  Sparkles,
  Volume2,
  Sliders,
  BookmarkCheck,
  User,
  Code2,
  Info,
  Users,
  FileSpreadsheet,
  ShieldAlert,
  Layers,
  Columns,
  Eye,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export interface DeckSettingsTabProps {
  embedded?: boolean
  deckId?: string | number
}

export type SettingsScope = 'deck' | 'personal'
export type SettingsSubTab = 'general' | 'flashcard' | 'templates' | 'practice' | 'ai' | 'audio'

const VALID_SUB_TABS: SettingsSubTab[] = ['general', 'flashcard', 'templates', 'practice', 'ai', 'audio']

interface SettingsNavItem {
  id: string
  subtab: SettingsSubTab
  section?: string
  label: string
  icon: any
  color: string
  danger?: boolean
}

const SETTINGS_GROUPS: { title: string; items: SettingsNavItem[] }[] = [
  {
    title: 'Deck & Data',
    items: [
      { id: 'general_info', subtab: 'general', section: 'info', label: 'General Info', icon: Info, color: 'text-indigo-600' },
      { id: 'general_collab', subtab: 'general', section: 'collab', label: 'Collaborators', icon: Users, color: 'text-sky-600' },
      { id: 'general_excel', subtab: 'general', section: 'excel', label: 'Excel Data', icon: FileSpreadsheet, color: 'text-emerald-600' },
      { id: 'general_danger', subtab: 'general', section: 'danger', label: 'Danger Zone', icon: ShieldAlert, color: 'text-rose-600', danger: true },
    ],
  },
  {
    title: 'Cards & Study',
    items: [
      { id: 'fc_cols', subtab: 'flashcard', section: 'cols', label: 'Columns & Mapping', icon: Columns, color: 'text-blue-600' },
      { id: 'fc_sublessons', subtab: 'flashcard', section: 'sublessons', label: 'Sub-Lessons', icon: Layers, color: 'text-indigo-600' },
      { id: 'fc_display', subtab: 'flashcard', section: 'display', label: 'Study Defaults', icon: Eye, color: 'text-amber-600' },
      { id: 'templates', subtab: 'templates', label: 'Formulas & Tags', icon: Code2, color: 'text-violet-600' },
    ],
  },
  {
    title: 'Modes & Media',
    items: [
      { id: 'practice', subtab: 'practice', label: 'Practice Modes', icon: Sliders, color: 'text-orange-600' },
      { id: 'ai', subtab: 'ai', label: 'AI & Ruby', icon: Sparkles, color: 'text-purple-600' },
      { id: 'audio', subtab: 'audio', label: 'Audio & TTS', icon: Volume2, color: 'text-sky-600' },
    ],
  },
]

const MOBILE_SUBTABS = [
  { id: 'general' as const, label: 'General', icon: Settings, color: 'text-indigo-600' },
  { id: 'flashcard' as const, label: 'Flashcard', icon: BookmarkCheck, color: 'text-blue-600' },
  { id: 'templates' as const, label: 'Formulas', icon: Code2, color: 'text-violet-600' },
  { id: 'practice' as const, label: 'Modes', icon: Sliders, color: 'text-amber-600' },
  { id: 'ai' as const, label: 'AI & Ruby', icon: Sparkles, color: 'text-purple-600' },
  { id: 'audio' as const, label: 'Audio', icon: Volume2, color: 'text-sky-600' },
]

const INNER_SECTIONS_BY_SUBTAB: Record<string, { id: string; label: string; icon: any }[]> = {
  general: [
    { id: 'info', label: 'General Info', icon: Info },
    { id: 'collab', label: 'Collaborators', icon: Users },
    { id: 'excel', label: 'Excel Data', icon: FileSpreadsheet },
    { id: 'danger', label: 'Danger Zone', icon: ShieldAlert },
  ],
  flashcard: [
    { id: 'cols', label: 'Columns', icon: Columns },
    { id: 'sublessons', label: 'Sub-Lessons', icon: Layers },
    { id: 'display', label: 'Study Defaults', icon: Eye },
  ],
}

export function DeckSettingsTab({ deckId }: DeckSettingsTabProps) {
  const { id: paramId } = useParams()
  const id = deckId ? String(deckId) : paramId
  const [searchParams, setSearchParams] = useSearchParams()
  const { user } = useAppStore()

  // Fetch Deck metadata
  const { data: deckData, isLoading, refetch } = useQuery({
    queryKey: ['quiz', id],
    queryFn: async () => {
      if (!id) return null
      const res = await axios.get(`/api/v1/deck/${id}/data`)
      return res.data
    },
    enabled: !!id,
    staleTime: 30 * 1000,
  })

  const isOwner = Boolean(
    deckData?.is_creator ||
    deckData?.can_edit ||
    (user && (deckData?.owner_id === user.id || deckData?.creator_id === user.id)) ||
    deckData?.is_collaborator ||
    user?.role === 'admin'
  )

  const scopeParam = searchParams.get('scope')
  const settingsScope: SettingsScope = (!isOwner || scopeParam === 'personal') ? 'personal' : 'deck'

  const handleSelectScope = (newScope: SettingsScope) => {
    setSearchParams((prev) => {
      const updated = new URLSearchParams(prev)
      updated.set('tab', 'settings')
      if (newScope === 'personal') {
        updated.set('scope', 'personal')
      } else {
        updated.delete('scope')
      }
      return updated
    }, { replace: true })
  }

  const rawSubTab = searchParams.get('subtab')
  const normalizedSubTab = (
    (rawSubTab === 'columns' || rawSubTab === 'study' || rawSubTab === 'sublessons') ? 'flashcard' :
    (rawSubTab === 'excel' || rawSubTab === 'collab' || rawSubTab === 'danger') ? 'general' :
    rawSubTab
  ) as SettingsSubTab
  const activeSubTab: SettingsSubTab = VALID_SUB_TABS.includes(normalizedSubTab) ? normalizedSubTab : 'general'

  const sectionParam = searchParams.get('section')
  const currentGeneralSection = sectionParam || (
    rawSubTab === 'excel' ? 'excel' :
    rawSubTab === 'collab' ? 'collab' :
    rawSubTab === 'danger' ? 'danger' :
    'info'
  )
  const currentFlashcardSection = sectionParam || (
    rawSubTab === 'study' ? 'display' :
    rawSubTab === 'sublessons' ? 'sublessons' :
    'cols'
  )
  const activeSection = activeSubTab === 'general'
    ? currentGeneralSection
    : activeSubTab === 'flashcard'
      ? currentFlashcardSection
      : ''

  const handleNavigateSetting = (subtab: SettingsSubTab, section?: string) => {
    setSearchParams((prev) => {
      const updated = new URLSearchParams(prev)
      updated.set('tab', 'settings')
      updated.delete('scope')
      if (subtab === 'general') {
        updated.delete('subtab')
      } else {
        updated.set('subtab', subtab)
      }
      if (section) {
        updated.set('section', section)
      } else {
        updated.delete('section')
      }
      return updated
    }, { replace: true })
  }

  if (isLoading) {
    return (
      <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-4">
        <div className="h-14 bg-white rounded-2xl border border-slate-200/75 animate-pulse" />
        <div className="h-72 bg-white rounded-2xl border border-slate-200/75 animate-pulse" />
      </div>
    )
  }

  const mobileInnerSections = INNER_SECTIONS_BY_SUBTAB[activeSubTab] || []

  return (
    <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-2.5 sm:py-4 space-y-3.5 text-left animate-in fade-in duration-200">
      {/* ═══════════ COMPACT SCOPE SWITCH HEADER ═══════════ */}
      {isOwner && (
        <div className="bg-white dark:bg-slate-900 px-3 py-2.5 sm:px-4 rounded-2xl border border-slate-200/75 dark:border-slate-800 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={cn(
              "w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border transition-colors",
              settingsScope === 'deck'
                ? "bg-indigo-50 border-indigo-200/70 text-indigo-600"
                : "bg-orange-50 border-orange-200/70 text-orange-600"
            )}>
              {settingsScope === 'deck' ? <Settings className="w-4 h-4" /> : <User className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  {settingsScope === 'deck' ? 'Global Deck Settings' : 'Personal Overrides'}
                </span>
                <span className={cn(
                  "px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0",
                  settingsScope === 'deck'
                    ? "bg-indigo-50 text-indigo-600 border border-indigo-200/60"
                    : "bg-orange-50 text-orange-600 border border-orange-200/60"
                )}>
                  {settingsScope === 'deck' ? 'All Learners' : 'Only You'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 font-medium truncate hidden sm:block">
                {settingsScope === 'deck'
                  ? 'Default rules, columns, audio, and study modes for everyone using this deck'
                  : 'Personal study preferences that override global deck defaults for your account'}
              </p>
            </div>
          </div>

          <div className="bg-slate-100/90 dark:bg-slate-800 p-1 rounded-xl flex items-center shrink-0 self-start sm:self-auto border border-slate-200/60 dark:border-slate-700 gap-0.5">
            <button
              type="button"
              onClick={() => handleSelectScope('deck')}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer select-none",
                settingsScope === 'deck'
                  ? "bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-400 shadow-2xs"
                  : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
              )}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Deck</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectScope('personal')}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer select-none",
                settingsScope === 'personal'
                  ? "bg-white dark:bg-slate-700 text-orange-600 dark:text-orange-400 shadow-2xs"
                  : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
              )}
            >
              <User className="w-3.5 h-3.5" />
              <span>Personal</span>
            </button>
          </div>
        </div>
      )}

      {/* ═══════════ VIEW A: PERSONAL SETTINGS ═══════════ */}
      {settingsScope === 'personal' ? (
        <div className="max-w-4xl">
          <DeckPersonalSettings
            deckId={id!}
            deckTitle={deckData?.title}
            isOwner={isOwner}
            onSaved={() => refetch()}
          />
        </div>
      ) : (
        /* ═══════════ VIEW B: UNIFIED 2-COL DESKTOP / CLEAN 2-LEVEL MOBILE ═══════════ */
        <div className="lg:grid lg:grid-cols-12 lg:gap-5 items-start">
          {/* MOBILE / TABLET UNIFIED NAVIGATION (< lg) */}
          <div className="lg:hidden sticky top-0 z-20 bg-[#f8fafc]/95 backdrop-blur-md pb-2.5 space-y-1.5">
            {/* Primary Categories */}
            <div className="bg-white p-1 rounded-2xl border border-slate-200/75 shadow-2xs">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {MOBILE_SUBTABS.map((tab) => {
                  const Icon = tab.icon
                  const isActive = activeSubTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => handleNavigateSetting(tab.id)}
                      className={cn(
                        "flex items-center gap-1.5 py-1.5 px-2.5 rounded-xl transition-all cursor-pointer select-none shrink-0 whitespace-nowrap text-xs",
                        isActive
                          ? "bg-slate-900 text-white font-bold shadow-2xs"
                          : "text-slate-500 hover:text-slate-900 hover:bg-slate-50 font-semibold"
                      )}
                    >
                      <Icon className={cn("w-3.5 h-3.5 shrink-0", isActive ? "text-orange-400" : tab.color)} />
                      <span>{tab.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Secondary Inner Sections (right below primary bar so user never jumps to bottom) */}
            {mobileInnerSections.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-0.5">
                {mobileInnerSections.map((sec) => {
                  const Icon = sec.icon
                  const isActive = activeSection === sec.id
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => handleNavigateSetting(activeSubTab, sec.id)}
                      className={cn(
                        "flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-bold shrink-0 transition-all cursor-pointer whitespace-nowrap border",
                        isActive
                          ? "bg-orange-50 border-orange-300 text-orange-700 shadow-2xs"
                          : "bg-white border-slate-200/75 text-slate-600 hover:text-slate-900"
                      )}
                    >
                      <Icon className={cn("w-3 h-3 shrink-0", isActive ? "text-orange-500" : "text-slate-400")} />
                      <span>{sec.label}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* DESKTOP LEFT SETTINGS SIDEBAR (lg+) */}
          <aside className="hidden lg:flex lg:col-span-3 flex-col gap-3 sticky top-3 bg-white border border-slate-200/75 rounded-2xl p-2.5 shadow-2xs">
            {SETTINGS_GROUPS.map((group) => (
              <div key={group.title} className="space-y-1">
                <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {group.title}
                </div>
                <div className="flex flex-col gap-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon
                    const isActive = item.section
                      ? (activeSubTab === item.subtab && activeSection === item.section)
                      : activeSubTab === item.subtab
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavigateSetting(item.subtab, item.section)}
                        className={cn(
                          "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer text-left",
                          isActive
                            ? item.danger
                              ? "bg-rose-50 text-rose-700 font-bold border border-rose-200/70"
                              : "bg-orange-50/90 text-orange-700 font-bold border border-orange-200/70 shadow-2xs"
                            : "text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent"
                        )}
                      >
                        <Icon className={cn("w-4 h-4 shrink-0", isActive ? (item.danger ? "text-rose-600" : "text-orange-500") : item.color)} />
                        <span className="truncate">{item.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </aside>

          {/* CONTENT PANEL */}
          <div className="lg:col-span-9 max-w-4xl min-w-0 pb-8">
            <AnimatePresence mode="wait">
              <motion.div
                key={`${activeSubTab}_${activeSection || 'default'}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.14 }}
              >
                {activeSubTab === 'general' && (
                  <div className="space-y-4">
                    {activeSection === 'info' && (
                      <DeckGeneralForm
                        deckId={id!}
                        initialData={deckData}
                        onSaved={() => refetch()}
                      />
                    )}
                    {activeSection === 'collab' && (
                      <DeckCollaboratorsSettings
                        deckId={id!}
                        isOwner={isOwner}
                      />
                    )}
                    {activeSection === 'excel' && (
                      <DeckExcelManager deckId={id!} />
                    )}
                    {activeSection === 'danger' && (
                      <DeckDangerZone deckId={id!} isOwner={isOwner} />
                    )}
                  </div>
                )}

                {activeSubTab === 'flashcard' && (
                  <div className="space-y-4">
                    {activeSection === 'cols' && (
                      <DeckColumnSettings
                        deckId={id!}
                        isOwner={isOwner}
                        hideSubLessons
                      />
                    )}
                    {activeSection === 'sublessons' && (
                      <DeckSubLessonSettings
                        deckId={id!}
                        onSaved={() => refetch()}
                      />
                    )}
                    {activeSection === 'display' && (
                      <DeckStudyDefaults
                        deckId={id!}
                        onSaved={() => refetch()}
                      />
                    )}
                  </div>
                )}

                {activeSubTab === 'templates' && (
                  <DeckTemplateSettings
                    deckId={id!}
                    initialSettings={deckData?.practice_settings}
                    availableColumns={deckData?.columns || deckData?.practice_settings?.column_order || []}
                    onSaved={() => refetch()}
                  />
                )}

                {activeSubTab === 'practice' && (
                  <DeckPracticeConfig
                    deckId={id!}
                    initialSettings={deckData?.practice_settings}
                    onSaved={() => refetch()}
                  />
                )}

                {activeSubTab === 'ai' && (
                  <DeckAISettings
                    deckId={id!}
                    initialSettings={deckData?.practice_settings}
                    onSaved={() => refetch()}
                  />
                )}

                {activeSubTab === 'audio' && (
                  <DeckAudioSettings
                    deckId={id!}
                    initialSettings={deckData?.practice_settings}
                    onSaved={() => refetch()}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      )}
    </div>
  )
}

export default DeckSettingsTab
