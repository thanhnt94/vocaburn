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
  Users,
  FileSpreadsheet,
  ShieldAlert,
  Columns3,
  Layers,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export interface DeckSettingsTabProps {
  embedded?: boolean
  deckId?: string | number
}

export type SettingsScope = 'deck' | 'personal'
export type SettingsSubTab = 'general' | 'flashcard' | 'templates' | 'practice' | 'ai' | 'audio'

const VALID_SUB_TABS: SettingsSubTab[] = ['general', 'flashcard', 'templates', 'practice', 'ai', 'audio']

interface SectionItem {
  id: string
  subTab: SettingsSubTab
  section?: string
  label: string
  icon: any
  danger?: boolean
}

interface SidebarGroup {
  title: string
  items: SectionItem[]
}

const SIDEBAR_GROUPS: SidebarGroup[] = [
  {
    title: 'Deck & Data',
    items: [
      { id: 'general:info', subTab: 'general', section: 'info', label: 'Basic Info', icon: Settings },
      { id: 'general:collab', subTab: 'general', section: 'collab', label: 'Collaborators', icon: Users },
      { id: 'general:excel', subTab: 'general', section: 'excel', label: 'Excel Data', icon: FileSpreadsheet },
      { id: 'general:danger', subTab: 'general', section: 'danger', label: 'Danger Zone', icon: ShieldAlert, danger: true },
    ],
  },
  {
    title: 'Flashcard Setup',
    items: [
      { id: 'flashcard:cols', subTab: 'flashcard', section: 'cols', label: 'Data Columns', icon: Columns3 },
      { id: 'flashcard:sublessons', subTab: 'flashcard', section: 'sublessons', label: 'Sub-Lessons', icon: Layers },
      { id: 'flashcard:display', subTab: 'flashcard', section: 'display', label: 'Card Display', icon: BookmarkCheck },
    ],
  },
  {
    title: 'Modes & Formatting',
    items: [
      { id: 'templates:default', subTab: 'templates', label: 'Formulas & Tags', icon: Code2 },
      { id: 'practice:modes', subTab: 'practice', section: 'modes', label: 'Flashcard Modes', icon: Sparkles },
      { id: 'practice:drills', subTab: 'practice', section: 'drills', label: 'Practice Drills', icon: Sliders },
    ],
  },
  {
    title: 'AI & Audio',
    items: [
      { id: 'ai:prompts', subTab: 'ai', section: 'prompts', label: 'AI Prompts', icon: Sparkles },
      { id: 'ai:ruby', subTab: 'ai', section: 'ruby', label: 'Furigana Ruby', icon: Sparkles },
      { id: 'audio:channels', subTab: 'audio', section: 'channels', label: 'Audio Channels', icon: Volume2 },
      { id: 'audio:voices', subTab: 'audio', section: 'voices', label: 'Voice Matrix', icon: Volume2 },
      { id: 'audio:studio', subTab: 'audio', section: 'studio', label: 'TTS Studio', icon: Sparkles },
    ],
  },
]

