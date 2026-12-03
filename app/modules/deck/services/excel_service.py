from __future__ import annotations
import pandas as pd
from typing import List, Dict, Any, Tuple, Optional, Union, Set
from io import BytesIO
import json
import re
import zipfile
import html
import logging
from app.modules.deck.routes.media_resolver import unresolve_central_url

logger = logging.getLogger(__name__)

# MindStack COLUMN_ALIASES
COLUMN_ALIASES = {
    # Common
    'item_id': {'item_id', 'id', 'id câu hỏi', 'id item'},
    'order_in_container': {'order', 'stt', 'order_in_container', 'thứ tự', 'sắp xếp'},

    # Flashcard
    'front': {'front', 'mặt trước', 'mat truoc', 'term', 'từ vựng', 'tu vung', 'từ', 'text 1', 'question'},
    'back': {'back', 'mặt sau', 'mat sau', 'definition', 'định nghĩa', 'dinh nghia', 'nghĩa', 'nghia', 'answer', 'text 2'},
    'front_img': {'front_img', 'ảnh mặt trước', 'anh mat truoc', 'front image', 'image 1', 'image'},
    'back_img': {'back_img', 'ảnh mặt sau', 'anh mat sau', 'back image', 'image 2'},
    'front_audio_url': {'front_audio_url', 'audio mặt trước', 'audio mat truoc', 'audio 1', 'audio front', 'audio'},
    'back_audio_url': {'back_audio_url', 'audio mặt sau', 'audio mat sau', 'audio 2', 'audio back'},
    'front_audio_content': {'front_audio_content', 'văn bản audio mặt trước', 'front audio content'},
    'back_audio_content': {'back_audio_content', 'văn bản audio mặt sau', 'back audio content'},

    # Quiz
    'question': {'question', 'câu hỏi', 'cau hoi', 'nội dung câu hỏi', 'noidung', 'content', 'text 1', 'q'},
    'correct_answer': {'correct_answer', 'correct answer', 'đáp án đúng', 'dap an dung', 'đáp án', 'dap an', 'answer', 'ans', 'correct', 'key', 'result'},
    'explanation': {'explanation', 'giải thích', 'giai thich', 'lời giải', 'loi giai', 'explain', 'suggest', 'hint', 'gợi ý', 'goi y', 'guidance'},
    'option_a': {'option_a', 'option a', 'lựa chọn a', 'lua chon a', 'a', 'đáp án a', 'dap an a', 'choice a'},
    'option_b': {'option_b', 'option b', 'lựa chọn b', 'lua chon b', 'b', 'đáp án b', 'dap an b', 'choice b'},
    'option_c': {'option_c', 'option c', 'lựa chọn c', 'lua chon c', 'c', 'đáp án c', 'dap an c', 'choice c'},
    'option_d': {'option_d', 'option d', 'lựa chọn d', 'lua chon d', 'd', 'đáp án d', 'dap an d', 'choice d'},
    'pre_question_text': {'pre_question_text', 'pre question', 'đoạn văn trước', 'doan van truoc', 'context', 'bối cảnh'},
    
    # AI
    'ai_explanation': {'ai_explanation', 'ai giải thích', 'ai giai thich'},
    'ai_prompt': {'ai_prompt', 'ai prompt', 'prompt'},

    # Custom Game Modes & Data
    'other_content': {'other_content', 'other content', 'nội dung khác', 'noi dung khac', 'custom_data', 'others', 'other_data'}
}

EXCEL_ERROR_VALUES = {'#ref!', '#value!', '#n/a!', '#n/a', '#div/0!', '#name?', '#num!', '#null!', '#spill!', '#calc!'}

def clean_cell_value(cell_value: Any) -> str:
    """
    Sanitizes raw Excel cell values:
    - Filters out Excel formula calculation error strings (#REF!, #VALUE!, etc.)
    - Removes NaN
    - Converts whole floats (e.g. 1.0) to clean integers ('1')
    - Strips whitespace and carriage return escape artifacts
    """
    if cell_value is None:
        return ""
    if isinstance(cell_value, float) and cell_value.is_integer():
        cell_value = int(cell_value)
    s_val = str(cell_value).strip()
    if not s_val or s_val.lower() in EXCEL_ERROR_VALUES or s_val.lower() == "nan":
        return ""
    s_val = s_val.replace('_x000D_', '').replace('_x000d_', '')
    s_val = s_val.replace('\\r\\n', '\n').replace('\\n', '\n')
    return s_val

def normalize_column_headers(columns: List[str]) -> Dict[str, str]:
    """
    Map raw column names to standardized field names based on aliases.
    Exclusively maps each standard name to at most one raw column.
    """
    mapping = {}
    used_standards = set()
    
    # Pass 1: Case-insensitive Exact Match (Priority)
    for col in columns:
        clean_col = str(col).strip().lower()
        if clean_col in COLUMN_ALIASES and clean_col not in used_standards:
            mapping[col] = clean_col
            used_standards.add(clean_col)
            
    # Pass 2: Alias Match for remaining columns
    for col in columns:
        if col in mapping:
            continue
            
        clean_col = str(col).strip().lower()
        for standard, aliases in COLUMN_ALIASES.items():
            if standard in used_standards:
                continue
            if clean_col in aliases:
                mapping[col] = standard
                used_standards.add(standard)
                break
                
    # Unmapped columns map to lowered original name
    for col in columns:
        if col not in mapping:
            mapping[col] = str(col).strip().lower()
            
    return mapping


def tokenize_formula(formula: str, current_row: int, col_letter_to_name: Dict[str, str]) -> str:
    """
    Converts physical cell references in formula (e.g. A2, B2) to semantic tokens {{col_name}}.
    Safely preserves strings inside quotes (e.g. "A2").
    """
    if not isinstance(formula, str) or not formula.startswith("="):
        return formula

    pattern = re.compile(r'(?<![A-Za-z0-9_])(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_])')
    parts = re.split(r'("(?:[^"]|"")*")', formula)

    def replace_in_part(text: str) -> str:
        def replacer(match):
            abs_col, col_letter, abs_row, row_num = match.groups()
            row_int = int(row_num)
            col_upper = col_letter.upper()

            if col_upper in col_letter_to_name:
                col_name = col_letter_to_name[col_upper]
                if row_int == current_row:
                    return f"{{{{{col_name}}}}}"
                else:
                    return f"{{{{{col_name}:{row_num}}}}}"
            return match.group(0)

        return pattern.sub(replacer, text)

    result_parts = []
    for p in parts:
        if p.startswith('"') and p.endswith('"'):
            result_parts.append(p)
        else:
            result_parts.append(replace_in_part(p))

    return "".join(result_parts)


_FORMULA_TOKEN_RE = re.compile(r'\{\{([^}:]+?)(?::(\d+))?\}\}')
_CELL_FORMULA_RE = re.compile(r'<c r="([A-Z]+\d+)"[^>]*><f>.*?</c>')
_CELL_V_TAG_RE = re.compile(r'<v\s*/>|<v[^>]*>.*?</v>')
_CELL_T_ATTR_RE = re.compile(r't="[^"]*"')


def transpile_formula(tokenized_formula: str, target_row: int, col_name_to_letter: Dict[str, str]) -> str:
    """
    Converts semantic tokens {{col_name}} to physical cell coordinates (e.g. B2, K2) based on exported column layout.
    Supports Unicode characters, Vietnamese accents, spaces, and parentheses in column names.
    """
    if not isinstance(tokenized_formula, str) or not tokenized_formula.startswith("="):
        return tokenized_formula

    def replacer(match):
        col_name, explicit_row = match.groups()
        col_clean = col_name.strip()
        target_col_letter = (
            col_name_to_letter.get(col_clean)
            or col_name_to_letter.get(col_clean.lower())
            or col_name_to_letter.get(col_name)
            or col_name_to_letter.get(col_name.lower())
        )
        if not target_col_letter:
            return f"#{col_clean}!"
        row_str = explicit_row if explicit_row else str(target_row)
        return f"{target_col_letter}{row_str}"

    return _FORMULA_TOKEN_RE.sub(replacer, tokenized_formula)


def inject_cached_values(excel_bytes: bytes, formula_cached_map: Dict[Tuple[str, int], str]) -> bytes:
    """
    Injects cached string values into OpenXML <v> tags for formula cells in a single O(N) pass.
    """
    if not formula_cached_map:
        return excel_bytes
    try:
        coord_map = {
            f"{col_let}{r_num}": html.escape(str(cached_val or ''))
            for (col_let, r_num), cached_val in formula_cached_map.items()
        }

        def repl_cell(match):
            coord = match.group(1)
            escaped_val = coord_map.get(coord)
            if escaped_val is None:
                return match.group(0)
            cell_xml = match.group(0)
            if ' t="' not in cell_xml:
                cell_xml = cell_xml.replace(f'<c r="{coord}"', f'<c r="{coord}" t="str"', 1)
            else:
                cell_xml = _CELL_T_ATTR_RE.sub('t="str"', cell_xml, count=1)
            if '<v' in cell_xml:
                cell_xml = _CELL_V_TAG_RE.sub(f'<v>{escaped_val}</v>', cell_xml, count=1)
            else:
                cell_xml = cell_xml.replace('</c>', f'<v>{escaped_val}</v></c>', 1)
            return cell_xml

        zin_buf = BytesIO(excel_bytes)
        zout_buf = BytesIO()
        with zipfile.ZipFile(zin_buf, 'r') as zin, zipfile.ZipFile(zout_buf, 'w', compression=zipfile.ZIP_DEFLATED) as zout:
            wb_xml = zin.read('xl/workbook.xml').decode('utf-8')
            sheet_targets = set()
            rels_xml = zin.read('xl/_rels/workbook.xml.rels').decode('utf-8')
            for s_name in ['Data', 'Data_Formula']:
                m = re.search(rf'<sheet[^>]+name="{s_name}"[^>]+r:id="([^"]+)"', wb_xml)
                if not m:
                    m = re.search(rf'<sheet[^>]+r:id="([^"]+)"[^>]+name="{s_name}"', wb_xml)
                if m:
                    r_id = m.group(1)
                    m_rel = re.search(rf'Id="{r_id}"[^>]+Target="([^"]+)"', rels_xml)
                    if not m_rel:
                        m_rel = re.search(rf'Target="([^"]+)"[^>]+Id="{r_id}"', rels_xml)
                    if m_rel:
                        t = m_rel.group(1).lstrip('/')
                        sheet_targets.add(t if t.startswith('xl/') else f"xl/{t}")

            for item in zin.infolist():
                content = zin.read(item.filename)
                if item.filename in sheet_targets:
                    xml_str = content.decode('utf-8')
                    xml_str = _CELL_FORMULA_RE.sub(repl_cell, xml_str)
                    content = xml_str.encode('utf-8')
                zout.writestr(item, content)
        return zout_buf.getvalue()
    except Exception as e:
        logger.error(f"Error injecting cached formula values: {e}")
        return excel_bytes


