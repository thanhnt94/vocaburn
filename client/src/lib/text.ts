import { sanitizeHtml } from '@/lib/sanitize';

const MAX_BBCODE_CACHE = 1000;
const bbcodeCache = new Map<string, string>();
let globalDefaultTags: Record<string, string> = {};

export const setGlobalDefaultTags = (tags?: Record<string, string> | null) => {
  globalDefaultTags = tags && typeof tags === 'object' ? { ...tags } : {};
  bbcodeCache.clear();
};

export const getGlobalDefaultTags = (): Record<string, string> => globalDefaultTags;

const BOX_STYLES: Record<string, string> = {
  indigo: 'background: #eef2ff; border: 1px solid #c7d2fe; color: #312e81;',
  amber: 'background: #fffbeb; border: 1px solid #fde68a; color: #92400e;',
  rose: 'background: #fff1f2; border: 1px solid #fecdd3; color: #9f1239;',
  emerald: 'background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46;',
  teal: 'background: #f0fdfa; border: 1px solid #99f6e4; color: #115e59;',
  violet: 'background: #f5f3ff; border: 1px solid #ddd6fe; color: #5b21b6;',
  sky: 'background: #f0f9ff; border: 1px solid #bae6fd; color: #075985;',
  slate: 'background: #f8fafc; border: 1px solid #e2e8f0; color: #1e293b;',
};

const PILL_STYLES: Record<string, string> = {
  indigo: 'background: #e0e7ff; color: #3730a3; border: 1px solid #c7d2fe;',
  amber: 'background: #fef3c7; color: #92400e; border: 1px solid #fde68a;',
  rose: 'background: #ffe4e6; color: #9f1239; border: 1px solid #fecdd3;',
  emerald: 'background: #d1fae5; color: #065f46; border: 1px solid #a7f3d0;',
  sky: 'background: #e0f2fe; color: #075985; border: 1px solid #bae6fd;',
  slate: 'background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1;',
};

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const expandCustomTags = (input: string, customTags?: Record<string, string>): string => {
  if (!customTags || typeof customTags !== 'object') return input;
  const entries = Object.entries(customTags).filter(([k, v]) => k && typeof v === 'string');
  if (entries.length === 0) return input;

  let out = input;
  // Support up to 3 passes for nested custom tags
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const [tagName, tpl] of entries) {
      const safeTag = escapeRegex(tagName.trim());
      const re = new RegExp(`\\[${safeTag}\\]([\\s\\S]*?)\\[\\/${safeTag}\\]`, 'gi');
      if (re.test(out)) {
        changed = true;
        out = out.replace(re, (_, inner: string) => {
          let rendered = tpl.replace(/\$1|\{\{content\}\}/g, inner);
          if (rendered.includes('{{1}}') || rendered.includes('{{2}}')) {
            const parts = inner.split('|').map((p) => p.trim());
            rendered = rendered.replace(/\{\{(\d+)\}\}/g, (__, idxStr: string) => {
              const idx = parseInt(idxStr, 10) - 1;
              return parts[idx] ?? '';
            });
          }
          return rendered;
        });
      }
    }
    if (!changed) break;
  }
  return out;
};

