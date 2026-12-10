"""Shared SpellCardStudio -> Behind The Curtain game data & incremental asset compiler."""

from __future__ import annotations

import shutil
import hashlib
import json
import math
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import unquote

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

from backend.assets_index import measure_frame_metrics
from backend.config import (
    DEFAULT_PATHS,
    STUDIO_CARD_FRAME_V2_DIR,
    STUDIO_WORKPLACE_DIR,
    SYNC_CACHE_FILE,
    UPLOADS_DIR,
    ensure_dirs,
)
from backend.spells_loader import load_spells
from backend.state_store import load_state

CARD_W = 624
CARD_H = 1000
CANVAS_SCALE = 0.72
FRAME_OUT_SIZE = (450, 720)
DESC_BG_OUT_SIZE = (416, 140)
TITLE_OUT_H = 84
LETTER_OUT_H = 84
NUMBER_OUT_H = 96
ICON_MAX_DIM = 128

DEFAULT_ICON_MAP = {
    "damage": "damage.png",
    "burn": "burn_ignited.png",
    "weakened": "weaken_weakened.png",
    "dodge": "evasion_dodge.png",
    "thorns": "thorns.png",
    "shield": "shield.png",
    "expose": "Icon Expose.png",
    "stun": "stun_stunned.png",
    "might": "power.png",
    "heal": "heal.png",
    "vulnerable": "vulnerable.png",
    "self_hp": "damage.png",
    "self_max_hp": "heal.png",
    "marble": "Icon Infuse.png",
    "charge": "charge.png",
    "durability": "Icon Durability.png",
    "repeatable": "repeatable.png",
    "cooldown": "Icon Cooldown.png",
    "self_replace": "Icon Self-replace.png",
    "ephemeral": "Icon Ephemeral.png",
}

INLINE_CORE_ICONS = ["damage.png", "shield.png", "heal.png"]

FIXED_NAME_IDS = {
    "lazer beam": "laser_beam",
    "flame of vengance": "flame_of_vengeance",
    "fevor of the first apostle": "fervor_of_the_first_apostle",
    "lugwid's inspiration": "ludwigs_inspiration",
    "knivel's innocent": "knivels_innocence",
    "all-out": "all_out",
    "forgery": "alchemy",
    "cleansing flame": "desperate_drop",
    "hemomancy": "embracing_the_pain",
    "crown of thorns": "flame_of_vengeance",
}

DEFAULT_UNIQUE_IDS = {"a_brothers_cleverness", "bite", "ghost_of_the_well"}


def resolve_game_dir(paths: Optional[Dict[str, Any]] = None) -> Path:
    p = paths or {}
    raw = str(p.get("game_dir") or "").strip()
    if raw and Path(raw).is_dir():
        return Path(raw)
    wp_raw = str(p.get("workplace_dir") or "").strip()
    if wp_raw:
        wp = Path(wp_raw)
        cand = wp.parent.parent if wp.name.lower() == "workplace" else None
        if cand and (cand / "project.godot").is_file():
            return cand
    return Path(DEFAULT_PATHS["game_dir"])


def _id_of(name: str) -> str:
    low = name.strip().lower()
    if low in FIXED_NAME_IDS:
        return FIXED_NAME_IDS[low]
    return re.sub(r"[^a-z0-9]+", "_", low.replace("'", "")).strip("_")


def _title_rarity(rar: str) -> str:
    low = str(rar or "common").strip().lower()
    if low == "legendary":
        return "Legendary"
    if low == "rare":
        return "Rare"
    if low == "unique":
        return "Unique"
    return "Common"


