import axios from 'axios'

export type DeckHierarchyType = 'standard' | 'master' | 'slave'
export type SlaveMode = 'static' | 'dynamic'

export interface SlaveFilterRules {
  unit?: string | string[]
  others_filters?: Record<string, string | string[]>
  question_type?: string
  search?: string
}

export interface CreateSlaveDeckPayload {
  title: string
  description?: string
  mode: SlaveMode
  card_ids?: number[]
  filter_rules?: SlaveFilterRules
  is_public?: boolean
}

export interface MergeDecksToMasterPayload {
  source_deck_ids: number[]
  target_title: string
  description?: string
  keep_sources_as_slaves: boolean
}

export async function createSlaveDeck(masterId: number, payload: CreateSlaveDeckPayload) {
  const res = await axios.post(`/api/v1/deck/${masterId}/slaves`, payload)
  return res.data as {
    status: string
    id: number
    title: string
    deck_type: DeckHierarchyType
    master_deck_id: number
  }
}

export async function linkCardsToSlave(slaveId: number, cardIds: number[]) {
  const res = await axios.post(`/api/v1/deck/${slaveId}/cards/link`, { card_ids: cardIds })
  return res.data as { status: string; added: number }
}

export async function unlinkCardFromSlave(slaveId: number, cardId: number) {
  const res = await axios.delete(`/api/v1/deck/${slaveId}/cards/${cardId}/unlink`)
  return res.data as { status: string; removed: boolean }
}

export async function mergeDecksToMaster(payload: MergeDecksToMasterPayload) {
  const res = await axios.post('/api/v1/deck/merge-to-master', payload)
  return res.data as {
    status: string
    master_deck_id: number
    master_title: string
    moved_cards: number
    slave_deck_ids: number[]
  }
}
