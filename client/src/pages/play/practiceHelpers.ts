import { getCardLifecycleState } from '@/utils/cardLifecycle'

export const getBaseMode = (mode: string | undefined): string => {
  if (!mode) return 'mcq';
  if (mode === 'roadmap_test') return 'mcq';
  if (mode.startsWith('roadmap_')) {
    return mode.replace('roadmap_', '');
  }
  if (mode === 'listening-mcq') return 'listening_mcq';
  if (mode === 'listening-typing') return 'listening_typing';
  return mode;
};

type ModeSettingsRecord = Record<string, unknown>
export type PracticeModeSettingsMap = Record<string, {
  active_pairs: { q: string; a: string | string[]; audio_col?: string; desc?: string; description?: string; name?: string }[]
  num_choices?: number
}>
const asModeSettings = (v: unknown): ModeSettingsRecord =>
  (v && typeof v === 'object') ? v as ModeSettingsRecord : {}
const hasActivePairs = (v: unknown): boolean => {
  const pairs = (v as { active_pairs?: unknown } | null)?.active_pairs
  return Array.isArray(pairs) && pairs.length > 0
}

export const mergeModeSettings = (creatorSettings: unknown, userSettings: unknown): PracticeModeSettingsMap => {
  const c = asModeSettings(creatorSettings);
  const u = asModeSettings(userSettings);
  const merged: ModeSettingsRecord = { ...c, ...u };
  const modes = ['mcq', 'typing', 'listening', 'listening_mcq', 'listening_typing', 'roadmap_test'];
  for (const m of modes) {
    if (hasActivePairs(u[m])) {
      merged[m] = u[m];
    } else if (hasActivePairs(c[m])) {
      merged[m] = c[m];
    }
  }
  return merged as unknown as PracticeModeSettingsMap;
};

export const formatHeaderTime = (seconds: number) => {
  if (seconds < 60) return `${seconds}s`
  const mins = Math.floor(seconds / 60)
  const hours = Math.floor(mins / 60)
  if (hours > 0) {
    return `${hours}h ${mins % 60}m`
  }
  return `${mins}m`
}