const MOBILE_INNER_SECTIONS: Record<SettingsSubTab, Array<{ id: string; label: string; icon: any; danger?: boolean }>> = {
  general: [
    { id: 'info', label: 'Basic Info', icon: Settings },
    { id: 'collab', label: 'Collaborators', icon: Users },
    { id: 'excel', label: 'Excel Data', icon: FileSpreadsheet },
    { id: 'danger', label: 'Danger Zone', icon: ShieldAlert, danger: true },
  ],
  flashcard: [
    { id: 'cols', label: 'Data Columns', icon: Columns3 },
    { id: 'sublessons', label: 'Sub-Lessons', icon: Layers },
    { id: 'display', label: 'Card Display', icon: BookmarkCheck },
  ],
  templates: [],
  practice: [
    { id: 'modes', label: 'Flashcard Modes', icon: Sparkles },
    { id: 'drills', label: 'Practice Drills', icon: Sliders },
  ],
  ai: [
    { id: 'prompts', label: 'AI Prompts', icon: Sparkles },
    { id: 'ruby', label: 'Furigana Ruby', icon: Sparkles },
  ],
  audio: [
    { id: 'channels', label: 'Channels', icon: Volume2 },
    { id: 'voices', label: 'Voice Matrix', icon: Volume2 },
    { id: 'studio', label: 'TTS Studio', icon: Sparkles },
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

  // Scope: 'deck' (owner only) | 'personal' (available to all)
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

  // URL query parameter synchronization for Sub-Tabs & Sections
  const rawSubTab = searchParams.get('subtab')
  const normalizedSubTab = (
    (rawSubTab === 'columns' || rawSubTab === 'study' || rawSubTab === 'sublessons') ? 'flashcard' :
    (rawSubTab === 'excel' || rawSubTab === 'collab' || rawSubTab === 'danger') ? 'general' :
    rawSubTab
  ) as SettingsSubTab
  const activeSubTab: SettingsSubTab = VALID_SUB_TABS.includes(normalizedSubTab) ? normalizedSubTab : 'general'

  const sectionParam = searchParams.get('section')
  const defaultSectionForTab = MOBILE_INNER_SECTIONS[activeSubTab]?.[0]?.id || ''
  const activeSection = sectionParam || (
    rawSubTab === 'excel' ? 'excel' :
    rawSubTab === 'collab' ? 'collab' :
    rawSubTab === 'danger' ? 'danger' :
    rawSubTab === 'sublessons' ? 'sublessons' :
    rawSubTab === 'study' ? 'display' :
    rawSubTab === 'columns' ? 'cols' :
    defaultSectionForTab
  )

  const handleSelectNav = (newSubTab: SettingsSubTab, newSection?: string) => {
    setSearchParams((prev) => {
      const updated = new URLSearchParams(prev)
      updated.set('tab', 'settings')
      updated.delete('scope')
      if (newSubTab === 'general') {
        updated.delete('subtab')
      } else {
        updated.set('subtab', newSubTab)
      }
      if (newSection) {
        updated.set('section', newSection)
      } else {
        updated.delete('section')
      }
      return updated
    }, { replace: true })
  }

  const subTabs = [
    { id: 'general' as const, label: 'General', icon: Settings, color: 'text-indigo-600' },
    { id: 'flashcard' as const, label: 'Flashcard', icon: BookmarkCheck, color: 'text-blue-600' },
    { id: 'templates' as const, label: 'Formulas', icon: Code2, color: 'text-violet-600' },
    { id: 'practice' as const, label: 'Modes', icon: Sliders, color: 'text-amber-600' },
    { id: 'ai' as const, label: 'AI & Ruby', icon: Sparkles, color: 'text-purple-600' },
    { id: 'audio' as const, label: 'Audio', icon: Volume2, color: 'text-sky-600' },
  ]

  const mobileInnerSections = MOBILE_INNER_SECTIONS[activeSubTab] || []

  if (isLoading) {
    return (
      <div className="w-full max-w-[1700px] 2xl:max-w-[1900px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-6 space-y-4">
        <div className="h-12 bg-white rounded-2xl border border-slate-200/75 animate-pulse" />
        <div className="h-64 bg-white rounded-2xl border border-slate-200/75 animate-pulse" />
      </div>
    )
  }

  return (
    <div className="w-full max-w-[1700px] 2xl:max-w-[1900px] mx-auto px-3 sm:px-6 lg:px-8 xl:px-10 py-2.5 sm:py-4 space-y-3.5 text-left animate-in fade-in duration-200">
      {/* ═══════════ COMPACT SCOPE SWITCHER BAR ═══════════ */}
      {isOwner && (
        <div className="bg-white dark:bg-slate-900/90 px-3.5 py-2.5 rounded-2xl border border-slate-200/75 dark:border-slate-800 shadow-2xs flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={cn(
              "w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-colors",
              settingsScope === 'deck'
                ? "bg-indigo-50 text-indigo-600 border border-indigo-200/70 dark:bg-indigo-950/80 dark:text-indigo-400"
                : "bg-orange-50 text-orange-600 border border-orange-200/70 dark:bg-orange-950/80 dark:text-orange-400"
            )}>
              {settingsScope === 'deck' ? <Settings className="w-4 h-4" /> : <User className="w-4 h-4" />}
            </div>
            <div className="min-w-0 flex items-center gap-2 flex-wrap">
              <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                {settingsScope === 'deck' ? 'Deck Rules' : 'Personal Overrides'}
              </span>
              <span className={cn(
                "px-2 py-0.5 rounded-full text-[10px] font-bold border",
                settingsScope === 'deck'
                  ? "bg-indigo-50 border-indigo-200/70 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                  : "bg-orange-50 border-orange-200/70 text-orange-700 dark:bg-orange-950 dark:text-orange-300"
              )}>
                {settingsScope === 'deck' ? 'All Learners' : 'Only You'}
              </span>
            </div>
          </div>

          <div className="bg-slate-100 dark:bg-slate-800 p-1 rounded-xl flex items-center shrink-0 border border-slate-200/60 dark:border-slate-700">
            <button
              type="button"
              onClick={() => handleSelectScope('deck')}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer select-none",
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
                "flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer select-none",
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
        /* ═══════════ VIEW B: UNIFIED DECK CREATOR SETTINGS ═══════════ */
        <div className="lg:grid lg:grid-cols-12 lg:gap-5 items-start space-y-3 lg:space-y-0">
          {/* MOBILE/TABLET NAVIGATION (< lg): Unified Top Category Tabs + Inline Sub-Section Pills */}
          <div className="lg:hidden sticky top-0 z-30 bg-[#f8fafc]/95 backdrop-blur-md pt-0.5 pb-1 space-y-1.5">
            <div className="bg-white p-1 rounded-2xl border border-slate-200/75 shadow-2xs">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {subTabs.map((tab) => {
                  const Icon = tab.icon
                  const isActive = activeSubTab === tab.id
                  const defaultSec = MOBILE_INNER_SECTIONS[tab.id]?.[0]?.id

                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => handleSelectNav(tab.id, defaultSec)}
                      className={cn(
                        "flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-xl transition-all cursor-pointer select-none shrink-0 whitespace-nowrap text-xs",
                        isActive
                          ? "text-slate-900 font-bold bg-slate-100 border border-slate-200/80 shadow-2xs"
                          : "text-slate-500 hover:text-slate-800 hover:bg-slate-50 font-semibold"
                      )}
                    >
                      <Icon className={cn("w-3.5 h-3.5 shrink-0", isActive ? tab.color : "text-slate-400")} />
                      <span>{tab.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {mobileInnerSections.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-0.5">
                {mobileInnerSections.map((sec) => {
                  const Icon = sec.icon
                  const isActive = activeSection === sec.id
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => handleSelectNav(activeSubTab, sec.id)}
                      className={cn(
                        "flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-bold shrink-0 transition-all cursor-pointer whitespace-nowrap select-none border",
                        isActive
                          ? sec.danger
                            ? "bg-rose-50 text-rose-700 border-rose-200 shadow-2xs"
                            : "bg-indigo-50 text-indigo-700 border-indigo-200 shadow-2xs"
                          : "bg-white text-slate-500 hover:text-slate-800 border-slate-200/75"
                      )}
                    >
                      <Icon className={cn("w-3 h-3 shrink-0", isActive ? (sec.danger ? "text-rose-500" : "text-indigo-500") : "text-slate-400")} />
                      <span>{sec.label}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* DESKTOP LEFT SIDEBAR (lg+): 1-Click Direct Access to All 15 Settings Panels */}
          <aside className="hidden lg:block lg:col-span-3 lg:sticky lg:top-2">
            <div className="bg-white border border-slate-200/75 rounded-2xl p-2.5 shadow-2xs space-y-3.5">
              {SIDEBAR_GROUPS.map((group) => (
                <div key={group.title} className="space-y-1">
                  <div className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {group.title}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon
                      const isActive =
                        activeSubTab === item.subTab &&
                        (!item.section || activeSection === item.section)

                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectNav(item.subTab, item.section)}
                          className={cn(
                            "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs transition-all cursor-pointer select-none text-left",
                            isActive
                              ? item.danger
                                ? "bg-rose-50 text-rose-700 font-bold border border-rose-200/70"
                                : "bg-indigo-50 text-indigo-700 font-bold border border-indigo-200/70"
                              : item.danger
                                ? "text-rose-600/80 hover:bg-rose-50/50 font-semibold border border-transparent"
                                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-semibold border border-transparent"
                          )}
                        >
                          <Icon
                            className={cn(
                              "w-3.5 h-3.5 shrink-0",
                              isActive
                                ? item.danger ? "text-rose-600" : "text-indigo-600"
                                : item.danger ? "text-rose-400" : "text-slate-400"
                            )}
                          />
                          <span className="truncate">{item.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </aside>

          {/* RIGHT CONTENT AREA: Focused Readable Width */}
          <div className="lg:col-span-9 min-w-0 max-w-4xl">
            <AnimatePresence mode="wait">
              <motion.div
                key={`${activeSubTab}_${activeSection}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.15 }}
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
                    section={activeSection as any}
                  />
                )}

                {activeSubTab === 'ai' && (
                  <DeckAISettings
                    deckId={id!}
                    initialSettings={deckData?.practice_settings}
                    onSaved={() => refetch()}
                    section={activeSection as any}
                  />
                )}

                {activeSubTab === 'audio' && (
                  <DeckAudioSettings
                    deckId={id!}
                    initialSettings={deckData?.practice_settings}
                    onSaved={() => refetch()}
                    section={activeSection as any}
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