export const parseBBCodeToHtml = (text: string, customTags?: Record<string, string>): string => {
  if (!text) return '';
  if (typeof text !== 'string') return String(text);

  const mergedTags: Record<string, string> = {
    ...globalDefaultTags,
    ...(customTags && typeof customTags === 'object' ? customTags : {}),
  };
  const hasCustom = Object.keys(mergedTags).length > 0;
  const cacheKey = hasCustom ? `${JSON.stringify(mergedTags)}::${text}` : text;
  const cached = bbcodeCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let html = expandCustomTags(text, mergedTags);

  // Built-in layout & semantic BBCodes
  html = html.replace(
    /\[row\]([\s\S]*?)\[\/row\]/gi,
    '<div style="display: flex; flex-wrap: wrap; align-items: stretch; justify-content: center; gap: 10px; width: 100%;">$1</div>'
  );
  html = html.replace(/\[box=([a-zA-Z0-9_-]+)\]([\s\S]*?)\[\/box\]/gi, (_, color: string, inner: string) => {
    const sty = BOX_STYLES[color.toLowerCase()] || BOX_STYLES.slate;
    return `<div style="${sty} border-radius: 12px; padding: 10px 14px; margin-bottom: 12px; font-size: 13.5px; line-height: 1.55;">${inner}</div>`;
  });
  html = html.replace(/\[pill=([a-zA-Z0-9_-]+)\]([\s\S]*?)\[\/pill\]/gi, (_, color: string, inner: string) => {
    const sty = PILL_STYLES[color.toLowerCase()] || PILL_STYLES.slate;
    return `<span style="${sty} display: inline-block; padding: 2px 9px; border-radius: 9999px; font-weight: 800; font-size: 12px; line-height: 1.4;">${inner}</span>`;
  });
  html = html.replace(/\[ex\]([\s\S]*?)\[\/ex\]/gi, (_, inner: string) => {
    const [jp, vi] = inner.split('|');
    return (
      '<div style="background: #ffffff; border-left: 4px solid #4f46e5; border: 1px solid #e2e8f0; border-left-width: 4px; border-left-color: #4f46e5; border-radius: 0 12px 12px 0; padding: 12px 15px;">' +
      `<div style="font-size: 16px; font-weight: 700; color: #0f172a; line-height: 1.65;">${(jp || '').trim()}</div>` +
      (vi ? `<div style="font-size: 13.5px; color: #64748b; font-style: italic; margin-top: 6px; line-height: 1.5;">${vi.trim()}</div>` : '') +
      '</div>'
    );
  });

  // Convert Markdown bold/italic to HTML tags first to avoid parser confusion with raw HTML <ruby>
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');

  html = html.replace(/\[b\]/gi, '<strong>');
  html = html.replace(/\[\/b\]/gi, '</strong>');
  html = html.replace(/\[i\]/gi, '<em>');
  html = html.replace(/\[\/i\]/gi, '</em>');
  html = html.replace(/\[u\]/gi, '<u>');
  html = html.replace(/\[\/u\]/gi, '</u>');
  html = html.replace(/\[s\]/gi, '<del>');
  html = html.replace(/\[\/s\]/gi, '</del>');
  html = html.replace(/\[color=([^\]]+)\]/gi, (_, color) => `<span style="color: ${color}">`);
  html = html.replace(/\[\/color\]/gi, '</span>');
  html = html.replace(/\[size=([^\]]+)\]/gi, (_, size) => `<span style="font-size: ${size}">`);
  html = html.replace(/\[\/size\]/gi, '</span>');
  // Tag badges: [tag]Text[/tag] or <tag>Text</tag> -> Formula pill style badge
  html = html.replace(/\[tag\](.*?)\[\/tag\]/gi, '<span style="background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; padding: 2px 8px; border-radius: 6px; font-weight: 700; font-size: 13.5px; display: inline-block;">$1</span>');
  html = html.replace(/<tag>(.*?)<\/tag>/gi, '<span style="background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; padding: 2px 8px; border-radius: 6px; font-weight: 700; font-size: 13.5px; display: inline-block;">$1</span>');
  // Furigana (Anki-style: Kanji[Furigana] -> <ruby>Kanji<rt>Furigana</rt></ruby>)
  html = html.replace(/([\u4e00-\u9fff\u3400-\u4dbf\u3005][\u4e00-\u9fff\u3400-\u4dbf\u3005\u3040-\u309f\u30a0-\u30ff]*)\[([^\]]+)\]/g, '<ruby>$1<rt>$2</rt></ruby>');
  
  html = sanitizeHtml(html);

  if (bbcodeCache.size >= MAX_BBCODE_CACHE) {
    const firstKey = bbcodeCache.keys().next().value;
    if (firstKey !== undefined) {
      bbcodeCache.delete(firstKey);
    }
  }
  bbcodeCache.set(cacheKey, html);
  return html;
};

