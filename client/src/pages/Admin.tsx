import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import { useAppStore } from '../store/useAppStore';
import { setCentralAuthUrl } from '../components/common/MediaUrlInput';
import { PageLoadingScreen } from '../components/common/PageLoadingScreen';
import { 
  Sparkles, Zap, BookOpen, Plus, Edit2, Trash2, RotateCcw, X, Save,
  Sliders, Volume2, Eye, Move, Layout 
} from 'lucide-react';

const CardListSelector = ({ 
  cards, 
  selectedIds, 
  onChange 
}: { 
  cards: Array<{ id: number, content: string, missing: boolean }>, 
  selectedIds: number[], 
  onChange: (ids: number[]) => void 
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  
  const filteredCards = cards.filter(c => 
    c.content.toLowerCase().includes(searchQuery.toLowerCase())
  );
  
  const handleToggle = (id: number) => {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter(x => x !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  const selectAll = () => {
    onChange(filteredCards.map(c => c.id));
  };

  const deselectAll = () => {
    onChange([]);
  };

  const selectMissingOnly = () => {
    onChange(filteredCards.filter(c => c.missing).map(c => c.id));
  };

  return (
    <div className="mt-6 border border-white/5 rounded-3xl p-6 bg-slate-900/50 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h4 className="text-sm font-black uppercase tracking-wider text-slate-400">Select Cards to Sync ({selectedIds.length}/{cards.length} selected)</h4>
          <p className="text-[10px] text-slate-500 mt-0.5">Select cards you want to generate or synchronize.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button 
            type="button"
            onClick={selectAll} 
            className="px-3 py-1.5 bg-white/5 hover:bg-white/10 text-[9px] font-black uppercase tracking-wider rounded-xl text-slate-300 active:scale-95 transition-all"
          >
            All
          </button>
          <button 
            type="button"
            onClick={selectMissingOnly} 
            className="px-3 py-1.5 bg-indigo-500/20 hover:bg-indigo-500/30 text-[9px] font-black uppercase tracking-wider rounded-xl text-indigo-400 active:scale-95 transition-all"
          >
            Missing Only
          </button>
          <button 
            type="button"
            onClick={deselectAll} 
            className="px-3 py-1.5 bg-white/5 hover:bg-white/10 text-[9px] font-black uppercase tracking-wider rounded-xl text-slate-300 active:scale-95 transition-all"
          >
            Deselect All
          </button>
        </div>
      </div>

      <div className="relative">
        <input 
          type="text"
          placeholder="Search cards..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full bg-[#0d1321]/60 border border-white/10 rounded-2xl px-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/50"
        />
      </div>

      <div className="max-h-[300px] overflow-y-auto custom-scrollbar border border-white/5 rounded-2xl divide-y divide-white/5 bg-[#0d1321]/40 pr-1">
        {filteredCards.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 font-bold">No cards found</div>
        ) : (
          filteredCards.map((c) => {
            const isSelected = selectedIds.includes(c.id);
            return (
              <div 
                key={c.id} 
                onClick={() => handleToggle(c.id)}
                className={`flex items-center gap-3 p-3 text-xs cursor-pointer transition-colors ${isSelected ? 'bg-indigo-500/5' : 'hover:bg-white/5'}`}
              >
                <div className="shrink-0 text-indigo-500">
                  {isSelected ? (
                    <div className="w-4 h-4 bg-indigo-600 rounded flex items-center justify-center text-white text-[10px] font-bold">✓</div>
                  ) : (
                    <div className="w-4 h-4 border border-white/20 rounded" />
                  )}
                </div>
                <div className="flex-1 font-bold text-slate-300 truncate min-w-0">{c.content}</div>
                <div className="shrink-0">
                  {c.missing ? (
                    <span className="px-2 py-0.5 rounded-lg text-[8px] font-black uppercase tracking-wider bg-amber-500/10 text-amber-400 border border-amber-500/20">Missing</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-lg text-[8px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">Available</span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default function Admin() {
  const navigate = useNavigate();
  const { tab } = useParams();
  const { user, isLoggedIn, isLoading, setGlobalCardTags: setStoreGlobalCardTags } = useAppStore();

  const [activeTab, setActiveTab] = useState<'sso' | 'ai' | 'telegram' | 'users' | 'maintenance' | 'tts' | 'ai-batch' | 'image-batch' | 'furigana-batch' | 'templates' | 'mascots' | 'dashboard'>('sso');
  const [globalLoading, setGlobalLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Tab: Study Templates state
  const [studyTemplates, setStudyTemplates] = useState<any[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const [globalCardTags, setGlobalCardTags] = useState<Record<string, string>>({});
  const [isLoadingCardTags, setIsLoadingCardTags] = useState(false);
  const [isSavingCardTags, setIsSavingCardTags] = useState(false);
  const [newCardTagName, setNewCardTagName] = useState('');
  const [newCardTagTemplate, setNewCardTagTemplate] = useState('');
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [templateModalTab, setTemplateModalTab] = useState<'general' | 'gestures' | 'display' | 'media' | 'algorithm'>('general');
  const [templateFormData, setTemplateFormData] = useState({
    id: '',
    name: '',
    description: '',
    icon: 'sparkles',
    badge: '',
    settings: {
      card_flip_trigger: 'both',
      card_rating_mode: 'both',
      quiz_learning_mode: 'fsrs',
      front_valign: 'center',
      front_halign: 'left',
      back_valign: 'center',
      back_halign: 'left',
      autoplay_audio: 'always',
      show_images: 'both',
      show_fsrs: true,
      sfx_enabled: true,
      haptic_enabled: true,
      random_enabled: false,
      quick_learn_enabled: false,
    }
  });

  // Tab: Mascot Gallery state
  type MascotCategory = 'active' | 'celebrating' | 'mastered' | 'sleepy';
  type MascotEntry = { img: string; headline: string; alt: string };
  const [mascotsConfig, setMascotsConfig] = useState<Record<MascotCategory, MascotEntry[]> & { cheer_quotes: string[] }>({
    active: [],
    celebrating: [],
    mastered: [],
    sleepy: [],
    cheer_quotes: [],
  });
  const [mascotCategoryTab, setMascotCategoryTab] = useState<MascotCategory>('active');
  const [isLoadingMascots, setIsLoadingMascots] = useState(false);
  const [isSavingMascots, setIsSavingMascots] = useState(false);
  const [newMascotImg, setNewMascotImg] = useState('');
  const [newMascotHeadline, setNewMascotHeadline] = useState('');
  const [newMascotAlt, setNewMascotAlt] = useState('');
  const [newCheerQuote, setNewCheerQuote] = useState('');

  // Tab: Dashboard & Discover Config state
  type DashboardAnnouncement = {
    enabled: boolean;
    title: string;
    message: string;
    tone: 'indigo' | 'amber' | 'emerald' | 'rose';
    cta_label: string;
    cta_url: string;
  };
  type DashboardAdminConfig = {
    announcement: DashboardAnnouncement;
    featured_deck_ids: number[];
    minutes_per_due_card: number;
    min_estimated_minutes: number;
  };
  const [dashboardConfig, setDashboardConfig] = useState<DashboardAdminConfig>({
    announcement: { enabled: false, title: '', message: '', tone: 'indigo', cta_label: '', cta_url: '' },
    featured_deck_ids: [],
    minutes_per_due_card: 0.12,
    min_estimated_minutes: 2,
  });
  const [isLoadingDashConfig, setIsLoadingDashConfig] = useState(false);
  const [isSavingDashConfig, setIsSavingDashConfig] = useState(false);
  const [featuredDeckSearch, setFeaturedDeckSearch] = useState('');

  // Tab: Telegram Config state
  const [tgBotToken, setTgBotToken] = useState('');
  const [tgBotUsername, setTgBotUsername] = useState('');
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgTestStatus, setTgTestStatus] = useState<{ status: 'idle' | 'loading' | 'success' | 'error'; message?: string }>({ status: 'idle' });
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [broadcastStatus, setBroadcastStatus] = useState<{ status: 'idle' | 'loading' | 'success' | 'error'; message?: string }>({ status: 'idle' });

  // Tab 1: SSO Config state
  const [ssoUrl, setSsoUrl] = useState('');
  const [ssoClientId, setSsoClientId] = useState('');
  const [ssoClientSecret, setSsoClientSecret] = useState('');
  const [ssoEnabled, setSsoEnabled] = useState(false);
  const [ssoTestStatus, setSsoTestStatus] = useState<{ status: 'idle' | 'loading' | 'success' | 'error'; message?: string }>({ status: 'idle' });

  // Sync activeTab with URL sub-route and handle SSO-dependent tabs visibility
  useEffect(() => {
    if (tab && ['sso', 'ai', 'telegram', 'users', 'maintenance', 'tts', 'ai-batch', 'image-batch', 'furigana-batch', 'templates', 'mascots', 'dashboard'].includes(tab)) {
      if (ssoEnabled && (tab === 'ai' || tab === 'telegram')) {
        navigate('/admin/sso', { replace: true });
      } else if (!ssoEnabled && ['tts', 'ai-batch', 'image-batch', 'furigana-batch'].includes(tab)) {
        navigate('/admin/sso', { replace: true });
      } else {
        setActiveTab(tab as any);
      }
    } else if (!tab) {
      navigate('/admin/sso', { replace: true });
    }
  }, [tab, navigate, ssoEnabled]);

  // Tab 2: AI Config state
  const [aiKey, setAiKey] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiModels, setAiModels] = useState<any[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  // Tab 3: Users state
  const [usersList, setUsersList] = useState<any[]>([]);

  // Tab 4: Maintenance state
  const [maintenanceEnabled, setMaintenanceEnabled] = useState(false);

  // Tab 5: TTS Config state
  const [adminDecks, setAdminDecks] = useState<any[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string>('');
  const [isFetchingTTSStatus, setIsFetchingTTSStatus] = useState(false);
  const [ttsStatus, setTtsStatus] = useState<any | null>(null);
  const [isStartingTTS, setIsStartingTTS] = useState(false);
  const [selectedTtsSourceField, setSelectedTtsSourceField] = useState<string>('front');
  const [selectedTtsTargetField, setSelectedTtsTargetField] = useState<string>('front_audio_url');
  const [selectedTtsCardIds, setSelectedTtsCardIds] = useState<number[]>([]);
  const [selectedAICardIds, setSelectedAICardIds] = useState<number[]>([]);
  const [selectedImageCardIds, setSelectedImageCardIds] = useState<number[]>([]);
  
  // Tab 8: Furigana Config state
  const [isFetchingFuriganaStatus, setIsFetchingFuriganaStatus] = useState(false);
  const [furiganaStatus, setFuriganaStatus] = useState<any | null>(null);
  const [isStartingFurigana, setIsStartingFurigana] = useState(false);
  const [selectedFuriganaSourceField, setSelectedFuriganaSourceField] = useState<string>('front');
  const [selectedFuriganaTargetField, setSelectedFuriganaTargetField] = useState<string>('front');
  const [selectedFuriganaCardIds, setSelectedFuriganaCardIds] = useState<number[]>([]);

  const [selectedDeckCustomCols, setSelectedDeckCustomCols] = useState<string[]>([]);

  useEffect(() => {
    if (!selectedDeckId) {
      setSelectedDeckCustomCols([]);
      return;
    }
    const fetchDeckSettings = async () => {
      try {
        const res = await axios.get(`/api/v1/deck/${selectedDeckId}/practice-settings`);
        const availCols = res.data.available_columns || [];
        const loadedCustom = res.data.creator_settings?.custom_columns || [];
        const defaults = ['front', 'back', 'front_audio_content', 'back_audio_content', 'front_audio_url', 'back_audio_url', 'front_img', 'back_img'];
        const nonDefaults = availCols.filter((c: string) => !defaults.includes(c));
        const merged = Array.from(new Set([...loadedCustom, ...nonDefaults]));
        setSelectedDeckCustomCols(merged);
      } catch (err) {
        console.error("Failed to fetch selected deck practice settings", err);
      }
    };
    fetchDeckSettings();
  }, [selectedDeckId]);

  const loadAdminDecks = async () => {
    try {
      const res = await axios.get('/api/v1/admin/decks');
      setAdminDecks(res.data || []);
      if (res.data && res.data.length > 0) {
        const firstId = res.data[0].id.toString();
        setSelectedDeckId(firstId);
        
        setIsFetchingTTSStatus(true);
        const statusRes = await axios.get(`/api/v1/deck/${firstId}/tts-status?source_field=front&target_field=front_audio_url`);
        setTtsStatus(statusRes.data);
        if (statusRes.data?.cards) {
          setSelectedTtsCardIds(statusRes.data.cards.filter((c: any) => c.missing).map((c: any) => c.id));
        }
      }
    } catch (e) {
      console.error("Failed to load admin decks", e);
    } finally {
      setIsFetchingTTSStatus(false);
    }
  };

  const handleCheckTTSStatus = async (deckIdStr: string, sourceFieldStr?: string, targetFieldStr?: string) => {
    setSelectedDeckId(deckIdStr);
    if (!deckIdStr) {
      setTtsStatus(null);
      setSelectedTtsCardIds([]);
      return;
    }
    const source = sourceFieldStr || selectedTtsSourceField;
    const target = targetFieldStr || selectedTtsTargetField;
    setIsFetchingTTSStatus(true);
    setTtsStatus(null);
    setSelectedTtsCardIds([]);
    try {
      const res = await axios.get(`/api/v1/deck/${deckIdStr}/tts-status?source_field=${source}&target_field=${target}`);
      setTtsStatus(res.data);
      if (res.data?.cards) {
        setSelectedTtsCardIds(res.data.cards.filter((c: any) => c.missing).map((c: any) => c.id));
      }
    } catch (e) {
      console.error("Failed to check deck tts status", e);
    } finally {
      setIsFetchingTTSStatus(false);
    }
  };

  const handleStartTTSGeneration = async () => {
    if (!selectedDeckId) return;
    setIsStartingTTS(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      await axios.post(`/api/v1/deck/${selectedDeckId}/generate-all-audio`, {
        force: false,
        source_field: selectedTtsSourceField,
        target_field: selectedTtsTargetField,
        card_ids: selectedTtsCardIds
      });
      setSuccessMsg("Background audio generation queue started!");
      setTimeout(() => {
        handleCheckTTSStatus(selectedDeckId);
      }, 2000);
    } catch (e) {
      setErrorMsg("Failed to start audio generation queue.");
    } finally {
      setIsStartingTTS(false);
    }
  };

  // Tab 6: AI Batch Config state
  const [selectedAIBatchField, setSelectedAIBatchField] = useState<string>('');
  const [isFetchingAIBatchStatus, setIsFetchingAIBatchStatus] = useState(false);
  const [aiBatchStatus, setAiBatchStatus] = useState<any | null>(null);
  const [isStartingAIBatch, setIsStartingAIBatch] = useState(false);

  // Tab 7: Image Batch Config state
  const [selectedImageSourceField, setSelectedImageSourceField] = useState<string>('front');
  const [selectedImageTargetField, setSelectedImageTargetField] = useState<string>('front_img');
  const [isFetchingImageBatchStatus, setIsFetchingImageBatchStatus] = useState(false);
  const [imageBatchStatus, setImageBatchStatus] = useState<any | null>(null);
  const [isStartingImageBatch, setIsStartingImageBatch] = useState(false);

  const handleCheckImageBatchStatus = async (deckIdStr: string, targetFieldStr?: string) => {
    setSelectedDeckId(deckIdStr);
    if (!deckIdStr) {
      setImageBatchStatus(null);
      setSelectedImageCardIds([]);
      return;
    }
    const target = targetFieldStr || selectedImageTargetField;
    setIsFetchingImageBatchStatus(true);
    setImageBatchStatus(null);
    setSelectedImageCardIds([]);
    try {
      const res = await axios.get(`/api/v1/deck/${deckIdStr}/image-status?target_field=${target}`);
      setImageBatchStatus(res.data);
      if (res.data?.cards) {
        setSelectedImageCardIds(res.data.cards.filter((c: any) => c.missing).map((c: any) => c.id));
      }
    } catch (e) {
      console.error("Failed to check deck image status", e);
    } finally {
      setIsFetchingImageBatchStatus(false);
    }
  };

  const handleCheckFuriganaBatchStatus = async (deckIdStr: string, sourceFieldStr?: string, targetFieldStr?: string) => {
    setSelectedDeckId(deckIdStr);
    if (!deckIdStr) {
      setFuriganaStatus(null);
      setSelectedFuriganaCardIds([]);
      return;
    }
    const source = sourceFieldStr || selectedFuriganaSourceField;
    const target = targetFieldStr || selectedFuriganaTargetField;
    setIsFetchingFuriganaStatus(true);
    setFuriganaStatus(null);
    setSelectedFuriganaCardIds([]);
    try {
      const res = await axios.get(`/api/v1/deck/${deckIdStr}/furigana-status?source_field=${source}&target_field=${target}`);
      setFuriganaStatus(res.data);
      if (res.data?.cards) {
        setSelectedFuriganaCardIds(res.data.cards.filter((c: any) => c.missing).map((c: any) => c.id));
      }
    } catch (e) {
      console.error("Failed to check deck furigana status", e);
    } finally {
      setIsFetchingFuriganaStatus(false);
    }
  };

  const handleStartFuriganaBatchGeneration = async () => {
    if (!selectedDeckId) return;
    setIsStartingFurigana(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      await axios.post(`/api/v1/deck/${selectedDeckId}/generate-all-furigana`, {
        source_field: selectedFuriganaSourceField,
        target_field: selectedFuriganaTargetField,
        card_ids: selectedFuriganaCardIds
      });
      setSuccessMsg(`Bulk Furigana generation started for field '${selectedFuriganaTargetField}'!`);
      setTimeout(() => {
        handleCheckFuriganaBatchStatus(selectedDeckId, selectedFuriganaSourceField, selectedFuriganaTargetField);
      }, 1500);
    } catch (e) {
      setErrorMsg("Failed to start bulk Furigana process.");
    } finally {
      setIsStartingFurigana(false);
    }
  };

  const handleStartImageBatchGeneration = async () => {
    if (!selectedDeckId) return;
    setIsStartingImageBatch(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      await axios.post(`/api/v1/deck/${selectedDeckId}/generate-all-images`, {
        source_field: selectedImageSourceField,
        target_field: selectedImageTargetField,
        force: false,
        card_ids: selectedImageCardIds
      });
      setSuccessMsg(`Bulk image search & download queue started for field '${selectedImageTargetField}'!`);
      setTimeout(() => {
        handleCheckImageBatchStatus(selectedDeckId, selectedImageTargetField);
      }, 2000);
    } catch (e) {
      setErrorMsg("Failed to start bulk image queue.");
    } finally {
      setIsStartingImageBatch(false);
    }
  };

  const handleCheckAIBatchStatus = async (deckIdStr: string, fieldStr?: string) => {
    setSelectedDeckId(deckIdStr);
    if (!deckIdStr) {
      setAiBatchStatus(null);
      setSelectedAICardIds([]);
      return;
    }

    const currentDeck = adminDecks.find(d => d.id.toString() === deckIdStr);
    const customPrompts = currentDeck?.practice_settings?.ai_prompts || [];
    
    let activeField = fieldStr || selectedAIBatchField;
    if (customPrompts.length > 0) {
      const exists = customPrompts.some((cp: any) => cp.id === activeField);
      if (!exists || !activeField) {
        activeField = customPrompts[0].id;
        setSelectedAIBatchField(activeField);
      }
    } else {
      activeField = '';
      setSelectedAIBatchField('');
    }

    if (!activeField) {
      setAiBatchStatus(null);
      setSelectedAICardIds([]);
      return;
    }

    setIsFetchingAIBatchStatus(true);
    setAiBatchStatus(null);
    setSelectedAICardIds([]);
    try {
      const res = await axios.get(`/api/v1/deck/${deckIdStr}/ai-status?field=${activeField}`);
      setAiBatchStatus(res.data);
      if (res.data?.cards) {
        setSelectedAICardIds(res.data.cards.filter((c: any) => c.missing).map((c: any) => c.id));
      }
    } catch (e) {
      console.error("Failed to check deck ai status", e);
    } finally {
      setIsFetchingAIBatchStatus(false);
    }
  };

  const handleStartAIBatchGeneration = async () => {
    if (!selectedDeckId) return;
    setIsStartingAIBatch(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      await axios.post(`/api/v1/deck/${selectedDeckId}/generate-all-ai`, { 
        field: selectedAIBatchField, 
        force: false,
        card_ids: selectedAICardIds
      });
      setSuccessMsg(`Bulk AI generation queue started for field '${selectedAIBatchField}'!`);
      setTimeout(() => {
        handleCheckAIBatchStatus(selectedDeckId);
      }, 2000);
    } catch (e) {
      setErrorMsg("Failed to start bulk AI generation queue.");
    } finally {
      setIsStartingAIBatch(false);
    }
  };

  // Enforce admin authorization
  useEffect(() => {
    if (!isLoading) {
      if (!isLoggedIn) {
        navigate('/login');
      } else if (user?.role !== 'admin') {
        navigate('/');
      }
    }
  }, [isLoggedIn, user, isLoading, navigate]);

  // Load SSO & AI settings on mount
  useEffect(() => {
    if (isLoggedIn && user?.role === 'admin') {
      loadSSOConfig();
      loadAIConfig();
      loadTelegramConfig();
      loadUsersList();
      loadMaintenanceMode();
      loadAdminDecks();
      loadStudyTemplates();
    }
  }, [isLoggedIn, user]);

  useEffect(() => {
    if (activeTab === 'templates') {
      loadStudyTemplates();
      loadGlobalCardTags();
    } else if (activeTab === 'mascots') {
      loadMascotsConfig();
    } else if (activeTab === 'dashboard') {
      loadDashboardConfig();
    }
  }, [activeTab]);

  const loadDashboardConfig = async () => {
    setIsLoadingDashConfig(true);
    try {
      const res = await axios.get('/api/v1/admin/dashboard-config');
      if (res.data?.config && typeof res.data.config === 'object') {
        const c = res.data.config;
        setDashboardConfig({
          announcement: {
            enabled: Boolean(c.announcement?.enabled),
            title: String(c.announcement?.title || ''),
            message: String(c.announcement?.message || ''),
            tone: (['indigo', 'amber', 'emerald', 'rose'].includes(c.announcement?.tone) ? c.announcement.tone : 'indigo'),
            cta_label: String(c.announcement?.cta_label || ''),
            cta_url: String(c.announcement?.cta_url || ''),
          },
          featured_deck_ids: Array.isArray(c.featured_deck_ids) ? c.featured_deck_ids.map(Number).filter((n: number) => n > 0) : [],
          minutes_per_due_card: Number(c.minutes_per_due_card ?? 0.12),
          min_estimated_minutes: Number(c.min_estimated_minutes ?? 2),
        });
      }
    } catch (e) {
      console.error('Failed to load dashboard config', e);
      setErrorMsg('Failed to load dashboard configuration.');
    } finally {
      setIsLoadingDashConfig(false);
    }
  };

  const handleSaveDashboardConfig = async () => {
    setIsSavingDashConfig(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await axios.put('/api/v1/admin/dashboard-config', { config: dashboardConfig });
      if (res.data?.config) {
        setDashboardConfig(res.data.config);
      }
      setSuccessMsg('Dashboard & Discover settings saved!');
    } catch (e: any) {
      setErrorMsg(e.response?.data?.error || 'Failed to save dashboard configuration.');
    } finally {
      setIsSavingDashConfig(false);
    }
  };

  const handleResetDashboardConfig = async () => {
    if (!window.confirm('Reset announcement, featured decks, and study constants to defaults?')) return;
    setIsSavingDashConfig(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await axios.post('/api/v1/admin/dashboard-config/reset');
      if (res.data?.config) {
        setDashboardConfig(res.data.config);
      }
      setSuccessMsg('Dashboard configuration reset to defaults.');
    } catch (e: any) {
      setErrorMsg(e.response?.data?.error || 'Failed to reset dashboard configuration.');
    } finally {
      setIsSavingDashConfig(false);
    }
  };

  const toggleFeaturedDeck = (deckId: number) => {
    setDashboardConfig((prev) => {
      const exists = prev.featured_deck_ids.includes(deckId);
      return {
        ...prev,
        featured_deck_ids: exists
          ? prev.featured_deck_ids.filter((id) => id !== deckId)
          : [...prev.featured_deck_ids, deckId],
      };
    });
  };

  const loadMascotsConfig = async () => {
    setIsLoadingMascots(true);
    try {
      const res = await axios.get('/api/v1/admin/mascots');
      if (res.data?.mascots && typeof res.data.mascots === 'object') {
        setMascotsConfig({
          active: Array.isArray(res.data.mascots.active) ? res.data.mascots.active : [],
          celebrating: Array.isArray(res.data.mascots.celebrating) ? res.data.mascots.celebrating : [],
          mastered: Array.isArray(res.data.mascots.mastered) ? res.data.mascots.mastered : [],
          sleepy: Array.isArray(res.data.mascots.sleepy) ? res.data.mascots.sleepy : [],
          cheer_quotes: Array.isArray(res.data.mascots.cheer_quotes) ? res.data.mascots.cheer_quotes : [],
        });
      }
    } catch (e) {
      console.error('Failed to load mascot config', e);
      setErrorMsg('Failed to load mascot gallery configuration.');
    } finally {
      setIsLoadingMascots(false);
    }
  };

  const handleAddCheerQuote = () => {
    const q = newCheerQuote.trim();
    if (!q) return;
    setMascotsConfig((prev) => ({
      ...prev,
      cheer_quotes: [...(prev.cheer_quotes || []), q],
    }));
    setNewCheerQuote('');
  };

  const handleUpdateCheerQuote = (idx: number, val: string) => {
    setMascotsConfig((prev) => ({
      ...prev,
      cheer_quotes: (prev.cheer_quotes || []).map((q, i) => (i === idx ? val : q)),
    }));
  };

  const handleDeleteCheerQuote = (idx: number) => {
    setMascotsConfig((prev) => ({
      ...prev,
      cheer_quotes: (prev.cheer_quotes || []).filter((_, i) => i !== idx),
    }));
  };

  const handleAddMascot = () => {
    const img = newMascotImg.trim();
    if (!img) {
      setErrorMsg('Please enter an image URL or /mascot/... path.');
      return;
    }
    const entry: MascotEntry = {
      img,
      headline: newMascotHeadline.trim() || 'Keep your memory burning! 🔥',
      alt: newMascotAlt.trim() || 'Vocaburn Mascot',
    };
    setMascotsConfig((prev) => ({
      ...prev,
      [mascotCategoryTab]: [...(prev[mascotCategoryTab] || []), entry],
    }));
    setNewMascotImg('');
    setNewMascotHeadline('');
    setNewMascotAlt('');
    setErrorMsg('');
  };

  const handleUpdateMascotField = (cat: MascotCategory, idx: number, field: keyof MascotEntry, value: string) => {
    setMascotsConfig((prev) => ({
      ...prev,
      [cat]: prev[cat].map((item, i) => (i === idx ? { ...item, [field]: value } : item)),
    }));
  };

  const handleDeleteMascot = (cat: MascotCategory, idx: number) => {
    setMascotsConfig((prev) => ({
      ...prev,
      [cat]: prev[cat].filter((_, i) => i !== idx),
    }));
  };

  const handleSaveMascots = async () => {
    setIsSavingMascots(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await axios.put('/api/v1/admin/mascots', { mascots: mascotsConfig });
      if (res.data?.mascots) {
        setMascotsConfig(res.data.mascots);
      }
      setSuccessMsg('Mascot gallery saved! Dashboard will reflect changes on next load.');
    } catch (e: any) {
      setErrorMsg(e.response?.data?.error || 'Failed to save mascot gallery.');
    } finally {
      setIsSavingMascots(false);
    }
  };

  const handleResetMascots = async () => {
    if (!window.confirm('Reset all mascot categories back to system defaults?')) return;
    setIsSavingMascots(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await axios.post('/api/v1/admin/mascots/reset');
      if (res.data?.mascots) {
        setMascotsConfig(res.data.mascots);
      }
      setSuccessMsg('Mascot gallery reset to system defaults.');
    } catch (e: any) {
      setErrorMsg(e.response?.data?.error || 'Failed to reset mascot gallery.');
    } finally {
      setIsSavingMascots(false);
    }
  };

  const loadGlobalCardTags = async () => {
    setIsLoadingCardTags(true);
    try {
      const res = await axios.get('/api/v1/admin/card-tags');
      if (res.data?.tags && typeof res.data.tags === 'object') {
        setGlobalCardTags(res.data.tags);
      }
    } catch (e) {
      console.error("Failed to load global card tags", e);
    } finally {
      setIsLoadingCardTags(false);
    }
  };

  const handleSaveGlobalCardTags = async () => {
    setIsSavingCardTags(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await axios.put('/api/v1/admin/card-tags', { tags: globalCardTags });
      if (res.data?.tags) {
        setGlobalCardTags(res.data.tags);
        setStoreGlobalCardTags(res.data.tags);
        setSuccessMsg('Saved global card BBCode tags to database!');
      }
    } catch (e: any) {
      setErrorMsg(e?.response?.data?.error || 'Failed to save global card tags.');
    } finally {
      setIsSavingCardTags(false);
    }
  };

  const handleResetGlobalCardTags = async () => {
    if (!confirm('Reset all global card BBCode tags to factory defaults?')) return;
    setIsSavingCardTags(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await axios.post('/api/v1/admin/card-tags/reset');
      if (res.data?.tags) {
        setGlobalCardTags(res.data.tags);
        setStoreGlobalCardTags(res.data.tags);
        setSuccessMsg('Global card BBCode tags reset to defaults.');
      }
    } catch (e: any) {
      setErrorMsg(e?.response?.data?.error || 'Failed to reset global card tags.');
    } finally {
      setIsSavingCardTags(false);
    }
  };

  const handleAddGlobalCardTag = () => {
    const k = newCardTagName.trim();
    const v = newCardTagTemplate.trim();
    if (!k || !v) return;
    setGlobalCardTags((prev) => ({ ...prev, [k]: v }));
    setNewCardTagName('');
    setNewCardTagTemplate('');
  };

  const loadStudyTemplates = async () => {
    setIsLoadingTemplates(true);
    try {
      const res = await axios.get('/api/v1/admin/templates');
      setStudyTemplates(Array.isArray(res.data) ? res.data : []);
    } catch (e) {
      console.error("Failed to load study templates", e);
      setErrorMsg("Failed to load study templates.");
    } finally {
      setIsLoadingTemplates(false);
    }
  };

  const handleOpenCreateTemplate = () => {
    setEditingTemplateId(null);
    setTemplateFormData({
      id: '',
      name: '',
      description: '',
      icon: 'sparkles',
      badge: '',
      settings: {
        card_flip_trigger: 'both',
        card_rating_mode: 'both',
        quiz_learning_mode: 'fsrs',
        front_valign: 'center',
        front_halign: 'left',
        back_valign: 'center',
        back_halign: 'left',
        autoplay_audio: 'always',
        show_images: 'both',
        show_fsrs: true,
        sfx_enabled: true,
        haptic_enabled: true,
        random_enabled: false,
        quick_learn_enabled: false,
      }
    });
    setTemplateModalTab('general');
    setTemplateModalOpen(true);
  };

  const handleOpenEditTemplate = (tpl: any) => {
    setEditingTemplateId(tpl.id);
    const s = tpl.settings || {};
    setTemplateFormData({
      id: tpl.id,
      name: tpl.name || '',
      description: tpl.description || '',
      icon: tpl.icon || 'sparkles',
      badge: tpl.badge || '',
      settings: {
        card_flip_trigger: s.card_flip_trigger || 'both',
        card_rating_mode: s.card_rating_mode || 'both',
        quiz_learning_mode: s.quiz_learning_mode || s.learning_mode || 'fsrs',
        front_valign: s.front_valign || 'center',
        front_halign: s.front_halign || 'left',
        back_valign: s.back_valign || 'center',
        back_halign: s.back_halign || 'left',
        autoplay_audio: s.autoplay_audio || 'always',
        show_images: s.show_images || 'both',
        show_fsrs: s.show_fsrs ?? true,
        sfx_enabled: s.sfx_enabled ?? true,
        haptic_enabled: s.haptic_enabled ?? true,
        random_enabled: s.random_enabled ?? false,
        quick_learn_enabled: s.quick_learn_enabled ?? false,
      }
    });
    setTemplateModalTab('general');
    setTemplateModalOpen(true);
  };

  const handleSaveTemplateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateFormData.name.trim()) {
      setErrorMsg("Template name cannot be empty.");
      return;
    }
    setIsSavingTemplate(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      if (editingTemplateId) {
        await axios.put(`/api/v1/admin/templates/${editingTemplateId}`, {
          name: templateFormData.name.trim(),
          description: templateFormData.description.trim(),
          icon: templateFormData.icon,
          badge: templateFormData.badge.trim() || null,
          settings: templateFormData.settings
        });
        setSuccessMsg(`Template "${templateFormData.name}" updated successfully!`);
      } else {
        await axios.post('/api/v1/admin/templates', {
          name: templateFormData.name.trim(),
          description: templateFormData.description.trim(),
          icon: templateFormData.icon,
          badge: templateFormData.badge.trim() || null,
          settings: templateFormData.settings
        });
        setSuccessMsg(`Template "${templateFormData.name}" created successfully!`);
      }
      setTemplateModalOpen(false);
      await loadStudyTemplates();
    } catch (e: any) {
      console.error("Failed to save template", e);
      setErrorMsg(e.response?.data?.error || "Failed to save template.");
    } finally {
      setIsSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (templateId: string, templateName: string) => {
    if (!window.confirm(`Are you sure you want to delete template "${templateName}"?`)) return;
    setGlobalLoading(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      await axios.delete(`/api/v1/admin/templates/${templateId}`);
      setSuccessMsg(`Template "${templateName}" deleted.`);
      await loadStudyTemplates();
    } catch (e: any) {
      console.error("Failed to delete template", e);
      setErrorMsg(e.response?.data?.error || "Failed to delete template.");
    } finally {
      setGlobalLoading(false);
    }
  };

  const handleResetTemplates = async () => {
    if (!window.confirm("Are you sure you want to reset all system study templates to default presets? Any custom modifications to system templates will be restored.")) return;
    setGlobalLoading(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      await axios.post('/api/v1/admin/templates/reset');
      setSuccessMsg("System study templates have been reset to factory defaults!");
      await loadStudyTemplates();
    } catch (e: any) {
      console.error("Failed to reset templates", e);
      setErrorMsg(e.response?.data?.error || "Failed to reset templates.");
    } finally {
      setGlobalLoading(false);
    }
  };

  const loadSSOConfig = async () => {
    try {
      const res = await axios.get('/api/v1/admin/sso');
      const url = (res.data.central_auth_url || '').trim();
      setSsoUrl(url);
      setSsoClientId(res.data.client_id || '');
      setSsoClientSecret(res.data.client_secret || '');
      setSsoEnabled(res.data.enabled || false);
      if (url) {
        setCentralAuthUrl(url);
      }
    } catch (e) {
      console.error("Failed to load SSO configuration", e);
    }
  };

  const loadAIConfig = async () => {
    try {
      const res = await axios.get('/api/v1/admin/ai');
      setAiKey(res.data.api_key || '');
      setAiModel(res.data.model_id || 'gemini-2.5-flash');
      setAiEnabled(res.data.enabled || false);
    } catch (e) {
      console.error("Failed to load AI configuration", e);
    }
  };

  const loadTelegramConfig = async () => {
    try {
      const res = await axios.get('/api/v1/admin/telegram');
      setTgBotToken(res.data.bot_token || '');
      setTgBotUsername(res.data.bot_username || '');
      setTgEnabled(res.data.enabled || false);
    } catch (e) {
      console.error("Failed to load Telegram configuration", e);
    }
  };

  const loadUsersList = async () => {
    try {
      const res = await axios.get('/api/v1/admin/users');
      setUsersList(res.data || []);
    } catch (e) {
      console.error("Failed to load users list", e);
    }
  };

  const loadMaintenanceMode = async () => {
    try {
      const res = await axios.get('/api/v1/admin/maintenance');
      setMaintenanceEnabled(res.data.maintenance_enabled || false);
    } catch (e) {
      console.error("Failed to load maintenance mode", e);
    }
  };

  // Action: Save SSO config
  const handleSaveSSO = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMsg('');
    setErrorMsg('');
    setGlobalLoading(true);

    try {
      const trimmedUrl = ssoUrl.trim();
      await axios.post('/api/v1/admin/sso', {
        central_auth_url: trimmedUrl,
        client_id: ssoClientId.trim(),
        client_secret: ssoClientSecret.trim(),
        enabled: ssoEnabled
      });
      if (trimmedUrl) {
        setCentralAuthUrl(trimmedUrl);
      }
      await useAppStore.getState().fetchAuthConfig();
      setSuccessMsg("SSO configuration updated successfully!");
    } catch (e) {
      setErrorMsg("Failed to save SSO configuration.");
    } finally {
      setGlobalLoading(false);
    }
  };

  // Action: Test SSO connection
  const handleTestSSO = async () => {
    if (!ssoUrl.trim()) {
      setSsoTestStatus({ status: 'error', message: 'CentralAuth URL is required to test' });
      return;
    }
    setSsoTestStatus({ status: 'loading' });
    try {
      const res = await axios.post('/api/v1/admin/sso/test', { central_auth_url: ssoUrl.trim() });
      if (res.data.status === 'success') {
        setSsoTestStatus({ status: 'success', message: res.data.message });
      } else {
        setSsoTestStatus({ status: 'error', message: res.data.message });
      }
    } catch (e: any) {
      setSsoTestStatus({ status: 'error', message: e.message || 'Connection test failed' });
    }
  };

  // Action: Save AI Config
  const handleSaveAI = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMsg('');
    setErrorMsg('');
    setGlobalLoading(true);

    try {
      await axios.post('/api/v1/admin/ai', {
        api_key: aiKey.trim(),
        model_id: aiModel,
        enabled: aiEnabled
      });
      setSuccessMsg("AI configuration updated successfully!");
    } catch (e) {
      setErrorMsg("Failed to save AI configuration.");
    } finally {
      setGlobalLoading(false);
    }
  };

  // Action: Save Telegram Config
  const handleSaveTelegram = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMsg('');
    setErrorMsg('');
    setGlobalLoading(true);

    try {
      await axios.post('/api/v1/admin/telegram', {
        bot_token: tgBotToken.trim(),
        bot_username: tgBotUsername.trim(),
        enabled: tgEnabled
      });
      setSuccessMsg("Telegram configuration updated successfully! Bot is now polling for messages.");
    } catch (e) {
      setErrorMsg("Failed to save Telegram configuration.");
    } finally {
      setGlobalLoading(false);
    }
  };

  // Action: Test Telegram Bot
  const handleTestTelegram = async () => {
    setTgTestStatus({ status: 'loading' });
    try {
      const res = await axios.post('/api/v1/admin/telegram/test');
      if (res.data.status === 'success') {
        setTgTestStatus({ status: 'success', message: res.data.message });
      } else {
        setTgTestStatus({ status: 'error', message: res.data.message });
      }
    } catch (e: any) {
      setTgTestStatus({ status: 'error', message: e.message || 'Connection test failed' });
    }
  };

  // Action: Broadcast Telegram Message
  const handleBroadcastTelegram = async () => {
    if (!broadcastMsg.trim()) return;
    setBroadcastStatus({ status: 'loading' });
    try {
      const res = await axios.post('/api/v1/admin/telegram/broadcast', { message: broadcastMsg });
      if (res.data.status === 'success') {
        setBroadcastStatus({ status: 'success', message: res.data.message });
        setBroadcastMsg('');
      } else {
        setBroadcastStatus({ status: 'error', message: res.data.message });
      }
    } catch (e: any) {
      setBroadcastStatus({ status: 'error', message: e.response?.data?.message || e.message || 'Broadcast failed' });
    }
  };

  // Action: List AI Models
  const handleListAIModels = async () => {
    if (!aiKey.trim()) {
      setErrorMsg("Google AI Studio API Key is required to list models.");
      return;
    }
    setLoadingModels(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      const res = await axios.post('/api/v1/admin/ai/list-models', { api_key: aiKey.trim() });
      if (res.data.models) {
        setAiModels(res.data.models);
        setSuccessMsg(`Discovered ${res.data.models.length} generative models!`);
      }
    } catch (e: any) {
      setErrorMsg(e.response?.data?.error || "Failed to fetch generative models.");
    } finally {
      setLoadingModels(false);
    }
  };

  // Action: Toggle Maintenance
  const handleToggleMaintenance = async () => {
    setSuccessMsg('');
    setErrorMsg('');
    setGlobalLoading(true);

    try {
      const res = await axios.post('/api/v1/admin/maintenance/toggle');
      setMaintenanceEnabled(res.data.maintenance_enabled);
      setSuccessMsg(`System maintenance mode ${res.data.maintenance_enabled ? 'ENABLED' : 'DISABLED'}!`);
    } catch (e) {
      setErrorMsg("Failed to toggle system maintenance mode.");
    } finally {
      setGlobalLoading(false);
    }
  };

  if (isLoading || globalLoading) {
    return (
      <PageLoadingScreen
        badge="ADMIN PANEL"
        title="Processing request..."
        subtitle="Syncing system configuration & logs"
        icon={<Sliders className="w-7 h-7 text-white animate-pulse" />}
        variant="dark"
        fullScreen
        showTips={false}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0f19] text-white font-sans p-6 md:p-12 relative overflow-x-hidden selection:bg-[#6366f1] selection:text-white">
      {/* Glow Orbs */}
      <div className="absolute top-[-20%] left-[-20%] w-[60vw] h-[60vw] rounded-full bg-[#4f46e5] opacity-5 blur-[120px] pointer-events-none" />
      <div className="absolute bottom-[-20%] right-[-20%] w-[60vw] h-[60vw] rounded-full bg-[#ec4899] opacity-5 blur-[120px] pointer-events-none" />

      <div className="max-w-6xl mx-auto z-10 relative">
        {/* Navigation Breadcrumb & Title */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-12 border-b border-white/5 pb-8">
          <div>
            <div className="flex items-center gap-3 text-sm text-gray-500 mb-2">
              <span className="hover:text-indigo-400 cursor-pointer transition-colors" onClick={() => navigate('/')}>Dashboard</span>
              <span>/</span>
              <span className="text-indigo-300">Admin Control Panel</span>
            </div>
            <h1 className="text-4xl font-extrabold tracking-tight bg-gradient-to-r from-white to-gray-300 bg-clip-text text-transparent">
              Vocaburn System Control
            </h1>
          </div>

          <button
            onClick={() => navigate('/')}
            className="px-5 py-2.5 rounded-xl font-bold bg-[#1e293b] hover:bg-[#334155] border border-white/10 transition-all text-sm self-start active:scale-95"
          >
            ← Return to Dashboard
          </button>
        </div>

        {/* Dynamic Alerts */}
        {successMsg && (
          <div className="p-4 mb-8 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-sm font-medium flex gap-3 items-center animate-fade-in shadow-lg shadow-emerald-500/5">
            <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{successMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-4 mb-8 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm font-medium flex gap-3 items-center animate-fade-in shadow-lg shadow-red-500/5">
            <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Dashboard Grid / Tabs Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
          {/* Navigation Tabs */}
          <div className="flex flex-col gap-2.5">
            <button
              onClick={() => navigate('/admin/sso')}
              className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'sso' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
            >
              🔒 CentralAuth SSO
            </button>
            {!ssoEnabled && (
              <>
                <button
                  onClick={() => navigate('/admin/ai')}
                  className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'ai' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
                >
                  🧠 Google Gemini AI
                </button>
                <button
                  onClick={() => navigate('/admin/telegram')}
                  className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'telegram' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
                >
                  🤖 Telegram Bot
                </button>
              </>
            )}
            <button
              onClick={() => navigate('/admin/users')}
              className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'users' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
            >
              👥 User Registry
            </button>
            <button
              onClick={() => navigate('/admin/maintenance')}
              className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'maintenance' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
            >
              ⚙️ System Control
            </button>
            <button
              onClick={() => navigate('/admin/templates')}
              className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'templates' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
            >
              📑 Study Templates
            </button>
            <button
              onClick={() => navigate('/admin/mascots')}
              className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'mascots' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
            >
              🔥 Mascot Gallery
            </button>
            <button
              onClick={() => navigate('/admin/dashboard')}
              className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'dashboard' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
            >
              🎛️ Dashboard &amp; Discover
            </button>
            {ssoEnabled && (
              <>
                <button
                  onClick={() => navigate('/admin/tts')}
                  className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'tts' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
                >
                  🎵 Batch TTS Sync
                </button>
                <button
                  onClick={() => {
                    navigate('/admin/ai-batch');
                    if (selectedDeckId) {
                      handleCheckAIBatchStatus(selectedDeckId, selectedAIBatchField);
                    }
                  }}
                  className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'ai-batch' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
                >
                  🧠 Batch AI Sync
                </button>
                <button
                  onClick={() => {
                    navigate('/admin/image-batch');
                    if (selectedDeckId) {
                      handleCheckImageBatchStatus(selectedDeckId, selectedImageTargetField);
                    }
                  }}
                  className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'image-batch' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
                >
                  🖼️ Batch Image Sync
                </button>
                <button
                  onClick={() => {
                    navigate('/admin/furigana-batch');
                    if (selectedDeckId) {
                      handleCheckFuriganaBatchStatus(selectedDeckId, selectedFuriganaSourceField, selectedFuriganaTargetField);
                    }
                  }}
                  className={`p-4 rounded-xl font-bold flex items-center gap-3 transition-all text-left ${activeTab === 'furigana-batch' ? 'bg-[#6366f1] text-white shadow-lg shadow-indigo-500/20' : 'bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 text-gray-400'}`}
                >
                  🎌 Batch Furigana Sync
                </button>
              </>
            )}
          </div>

          {/* Form Content Area */}
          <div className="lg:col-span-3 bg-white/[0.02] border border-white/5 backdrop-blur-md rounded-2xl p-8 shadow-xl">
            {/* Tab 1: SSO Config */}
            {activeTab === 'sso' && (
              <form onSubmit={handleSaveSSO} className="flex flex-col gap-6">
                <div>
                  <h3 className="text-2xl font-bold mb-2">CentralAuth SSO Integration</h3>
                  <p className="text-gray-400 text-sm">Synchronize user credentials across the platform effortlessly.</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">CentralAuth Server URL</label>
                    <input
                      type="url"
                      value={ssoUrl}
                      onChange={(e) => setSsoUrl(e.target.value)}
                      placeholder="https://central-auth-domain.com"
                      className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white placeholder-gray-700 focus:outline-none focus:border-indigo-500 transition-all text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Client ID</label>
                    <input
                      type="text"
                      value={ssoClientId}
                      onChange={(e) => setSsoClientId(e.target.value)}
                      placeholder="vocaburn-sub-client"
                      className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white placeholder-gray-700 focus:outline-none focus:border-indigo-500 transition-all text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Client Secret</label>
                    <input
                      type="password"
                      value={ssoClientSecret}
                      onChange={(e) => setSsoClientSecret(e.target.value)}
                      placeholder="••••••••••••••••••••••••••••••••"
                      className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white placeholder-gray-700 focus:outline-none focus:border-indigo-500 transition-all text-sm"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-3 bg-[#0d1321]/50 border border-white/5 p-4 rounded-xl mt-2">
                  <input
                    type="checkbox"
                    id="ssoEnabled"
                    checked={ssoEnabled}
                    onChange={(e) => setSsoEnabled(e.target.checked)}
                    className="w-5 h-5 text-indigo-500 bg-[#0d1321] border-white/10 rounded focus:ring-indigo-500 focus:ring-offset-0 focus:ring-0"
                  />
                  <label htmlFor="ssoEnabled" className="text-sm font-semibold select-none cursor-pointer">
                    Enable SSO Routing (Redirect regular logins to CentralAuth)
                  </label>
                </div>

                <div className="flex flex-col sm:flex-row gap-4 border-t border-white/5 pt-6 mt-4">
                  <button
                    type="submit"
                    className="px-6 py-3 rounded-xl font-bold bg-indigo-500 hover:bg-indigo-600 shadow-lg shadow-indigo-500/20 transition-all text-sm flex items-center gap-2 active:scale-95"
                  >
                    Save Changes
                  </button>

                  <button
                    type="button"
                    onClick={handleTestSSO}
                    disabled={ssoTestStatus.status === 'loading'}
                    className="px-6 py-3 rounded-xl font-bold bg-pink-500 hover:bg-pink-600 shadow-lg shadow-pink-500/20 transition-all text-sm flex items-center gap-2 active:scale-95 disabled:opacity-50"
                  >
                    {ssoTestStatus.status === 'loading' ? 'Testing Connection...' : 'Test Connection'}
                  </button>
                </div>

                {ssoTestStatus.status !== 'idle' && (
                  <div className={`p-4 rounded-xl text-sm font-medium ${ssoTestStatus.status === 'success' ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-300' : ssoTestStatus.status === 'error' ? 'bg-red-500/10 border border-red-500/20 text-red-300' : 'bg-white/[0.03] text-gray-400'}`}>
                    {ssoTestStatus.status === 'loading' && 'Checking central authentication health state...'}
                    {ssoTestStatus.status === 'success' && `✅ ${ssoTestStatus.message}`}
                    {ssoTestStatus.status === 'error' && `❌ ${ssoTestStatus.message}`}
                  </div>
                )}
              </form>
            )}

            {/* Tab 2: AI Config */}
            {activeTab === 'ai' && (
              <form onSubmit={handleSaveAI} className="flex flex-col gap-6">
                <div>
                  <h3 className="text-2xl font-bold mb-2">Google Gemini AI Studio</h3>
                  <p className="text-gray-400 text-sm">Configure raw key credentials and active LLM models for generation.</p>
                </div>

                <div className="flex flex-col gap-5">
                  <div>
                    <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Gemini API Key</label>
                    <input
                      type="password"
                      value={aiKey}
                      onChange={(e) => setAiKey(e.target.value)}
                      placeholder="AIzaSy..."
                      className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white placeholder-gray-700 focus:outline-none focus:border-indigo-500 transition-all text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Active LLM Model</label>
                    <div className="flex gap-4">
                      <select
                        value={aiModel}
                        onChange={(e) => setAiModel(e.target.value)}
                        className="flex-grow bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white focus:outline-none focus:border-indigo-500 transition-all text-sm"
                      >
                        <option value="gemini-2.5-flash">gemini-2.5-flash (Fast & recommended)</option>
                        <option value="gemini-2.5-pro">gemini-2.5-pro (High intelligence)</option>
                        <option value="gemini-1.5-flash">gemini-1.5-flash</option>
                        <option value="gemini-1.5-pro">gemini-1.5-pro</option>
                        {aiModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.display_name} ({m.id})
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={handleListAIModels}
                        disabled={loadingModels}
                        className="px-5 py-3 rounded-xl font-bold bg-[#1e293b] hover:bg-[#334155] border border-white/10 transition-all text-sm whitespace-nowrap active:scale-95 disabled:opacity-50"
                      >
                        {loadingModels ? 'Fetching...' : 'Discover Models'}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 bg-[#0d1321]/50 border border-white/5 p-4 rounded-xl mt-2">
                  <input
                    type="checkbox"
                    id="aiEnabled"
                    checked={aiEnabled}
                    onChange={(e) => setAiEnabled(e.target.checked)}
                    className="w-5 h-5 text-indigo-500 bg-[#0d1321] border-white/10 rounded focus:ring-indigo-500 focus:ring-offset-0 focus:ring-0"
                  />
                  <label htmlFor="aiEnabled" className="text-sm font-semibold select-none cursor-pointer">
                    Enable AI Services (Permit smart generation from text/audio/video)
                  </label>
                </div>

                <div className="border-t border-white/5 pt-6 mt-4">
                  <button
                    type="submit"
                    className="px-6 py-3 rounded-xl font-bold bg-indigo-500 hover:bg-indigo-600 shadow-lg shadow-indigo-500/20 transition-all text-sm active:scale-95"
                  >
                    Save Changes
                  </button>
                </div>
              </form>
            )}

            {/* Tab: Telegram Config */}
            {activeTab === 'telegram' && (
              <form onSubmit={handleSaveTelegram} className="flex flex-col gap-6">
                <div>
                  <h3 className="text-2xl font-bold mb-2">Telegram Bot Integration</h3>
                  <p className="text-gray-400 text-sm">Configure the bot token to enable Telegram notifications and daily reminders.</p>
                </div>

                <div className="flex flex-col gap-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div>
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Bot Token</label>
                      <input
                        type="password"
                        value={tgBotToken}
                        onChange={(e) => setTgBotToken(e.target.value)}
                        placeholder="123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white placeholder-gray-700 focus:outline-none focus:border-indigo-500 transition-all text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Bot Username</label>
                      <input
                        type="text"
                        value={tgBotUsername}
                        onChange={(e) => setTgBotUsername(e.target.value)}
                        placeholder="VocaburnBot"
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white placeholder-gray-700 focus:outline-none focus:border-indigo-500 transition-all text-sm"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 bg-[#0d1321]/50 border border-white/5 p-4 rounded-xl mt-2">
                  <input
                    type="checkbox"
                    id="tgEnabled"
                    checked={tgEnabled}
                    onChange={(e) => setTgEnabled(e.target.checked)}
                    className="w-5 h-5 text-indigo-500 bg-[#0d1321] border-white/10 rounded focus:ring-indigo-500 focus:ring-offset-0 focus:ring-0"
                  />
                  <label htmlFor="tgEnabled" className="text-sm font-semibold select-none cursor-pointer">
                    Enable Telegram Reminders
                  </label>
                </div>

                <div className="flex flex-col sm:flex-row gap-4 border-t border-white/5 pt-6 mt-4">
                  <button
                    type="submit"
                    className="px-6 py-3 rounded-xl font-bold bg-indigo-500 hover:bg-indigo-600 shadow-lg shadow-indigo-500/20 transition-all text-sm flex items-center justify-center gap-2 active:scale-95"
                  >
                    Save Changes
                  </button>

                  <button
                    type="button"
                    onClick={handleTestTelegram}
                    disabled={tgTestStatus.status === 'loading'}
                    className="px-6 py-3 rounded-xl font-bold bg-[#1e293b] hover:bg-[#334155] border border-white/10 transition-all text-sm flex items-center justify-center gap-2 active:scale-95 disabled:opacity-50"
                  >
                    Test Token
                  </button>
                </div>

                {tgTestStatus.status !== 'idle' && (
                  <div className={`p-4 rounded-xl text-sm font-medium ${tgTestStatus.status === 'success' ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-300' : tgTestStatus.status === 'error' ? 'bg-red-500/10 border border-red-500/20 text-red-300' : 'bg-white/[0.03] text-gray-400'}`}>
                    {tgTestStatus.status === 'loading' && 'Processing request...'}
                    {tgTestStatus.status === 'success' && `✅ ${tgTestStatus.message}`}
                    {tgTestStatus.status === 'error' && `❌ ${tgTestStatus.message}`}
                  </div>
                )}
                
                <div className="border-t border-white/10 my-4"></div>
                
                <div>
                  <h3 className="text-xl font-bold mb-2 text-indigo-400">Broadcast Message</h3>
                  <p className="text-gray-400 text-sm mb-4">Send a message to all active users via the Telegram Bot. Supports HTML formatting.</p>
                  <textarea
                    value={broadcastMsg}
                    onChange={(e) => setBroadcastMsg(e.target.value)}
                    placeholder={`Hello! Welcome to Vocaburn.\n<b>Bold</b>, <i>Italic</i>, <a href="https://example.com">Link</a>`}
                    rows={4}
                    className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3 text-white placeholder-gray-700 focus:outline-none focus:border-indigo-500 transition-all text-sm mb-4"
                  />
                  <button
                    type="button"
                    onClick={handleBroadcastTelegram}
                    disabled={broadcastStatus.status === 'loading' || !broadcastMsg.trim()}
                    className="px-6 py-3 rounded-xl font-bold bg-pink-600 hover:bg-pink-700 shadow-lg shadow-pink-500/20 transition-all text-sm flex items-center justify-center gap-2 active:scale-95 disabled:opacity-50"
                  >
                    {broadcastStatus.status === 'loading' ? 'Sending...' : 'Send Broadcast'}
                  </button>
                  
                  {broadcastStatus.status !== 'idle' && (
                    <div className={`mt-4 p-4 rounded-xl text-sm font-medium ${broadcastStatus.status === 'success' ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-300' : broadcastStatus.status === 'error' ? 'bg-red-500/10 border border-red-500/20 text-red-300' : 'bg-white/[0.03] text-gray-400'}`}>
                      {broadcastStatus.status === 'loading' && 'Sending broadcast...'}
                      {broadcastStatus.status === 'success' && `✅ ${broadcastStatus.message}`}
                      {broadcastStatus.status === 'error' && `❌ ${broadcastStatus.message}`}
                    </div>
                  )}
                </div>
              </form>
            )}

            {/* Tab 3: User Registry */}
            {activeTab === 'users' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h3 className="text-2xl font-bold mb-2">User Registry</h3>
                  <p className="text-gray-400 text-sm">Full index of users initialized or synced locally in the database.</p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-white/10 text-gray-400 text-xs font-semibold uppercase tracking-wider">
                        <th className="py-4 px-3">ID</th>
                        <th className="py-4 px-3">Username</th>
                        <th className="py-4 px-3">Email Address</th>
                        <th className="py-4 px-3">System Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {usersList.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-8 px-3 text-center text-gray-600 font-medium">
                            No synced users found in DB.
                          </td>
                        </tr>
                      ) : (
                        usersList.map((u) => (
                          <tr key={u.id} className="hover:bg-white/[0.01] transition-colors">
                            <td className="py-4 px-3 text-indigo-400 font-bold">{u.id}</td>
                            <td className="py-4 px-3 font-semibold">{u.username}</td>
                            <td className="py-4 px-3 text-gray-400">{u.email || 'None'}</td>
                            <td className="py-4 px-3">
                              <select
                                value={u.role}
                                onChange={async (e) => {
                                  const newRole = e.target.value;
                                  if (u.id === user?.id) {
                                    setErrorMsg("You cannot change your own role!");
                                    return;
                                  }
                                  try {
                                    setGlobalLoading(true);
                                    await axios.post(`/api/v1/admin/users/${u.id}/role`, { role: newRole });
                                    setSuccessMsg(`Updated role for ${u.username} to ${newRole.toUpperCase()}!`);
                                    setErrorMsg('');
                                    loadUsersList();
                                  } catch (err: any) {
                                    setErrorMsg(err.response?.data?.error || "Failed to update user role.");
                                  } finally {
                                    setGlobalLoading(false);
                                  }
                                }}
                                disabled={u.id === user?.id}
                                className={`bg-[#0d1321] border border-white/10 rounded-xl px-3 py-1.5 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                  u.role === 'admin' ? 'text-pink-400' : u.role === 'vip_user' ? 'text-amber-400' : u.role === 'mod' ? 'text-emerald-400' : 'text-indigo-400'
                                }`}
                              >
                                <option value="free_user" className="bg-[#0d1321] text-slate-400 font-bold">FREE USER</option>
                                <option value="vip_user" className="bg-[#0d1321] text-amber-400 font-bold">VIP USER</option>
                                <option value="mod" className="bg-[#0d1321] text-emerald-400 font-bold">MOD</option>
                                <option value="admin" className="bg-[#0d1321] text-pink-400 font-bold">ADMIN</option>
                                <option value="guest" className="bg-[#0d1321] text-purple-400 font-bold">GUEST</option>
                              </select>
                            </td>

                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Tab 4: Maintenance Mode */}
            {activeTab === 'maintenance' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h3 className="text-2xl font-bold mb-2">System Controls</h3>
                  <p className="text-gray-400 text-sm">Toggle global operational flags for platform administrative windows.</p>
                </div>

                <div className="p-6 rounded-2xl bg-white/[0.01] border border-white/5 flex flex-col md:flex-row items-center justify-between gap-6 mt-4">
                  <div className="flex gap-4 items-center">
                    <div className={`w-12 h-12 rounded-xl flex items-center justify-center text-lg ${maintenanceEnabled ? 'bg-amber-500/10 text-amber-400' : 'bg-emerald-500/10 text-emerald-400'}`}>
                      {maintenanceEnabled ? '⚠️' : '✅'}
                    </div>
                    <div>
                      <h4 className="font-bold text-lg">System Maintenance Window</h4>
                      <p className="text-sm text-gray-500 mt-0.5">
                        {maintenanceEnabled 
                          ? 'Maintenance Mode is active. Normal accounts are restricted.' 
                          : 'Platform is online and serving traffic under healthy conditions.'}
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={handleToggleMaintenance}
                    className={`px-6 py-3.5 rounded-xl font-bold transition-all text-sm active:scale-95 whitespace-nowrap ${maintenanceEnabled ? 'bg-emerald-500 hover:bg-emerald-600 shadow-lg shadow-emerald-500/20' : 'bg-amber-500 hover:bg-amber-600 shadow-lg shadow-amber-500/20'}`}
                  >
                    {maintenanceEnabled ? 'Disable Maintenance' : 'Enable Maintenance'}
                  </button>
                </div>
              </div>
            )}

            {/* Tab 5: TTS Batch Queue */}
            {activeTab === 'tts' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-2xl font-bold mb-2">Batch TTS Audio Generation</h3>
                  <p className="text-gray-400 text-sm">Bulk TTS audio generation for the entire deck via CentralAuth.</p>
                </div>

                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {/* Select Deck */}
                    <div className="flex flex-col">
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Select Deck</label>
                      <select
                        value={selectedDeckId}
                        onChange={(e) => {
                          const newDeckId = e.target.value;
                          setSelectedDeckId(newDeckId);
                          if (newDeckId) {
                            handleCheckTTSStatus(newDeckId, selectedTtsSourceField, selectedTtsTargetField);
                          } else {
                            setTtsStatus(null);
                          }
                        }}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        <option value="" style={{ color: '#94a3b8', backgroundColor: '#0d1321' }}>-- Select Deck --</option>
                        {adminDecks.map((deck) => (
                          <option key={deck.id} value={deck.id.toString()} style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">
                            {deck.title} (ID: {deck.id})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Select Source Text Field */}
                    <div className="flex flex-col">
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Source Content Column (Source)</label>
                      <select
                        value={selectedTtsSourceField}
                        onChange={(e) => {
                          const newField = e.target.value;
                          setSelectedTtsSourceField(newField);
                          if (selectedDeckId) {
                            handleCheckTTSStatus(selectedDeckId, newField, selectedTtsTargetField);
                          }
                        }}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        <option value="front" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">Front (Word)</option>
                        <option value="back" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">Back (Definition)</option>
                        <option value="front_audio_content" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">front_audio_content (Front TTS content)</option>
                        <option value="back_audio_content" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">back_audio_content (Back TTS content)</option>
                        {selectedDeckCustomCols.map((c: string) => (
                          <option key={c} value={c} style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">{c}</option>
                        ))}
                      </select>
                    </div>

                    {/* Select Target Audio Field */}
                    <div className="flex flex-col">
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Target Audio URL Column (Target)</label>
                      <select
                        value={selectedTtsTargetField}
                        onChange={(e) => {
                          const newField = e.target.value;
                          setSelectedTtsTargetField(newField);
                          if (selectedDeckId) {
                            handleCheckTTSStatus(selectedDeckId, selectedTtsSourceField, newField);
                          }
                        }}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        <option value="front_audio_url" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">front_audio_url (Front Audio URL)</option>
                        <option value="back_audio_url" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">back_audio_url (Back Audio URL)</option>
                        {selectedDeckCustomCols.map((c: string) => (
                          <option key={c} value={c} style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">{c}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Status Panel */}
                  <div className="bg-white/[0.01] border border-white/5 p-5 rounded-xl">
                    <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-4">Deck TTS Audio Status</h4>
                    
                    {isFetchingTTSStatus ? (
                      <div className="py-4 flex flex-col items-center justify-center gap-2">
                        <div className="w-6 h-6 border-2 border-indigo-600/30 border-t-indigo-600 rounded-full animate-spin" />
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Scanning cards...</span>
                      </div>
                    ) : ttsStatus ? (
                      <div className="grid grid-cols-2 gap-4">
                        <div className="bg-[#0d1321] border border-white/5 p-4 rounded-xl">
                          <p className="text-[9px] font-black text-gray-500 uppercase">Total Cards</p>
                          <p className="text-xl font-black text-white mt-1">{ttsStatus.total_cards}</p>
                        </div>
                        <div className="bg-[#0d1321] border border-white/5 p-4 rounded-xl">
                          <p className="text-[9px] font-black text-amber-500 uppercase">Missing Audio</p>
                          <p className="text-xl font-black text-amber-500 mt-1">{ttsStatus.missing_audio_cards}</p>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-gray-500">Select a deck above to scan its audio status.</p>
                    )}
                  </div>

                  {ttsStatus && ttsStatus.cards && ttsStatus.cards.length > 0 && (
                    <CardListSelector 
                      cards={ttsStatus.cards}
                      selectedIds={selectedTtsCardIds}
                      onChange={setSelectedTtsCardIds}
                    />
                  )}

                  {ttsStatus && (
                    <div className="flex items-center gap-3 bg-indigo-500/10 border border-indigo-500/20 p-4 rounded-xl text-xs text-indigo-300 font-bold leading-relaxed">
                      💡 {ttsStatus.missing_audio_cards} cards lack audio files. You selected {selectedTtsCardIds.length} cards to synchronize.
                    </div>
                  )}

                  <div className="flex justify-end pt-4 border-t border-white/5">
                    <button
                      type="button"
                      onClick={handleStartTTSGeneration}
                      disabled={isFetchingTTSStatus || !selectedDeckId || !ttsStatus || selectedTtsCardIds.length === 0 || isStartingTTS}
                      className="px-6 py-3.5 rounded-xl font-bold bg-amber-500 hover:bg-amber-600 shadow-lg shadow-amber-500/20 transition-all text-sm flex items-center gap-2 active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
                    >
                      {isStartingTTS ? 'Starting Task Queue...' : 'Start TTS Generation'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Tab 6: AI Batch Queue */}
            {activeTab === 'ai-batch' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h3 className="text-2xl font-bold mb-2">Batch AI Content Generation</h3>
                  <p className="text-gray-400 text-sm">Generate explanations, hints, or mnemonics for all flashcards in a deck in the background.</p>
                </div>

                <div className="space-y-5 bg-[#0d1321]/50 border border-white/5 p-6 rounded-2xl">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Select Card Deck</label>
                      <select
                        value={selectedDeckId}
                        onChange={(e) => handleCheckAIBatchStatus(e.target.value, selectedAIBatchField)}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        {adminDecks.length === 0 ? (
                          <option value="">No decks found</option>
                        ) : (
                          adminDecks.map(d => (
                            <option key={d.id} value={d.id} className="bg-[#0d1321] text-white font-semibold">
                              {d.title} (ID: {d.id})
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Select Target Field</label>
                      <select
                        value={selectedAIBatchField}
                        onChange={(e) => {
                          const newField = e.target.value;
                          setSelectedAIBatchField(newField);
                          if (selectedDeckId) {
                            handleCheckAIBatchStatus(selectedDeckId, newField);
                          }
                        }}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        {(() => {
                          const currentDeck = adminDecks.find(d => d.id.toString() === selectedDeckId);
                          const customPrompts = currentDeck?.practice_settings?.ai_prompts || [];
                          if (customPrompts.length === 0) {
                            return <option value="" className="bg-[#0d1321] text-slate-500 font-semibold">No Custom Prompts Configured</option>;
                          }
                          return customPrompts.map((cp: any) => (
                            <option key={cp.id} value={cp.id} className="bg-[#0d1321] text-white font-semibold">
                              {cp.title || cp.id}
                            </option>
                          ));
                        })()}
                      </select>
                    </div>
                  </div>

                  {/* Status Panel */}
                  <div className="bg-white/[0.01] border border-white/5 p-5 rounded-xl">
                    <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-4">Deck AI Status</h4>
                    
                    {isFetchingAIBatchStatus ? (
                      <div className="py-4 flex flex-col items-center justify-center gap-2">
                        <div className="w-6 h-6 border-2 border-indigo-600/30 border-t-indigo-600 rounded-full animate-spin" />
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Scanning cards...</span>
                      </div>
                    ) : aiBatchStatus ? (() => {
                      const currentDeck = adminDecks.find(d => d.id.toString() === selectedDeckId);
                      const selectedPromptObj = currentDeck?.practice_settings?.ai_prompts?.find((cp: any) => cp.id === selectedAIBatchField);
                      const fieldLabel = selectedPromptObj?.title || selectedAIBatchField;
                      
                      return (
                        <>
                          <div className="grid grid-cols-2 gap-4">
                            <div className="bg-[#0d1321] border border-white/5 p-4 rounded-xl">
                              <p className="text-[9px] font-black text-gray-500 uppercase">Total Cards</p>
                              <p className="text-xl font-black text-white mt-1">{aiBatchStatus.total_cards}</p>
                            </div>
                            <div className="bg-[#0d1321] border border-white/5 p-4 rounded-xl">
                              <p className="text-[9px] font-black text-indigo-500 uppercase">Missing AI {fieldLabel}</p>
                              <p className="text-xl font-black text-indigo-500 mt-1">{aiBatchStatus.missing_ai_cards}</p>
                            </div>
                          </div>
                          {aiBatchStatus && aiBatchStatus.cards && aiBatchStatus.cards.length > 0 && (
                            <CardListSelector 
                              cards={aiBatchStatus.cards}
                              selectedIds={selectedAICardIds}
                              onChange={setSelectedAICardIds}
                            />
                          )}
                          {aiBatchStatus && (
                            <div className="flex items-center gap-3 bg-indigo-500/10 border border-indigo-500/20 p-4 rounded-xl text-xs text-indigo-300 font-bold leading-relaxed mt-4">
                              💡 {aiBatchStatus.missing_ai_cards} cards lack AI content '{fieldLabel}'. You selected {selectedAICardIds.length} cards to synchronize.
                            </div>
                          )}
                        </>
                      );
                    })() : (
                      <p className="text-xs text-gray-500">Select a deck above to scan its AI status.</p>
                    )}
                  </div>

                  <div className="flex justify-end pt-4 border-t border-white/5">
                    <button
                      type="button"
                      onClick={handleStartAIBatchGeneration}
                      disabled={isFetchingAIBatchStatus || !selectedDeckId || !aiBatchStatus || selectedAICardIds.length === 0 || isStartingAIBatch}
                      className="px-6 py-3.5 rounded-xl font-bold bg-indigo-500 hover:bg-indigo-600 shadow-lg shadow-indigo-500/20 transition-all text-sm flex items-center gap-2 active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
                    >
                      {isStartingAIBatch ? 'Starting Task Queue...' : 'Start AI Generation'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Tab 7: Image Batch Queue */}
            {activeTab === 'image-batch' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-2xl font-bold mb-2">Batch Image Search & Download</h3>
                  <p className="text-gray-400 text-sm">Bulk image search and download for the entire deck via CentralAuth.</p>
                </div>

                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {/* Select Deck */}
                    <div className="flex flex-col">
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Select Deck</label>
                      <select
                        value={selectedDeckId}
                        onChange={(e) => {
                          const newDeckId = e.target.value;
                          setSelectedDeckId(newDeckId);
                          if (newDeckId) {
                            handleCheckImageBatchStatus(newDeckId, selectedImageTargetField);
                          } else {
                            setImageBatchStatus(null);
                          }
                        }}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        <option value="" style={{ color: '#94a3b8', backgroundColor: '#0d1321' }}>-- Select Deck --</option>
                        {adminDecks.map((deck) => (
                          <option key={deck.id} value={deck.id.toString()} style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">
                            {deck.title} (ID: {deck.id})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Select Source Keyword Field */}
                    <div className="flex flex-col">
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Keyword Column (Source)</label>
                      <select
                        value={selectedImageSourceField}
                        onChange={(e) => setSelectedImageSourceField(e.target.value)}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        <option value="front" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">Front (Word)</option>
                        <option value="back" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">Back (Definition)</option>
                        {selectedDeckCustomCols.map((c: string) => (
                          <option key={c} value={c} style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">{c}</option>
                        ))}
                      </select>
                    </div>

                    {/* Select Target Image Field */}
                    <div className="flex flex-col">
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Image URL Column (Target)</label>
                      <select
                        value={selectedImageTargetField}
                        onChange={(e) => {
                          const newField = e.target.value;
                          setSelectedImageTargetField(newField);
                          if (selectedDeckId) {
                            handleCheckImageBatchStatus(selectedDeckId, newField);
                          }
                        }}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        <option value="front_img" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">front_img (Front Image)</option>
                        <option value="back_img" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">back_img (Back Image)</option>
                        {selectedDeckCustomCols.map((c: string) => (
                          <option key={c} value={c} style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">{c}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Status Panel */}
                  <div className="bg-white/[0.01] border border-white/5 p-5 rounded-xl">
                    <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-4">Deck Image Status</h4>
                    
                    {isFetchingImageBatchStatus ? (
                      <div className="py-4 flex flex-col items-center justify-center gap-2">
                        <div className="w-6 h-6 border-2 border-indigo-600/30 border-t-indigo-600 rounded-full animate-spin" />
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Scanning cards...</span>
                      </div>
                    ) : imageBatchStatus ? (
                      <>
                        <div className="grid grid-cols-2 gap-4">
                          <div className="bg-[#0d1321] border border-white/5 p-4 rounded-xl">
                            <p className="text-[9px] font-black text-gray-500 uppercase">Total Cards</p>
                            <p className="text-xl font-black text-white mt-1">{imageBatchStatus.total_cards}</p>
                          </div>
                          <div className="bg-[#0d1321] border border-white/5 p-4 rounded-xl">
                            <p className="text-[9px] font-black text-indigo-500 uppercase">Cards missing image in column '{selectedImageTargetField}'</p>
                            <p className="text-xl font-black text-indigo-500 mt-1">{imageBatchStatus.missing_image_cards}</p>
                          </div>
                        </div>
                        {imageBatchStatus && imageBatchStatus.cards && imageBatchStatus.cards.length > 0 && (
                          <CardListSelector 
                            cards={imageBatchStatus.cards}
                            selectedIds={selectedImageCardIds}
                            onChange={setSelectedImageCardIds}
                          />
                        )}
                        {imageBatchStatus && (
                          <div className="flex items-center gap-3 bg-indigo-500/10 border border-indigo-500/20 p-4 rounded-xl text-xs text-indigo-300 font-bold leading-relaxed mt-4">
                            💡 {imageBatchStatus.missing_image_cards} cards lack images in column '{selectedImageTargetField}'. You selected {selectedImageCardIds.length} cards to synchronize.
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-gray-500">Select a deck above to scan image status.</p>
                    )}
                  </div>

                  <div className="flex justify-end pt-4 border-t border-white/5">
                    <button
                      type="button"
                      onClick={handleStartImageBatchGeneration}
                      disabled={isFetchingImageBatchStatus || !selectedDeckId || !imageBatchStatus || selectedImageCardIds.length === 0 || isStartingImageBatch}
                      className="px-6 py-3.5 rounded-xl font-bold bg-indigo-500 hover:bg-indigo-600 shadow-lg shadow-indigo-500/20 transition-all text-sm flex items-center gap-2 active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
                    >
                      {isStartingImageBatch ? 'Starting Task Queue...' : 'Start Image Generation'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Tab 8: Furigana Batch Sync */}
            {activeTab === 'furigana-batch' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h3 className="text-2xl font-bold mb-2">🎌 Batch Furigana Generation</h3>
                  <p className="text-gray-400 text-sm">Automatically annotate Japanese Kanji with Furigana (Kanji[Furigana]) across all deck cards.</p>
                </div>

                <div className="space-y-5 bg-[#0d1321]/50 border border-white/5 p-6 rounded-2xl">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {/* Select Deck */}
                    <div className="flex flex-col">
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Select Deck</label>
                      <select
                        value={selectedDeckId}
                        onChange={(e) => {
                          const newDeckId = e.target.value;
                          setSelectedDeckId(newDeckId);
                          if (newDeckId) {
                            handleCheckFuriganaBatchStatus(newDeckId, selectedFuriganaSourceField, selectedFuriganaTargetField);
                          } else {
                            setFuriganaStatus(null);
                          }
                        }}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        <option value="" style={{ color: '#94a3b8', backgroundColor: '#0d1321' }}>-- Select Deck --</option>
                        {adminDecks.map((deck) => (
                          <option key={deck.id} value={deck.id.toString()} style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">
                            {deck.title} (ID: {deck.id})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Select Source Field */}
                    <div className="flex flex-col">
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Source Column (Source)</label>
                      <select
                        value={selectedFuriganaSourceField}
                        onChange={(e) => {
                          const newField = e.target.value;
                          setSelectedFuriganaSourceField(newField);
                          if (selectedDeckId) {
                            handleCheckFuriganaBatchStatus(selectedDeckId, newField, selectedFuriganaTargetField);
                          }
                        }}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        <option value="front" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">Front (Word)</option>
                        <option value="back" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">Back (Definition)</option>
                        {selectedDeckCustomCols.map((c: string) => (
                          <option key={c} value={c} style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">{c}</option>
                        ))}
                      </select>
                    </div>

                    {/* Select Target Field */}
                    <div className="flex flex-col">
                      <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Target Column (Target)</label>
                      <select
                        value={selectedFuriganaTargetField}
                        onChange={(e) => {
                          const newField = e.target.value;
                          setSelectedFuriganaTargetField(newField);
                          if (selectedDeckId) {
                            handleCheckFuriganaBatchStatus(selectedDeckId, selectedFuriganaSourceField, newField);
                          }
                        }}
                        className="w-full bg-[#0d1321] border border-white/10 rounded-xl px-4 py-3.5 text-white font-bold focus:outline-none focus:border-indigo-500 transition-all text-sm cursor-pointer"
                      >
                        <option value="front" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">Front (Word)</option>
                        <option value="back" style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">Back (Definition)</option>
                        {selectedDeckCustomCols.map((c: string) => (
                          <option key={c} value={c} style={{ color: '#ffffff', backgroundColor: '#0d1321' }} className="font-semibold">{c}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Status Panel */}
                  <div className="bg-white/[0.01] border border-white/5 p-5 rounded-xl">
                    <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-4">Deck Furigana Status</h4>
                    
                    {isFetchingFuriganaStatus ? (
                      <div className="py-4 flex flex-col items-center justify-center gap-2">
                        <div className="w-6 h-6 border-2 border-indigo-600/30 border-t-indigo-600 rounded-full animate-spin" />
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Scanning cards...</span>
                      </div>
                    ) : furiganaStatus ? (
                      <>
                        <div className="grid grid-cols-2 gap-4">
                          <div className="bg-[#0d1321] border border-white/5 p-4 rounded-xl">
                            <p className="text-[9px] font-black text-gray-500 uppercase">Total Cards</p>
                            <p className="text-xl font-black text-white mt-1">{furiganaStatus.total_cards}</p>
                          </div>
                          <div className="bg-[#0d1321] border border-white/5 p-4 rounded-xl">
                            <p className="text-[9px] font-black text-amber-500 uppercase">Cards missing Furigana in column '{selectedFuriganaTargetField}'</p>
                            <p className="text-xl font-black text-amber-500 mt-1">{furiganaStatus.missing_furigana_cards}</p>
                          </div>
                        </div>
                        {furiganaStatus && furiganaStatus.cards && furiganaStatus.cards.length > 0 && (
                          <CardListSelector 
                            cards={furiganaStatus.cards}
                            selectedIds={selectedFuriganaCardIds}
                            onChange={setSelectedFuriganaCardIds}
                          />
                        )}
                        {furiganaStatus && (
                          <div className="flex items-center gap-3 bg-amber-500/10 border border-amber-500/20 p-4 rounded-xl text-xs text-amber-300 font-bold leading-relaxed mt-4">
                            💡 {furiganaStatus.missing_furigana_cards} cards lack Furigana. You selected {selectedFuriganaCardIds.length} cards to process.
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-gray-500">Select a deck above to scan Furigana status.</p>
                    )}
                  </div>

                  <div className="flex justify-end pt-4 border-t border-white/5">
                    <button
                      type="button"
                      onClick={handleStartFuriganaBatchGeneration}
                      disabled={isFetchingFuriganaStatus || !selectedDeckId || !furiganaStatus || selectedFuriganaCardIds.length === 0 || isStartingFurigana}
                      className="px-6 py-3.5 rounded-xl font-bold bg-indigo-500 hover:bg-indigo-600 shadow-lg shadow-indigo-500/20 transition-all text-sm flex items-center gap-2 active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
                    >
                      {isStartingFurigana ? 'Processing...' : 'Start Furigana Annotation'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Tab: Study Templates Management */}
            {activeTab === 'templates' && (
              <div className="flex flex-col gap-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/5 pb-6">
                  <div>
                    <h3 className="text-2xl font-black mb-1.5 flex items-center gap-3 text-white">
                      <span>📑 Study Templates Management</span>
                      <span className="text-xs font-black px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                        {studyTemplates.length} Presets
                      </span>
                    </h3>
                    <p className="text-slate-400 text-sm">
                      Manage system study templates available to all users across study modes.
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleResetTemplates}
                      className="px-4 py-2.5 rounded-xl font-bold text-xs bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 flex items-center gap-2 transition-all active:scale-95"
                    >
                      <RotateCcw className="w-4 h-4 text-slate-400" />
                      Reset Defaults
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenCreateTemplate}
                      className="px-4 py-2.5 rounded-xl font-bold text-xs bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-500/20 flex items-center gap-2 transition-all active:scale-95"
                    >
                      <Plus className="w-4 h-4" />
                      New Template
                    </button>
                  </div>
                </div>

                {isLoadingTemplates ? (
                  <div className="py-20 flex flex-col items-center justify-center gap-3">
                    <div className="w-8 h-8 border-2 border-indigo-500/30 border-t-indigo-500 rounded-full animate-spin" />
                    <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Loading templates...</span>
                  </div>
                ) : studyTemplates.length === 0 ? (
                  <div className="p-12 text-center border border-white/5 rounded-3xl bg-white/[0.01]">
                    <Sparkles className="w-10 h-10 text-slate-600 mx-auto mb-3" />
                    <h4 className="text-base font-bold text-white mb-1">No Study Templates Found</h4>
                    <p className="text-xs text-slate-400 mb-5">Click below to restore default presets or create your first template.</p>
                    <button
                      type="button"
                      onClick={handleResetTemplates}
                      className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-500 transition-all"
                    >
                      Restore Factory Defaults
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {studyTemplates.map((tpl) => {
                      const s = tpl.settings || {};
                      const flipLabel = s.card_flip_trigger === 'button_only' ? 'Button Only' : s.card_flip_trigger === 'tap' ? 'Tap Only' : 'Tap & Button';
                      const ratingLabel = s.card_rating_mode === 'buttons' ? '4 Buttons Only' : s.card_rating_mode === 'swipe_4way' ? 'Swipe 4-way' : s.card_rating_mode === 'swipe_2way' ? 'Swipe 2-way' : 'Swipe & Buttons';
                      const audioLabel = s.autoplay_audio === 'always' ? 'Always Play' : s.autoplay_audio === 'back' ? 'Back Only' : s.autoplay_audio === 'front' ? 'Front Only' : 'Muted';
                      const imgLabel = s.show_images === 'none' ? 'Hidden' : s.show_images === 'back_only' || s.show_images === 'back' ? 'Back Only' : s.show_images === 'front' ? 'Front Only' : 'Both Sides';
                      
                      const IconComponent = tpl.icon === 'zap' ? Zap : (tpl.icon === 'book' ? BookOpen : Sparkles);

                      return (
                        <div
                          key={tpl.id}
                          className="p-5 rounded-3xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.04] transition-all flex flex-col justify-between relative group"
                        >
                          <div>
                            {/* Card Top */}
                            <div className="flex items-start justify-between gap-3 mb-3">
                              <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-2xl bg-indigo-500/15 border border-indigo-500/20 text-indigo-400 flex items-center justify-center shrink-0">
                                  <IconComponent className="w-5 h-5" />
                                </div>
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h4 className="text-sm font-black text-white tracking-tight">{tpl.name}</h4>
                                    {tpl.badge && (
                                      <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 uppercase">
                                        {tpl.badge}
                                      </span>
                                    )}
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-white/5 text-slate-400 uppercase">
                                      System
                                    </span>
                                  </div>
                                  <span className="text-[10px] font-mono text-slate-500">{tpl.id}</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditTemplate(tpl)}
                                  className="p-2 rounded-xl bg-white/5 hover:bg-indigo-600 hover:text-white text-slate-300 transition-all active:scale-95"
                                  title="Edit Template"
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTemplate(tpl.id, tpl.name)}
                                  disabled={studyTemplates.length <= 1}
                                  className="p-2 rounded-xl bg-white/5 hover:bg-red-600 hover:text-white text-slate-400 hover:text-red-200 transition-all active:scale-95 disabled:opacity-30 disabled:pointer-events-none"
                                  title="Delete Template"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>

                            {/* Description */}
                            <p className="text-xs text-slate-400 leading-relaxed mb-4 line-clamp-2">
                              {tpl.description || 'No description provided.'}
                            </p>

                            {/* 2x2 Chips Grid */}
                            <div className="grid grid-cols-2 gap-2 bg-[#0d1321]/60 border border-white/5 rounded-2xl p-3 mb-3">
                              <div className="flex flex-col">
                                <span className="text-[9px] font-black text-slate-500 uppercase tracking-wider">Flip</span>
                                <span className="text-xs font-bold text-slate-200 truncate">{flipLabel}</span>
                              </div>
                              <div className="flex flex-col">
                                <span className="text-[9px] font-black text-slate-500 uppercase tracking-wider">Rating</span>
                                <span className="text-xs font-bold text-slate-200 truncate">{ratingLabel}</span>
                              </div>
                              <div className="flex flex-col">
                                <span className="text-[9px] font-black text-slate-500 uppercase tracking-wider">Audio</span>
                                <span className="text-xs font-bold text-slate-200 truncate">{audioLabel}</span>
                              </div>
                              <div className="flex flex-col">
                                <span className="text-[9px] font-black text-slate-500 uppercase tracking-wider">Images</span>
                                <span className="text-xs font-bold text-slate-200 truncate">{imgLabel}</span>
                              </div>
                            </div>
                          </div>

                          {/* Extra info footer */}
                          <div className="flex items-center justify-between pt-2 border-t border-white/5 text-[10px] text-slate-500 font-bold">
                            <span className="uppercase">Mode: {s.quiz_learning_mode || s.learning_mode || 'fsrs'}</span>
                            <span>Front: {s.front_valign || 'center'}/{s.front_halign || 'left'}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Global Card BBCode Tags (Database) */}
                <div className="mt-4 pt-6 border-t border-white/10 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="text-lg font-black text-white flex items-center gap-2">
                        <span>🏷️ Global Card BBCode Tags (Database)</span>
                        <span className="text-xs font-black px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          {Object.keys(globalCardTags).length} Tags
                        </span>
                      </h4>
                      <p className="text-slate-400 text-xs mt-1">
                        System-wide default BBCode tags stored in DB. Use <code className="text-indigo-300">$1</code> (or <code className="text-indigo-300">{'{{1}}'}</code>, <code className="text-indigo-300">{'{{2}}'}</code> split by <code className="text-indigo-300">|</code>). Decks can still override with their own <code className="text-indigo-300">custom_tags</code>.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleResetGlobalCardTags}
                        disabled={isSavingCardTags}
                        className="px-3.5 py-2 rounded-xl font-bold text-xs bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 flex items-center gap-1.5 transition-all"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset Tags
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveGlobalCardTags}
                        disabled={isSavingCardTags}
                        className="px-4 py-2 rounded-xl font-bold text-xs bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 transition-all disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {isSavingCardTags ? 'Saving...' : 'Save Tags to DB'}
                      </button>
                    </div>
                  </div>

                  {/* Add new global tag */}
                  <div className="p-4 rounded-2xl bg-[#0d1321]/80 border border-white/10 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    <div className="md:col-span-3">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                        Tag Name (e.g. my_box)
                      </label>
                      <input
                        type="text"
                        value={newCardTagName}
                        onChange={(e) => setNewCardTagName(e.target.value)}
                        placeholder="pill_violet"
                        className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="md:col-span-7">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                        HTML Template
                      </label>
                      <input
                        type="text"
                        value={newCardTagTemplate}
                        onChange={(e) => setNewCardTagTemplate(e.target.value)}
                        placeholder='<span style="background: #f5f3ff; color: #6d28d9; padding: 2px 8px; border-radius: 6px;">$1</span>'
                        className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <button
                        type="button"
                        onClick={handleAddGlobalCardTag}
                        className="w-full px-3 py-2 rounded-xl font-bold text-xs bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center gap-1.5 transition-all"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Tag
                      </button>
                    </div>
                  </div>

                  {isLoadingCardTags ? (
                    <div className="py-8 text-center text-xs text-slate-400">Loading global card tags...</div>
                  ) : (
                    <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1 custom-scrollbar">
                      {Object.entries(globalCardTags).map(([tagName, tpl]) => (
                        <div key={tagName} className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/10 flex flex-col sm:flex-row sm:items-center gap-3">
                          <div className="sm:w-40 shrink-0">
                            <code className="px-2.5 py-1 rounded-lg bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-xs font-black">
                              [{tagName}]
                            </code>
                          </div>
                          <input
                            type="text"
                            value={tpl}
                            onChange={(e) => setGlobalCardTags((prev) => ({ ...prev, [tagName]: e.target.value }))}
                            className="flex-1 px-3 py-1.5 rounded-xl bg-[#0d1321] border border-white/10 text-xs text-slate-200 font-mono focus:outline-none focus:border-indigo-500"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setGlobalCardTags((prev) => {
                                const next = { ...prev };
                                delete next[tagName];
                                return next;
                              });
                            }}
                            className="p-2 rounded-xl bg-white/5 hover:bg-red-600/80 text-slate-400 hover:text-white transition-all shrink-0 self-end sm:self-center"
                            title={`Delete [${tagName}]`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Create / Edit Template Modal */}
                {templateModalOpen && (
                  <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
                    <div className="bg-[#0e1626] border border-white/10 rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
                      {/* Modal Header */}
                      <div className="p-6 border-b border-white/10 flex items-center justify-between shrink-0">
                        <div>
                          <h4 className="text-lg font-black text-white flex items-center gap-2">
                            {editingTemplateId ? <Edit2 className="w-5 h-5 text-indigo-400" /> : <Plus className="w-5 h-5 text-indigo-400" />}
                            {editingTemplateId ? 'Edit Study Template' : 'Create New Study Template'}
                          </h4>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Customize interaction triggers, card alignment, media feedback, and learning algorithm.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setTemplateModalOpen(false)}
                          className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-white transition-all"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Modal Tab Switcher */}
                      <div className="flex border-b border-white/5 px-6 pt-3 gap-2 overflow-x-auto shrink-0 bg-[#0d1321]/50 custom-scrollbar">
                        {[
                          { id: 'general', label: 'General', icon: Sliders },
                          { id: 'gestures', label: 'Gestures', icon: Move },
                          { id: 'display', label: 'Display', icon: Eye },
                          { id: 'media', label: 'Media', icon: Volume2 },
                          { id: 'algorithm', label: 'Algorithm', icon: Sparkles },
                        ].map((t) => {
                          const Icon = t.icon;
                          const isActive = templateModalTab === t.id;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setTemplateModalTab(t.id as any)}
                              className={`px-4 py-2.5 rounded-t-xl text-xs font-bold flex items-center gap-2 border-b-2 transition-all shrink-0 ${
                                isActive
                                  ? 'border-indigo-500 text-indigo-300 bg-indigo-500/10'
                                  : 'border-transparent text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5" />
                              {t.label}
                            </button>
                          );
                        })}
                      </div>

                      {/* Modal Form Content */}
                      <form onSubmit={handleSaveTemplateSubmit} className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
                        {/* Tab 1: General */}
                        {templateModalTab === 'general' && (
                          <div className="space-y-4">
                            <div>
                              <label className="block text-xs font-black uppercase text-slate-400 tracking-wider mb-2">
                                Template Name *
                              </label>
                              <input
                                type="text"
                                required
                                value={templateFormData.name}
                                onChange={(e) => setTemplateFormData({ ...templateFormData, name: e.target.value })}
                                placeholder="e.g. Speed Recall, Minimalist, Classic..."
                                className="w-full bg-[#0d1321] border border-white/10 rounded-2xl px-4 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                              />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <div>
                                <label className="block text-xs font-black uppercase text-slate-400 tracking-wider mb-2">
                                  Icon
                                </label>
                                <select
                                  value={templateFormData.icon}
                                  onChange={(e) => setTemplateFormData({ ...templateFormData, icon: e.target.value })}
                                  className="w-full bg-[#0d1321] border border-white/10 rounded-2xl px-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500"
                                >
                                  <option value="sparkles">✨ Sparkles (Clean / Recommended)</option>
                                  <option value="zap">⚡ Zap (Power / Full)</option>
                                  <option value="book">📖 Book (Classic / Reading)</option>
                                </select>
                              </div>

                              <div>
                                <label className="block text-xs font-black uppercase text-slate-400 tracking-wider mb-2">
                                  Badge Label (Optional)
                                </label>
                                <input
                                  type="text"
                                  value={templateFormData.badge}
                                  onChange={(e) => setTemplateFormData({ ...templateFormData, badge: e.target.value })}
                                  placeholder="e.g. Recommended, Distraction Free..."
                                  className="w-full bg-[#0d1321] border border-white/10 rounded-2xl px-4 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                                />
                              </div>
                            </div>

                            <div>
                              <label className="block text-xs font-black uppercase text-slate-400 tracking-wider mb-2">
                                Description
                              </label>
                              <textarea
                                rows={3}
                                value={templateFormData.description}
                                onChange={(e) => setTemplateFormData({ ...templateFormData, description: e.target.value })}
                                placeholder="Describe who this study preset is ideal for..."
                                className="w-full bg-[#0d1321] border border-white/10 rounded-2xl px-4 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 resize-none"
                              />
                            </div>
                          </div>
                        )}

                        {/* Tab 2: Gestures */}
                        {templateModalTab === 'gestures' && (
                          <div className="space-y-4">
                            <div>
                              <label className="block text-xs font-black uppercase text-slate-400 tracking-wider mb-2">
                                Card Flip Trigger
                              </label>
                              <select
                                value={templateFormData.settings.card_flip_trigger}
                                onChange={(e) => setTemplateFormData({
                                  ...templateFormData,
                                  settings: { ...templateFormData.settings, card_flip_trigger: e.target.value as any }
                                })}
                                className="w-full bg-[#0d1321] border border-white/10 rounded-2xl px-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500"
                              >
                                <option value="both">Tap Surface & Button (Flexible)</option>
                                <option value="tap">Tap Card Surface Only</option>
                                <option value="button_only">Flip Button Only (Selectable Text without Flips)</option>
                              </select>
                              <p className="text-[11px] text-slate-500 mt-1">
                                'Button Only' prevents accidental card flipping when highlighting or copying text.
                              </p>
                            </div>

                            <div>
                              <label className="block text-xs font-black uppercase text-slate-400 tracking-wider mb-2">
                                Card Rating Mode
                              </label>
                              <select
                                value={templateFormData.settings.card_rating_mode}
                                onChange={(e) => setTemplateFormData({
                                  ...templateFormData,
                                  settings: { ...templateFormData.settings, card_rating_mode: e.target.value as any }
                                })}
                                className="w-full bg-[#0d1321] border border-white/10 rounded-2xl px-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500"
                              >
                                <option value="both">Both (Swipe 4-Way & 4 Rating Buttons)</option>
                                <option value="buttons">4 Rating Buttons Only (No Swipe Clutter)</option>
                                <option value="swipe_4way">Swipe 4-Way (Again, Hard, Good, Easy)</option>
                                <option value="swipe_2way">Swipe 2-Way (Again / Good)</option>
                              </select>
                            </div>
                          </div>
                        )}

                        {/* Tab 3: Display */}
                        {templateModalTab === 'display' && (
                          <div className="space-y-4">
                            <div>
                              <label className="block text-xs font-black uppercase text-slate-400 tracking-wider mb-2">
                                Image Visibility
                              </label>
                              <select
                                value={templateFormData.settings.show_images}
                                onChange={(e) => setTemplateFormData({
                                  ...templateFormData,
                                  settings: { ...templateFormData.settings, show_images: e.target.value as any }
                                })}
                                className="w-full bg-[#0d1321] border border-white/10 rounded-2xl px-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500"
                              >
                                <option value="both">Both Sides (Show on Front & Back)</option>
                                <option value="front">Front Side Only</option>
                                <option value="back_only">Back Side Only (Reveal on Flip)</option>
                                <option value="none">Hide All Images (Clean Text Only)</option>
                              </select>
                            </div>

                            <div className="flex items-center gap-3 bg-[#0d1321] border border-white/10 p-4 rounded-2xl">
                              <input
                                type="checkbox"
                                id="tpl_show_fsrs"
                                checked={templateFormData.settings.show_fsrs}
                                onChange={(e) => setTemplateFormData({
                                  ...templateFormData,
                                  settings: { ...templateFormData.settings, show_fsrs: e.target.checked }
                                })}
                                className="w-5 h-5 text-indigo-600 bg-[#0d1321] border-white/10 rounded"
                              />
                              <label htmlFor="tpl_show_fsrs" className="text-xs font-bold text-slate-200 cursor-pointer select-none">
                                Show FSRS Metrics (Difficulty rating & due review interval badges)
                              </label>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <div className="p-4 bg-[#0d1321] border border-white/5 rounded-2xl space-y-3">
                                <h5 className="text-xs font-black text-indigo-400 uppercase">Front Card Alignment</h5>
                                <div>
                                  <span className="text-[10px] text-slate-400 uppercase font-bold block mb-1">Vertical</span>
                                  <select
                                    value={templateFormData.settings.front_valign}
                                    onChange={(e) => setTemplateFormData({
                                      ...templateFormData,
                                      settings: { ...templateFormData.settings, front_valign: e.target.value as any }
                                    })}
                                    className="w-full bg-[#141d30] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                                  >
                                    <option value="center">Center</option>
                                    <option value="top">Top</option>
                                  </select>
                                </div>
                                <div>
                                  <span className="text-[10px] text-slate-400 uppercase font-bold block mb-1">Horizontal</span>
                                  <select
                                    value={templateFormData.settings.front_halign}
                                    onChange={(e) => setTemplateFormData({
                                      ...templateFormData,
                                      settings: { ...templateFormData.settings, front_halign: e.target.value as any }
                                    })}
                                    className="w-full bg-[#141d30] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                                  >
                                    <option value="left">Left Align</option>
                                    <option value="center">Center Align</option>
                                  </select>
                                </div>
                              </div>

                              <div className="p-4 bg-[#0d1321] border border-white/5 rounded-2xl space-y-3">
                                <h5 className="text-xs font-black text-indigo-400 uppercase">Back Card Alignment</h5>
                                <div>
                                  <span className="text-[10px] text-slate-400 uppercase font-bold block mb-1">Vertical</span>
                                  <select
                                    value={templateFormData.settings.back_valign}
                                    onChange={(e) => setTemplateFormData({
                                      ...templateFormData,
                                      settings: { ...templateFormData.settings, back_valign: e.target.value as any }
                                    })}
                                    className="w-full bg-[#141d30] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                                  >
                                    <option value="center">Center</option>
                                    <option value="top">Top</option>
                                  </select>
                                </div>
                                <div>
                                  <span className="text-[10px] text-slate-400 uppercase font-bold block mb-1">Horizontal</span>
                                  <select
                                    value={templateFormData.settings.back_halign}
                                    onChange={(e) => setTemplateFormData({
                                      ...templateFormData,
                                      settings: { ...templateFormData.settings, back_halign: e.target.value as any }
                                    })}
                                    className="w-full bg-[#141d30] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                                  >
                                    <option value="left">Left Align</option>
                                    <option value="center">Center Align</option>
                                  </select>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Tab 4: Media */}
                        {templateModalTab === 'media' && (
                          <div className="space-y-4">
                            <div>
                              <label className="block text-xs font-black uppercase text-slate-400 tracking-wider mb-2">
                                Audio Autoplay Mode
                              </label>
                              <select
                                value={templateFormData.settings.autoplay_audio}
                                onChange={(e) => setTemplateFormData({
                                  ...templateFormData,
                                  settings: { ...templateFormData.settings, autoplay_audio: e.target.value as any }
                                })}
                                className="w-full bg-[#0d1321] border border-white/10 rounded-2xl px-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500"
                              >
                                <option value="always">Always Autoplay (Both Front & Back)</option>
                                <option value="back">Back Side Only (Upon Answer Reveal)</option>
                                <option value="front">Front Side Only</option>
                                <option value="none">Muted / Off (Play manually)</option>
                              </select>
                            </div>

                            <div className="flex items-center gap-3 bg-[#0d1321] border border-white/10 p-4 rounded-2xl">
                              <input
                                type="checkbox"
                                id="tpl_sfx"
                                checked={templateFormData.settings.sfx_enabled}
                                onChange={(e) => setTemplateFormData({
                                  ...templateFormData,
                                  settings: { ...templateFormData.settings, sfx_enabled: e.target.checked }
                                })}
                                className="w-5 h-5 text-indigo-600 bg-[#0d1321] border-white/10 rounded"
                              />
                              <label htmlFor="tpl_sfx" className="text-xs font-bold text-slate-200 cursor-pointer select-none">
                                Sound Effects (SFX audio feedback on rating, flipping, and streaks)
                              </label>
                            </div>

                            <div className="flex items-center gap-3 bg-[#0d1321] border border-white/10 p-4 rounded-2xl">
                              <input
                                type="checkbox"
                                id="tpl_haptic"
                                checked={templateFormData.settings.haptic_enabled}
                                onChange={(e) => setTemplateFormData({
                                  ...templateFormData,
                                  settings: { ...templateFormData.settings, haptic_enabled: e.target.checked }
                                })}
                                className="w-5 h-5 text-indigo-600 bg-[#0d1321] border-white/10 rounded"
                              />
                              <label htmlFor="tpl_haptic" className="text-xs font-bold text-slate-200 cursor-pointer select-none">
                                Haptic Vibration Feedback (Vibrate mobile device on gestures)
                              </label>
                            </div>
                          </div>
                        )}

                        {/* Tab 5: Algorithm */}
                        {templateModalTab === 'algorithm' && (
                          <div className="space-y-4">
                            <div>
                              <label className="block text-xs font-black uppercase text-slate-400 tracking-wider mb-2">
                                Learning Order & Algorithm
                              </label>
                              <select
                                value={templateFormData.settings.quiz_learning_mode}
                                onChange={(e) => setTemplateFormData({
                                  ...templateFormData,
                                  settings: { ...templateFormData.settings, quiz_learning_mode: e.target.value as any }
                                })}
                                className="w-full bg-[#0d1321] border border-white/10 rounded-2xl px-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500"
                              >
                                <option value="fsrs">FSRS Spaced Repetition (Recommended)</option>
                                <option value="roadmap">Roadmap Fixed Sequence</option>
                                <option value="new">New Unlearned Cards First</option>
                                <option value="review">Due Reviews First</option>
                                <option value="hardest">Hardest Cards First</option>
                                <option value="flip">Reverse Front & Back</option>
                              </select>
                            </div>

                            <div className="flex items-center gap-3 bg-[#0d1321] border border-white/10 p-4 rounded-2xl">
                              <input
                                type="checkbox"
                                id="tpl_random"
                                checked={templateFormData.settings.random_enabled}
                                onChange={(e) => setTemplateFormData({
                                  ...templateFormData,
                                  settings: { ...templateFormData.settings, random_enabled: e.target.checked }
                                })}
                                className="w-5 h-5 text-indigo-600 bg-[#0d1321] border-white/10 rounded"
                              />
                              <label htmlFor="tpl_random" className="text-xs font-bold text-slate-200 cursor-pointer select-none">
                                Randomize Card Order (Shuffle deck order)
                              </label>
                            </div>

                            <div className="flex items-center gap-3 bg-[#0d1321] border border-white/10 p-4 rounded-2xl">
                              <input
                                type="checkbox"
                                id="tpl_quick"
                                checked={templateFormData.settings.quick_learn_enabled}
                                onChange={(e) => setTemplateFormData({
                                  ...templateFormData,
                                  settings: { ...templateFormData.settings, quick_learn_enabled: e.target.checked }
                                })}
                                className="w-5 h-5 text-indigo-600 bg-[#0d1321] border-white/10 rounded"
                              />
                              <label htmlFor="tpl_quick" className="text-xs font-bold text-slate-200 cursor-pointer select-none">
                                Quick Learn Mode (Fast review session)
                              </label>
                            </div>
                          </div>
                        )}

                        {/* Modal Footer */}
                        <div className="flex items-center justify-end gap-3 pt-4 border-t border-white/10">
                          <button
                            type="button"
                            onClick={() => setTemplateModalOpen(false)}
                            className="px-5 py-2.5 rounded-xl font-bold text-xs bg-white/5 hover:bg-white/10 text-slate-300 transition-all"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={isSavingTemplate}
                            className="px-6 py-2.5 rounded-xl font-bold text-xs bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-500/20 transition-all active:scale-95 disabled:opacity-50"
                          >
                            {isSavingTemplate ? 'Saving...' : editingTemplateId ? 'Save Changes' : 'Create Template'}
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tab: Mascot Gallery */}
            {activeTab === 'mascots' && (
              <div className="flex flex-col gap-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-2xl font-bold mb-1">Dashboard Mascot Gallery</h3>
                    <p className="text-gray-400 text-sm">
                      Add, edit, or remove mascot images (local <code className="text-indigo-300">/mascot/...</code> paths or external <code className="text-indigo-300">https://...</code> links) and slogans per study state.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResetMascots}
                      disabled={isSavingMascots}
                      className="px-4 py-2 rounded-xl font-bold text-xs bg-white/5 hover:bg-white/10 text-gray-300 border border-white/10 transition-all disabled:opacity-50"
                    >
                      Reset Defaults
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveMascots}
                      disabled={isSavingMascots}
                      className="px-5 py-2 rounded-xl font-bold text-xs bg-[#6366f1] hover:bg-indigo-500 text-white shadow-lg shadow-indigo-500/20 transition-all active:scale-95 disabled:opacity-50"
                    >
                      {isSavingMascots ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </div>

                {/* Mood Category Tabs */}
                <div className="flex flex-wrap gap-2">
                  {([
                    { id: 'active', label: '🔥 Active Study' },
                    { id: 'celebrating', label: '🎉 Caught Up' },
                    { id: 'mastered', label: '👑 Mastered' },
                    { id: 'sleepy', label: '💤 Resting / Ready' },
                  ] as { id: MascotCategory; label: string }[]).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setMascotCategoryTab(cat.id)}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition-all border ${
                        mascotCategoryTab === cat.id
                          ? 'bg-indigo-600 text-white border-indigo-400 shadow-md shadow-indigo-500/20'
                          : 'bg-white/[0.03] text-gray-400 border-white/10 hover:bg-white/[0.06]'
                      }`}
                    >
                      {cat.label} ({mascotsConfig[cat.id]?.length || 0})
                    </button>
                  ))}
                </div>

                {/* Quick Add Mascot Form */}
                <div className="bg-[#0d1321] border border-white/10 rounded-2xl p-4 flex flex-col gap-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                    Add New Mascot to &ldquo;{mascotCategoryTab}&rdquo;
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                    <div className="md:col-span-5">
                      <input
                        type="text"
                        value={newMascotImg}
                        onChange={(e) => setNewMascotImg(e.target.value)}
                        placeholder="Image URL (https://... or /mascot/astronaut.png)"
                        className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="md:col-span-4">
                      <input
                        type="text"
                        value={newMascotHeadline}
                        onChange={(e) => setNewMascotHeadline(e.target.value)}
                        placeholder="Slogan / Speech bubble text"
                        className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <input
                        type="text"
                        value={newMascotAlt}
                        onChange={(e) => setNewMascotAlt(e.target.value)}
                        placeholder="Label (e.g. Astronaut)"
                        className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="md:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={handleAddMascot}
                        className="w-full px-3 py-2.5 rounded-xl font-bold text-xs bg-emerald-600 hover:bg-emerald-500 text-white transition-all active:scale-95"
                      >
                        + Add
                      </button>
                    </div>
                  </div>
                  {newMascotImg.trim() && (
                    <div className="flex items-center gap-3 pt-1">
                      <div className="w-14 h-14 rounded-xl bg-white flex items-center justify-center p-1 overflow-hidden border border-white/20 shrink-0">
                        <img src={newMascotImg.trim()} alt="Preview" className="w-full h-full object-contain" />
                      </div>
                      <span className="text-xs text-gray-400">Live preview of the image URL above (remember to click Save Changes after adding).</span>
                    </div>
                  )}
                </div>

                {/* Mascot Items List */}
                {isLoadingMascots ? (
                  <div className="text-sm text-gray-400 py-8 text-center">Loading mascot gallery...</div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {(mascotsConfig[mascotCategoryTab] || []).map((item, idx) => (
                      <div
                        key={`${mascotCategoryTab}-${idx}`}
                        className="bg-white/[0.03] border border-white/10 rounded-2xl p-4 flex gap-4 items-start"
                      >
                        <div className="w-24 h-24 rounded-xl bg-white flex items-center justify-center p-1.5 shrink-0 overflow-hidden shadow-inner">
                          <img
                            src={item.img.startsWith('/mascot/') ? `${item.img}?v=3` : item.img}
                            alt={item.alt || 'Mascot'}
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <div className="flex-1 min-w-0 flex flex-col gap-2">
                          <input
                            type="text"
                            value={item.img}
                            onChange={(e) => handleUpdateMascotField(mascotCategoryTab, idx, 'img', e.target.value)}
                            placeholder="Image URL or /mascot/... path"
                            className="w-full px-2.5 py-1.5 rounded-lg bg-[#0d1321] border border-white/10 text-xs text-indigo-200 focus:outline-none focus:border-indigo-500"
                          />
                          <input
                            type="text"
                            value={item.headline}
                            onChange={(e) => handleUpdateMascotField(mascotCategoryTab, idx, 'headline', e.target.value)}
                            placeholder="Slogan / Speech bubble"
                            className="w-full px-2.5 py-1.5 rounded-lg bg-[#0d1321] border border-white/10 text-xs text-white focus:outline-none focus:border-indigo-500"
                          />
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={item.alt}
                              onChange={(e) => handleUpdateMascotField(mascotCategoryTab, idx, 'alt', e.target.value)}
                              placeholder="Label"
                              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#0d1321] border border-white/10 text-xs text-gray-300 focus:outline-none focus:border-indigo-500"
                            />
                            <button
                              type="button"
                              onClick={() => handleDeleteMascot(mascotCategoryTab, idx)}
                              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/20 transition-all shrink-0"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Tap Cheer Quotes Editor */}
                <div className="bg-[#0d1321] border border-white/10 rounded-2xl p-5 flex flex-col gap-3 mt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-white">Tap Cheer &amp; Completion Quotes ({mascotsConfig.cheer_quotes?.length || 0})</h4>
                      <p className="text-xs text-gray-400">Random quotes shown when tapping the Mascot or completing a study session.</p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newCheerQuote}
                      onChange={(e) => setNewCheerQuote(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddCheerQuote(); } }}
                      placeholder="Add a cheerful quote (e.g. Keep it up! You're on fire! 🔥)"
                      className="flex-1 px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={handleAddCheerQuote}
                      className="px-4 py-2 rounded-xl font-bold text-xs bg-emerald-600 hover:bg-emerald-500 text-white transition-all"
                    >
                      + Add Quote
                    </button>
                  </div>
                  <div className="flex flex-col gap-2">
                    {(mascotsConfig.cheer_quotes || []).map((q, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={q}
                          onChange={(e) => handleUpdateCheerQuote(idx, e.target.value)}
                          className="flex-1 px-3 py-2 rounded-lg bg-white/[0.03] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                        />
                        <button
                          type="button"
                          onClick={() => handleDeleteCheerQuote(idx)}
                          className="px-3 py-2 rounded-lg text-xs font-bold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/20 transition-all"
                        >
                          Delete
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Tab: Dashboard & Discover Config */}
            {activeTab === 'dashboard' && (
              <div className="flex flex-col gap-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-2xl font-bold mb-1">Dashboard &amp; Discover Control</h3>
                    <p className="text-gray-400 text-sm">
                      Configure the global announcement banner, pin featured decks in Discover, and tune study time estimation constants.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResetDashboardConfig}
                      disabled={isSavingDashConfig}
                      className="px-4 py-2 rounded-xl font-bold text-xs bg-white/5 hover:bg-white/10 text-gray-300 border border-white/10 transition-all disabled:opacity-50"
                    >
                      Reset Defaults
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveDashboardConfig}
                      disabled={isSavingDashConfig}
                      className="px-5 py-2 rounded-xl font-bold text-xs bg-[#6366f1] hover:bg-indigo-500 text-white shadow-lg shadow-indigo-500/20 transition-all active:scale-95 disabled:opacity-50"
                    >
                      {isSavingDashConfig ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </div>

                {isLoadingDashConfig ? (
                  <div className="text-sm text-gray-400 py-8 text-center">Loading dashboard settings...</div>
                ) : (
                  <div className="flex flex-col gap-6">
                    {/* 1. Global Announcement Banner */}
                    <div className="bg-[#0d1321] border border-white/10 rounded-2xl p-5 flex flex-col gap-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-base font-bold text-white">📢 Global Announcement Banner</h4>
                          <p className="text-xs text-gray-400">Display a dismissible announcement strip at the top of the Dashboard.</p>
                        </div>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={dashboardConfig.announcement.enabled}
                            onChange={(e) => setDashboardConfig((prev) => ({
                              ...prev,
                              announcement: { ...prev.announcement, enabled: e.target.checked }
                            }))}
                            className="w-5 h-5 accent-indigo-500 rounded"
                          />
                          <span className="text-xs font-bold text-slate-200">Enabled</span>
                        </label>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="md:col-span-2">
                          <label className="block text-[11px] font-bold text-gray-400 mb-1">Banner Title</label>
                          <input
                            type="text"
                            value={dashboardConfig.announcement.title}
                            onChange={(e) => setDashboardConfig((prev) => ({
                              ...prev,
                              announcement: { ...prev.announcement, title: e.target.value }
                            }))}
                            placeholder="e.g. New JLPT N2 Grammar Deck Released!"
                            className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-gray-400 mb-1">Color Tone</label>
                          <select
                            value={dashboardConfig.announcement.tone}
                            onChange={(e) => setDashboardConfig((prev) => ({
                              ...prev,
                              announcement: { ...prev.announcement, tone: e.target.value as DashboardAnnouncement['tone'] }
                            }))}
                            className="w-full px-3 py-2 rounded-xl bg-[#131b2e] border border-white/10 text-sm text-white focus:outline-none focus:border-indigo-500"
                          >
                            <option value="indigo">Indigo (Info)</option>
                            <option value="emerald">Emerald (Success / Release)</option>
                            <option value="amber">Amber (Notice / Event)</option>
                            <option value="rose">Rose (Urgent / Maintenance)</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-gray-400 mb-1">Message</label>
                        <input
                          type="text"
                          value={dashboardConfig.announcement.message}
                          onChange={(e) => setDashboardConfig((prev) => ({
                            ...prev,
                            announcement: { ...prev.announcement, message: e.target.value }
                          }))}
                          placeholder="Short announcement details shown to learners..."
                          className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-gray-400 mb-1">Button Label (optional)</label>
                          <input
                            type="text"
                            value={dashboardConfig.announcement.cta_label}
                            onChange={(e) => setDashboardConfig((prev) => ({
                              ...prev,
                              announcement: { ...prev.announcement, cta_label: e.target.value }
                            }))}
                            placeholder="e.g. Open Discover"
                            className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-gray-400 mb-1">Button Link / Route (optional)</label>
                          <input
                            type="text"
                            value={dashboardConfig.announcement.cta_url}
                            onChange={(e) => setDashboardConfig((prev) => ({
                              ...prev,
                              announcement: { ...prev.announcement, cta_url: e.target.value }
                            }))}
                            placeholder="e.g. /decks?tab=discover or https://..."
                            className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 2. Study Estimation Constants */}
                    <div className="bg-[#0d1321] border border-white/10 rounded-2xl p-5 flex flex-col gap-4">
                      <div>
                        <h4 className="text-base font-bold text-white">⏱️ Study Estimation Constants</h4>
                        <p className="text-xs text-gray-400">Tune how the Dashboard estimates session duration from due cards.</p>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-[11px] font-bold text-gray-400 mb-1">Minutes per Due Card (default: 0.12)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.02"
                            max="5"
                            value={dashboardConfig.minutes_per_due_card}
                            onChange={(e) => setDashboardConfig((prev) => ({
                              ...prev,
                              minutes_per_due_card: parseFloat(e.target.value) || 0.12
                            }))}
                            className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-gray-400 mb-1">Minimum Estimated Minutes (default: 2)</label>
                          <input
                            type="number"
                            step="1"
                            min="1"
                            max="60"
                            value={dashboardConfig.min_estimated_minutes}
                            onChange={(e) => setDashboardConfig((prev) => ({
                              ...prev,
                              min_estimated_minutes: parseInt(e.target.value, 10) || 2
                            }))}
                            className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 3. Featured / Recommended Decks in Discover */}
                    <div className="bg-[#0d1321] border border-white/10 rounded-2xl p-5 flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-base font-bold text-white">⭐ Featured Decks in Discover ({dashboardConfig.featured_deck_ids.length} pinned)</h4>
                          <p className="text-xs text-gray-400">Pinned decks are prioritized at the top of Discover with a Featured badge.</p>
                        </div>
                        <input
                          type="text"
                          value={featuredDeckSearch}
                          onChange={(e) => setFeaturedDeckSearch(e.target.value)}
                          placeholder="Search decks..."
                          className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs text-white placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
                        {adminDecks
                          .filter((d) => !featuredDeckSearch.trim() || String(d.title || '').toLowerCase().includes(featuredDeckSearch.toLowerCase()))
                          .map((d) => {
                            const did = Number(d.id);
                            const isPinned = dashboardConfig.featured_deck_ids.includes(did);
                            return (
                              <button
                                key={did}
                                type="button"
                                onClick={() => toggleFeaturedDeck(did)}
                                className={`p-3 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                                  isPinned
                                    ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                                    : 'bg-white/[0.02] border-white/10 text-gray-300 hover:bg-white/[0.05]'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-bold truncate">{d.title}</div>
                                  <div className="text-[10px] text-gray-400">ID #{did} · {d.questions_count || d.total_cards || 0} cards</div>
                                </div>
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                                  isPinned ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-gray-400'
                                }`}>
                                  {isPinned ? '★ Featured' : 'Pin'}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
