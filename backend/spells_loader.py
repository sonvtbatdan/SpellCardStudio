"""Excel spell loader, smart stat extractor, auto-art matcher, and Excel exporter."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import openpyxl

_STAT_PATTERNS: List[Tuple[re.Pattern[str], str, str]] = [
    (re.compile(r"\bDeal\s+(\d+)\s+damage\b", re.I), "{v}", "card_icons/v2/damage.png"),
    (re.compile(r"\bGain\s+(\d+)\s+Shield\b", re.I), "+{v}", "card_icons/v2/shield.png"),
    (re.compile(r"\bApply\s+(\d+)\s+Burn\b", re.I), "+{v}", "card_icons/v2/burn_ignited.png"),
    (re.compile(r"\bHeal\s+(\d+)\b", re.I), "+{v}", "card_icons/v2/heal.png"),
    (re.compile(r"\bGain\s+(\d+)\s+Dodge\b", re.I), "+{v}", "card_icons/v2/evasion_dodge.png"),
    (re.compile(r"\bCharge\s+(\d+)\b", re.I), "+{v}", "card_icons/v2/charge.png"),
    (re.compile(r"\bApply\s+(\d+)\s+Expose\b", re.I), "+{v}", "card_icons/v2/Icon Expose.png"),
    (re.compile(r"\bApply\s+(\d+)\s+Stun\b", re.I), "+{v}", "card_icons/v2/stun_stunned.png"),
    (re.compile(r"\bApply\s+(\d+)\s+Weakened\b", re.I), "+{v}", "card_icons/v2/weaken_weakened.png"),
    (re.compile(r"\bApply\s+(\d+)\s+Vulnerable\b", re.I), "+{v}", "card_icons/v2/vulnerable.png"),
    (re.compile(r"\bGain\s+(\d+)\s+Power\b", re.I), "+{v}", "card_icons/v2/power.png"),
    (re.compile(r"\bGain\s+(\d+)\s+Thorns\b", re.I), "+{v}", "card_icons/v2/thorns.png"),
    (re.compile(r"\bInfuse\s+(\d+)\b", re.I), "+{v}", "card_icons/v2/Icon Infuse.png"),
]

_COOLDOWN_RE = re.compile(r"\bCooldown\s+(\d+)\b\.?", re.I)
_REPEATABLE_RE = re.compile(r"\bRepeatable\s+(\d+)\b\.?", re.I)
_DURABILITY_RE = re.compile(r"\bDurability\s+(\d+)\b\.?", re.I)
_CHARGE_RE = re.compile(r"(?:\bCharge\s+(\d+)\b|\bAt\s+(\d+)\s+Charges?\b)", re.I)
_TS_SUFFIX_RE = re.compile(r"_\d{8}_\d{6}$")

# Existing 6 demo art/bg files in Workplace/spell_art mapped to representative spells
_DEMO_ART_ALIASES: Dict[str, str] = {
    "still_lake": "moonlightonastilllake",
    "spark": "fireball",
    "fire_storm": "fireball",
    "freeze": "glacier",
    "flagellum_of_the_first_apostle": "meteor",
    "aoles_grace": "aurora",
    "gone_like_the_wind": "whisper",
}


def _norm_key(text: str) -> str:
    cleaned = _TS_SUFFIX_RE.sub("", text.strip())
    cleaned = re.sub(r"\s+bg$", "", cleaned, flags=re.I)
    return re.sub(r"[^a-z0-9]", "", cleaned.lower())


_SLOT_STAT_RULES: List[Tuple[re.Pattern[str], str, str]] = [
    (re.compile(r"^(.+?)\s+Damage$", re.I), "damage", "card_icons/v2/damage.png"),
    (re.compile(r"^([+-]?\d+)\s+Burn(?:\s+\(Self\))?$", re.I), "burn", "card_icons/v2/burn_ignited.png"),
    (re.compile(r"^([+-]?\d+)\s+Weakened$", re.I), "weakened", "card_icons/v2/weaken_weakened.png"),
    (re.compile(r"^([+-]?\d+)\s+Thorns$", re.I), "thorns", "card_icons/v2/thorns.png"),
    (re.compile(r"^([+-]?\d+)\s+Dodge$", re.I), "dodge", "card_icons/v2/evasion_dodge.png"),
    (re.compile(r"^([+-]?\d+)\s+Shield$", re.I), "shield", "card_icons/v2/shield.png"),
    (re.compile(r"^([+-]?\d+)\s+(?:Might|Power)$", re.I), "might", "card_icons/v2/power.png"),
    (re.compile(r"^([+-]?\d+)\s+Expose$", re.I), "expose", "card_icons/v2/Icon Expose.png"),
    (re.compile(r"^([+-]?\d+)\s+Stun(?:\s+\(Self\))?$", re.I), "stun", "card_icons/v2/stun_stunned.png"),
    (re.compile(r"^([+-]?\d+)\s+Max\s+HP$", re.I), "self_max_hp", "card_icons/v2/heal.png"),
    (re.compile(r"^([+-]?\d+)\s+HP$", re.I), "hp", "card_icons/v2/heal.png"),
    (re.compile(r"^([+-]?\d+)\s+Vulnerable(?:\s+\(Self\))?$", re.I), "vulnerable", "card_icons/v2/vulnerable.png"),
    (re.compile(r"^([+-]?\d+)\s+Marble$", re.I), "marble", "card_icons/v2/Icon Infuse.png"),
    (re.compile(r"^([+-]?\d+)\s+Charge$", re.I), "charge", "card_icons/v2/charge.png"),
    (re.compile(r"^([+-]?\d+)\s+Durability$", re.I), "durability", "card_icons/v2/Icon Durability.png"),
    (re.compile(r"^([+-]?\d+)\s+Cooldown$", re.I), "cooldown", "card_icons/v2/Icon Cooldown.png"),
    (re.compile(r"^([+-]?\d+)\s+Repeatable$", re.I), "repeatable", "card_icons/v2/repeatable.png"),
]


def _parse_slot_cell(raw_val: Any) -> Dict[str, Any]:
    raw = "" if raw_val is None else str(raw_val).strip()
    if not raw or raw.upper() == "N/A":
        return {"value": "", "icon": "", "kind": "", "raw": ""}
    low = raw.lower()
    if low == "ephemeral":
        return {"value": "", "icon": "card_icons/v2/Icon Ephemeral.png", "kind": "ephemeral", "raw": raw}
    if low == "self-replace":
        return {"value": "", "icon": "card_icons/v2/Icon Self-replace.png", "kind": "self_replace", "raw": raw}
    for pat, kind, icon in _SLOT_STAT_RULES:
        m = pat.match(raw)
        if m:
            val = m.group(1).strip()
            if kind == "hp":
                if val.startswith("-"):
                    return {"value": val, "icon": "card_icons/v2/damage.png", "kind": "self_hp", "raw": raw}
                return {"value": val, "icon": "card_icons/v2/heal.png", "kind": "heal", "raw": raw}
            return {"value": val, "icon": icon, "kind": kind, "raw": raw}
    return {"value": raw, "icon": "", "kind": "custom", "raw": raw}


def parse_spell_stats(effect: str, category: str) -> Dict[str, Any]:
    text = (effect or "").strip()
    primary: Dict[str, Any] = {"value": "", "icon": ""}

    for pat, fmt, icon in _STAT_PATTERNS:
        m = pat.search(text)
        if m:
            primary = {"value": fmt.format(v=m.group(1)), "icon": icon}
            break

    if not primary["icon"]:
        cat = (category or "").lower()
        if cat == "offensive":
            primary["icon"] = "card_icons/v2/Icon Category Offensive.png"
        elif cat == "defensive":
            primary["icon"] = "card_icons/v2/Icon Category Defensive.png"
        elif cat == "utility":
            primary["icon"] = "card_icons/v2/Icon Category Utility.png"

    secondary: Dict[str, Any] = {"value": "", "icon": "", "kind": ""}
    m_cd = _COOLDOWN_RE.search(text)
    m_rep = _REPEATABLE_RE.search(text)
    if m_cd:
        secondary = {"value": m_cd.group(1), "icon": "card_icons/v2/Icon Cooldown.png", "kind": "cooldown"}
    elif m_rep:
        secondary = {"value": m_rep.group(1), "icon": "card_icons/v2/repeatable.png", "kind": "repeatable"}

    tertiary: Dict[str, Any] = {"value": "", "icon": "", "kind": ""}
    m_dur = _DURABILITY_RE.search(text)
    if m_dur:
        tertiary = {"value": m_dur.group(1), "icon": "card_icons/v2/Icon Durability.png", "kind": "durability"}

    m_chg = _CHARGE_RE.search(text)
    has_dur = bool(m_dur)
    has_chg = bool(m_chg)
    tube_mode = "both" if (has_dur and has_chg) else ("durability" if has_dur else ("charge" if has_chg else "none"))

    clean = _COOLDOWN_RE.sub("", text)
    clean = _REPEATABLE_RE.sub("", clean)
    clean = _DURABILITY_RE.sub("", clean)
    clean = re.sub(r"\s{2,}", " ", clean).strip()
    clean = re.sub(r"\s+\.", ".", clean).strip()

    return {
        "primaryStat": primary,
        "secondaryStat": secondary,
        "tertiaryStat": tertiary,
        "cleanEffect": clean if clean else text,
        "hasDurability": has_dur,
        "durabilityValue": m_dur.group(1) if m_dur else "",
        "hasCharge": has_chg,
        "chargeValue": (m_chg.group(1) or m_chg.group(2)) if m_chg else "",
        "tubeMode": tube_mode,
    }


def _scan_art_v3_map(workplace_dir: Path) -> Dict[str, str]:
    out: Dict[str, str] = {}
    d = workplace_dir / "spell_art" / "src_art" / "Spell art V3"
    if d.is_dir():
        for p in sorted(d.glob("*.png")):
            out[_norm_key(p.stem)] = "/api/asset/workplace/" + quote("spell_art/src_art/Spell art V3/" + p.name)
    return out


def _scan_art_map(workplace_dir: Path, uploads_dir: Optional[Path] = None) -> Tuple[Dict[str, str], Dict[str, str]]:
    art_map: Dict[str, str] = {}
    bg_map: Dict[str, str] = {}

    simple_bg_dir = workplace_dir / "spell_bg_simple"
    if simple_bg_dir.is_dir():
        for p in sorted(simple_bg_dir.glob("*.png")):
            rel = "spell_bg_simple/" + p.name
            url = "/api/asset/workplace/" + quote(rel)
            bg_map[_norm_key(p.stem)] = url

    bg_dir = workplace_dir / "spell_art" / "src_bg" / "Spell bg"
    if bg_dir.is_dir():
        for p in sorted(bg_dir.glob("*.png")):
            rel = "spell_art/src_bg/Spell bg/" + p.name
            url = "/api/asset/workplace/" + quote(rel)
            bg_map.setdefault(_norm_key(p.stem), url)

    if uploads_dir is not None:
        up_art = uploads_dir / "art"
        if up_art.is_dir():
            for p in sorted(up_art.glob("*.png")):
                art_map.setdefault(_norm_key(p.stem), "/api/asset/uploads/art/" + quote(p.name))
        up_bg = uploads_dir / "bg"
        if up_bg.is_dir():
            for p in sorted(up_bg.glob("*.png")):
                bg_map.setdefault(_norm_key(p.stem), "/api/asset/uploads/bg/" + quote(p.name))

    return art_map, bg_map


def _to_int(val: Any) -> int:
    try:
        return int(val or 0)
    except Exception:
        return 0


def load_spells(xlsx_path: str | Path, workplace_dir: str | Path, uploads_dir: Optional[str | Path] = None) -> List[Dict[str, Any]]:
    xp = Path(xlsx_path)
    wp = Path(workplace_dir)
    up = Path(uploads_dir) if uploads_dir else None

    if not xp.exists():
        raise FileNotFoundError(f"Spells Excel file not found: {xp}")

    wb = openpyxl.load_workbook(xp, data_only=True)
    sheet_name = "Spells" if "Spells" in wb.sheetnames else wb.sheetnames[0]
    ws = wb[sheet_name]
    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        return []

    headers = [str(h).strip() if h is not None else "" for h in rows[0]]
    col_idx = {h: i for i, h in enumerate(headers) if h}

    def get_col(row: Tuple[Any, ...], *names: str) -> Any:
        for n in names:
            idx = col_idx.get(n)
            if idx is not None and idx < len(row):
                return row[idx]
        return None

    art_map, bg_map = _scan_art_map(wp, up)
    art_v3_map = _scan_art_v3_map(wp)
    is_four_slot = ("Slot 1 (Combat 1)" in col_idx) or ("Slot 1" in col_idx)
    spells: List[Dict[str, Any]] = []

    for r in rows[1:]:
        name_raw = get_col(r, "Name")
        id_raw = get_col(r, "Id", "ID", "id")
        if not name_raw or not id_raw:
            continue

        name = str(name_raw).strip()
        spell_id = str(id_raw).strip()
        pattern = str(get_col(r, "Pattern") or "").strip()
        code = str(get_col(r, "code", "Code") or "").strip().upper()
        fire = _to_int(get_col(r, "Fire"))
        water = _to_int(get_col(r, "Water"))
        air = _to_int(get_col(r, "Air"))

        if not code and pattern:
            parts = [p.strip().lower() for p in re.split(r"[→\->,]+", pattern) if p.strip()]
            code = "".join({"fire": "F", "water": "W", "air": "A", "wind": "A"}.get(p, "") for p in parts)

        rarity = str(get_col(r, "Rarity") or "Common").strip()
        category = str(get_col(r, "Category") or "Utility").strip()
        stype = str(get_col(r, "Type") or "Spell").strip()
        flavor = str(get_col(r, "Flavor") or "").strip()

        if is_four_slot:
            slot1 = _parse_slot_cell(get_col(r, "Slot 1 (Combat 1)", "Slot 1"))
            slot2 = _parse_slot_cell(get_col(r, "Slot 2 (Combat 2)", "Slot 2"))
            slot3 = _parse_slot_cell(get_col(r, "Slot 3 (Combat 3)", "Slot 3"))
            slot4 = _parse_slot_cell(get_col(r, "Slot 4 (Meta)", "Slot 4"))
            clean_effect = str(get_col(r, "Effect") or "").strip()
            original_text = str(get_col(r, "Original Text", "Effect (as on the card)") or "").strip()
            effect = original_text or clean_effect
            target = str(get_col(r, "Target") or "").strip()
            review_note = str(get_col(r, "Review Note") or "").strip()

            has_dur = slot4["kind"] == "durability"
            dur_val = slot4["value"] if has_dur else ""
            has_chg = slot3["kind"] == "charge"
            chg_val = slot3["value"] if has_chg else ""
            tube_mode = "both" if (has_dur and has_chg) else ("durability" if has_dur else ("charge" if has_chg else "none"))
            cooldown = _to_int(slot4["value"]) if slot4["kind"] == "cooldown" else None
        else:
            cd_raw = get_col(r, "Cooldown")
            cooldown = _to_int(cd_raw) if cd_raw not in (None, "") else None
            effect = str(get_col(r, "Effect (as on the card)", "Effect") or "").strip()
            stats = parse_spell_stats(effect, category)
            if cooldown is not None and not stats["secondaryStat"]["value"]:
                stats["secondaryStat"] = {
                    "value": str(cooldown),
                    "icon": "card_icons/v2/Icon Cooldown.png",
                    "kind": "cooldown",
                }
            empty_slot = {"value": "", "icon": "", "kind": "", "raw": ""}
            slot1 = {**empty_slot, **stats["primaryStat"], "raw": ""} if stats["primaryStat"].get("value") else dict(empty_slot)
            slot2 = dict(empty_slot)
            slot3 = dict(empty_slot)
            slot4 = (
                {**stats["tertiaryStat"], "raw": ""}
                if stats["tertiaryStat"].get("value")
                else ({**stats["secondaryStat"], "raw": ""} if stats["secondaryStat"].get("value") else dict(empty_slot))
            )
            clean_effect = stats["cleanEffect"]
            target = ""
            review_note = ""
            has_dur = stats["hasDurability"]
            dur_val = stats["durabilityValue"]
            has_chg = stats["hasCharge"]
            chg_val = stats["chargeValue"]
            tube_mode = stats["tubeMode"]

        k_name = _norm_key(name)
        k_id = _norm_key(spell_id)
        alias_key = _DEMO_ART_ALIASES.get(spell_id, "")
        matched_art_v3 = art_v3_map.get(k_name) or art_v3_map.get(k_id) or ""
        matched_art = matched_art_v3 or art_map.get(k_name) or art_map.get(k_id) or (art_map.get(alias_key, "") if alias_key else "")
        matched_bg = bg_map.get(k_name) or bg_map.get(k_id) or (bg_map.get(alias_key, "") if alias_key else "")

        spells.append(
            {
                "id": spell_id,
                "name": name,
                "pattern": pattern,
                "code": code,
                "patternLength": len(code) if code else (fire + water + air),
                "rarity": rarity,
                "category": category,
                "type": stype,
                "target": target,
                "fire": fire,
                "water": water,
                "air": air,
                "cooldown": cooldown,
                "effect": effect,
                "cleanEffect": clean_effect,
                "flavor": flavor,
                "reviewNote": review_note,
                "slot1Stat": slot1,
                "slot2Stat": slot2,
                "slot3Stat": slot3,
                "slot4Stat": slot4,
                "hasDurability": has_dur,
                "durabilityValue": dur_val,
                "hasCharge": has_chg,
                "chargeValue": chg_val,
                "tubeMode": tube_mode,
                "matchedArt": matched_art,
                "matchedArtV3": matched_art_v3,
                "matchedBg": matched_bg,
            }
        )

    return spells


def _format_slot_export(stat: Any) -> str:
    if not isinstance(stat, dict):
        return "N/A"
    val = str(stat.get("value") or "").strip()
    raw = str(stat.get("raw") or "").strip()
    kind = str(stat.get("kind") or "").strip()
    if not val and not stat.get("icon"):
        return "N/A"
    if raw and (not val or raw.startswith(val)):
        return raw
    kind_labels = {
        "damage": "Damage", "burn": "Burn", "weakened": "Weakened", "thorns": "Thorns", "dodge": "Dodge",
        "shield": "Shield", "might": "Might", "expose": "Expose", "stun": "Stun",
        "heal": "HP", "self_hp": "HP", "self_max_hp": "Max HP", "vulnerable": "Vulnerable",
        "marble": "Marble", "charge": "Charge",
        "durability": "Durability", "cooldown": "Cooldown", "repeatable": "Repeatable",
        "ephemeral": "Ephemeral", "self_replace": "Self-replace",
    }
    if kind in ("ephemeral", "self_replace"):
        return kind_labels[kind]
    lbl = kind_labels.get(kind, "")
    return f"{val} {lbl}".strip() if (val and lbl) else (val or raw or "N/A")


def export_spells_excel(spells: List[Dict[str, Any]], spell_edits: Dict[str, Any], output_path: Path) -> Path:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Spells"
    headers = [
        "Name", "Pattern", "Length", "Rarity", "Category",
        "Fire", "Water", "Air", "Type", "Target",
        "Slot 1 (Combat 1)", "Slot 2 (Combat 2)", "Slot 3 (Combat 3)", "Slot 4 (Meta)",
        "Effect", "Original Text", "Id", "code", "Review Note",
    ]
    ws.append(headers)

    for sp in spells:
        ed = spell_edits.get(sp["id"], {}) if isinstance(spell_edits, dict) else {}
        merged = dict(sp)
        if isinstance(ed, dict):
            for k, v in ed.items():
                if isinstance(v, dict) and isinstance(merged.get(k), dict):
                    merged[k] = {**merged[k], **v}
                else:
                    merged[k] = v
        code = str(merged.get("code") or "").upper()
        fire = code.count("F") if code else _to_int(merged.get("fire"))
        water = code.count("W") if code else _to_int(merged.get("water"))
        air = code.count("A") if code else _to_int(merged.get("air"))
        pattern = merged.get("pattern") or " → ".join(
            {"F": "Fire", "W": "Water", "A": "Air"}.get(ch, ch) for ch in code
        )
        ws.append([
            merged.get("name", ""),
            pattern,
            len(code) if code else (fire + water + air),
            merged.get("rarity", "Common"),
            merged.get("category", "Utility"),
            fire,
            water,
            air,
            merged.get("type", "Spell"),
            merged.get("target", "") or "N/A",
            _format_slot_export(merged.get("slot1Stat")),
            _format_slot_export(merged.get("slot2Stat")),
            _format_slot_export(merged.get("slot3Stat")),
            _format_slot_export(merged.get("slot4Stat")),
            merged.get("cleanEffect", ""),
            merged.get("effect", ""),
            merged.get("id", ""),
            code,
            merged.get("reviewNote", ""),
        ])

    wb.save(output_path)
    return output_path