export const getVal = (item: any, key: string): string => {
  if (!item) return "";
  const keyStr = String(key || "").trim();
  if (!keyStr) return "";

  const keyLower = keyStr.toLowerCase();

  // 1. Direct property match on item (e.g. item.front, item.back, item.content, item.explanation)
  if (item[keyStr] !== undefined && item[keyStr] !== null && String(item[keyStr]).trim()) {
    return String(item[keyStr]).trim();
  }

  // 2. Exact, case-insensitive, or semantic match in item.others FIRST!
  // This ensures custom column values (like item.others["nghĩa tiếng việt"] = "Phát hiện bất ngờ") take top priority!
  if (item.others && typeof item.others === 'object') {
    if (item.others[keyStr] !== undefined && item.others[keyStr] !== null && String(item.others[keyStr]).trim()) {
      return String(item.others[keyStr]).trim();
    }
    for (const [k, v] of Object.entries(item.others)) {
      if (k.toLowerCase() === keyLower && v !== undefined && v !== null && String(v).trim()) {
        return String(v).trim();
      }
    }

    // 2b. Semantic match for meaning columns (e.g. key is "nghĩa" / "meaning", matching "nghĩa tiếng việt", "định nghĩa", "ý nghĩa")
    if (keyLower === 'nghĩa' || keyLower.includes('nghĩa') || keyLower.includes('mean')) {
      for (const [k, v] of Object.entries(item.others)) {
        const kLower = k.toLowerCase();
        if ((kLower.includes('nghĩa') || kLower.includes('mean')) && v !== undefined && v !== null && String(v).trim()) {
          return String(v).trim();
        }
      }
    }

    // 2c. Semantic match for IPA / pronunciation columns (e.g. key is "ipa" / "phiên âm", matching "phiên âm ipa", "cách đọc")
    if (keyLower.includes('ipa') || keyLower.includes('phiên âm') || keyLower.includes('phát âm')) {
      for (const [k, v] of Object.entries(item.others)) {
        const kLower = k.toLowerCase();
        if ((kLower.includes('ipa') || kLower.includes('phiên âm') || kLower.includes('phát âm')) && v !== undefined && v !== null && String(v).trim()) {
          return String(v).trim();
        }
      }
    }

    // 2d. Semantic match for part of speech columns (e.g. key is "loại từ" / "pos", matching "loại từ")
    if (keyLower.includes('loại từ') || keyLower.includes('pos')) {
      for (const [k, v] of Object.entries(item.others)) {
        const kLower = k.toLowerCase();
        if ((kLower.includes('loại từ') || kLower.includes('pos')) && v !== undefined && v !== null && String(v).trim()) {
          return String(v).trim();
        }
      }
    }
  }

  // 3. Standard alias mapping: front / content / kanji
  if (keyLower === 'front' || keyLower === 'content' || keyLower.includes('kanji') || keyLower.includes('gốc') || keyLower.includes('từ')) {
    const val = item.content || item.front || (item.others && (item.others.front || item.others.content || item.others.kanji || item.others.Kanji || item.others['từ vựng']));
    if (val) return String(val).trim();
  }

  // 4. IPA / Pronunciation mapping: phiên âm / ipa / phát âm
  if (keyLower.includes('ipa') || keyLower.includes('phiên âm') || keyLower.includes('phát âm') || keyLower.includes('pronun')) {
    const exp = String(item.explanation || item.back || '');
    const ipaMatch = exp.match(/🗣️\s*([^\n💡🌱📢📌🏷️📝]+)/);
    if (ipaMatch && ipaMatch[1].trim()) {
      return ipaMatch[1].trim();
    }
  }

  // 5. Part of speech mapping: loại từ / pos
  if (keyLower.includes('loại từ') || keyLower.includes('pos') || keyLower === 'type') {
    const exp = String(item.explanation || item.back || '');
    const posMatch = exp.match(/\((n|v|adj|adv|phrase|n phrase|v phrase|idiom|prep|pron|conj|interj)[^)]*\)/i);
    if (posMatch && posMatch[0].trim()) {
      return posMatch[0].trim();
    }
  }

  // 6. Standard alias mapping: back / explanation / nghĩa / meaning / definition
  if (keyLower === 'back' || keyLower === 'explanation' || keyLower.includes('nghĩa') || keyLower.includes('mean') || keyLower === 'definition') {
    let val = "";
    if (item.options && item.options.length > 0) {
      const correctOpt = item.options.find((o: any) => o.is_correct);
      if (correctOpt) val = correctOpt.content;
    }
    if (!val) val = item.explanation || item.back || (item.others && (item.others.back || item.others.explanation || item.others.nghĩa || item.others.Nghĩa));

    // Smart extraction if key requested was specifically 'nghĩa' or 'meaning' but fallback was whole composite explanation
    if (val && (keyLower.includes('nghĩa') || keyLower.includes('mean') || keyLower === 'definition')) {
      const strVal = String(val);
      // Priority 1: Label icon 🏷️ (frequent in Japanese / Anki cards, e.g. "🏷️ Hỗn loạn")
      const tagMatch = strVal.match(/🏷️\s*([^\n🌱💡📢📌📝🗣️]+)/);
      if (tagMatch && tagMatch[1].trim()) {
        const res = tagMatch[1].replace(/[*_#`]/g, '').trim();
        if (res && !/^(ý nghĩa|nghĩa|meaning|định nghĩa)[:\s]*$/i.test(res)) {
          return res;
        }
      }
      // Priority 2: Idea/Meaning icon 💡 (frequent in English / IELTS cards, e.g. "💡 Phát hiện bất ngờ")
      const bulbMatch = strVal.match(/💡\s*([^\n🌱📢📌📝🗣️🏷️]+)/);
      if (bulbMatch && bulbMatch[1].trim()) {
        const res = bulbMatch[1].replace(/[*_#`]/g, '').trim();
        if (res && !/^(ý nghĩa|nghĩa|meaning|định nghĩa)[:\s]*$/i.test(res)) {
          return res;
        }
      }
      // Priority 3: Target/Book icons 🎯, 📖 (often has header on line 1 e.g. "🎯 **Ý NGHĨA:**\n**Trong phạm vi...**")
      const targetSectionMatch = strVal.match(/(?:🎯|📖)\s*(?:\*\*)?(?:Ý\s*NGHĨA|Ý\s*nghĩa|Nghĩa|Meaning|Định\s*nghĩa)?(?:\*\*)?[:\s]*\n+([^\n🌱📢📌📝🗣️🏷️💡]+)/i);
      if (targetSectionMatch && targetSectionMatch[1].trim()) {
        const cleanText = targetSectionMatch[1].replace(/[*_#`]/g, '').trim();
        if (cleanText && !/^(ý nghĩa|nghĩa|meaning|định nghĩa)[:\s]*$/i.test(cleanText)) {
          return cleanText;
        }
      }
      const otherTagMatch = strVal.match(/(?:🎯|📖)\s*([^\n🌱📢📌📝🗣️🏷️💡]+)/);
      if (otherTagMatch && otherTagMatch[1].trim()) {
        const cleanText = otherTagMatch[1].replace(/[*_#`]/g, '').trim();
        if (cleanText && !/^(ý nghĩa|nghĩa|meaning|định nghĩa)[:\s]*$/i.test(cleanText)) {
          return cleanText;
        }
      }
    }

    if (val) return String(val).trim();
  }

  return "";
};

export const getOppositeTextFromCard = (card: any, displayedText: string, qKey?: string, aKey?: string): string => {
  if (!card) return displayedText;

  const targetNorm = String(displayedText || "").trim().toLowerCase();
  const candidates: string[] = [];

  const addCandidate = (val: any) => {
    if (val !== undefined && val !== null) {
      const s = String(val).trim();
      if (s && s.toLowerCase() !== targetNorm && !candidates.includes(s)) {
        candidates.push(s);
      }
    }
  };

  // 1. Try specified column keys (qKey / aKey)
  if (qKey) addCandidate(getVal(card, qKey));
  if (aKey) addCandidate(getVal(card, aKey));

  // 2. Try explicit custom fields in others (nghĩa, kanji, từ vựng, back, front, meaning)
  if (card.others && typeof card.others === 'object') {
    addCandidate(card.others['nghĩa'] || card.others['Nghĩa'] || card.others['NGHĨA']);
    addCandidate(card.others['từ vựng'] || card.others['kanji'] || card.others['Kanji'] || card.others['front']);
    addCandidate(card.others['cách đọc'] || card.others['hán việt']);
    for (const [k, v] of Object.entries(card.others)) {
      if (typeof v === 'string' && k !== 'id' && k !== 'image' && k !== 'audio' && k !== 'front_audio_url' && k !== 'back_audio_url') {
        addCandidate(v);
      }
    }
  }

  // 3. Main content / explanation / front / back
  addCandidate(card.content);
  addCandidate(card.front);
  addCandidate(card.explanation);
  addCandidate(card.back);

  if (card.options && Array.isArray(card.options)) {
    for (const opt of card.options) {
      if (opt && opt.content) addCandidate(opt.content);
    }
  }

  return candidates.length > 0 ? candidates[0] : displayedText;
};

export const getCardBoxId = (item: any) => {
  if (item.is_ignored) return 'ignored';
  if (item.is_starred) return 'starred';
  return getCardLifecycleState(item);
};

export const getButtonClass = (btnIdx: number, hasRated: boolean, selectedOption: number | null | undefined) => {
  const isSelected = hasRated && selectedOption === btnIdx;
  const isAnySelected = hasRated && selectedOption !== null && selectedOption !== undefined;

  // Base classes for all buttons
  let classes = "group px-1.5 py-3 sm:px-2 md:px-4 md:py-4 rounded-2xl sm:rounded-3xl border shadow-sm active:scale-[0.97] transition-all flex flex-col items-center justify-center gap-1 flex-1 ";

  if (isSelected) {
    // Active style
    switch (btnIdx) {
      case 0:
        classes += "bg-rose-500 text-white border-rose-600 shadow-lg shadow-rose-200 scale-[1.03] z-10";
        break;
      case 1:
        classes += "bg-amber-500 text-white border-amber-600 shadow-lg shadow-amber-200 scale-[1.03] z-10";
        break;
      case 2:
        classes += "bg-indigo-500 text-white border-indigo-600 shadow-lg shadow-indigo-200 scale-[1.03] z-10 ring-2 ring-indigo-500/20";
        break;
      case 3:
        classes += "bg-emerald-500 text-white border-emerald-600 shadow-lg shadow-emerald-200 scale-[1.03] z-10";
        break;
    }
  } else {
    // Inactive or default styles
    if (isAnySelected) {
      classes += "opacity-60 ";
    }
    switch (btnIdx) {
      case 0:
        classes += "border-rose-100 bg-rose-50/50 hover:bg-rose-50 hover:border-rose-400 text-rose-500";
        break;
      case 1:
        classes += "border-amber-100 bg-amber-50/50 hover:bg-amber-50 hover:border-amber-400 text-amber-500";
        break;
      case 2:
        classes += "border-indigo-100 bg-indigo-50/50 hover:bg-indigo-50 hover:border-indigo-400 text-indigo-500 ring-2 ring-indigo-500/20";
        break;
      case 3:
        classes += "border-emerald-100 bg-emerald-50/50 hover:bg-emerald-50 hover:border-emerald-400 text-emerald-500";
        break;
    }
  }
  return classes;
}