class ExcelDeckService:
    @staticmethod
    def parse_deck_excel(file_content: bytes) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
        """
        Parses an Excel file matching MindStack's structure with 'Info' and 'Data' sheets.
        Handles both Quiz Format (MCQ) and Flashcard/Vocab Format (front/back).
        """
        try:
            logger.debug("Loading Excel file into pandas...")
            excel_file = pd.ExcelFile(BytesIO(file_content))
            logger.debug(f"Sheet names found: {excel_file.sheet_names}")
        except Exception as e:
            logger.critical(f"Excel loading error: {e}")
            return {}, []

        # 1. Parse 'Info' sheet for metadata
        metadata: Dict[str, Any] = {
            "title": "Imported Deck",
            "description": "",
            "category": "General",
            "cover_image": "",
            "instruction": "",
            "is_public": True,
            "time_limit": 0,
            "tags": [],
            "practice_settings": {},
            "collaborators": []
        }
        
        if "Info" in excel_file.sheet_names:
            logger.debug("Parsing 'Info' sheet...")
            df_info = excel_file.parse("Info")
            # Normalize Info sheet columns
            df_info.columns = [str(c).strip().lower() for c in df_info.columns]
            
            if "key" in df_info.columns and "value" in df_info.columns:
                for _, row in df_info.iterrows():
                    key = str(row.get("key", "")).strip().lower()
                    value = str(row.get("value", "")).strip()
                    if not value or value.lower() == "nan": continue
                    
                    if key == "title": metadata["title"] = value
                    elif key == "description": metadata["description"] = value
                    elif key == "category": metadata["category"] = value
                    elif key == "cover_image": metadata["cover_image"] = unresolve_central_url(value)
                    elif key == "instruction": metadata["instruction"] = value
                    elif key in ("is_public", "public", "công khai"):
                        metadata["is_public"] = value.lower() in ("true", "1", "yes", "y", "công khai", "public")
                    elif key == "tags": metadata["tags"] = [t.strip() for t in value.split(",") if t.strip()]
                    elif key == "practice_settings":
                        try:
                            parsed = json.loads(value)
                            if isinstance(parsed, dict):
                                if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                                    metadata["practice_settings"] = {}
                                metadata["practice_settings"].update(parsed)
                        except Exception:
                            pass
                    elif key in ("study_defaults", "cài đặt học mặc định", "cài đặt học"):
                        try:
                            parsed = json.loads(value)
                            if isinstance(parsed, dict):
                                if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                                    metadata["practice_settings"] = {}
                                if "study_defaults" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["study_defaults"], dict):
                                    metadata["practice_settings"]["study_defaults"] = {}
                                from app.modules.deck.utils import normalize_study_setting_value, STUDY_SETTINGS_KEYS
                                for sk, sv in parsed.items():
                                    norm_key = sk[6:] if sk.startswith("study_") else sk
                                    if norm_key in STUDY_SETTINGS_KEYS:
                                        norm_val = normalize_study_setting_value(norm_key, sv)
                                        if norm_val is not None:
                                            metadata["practice_settings"]["study_defaults"][norm_key] = norm_val
                        except Exception:
                            pass
                    elif key in (
                        "study_autoplay_audio", "autoplay_audio", "tự động phát âm thanh", "phát âm thanh",
                        "study_show_images", "show_images", "hiển thị hình ảnh", "hình ảnh",
                        "study_learning_mode", "learning_mode", "chế độ học mặc định", "chế độ học",
                        "study_random_enabled", "random_enabled", "xáo trộn thẻ", "random thẻ",
                        "study_sfx_enabled", "sfx_enabled", "âm thanh hiệu ứng", "hiệu ứng âm thanh",
                        "study_haptic_enabled", "haptic_enabled", "rung phản hồi", "haptic",
                        "study_quick_learn_enabled", "quick_learn_enabled", "học nhanh", "chế độ học nhanh",
                        "study_show_fsrs", "show_fsrs", "hiển thị nút fsrs", "nút đánh giá fsrs",
                        "study_front_valign", "front_valign", "căn lề dọc mặt trước", "căn dọc mặt trước",
                        "study_front_halign", "front_halign", "căn lề ngang mặt trước", "căn ngang mặt trước",
                        "study_front_font_size", "front_font_size", "cỡ chữ mặt trước", "kích thước chữ mặt trước",
                        "study_back_valign", "back_valign", "căn lề dọc mặt sau", "căn dọc mặt sau",
                        "study_back_halign", "back_halign", "căn lề ngang mặt sau", "căn ngang mặt sau"
                    ):
                        from app.modules.deck.utils import normalize_study_setting_value
                        clean_key = key[6:] if key.startswith("study_") else key
                        key_aliases = {
                            "tự động phát âm thanh": "autoplay_audio",
                            "phát âm thanh": "autoplay_audio",
                            "hiển thị hình ảnh": "show_images",
                            "hình ảnh": "show_images",
                            "chế độ học mặc định": "learning_mode",
                            "chế độ học": "learning_mode",
                            "xáo trộn thẻ": "random_enabled",
                            "random thẻ": "random_enabled",
                            "âm thanh hiệu ứng": "sfx_enabled",
                            "hiệu ứng âm thanh": "sfx_enabled",
                            "rung phản hồi": "haptic_enabled",
                            "haptic": "haptic_enabled",
                            "học nhanh": "quick_learn_enabled",
                            "chế độ học nhanh": "quick_learn_enabled",
                            "hiển thị nút fsrs": "show_fsrs",
                            "nút đánh giá fsrs": "show_fsrs",
                            "căn lề dọc mặt trước": "front_valign",
                            "căn dọc mặt trước": "front_valign",
                            "căn lề ngang mặt trước": "front_halign",
                            "căn ngang mặt trước": "front_halign",
                            "cỡ chữ mặt trước": "front_font_size",
                            "kích thước chữ mặt trước": "front_font_size",
                            "căn lề dọc mặt sau": "back_valign",
                            "căn dọc mặt sau": "back_valign",
                            "căn lề ngang mặt sau": "back_halign",
                            "căn ngang mặt sau": "back_halign",
                        }
                        target_key = key_aliases.get(clean_key, clean_key)
                        norm_val = normalize_study_setting_value(target_key, value)
                        if norm_val is not None:
                            if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                                metadata["practice_settings"] = {}
                            if "study_defaults" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["study_defaults"], dict):
                                metadata["practice_settings"]["study_defaults"] = {}
                            metadata["practice_settings"]["study_defaults"][target_key] = norm_val
                    elif key in ("sub_lesson_grouping", "cấu hình bài học con", "phân nhóm bài học", "grouping"):
                        try:
                            parsed = json.loads(value)
                            if isinstance(parsed, dict):
                                if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                                    metadata["practice_settings"] = {}
                                metadata["practice_settings"]["sub_lesson_grouping"] = parsed
                        except Exception:
                            pass
                    elif key in ("sub_lesson_column", "cột bài học con", "cột phân nhóm", "nhóm bài học", "group_by_column", "group_column"):
                        col_val = value.strip().lower()
                        if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                            metadata["practice_settings"] = {}
                        if "sub_lesson_grouping" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["sub_lesson_grouping"], dict):
                            metadata["practice_settings"]["sub_lesson_grouping"] = {"enabled": True, "column": col_val, "hide_uncategorized": False}
                        else:
                            metadata["practice_settings"]["sub_lesson_grouping"]["column"] = col_val
                            metadata["practice_settings"]["sub_lesson_grouping"]["enabled"] = True
                    elif key in ("sub_lesson_enabled", "bật bài học con", "bật phân nhóm"):
                        enabled = value.strip().lower() in ("true", "1", "yes", "y", "bật")
                        if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                            metadata["practice_settings"] = {}
                        if "sub_lesson_grouping" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["sub_lesson_grouping"], dict):
                            metadata["practice_settings"]["sub_lesson_grouping"] = {"enabled": enabled, "column": "category", "hide_uncategorized": False}
                        else:
                            metadata["practice_settings"]["sub_lesson_grouping"]["enabled"] = enabled
                    elif key in ("disabled_modes", "chế độ tắt", "tắt chế độ"):
                        try:
                            parsed = json.loads(value)
                            if isinstance(parsed, list):
                                if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                                    metadata["practice_settings"] = {}
                                metadata["practice_settings"]["disabled_modes"] = [str(x).strip().lower() for x in parsed]
                        except Exception:
                            modes = [m.strip().lower() for m in value.split(",") if m.strip()]
                            if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                                metadata["practice_settings"] = {}
                            metadata["practice_settings"]["disabled_modes"] = modes
                    elif key in ("custom_columns", "insight_columns", "column_order", "study_modes", "default_mode", "ai_prompts", "audio_pairs", "front_audio_config", "back_audio_config", "mcq", "typing", "listening", "audio_mcq", "audio_typing", "front_template", "back_template", "custom_tags"):
                        try:
                            parsed_val = json.loads(value)
                        except Exception:
                            if key in ("custom_columns", "insight_columns", "column_order", "study_modes"):
                                parsed_val = [t.strip() for t in value.split(",") if t.strip()]
                            else:
                                parsed_val = value
                        
                        if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                            metadata["practice_settings"] = {}
                        metadata["practice_settings"][key] = parsed_val
                        if key in ("custom_columns", "insight_columns", "column_order", "study_modes"):
                            metadata[key] = parsed_val
                    elif key in ("ai_prompt", "ai_prompt_explanation", "prompt_explanation"):
                        metadata["ai_prompt"] = value
                        if "practice_settings" not in metadata: metadata["practice_settings"] = {}
                        metadata["practice_settings"]["ai_prompt"] = value
                    elif key in ("ai_prompt_hint", "prompt_hint"):
                        metadata["ai_prompt_hint"] = value
                        if "practice_settings" not in metadata: metadata["practice_settings"] = {}
                        metadata["practice_settings"]["ai_prompt_hint"] = value
                    elif key in ("ai_prompt_mnemonic", "prompt_mnemonic"):
                        metadata["ai_prompt_mnemonic"] = value
                        if "practice_settings" not in metadata: metadata["practice_settings"] = {}
                        metadata["practice_settings"]["ai_prompt_mnemonic"] = value
                    elif key == "time_limit": 
                        try: metadata["time_limit"] = int(float(value))
                        except Exception: pass
                    elif key in ("active_pairs", "practice_pairs", "cấu hình luyện tập", "cặp câu hỏi luyện tập", "luyện tập", "mcq_active_pairs"):
                        pairs = []
                        parts = re.split(r'[,;]+', value)
                        for part in parts:
                            part = part.strip()
                            if not part: continue
                            subparts = re.split(r'->|-|:', part)
                            if len(subparts) >= 2:
                                q_col = subparts[0].strip().lower()
                                a_col = subparts[1].strip().lower()
                                if q_col and a_col:
                                    pairs.append({"q": q_col, "a": a_col})
                        if pairs:
                            if "practice_settings" not in metadata:
                                metadata["practice_settings"] = {}
                            if "mcq" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["mcq"], dict):
                                metadata["practice_settings"]["mcq"] = {}
                            metadata["practice_settings"]["mcq"]["active_pairs"] = pairs
                            metadata["practice_settings"]["active_pairs"] = pairs
                    elif key in ("typing_active_pairs", "typing_pairs"):
                        pairs = []
                        parts = re.split(r'[,;]+', value)
                        for part in parts:
                            part = part.strip()
                            if not part: continue
                            subparts = re.split(r'->|-|:', part)
                            if len(subparts) >= 2:
                                q_col = subparts[0].strip().lower()
                                a_col = subparts[1].strip().lower()
                                if q_col and a_col:
                                    pairs.append({"q": q_col, "a": a_col})
                        if pairs:
                            if "practice_settings" not in metadata: metadata["practice_settings"] = {}
                            if "typing" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["typing"], dict):
                                metadata["practice_settings"]["typing"] = {}
                            metadata["practice_settings"]["typing"]["active_pairs"] = pairs
                    elif key in ("listening_active_pairs", "listening_pairs"):
                        pairs = []
                        parts = re.split(r'[,;]+', value)
                        for part in parts:
                            part = part.strip()
                            if not part: continue
                            subparts = re.split(r'->|-|:', part)
                            if len(subparts) >= 2:
                                q_col = subparts[0].strip().lower()
                                a_col = subparts[1].strip().lower()
                                if q_col and a_col:
                                    pairs.append({"q": q_col, "a": a_col})
                        if pairs:
                            if "practice_settings" not in metadata: metadata["practice_settings"] = {}
                            if "listening" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["listening"], dict):
                                metadata["practice_settings"]["listening"] = {}
                            metadata["practice_settings"]["listening"]["active_pairs"] = pairs
                    elif key in ("num_choices", "practice_num_choices", "số lựa chọn", "mcq_num_choices"):
                        try:
                            num = int(float(value))
                            if 3 <= num <= 8:
                                if "practice_settings" not in metadata: metadata["practice_settings"] = {}
                                if "mcq" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["mcq"], dict):
                                    metadata["practice_settings"]["mcq"] = {}
                                metadata["practice_settings"]["mcq"]["num_choices"] = num
                                metadata["practice_settings"]["num_choices"] = num
                        except Exception:
                            pass
                    elif key in ("listening_num_choices", "số lựa chọn nghe"):
                        try:
                            num = int(float(value))
                            if 3 <= num <= 8:
                                if "practice_settings" not in metadata: metadata["practice_settings"] = {}
                                if "listening" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["listening"], dict):
                                    metadata["practice_settings"]["listening"] = {}
                                metadata["practice_settings"]["listening"]["num_choices"] = num
                        except Exception:
                            pass
                    elif key in ("collaborators", "cộng tác viên", "contributors"):
                        collabs = []
                        parts = re.split(r'[,;]+', value)
                        for part in parts:
                            part = part.strip()
                            if not part: continue
                            if ":" in part:
                                uname, role = part.split(":", 1)
                                collabs.append({"username": uname.strip(), "role": role.strip()})
                            else:
                                collabs.append({"username": part.strip(), "role": "editor"})
                        if collabs:
                            metadata["collaborators"] = collabs

        # 2. Parse dedicated sheets if present (Priority over Info JSON)
        sheet_name_map = {str(s).strip().lower(): s for s in excel_file.sheet_names}

        # 2.1. Dedicated Sheet: Practice
        practice_sheet_name = next((sheet_name_map[s] for s in ('practice', 'practice_modes', 'practice settings', 'luyện tập', 'luyen tap') if s in sheet_name_map), None)
        if practice_sheet_name:
            logger.debug(f"Parsing dedicated '{practice_sheet_name}' sheet...")
            try:
                df_prac = excel_file.parse(practice_sheet_name)
                df_prac.columns = [str(c).strip().lower() for c in df_prac.columns]
                
                if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                    metadata["practice_settings"] = {}
                if "mcq" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["mcq"], dict):
                    metadata["practice_settings"]["mcq"] = {"active_pairs": [], "num_choices": 4}
                if "typing" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["typing"], dict):
                    metadata["practice_settings"]["typing"] = {"active_pairs": []}
                if "listening" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["listening"], dict):
                    metadata["practice_settings"]["listening"] = {"active_pairs": [], "num_choices": 4}

                mcq_pairs = []
                typing_pairs = []
                listening_pairs = []

                for _, row in df_prac.iterrows():
                    mode = str(row.get("mode", "")).strip().lower()
                    q_col = str(row.get("question_column") or row.get("question") or row.get("cột câu hỏi") or row.get("q", "")).strip()
                    a_col = str(row.get("answer_column") or row.get("answer") or row.get("cột đáp án") or row.get("a", "")).strip()
                    audio_col_raw = row.get("audio_column") or row.get("audio_col") or row.get("cột âm thanh") or row.get("audio_target") or row.get("audio", "")
                    audio_col = str(audio_col_raw).strip() if pd.notna(audio_col_raw) and str(audio_col_raw).strip().lower() != "nan" else ""
                    subtext_col_raw = row.get("extra_info_column") or row.get("info_column") or row.get("subtext_column") or row.get("subtext_col") or row.get("cột thông tin phụ") or row.get("cột thông tin hiển thị thêm") or row.get("subtext", "")
                    subtext_col = str(subtext_col_raw).strip() if pd.notna(subtext_col_raw) and str(subtext_col_raw).strip().lower() != "nan" else ""
                    num_c = row.get("num_choices") or row.get("choices") or row.get("số lựa chọn")
                    enabled_raw = row.get("enabled") if "enabled" in row else row.get("kích hoạt", True)

                    if not q_col or not a_col or q_col.lower() == "nan" or a_col.lower() == "nan":
                        continue

                    enabled = True
                    if pd.notna(enabled_raw):
                        enabled = str(enabled_raw).strip().lower() not in ("false", "0", "no", "n", "tắt")
                    if not enabled:
                        continue

                    num_choices = 4
                    if pd.notna(num_c):
                        try:
                            num_int = int(float(num_c))
                            if 3 <= num_int <= 8:
                                num_choices = num_int
                        except Exception:
                            pass

                    if mode in ("mcq", "trắc nghiệm", "multiple choice"):
                        mcq_pairs.append({
                            "q": q_col,
                            "a": a_col,
                            "prompt_col": q_col,
                            "answer_col": a_col,
                            "audio_col": audio_col,
                            "subtext_col": subtext_col,
                            "name": f"{q_col} ➜ {a_col}"
                        })
                        metadata["practice_settings"]["mcq"]["num_choices"] = num_choices
                        metadata["practice_settings"]["num_choices"] = num_choices
                    elif mode in ("typing", "gõ từ", "type"):
                        if "," in a_col:
                            a_targets = [col.strip() for col in a_col.split(",") if col.strip()]
                            typing_pairs.append({
                                "q": q_col,
                                "a": a_targets,
                                "prompt_col": q_col,
                                "answer_col": a_targets,
                                "audio_col": audio_col,
                                "subtext_col": subtext_col,
                                "name": f"{q_col} ➜ {'/'.join(a_targets)}"
                            })
                        else:
                            typing_pairs.append({
                                "q": q_col,
                                "a": a_col,
                                "prompt_col": q_col,
                                "answer_col": a_col,
                                "audio_col": audio_col,
                                "subtext_col": subtext_col,
                                "name": f"{q_col} ➜ {a_col}"
                            })
                    elif mode in ("listening", "nghe", "listen", "audio_mcq", "listening_mcq"):
                        listening_pairs.append({
                            "q": q_col,
                            "a": a_col,
                            "prompt_col": q_col,
                            "answer_col": a_col,
                            "audio_col": audio_col,
                            "subtext_col": subtext_col,
                            "name": f"{q_col} ➜ {a_col}"
                        })
                        metadata["practice_settings"]["listening"]["num_choices"] = num_choices
                    elif mode in ("audio_typing", "listening_typing", "dictation", "nghe gõ", "chính tả"):
                        if "audio_typing" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["audio_typing"], dict):
                            metadata["practice_settings"]["audio_typing"] = {"active_pairs": []}
                        if "," in a_col:
                            a_targets = [col.strip() for col in a_col.split(",") if col.strip()]
                            metadata["practice_settings"]["audio_typing"]["active_pairs"].append({
                                "q": q_col,
                                "a": a_targets,
                                "prompt_col": q_col,
                                "answer_col": a_targets,
                                "audio_col": audio_col,
                                "name": f"{q_col} ➜ {'/'.join(a_targets)}"
                            })
                        else:
                            metadata["practice_settings"]["audio_typing"]["active_pairs"].append({
                                "q": q_col,
                                "a": a_col,
                                "prompt_col": q_col,
                                "answer_col": a_col,
                                "audio_col": audio_col,
                                "name": f"{q_col} ➜ {a_col}"
                            })

                if mcq_pairs:
                    metadata["practice_settings"]["mcq"]["active_pairs"] = mcq_pairs
                    metadata["practice_settings"]["active_pairs"] = mcq_pairs
                if typing_pairs:
                    metadata["practice_settings"]["typing"]["active_pairs"] = typing_pairs
                if listening_pairs:
                    metadata["practice_settings"]["listening"]["active_pairs"] = listening_pairs
                    if "audio_mcq" not in metadata["practice_settings"] or not isinstance(metadata["practice_settings"]["audio_mcq"], dict):
                        metadata["practice_settings"]["audio_mcq"] = {"active_pairs": listening_pairs, "num_choices": 4}
                    else:
                        metadata["practice_settings"]["audio_mcq"]["active_pairs"] = listening_pairs
            except Exception as e:
                logger.warning(f"Error parsing Practice sheet: {e}")

        # 2.2. Dedicated Sheet: AI_Prompts
        ai_sheet_name = next((sheet_name_map[s] for s in ('ai_prompts', 'ai prompts', 'ai_prompt', 'prompts', 'prompt ai', 'ai') if s in sheet_name_map), None)
        if ai_sheet_name:
            logger.debug(f"Parsing dedicated '{ai_sheet_name}' sheet...")
            try:
                df_ai = excel_file.parse(ai_sheet_name)
                df_ai.columns = [str(c).strip().lower() for c in df_ai.columns]
                ai_prompts = []
                for _, row in df_ai.iterrows():
                    target_col = str(row.get("column_target") or row.get("column") or row.get("cột kết quả") or row.get("id", "")).strip()
                    title = str(row.get("button_title") or row.get("title") or row.get("tiêu đề nút") or target_col).strip()
                    prompt = str(row.get("prompt_template") or row.get("prompt") or row.get("câu lệnh") or "").strip()

                    if not target_col or not prompt or target_col.lower() == "nan" or prompt.lower() == "nan":
                        continue

                    prompt = prompt.replace('_x000D_', '').replace('\\r\\n', '\n').replace('\\n', '\n')
                    ai_prompts.append({
                        "id": target_col,
                        "column": target_col,
                        "title": title or target_col,
                        "prompt": prompt
                    })
                if ai_prompts:
                    if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                        metadata["practice_settings"] = {}
                    metadata["practice_settings"]["ai_prompts"] = ai_prompts
            except Exception as e:
                logger.warning(f"Error parsing AI_Prompts sheet: {e}")

        # 2.2b. Dedicated Sheet: Custom_Tags (BBCode macros for front/back templates)
        ctags_sheet_name = next((sheet_name_map[s] for s in ('custom_tags', 'custom tags', 'bbcode_tags', 'shortcodes') if s in sheet_name_map), None)
        if ctags_sheet_name:
            try:
                df_ct = excel_file.parse(ctags_sheet_name)
                df_ct.columns = [str(c).strip().lower() for c in df_ct.columns]
                ct_dict = {}
                for _, row in df_ct.iterrows():
                    t_name = str(row.get("tag") or row.get("tag_name") or row.get("key") or row.get("name") or "").strip()
                    t_tpl = str(row.get("template") or row.get("html") or row.get("value") or "").strip()
                    if not t_name or not t_tpl or t_name.lower() == "nan" or t_tpl.lower() == "nan":
                        continue
                    ct_dict[t_name] = t_tpl.replace('_x000D_', '').replace('\\r\\n', '\n').replace('\\n', '\n')
                if ct_dict:
                    if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                        metadata["practice_settings"] = {}
                    existing_ct = metadata["practice_settings"].get("custom_tags")
                    if isinstance(existing_ct, dict):
                        existing_ct.update(ct_dict)
                    else:
                        metadata["practice_settings"]["custom_tags"] = ct_dict
            except Exception as e:
                logger.warning(f"Error parsing Custom_Tags sheet: {e}")

        # 2.3. Dedicated Sheet: Audio
        audio_sheet_name = next((sheet_name_map[s] for s in ('audio', 'audio_config', 'audio config', 'audio_pairs', 'âm thanh') if s in sheet_name_map), None)
        if audio_sheet_name:
            logger.debug(f"Parsing dedicated '{audio_sheet_name}' sheet...")
            try:
                df_aud = excel_file.parse(audio_sheet_name)
                df_aud.columns = [str(c).strip().lower() for c in df_aud.columns]
                audio_pairs = []
                audio_configs = []
                for _, row in df_aud.iterrows():
                    name = str(row.get("config_name") or row.get("name") or row.get("tên cấu hình") or "Audio").strip()
                    src_col = str(row.get("source_text_column") or row.get("source_col") or row.get("text_col") or row.get("cột văn bản nguồn") or "").strip()
                    url_col = str(row.get("target_audio_url_column") or row.get("url_col") or row.get("audio_url_col") or row.get("cột url audio") or "").strip()
                    data_col_raw = row.get("data_column") or row.get("data_col") or row.get("cột dữ liệu") or row.get("cột mặt thẻ") or ""
                    data_col = str(data_col_raw).strip() if pd.notna(data_col_raw) and str(data_col_raw).strip().lower() != "nan" else ""
                    if not data_col:
                        data_col = "front" if "front" in src_col.lower() else ("back" if "back" in src_col.lower() else src_col)
                    lang = str(row.get("language_or_voice") or row.get("lang") or row.get("voice") or row.get("ngôn ngữ") or "multi").strip()
                    enabled_raw = row.get("enabled") if "enabled" in row else row.get("kích hoạt", True)

                    if not src_col or src_col.lower() == "nan":
                        continue
                    if not url_col or url_col.lower() == "nan":
                        url_col = f"{src_col}_url" if not src_col.endswith("_url") else src_col

                    enabled = True
                    if pd.notna(enabled_raw):
                        enabled = str(enabled_raw).strip().lower() not in ("false", "0", "no", "n", "tắt")

                    audio_pairs.append({
                        "data_col": data_col,
                        "text_col": src_col,
                        "audio_content_col": src_col,
                        "audio_url_col": url_col,
                        "lang": lang
                    })
                    cfg_id = f"cfg_{src_col}"
                    audio_configs.append({
                        "id": cfg_id,
                        "name": name,
                        "data_col": data_col,
                        "source_col": src_col,
                        "url_col": url_col,
                        "lang": lang,
                        "enabled": enabled
                    })
                    if "front" in src_col.lower() or "front" in name.lower():
                        if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                            metadata["practice_settings"] = {}
                        metadata["practice_settings"]["front_audio_config"] = {
                            "audio_content_col": src_col,
                            "audio_url_col": url_col,
                            "lang": lang,
                            "enabled": enabled
                        }
                    elif "back" in src_col.lower() or "back" in name.lower():
                        if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                            metadata["practice_settings"] = {}
                        metadata["practice_settings"]["back_audio_config"] = {
                            "audio_content_col": src_col,
                            "audio_url_col": url_col,
                            "lang": lang,
                            "enabled": enabled
                        }

                if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                    metadata["practice_settings"] = {}
                if audio_pairs:
                    metadata["practice_settings"]["audio_pairs"] = audio_pairs
                if audio_configs:
                    metadata["practice_settings"]["audio_configs"] = audio_configs
            except Exception as e:
                logger.warning(f"Error parsing Audio sheet: {e}")

        # 2.4. Dedicated Sheet: Collaborators
        collab_sheet_name = next((sheet_name_map[s] for s in ('collaborators', 'collaborator', 'cộng tác viên', 'contributors') if s in sheet_name_map), None)
        if collab_sheet_name:
            logger.debug(f"Parsing dedicated '{collab_sheet_name}' sheet...")
            try:
                df_collab = excel_file.parse(collab_sheet_name)
                df_collab.columns = [str(c).strip().lower() for c in df_collab.columns]
                collabs = []
                for _, row in df_collab.iterrows():
                    uname = str(row.get("username_or_email") or row.get("username") or row.get("email") or row.get("tên người dùng") or "").strip()
                    role = str(row.get("role") or row.get("vai trò") or "editor").strip().lower()
                    if uname and uname.lower() != "nan":
                        collabs.append({"username": uname, "role": role or "editor"})
                if collabs:
                    metadata["collaborators"] = collabs
            except Exception as e:
                logger.warning(f"Error parsing Collaborators sheet: {e}")
        
        try:
            logger.debug(f"Metadata extracted: {metadata.get('title', '')}")
        except Exception:
            pass

        # 3. Parse 'Data_Formula' or 'Data' sheet for questions / cards
        questions = []
        if not excel_file.sheet_names:
            return metadata, []
            
        sheet_name = "Data_Formula" if "Data_Formula" in excel_file.sheet_names else ("Data" if "Data" in excel_file.sheet_names else excel_file.sheet_names[0])
        logger.debug(f"Parsing '{sheet_name}' sheet...")

        import openpyxl
        from openpyxl.utils import get_column_letter

        openpyxl_parsed = False
        deck_column_formulas = {}

        try:
            wb_raw = openpyxl.load_workbook(BytesIO(file_content), data_only=False)
            wb_val = openpyxl.load_workbook(BytesIO(file_content), data_only=True)
            if sheet_name in wb_raw.sheetnames:
                ws_raw = wb_raw[sheet_name]
                ws_val = wb_val[sheet_name] if (wb_val and sheet_name in wb_val.sheetnames) else ws_raw

                # Read header row (row 1)
                raw_headers = [ws_raw.cell(row=1, column=c).value for c in range(1, ws_raw.max_column + 1)]
                raw_cols = [str(c).strip() for c in raw_headers if c is not None and str(c).strip()]
                mapping = normalize_column_headers(raw_cols)

                col_letter_to_name = {}
                for c_idx, h in enumerate(raw_headers, start=1):
                    if h is not None and str(h).strip():
                        clean_h = str(h).strip()
                        norm_h = mapping.get(clean_h, clean_h.lower())
                        col_letter_to_name[get_column_letter(c_idx)] = norm_h

                for r in range(2, ws_raw.max_row + 1):
                    row_dict = {}
                    row_formulas = {}
                    has_data = False

                    for c_idx in range(1, ws_raw.max_column + 1):
                        col_let = get_column_letter(c_idx)
                        col_name = col_letter_to_name.get(col_let)
                        if not col_name:
                            continue

                        raw_cell = ws_raw.cell(row=r, column=c_idx).value
                        val_cell = ws_val.cell(row=r, column=c_idx).value

                        if isinstance(raw_cell, str) and raw_cell.strip().startswith("="):
                            tokenized = tokenize_formula(raw_cell.strip(), r, col_letter_to_name)
                            row_formulas[col_name] = tokenized
                            if col_name not in deck_column_formulas:
                                deck_column_formulas[col_name] = tokenized
                            # Formula columns are computed dynamically at runtime; do NOT store static HTML/text per card
                            if row_formulas[col_name] == deck_column_formulas.get(col_name):
                                cell_value = ""
                            else:
                                cell_value = val_cell if val_cell is not None else raw_cell
                        else:
                            cell_value = val_cell if val_cell is not None else raw_cell

                        s_val = clean_cell_value(cell_value)
                        if s_val:
                            row_dict[col_name] = s_val
                            has_data = True

                    if not has_data:
                        continue

                    front_text = row_dict.get("front") or row_dict.get("question") or ""
                    if ("front" not in deck_column_formulas) and (not front_text or front_text.lower() == "nan"):
                        continue

                    explanation_text = row_dict.get("back") or row_dict.get("correct_answer") or row_dict.get("explanation") or ""

                    options_list = []
                    for opt_key in ['option_a', 'option_b', 'option_c', 'option_d']:
                        opt_val = row_dict.get(opt_key)
                        if opt_val and opt_val.lower() != "nan":
                            is_correct = (opt_val == explanation_text) or (opt_key == 'option_a' and not explanation_text)
                            options_list.append({
                                "content": opt_val,
                                "is_correct": is_correct
                            })

                    others_dict = {}
                    for col, val in row_dict.items():
                        if col not in ('id', 'item_id', 'order_in_container', 'front', 'back', 'question', 'correct_answer', 'explanation', 
                                       'option_a', 'option_b', 'option_c', 'option_d', 'front_audio_content', 'back_audio_content',
                                       'front_audio_url', 'back_audio_url', 'front_img', 'back_img', 'audio', 'image', '_formulas', '_formula'):
                            others_dict[col] = val

                    raw_other_content = row_dict.get("other_content")
                    if raw_other_content and raw_other_content.lower() != "nan":
                        try:
                            parsed_other = json.loads(raw_other_content)
                            if isinstance(parsed_other, dict):
                                others_dict.update(parsed_other)
                        except Exception:
                            others_dict["other_content"] = raw_other_content

                    # Extract formulas: only store override if different from deck_column_formulas
                    custom_row_formulas = None
                    if row_formulas:
                        diff_forms = {
                            k: v for k, v in row_formulas.items()
                            if k not in deck_column_formulas or deck_column_formulas.get(k) != v
                        }
                        if diff_forms:
                            custom_row_formulas = diff_forms

                    question_data = {
                        "id": row_dict.get("id") or row_dict.get("item_id") or None,
                        "content": front_text,
                        "front": front_text,
                        "back": explanation_text,
                        "explanation": explanation_text,
                        "front_img": unresolve_central_url(row_dict.get("front_img") or row_dict.get("image")),
                        "back_img": unresolve_central_url(row_dict.get("back_img")),
                        "front_audio_url": unresolve_central_url(row_dict.get("front_audio_url") or row_dict.get("audio")),
                        "back_audio_url": unresolve_central_url(row_dict.get("back_audio_url")),
                        "front_audio_content": row_dict.get("front_audio_content"),
                        "back_audio_content": row_dict.get("back_audio_content"),
                        "options": options_list,
                        "others": others_dict,
                        "formulas": custom_row_formulas
                    }
                    questions.append(question_data)

                openpyxl_parsed = True
        except Exception as e:
            logger.warning(f"openpyxl extraction warning: {e}, using pandas fallback")

        # Fallback to pandas if openpyxl parsing was not performed
        if not openpyxl_parsed:
            df_data = excel_file.parse(sheet_name)
            raw_cols = [str(c).strip() for c in df_data.columns]
            mapping = normalize_column_headers(raw_cols)
            df_data.rename(columns=mapping, inplace=True)
            
            for idx, row in df_data.iterrows():
                def get_val(col, default=""):
                    try:
                        val = row.get(col)
                        if pd.notna(val):
                            return clean_cell_value(val)
                        return default
                    except Exception:
                        return default

                front_text = get_val("front") or get_val("question")
                if not front_text or front_text.lower() == "nan":
                    continue

                explanation_text = get_val("back") or get_val("correct_answer") or get_val("explanation")
                options_list = []
                for opt_key in ['option_a', 'option_b', 'option_c', 'option_d']:
                    opt_val = get_val(opt_key)
                    if opt_val and opt_val.lower() != "nan":
                        is_correct = (opt_val == explanation_text) or (opt_key == 'option_a' and not explanation_text)
                        options_list.append({"content": opt_val, "is_correct": is_correct})

                others_dict = {}
                for col in df_data.columns:
                    if col not in ('id', 'item_id', 'order_in_container', 'front', 'back', 'question', 'correct_answer', 'explanation', 
                                   'option_a', 'option_b', 'option_c', 'option_d', 'front_audio_content', 'back_audio_content',
                                   'front_audio_url', 'back_audio_url', 'front_img', 'back_img', 'audio', 'image', '_formulas', '_formula'):
                        val = get_val(col)
                        if val and val.lower() != "nan":
                            others_dict[col] = val

                raw_other_content = get_val("other_content")
                if raw_other_content and raw_other_content.lower() != "nan":
                    try:
                        parsed_other = json.loads(raw_other_content)
                        if isinstance(parsed_other, dict):
                            others_dict.update(parsed_other)
                    except Exception:
                        others_dict["other_content"] = raw_other_content

                question_data = {
                    "id": get_val("id") or get_val("item_id") or None,
                    "content": front_text,
                    "front": front_text,
                    "back": explanation_text,
                    "explanation": explanation_text,
                    "front_img": unresolve_central_url(get_val("front_img") or get_val("image")),
                    "back_img": unresolve_central_url(get_val("back_img")),
                    "front_audio_url": unresolve_central_url(get_val("front_audio_url") or get_val("audio")),
                    "back_audio_url": unresolve_central_url(get_val("back_audio_url")),
                    "front_audio_content": get_val("front_audio_content"),
                    "back_audio_content": get_val("back_audio_content"),
                    "options": options_list,
                    "others": others_dict
                }
                questions.append(question_data)

        if deck_column_formulas:
            if "practice_settings" not in metadata or not isinstance(metadata["practice_settings"], dict):
                metadata["practice_settings"] = {}
            if "column_formulas" not in metadata["practice_settings"]:
                metadata["practice_settings"]["column_formulas"] = {}
            metadata["practice_settings"]["column_formulas"].update(deck_column_formulas)
            # Auto-populate dynamic front_template / back_template from column formulas if not explicitly set in Info
            if deck_column_formulas.get("front") and not metadata["practice_settings"].get("front_template"):
                metadata["practice_settings"]["front_template"] = deck_column_formulas["front"]
            if deck_column_formulas.get("back") and not metadata["practice_settings"].get("back_template"):
                metadata["practice_settings"]["back_template"] = deck_column_formulas["back"]

        # Extract actual columns found in cards
        from app.modules.deck.utils import clean_col_name, reconcile_practice_pairs, reconcile_column_name
        actual_data_cols = {
            "front", "back", 
            "front_audio_content", "back_audio_content", 
            "front_audio_url", "back_audio_url", 
            "front_img", "back_img"
        }
        for q in questions:
            if q.get("others") and isinstance(q["others"], dict):
                for k in q["others"].keys():
                    if not k or not isinstance(k, str):
                        continue
                    k_clean = clean_col_name(k)
                    if (
                        not k_clean
                        or k_clean.startswith("_") 
                        or k_clean.startswith("[") 
                        or k_clean in ("id", "item_id", "order_in_container", "other_content", "audio_url", "url", "static_url", "image_url", "content", "explanation", "options")
                    ):
                        continue
                    actual_data_cols.add(k_clean)

        for f_col in deck_column_formulas.keys():
            f_clean = clean_col_name(f_col)
            if f_clean:
                actual_data_cols.add(f_clean)

        # Reconcile practice settings against actual data columns
        if "practice_settings" in metadata and isinstance(metadata["practice_settings"], dict):
            ps = metadata["practice_settings"]
            reconcile_practice_pairs(ps, actual_data_cols)
            
            # Clean custom_columns: keep only columns that actually exist in the data sheet
            if "custom_columns" in ps and isinstance(ps["custom_columns"], list):
                ps["custom_columns"] = [
                    clean_col_name(c) for c in ps["custom_columns"] 
                    if clean_col_name(c) in actual_data_cols and clean_col_name(c) not in ("front", "back")
                ]
            else:
                ps["custom_columns"] = [
                    c for c in actual_data_cols 
                    if c not in ("front", "back", "front_audio_content", "back_audio_content", "front_audio_url", "back_audio_url", "front_img", "back_img")
                ]

            # Reconcile sub_lesson_grouping column if set
            if "sub_lesson_grouping" in ps and isinstance(ps["sub_lesson_grouping"], dict):
                grp_col = ps["sub_lesson_grouping"].get("column")
                if grp_col:
                    ps["sub_lesson_grouping"]["column"] = reconcile_column_name(grp_col, actual_data_cols)
                    
        return metadata, questions

    @staticmethod
    def export_deck_to_excel(
        deck_title: str, 
        deck_description: str, 
        category_name: str, 
        tags: List[str], 
        practice_settings: Dict[str, Any], 
        cards: List[Any], 
        exclude_ids: bool = False,
        cover_image: str = "",
        instruction: str = "",
        is_public: bool = True,
        time_limit: int = 0,
        ai_prompt: str = "",
        ai_prompt_hint: str = "",
        ai_prompt_mnemonic: str = "",
        collaborators: List[Dict[str, Any]] = None
    ) -> bytes:
        """
        Generates an Excel workbook (bytes) containing comprehensive Info and Data sheets
        for exporting a quiz/deck with 100% settings fidelity.
        """
        output = BytesIO()
        ps = practice_settings or {}
        
        # 1. Prepare Info sheet key-value data covering core deck info and creator study defaults
        info_data = [
            {"key": "title", "value": deck_title or ""},
            {"key": "description", "value": deck_description or ""},
            {"key": "category", "value": category_name or "General"},
            {"key": "tags", "value": ", ".join(tags) if tags else ""},
            {"key": "cover_image", "value": cover_image or ""},
            {"key": "instruction", "value": instruction or ""},
            {"key": "is_public", "value": "TRUE" if is_public else "FALSE"},
            {"key": "time_limit", "value": str(time_limit or 0)},
        ]
        
        # Column Manager
        EXCLUDED_CUSTOM_COLS = {
            "id", "item_id", "order_in_container", "front", "back", "explanation", 
            "front_audio_content", "back_audio_content", "front_audio_url", "back_audio_url", 
            "front_img", "back_img", "options", "_formulas", "_formula", "formulas",
            "mẫu_ngữ_pháp", "vùng_cấm_lưu_ý", "quy_ước_vế_sau", "dấu_hiệu_nhận_biết",
            "cặp_dễ_nhầm_lẫn", "lưu_ý_không_sử_dụng", "mẫu_tương_đương", "ràng_buộc_chủ_ngữ",
            "từ_khóa_bắt_cặp", "mã_mẫu", "phản_xạ_3s", "dich_category", "nghĩa_stt", "ví_dụ"
        }
        if "column_order" in ps and isinstance(ps["column_order"], list):
            info_data.append({"key": "column_order", "value": ", ".join(ps["column_order"])})
        if "custom_columns" in ps and isinstance(ps["custom_columns"], list):
            cleaned_cc = [c for c in ps["custom_columns"] if c.strip().lower() not in EXCLUDED_CUSTOM_COLS]
            info_data.append({"key": "custom_columns", "value": ", ".join(cleaned_cc)})
        if "insight_columns" in ps and isinstance(ps["insight_columns"], list):
            info_data.append({"key": "insight_columns", "value": ", ".join(ps["insight_columns"])})
            
        # Study Modes
        if "study_modes" in ps and isinstance(ps["study_modes"], list):
            info_data.append({"key": "study_modes", "value": ", ".join(ps["study_modes"])})
        if "default_mode" in ps:
            info_data.append({"key": "default_mode", "value": str(ps["default_mode"])})

        # Creator Study Defaults (Human-readable rows)
        study_defaults = {}
        if isinstance(ps, dict):
            if isinstance(ps.get("study_defaults"), dict):
                study_defaults.update(ps["study_defaults"])
            from app.modules.deck.utils import STUDY_SETTINGS_KEYS
            for sk in STUDY_SETTINGS_KEYS:
                if sk not in study_defaults and sk in ps and ps[sk] is not None:
                    study_defaults[sk] = ps[sk]

        if study_defaults:
            for sk, sv in study_defaults.items():
                if sv is not None:
                    val_str = str(sv).lower() if isinstance(sv, bool) else str(sv)
                    info_data.append({"key": f"study_{sk}", "value": val_str})

        # Front/Back dynamic templates if present
        if isinstance(ps, dict):
            if ps.get("front_template"):
                info_data.append({"key": "front_template", "value": str(ps["front_template"])})
            if ps.get("back_template"):
                info_data.append({"key": "back_template", "value": str(ps["back_template"])})

        # Audio speech rate if present
        if "speech_rate" in ps and ps["speech_rate"] is not None:
            info_data.append({"key": "audio_speech_rate", "value": str(ps["speech_rate"])})

        # Color Coding Legend for Data Sheet
        info_data.append({"key": "--- DATA SHEET COLOR GUIDE ---", "value": "--- HƯỚNG DẪN MÀU CỘT TRONG SHEET DATA ---"})
        info_data.append({"key": "Formula Column (Tím #7C3AED)", "value": "Cột Công Thức: Giá trị được tính tự động từ công thức"})
        info_data.append({"key": "Source Column (Xanh Dương #0284C7)", "value": "Cột Nguồn / Tham Chiếu: Dữ liệu gốc được dùng trong các công thức"})
        info_data.append({"key": "Standard Column (Xanh Lá #059669)", "value": "Cột Chuẩn Độc Lập: Dữ liệu độc lập thông thường"})
            
        df_info = pd.DataFrame(info_data)
        
        # 2. Prepare Practice sheet rows (MCQ, Typing, Listening)
        practice_rows = []
        
        # MCQ
        mcq = ps.get("mcq", {})
        if isinstance(mcq, dict):
            mcq_pairs = mcq.get("active_pairs", []) or []
            mcq_choices = mcq.get("num_choices", 4)
            for p in mcq_pairs:
                if isinstance(p, dict):
                    q = p.get("q") or p.get("prompt_col", "")
                    a = p.get("a") or p.get("answer_col", "")
                    aud_c = p.get("audio_col", "")
                    if q and a:
                        practice_rows.append({
                            "Mode": "mcq",
                            "Question_Column": q,
                            "Answer_Column": a,
                            "Audio_Column": aud_c,
                            "Num_Choices": mcq_choices,
                            "Enabled": "TRUE",
                            "Description": "Multiple Choice Quiz"
                        })
        # If no mcq active_pairs but ps has root active_pairs
        if not any(r["Mode"] == "mcq" for r in practice_rows):
            root_pairs = ps.get("active_pairs", [])
            root_choices = ps.get("num_choices", 4)
            if isinstance(root_pairs, list):
                for p in root_pairs:
                    if isinstance(p, dict):
                        q = p.get("q") or p.get("prompt_col", "")
                        a = p.get("a") or p.get("answer_col", "")
                        aud_c = p.get("audio_col", "")
                        if q and a:
                            practice_rows.append({
                                "Mode": "mcq",
                                "Question_Column": q,
                                "Answer_Column": a,
                                "Audio_Column": aud_c,
                                "Num_Choices": root_choices,
                                "Enabled": "TRUE",
                                "Description": "Multiple Choice Quiz"
                            })
                            
        # Typing
        typing = ps.get("typing", {})
        if isinstance(typing, dict):
            typing_pairs = typing.get("active_pairs", []) or []
            for p in typing_pairs:
                if isinstance(p, dict):
                    q = p.get("q") or p.get("prompt_col", "")
                    a = p.get("a") or p.get("answer_col", "")
                    aud_c = p.get("audio_col", "")
                    if isinstance(a, list):
                        a_str = ", ".join([str(x).strip() for x in a if str(x).strip()])
                    else:
                        a_str = str(a or "").strip()
                    if q and a_str:
                        practice_rows.append({
                            "Mode": "typing",
                            "Question_Column": q,
                            "Answer_Column": a_str,
                            "Audio_Column": aud_c,
                            "Num_Choices": "",
                            "Enabled": "TRUE",
                            "Description": "Typing Practice"
                        })
                        
        # Listening
        listening = ps.get("listening", {})
        if isinstance(listening, dict):
            listening_pairs = listening.get("active_pairs", []) or []
            listening_choices = listening.get("num_choices", 4)
            for p in listening_pairs:
                if isinstance(p, dict):
                    q = p.get("q") or p.get("prompt_col", "")
                    a = p.get("a") or p.get("answer_col", "")
                    aud_c = p.get("audio_col", "")
                    if q and a:
                        practice_rows.append({
                            "Mode": "listening",
                            "Question_Column": q,
                            "Answer_Column": a,
                            "Audio_Column": aud_c,
                            "Num_Choices": listening_choices,
                            "Enabled": "TRUE",
                            "Description": "Listening Practice"
                        })
                        
        practice_cols = ["Mode", "Question_Column", "Answer_Column", "Audio_Column", "Num_Choices", "Enabled", "Description"]
        df_practice = pd.DataFrame(practice_rows, columns=practice_cols) if practice_rows else pd.DataFrame(columns=practice_cols)
        
        # 3. Prepare AI_Prompts sheet rows
        ai_rows = []
        raw_prompts = ps.get("ai_prompts", [])
        if isinstance(raw_prompts, list):
            for p in raw_prompts:
                if isinstance(p, dict):
                    col = p.get("column") or p.get("column_target") or p.get("id", "")
                    title = p.get("title") or p.get("button_title") or col
                    prompt = p.get("prompt") or p.get("prompt_template", "")
                    if col and prompt:
                        ai_rows.append({
                            "Column_Target": col,
                            "Button_Title": title,
                            "Prompt_Template": prompt
                        })
                        
        # Legacy fallback
        if not ai_rows:
            if ai_prompt or ps.get("ai_prompt"):
                ai_rows.append({
                    "Column_Target": "explanation",
                    "Button_Title": "Giải thích AI",
                    "Prompt_Template": ai_prompt or ps.get("ai_prompt")
                })
            if ai_prompt_hint or ps.get("ai_prompt_hint"):
                ai_rows.append({
                    "Column_Target": "hint",
                    "Button_Title": "Gợi ý AI",
                    "Prompt_Template": ai_prompt_hint or ps.get("ai_prompt_hint")
                })
            if ai_prompt_mnemonic or ps.get("ai_prompt_mnemonic"):
                ai_rows.append({
                    "Column_Target": "mnemonic",
                    "Button_Title": "Mẹo nhớ AI",
                    "Prompt_Template": ai_prompt_mnemonic or ps.get("ai_prompt_mnemonic")
                })
                
        ai_cols = ["Column_Target", "Button_Title", "Prompt_Template"]
        df_ai = pd.DataFrame(ai_rows, columns=ai_cols) if ai_rows else pd.DataFrame(columns=ai_cols)
        
        # 4. Prepare Audio sheet rows
        audio_rows = []
        raw_configs = ps.get("audio_configs", [])
        if isinstance(raw_configs, list) and raw_configs:
            for ac in raw_configs:
                if isinstance(ac, dict):
                    audio_rows.append({
                        "Config_Name": ac.get("name") or "Audio",
                        "Data_Column": ac.get("data_col") or "front",
                        "Source_Text_Column": ac.get("source_col") or ac.get("text_col", ""),
                        "Target_Audio_URL_Column": ac.get("url_col") or ac.get("audio_url_col", ""),
                        "Language_Or_Voice": ac.get("lang") or ac.get("voice", "multi"),
                        "Speech_Rate": str(ac.get("speech_rate", 1.0)),
                        "Enabled": "TRUE" if ac.get("enabled", True) else "FALSE"
                    })
        elif "audio_pairs" in ps and isinstance(ps["audio_pairs"], list):
            for ap in ps["audio_pairs"]:
                if isinstance(ap, dict):
                    src = ap.get("text_col") or ap.get("audio_content_col", "")
                    url_col = ap.get("audio_url_col", f"{src}_url")
                    lang = ap.get("lang", "multi")
                    audio_rows.append({
                        "Config_Name": f"TTS_{src}",
                        "Data_Column": ap.get("data_col") or src,
                        "Source_Text_Column": src,
                        "Target_Audio_URL_Column": url_col,
                        "Language_Or_Voice": lang,
                        "Speech_Rate": "1.0",
                        "Enabled": "TRUE"
                    })
                    
        # Check front/back audio config
        front_cfg = ps.get("front_audio_config")
        if isinstance(front_cfg, dict) and not any("front" in r["Config_Name"].lower() for r in audio_rows):
            audio_rows.append({
                "Config_Name": "Front Audio",
                "Data_Column": front_cfg.get("data_col", "front"),
                "Source_Text_Column": front_cfg.get("audio_content_col") or front_cfg.get("source_col", "front"),
                "Target_Audio_URL_Column": front_cfg.get("audio_url_col", "front_audio_url"),
                "Language_Or_Voice": front_cfg.get("lang") or front_cfg.get("voice", "ja-JP"),
                "Speech_Rate": str(front_cfg.get("speed", 1.0)),
                "Enabled": "TRUE" if front_cfg.get("enabled", True) else "FALSE"
            })
        back_cfg = ps.get("back_audio_config")
        if isinstance(back_cfg, dict) and not any("back" in r["Config_Name"].lower() for r in audio_rows):
            audio_rows.append({
                "Config_Name": "Back Audio",
                "Data_Column": back_cfg.get("data_col", "back"),
                "Source_Text_Column": back_cfg.get("audio_content_col") or back_cfg.get("source_col", "back"),
                "Target_Audio_URL_Column": back_cfg.get("audio_url_col", "back_audio_url"),
                "Language_Or_Voice": back_cfg.get("lang") or back_cfg.get("voice", "vi-VN"),
                "Speech_Rate": str(back_cfg.get("speed", 1.0)),
                "Enabled": "TRUE" if back_cfg.get("enabled", True) else "FALSE"
            })
            
        audio_cols = ["Config_Name", "Data_Column", "Source_Text_Column", "Target_Audio_URL_Column", "Language_Or_Voice", "Speech_Rate", "Enabled"]
        df_audio = pd.DataFrame(audio_rows, columns=audio_cols) if audio_rows else pd.DataFrame(columns=audio_cols)
        
        # 5. Prepare Collaborators sheet rows
        collab_rows = []
        if collaborators and isinstance(collaborators, list):
            for c in collaborators:
                if isinstance(c, dict):
                    uname = c.get("username") or c.get("email") or ""
                    role = c.get("role") or "editor"
                    if uname:
                        collab_rows.append({
                            "Username_Or_Email": uname,
                            "Role": role
                        })
        collab_cols = ["Username_Or_Email", "Role"]
        df_collab = pd.DataFrame(collab_rows, columns=collab_cols) if collab_rows else pd.DataFrame(columns=collab_cols)

        # 6. Prepare Data sheet rows
        EXCLUDED_CUSTOM_COLS = {
            "id", "item_id", "order_in_container", "front", "back", "explanation", 
            "front_audio_content", "back_audio_content", "front_audio_url", "back_audio_url", 
            "front_img", "back_img", "options", "_formulas", "_formula", "formulas",
            "mẫu_ngữ_pháp", "vùng_cấm_lưu_ý", "quy_ước_vế_sau", "dấu_hiệu_nhận_biết",
            "cặp_dễ_nhầm_lẫn", "lưu_ý_không_sử_dụng", "mẫu_tương_đương", "ràng_buộc_chủ_ngữ",
            "từ_khóa_bắt_cặp", "mã_mẫu", "phản_xạ_3s", "dich_category", "nghĩa_stt", "ví_dụ"
        }

        custom_cols = set()
        for q in cards:
            if hasattr(q, 'others') and q.others:
                others_val = q.others
                if isinstance(others_val, str):
                    try:
                        others_val = json.loads(others_val)
                    except Exception:
                        others_val = {}
                if isinstance(others_val, dict):
                    for k in others_val.keys():
                        k_clean = str(k).strip()
                        if k_clean and k_clean.lower() not in EXCLUDED_CUSTOM_COLS:
                            custom_cols.add(k_clean)

        # Check if the deck or any card has formulas, and detect formula & referenced columns
        has_any_formulas = False
        formula_cols = set()
        referenced_cols = set()

        deck_col_formulas = ps.get("column_formulas") if isinstance(ps, dict) else {}
        if isinstance(deck_col_formulas, dict) and deck_col_formulas:
            has_any_formulas = True
            for tgt_col, f_expr in deck_col_formulas.items():
                if f_expr:
                    formula_cols.add(str(tgt_col).strip().lower())
                    tokens = re.findall(r'\{\{([^}:]+?)(?::\d+)?\}\}', str(f_expr))
                    for tok in tokens:
                        referenced_cols.add(str(tok).strip().lower())

        for q in cards:
            q_forms = getattr(q, 'formulas', None)
            if isinstance(q_forms, str):
                try:
                    q_forms = json.loads(q_forms)
                except Exception:
                    q_forms = None
            others = getattr(q, 'others', None)
            if isinstance(others, str):
                try:
                    others = json.loads(others)
                except Exception:
                    others = {}
            if not isinstance(q_forms, dict) and isinstance(others, dict) and others.get("_formulas"):
                q_forms = others.get("_formulas")
            if isinstance(q_forms, dict) and q_forms:
                has_any_formulas = True
                for tgt_col, f_expr in q_forms.items():
                    if f_expr:
                        formula_cols.add(str(tgt_col).strip().lower())
                        tokens = re.findall(r'\{\{([^}:]+?)(?::\d+)?\}\}', str(f_expr))
                        for tok in tokens:
                            referenced_cols.add(str(tok).strip().lower())

        # Formula takes precedence over referenced
        referenced_cols = {c for c in referenced_cols if c not in formula_cols}

        from openpyxl.utils import get_column_letter

        has_options = any(getattr(q, 'options', None) for q in cards)
        raw_cols = ["id", "front", "back", "front_audio_content", "back_audio_content", "front_audio_url", "back_audio_url", "front_img", "back_img"]
        if has_options:
            raw_cols.extend(["option_a", "option_b", "option_c", "option_d"])
        raw_cols.extend(list(custom_cols))

        # Deduplicate while preserving case
        seen_cols = set()
        unique_cols = []
        for c in raw_cols:
            c_low = c.strip().lower()
            if c_low not in seen_cols:
                seen_cols.add(c_low)
                unique_cols.append(c)

        # Dynamic Priority 1: Sort columns strictly according to deck's configured column_order
        deck_col_order = ps.get("column_order") if isinstance(ps, dict) else []
        if isinstance(deck_col_order, str):
            deck_col_order = [c.strip() for c in deck_col_order.split(",") if c.strip()]
        if not isinstance(deck_col_order, list):
            deck_col_order = []

        deck_order_map = {col.strip().lower(): idx for idx, col in enumerate(deck_col_order) if col}

        def col_sort_priority(col_name: str):
            c_low = col_name.strip().lower()
            if deck_order_map and c_low in deck_order_map:
                return (0, deck_order_map[c_low], col_name)
            return (1, 0, col_name)

        export_cols = sorted(unique_cols, key=col_sort_priority)

        col_name_to_letter = {}
        for idx, col in enumerate(export_cols, start=1):
            letter = get_column_letter(idx)
            col_name_to_letter[col] = letter
            col_name_to_letter[col.lower()] = letter
            col_name_to_letter[col.strip().lower()] = letter
        
        # Prepare rows for Data and Data_Formula
        rows_data = []
        rows_formula = []
        formula_cached_map: Dict[Tuple[str, int], str] = {}

        for idx, q in enumerate(cards, start=1):
            excel_row_num = idx + 1 # Header is row 1
            front_val = getattr(q, 'front', None) or getattr(q, 'content', "") or ""
            back_val = getattr(q, 'back', None) or getattr(q, 'explanation', "") or ""
            
            base_map = {
                "id": getattr(q, 'id', None),
                "front": front_val,
                "back": back_val,
                "front_audio_content": getattr(q, 'front_audio_content', "") or "",
                "back_audio_content": getattr(q, 'back_audio_content', "") or "",
                "front_audio_url": getattr(q, 'front_audio_url', "") or "",
                "back_audio_url": getattr(q, 'back_audio_url', "") or "",
                "front_img": getattr(q, 'front_img', "") or "",
                "back_img": getattr(q, 'back_img', "") or ""
            }

            if has_options:
                options = getattr(q, 'options', []) or []
                for i in range(4):
                    opt_content = options[i].get('content', "") if i < len(options) and isinstance(options[i], dict) else ""
                    base_map[f"option_{chr(97+i)}"] = opt_content

            others = getattr(q, 'others', {})
            if isinstance(others, str):
                try:
                    others = json.loads(others)
                except Exception:
                    others = {}
            if not isinstance(others, dict):
                others = {}

            row = {}
            for col in export_cols:
                if col in base_map:
                    row[col] = base_map[col]
                elif col in others:
                    row[col] = others.get(col, "")
                else:
                    found = False
                    for ok, ov in others.items():
                        if ok.strip().lower() == col.strip().lower():
                            row[col] = ov
                            found = True
                            break
                    if not found:
                        row[col] = ""

            card_formulas = {}
            q_forms = getattr(q, 'formulas', None)
            if isinstance(q_forms, str):
                try:
                    q_forms = json.loads(q_forms)
                except Exception:
                    q_forms = None
            if isinstance(q_forms, dict):
                card_formulas = dict(q_forms)
            elif others.get("_formulas"):
                card_formulas = dict(others.get("_formulas") or {})

            if isinstance(deck_col_formulas, dict):
                for c_col, c_form in deck_col_formulas.items():
                    if c_col not in card_formulas and c_form:
                        card_formulas[c_col] = c_form

            if has_any_formulas:
                row_form = dict(row)
                for col_key, tok_form in card_formulas.items():
                    if col_key in col_name_to_letter:
                        transpiled = transpile_formula(tok_form, excel_row_num, col_name_to_letter)
                        row_form[col_key] = transpiled
                        col_let = col_name_to_letter[col_key]
                        cached_val = row.get(col_key, "")
                        if cached_val:
                            formula_cached_map[(col_let, excel_row_num)] = str(cached_val)
                        row[col_key] = transpiled
                rows_formula.append(row_form)

            rows_data.append(row)
            
        df_data = pd.DataFrame(rows_data, columns=export_cols) if rows_data else pd.DataFrame(columns=export_cols)
        
        # 7. Write all sheets using openpyxl engine
        with pd.ExcelWriter(output, engine='openpyxl') as writer:
            df_info.to_excel(writer, sheet_name="Info", index=False)
            df_data.to_excel(writer, sheet_name="Data", index=False)
            df_practice.to_excel(writer, sheet_name="Practice", index=False)
            df_ai.to_excel(writer, sheet_name="AI_Prompts", index=False)
            df_audio.to_excel(writer, sheet_name="Audio", index=False)
            df_collab.to_excel(writer, sheet_name="Collaborators", index=False)
            raw_custom_tags = ps.get("custom_tags") if isinstance(ps, dict) else None
            if isinstance(raw_custom_tags, dict) and raw_custom_tags:
                df_custom_tags = pd.DataFrame(
                    [{"tag": k, "template": v} for k, v in raw_custom_tags.items()],
                    columns=["tag", "template"]
                )
                df_custom_tags.to_excel(writer, sheet_name="Custom_Tags", index=False)
            if has_any_formulas:
                df_formula = pd.DataFrame(rows_formula, columns=export_cols) if rows_formula else pd.DataFrame(columns=export_cols)
                df_formula.to_excel(writer, sheet_name="Data_Formula", index=False)
                
            wb = writer.book
            wb.calculation.fullCalcOnLoad = True
            wb.calculation.forceFullCalc = True
            wb.calculation.calcMode = 'auto'
            from openpyxl.styles import Font, PatternFill, Alignment, Border, Side

            header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
            body_font = Font(name="Calibri", size=10, color="111827")
            key_font = Font(name="Consolas", size=10, bold=True, color="3730A3")
            thin_border = Border(
                left=Side(style="thin", color="E5E7EB"),
                right=Side(style="thin", color="E5E7EB"),
                top=Side(style="thin", color="E5E7EB"),
                bottom=Side(style="thin", color="E5E7EB")
            )

            sheet_colors = {
                "Info": "4F46E5",        # Indigo
                "Data": "059669",        # Emerald
                "Practice": "2563EB",    # Blue
                "AI_Prompts": "D97706",  # Amber
                "Audio": "0D9488",       # Teal
                "Collaborators": "475569", # Slate
                "Data_Formula": "7C3AED" # Violet
            }

            formula_header_fill = PatternFill(start_color="7C3AED", end_color="7C3AED", fill_type="solid")
            referenced_header_fill = PatternFill(start_color="0284C7", end_color="0284C7", fill_type="solid")
            standard_header_fill = PatternFill(start_color="059669", end_color="059669", fill_type="solid")

            formula_cell_fill = PatternFill(start_color="F5F3FF", end_color="F5F3FF", fill_type="solid")
            referenced_cell_fill = PatternFill(start_color="F0F9FF", end_color="F0F9FF", fill_type="solid")

            body_align = Alignment(horizontal="left", vertical="center", wrap_text=False)
            header_align = Alignment(horizontal="center", vertical="center")

            for sheet_name in wb.sheetnames:
                ws = wb[sheet_name]
                color = sheet_colors.get(sheet_name, "4F46E5")
                default_fill = PatternFill(start_color=color, end_color=color, fill_type="solid")

                if sheet_name in ("Data", "Data_Formula"):
                    ws.row_dimensions[1].height = 28
                    for col_idx, cell in enumerate(ws[1], start=1):
                        cell.font = header_font
                        cell.alignment = header_align
                        if col_idx <= len(export_cols):
                            c_low = export_cols[col_idx - 1].strip().lower()
                            if c_low in formula_cols:
                                cell.fill = formula_header_fill
                            elif c_low in referenced_cols:
                                cell.fill = referenced_header_fill
                            else:
                                cell.fill = standard_header_fill
                        else:
                            cell.fill = standard_header_fill
                else:
                    ws.row_dimensions[1].height = 26
                    for cell in ws[1]:
                        cell.font = header_font
                        cell.fill = default_fill
                        cell.alignment = header_align

                # Skip expensive per-cell border/font/alignment styling on large data sheets (>500 rows)
                if sheet_name in ("Data", "Data_Formula") and ws.max_row > 500:
                    pass
                else:
                    for row in ws.iter_rows(min_row=2, max_row=ws.max_row, min_col=1, max_col=ws.max_column):
                        ws.row_dimensions[row[0].row].height = 20
                        for cell in row:
                            cell.border = thin_border
                            if sheet_name == "Info" and cell.column == 1:
                                cell.font = key_font
                            else:
                                cell.font = body_font
                            cell.alignment = body_align

                            if sheet_name in ("Data", "Data_Formula") and cell.column <= len(export_cols):
                                c_low = export_cols[cell.column - 1].strip().lower()
                                if c_low in formula_cols:
                                    cell.fill = formula_cell_fill
                                elif c_low in referenced_cols:
                                    cell.fill = referenced_cell_fill

                # Auto column width: sample up to 50 rows for fast export on large datasets
                max_check_row = min(ws.max_row, 50)
                for col_idx in range(1, ws.max_column + 1):
                    col_letter = get_column_letter(col_idx)
                    max_len = 0
                    for r_idx in range(1, max_check_row + 1):
                        cell_val = ws.cell(row=r_idx, column=col_idx).value
                        val_str = str(cell_val or '')
                        if '\n' in val_str:
                            val_str = max(val_str.split('\n'), key=len)
                        if len(val_str) > max_len:
                            max_len = len(val_str)
                    ws.column_dimensions[col_letter].width = max(min(max_len + 4, 60), 12)
            
        raw_bytes = output.getvalue()
        if has_any_formulas and formula_cached_map:
            return inject_cached_values(raw_bytes, formula_cached_map)
        return raw_bytes

    @staticmethod
    def generate_template_excel(output_path: Optional[str] = None) -> bytes:
        """
        Generates a comprehensive 6-Sheet Vocaburn Excel Template containing:
        1. Info: Core metadata, creator study defaults, and human-friendly guide.
        2. Data: Japanese N2 vocabulary flashcards with rich custom columns.
        3. Practice: Row-by-row configuration for MCQ, Typing (multi-target), and Listening.
        4. AI_Prompts: Multiline custom prompts for mnemonic, kanji breakdown, and pronunciation.
        5. Audio: TTS configs for Japanese front audio and Vietnamese back audio.
        6. Collaborators: Role-based collaborator management.
        """
        import openpyxl
        from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
        from openpyxl.utils import get_column_letter

        wb = openpyxl.Workbook()

        header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
        section_font = Font(name="Calibri", size=11, bold=True, color="1E1B4B")
        section_fill = PatternFill(start_color="EEF2FF", end_color="EEF2FF", fill_type="solid")
        key_font = Font(name="Consolas", size=10, bold=True, color="3730A3")
        val_font = Font(name="Calibri", size=10, bold=False, color="111827")
        guide_font = Font(name="Calibri", size=10, italic=False, color="4B5563")
        opt_font = Font(name="Consolas", size=9, color="059669")

        thin_border = Border(
            left=Side(style="thin", color="E5E7EB"),
            right=Side(style="thin", color="E5E7EB"),
            top=Side(style="thin", color="E5E7EB"),
            bottom=Side(style="thin", color="E5E7EB")
        )

        # ----------------------------------------------------
        # 1. SHEET: Info (Indigo #4F46E5)
        # ----------------------------------------------------
        ws_info = wb.active
        ws_info.title = "Info"
        info_header_fill = PatternFill(start_color="4F46E5", end_color="4F46E5", fill_type="solid")

        info_headers = [
            "Key",
            "Value",
            "Tên Tiếng Việt",
            "Tùy Chọn Hợp Lệ",
            "Hướng Dẫn & Giải Thích Chi Tiết"
        ]
        ws_info.append(info_headers)
        for col_idx in range(1, 6):
            cell = ws_info.cell(row=1, column=col_idx)
            cell.font = header_font
            cell.fill = info_header_fill
            cell.alignment = Alignment(horizontal="center", vertical="center")
        ws_info.row_dimensions[1].height = 28

        info_rows = [
            # Section 1
            ("--- THÔNG TIN CHUNG BỘ THẺ (General Information) ---", "", "", "", ""),
            ("title", "Từ vựng N2 (From Thảo Lê)", "Tên bộ thẻ", "Văn bản tự do", "BẮT BUỘC: Tiêu đề hiển thị của bộ thẻ flashcard"),
            ("description", "Bộ thẻ luyện thi từ vựng JLPT N2 kèm Kanji, cách nhớ, audio và ví dụ thực tế", "Mô tả bộ thẻ", "Văn bản tự do", "Mô tả tóm tắt nội dung, đối tượng học và mục tiêu"),
            ("category", "Tiếng Nhật", "Danh mục", "General, Tiếng Nhật, Tiếng Anh, Y Khoa...", "Tên danh mục phân loại bộ thẻ (hệ thống tự tạo nếu chưa có)"),
            ("tags", "JLPT, N2, THAOLE", "Thẻ phân loại", "Các từ khóa cách nhau bằng dấu phẩy (,)", "Thẻ tìm kiếm giúp người dùng dễ dàng lọc và khám phá"),
            ("cover_image", "https://images.unsplash.com/photo-1528164344705-475426879c0d", "URL Ảnh bìa", "URL ảnh hợp lệ (jpg, png, webp)", "Ảnh minh họa bìa hiển thị trên danh sách bộ thẻ"),
            ("instruction", "Hãy ghi nhớ Kanji và cách đọc trước khi lật thẻ kiểm tra nghĩa và mẹo nhớ!", "Hướng dẫn học", "Văn bản tự do", "Ghi chú, mẹo hoặc chỉ dẫn của giáo viên dành cho học viên"),
            ("is_public", "TRUE", "Công khai", "TRUE | FALSE", "TRUE: Mọi người đều có thể tìm và học. FALSE: Chỉ riêng bạn xem được"),
            ("time_limit", "0", "Giới hạn thời gian", "Số nguyên (phút), 0 = Không giới hạn", "Thời gian làm bài tối đa khi người học luyện tập bộ thẻ này"),

            # Section 2
            ("--- CÀI ĐẶT HỌC MẶC ĐỊNH ĐẦU VÀO (Creator Study Defaults) ---", "", "", "", ""),
            ("study_learning_mode", "fsrs", "Chế độ học mặc định", "fsrs | skim | memrise", "Chế độ flashcard khởi đầu: fsrs (thuật toán FSRS v6 giãn cách), skim (lướt nhanh), memrise (lặp lại tức thì)"),
            ("disabled_modes", "", "Vô hiệu hóa chế độ", "mcq, typing, audio_mcq, audio_typing, skim, memrise", "Danh sách chế độ muốn tắt cho bộ thẻ này (phân cách bằng dấu phẩy, để trống nếu cho phép tất cả)"),
            ("study_autoplay_audio", "front", "Tự động phát âm thanh", "none | front | back | always", "Tự động phát TTS/Audio: none (tắt), front (mặt trước), back (mặt sau), always (cả hai)"),
            ("study_show_images", "always", "Hiển thị hình ảnh", "always | front | back | none", "Chế độ ảnh: always (luôn hiện), front (chỉ mặt trước), back (chỉ mặt sau), none (ẩn ảnh)"),
            ("study_random_enabled", "FALSE", "Xáo trộn thứ tự thẻ", "TRUE | FALSE", "TRUE: Ngẫu nhiên thứ tự thẻ khi bắt đầu học; FALSE: Theo thứ tự gốc trong bảng"),
            ("study_sfx_enabled", "TRUE", "Âm thanh hiệu ứng", "TRUE | FALSE", "TRUE: Bật âm thanh chúc mừng / âm thanh phản hồi thao tác"),
            ("study_quick_learn_enabled", "FALSE", "Chế độ học nhanh", "TRUE | FALSE", "TRUE: Tự động chuyển thẻ kế tiếp ngay khi người học chọn hoặc đánh giá"),
            ("study_haptic_enabled", "TRUE", "Rung phản hồi (Điện thoại)", "TRUE | FALSE", "TRUE: Rung nhẹ thiết bị khi thao tác trên ứng dụng di động"),
            ("study_show_fsrs", "TRUE", "Nút đánh giá FSRS", "TRUE | FALSE", "TRUE: Hiển thị 4 nút đánh giá FSRS (Again, Hard, Good, Easy)"),
            ("audio_speech_rate", "1.0", "Tốc độ đọc giọng nói", "0.5 đến 2.0 (mặc định 1.0)", "Tốc độ phát âm Text-to-Speech khi luyện tập"),

            # Section 3
            ("--- CẤU HÌNH PHÂN NHÓM BÀI HỌC CON & CỘT ĐỘNG (Sub-lessons & Dynamic Columns) ---", "", "", "", ""),
            ("sub_lesson_enabled", "TRUE", "Bật bài học con (Sub-lessons)", "TRUE | FALSE", "TRUE: Cho phép gom nhóm thẻ theo bài học/chương/unit để người học chọn học từng phần riêng biệt"),
            ("sub_lesson_column", "unit", "Cột phân nhóm bài học", "unit | lesson | chuong | bai...", "Tên cột trong sheet Data chứa tên bài học/unit để hệ thống phân nhóm tự động"),
            ("custom_columns", "unit, pos, cách đọc, hán việt, nghĩa, câu ví dụ, cách đọc câu ví dụ, nghĩa câu ví dụ, english, từ vựng, Cách Nhớ Từ Vựng, Cách nhớ Hán Tự, Cách nhớ cách đọc", "Danh sách cột tùy chỉnh", "Tên cột cách nhau dấu phẩy (,)", "Các cột dữ liệu bổ sung trong sheet Data phục vụ hiển thị và luyện tập"),
            ("insight_columns", "Cách Nhớ Từ Vựng, Cách nhớ Hán Tự, Cách nhớ cách đọc", "Cột thẻ ghi nhớ (Insight)", "Tên cột cách nhau dấu phẩy (,)", "Các cột đặc biệt sẽ hiển thị dưới dạng khung mẹo ghi nhớ (Insight box) khi lật thẻ"),

            # Section 4
            ("--- HƯỚNG DẪN CÁC SHEET CHUYÊN BIỆT (Specialized Sheets Guide) ---", "", "", "", ""),
            ("sheet_practice", "Xem sheet 'Practice'", "Cấu hình luyện tập đa chế độ", "mcq | typing | audio_mcq | audio_typing", "Cấu hình trắc nghiệm (mcq), gõ từ (typing), trắc nghiệm nghe (audio_mcq), chính tả nghe gõ (audio_typing)"),
            ("sheet_ai_prompts", "Xem sheet 'AI_Prompts'", "Cấu hình AI Prompt mẫu", "Mẫu câu lệnh tùy biến", "Viết prompt tự nhiên nhiều dòng cho từng cột kết quả, dùng {tên_cột} để lấy dữ liệu thẻ"),
            ("sheet_audio", "Xem sheet 'Audio'", "Cấu hình Text-to-Speech", "TTS đa ngôn ngữ", "Chỉ định cột văn bản nguồn, ngôn ngữ phát âm và cột chứa file âm thanh"),
            ("sheet_collaborators", "Xem sheet 'Collaborators'", "Cộng tác viên biên tập", "editor | viewer", "Tên tài khoản hoặc email kèm vai trò biên tập viên hoặc người xem"),
            ("sheet_data", "Xem sheet 'Data'", "Bảng dữ liệu thẻ flashcard", "unit, front, back + dynamic cols", "Bảng chứa toàn bộ từ vựng flashcard và các cột tùy chỉnh phong phú")
        ]

        current_row = 2
        for item in info_rows:
            key, val, name_vn, options, guide = item
            if key.startswith("---"):
                ws_info.merge_cells(start_row=current_row, start_column=1, end_row=current_row, end_column=5)
                c = ws_info.cell(row=current_row, column=1, value=key)
                c.font = section_font
                c.fill = section_fill
                c.alignment = Alignment(horizontal="left", vertical="center")
                ws_info.row_dimensions[current_row].height = 22
            else:
                c1 = ws_info.cell(row=current_row, column=1, value=key)
                c1.font = key_font
                c1.border = thin_border
                c1.alignment = Alignment(horizontal="left", vertical="center")

                c2 = ws_info.cell(row=current_row, column=2, value=val)
                c2.font = val_font
                c2.border = thin_border
                c2.alignment = Alignment(horizontal="left", vertical="center")

                c3 = ws_info.cell(row=current_row, column=3, value=name_vn)
                c3.font = guide_font
                c3.border = thin_border
                c3.alignment = Alignment(horizontal="left", vertical="center")

                c4 = ws_info.cell(row=current_row, column=4, value=options)
                c4.font = opt_font
                c4.border = thin_border
                c4.alignment = Alignment(horizontal="left", vertical="center")

                c5 = ws_info.cell(row=current_row, column=5, value=guide)
                c5.font = guide_font
                c5.border = thin_border
                c5.alignment = Alignment(horizontal="left", vertical="center")

                ws_info.row_dimensions[current_row].height = 20
            current_row += 1

        ws_info.column_dimensions["A"].width = 28
        ws_info.column_dimensions["B"].width = 28
        ws_info.column_dimensions["C"].width = 28
        ws_info.column_dimensions["D"].width = 36
        ws_info.column_dimensions["E"].width = 65

        # ----------------------------------------------------
        # 2. SHEET: Data (Emerald #059669)
        # ----------------------------------------------------
        ws_data = wb.create_sheet(title="Data")
        data_header_fill = PatternFill(start_color="059669", end_color="059669", fill_type="solid")

        data_headers = [
            "id",
            "unit",
            "front",
            "back",
            "pos",
            "cách đọc",
            "hán việt",
            "nghĩa",
            "câu ví dụ",
            "cách đọc câu ví dụ",
            "nghĩa câu ví dụ",
            "english",
            "từ vựng",
            "Cách Nhớ Từ Vựng",
            "Cách nhớ Hán Tự",
            "Cách nhớ cách đọc",
            "front_audio_content",
            "back_audio_content",
            "front_audio_url",
            "back_audio_url",
            "front_img",
            "back_img"
        ]

        ws_data.append(data_headers)
        for col_idx in range(1, len(data_headers) + 1):
            cell = ws_data.cell(row=1, column=col_idx)
            cell.font = header_font
            cell.fill = data_header_fill
            cell.alignment = Alignment(horizontal="center", vertical="center")
        ws_data.row_dimensions[1].height = 28

        sample_cards = [
            [
                "",
                "Unit 1: Bước Ngoặt Cuộc Sống",
                "契機",
                "Cơ hội, động cơ, bước ngoặt",
                "Danh từ",
                "けいき",
                "KHẾ CƠ",
                "Cơ hội, động cơ, thời cơ để thay đổi hoặc bắt đầu điều gì đó",
                "転職を契機に、新しい生活を始めた。",
                "てんしょくをけいきに、あたらしいせいかつをはじめた。",
                "Nhân cơ hội chuyển việc, tôi đã bắt đầu một cuộc sống mới.",
                "opportunity, occasion, turning point",
                "契機",
                "KHẾ ước gặp thời CƠ tạo nên bước ngoặt lớn.",
                "Chữ 契 (Khế) gồm chữ Đại và Đao, chữ 機 (Cơ) gồm bộ Mộc và Cơ.",
                "Keiki giống bánh cake: Ăn bánh cake vào thời cơ bước ngoặt.",
                "けいき",
                "Cơ hội, động cơ, bước ngoặt",
                "",
                "",
                "https://images.unsplash.com/photo-1507679799987-c73779587ccf",
                ""
            ],
            [
                "",
                "Unit 1: Bước Ngoặt Cuộc Sống",
                "抱く",
                "Ôm ấp, nuôi dưỡng (ước mơ, hoài bão)",
                "Động từ nhóm 1 (Tha động từ)",
                "いだく",
                "BÃO",
                "Ôm ấp, ấp ủ (hoài bão, ước mơ, cảm xúc hoặc nghi ngờ trong lòng)",
                "大志を抱いて日本へ留学した。",
                "たいしをいだいてにほんへりゅうがくした。",
                "Tôi đã ôm ấp hoài bão lớn sang Nhật Bản du học.",
                "to embrace, to harbor (a feeling, dream)",
                "抱く",
                "BÃO gồm bộ Thủ (tay) và Bao (bao bọc): Dùng tay ôm ấp lấy ước mơ.",
                "Bộ Thủ (扌) + chữ Bao (包).",
                "Idaku: Yêu da cưng nên ôm ấp nuôi dưỡng.",
                "いだく",
                "Ôm ấp, nuôi dưỡng ước mơ",
                "",
                "",
                "",
                ""
            ],
            [
                "",
                "Unit 2: Thử Thách & Vượt Khó",
                "克服",
                "Khắc phục, vượt qua khó khăn",
                "Danh từ, Động từ Suru",
                "こくふく",
                "KHẮC PHỤC",
                "Khắc phục khó khăn, chiến thắng bệnh tật hoặc nhược điểm của bản thân",
                "弱点を克服するために毎日特訓している。",
                "じゃくてんをこくふくするためにまいにちとっくんしている。",
                "Để khắc phục điểm yếu, tôi luyện tập đặc biệt mỗi ngày.",
                "overcome, conquer (difficulties)",
                "克服",
                "KHẮC chế được mọi việc thì người khác sẽ thán PHỤC.",
                "Khắc (克) + Phục (服).",
                "Kokufuku: Cố cùng Phúc sẽ khắc phục được mọi trở ngại.",
                "こくふく",
                "Khắc phục, vượt qua khó khăn",
                "",
                "",
                "",
                ""
            ],
            [
                "",
                "Unit 2: Thử Thách & Vượt Khó",
                "挑む",
                "Thử thách, đương đầu với khó khăn",
                "Động từ nhóm 1 (Tha động từ)",
                "いどむ",
                "THIÊU / KHIÊU",
                "Thử thách, đương đầu với khó khăn, thử nghiệm điều mới mẻ hoặc nguy hiểm",
                "新しい記録に挑む。",
                "あたらしいきろくにいどむ。",
                "Đương đầu thử thách với kỷ lục mới.",
                "to challenge, to tackle",
                "挑む",
                "Tay (扌) cầm Triệu (兆) đồng đi KHIÊU chiến thử thách.",
                "Thủ (扌) + Triệu (兆)",
                "Idomu: Ý đồ mưu đương đầu thử thách mới.",
                "いどむ",
                "Thử thách, đương đầu với khó khăn",
                "",
                "",
                "",
                ""
            ]
        ]

        for r_idx, row_vals in enumerate(sample_cards, start=2):
            for c_idx, val in enumerate(row_vals, start=1):
                cell = ws_data.cell(row=r_idx, column=c_idx, value=val)
                cell.font = val_font
                cell.border = thin_border
                cell.alignment = Alignment(horizontal="left", vertical="center")
            ws_data.row_dimensions[r_idx].height = 20

        for col_idx, h in enumerate(data_headers, start=1):
            col_letter = get_column_letter(col_idx)
            ws_data.column_dimensions[col_letter].width = max(len(h) + 4, 18)

        # ----------------------------------------------------
        # 3. SHEET: Practice (Blue #2563EB)
        # ----------------------------------------------------
        ws_practice = wb.create_sheet(title="Practice")
        practice_header_fill = PatternFill(start_color="2563EB", end_color="2563EB", fill_type="solid")

        practice_headers = [
            "Mode",
            "Question_Column",
            "Answer_Column",
            "Num_Choices",
            "Enabled",
            "Description"
        ]
        ws_practice.append(practice_headers)
        for col_idx in range(1, len(practice_headers) + 1):
            cell = ws_practice.cell(row=1, column=col_idx)
            cell.font = header_font
            cell.fill = practice_header_fill
            cell.alignment = Alignment(horizontal="center", vertical="center")
        ws_practice.row_dimensions[1].height = 28

        sample_practice = [
            ["mcq", "front", "nghĩa", "4", "TRUE", "Trắc nghiệm: Nhìn từ vựng chọn nghĩa tiếng Việt"],
            ["mcq", "nghĩa", "front", "4", "TRUE", "Trắc nghiệm: Nhìn nghĩa tiếng Việt chọn từ vựng tương ứng"],
            ["typing", "nghĩa", "front, từ vựng, cách đọc, english", "", "TRUE", "Gõ từ: Chấp nhận từ vựng, cách đọc hoặc tiếng Anh"],
            ["audio_mcq", "front", "nghĩa", "4", "TRUE", "Trắc nghiệm nghe: Nghe âm thanh từ vựng chọn nghĩa tương ứng"],
            ["audio_typing", "front", "front, cách đọc", "", "TRUE", "Chính tả nghe gõ: Nghe âm thanh gõ lại từ vựng hoặc cách đọc"]
        ]

        for r_idx, row_vals in enumerate(sample_practice, start=2):
            for c_idx, val in enumerate(row_vals, start=1):
                cell = ws_practice.cell(row=r_idx, column=c_idx, value=val)
                cell.font = val_font
                cell.border = thin_border
                cell.alignment = Alignment(horizontal="left", vertical="center")
            ws_practice.row_dimensions[r_idx].height = 20

        for col_idx, h in enumerate(practice_headers, start=1):
            col_letter = get_column_letter(col_idx)
            ws_practice.column_dimensions[col_letter].width = max(len(h) + 4, 20)

        # ----------------------------------------------------
        # 4. SHEET: AI_Prompts (Amber #D97706)
        # ----------------------------------------------------
        ws_ai = wb.create_sheet(title="AI_Prompts")
        ai_header_fill = PatternFill(start_color="D97706", end_color="D97706", fill_type="solid")

        ai_headers = [
            "Column_Target",
            "Button_Title",
            "Prompt_Template"
        ]
        ws_ai.append(ai_headers)
        for col_idx in range(1, len(ai_headers) + 1):
            cell = ws_ai.cell(row=1, column=col_idx)
            cell.font = header_font
            cell.fill = ai_header_fill
            cell.alignment = Alignment(horizontal="center", vertical="center")
        ws_ai.row_dimensions[1].height = 28

        sample_ai_prompts = [
            [
                "Cách Nhớ Từ Vựng",
                "Gợi Ý Cách Nhớ",
                "Từ vựng: {từ vựng}\nCách đọc: {cách đọc}\nHán tự: {hán việt}\nNghĩa: {nghĩa}\n\nHãy giúp tôi tạo cách nhớ từ vựng trên thật sinh động, hài hước và dễ thuộc nhất."
            ],
            [
                "Cách nhớ Hán Tự",
                "Gợi Ý Cách Nhớ Hán Tự",
                "Từ vựng: {từ vựng}\nHán tự: {hán việt}\nNghĩa: {nghĩa}\n\nLƯU Ý QUAN TRỌNG:\n- Nếu từ là TỪ THUẦN KANA, TỪ TƯỢNG HÌNH/TƯỢNG THANH hoặc TỪ NGOẠI LAI (Katakana) KHÔNG CÓ CHỮ HÁN: Hãy xuất 'Từ thuần Kana / không có Hán tự' hoặc để trống. TUYỆT ĐỐI KHÔNG phân tích chữ Hán cho từ không có chữ Hán!\n- Nếu từ CÓ CHỮ HÁN: Phân tích chiết tự các bộ thủ cấu thành chữ Hán và đưa ra câu chuyện ghi nhớ mặt chữ dễ hiểu."
            ],
            [
                "Cách nhớ cách đọc",
                "Mẹo Nhớ Cách Đọc",
                "Từ vựng: {từ vựng}\nCách đọc: {cách đọc}\nNghĩa: {nghĩa}\n\nQUY TẮC BẮT BUỘC (Phương pháp bắc cầu âm thanh):\n1. Tách từ vựng thành các âm tiết rõ ràng (Ví dụ: たっぷり -> tap-pu-ri).\n2. Liên tưởng từng âm tiết đó với âm thanh tiếng Việt vui nhộn, hài hước, ấn tượng, bựa hoặc độc đáo (Ví dụ: 'tap' -> Táp, 'pu' -> Phù / Phúp, 'ri' -> Ri).\n3. Ghép thành một câu chuyện ngắn hoặc hình ảnh sinh động gắn liền trực tiếp với nghĩa '{nghĩa}' để người học đọc một lần là nhớ ngay (Ví dụ: 'Táp một bát bún đầy phù cả mỏ -> Đầy ắp, dồi dào, tràn trề').\nCẤM giải thích lặp lại từ điển khô khan, bắt buộc phải có câu chuyện liên tưởng âm thanh tiếng Việt!"
            ],
            [
                "Quy tắc chuyển âm",
                "Quy Tắc Chuyển Âm",
                "Từ vựng: {từ vựng}\nCách đọc: {cách đọc}\nHán tự: {hán việt}\n\nLƯU Ý:\n- Nếu từ là từ thuần Kana / tượng hình tượng thanh / Katakana không có chữ Hán: Để trống hoặc xuất 'Từ thuần Kana / không áp dụng quy tắc chuyển âm'.\n- Nếu từ có chữ Hán: Chỉ ra quy tắc chuyển âm tương ứng giữa âm Hán Việt và âm đọc Nhật (On/Kun)."
            ],
            [
                "Cụm từ hay dùng",
                "Cụm Từ & Collocations",
                "Từ vựng: {từ vựng}\nNghĩa: {nghĩa}\n\nLiệt kê 2-3 cụm từ (collocations) hoặc cách kết hợp từ phổ biến nhất trong thực tế kèm dịch nghĩa tiếng Việt chuẩn tự nhiên."
            ],
            [
                "Cách sử dụng",
                "Cách Sử Dụng & Sắc Thái",
                "Từ vựng: {từ vựng}\nNghĩa: {nghĩa}\n\nGiải thích ngắn gọn 2-3 dòng về sắc thái sử dụng, ngữ cảnh nên dùng và vùng cấm / lỗi người học Việt Nam hay nhầm lẫn."
            ]
        ]

        for r_idx, row_vals in enumerate(sample_ai_prompts, start=2):
            for c_idx, val in enumerate(row_vals, start=1):
                cell = ws_ai.cell(row=r_idx, column=c_idx, value=val)
                cell.font = val_font
                cell.border = thin_border
                cell.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
            ws_ai.row_dimensions[r_idx].height = 65

        ws_ai.column_dimensions["A"].width = 24
        ws_ai.column_dimensions["B"].width = 26
        ws_ai.column_dimensions["C"].width = 80

        # ----------------------------------------------------
        # 5. SHEET: Audio (Teal #0D9488)
        # ----------------------------------------------------
        ws_audio = wb.create_sheet(title="Audio")
        audio_header_fill = PatternFill(start_color="0D9488", end_color="0D9488", fill_type="solid")

        audio_headers = [
            "Config_Name",
            "Source_Text_Column",
            "Target_Audio_URL_Column",
            "Language_Or_Voice",
            "Speech_Rate",
            "Enabled"
        ]
        ws_audio.append(audio_headers)
        for col_idx in range(1, len(audio_headers) + 1):
            cell = ws_audio.cell(row=1, column=col_idx)
            cell.font = header_font
            cell.fill = audio_header_fill
            cell.alignment = Alignment(horizontal="center", vertical="center")
        ws_audio.row_dimensions[1].height = 28

        sample_audio = [
            ["Front Audio (Tiếng Nhật)", "cách đọc", "front_audio_url", "ja-JP", "1.0", "TRUE"],
            ["Back Audio (Tiếng Việt)", "nghĩa", "back_audio_url", "vi-VN", "1.0", "TRUE"]
        ]

        for r_idx, row_vals in enumerate(sample_audio, start=2):
            for c_idx, val in enumerate(row_vals, start=1):
                cell = ws_audio.cell(row=r_idx, column=c_idx, value=val)
                cell.font = val_font
                cell.border = thin_border
                cell.alignment = Alignment(horizontal="left", vertical="center")
            ws_audio.row_dimensions[r_idx].height = 20

        for col_idx, h in enumerate(audio_headers, start=1):
            col_letter = get_column_letter(col_idx)
            ws_audio.column_dimensions[col_letter].width = max(len(h) + 4, 22)

        # ----------------------------------------------------
        # 6. SHEET: Collaborators (Slate #475569)
        # ----------------------------------------------------
        ws_collab = wb.create_sheet(title="Collaborators")
        collab_header_fill = PatternFill(start_color="475569", end_color="475569", fill_type="solid")

        collab_headers = [
            "Username_Or_Email",
            "Role"
        ]
        ws_collab.append(collab_headers)
        for col_idx in range(1, len(collab_headers) + 1):
            cell = ws_collab.cell(row=1, column=col_idx)
            cell.font = header_font
            cell.fill = collab_header_fill
            cell.alignment = Alignment(horizontal="center", vertical="center")
        ws_collab.row_dimensions[1].height = 28

        sample_collab = [
            ["thaole_sensei", "editor"],
            ["trogiang_viet", "viewer"]
        ]

        for r_idx, row_vals in enumerate(sample_collab, start=2):
            for c_idx, val in enumerate(row_vals, start=1):
                cell = ws_collab.cell(row=r_idx, column=c_idx, value=val)
                cell.font = val_font
                cell.border = thin_border
                cell.alignment = Alignment(horizontal="left", vertical="center")
            ws_collab.row_dimensions[r_idx].height = 20

        ws_collab.column_dimensions["A"].width = 30
        ws_collab.column_dimensions["B"].width = 16

        out_stream = BytesIO()
        wb.save(out_stream)
        tmpl_bytes = out_stream.getvalue()

        if output_path:
            with open(output_path, "wb") as f:
                f.write(tmpl_bytes)

        return tmpl_bytes