def _deep_merge(base: Dict[str, Any], ov: Dict[str, Any]) -> Dict[str, Any]:
    out = json.loads(json.dumps(base))
    for k, v in (ov or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def _file_sig(p: Optional[Path]) -> str:
    if p is None or not p.is_file():
        return "missing"
    st = p.stat()
    return f"{p.resolve()}|{st.st_mtime_ns}|{st.st_size}"


def _hash_payload(payload: Any) -> str:
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return hashlib.sha1(raw).hexdigest()


def _load_sync_cache() -> Dict[str, str]:
    ensure_dirs()
    if not SYNC_CACHE_FILE.is_file():
        return {}
    try:
        data = json.loads(SYNC_CACHE_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_sync_cache(cache: Dict[str, str]) -> None:
    ensure_dirs()
    tmp = Path(str(SYNC_CACHE_FILE) + ".tmp")
    tmp.write_text(json.dumps(cache, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, SYNC_CACHE_FILE)


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = Path(str(path) + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def _parse_str_list_const(txt: str, names: Tuple[str, ...]) -> List[str]:
    for nm in names:
        m = re.search(rf"const\s+{nm}\s*:=\s*\[(.*?)\]", txt, re.S)
        if m:
            return re.findall(r'"([^"]+)"', m.group(1))
    return []


def _parse_marble_cards_gd(gd_path: Path) -> Dict[str, Any]:
    """Parse MarbleCards base definitions from scripts/marbles/marble_cards.gd."""
    if not gd_path.is_file():
        return {"cards": {}, "shorten": [], "start": [], "burn": [], "damage": []}
    txt = gd_path.read_text(encoding="utf-8")
    m = re.search(r"const\s+(?:BASE_C|C)\s*:=\s*\{(.*?)\n\}", txt, re.S)
    cards: Dict[str, Dict[str, Any]] = {}
    if m:
        for line in m.group(1).splitlines():
            s = line.strip()
            if not s or s.startswith("#"):
                continue
            code_part = s.split("  #", 1)[0].rstrip(",")
            km = re.match(r'^"([a-z0-9_]+)":\s*(\{.*\})$', code_part)
            if not km:
                continue
            cid = km.group(1)
            val_str = re.sub(r"\bINF\b", "99", km.group(2))
            try:
                cards[cid] = json.loads(val_str)
            except Exception:
                continue
    return {
        "cards": cards,
        "shorten": _parse_str_list_const(txt, ("BASE_SHORTEN", "SHORTEN")),
        "start": _parse_str_list_const(txt, ("START",)),
        "burn": _parse_str_list_const(txt, ("BASE_BURN_CARDS", "BURN_CARDS")),
        "damage": _parse_str_list_const(txt, ("BASE_DAMAGE_CARDS", "DAMAGE_CARDS")),
    }


def _load_hp_spell_json(json_path: Path) -> Tuple[Dict[str, List[str]], Dict[str, str]]:
    texts: Dict[str, List[str]] = {}
    rarities: Dict[str, str] = {}
    if not json_path.is_file():
        return texts, rarities
    data = json.loads(json_path.read_text(encoding="utf-8"))
    for item in (data.get("spells", []) + data.get("more_cards", [])):
        nm = str(item.get("name", "")).strip()
        if not nm:
            continue
        cid = _id_of(nm)
        sid = str(item.get("id", "")).strip() or cid
        base = str(item.get("text", "")).strip()
        ups = [str(u).strip() for u in (item.get("upgrades") or [])]
        lv = [base] + ups
        while len(lv) < 3:
            lv.append(lv[-1] if lv else "")
        texts[cid] = lv[:3]
        texts[sid] = lv[:3]

        note = str(item.get("notes", "")).strip().lower()
        if "legend" in note or "lengend" in note:
            rarities[cid] = "legendary"
            rarities[sid] = "legendary"
        elif note.startswith("rare"):
            rarities[cid] = "rare"
            rarities[sid] = "rare"
    return texts, rarities


def _infer_category(cid: str, p0: Dict[str, Any], damage_cards: set[str]) -> str:
    if cid in damage_cards or "d" in p0 or "burn" in p0:
        return "Offensive"
    if any(k in p0 for k in ("shield", "heal", "thorns", "dodge")):
        return "Defensive"
    return "Utility"


def load_game_base_cards(game_dir: Path) -> Dict[str, Dict[str, Any]]:
    """Return authoritative base 3-level gameplay records for all MarbleCards in the game."""
    parsed = _parse_marble_cards_gd(game_dir / "scripts" / "marbles" / "marble_cards.gd")
    hp_texts, hp_rar = _load_hp_spell_json(game_dir / "data" / "HP_spell_new.json")

    shorten_set = set(parsed["shorten"])
    start_set = set(parsed["start"])
    damage_set = set(parsed["damage"])

    out: Dict[str, Dict[str, Any]] = {}
    for cid, entry in parsed["cards"].items():
        l_raw: List[Dict[str, Any]] = entry.get("L") or [{}, {}, {}]
        t_list = hp_texts.get(cid) or ["", "", ""]
        if cid == "ghost_of_the_well" and not any(t_list):
            t_list = [
                "Heal 3. Apply 3 Weakened to yourself.",
                "Heal 5. Apply 2 Weakened to yourself.",
                "Heal 7.",
            ]
        levels: List[Dict[str, Any]] = []
        for idx in range(3):
            plv = dict(l_raw[idx]) if idx < len(l_raw) and isinstance(l_raw[idx], dict) else {}
            txt = t_list[idx] if idx < len(t_list) else (t_list[-1] if t_list else "")
            levels.append({"params": plv, "text": txt})

        is_power = bool(entry.get("power", False))
        rar_low = hp_rar.get(cid, "common")
        if rar_low == "common" and is_power:
            rar_low = "rare"
        if cid in DEFAULT_UNIQUE_IDS:
            rar_low = "unique"

        p0 = levels[0]["params"]
        cat = _infer_category(cid, p0, damage_set)
        code = str(entry.get("p", "")).upper()
        stype = "Starter" if cid in start_set else ("Power" if is_power else "Spell")

        out[cid] = {
            "id": cid,
            "name": str(entry.get("n", cid)),
            "code": code,
            "rarity": _title_rarity(rar_low),
            "category": cat,
            "type": stype,
            "targeted": bool(entry.get("t", False)),
            "power": is_power,
            "ephemeral": bool(entry.get("eph", False)),
            "shorten": cid in shorten_set,
            "starter": cid in start_set,
            "levels": levels,
        }
    return out


def _sanitize_params(raw_params: Any) -> Dict[str, Any]:
    if not isinstance(raw_params, dict):
        return {}
    clean: Dict[str, Any] = {}
    for k, v in raw_params.items():
        key = str(k).strip()
        if not key or v is None or v == "":
            continue
        if key == "all":
            if bool(v):
                clean["all"] = True
            continue
        if isinstance(v, bool):
            if v:
                clean[key] = 1
            continue
        if isinstance(v, str):
            sv = v.strip().upper()
            if sv in ("INF", "∞"):
                clean[key] = 99
                continue
            try:
                fv = float(sv)
                clean[key] = int(round(fv)) if abs(fv - round(fv)) < 1e-6 else fv
            except Exception:
                continue
        elif isinstance(v, (int, float)):
            clean[key] = int(round(v)) if abs(float(v) - round(float(v))) < 1e-6 else float(v)
    return clean


def merge_card_gameplay(
    base_rec: Dict[str, Any],
    gp_edit: Optional[Dict[str, Any]] = None,
    sp_edit: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Merge gameplayEdits and spellEdits onto a base card record."""
    merged = json.loads(json.dumps(base_rec))
    sp = sp_edit if isinstance(sp_edit, dict) else {}
    gp = gp_edit if isinstance(gp_edit, dict) else {}

    for src in (sp, gp):
        if src.get("name") is not None and str(src.get("name")).strip():
            merged["name"] = str(src["name"]).strip()
        if src.get("code") is not None:
            code = re.sub(r"[^FWA]", "", str(src["code"]).upper())
            if code:
                merged["code"] = code[:5]
        if src.get("rarity") is not None and str(src.get("rarity")).strip():
            merged["rarity"] = _title_rarity(str(src["rarity"]))
        if src.get("category") is not None and str(src.get("category")).strip():
            merged["category"] = str(src["category"]).strip()
        if src.get("type") is not None and str(src.get("type")).strip():
            merged["type"] = str(src["type"]).strip()

    for bkey in ("targeted", "power", "ephemeral", "shorten"):
        if bkey in gp and gp[bkey] is not None:
            merged[bkey] = bool(gp[bkey])

    if sp.get("effect") is not None and "levels" not in gp:
        merged["levels"][0]["text"] = str(sp["effect"]).strip()

    if isinstance(gp.get("levels"), list):
        for idx in range(min(3, len(gp["levels"]))):
            lv_ed = gp["levels"][idx]
            if not isinstance(lv_ed, dict):
                continue
            if "params" in lv_ed and isinstance(lv_ed["params"], dict):
                merged["levels"][idx]["params"] = _sanitize_params(lv_ed["params"])
            if "text" in lv_ed and lv_ed["text"] is not None:
                merged["levels"][idx]["text"] = str(lv_ed["text"]).strip()

    for idx in range(3):
        merged["levels"][idx]["params"] = _sanitize_params(merged["levels"][idx].get("params", {}))
    return merged


def _safe_icon_name(raw_fname: str) -> str:
    stem = Path(raw_fname).stem.lower()
    clean = re.sub(r"[^a-z0-9]+", "_", stem).strip("_")
    return f"{clean}.png"


def _resolve_studio_url_to_path(url: str, wp: Path, up: Path) -> Optional[Path]:
    if not url:
        return None
    clean = url.split("?", 1)[0]
    if clean.startswith("/api/asset/workplace/"):
        rel = unquote(clean[len("/api/asset/workplace/"):])
        p = wp / rel
        if p.is_file():
            return p
        if rel.replace("\\", "/").lstrip("/").startswith("card_frame_v2/"):
            studio_p = STUDIO_WORKPLACE_DIR / rel
            if studio_p.is_file():
                return studio_p
        return None
    if clean.startswith("/api/asset/uploads/"):
        rel = unquote(clean[len("/api/asset/uploads/"):])
        p = up / rel
        return p if p.is_file() else None
    p = wp / clean
    return p if p.is_file() else None


def _resolve_icon_source(icon_ref: str, wp: Path, up: Path, theme: str = "have") -> Optional[Path]:
    if not icon_ref:
        return None
    if icon_ref.startswith("/api/"):
        return _resolve_studio_url_to_path(icon_ref, wp, up)
    if icon_ref.startswith("uploads/"):
        p = up / icon_ref[len("uploads/"):]
        if p.is_file():
            return p
    fname = Path(icon_ref).name
    fname_low = fname.lower()
    for group in (theme, "v2", "have"):
        gdir = wp / "card_icons" / group
        if not gdir.is_dir():
            continue
        direct = gdir / fname
        if direct.is_file():
            return direct
        for cand in gdir.glob("*.png"):
            if cand.name.lower() == fname_low:
                return cand
    direct = wp / icon_ref
    return direct if direct.is_file() else None


def _draw_cover(im: Image.Image, target_w: int, target_h: int, zoom: float = 1.0, ox: float = 0.0, oy: float = 0.0) -> Image.Image:
    iw, ih = im.size
    scale = max(target_w / max(1, iw), target_h / max(1, ih)) * max(0.1, zoom)
    dw = max(1, int(round(iw * scale)))
    dh = max(1, int(round(ih * scale)))
    resized = im.resize((dw, dh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 255))
    px = int(round((target_w - dw) * 0.5 + ox))
    py = int(round((target_h - dh) * 0.5 + oy))
    canvas.alpha_composite(resized, (px, py))
    return canvas


def _apply_rounded_mask(im: Image.Image, radius: float) -> Image.Image:
    out = im.convert("RGBA")
    if radius <= 0.5:
        return out
    w, h = out.size
    ss = 4
    big = Image.new("L", (w * ss, h * ss), 0)
    draw = ImageDraw.Draw(big)
    r = max(1, int(round(radius * ss)))
    draw.rounded_rectangle([0, 0, w * ss - 1, h * ss - 1], radius=r, fill=255)
    mask = big.resize((w, h), Image.Resampling.LANCZOS)
    existing_a = out.getchannel("A")
    out.putalpha(ImageChops.darker(existing_a, mask))
    return out


def _apply_radial_vignette(im: Image.Image, strength: float) -> Image.Image:
    if strength <= 0.001:
        return im
    w, h = im.size
    cx, cy = w * 0.5, h * 0.5
    r0 = w * 0.15
    r1 = w * 0.65
    vig = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    px = vig.load()
    span = max(1.0, r1 - r0)
    for y in range(h):
        dy = y - cy
        for x in range(w):
            dx = x - cx
            dist = math.hypot(dx, dy)
            if dist > r0:
                t = min(1.0, (dist - r0) / span)
                a = int(round(255.0 * strength * t))
                px[x, y] = (0, 0, 0, a)
    out = im.convert("RGBA")
    out.alpha_composite(vig)
    return out


def _sync_clean_effect_for_level(base_clean: str, l0_text: str, lv_text: str, p0: Dict[str, Any], plv: Dict[str, Any]) -> str:
    if not base_clean:
        if plv.get("all") and not p0.get("all"):
            return "All enemies."
        return ""
    res = base_clean
    for key in ("x", "y", "sweak", "svuln", "sburn", "d", "shield", "heal", "burn", "next", "power", "thorns", "dodge"):
        v0 = p0.get(key)
        vlv = plv.get(key)
        if v0 is not None and vlv is not None and v0 != vlv:
            res = re.sub(rf"(?<!\d){re.escape(str(v0))}(?!\d)", str(vlv), res, count=1)
    if p0.get("sweak") and not plv.get("sweak"):
        res = re.sub(r"\s*Gain \d+ Weakened\.?", "", res, flags=re.I).strip()
    if p0.get("svuln") and not plv.get("svuln"):
        res = re.sub(r"\s*Gain \d+ Vulnerable\.?", "", res, flags=re.I).strip()
    if p0.get("sburn") and not plv.get("sburn"):
        res = re.sub(r"\s*Gain \d+ Burn\.?", "", res, flags=re.I).strip()
    if (p0.get("y") and not plv.get("y") and "Freeze" in l0_text) or (p0.get("y") and not plv.get("y") and "stun" in res.lower()):
        res = re.sub(r"\s*Stun yourself[^.]*\.?", "", res, flags=re.I).strip()
    if plv.get("all") and not p0.get("all") and "all enemies" not in res.lower():
        res = (res + " All enemies.").strip()
    if base_clean.strip().rstrip(".") == l0_text.strip().rstrip(".") and lv_text:
        return lv_text.strip()
    return res.strip()


def _format_slot_value(kind: str, plv: Dict[str, Any], orig_val: str) -> Optional[str]:
    if kind == "damage":
        if "d" in plv:
            d = int(plv["d"])
            hits = int(plv.get("hits", 1))
            return f"{d}x{hits}" if hits > 1 else str(d)
        return orig_val
    if kind == "burn":
        if "burn" in plv:
            return f"+{int(plv['burn'])}"
        if "sburn" in plv:
            return f"+{int(plv['sburn'])}"
        return ""
    if kind == "weakened":
        return f"+{int(plv['weak'])}" if "weak" in plv else (f"+{int(plv['sweak'])}" if "sweak" in plv else "")
    if kind == "dodge":
        return f"+{int(plv['dodge'])}" if "dodge" in plv else ""
    if kind == "thorns":
        return f"+{int(plv['thorns'])}" if "thorns" in plv else ""
    if kind == "shield":
        return f"+{int(plv['shield'])}" if "shield" in plv else orig_val
    if kind == "expose":
        return f"+{int(plv['expose'])}" if "expose" in plv else ""
    if kind == "stun":
        return f"+{int(plv['stun'])}" if "stun" in plv else ""
    if kind == "might":
        return f"+{int(plv['power'])}" if "power" in plv else ""
    if kind == "heal":
        return f"+{int(plv['heal'])}" if "heal" in plv else ""
    if kind == "vulnerable":
        return f"+{int(plv['vuln'])}" if "vuln" in plv else (f"+{int(plv['svuln'])}" if "svuln" in plv else "")
    if kind == "self_hp":
        if "self" in plv:
            return f"-{int(plv['self'])}"
        if "lose" in plv:
            return f"-{int(plv['lose'])}"
        return ""
    if kind == "self_max_hp":
        return f"-{int(plv['x'])}" if "x" in plv else orig_val
    if kind == "marble":
        return f"+{int(plv['next'])}" if "next" in plv else orig_val
    if kind == "charge":
        return str(int(plv["at"])) if "at" in plv else ""
    if kind == "durability":
        return str(int(plv["dur"])) if "dur" in plv else ""
    if kind == "cooldown":
        return str(int(plv["cd"])) if "cd" in plv else ""
    if kind == "repeatable":
        if "rep" in plv:
            rv = int(plv["rep"])
            return "INF" if rv >= 99 else str(rv)
        return ""
    return orig_val


def _build_levels_for_card(
    spell_id: str,
    l0_slots: List[Dict[str, str]],
    l0_clean: str,
    merged_levels: List[Dict[str, Any]],
    icon_registry: Dict[str, str],
) -> List[Dict[str, Any]]:
    def clean_slot(s: Dict[str, str]) -> Dict[str, str]:
        if not s or (not s.get("value") and not s.get("icon")):
            return {}
        return {"kind": s.get("kind", ""), "icon": s.get("icon", ""), "value": s.get("value", "")}

    base_slots = [clean_slot(s) for s in l0_slots]
    if not merged_levels:
        return [{"slots": base_slots, "cleanEffect": l0_clean}] * 3

    p0 = merged_levels[0].get("params", {})
    l0_txt = str(merged_levels[0].get("text", "")).strip()
    levels: List[Dict[str, Any]] = []

    for lv_idx in range(3):
        plv = merged_levels[lv_idx].get("params", {}) if lv_idx < len(merged_levels) else p0
        lv_txt = str(merged_levels[lv_idx].get("text", "")).strip() if lv_idx < len(merged_levels) else l0_txt
        new_slots: List[Dict[str, str]] = []
        used_kinds = set()
        for idx, bslot in enumerate(base_slots):
            if not bslot:
                new_slots.append({})
                continue
            kind = bslot.get("kind", "")
            orig_val = bslot.get("value", "")
            if idx == 2 and kind == "burn" and "sburn" in p0:
                val = f"+{int(plv['sburn'])}" if "sburn" in plv else ""
            elif idx == 2 and kind == "stun" and "y" in p0:
                val = "+1" if "y" in plv else ""
            elif idx == 2 and kind == "vulnerable" and "svuln" in p0:
                val = f"+{int(plv['svuln'])}" if "svuln" in plv else ""
            elif kind in ("self_replace", "ephemeral"):
                val = orig_val
            else:
                val = _format_slot_value(kind, plv, orig_val)
            if val is None:
                val = orig_val
            if val == "" and kind not in ("self_replace", "ephemeral"):
                new_slots.append({})
            else:
                new_slots.append({"kind": kind, "icon": bslot.get("icon", ""), "value": val})
                used_kinds.add(kind)

        additions = [
            (0, "burn", "burn", lambda v: f"+{int(v)}"),
            (0, "thorns", "thorns", lambda v: f"+{int(v)}"),
            (0, "d", "damage", lambda v: str(int(v))),
            (1, "shield", "shield", lambda v: f"+{int(v)}"),
            (1, "power", "might", lambda v: f"+{int(v)}"),
            (2, "heal", "heal", lambda v: f"+{int(v)}"),
            (2, "vuln", "vulnerable", lambda v: f"+{int(v)}"),
            (3, "rep", "repeatable", lambda v: "INF" if int(v) >= 99 else str(int(v))),
            (3, "dur", "durability", lambda v: str(int(v))),
            (3, "cd", "cooldown", lambda v: str(int(v))),
        ]
        for target_idx, pkey, kind, fmt in additions:
            if pkey in plv and (lv_idx == 0 or pkey not in p0) and kind not in used_kinds and not new_slots[target_idx]:
                if any(new_slots) or target_idx == 3 or spell_id in (
                    "mist", "moth_to_flame", "adams_resolve", "fervor_of_the_first_apostle",
                    "flagellum_of_the_first_apostle", "stick_and_carrot", "carrot_and_stick", "ghost_of_the_well",
                ):
                    icon_fname = icon_registry.get(kind, "")
                    new_slots[target_idx] = {"kind": kind, "icon": icon_fname, "value": fmt(plv[pkey])}
                    used_kinds.add(kind)

        clean_lv = l0_clean if lv_idx == 0 else _sync_clean_effect_for_level(l0_clean, l0_txt, lv_txt, p0, plv)
        if spell_id == "stick_and_carrot" and int(plv.get("d", 0)) > 0 and not new_slots[0]:
            new_slots[0] = {"kind": "damage", "icon": icon_registry.get("damage", ""), "value": str(int(plv["d"]))}
        if spell_id == "carrot_and_stick" and int(plv.get("shield", 0)) > 0 and not new_slots[1]:
            new_slots[1] = {"kind": "shield", "icon": icon_registry.get("shield", ""), "value": f"+{int(plv['shield'])}"}
        levels.append({"slots": new_slots, "cleanEffect": clean_lv})

    return levels


def patch_studio_imports(out_root: Optional[Path] = None) -> Tuple[int, int]:
    """Patch ONLY assets/Puppet/Card/Studio/**/*.png.import."""
    if out_root is None:
        st = load_state()
        out_root = resolve_game_dir(st.get("paths")) / "assets" / "Puppet" / "Card" / "Studio"
    if not out_root.is_dir():
        return 0, 0
    updated = 0
    total = 0
    for imp in sorted(out_root.rglob("*.png.import")):
        total += 1
        rel = imp.relative_to(out_root).as_posix()
        comp = 2 if rel.startswith("arts/") else 0
        txt = imp.read_text(encoding="utf-8", errors="ignore")
        orig = txt
        txt = re.sub(r"(?m)^compress/mode=\d+$", f"compress/mode={comp}", txt)
        txt = re.sub(r"(?m)^mipmaps/generate=(true|false)$", "mipmaps/generate=true", txt)
        txt = re.sub(r"(?m)^process/size_limit=\d+$", "process/size_limit=0", txt)
        if txt != orig:
            imp.write_text(txt, encoding="utf-8", newline="\n")
            updated += 1
    return updated, total


def sync_studio_to_game(force_all: bool = False) -> Dict[str, Any]:
    """Incrementally compile SpellCardStudio assets + gameplay balance into Behind The Curtain."""
    t0 = time.perf_counter()
    state = load_state()
    paths = state["paths"]
    wp = Path(paths["workplace_dir"])
    up = UPLOADS_DIR
    game_dir = resolve_game_dir(paths)
    out_root = game_dir / "assets" / "Puppet" / "Card" / "Studio"
    studio_data_out = game_dir / "data" / "studio_cards.json"
    balance_data_out = game_dir / "data" / "spell_balance.json"

    gc = state.get("globalConfig") or {}
    card_overrides = state.get("cardOverrides") or {}
    spell_edits = state.get("spellEdits") or {}
    gameplay_edits = state.get("gameplayEdits") or {}

    spells_excel = load_spells(paths["spells_xlsx"], wp, up)
    excel_by_id = {sp["id"]: sp for sp in spells_excel}
    base_gameplay = load_game_base_cards(game_dir)

    cache = {} if force_all else _load_sync_cache()
    rebaked_arts = 0
    rebaked_other = 0

    for sub in ("frames", "desc_bg", "arts", "titles", "letters", "numbers", "icons", "orbs"):
        (out_root / sub).mkdir(parents=True, exist_ok=True)

    # 1. Frames + frameWindows
    frame_shift_x: Dict[str, float] = {}
    frame_windows: Dict[str, Dict[str, Any]] = {}
    desc_pad = float(gc.get("descBg", {}).get("clipPadding", 4.0))
    for family, mat_title in (("wood", "Wood"), ("iron", "Iron"), ("brass", "Brass"), ("unique", "Unique")):
        for sockets in range(1, 6):
            wp_src = wp / "card_frame_v2" / f"{mat_title}_Frame_{sockets}_v2.png"
            studio_src = STUDIO_CARD_FRAME_V2_DIR / f"{mat_title}_Frame_{sockets}_v2.png"
            src = wp_src if wp_src.is_file() else studio_src
            if not src.is_file():
                continue
            meta = measure_frame_metrics(src)
            obbox = tuple(meta["obbox"])
            aw = meta.get("artWindow") or {"x0": 0.0424, "y0": 0.0317, "x1": 0.9576, "y1": 0.7045}
            dw = meta.get("descWindow") or {"x0": 0.0424, "y0": 0.783, "x1": 0.9576, "y1": 0.9699}
            shift = round(((float(aw["x0"]) + float(aw["x1"])) * 0.5 - 0.5) * CARD_W, 2)
            art_rect = [
                round(float(aw["x0"]) * CARD_W - 8.0, 2),
                round(float(aw["y0"]) * CARD_H - 8.0, 2),
                round((float(aw["x1"]) - float(aw["x0"])) * CARD_W + 16.0, 2),
                round((float(aw["y1"]) - float(aw["y0"])) * CARD_H + 16.0, 2),
            ]
            desc_rect = [
                round(float(dw["x0"]) * CARD_W - desc_pad, 2),
                round(float(dw["y0"]) * CARD_H - desc_pad, 2),
                round((float(dw["x1"]) - float(dw["x0"])) * CARD_W + desc_pad * 2.0, 2),
                round((float(dw["y1"]) - float(dw["y0"])) * CARD_H + desc_pad * 2.0, 2),
            ]
            fkey = f"{family}_{sockets}"
            frame_shift_x[fkey] = shift
            frame_windows[fkey] = {"artWin": art_rect, "descWin": desc_rect, "shiftX": shift}

            dest = out_root / "frames" / f"frame_{family}_{sockets}.png"
            sig = _hash_payload(["frame_v2", _file_sig(src), obbox, FRAME_OUT_SIZE])
            if force_all or not dest.is_file() or cache.get(f"frame:{fkey}") != sig:
                with Image.open(src) as im_raw:
                    im = im_raw.convert("RGBA").crop(obbox).resize(FRAME_OUT_SIZE, Image.Resampling.LANCZOS)
                    im.save(dest, format="PNG", optimize=True)
                cache[f"frame:{fkey}"] = sig
                rebaked_other += 1

    default_fw = frame_windows.get("wood_3") or next(iter(frame_windows.values()), {
        "artWin": [22.0, 24.0, 580.0, 688.0],
        "descWin": [26.0, 780.0, 572.0, 194.0],
        "shiftX": 0.0,
    })

    # 2. Description Backgrounds
    desc_bg_map = {
        "offensive": gc.get("descBg", {}).get("Offensive", "Description BG Red.png"),
        "defensive": gc.get("descBg", {}).get("Defensive", "Description BG Blue.png"),
        "utility": gc.get("descBg", {}).get("Utility", "Description BG Grey.png"),
    }
    desc_bright = float(gc.get("descBg", {}).get("brightness", 0.92))
    desc_vig = float(gc.get("descBg", {}).get("vignette", 0.35))
    for key, fname in desc_bg_map.items():
        src = wp / fname
        if not src.is_file():
            continue
        dest = out_root / "desc_bg" / f"desc_bg_{key}.png"
        sig = _hash_payload(["desc_bg_v2", _file_sig(src), desc_bright, desc_vig, DESC_BG_OUT_SIZE])
        if force_all or not dest.is_file() or cache.get(f"desc_bg:{key}") != sig:
            with Image.open(src) as im_raw:
                cov = _draw_cover(im_raw.convert("RGBA"), DESC_BG_OUT_SIZE[0], DESC_BG_OUT_SIZE[1], zoom=1.02)
                cov = ImageEnhance.Brightness(cov).enhance(desc_bright)
                cov = _apply_radial_vignette(cov, desc_vig)
                cov = _apply_rounded_mask(cov, 14.0 * CANVAS_SCALE)
                cov.save(dest, format="PNG", optimize=True)
            cache[f"desc_bg:{key}"] = sig
            rebaked_other += 1

    # 3. Orbs
    for fn in ("essence_fire_plain.png", "essence_water_plain.png", "essence_wind_plain.png", "essence_any.png", "essence_unknown.png"):
        src = wp / "orbs" / "out" / fn
        if not src.is_file():
            continue
        dest = out_root / "orbs" / fn
        sig = _hash_payload(["orb_v3", _file_sig(src)])
        if force_all or not dest.is_file() or cache.get(f"orb:{fn}") != sig:
            shutil.copy(src, dest)
            cache[f"orb:{fn}"] = sig
            rebaked_other += 1

    # 4. Numbers & Letters
    num_dir = wp / "card_numbers" / "wood_white"
    if num_dir.is_dir():
        for src in sorted(num_dir.glob("*.png")):
            dest = out_root / "numbers" / src.name
            sig = _hash_payload(["num_v2", _file_sig(src), NUMBER_OUT_H])
            if force_all or not dest.is_file() or cache.get(f"num:{src.name}") != sig:
                with Image.open(src) as im_raw:
                    im = im_raw.convert("RGBA")
                    w, h = im.size
                    nw = max(1, int(round(w * (NUMBER_OUT_H / max(1, h)))))
                    im.resize((nw, NUMBER_OUT_H), Image.Resampling.LANCZOS).save(dest, format="PNG", optimize=True)
                cache[f"num:{src.name}"] = sig
                rebaked_other += 1

    let_dir = wp / "card_letters" / "wood_white"
    if let_dir.is_dir():
        for src in sorted(let_dir.glob("*.png")):
            dest = out_root / "letters" / src.name
            sig = _hash_payload(["let_v2", _file_sig(src), LETTER_OUT_H])
            if force_all or not dest.is_file() or cache.get(f"let:{src.name}") != sig:
                with Image.open(src) as im_raw:
                    im = im_raw.convert("RGBA")
                    w, h = im.size
                    nw = max(1, int(round(w * (LETTER_OUT_H / max(1, h)))))
                    im.resize((nw, LETTER_OUT_H), Image.Resampling.LANCZOS).save(dest, format="PNG", optimize=True)
                cache[f"let:{src.name}"] = sig
                rebaked_other += 1

    # 5. Icons
    icon_theme = str(gc.get("stats", {}).get("iconTheme", "only_text"))
    exported_icons: Dict[str, str] = {}

    def ensure_icon(icon_ref: str) -> str:
        nonlocal rebaked_other
        if not icon_ref:
            return ""
        src = _resolve_icon_source(icon_ref, wp, up, theme=icon_theme)
        if src is None:
            return ""
        safe = _safe_icon_name(src.name)
        if safe not in exported_icons:
            dest = out_root / "icons" / safe
            sig = _hash_payload(["icon_v2", _file_sig(src), ICON_MAX_DIM])
            if force_all or not dest.is_file() or cache.get(f"icon:{safe}") != sig:
                with Image.open(src) as im_raw:
                    im = im_raw.convert("RGBA")
                    if max(im.size) > ICON_MAX_DIM:
                        im.thumbnail((ICON_MAX_DIM, ICON_MAX_DIM), Image.Resampling.LANCZOS)
                    im.save(dest, format="PNG", optimize=True)
                cache[f"icon:{safe}"] = sig
                rebaked_other += 1
            exported_icons[safe] = str(src.name)
        return safe

    kind_icon_registry: Dict[str, str] = {}
    for kind, fname in DEFAULT_ICON_MAP.items():
        kind_icon_registry[kind] = ensure_icon(fname)
    for fn in INLINE_CORE_ICONS:
        ensure_icon(fn)

    def _compute_desc_layout(cfg_dict: Dict[str, Any], desc_rect: List[float]) -> Dict[str, Any]:
        dcfg = cfg_dict.get("description", {})
        icon_theme_eff = str(cfg_dict.get("stats", {}).get("iconTheme", gc.get("stats", {}).get("iconTheme", "only_text")))
        is_only_text = icon_theme_eff == "only_text"
        is_desc_centered = bool(dcfg.get("center", True))
        dx_base = (CARD_W * 0.5) if is_desc_centered else float(dcfg.get("x", 312.0))
        dy = float(dcfg.get("y", 878.0))
        dw = float(dcfg.get("width", 512.0))
        dh = float(dcfg.get("height", 158.0))
        if is_only_text and (dy in (842.0, 808.0)) and dw <= 420.0 and dh <= 120.0:
            dx_base = (CARD_W * 0.5) if is_desc_centered else (desc_rect[0] + desc_rect[2] * 0.5)
            dy = float(round(desc_rect[1] + desc_rect[3] * 0.5))
            dw = float(round(min(desc_rect[2] - 44.0, 520.0)))
            dh = float(round(max(120.0, desc_rect[3] - 24.0)))
        return {
            "x": round(dx_base, 2),
            "y": round(dy, 2),
            "center": is_desc_centered,
            "width": round(dw, 2),
            "height": round(dh, 2),
            "fontSize": float(dcfg.get("fontSize", 24.0)),
            "minFontSize": float(dcfg.get("minFontSize", 15.0)),
            "lineHeight": float(dcfg.get("lineHeight", 1.25)),
            "uppercase": bool(dcfg.get("uppercase", True)),
            "visible": bool(dcfg.get("visible", True)),
        }

    # 6. Process all cards (Excel + any game-only card such as ghost_of_the_well)
    title_dir = wp / "card_titles" / "wood_white"
    all_ids: List[str] = list(excel_by_id.keys())
    for cid in base_gameplay:
        if cid not in excel_by_id:
            all_ids.append(cid)

    cards_meta: Dict[str, Any] = {}
    balance_cards: Dict[str, Any] = {}

    for sid in all_ids:
        sp_raw = excel_by_id.get(sid)
        base_gp = base_gameplay.get(sid)
        ed = spell_edits.get(sid, {}) if isinstance(spell_edits.get(sid), dict) else {}
        gp_ed = gameplay_edits.get(sid, {}) if isinstance(gameplay_edits.get(sid), dict) else {}
        ov = card_overrides.get(sid, {}) if isinstance(card_overrides.get(sid), dict) else {}
        cfg = _deep_merge(gc, ov)

        if base_gp is not None:
            merged_gp = merge_card_gameplay(base_gp, gp_ed, ed)
        else:
            # Card exists only in Excel
            sp_m = _deep_merge(sp_raw or {}, ed)
            merged_gp = {
                "id": sid,
                "name": str(sp_m.get("name", sid)),
                "code": str(sp_m.get("code", "")).upper(),
                "rarity": _title_rarity(str(sp_m.get("rarity", "Common"))),
                "category": str(sp_m.get("category", "Utility")),
                "type": str(sp_m.get("type", "Spell")),
                "targeted": False,
                "power": str(sp_m.get("type", "")).lower() == "power",
                "ephemeral": False,
                "shorten": False,
                "starter": str(sp_m.get("type", "")).lower() == "starter",
                "levels": [
                    {"params": {}, "text": str(sp_m.get("effect", ""))},
                    {"params": {}, "text": str(sp_m.get("effect", ""))},
                    {"params": {}, "text": str(sp_m.get("effect", ""))},
                ],
            }

        sp = _deep_merge(sp_raw, ed) if sp_raw else {}
        rarity = merged_gp["rarity"]
        category = merged_gp["category"]
        code = str(merged_gp["code"]).upper()
        fam = str(cfg.get("frames", {}).get(rarity, {}).get("family", "wood"))
        sockets = max(1, min(5, len(code) if code else 3))
        f_key = f"{fam}_{sockets}"
        fw = frame_windows.get(f_key, default_fw)
        art_rect = fw["artWin"]
        desc_rect = fw["descWin"]
        shift_x = float(fw["shiftX"])

        # Title plate (incremental)
        has_title = False
        t_src = title_dir / f"{sid}.png"
        if t_src.is_file():
            t_dest = out_root / "titles" / f"{sid}.png"
            t_sig = _hash_payload(["title_v2", _file_sig(t_src), TITLE_OUT_H])
            if force_all or not t_dest.is_file() or cache.get(f"title:{sid}") != t_sig:
                with Image.open(t_src) as im_raw:
                    im = im_raw.convert("RGBA")
                    w, h = im.size
                    nw = max(1, int(round(w * (TITLE_OUT_H / max(1, h)))))
                    im.resize((nw, TITLE_OUT_H), Image.Resampling.LANCZOS).save(t_dest, format="PNG", optimize=True)
                cache[f"title:{sid}"] = t_sig
                rebaked_other += 1
            has_title = True

        # Diorama Art+BG (incremental)
        has_art = False
        use_v3 = str(cfg.get("art", {}).get("artSet", "v3")) == "v3"
        art_url = sp.get("customArt") or ov.get("customArt") or (sp.get("matchedArtV3") if use_v3 else "") or sp.get("matchedArt") or ""
        bg_url = sp.get("customBg") or ov.get("customBg") or sp.get("matchedBg") or ""
        bg_path = _resolve_studio_url_to_path(bg_url, wp, up)
        art_path = _resolve_studio_url_to_path(art_url, wp, up)
        if bg_path or art_path:
            art_dest = out_root / "arts" / f"{sid}.png"
            a_cfg = cfg.get("art", {})
            art_sig = _hash_payload([
                "art_v2",
                _file_sig(bg_path),
                _file_sig(art_path),
                art_rect,
                shift_x,
                {
                    "x": float(a_cfg.get("x", 312.0)),
                    "y": float(a_cfg.get("y", 424.0)),
                    "scale": float(a_cfg.get("scale", 0.84)),
                    "rotation": float(a_cfg.get("rotation", 0.0)),
                    "shadow": float(a_cfg.get("shadow", 18.0)),
                    "bgZoom": float(a_cfg.get("bgZoom", 1.0)),
                    "bgOffsetX": float(a_cfg.get("bgOffsetX", 0.0)),
                    "bgOffsetY": float(a_cfg.get("bgOffsetY", 0.0)),
                    "bgBrightness": float(a_cfg.get("bgBrightness", 0.95)),
                },
            ])
            if force_all or not art_dest.is_file() or cache.get(f"art:{sid}") != art_sig:
                ax0, ay0, aw_f, ah_f = art_rect
                bx0 = max(0, int(round(ax0)))
                by0 = max(0, int(round(ay0)))
                bx1 = min(CARD_W, int(round(ax0 + aw_f)))
                by1 = min(CARD_H, int(round(ay0 + ah_f)))
                bw = max(1, bx1 - bx0)
                bh = max(1, by1 - by0)

                canvas = Image.new("RGBA", (CARD_W, CARD_H), (18, 14, 12, 255))
                if bg_path:
                    with Image.open(bg_path) as bg_raw:
                        bg_cov = _draw_cover(
                            bg_raw.convert("RGBA"),
                            bw,
                            bh,
                            zoom=float(a_cfg.get("bgZoom", 1.0)),
                            ox=float(a_cfg.get("bgOffsetX", 0.0)),
                            oy=float(a_cfg.get("bgOffsetY", 0.0)),
                        )
                        bg_cov = ImageEnhance.Brightness(bg_cov).enhance(float(a_cfg.get("bgBrightness", 0.95)))
                        canvas.alpha_composite(bg_cov, (bx0, by0))
                if art_path:
                    with Image.open(art_path) as art_raw:
                        art_im = art_raw.convert("RGBA")
                        bbox = art_im.getbbox()
                        if bbox:
                            art_im = art_im.crop(bbox)
                        ax = float(a_cfg.get("x", 312.0)) + shift_x
                        ay = float(a_cfg.get("y", 424.0))
                        a_scale = float(a_cfg.get("scale", 0.84))
                        a_rot = float(a_cfg.get("rotation", 0.0))
                        a_shadow = float(a_cfg.get("shadow", 18.0))

                        base_max = min(aw_f, ah_f) * 0.88
                        ratio = min(base_max / max(1, art_im.width), base_max / max(1, art_im.height)) * a_scale
                        dw_px = max(1, int(round(art_im.width * ratio)))
                        dh_px = max(1, int(round(art_im.height * ratio)))
                        art_scaled = art_im.resize((dw_px, dh_px), Image.Resampling.LANCZOS)
                        if abs(a_rot) > 0.01:
                            art_scaled = art_scaled.rotate(-a_rot, resample=Image.Resampling.BICUBIC, expand=True)
                            dw_px, dh_px = art_scaled.size

                        if a_shadow > 0.5:
                            pad = int(math.ceil(a_shadow * 2.0)) + 12
                            sh_alpha = Image.new("L", (dw_px + pad * 2, dh_px + pad * 2), 0)
                            sh_alpha.paste(art_scaled.getchannel("A"), (pad, pad))
                            sh_alpha = sh_alpha.filter(ImageFilter.GaussianBlur(radius=a_shadow * 0.5))
                            sh_alpha = sh_alpha.point(lambda v: int(v * 0.62))
                            sh_rgba = Image.new("RGBA", sh_alpha.size, (0, 0, 0, 0))
                            sh_rgba.putalpha(sh_alpha)
                            sx = int(round(ax - dw_px * 0.5)) - pad
                            sy = int(round(ay - dh_px * 0.5)) - pad + 8
                            canvas.alpha_composite(sh_rgba, (sx, sy))

                        px = int(round(ax - dw_px * 0.5))
                        py = int(round(ay - dh_px * 0.5))
                        canvas.alpha_composite(art_scaled, (px, py))

                out_w = max(1, int(round(aw_f * CANVAS_SCALE)))
                out_h = max(1, int(round(ah_f * CANVAS_SCALE)))
                cropped = canvas.crop((bx0, by0, bx1, by1)).resize((out_w, out_h), Image.Resampling.LANCZOS)
                cropped = _apply_rounded_mask(cropped, 12.0 * CANVAS_SCALE)
                cropped.save(art_dest, format="PNG", optimize=True)
                cache[f"art:{sid}"] = art_sig
                rebaked_arts += 1
            has_art = True

        # Build 4-slot metadata & levels from merged gameplay
        l0_slots: List[Dict[str, str]] = []
        if sp:
            for idx, skey in enumerate(("slot1Stat", "slot2Stat", "slot3Stat", "slot4Stat")):
                st_dict = sp.get(skey) or {}
                s_ov = cfg.get("stats", {}).get(f"slot{idx + 1}", {})
                icon_ref = s_ov.get("customIcon") or st_dict.get("icon") or ""
                val = str(st_dict.get("value") or "").strip()
                kind = str(st_dict.get("kind") or "").strip()
                icon_file = ensure_icon(icon_ref) if icon_ref else ""
                if val or icon_file:
                    l0_slots.append({"kind": kind, "icon": icon_file, "value": val})
                else:
                    l0_slots.append({})
            l0_clean = str(sp.get("cleanEffect") or "").strip()
        else:
            l0_slots = [{}, {}, {}, {}]
            l0_clean = str(merged_gp["levels"][0].get("text", "")).strip()

        levels_meta = _build_levels_for_card(sid, l0_slots, l0_clean, merged_gp["levels"], kind_icon_registry)

        ncfg = cfg.get("name", {})
        ocfg = cfg.get("orbs", {})
        if not ov and sid == "ghost_of_the_well":
            orb_rec = {"x": 312.0, "y": 89.0, "size": 92.0, "gap": 5.0, "visible": True}
            name_y_val = 745.0
        else:
            orb_rec = {
                "x": float(ocfg.get("x", 312.0)),
                "y": float(ocfg.get("y", 89.0)),
                "size": float(ocfg.get("size", 92.0)),
                "gap": float(ocfg.get("gap", 5.0)),
                "visible": bool(ocfg.get("visible", True)),
            }
            name_y_val = float(ncfg.get("y", 745.0))

        slot_overrides: Dict[str, Any] = {}
        ov_stats = ov.get("stats")
        if isinstance(ov_stats, dict):
            for sk in ("slot1", "slot2", "slot3", "slot4"):
                if isinstance(ov_stats.get(sk), dict) and ov_stats[sk]:
                    slot_overrides[sk] = ov_stats[sk]

        card_rec: Dict[str, Any] = {
            "name": merged_gp["name"],
            "category": category,
            "rarity": rarity,
            "code": code,
            "hasArt": has_art,
            "hasTitle": has_title,
            "orbs": orb_rec,
            "nameLayout": {
                "x": float(ncfg.get("x", 312.0)),
                "y": name_y_val,
                "center": bool(ncfg.get("center", True)),
                "fontSize": float(ncfg.get("fontSize", 32.0)),
                "minFontSize": float(ncfg.get("minFontSize", 18.0)),
                "maxWidth": float(ncfg.get("maxWidth", 516.0)),
                "visible": bool(ncfg.get("visible", True)),
            },
            "descLayout": _compute_desc_layout(cfg, desc_rect),
            "levels": levels_meta,
        }
        if slot_overrides:
            card_rec["slotOverrides"] = slot_overrides
        cards_meta[sid] = card_rec

        if base_gp is not None:
            balance_cards[sid] = {
                "n": merged_gp["name"],
                "p": code,
                "rarity": rarity.lower(),
                "category": category,
                "t": bool(merged_gp["targeted"]),
                "power": bool(merged_gp["power"]),
                "eph": bool(merged_gp["ephemeral"]),
                "shorten": bool(merged_gp["shorten"]),
                "L": [merged_gp["levels"][i]["params"] for i in range(3)],
                "texts": [merged_gp["levels"][i]["text"] for i in range(3)],
            }

    g_frames = gc.get("frames", {})
    g_name = gc.get("name", {})
    g_desc = gc.get("description", {})
    g_stats = gc.get("stats", {})

    manifest = {
        "version": 2,
        "canvas": [CARD_W, CARD_H],
        "artWin": default_fw["artWin"],
        "descCenter": default_fw["descWin"],
        "tubeLeft": [54, 780, 44, 190],
        "tubeRight": [526, 780, 44, 190],
        "frameShiftX": frame_shift_x,
        "frameWindows": frame_windows,
        "socketDefaults": {
            "1": [312.0, 89.0, 92.0, 0.0],
            "2": [312.0, 89.0, 92.0, 5.0],
            "3": [312.0, 89.0, 92.0, 5.0],
            "4": [312.0, 89.0, 92.0, 5.0],
            "5": [312.0, 89.0, 92.0, 5.0],
        },
        "kindIcons": kind_icon_registry,
        "global": {
            "frames": {
                "autoTubes": bool(g_frames.get("autoTubes", False)),
                "tubeModeOverride": str(g_frames.get("tubeModeOverride", "auto")),
            },
            "name": {
                "x": float(g_name.get("x", 312.0)),
                "y": float(g_name.get("y", 745.0)),
                "center": bool(g_name.get("center", True)),
                "maxWidth": float(g_name.get("maxWidth", 516.0)),
                "fontSize": float(g_name.get("fontSize", 32.0)),
                "minFontSize": float(g_name.get("minFontSize", 18.0)),
                "letterGap": float(g_name.get("letterGap", -2.0)),
            },
            "description": {
                "x": float(g_desc.get("x", 312.0)),
                "y": float(g_desc.get("y", 878.0)),
                "center": bool(g_desc.get("center", True)),
                "width": float(g_desc.get("width", 512.0)),
                "height": float(g_desc.get("height", 158.0)),
                "fontSize": float(g_desc.get("fontSize", 36.0)),
                "minFontSize": float(g_desc.get("minFontSize", 15.0)),
                "lineHeight": float(g_desc.get("lineHeight", 1.25)),
                "uppercase": bool(g_desc.get("uppercase", True)),
                "color": str(g_desc.get("color", "#F6F1E6")),
                "strokeColor": str(g_desc.get("strokeColor", "#14100d")),
                "highlightKeywords": bool(g_desc.get("highlightKeywords", True)),
                "stripStatSentences": bool(g_desc.get("stripStatSentences", True)),
            },
            "stats": {
                "iconTheme": str(g_stats.get("iconTheme", "only_text")),
                "numberGap": float(g_stats.get("numberGap", -2.0)),
                "slot1": g_stats.get("slot1", {"x": 56, "y": 925, "iconSize": 54, "fontSize": 44, "gap": 6}),
                "slot2": g_stats.get("slot2", {"x": 190, "y": 925, "iconSize": 54, "fontSize": 44, "gap": 6}),
                "slot3": g_stats.get("slot3", {"x": 324, "y": 925, "iconSize": 54, "fontSize": 44, "gap": 6}),
                "slot4": g_stats.get("slot4", {"x": 472, "y": 904, "iconSize": 54, "fontSize": 44, "gap": 6}),
            },
        },
        "cards": cards_meta,
    }

    balance_payload = {
        "version": 1,
        "editedCount": len(gameplay_edits),
        "cards": balance_cards,
    }

    _atomic_write_text(studio_data_out, json.dumps(manifest, indent="\t", ensure_ascii=False) + "\n")
    _atomic_write_text(balance_data_out, json.dumps(balance_payload, indent="\t", ensure_ascii=False) + "\n")
    _save_sync_cache(cache)

    patched_imp = 0
    if rebaked_arts > 0 or rebaked_other > 0:
        patched_imp, _ = patch_studio_imports(out_root)

    elapsed_ms = int(round((time.perf_counter() - t0) * 1000.0))
    return {
        "ok": True,
        "cardsCount": len(cards_meta),
        "balanceCardsCount": len(balance_cards),
        "editedCount": len(gameplay_edits),
        "rebakedArts": rebaked_arts,
        "rebakedOther": rebaked_other,
        "patchedImports": patched_imp,
        "elapsedMs": elapsed_ms,
        "studioCardsPath": str(studio_data_out),
        "spellBalancePath": str(balance_data_out),
    }