export const getCardFieldValue = (card: any, colName: string): string => {
  if (!card || !colName) return '';
  const cleanCol = colName.trim();
  const norm = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, '_');

  if (cleanCol === 'front' || cleanCol === 'content') {
    return String(card.content || card.front || '');
  }
  if (cleanCol === 'back' || cleanCol === 'explanation') {
    return String(card.explanation || card.back || '');
  }
  if (card[cleanCol] !== undefined && card[cleanCol] !== null && String(card[cleanCol]).trim() !== '') {
    return String(card[cleanCol]);
  }

  let othersObj = card.others;
  if (typeof othersObj === 'string') {
    try {
      othersObj = JSON.parse(othersObj);
    } catch {
      othersObj = null;
    }
  }
  if (othersObj && typeof othersObj === 'object') {
    if (othersObj[cleanCol] !== undefined && othersObj[cleanCol] !== null) {
      return String(othersObj[cleanCol]);
    }
    const target = norm(cleanCol);
    for (const [k, v] of Object.entries(othersObj)) {
      if (norm(k) === target && v !== undefined && v !== null) {
        return String(v);
      }
    }
  }
  return '';
};

const toBool = (v: unknown): boolean => {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = String(v ?? '').trim().toUpperCase();
  return s !== '' && s !== 'FALSE' && s !== '0';
};

const toStr = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
};

/**
 * Evaluates an Excel-style formula (starting with '=') against a card's fields.
 * Supports {{col}} placeholders, string literals ("..."), &, =, <>, <, >, <=, >=,
 * and functions: IF, AND, OR, NOT, ISBLANK, SUBSTITUTE, TEXTJOIN, CONCAT, CHAR, TRIM, UPPER, LOWER, LEN.
 */
