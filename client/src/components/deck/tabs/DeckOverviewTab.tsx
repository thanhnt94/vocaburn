import React from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import axios from 'axios'
import { DeckFsrsStatsCard } from '../overview/DeckFsrsStatsCard'
import { DeckRecentHistory } from '../overview/DeckRecentHistory'
import { DeckSubLessonsSection } from '../overview/DeckSubLessonsSection'

export interface DeckOverviewTabProps {
  embedded?: boolean
  deckId?: string | number
  onNavigateTab?: (tab: string, params?: Record<string, string>) => void
}

export function DeckOverviewTab({
  deckId,
  onNavigateTab
}: DeckOverviewTabProps) {
  const { id: paramId } = useParams()
  const id = deckId ? String(deckId) : paramId
  const navigate = useNavigate()

  const { data: deckData, isLoading: isDeckLoading } = useQuery({
    queryKey: ['quiz', id],
    queryFn: async () => {
      if (!id) return null
      const res = await axios.get(`/api/v1/deck/${id}/data`)
      return res.data
    },
    enabled: !!id,
    staleTime: 30 * 1000,
  })

  const { data: masteryData, isLoading: isMasteryLoading } = useQuery({
    queryKey: ['quiz-mastery', id],
    queryFn: async () => {
      if (!id) return null
      const res = await axios.get(`/api/v1/deck/${id}/mastery`)
      return res.data
    },
    enabled: !!id,
    staleTime: 30 * 1000,
  })

  const totalCards = deckData?.questions_count ?? 0

  return (
    <div className="w-full max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-8 py-3.5 sm:py-5 text-left animate-in fade-in duration-200">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* MAIN COLUMN: Memory Dashboard + Lessons & Categories */}
        <div className="lg:col-span-8 space-y-4 sm:space-y-5 min-w-0">
          <DeckFsrsStatsCard
            stats={masteryData}
            isLoading={isMasteryLoading || isDeckLoading}
            totalCards={totalCards}
            onStudyAll={() => navigate(`/flashcard/${id}/play`)}
            onPracticeAll={() => navigate(`/practice/${id}/mcq`)}
          />

          <DeckSubLessonsSection
            deckId={id!}
            isOwner={Boolean(deckData?.is_creator || deckData?.can_edit)}
            onNavigateTab={onNavigateTab}
          />
        </div>

        {/* SIDEBAR COLUMN: Deck Info & Recent Activity */}
        <div className="lg:col-span-4 space-y-4 min-w-0">
          {(deckData?.description || (deckData?.tags && deckData.tags.length > 0)) && (
            <div className="p-4 sm:p-5 bg-white rounded-2xl sm:rounded-3xl border border-slate-200/70 shadow-2xs space-y-2.5">
              <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                About This Deck
              </h3>
              {deckData?.description && (
                <p className="text-xs text-slate-600 font-medium leading-relaxed">
                  {deckData.description}
                </p>
              )}
              {deckData?.tags && deckData.tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {deckData.tags.map((t: string) => (
                    <span
                      key={t}
                      className="px-2 py-0.5 rounded-lg bg-indigo-50/80 border border-indigo-100 text-indigo-700 text-[10px] font-black"
                    >
                      #{t}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <DeckRecentHistory
            attempts={deckData?.recent_attempts || []}
            isLoading={isDeckLoading}
            deckId={id!}
          />
        </div>
      </div>
    </div>
  )
}

export default DeckOverviewTab