export const evalExcelFormula = (formula: string, card: any): string => {
  const src = formula.trim().replace(/^=+/, '');
  let pos = 0;

  const skipWs = () => {
    while (pos < src.length && /\s/.test(src[pos])) pos++;
  };

  const parseComparison = (): unknown => {
    let left = parseConcat();
    while (true) {
      skipWs();
      let op = '';
      if (src.startsWith('<>', pos) || src.startsWith('<=', pos) || src.startsWith('>=', pos)) {
        op = src.slice(pos, pos + 2);
        pos += 2;
      } else if (src[pos] === '=' || src[pos] === '<' || src[pos] === '>') {
        op = src[pos];
        pos += 1;
      } else {
        break;
      }
      const right = parseConcat();
      const ls = toStr(left);
      const rs = toStr(right);
      const ln = Number(ls);
      const rn = Number(rs);
      const bothNum = ls !== '' && rs !== '' && !Number.isNaN(ln) && !Number.isNaN(rn);
      if (op === '=') left = bothNum ? ln === rn : ls === rs;
      else if (op === '<>') left = bothNum ? ln !== rn : ls !== rs;
      else if (op === '<') left = bothNum ? ln < rn : ls < rs;
      else if (op === '>') left = bothNum ? ln > rn : ls > rs;
      else if (op === '<=') left = bothNum ? ln <= rn : ls <= rs;
      else if (op === '>=') left = bothNum ? ln >= rn : ls >= rs;
    }
    return left;
  };

  const parseConcat = (): unknown => {
    let left = parsePrimary();
    while (true) {
      skipWs();
      if (src[pos] === '&') {
        pos++;
        const right = parsePrimary();
        left = toStr(left) + toStr(right);
      } else {
        break;
      }
    }
    return left;
  };

  const parsePrimary = (): unknown => {
    skipWs();
    if (pos >= src.length) return '';

    if (src[pos] === '(') {
      pos++;
      const val = parseComparison();
      skipWs();
      if (src[pos] === ')') pos++;
      return val;
    }

    if (src[pos] === '"') {
      pos++;
      let out = '';
      while (pos < src.length) {
        if (src[pos] === '"') {
          if (src[pos + 1] === '"') {
            out += '"';
            pos += 2;
          } else {
            pos++;
            break;
          }
        } else {
          out += src[pos++];
        }
      }
      return out;
    }

    if (src.startsWith('{{', pos)) {
      const end = src.indexOf('}}', pos + 2);
      if (end !== -1) {
        const colName = src.slice(pos + 2, end).trim();
        pos = end + 2;
        return getCardFieldValue(card, colName);
      }
    }

    if (/[0-9]/.test(src[pos]) || (src[pos] === '-' && /[0-9]/.test(src[pos + 1] || ''))) {
      const start = pos;
      if (src[pos] === '-') pos++;
      while (pos < src.length && /[0-9.]/.test(src[pos])) pos++;
      return Number(src.slice(start, pos));
    }

    const start = pos;
    while (pos < src.length && /[A-Za-z0-9_.]/.test(src[pos])) pos++;
    const ident = src.slice(start, pos);
    if (!ident) {
      pos++;
      return '';
    }

    skipWs();
    if (src[pos] === '(') {
      pos++;
      const args: unknown[] = [];
      skipWs();
      if (src[pos] !== ')') {
        while (pos < src.length) {
          args.push(parseComparison());
          skipWs();
          if (src[pos] === ',' || src[pos] === ';') {
            pos++;
          } else {
            break;
          }
        }
      }
      if (src[pos] === ')') pos++;
      return callExcelFn(ident.toUpperCase(), args);
    }

    const upper = ident.toUpperCase();
    if (upper === 'TRUE') return true;
    if (upper === 'FALSE') return false;
    return getCardFieldValue(card, ident);
  };

  const callExcelFn = (name: string, args: unknown[]): unknown => {
    switch (name) {
      case 'IF':
        return toBool(args[0]) ? (args[1] ?? '') : (args[2] ?? '');
      case 'AND':
        return args.every(toBool);
      case 'OR':
        return args.some(toBool);
      case 'NOT':
        return !toBool(args[0]);
      case 'ISBLANK':
      case 'ISEMPTY':
        return toStr(args[0]).trim() === '';
      case 'CHAR':
        return String.fromCharCode(Number(args[0]) || 0);
      case 'TRIM':
        return toStr(args[0]).trim();
      case 'UPPER':
        return toStr(args[0]).toUpperCase();
      case 'LOWER':
        return toStr(args[0]).toLowerCase();
      case 'LEN':
        return toStr(args[0]).length;
      case 'SUBSTITUTE': {
        const text = toStr(args[0]);
        const oldText = toStr(args[1]);
        const newText = toStr(args[2]);
        if (!oldText) return text;
        if (args[3] !== undefined && Number(args[3]) > 0) {
          const nth = Number(args[3]);
          let count = 0;
          let idx = 0;
          while (true) {
            const found = text.indexOf(oldText, idx);
            if (found === -1) break;
            count++;
            if (count === nth) {
              return text.slice(0, found) + newText + text.slice(found + oldText.length);
            }
            idx = found + oldText.length;
          }
          return text;
        }
        return text.split(oldText).join(newText);
      }
      case 'TEXTJOIN': {
        const delim = toStr(args[0]);
        const ignoreEmpty = toBool(args[1]);
        const items = args.slice(2).map(toStr);
        const filtered = ignoreEmpty ? items.filter((s) => s !== '') : items;
        return filtered.join(delim);
      }
      case 'CONCAT':
      case 'CONCATENATE':
        return args.map(toStr).join('');
      default:
        return '';
    }
  };

  try {
    return toStr(parseComparison());
  } catch {
    return '';
  }
};

export const resolveCardTemplate = (
  template: string,
  card: any,
  customTags?: Record<string, string>
): string => {
  if (!template || !card) return '';
  if (template.trim().startsWith('=')) {
    return parseBBCodeToHtml(evalExcelFormula(template, card), customTags);
  }
  let rendered = template;

  // Conditional blocks {{#col}}...{{/col}} (supports nested up to 2 passes)
  for (let pass = 0; pass < 2; pass++) {
    const condRe = /\{\{#([^}]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g;
    if (!condRe.test(rendered)) break;
    rendered = rendered.replace(condRe, (_, colName: string, inner: string) => {
      const val = getCardFieldValue(card, colName).trim();
      return val ? inner : '';
    });
  }

  // Value placeholders {{col}}
  rendered = rendered.replace(/\{\{([^#/}][^}]*)\}\}/g, (_, colName: string) => {
    return getCardFieldValue(card, colName);
  });

  return parseBBCodeToHtml(rendered, customTags);
};

/**
 * Resolves any card field, dynamically evaluating its formula if it is a formula column.
 */
export const resolveCardField = (
  card: any,
  colName: string,
  practiceSettings?: Record<string, any> | null
): string => {
  if (!card || !colName) return '';
  const ps = practiceSettings || {};
  const customTags = ps.custom_tags;
  const colFormulas = ps.column_formulas && typeof ps.column_formulas === 'object' ? ps.column_formulas : {};
  const formula =
    (colName === 'front' && ps.front_template) ||
    (colName === 'back' && ps.back_template) ||
    colFormulas[colName];

  if (typeof formula === 'string' && formula.trim()) {
    return resolveCardTemplate(formula, card, customTags);
  }
  return parseBBCodeToHtml(getCardFieldValue(card, colName), customTags);
};

export const stripBBCode = (text: string): string => {
  if (!text) return "";
  if (typeof text !== 'string') return String(text);
  return text.replace(/\[\/?[a-zA-Z0-9=#_\-]+\]/g, '');
};

/**
 * Returns front text. Explicit line breaks (<br/>) are defined directly in the data.
 */
export const formatFrontText = (text: string): string => {
  if (!text) return '';
  if (typeof text !== 'string') return String(text);
  return text;
};

export const isJapanese = (text: string): boolean => {
  if (!text) return false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (
      (c >= '\u4e00' && c <= '\u9fff') ||
      (c >= '\u3400' && c <= '\u4dbf') ||
      (c >= '\u3040' && c <= '\u309f') ||
      (c >= '\u30a0' && c <= '\u30ff')
    ) {
      return true;
    }
  }
  return false;
};

export const getJpPattern = (text: string): string => {
  if (!text) return "";
  if (isJapanese(text)) {
    const pattern: string[] = [];
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if ((char >= '\u4e00' && char <= '\u9fff') || (char >= '\u3400' && char <= '\u4dbf')) {
        pattern.push('K');
      } else if (char >= '\u3040' && char <= '\u309f') {
        pattern.push('H');
      } else if (char >= '\u30a0' && char <= '\u30ff') {
        pattern.push('C');
      } else {
        pattern.push('O');
      }
    }
    return pattern.join('');
  } else {
    const words = text.trim().split(/\s+/).filter(Boolean);
    return `W${words.length}`;
  }
};

export const extractTokens = (text: string): Set<string> => {
  if (!text) return new Set();
  const kanji = new Set<string>();
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if ((char >= '\u4e00' && char <= '\u9fff') || (char >= '\u3400' && char <= '\u4dbf')) {
      kanji.add(char);
    }
  }
  if (kanji.size > 0) return kanji;

  const words = text.split(/[\s,.;:/|()]+/).map(w => w.trim().toLowerCase()).filter(w => w.length > 1);
  return new Set(words);
};

export const tokensOverlapHigh = (tokensA: Set<string>, tokensB: Set<string>): boolean => {
  if (tokensA.size === 0 || tokensB.size === 0) return false;
  let sharedCount = 0;
  tokensA.forEach(t => {
    if (tokensB.has(t)) sharedCount++;
  });
  if (sharedCount === 0) return false;
  const smallerSize = Math.min(tokensA.size, tokensB.size);
  return (sharedCount / smallerSize) >= 0.6;
};
