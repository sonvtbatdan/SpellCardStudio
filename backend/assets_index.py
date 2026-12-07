"""Asset catalog indexing, frame transparent-window measurement, and cached image serving."""

from __future__ import annotations

from collections import deque
import hashlib
import io
import json
import re
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

from PIL import Image

from backend.config import FRAME_META_FILE, THUMB_CACHE_DIR, TRIM_CACHE_DIR, ensure_dirs

_META_LOCK = threading.Lock()


def _load_frame_meta_cache() -> Dict[str, Any]:
    ensure_dirs()
    if not FRAME_META_FILE.exists():
        return {}
    try:
        data = json.loads(FRAME_META_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_frame_meta_cache(cache: Dict[str, Any]) -> None:
    ensure_dirs()
    tmp = Path(str(FRAME_META_FILE) + ".tmp")
    tmp.write_text(json.dumps(cache, indent=2), encoding="utf-8")
    tmp.replace(FRAME_META_FILE)


def _flood_window_bbox(
    alpha_crop: Image.Image,
    seed_x: int,
    seed_y: int,
    y_min: int,
    y_max: int,
    thresh: int = 128,
) -> Optional[Tuple[float, float, float, float]]:
    """4x-downsampled 2D BFS flood fill to measure exact interior transparent window ratios."""
    ow, oh = alpha_crop.size
    ds = 4
    dw = max(16, ow // ds)
    dh = max(16, oh // ds)
    small = alpha_crop.resize((dw, dh), Image.Resampling.NEAREST)
    data = small.tobytes()

    sx = max(0, min(dw - 1, int(seed_x * dw / max(1, ow))))
    sy = max(0, min(dh - 1, int(seed_y * dh / max(1, oh))))
    dy_min = max(0, int(y_min * dh / max(1, oh)))
    dy_max = min(dh - 1, int(y_max * dh / max(1, oh)))

    # Nudge seed vertically if it landed near a divider/orb edge
    if data[sy * dw + sx] >= thresh:
        found = False
        for off in range(1, max(10, (dy_max - dy_min) // 2)):
            for cand_y in (sy + off, sy - off):
                if dy_min <= cand_y <= dy_max and data[cand_y * dw + sx] < thresh:
                    sy = cand_y
                    found = True
                    break
            if found:
                break
        if not found:
            return None

    visited = bytearray(dw * dh)
    q = deque([(sx, sy)])
    visited[sy * dw + sx] = 1
    x0 = x1 = sx
    y0 = y1 = sy

    while q:
        cx, cy = q.popleft()
        if cx < x0:
            x0 = cx
        if cx > x1:
            x1 = cx
        if cy < y0:
            y0 = cy
        if cy > y1:
            y1 = cy
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < dw and dy_min <= ny <= dy_max:
                idx = ny * dw + nx
                if not visited[idx] and data[idx] < thresh:
                    visited[idx] = 1
                    q.append((nx, ny))

    # Guard against leaking outside an open-edged frame
    if x0 <= 1 or x1 >= dw - 2 or y0 <= 1 or y1 >= dh - 2:
        return None

    return (
        round(x0 / dw, 4),
        round(y0 / dh, 4),
        round((x1 + 1) / dw, 4),
        round((y1 + 1) / dh, 4),
    )


def measure_frame_metrics(path: Path) -> Dict[str, Any]:
    """Compute opaque bbox (alpha > 128) and inner transparent art/desc window ratios."""
    st = path.stat()
    cache_key = f"{path.resolve()}|{st.st_mtime_ns}|{st.st_size}|v2"
    with _META_LOCK:
        cache = _load_frame_meta_cache()
        if cache_key in cache:
            return cache[cache_key]

    with Image.open(path) as im_raw:
        im = im_raw.convert("RGBA")
        w, h = im.size
        alpha = im.getchannel("A")
        mask = alpha.point(lambda v: 255 if v > 128 else 0)
        obbox = mask.getbbox() or (0, 0, w, h)
        ox0, oy0, ox1, oy1 = obbox
        ow = max(1, ox1 - ox0)
        oh = max(1, oy1 - oy0)
        alpha_crop = alpha.crop((ox0, oy0, ox1, oy1))

        cx = (ox0 + ox1) // 2
        runs: List[Tuple[float, float]] = []
        in_trans = False
        start_y = oy0
        for y in range(oy0, oy1):
            is_trans = alpha.getpixel((cx, y)) < 32
            if is_trans and not in_trans:
                in_trans = True
                start_y = y
            elif not is_trans and in_trans:
                in_trans = False
                if y - start_y > max(20, int(oh * 0.03)):
                    runs.append((round((start_y - oy0) / oh, 4), round((y - oy0) / oh, 4)))
        if in_trans and (oy1 - start_y) > max(20, int(oh * 0.03)):
            runs.append((round((start_y - oy0) / oh, 4), round((oy1 - oy0) / oh, 4)))

        def scan_lr(y_frac: float) -> Tuple[float, float]:
            sy = min(oy1 - 1, max(oy0, oy0 + int(y_frac * oh)))
            lx = cx
            while lx > ox0 and alpha.getpixel((lx - 1, sy)) < 64:
                lx -= 1
            rx = cx
            while rx < ox1 - 1 and alpha.getpixel((rx + 1, sy)) < 64:
                rx += 1
            return (round((lx - ox0) / ow, 4), round((rx - ox0) / ow, 4))

        def scan_outer_inward_lr(y_start_f: float, y_end_f: float) -> Tuple[float, float]:
            """Scan inward from outer opaque frame walls to span frosted side panes too."""
            best_lx = 1.0
            best_rx = 0.0
            for frac in (0.2, 0.35, 0.5, 0.65, 0.8):
                yf = y_start_f + (y_end_f - y_start_f) * frac
                sy = min(oh - 1, max(0, int(yf * oh)))
                lx = 0
                while lx < ow // 2 and alpha_crop.getpixel((lx, sy)) <= 128:
                    lx += 1
                while lx < ow // 2 and alpha_crop.getpixel((lx, sy)) >= 128:
                    lx += 1
                rx = ow - 1
                while rx > ow // 2 and alpha_crop.getpixel((rx, sy)) <= 128:
                    rx -= 1
                while rx > ow // 2 and alpha_crop.getpixel((rx, sy)) >= 128:
                    rx -= 1
                if lx < rx:
                    best_lx = min(best_lx, lx / ow)
                    best_rx = max(best_rx, (rx + 1) / ow)
            if best_lx < best_rx:
                return (round(best_lx, 4), round(best_rx, 4))
            return scan_lr((y_start_f + y_end_f) * 0.5)

        if len(runs) >= 2:
            art_v = runs[0]
            desc_v = runs[1]
            has_divider = True
            div_y = int(((art_v[1] + desc_v[0]) * 0.5) * oh)

            art_seed_y = int(((art_v[0] + art_v[1]) * 0.5) * oh)
            art_2d = _flood_window_bbox(alpha_crop, ow // 2, art_seed_y, 0, div_y, thresh=128)
            if art_2d:
                art_win = {"x0": art_2d[0], "y0": art_2d[1], "x1": art_2d[2], "y1": art_2d[3]}
            else:
                art_lr = scan_lr((art_v[0] + art_v[1]) * 0.5)
                art_win = {"x0": art_lr[0], "y0": art_v[0], "x1": art_lr[1], "y1": art_v[1]}

            desc_seed_y = int(((desc_v[0] + desc_v[1]) * 0.5) * oh)
            desc_2d = _flood_window_bbox(alpha_crop, ow // 2, desc_seed_y, div_y, oh - 1, thresh=128)
            dy0 = desc_2d[1] if desc_2d else desc_v[0]
            dy1 = desc_2d[3] if desc_2d else desc_v[1]
            desc_lr = scan_outer_inward_lr(dy0, dy1)
            desc_win = {"x0": desc_lr[0], "y0": dy0, "x1": desc_lr[1], "y1": dy1}
        elif len(runs) == 1:
            art_v = runs[0]
            has_divider = False
            art_seed_y = int(((art_v[0] + art_v[1]) * 0.5) * oh)
            art_2d = _flood_window_bbox(alpha_crop, ow // 2, art_seed_y, 0, oh - 1, thresh=128)
            if art_2d:
                art_win = {"x0": art_2d[0], "y0": art_2d[1], "x1": art_2d[2], "y1": art_2d[3]}
            else:
                art_lr = scan_lr((art_v[0] + art_v[1]) * 0.5)
                art_win = {"x0": art_lr[0], "y0": art_v[0], "x1": art_lr[1], "y1": art_v[1]}
            desc_win = {"x0": art_win["x0"], "y0": 0.68, "x1": art_win["x1"], "y1": art_win["y1"]}
        else:
            has_divider = True
            art_win = {"x0": 0.075, "y0": 0.08, "x1": 0.925, "y1": 0.66}
            desc_win = {"x0": 0.075, "y0": 0.68, "x1": 0.925, "y1": 0.93}

        meta = {
            "origWidth": w,
            "origHeight": h,
            "obbox": [ox0, oy0, ox1, oy1],
            "trimmedWidth": ow,
            "trimmedHeight": oh,
            "hasDivider": has_divider,
            "artWindow": art_win,
            "descWindow": desc_win,
        }

    with _META_LOCK:
        cache = _load_frame_meta_cache()
        cache[cache_key] = meta
        _save_frame_meta_cache(cache)
    return meta


def _friendly_name(stem: str) -> str:
    clean = re.sub(r"_\d{8}_\d{6}$", "", stem)
    clean = clean.replace("_", " ").strip()
    return clean


def _extract_sockets(name: str) -> Optional[int]:
    m = re.search(r"\bFrame\s+(\d+)\b", name, re.I)
    if m:
        return int(m.group(1))
    return None


# Khung phủ kín: nền/ảnh trải toàn thẻ, khung vẽ đè lên (không có thanh ngăn ảnh/mô tả).
FULL_BLEED_FRAMES = {"Frame Set Fire to the Rain.png", "Frame Glass Half Full.png"}


def build_assets_catalog(workplace_dir: str | Path, fonts_dir: str | Path, uploads_dir: str | Path) -> Dict[str, Any]:
    wp = Path(workplace_dir)
    fp = Path(fonts_dir)
    up = Path(uploads_dir)

    frames: Dict[str, List[Dict[str, Any]]] = {
        "wood": [],
        "iron": [],
        "brass": [],
        "plain": [],
        "tube": [],
        "uploads": [],
    }

    if wp.is_dir():
        for family, mat_title, prefix in (
            ("wood", "Wood", "Wood Frame "),
            ("iron", "Iron", "Iron Frame "),
            ("brass", "Brass", "Brass Frame "),
        ):
            for idx in range(1, 6):
                v2_path = wp / "card_frame_v2" / f"{mat_title}_Frame_{idx}_v2.png"
                if v2_path.is_file():
                    fpath = v2_path
                    rel = f"card_frame_v2/{v2_path.name}"
                    display_name = f"{mat_title} Frame {idx}"
                else:
                    fpath = wp / f"{prefix}{idx}.png"
                    rel = fpath.name
                    display_name = fpath.stem
                if fpath.is_file():
                    meta = measure_frame_metrics(fpath)
                    frames[family].append({
                        "id": f"{family}_{idx}",
                        "name": display_name,
                        "family": family,
                        "sockets": idx,
                        "rel": rel,
                        "url": "/api/asset/workplace/" + quote(rel) + "?trim=1&max=1000",
                        "exportUrl": "/api/asset/workplace/" + quote(rel) + "?trim=1",
                        "thumbUrl": "/api/asset/workplace/" + quote(rel) + "?trim=1&thumb=180",
                        "meta": meta,
                    })

        plain_candidates = [
            ("cards_test/final/Frame Common.png", "Frame Common", 0),
            ("cards_test/final/Frame Rare.png", "Frame Rare", 0),
            ("cards_test/final/Frame Legendary.png", "Frame Legendary", 0),
            ("Brass Frame.png", "Brass Frame (No Divider)", 0),
            ("Frame Set Fire to the Rain.png", "Frame Set Fire to the Rain", 3),
            ("Frame Glass Half Full.png", "Frame Glass Half Full", 3),
        ]
        for rel, label, sockets in plain_candidates:
            fpath = wp / rel
            if fpath.is_file():
                meta = measure_frame_metrics(fpath)
                if rel in FULL_BLEED_FRAMES:
                    meta = {**meta, "hasDivider": False, "artWindow": {"x0": 0.045, "y0": 0.04, "x1": 0.955, "y1": 0.96}}
                frames["plain"].append({
                    "id": re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_"),
                    "name": label,
                    "family": "plain",
                    "sockets": sockets,
                    "rel": rel,
                    "url": "/api/asset/workplace/" + quote(rel) + "?trim=1&max=1000",
                    "exportUrl": "/api/asset/workplace/" + quote(rel) + "?trim=1",
                    "thumbUrl": "/api/asset/workplace/" + quote(rel) + "?trim=1&thumb=180",
                    "meta": meta,
                })

        tube_dir = wp / "tube_frames"
        if tube_dir.is_dir():
            for family, prefix in (("wood", "Wood Frame "), ("iron", "Iron Frame "), ("brass", "Brass Frame ")):
                for idx in range(1, 6):
                    for mode_label, mode_key in (("Durability", "durability"), ("Charge", "charge"), ("Both", "both")):
                        fpath = tube_dir / f"{prefix}{idx} {mode_label}.png"
                        if fpath.is_file():
                            meta = measure_frame_metrics(fpath)
                            rel = f"tube_frames/{fpath.name}"
                            frames["tube"].append({
                                "id": f"{family}_{idx}_{mode_key}",
                                "name": fpath.stem,
                                "family": family,
                                "sockets": idx,
                                "tubeMode": mode_key,
                                "rel": rel,
                                "url": "/api/asset/workplace/" + quote(rel) + "?trim=1&max=1000",
                                "exportUrl": "/api/asset/workplace/" + quote(rel) + "?trim=1",
                                "thumbUrl": "/api/asset/workplace/" + quote(rel) + "?trim=1&thumb=180",
                                "meta": meta,
                            })

    up_frames = up / "frames"
    if up_frames.is_dir():
        for fpath in sorted(up_frames.glob("*.png")):
            meta = measure_frame_metrics(fpath)
            frames["uploads"].append({
                "id": "upload_" + fpath.stem,
                "name": _friendly_name(fpath.stem),
                "family": "uploads",
                "sockets": _extract_sockets(fpath.stem) or 0,
                "rel": "frames/" + fpath.name,
                "url": "/api/asset/uploads/frames/" + quote(fpath.name) + "?trim=1&max=1000",
                "exportUrl": "/api/asset/uploads/frames/" + quote(fpath.name) + "?trim=1",
                "thumbUrl": "/api/asset/uploads/frames/" + quote(fpath.name) + "?trim=1&thumb=180",
                "meta": meta,
            })

    desc_bgs: List[Dict[str, Any]] = []
    if wp.is_dir():
        for p in sorted(wp.glob("Description BG *.png")):
            desc_bgs.append({
                "id": p.name,
                "name": p.stem,
                "rel": p.name,
                "url": "/api/asset/workplace/" + quote(p.name) + "?max=1200",
                "exportUrl": "/api/asset/workplace/" + quote(p.name),
                "thumbUrl": "/api/asset/workplace/" + quote(p.name) + "?thumb=180",
            })
    up_desc = up / "desc_bg"
    if up_desc.is_dir():
        for p in sorted(up_desc.glob("*.png")):
            desc_bgs.append({
                "id": "uploads/" + p.name,
                "name": _friendly_name(p.stem),
                "rel": "desc_bg/" + p.name,
                "url": "/api/asset/uploads/desc_bg/" + quote(p.name) + "?max=1200",
                "exportUrl": "/api/asset/uploads/desc_bg/" + quote(p.name),
                "thumbUrl": "/api/asset/uploads/desc_bg/" + quote(p.name) + "?thumb=180",
            })

    spell_bgs: List[Dict[str, Any]] = []
    bg_dir = wp / "spell_art" / "src_bg" / "Spell bg"
    if bg_dir.is_dir():
        for p in sorted(bg_dir.glob("*.png")):
            rel = "spell_art/src_bg/Spell bg/" + p.name
            spell_bgs.append({
                "id": rel,
                "name": _friendly_name(p.stem),
                "url": "/api/asset/workplace/" + quote(rel) + "?max=1000",
                "exportUrl": "/api/asset/workplace/" + quote(rel),
                "thumbUrl": "/api/asset/workplace/" + quote(rel) + "?thumb=160",
            })
    if (up / "bg").is_dir():
        for p in sorted((up / "bg").glob("*.png")):
            spell_bgs.append({
                "id": "uploads/bg/" + p.name,
                "name": _friendly_name(p.stem),
                "url": "/api/asset/uploads/bg/" + quote(p.name) + "?max=1000",
                "exportUrl": "/api/asset/uploads/bg/" + quote(p.name),
                "thumbUrl": "/api/asset/uploads/bg/" + quote(p.name) + "?thumb=160",
            })

    spell_arts: List[Dict[str, Any]] = []
    art_dir = wp / "spell_art" / "src_art" / "Spell art"
    if art_dir.is_dir():
        for p in sorted(art_dir.glob("*.png")):
            rel = "spell_art/src_art/Spell art/" + p.name
            spell_arts.append({
                "id": rel,
                "name": _friendly_name(p.stem),
                "url": "/api/asset/workplace/" + quote(rel) + "?trim=1&max=900",
                "exportUrl": "/api/asset/workplace/" + quote(rel) + "?trim=1",
                "thumbUrl": "/api/asset/workplace/" + quote(rel) + "?trim=1&thumb=160",
            })
    if (up / "art").is_dir():
        for p in sorted((up / "art").glob("*.png")):
            spell_arts.append({
                "id": "uploads/art/" + p.name,
                "name": _friendly_name(p.stem),
                "url": "/api/asset/uploads/art/" + quote(p.name) + "?trim=1&max=900",
                "exportUrl": "/api/asset/uploads/art/" + quote(p.name) + "?trim=1",
                "thumbUrl": "/api/asset/uploads/art/" + quote(p.name) + "?trim=1&thumb=160",
            })

    orbs: Dict[str, Any] = {"elements": {}, "plainElements": {}, "variants": []}
    orb_dir = wp / "orbs" / "out"
    if orb_dir.is_dir():
        for p in sorted(orb_dir.glob("*.png")):
            rel = "orbs/out/" + p.name
            item = {
                "id": p.stem,
                "name": _friendly_name(p.stem),
                "rel": rel,
                "url": "/api/asset/workplace/" + quote(rel) + "?max=256",
                "exportUrl": "/api/asset/workplace/" + quote(rel),
                "thumbUrl": "/api/asset/workplace/" + quote(rel) + "?thumb=96",
            }
            orbs["variants"].append(item)
            if p.stem == "essence_fire":
                orbs["elements"]["F"] = item["url"]
            elif p.stem == "essence_water":
                orbs["elements"]["W"] = item["url"]
            elif p.stem == "essence_wind":
                orbs["elements"]["A"] = item["url"]
            elif p.stem == "essence_any":
                orbs["elements"]["ANY"] = item["url"]
            elif p.stem == "essence_unknown":
                orbs["elements"]["UNK"] = item["url"]
            elif p.stem == "essence_fire_plain":
                orbs["plainElements"]["F"] = item["url"]
            elif p.stem == "essence_water_plain":
                orbs["plainElements"]["W"] = item["url"]
            elif p.stem == "essence_wind_plain":
                orbs["plainElements"]["A"] = item["url"]
        if "ANY" in orbs["elements"]:
            orbs["plainElements"].setdefault("ANY", orbs["elements"]["ANY"])
        if "UNK" in orbs["elements"]:
            orbs["plainElements"].setdefault("UNK", orbs["elements"]["UNK"])

    theme_labels = {
        "v2": "Flat 2D (v2)",
        "have": "Puppet Craft (have)",
        "missing": "Keywords (missing)",
    }
    icons: List[Dict[str, Any]] = []
    icon_themes: List[Dict[str, Any]] = []
    card_icons_root = wp / "card_icons"
    discovered_groups: List[str] = []
    if card_icons_root.is_dir():
        preferred = ["v2", "have"]
        subdirs = [
            d.name
            for d in sorted(card_icons_root.iterdir(), key=lambda x: x.name.lower())
            if d.is_dir()
            and not d.name.startswith((".", "_"))
            and not d.name.endswith("_src")
            and any(d.glob("*.png"))
        ]
        discovered_groups = [g for g in preferred if g in subdirs] + [
            g for g in subdirs if g not in preferred
        ]

    for group in discovered_groups:
        gdir = card_icons_root / group
        pngs = sorted(gdir.glob("*.png"))
        icon_themes.append({
            "id": group,
            "name": theme_labels.get(group, group.replace("_", " ").title()),
            "count": len(pngs),
        })
        for p in pngs:
            rel = f"card_icons/{group}/{p.name}"
            icons.append({
                "id": rel,
                "name": _friendly_name(p.stem),
                "filename": p.name,
                "group": group,
                "rel": rel,
                "url": "/api/asset/workplace/" + quote(rel) + "?max=512",
                "exportUrl": "/api/asset/workplace/" + quote(rel),
                "thumbUrl": "/api/asset/workplace/" + quote(rel) + "?thumb=128",
            })
    if (up / "icons").is_dir():
        for p in sorted((up / "icons").glob("*.png")):
            rel = f"uploads/icons/{p.name}"
            icons.append({
                "id": rel,
                "name": _friendly_name(p.stem),
                "filename": p.name,
                "group": "uploads",
                "rel": rel,
                "url": "/api/asset/uploads/icons/" + quote(p.name) + "?max=512",
                "exportUrl": "/api/asset/uploads/icons/" + quote(p.name),
                "thumbUrl": "/api/asset/uploads/icons/" + quote(p.name) + "?thumb=128",
            })

    fonts: List[Dict[str, Any]] = []
    if fp.is_dir():
        seen_families = set()
        for ext in ("*.ttf", "*.otf", "*.TTF", "*.OTF"):
            for p in sorted(fp.glob(ext)):
                fam = re.sub(r"[^A-Za-z0-9_-]", "", p.stem) or "GameFont"
                if fam in seen_families:
                    continue
                seen_families.add(fam)
                fonts.append({
                    "name": p.stem,
                    "family": fam,
                    "filename": p.name,
                    "url": "/api/asset/fonts/" + quote(p.name),
                })
        fonts.sort(key=lambda x: x["name"].lower())

    number_set_labels = {
        "wood_white": "Gỗ sơn trắng",
        "wood_red": "Gỗ sơn đỏ",
        "stone_iron": "Đá xám viền sắt",
    }
    number_sets: List[Dict[str, Any]] = []
    numbers_root = wp / "card_numbers"
    if numbers_root.is_dir():
        pref_sets = ["wood_white", "wood_red", "stone_iron"]
        subdirs = [
            d.name
            for d in sorted(numbers_root.iterdir(), key=lambda x: x.name.lower())
            if d.is_dir()
            and not d.name.startswith((".", "_"))
            and any(d.glob("*.png"))
        ]
        ordered_sets = [s for s in pref_sets if s in subdirs] + [s for s in subdirs if s not in pref_sets]
        for set_id in ordered_sets:
            sdir = numbers_root / set_id
            glyphs: Dict[str, Dict[str, str]] = {}
            glyph_map = {str(d): f"{d}.png" for d in range(10)}
            glyph_map["+"] = "plus.png"
            glyph_map["-"] = "minus.png"
            glyph_map["x"] = "mul.png"
            glyph_map["X"] = "mul.png"
            glyph_map["×"] = "mul.png"
            for ch, fname in glyph_map.items():
                fpath = sdir / fname
                if fpath.is_file():
                    rel = f"card_numbers/{set_id}/{fname}"
                    glyphs[ch] = {
                        "url": "/api/asset/workplace/" + quote(rel) + "?max=512",
                        "exportUrl": "/api/asset/workplace/" + quote(rel),
                    }
            if glyphs:
                number_sets.append({
                    "id": set_id,
                    "name": number_set_labels.get(set_id, _friendly_name(set_id).title()),
                    "glyphs": glyphs,
                })

    letter_set_labels = {
        "wood_white": "Gỗ sơn trắng (Plate)",
        "wood_red": "Gỗ sơn đỏ (Plate)",
        "stone_iron": "Đá xám viền sắt (Plate)",
    }
    letter_sets: List[Dict[str, Any]] = []
    letters_root = wp / "card_letters"
    if letters_root.is_dir():
        pref_sets = ["wood_white", "wood_red", "stone_iron"]
        subdirs = [
            d.name
            for d in sorted(letters_root.iterdir(), key=lambda x: x.name.lower())
            if d.is_dir()
            and not d.name.startswith((".", "_"))
            and any(d.glob("*.png"))
        ]
        ordered_sets = [s for s in pref_sets if s in subdirs] + [s for s in subdirs if s not in pref_sets]
        for set_id in ordered_sets:
            sdir = letters_root / set_id
            glyphs: Dict[str, Dict[str, str]] = {}
            glyph_map: Dict[str, str] = {chr(c): f"{chr(c)}.png" for c in range(ord("A"), ord("Z") + 1)}
            glyph_map["'"] = "apostrophe.png"
            glyph_map["!"] = "exclamation.png"
            glyph_map["-"] = "hyphen.png" if (sdir / "hyphen.png").is_file() else "minus.png"
            for ch, fname in glyph_map.items():
                fpath = sdir / fname
                if fpath.is_file():
                    rel = f"card_letters/{set_id}/{fname}"
                    glyphs[ch] = {
                        "url": "/api/asset/workplace/" + quote(rel) + "?max=512",
                        "exportUrl": "/api/asset/workplace/" + quote(rel),
                    }
            if glyphs:
                letter_sets.append({
                    "id": set_id,
                    "name": letter_set_labels.get(set_id, _friendly_name(set_id).title()),
                    "glyphs": glyphs,
                })

    card_title_sets: List[Dict[str, Any]] = []
    titles_root = wp / "card_titles"
    if titles_root.is_dir():
        pref_sets = ["wood_white", "wood_red", "stone_iron"]
        subdirs = [
            d.name
            for d in sorted(titles_root.iterdir(), key=lambda x: x.name.lower())
            if d.is_dir()
            and not d.name.startswith((".", "_"))
            and any(d.glob("*.png"))
        ]
        ordered_sets = [s for s in pref_sets if s in subdirs] + [s for s in subdirs if s not in pref_sets]
        for set_id in ordered_sets:
            sdir = titles_root / set_id
            titles: Dict[str, Dict[str, str]] = {}
            manifest_path = sdir / "manifest.json"
            manifest_data: Dict[str, Any] = {}
            if manifest_path.is_file():
                try:
                    raw_m = json.loads(manifest_path.read_text(encoding="utf-8"))
                    if isinstance(raw_m, dict):
                        manifest_data = raw_m
                except Exception:
                    manifest_data = {}
            if manifest_data:
                for sid, rec in manifest_data.items():
                    if not isinstance(rec, dict):
                        continue
                    fname = str(rec.get("file") or f"{sid}.png")
                    fpath = sdir / fname
                    if fpath.is_file():
                        rel = f"card_titles/{set_id}/{fname}"
                        titles[sid] = {
                            "name": str(rec.get("name") or sid),
                            "upper": str(rec.get("upper") or rec.get("name") or sid).upper(),
                            "url": "/api/asset/workplace/" + quote(rel) + "?max=2048",
                            "exportUrl": "/api/asset/workplace/" + quote(rel),
                        }
            else:
                for fpath in sorted(sdir.glob("*.png")):
                    sid = fpath.stem
                    rel = f"card_titles/{set_id}/{fpath.name}"
                    titles[sid] = {
                        "name": _friendly_name(sid),
                        "upper": _friendly_name(sid).upper(),
                        "url": "/api/asset/workplace/" + quote(rel) + "?max=2048",
                        "exportUrl": "/api/asset/workplace/" + quote(rel),
                    }
            if titles:
                card_title_sets.append({
                    "id": set_id,
                    "name": letter_set_labels.get(set_id, _friendly_name(set_id).title()),
                    "titles": titles,
                })

    return {
        "frames": frames,
        "descBgs": desc_bgs,
        "spellBgs": spell_bgs,
        "spellArts": spell_arts,
        "orbs": orbs,
        "icons": icons,
        "iconThemes": icon_themes,
        "numberSets": number_sets,
        "letterSets": letter_sets,
        "cardTitleSets": card_title_sets,
        "fonts": fonts,
    }


def serve_processed_image(
    abs_path: Path,
    trim: bool = False,
    thumb: Optional[int] = None,
    max_dim: Optional[int] = None,
) -> bytes:
    """Return raw or cached trimmed/resized PNG bytes."""
    ensure_dirs()
    if not trim and thumb is None and max_dim is None:
        return abs_path.read_bytes()

    st = abs_path.stat()
    sig = f"{abs_path.resolve()}|{st.st_mtime_ns}|{st.st_size}|trim={int(trim)}|thumb={thumb}|max={max_dim}"
    digest = hashlib.sha1(sig.encode("utf-8")).hexdigest()
    cache_dir = THUMB_CACHE_DIR if thumb else TRIM_CACHE_DIR
    cache_path = cache_dir / f"{digest}.png"

    if cache_path.is_file():
        return cache_path.read_bytes()

    with Image.open(abs_path) as im_raw:
        im = im_raw.convert("RGBA")
        if trim:
            alpha = im.getchannel("A")
            # Frame assets sometimes contain 1-25 alpha dust in transparent corners; threshold at 128 for frames
            is_frame = "frame" in abs_path.name.lower()
            if is_frame:
                mask = alpha.point(lambda v: 255 if v > 128 else 0)
                bbox = mask.getbbox()
            else:
                bbox = im.getbbox()
            if bbox:
                im = im.crop(bbox)

        limit = thumb or max_dim
        if limit and limit > 0 and max(im.size) > limit:
            im.thumbnail((limit, limit), Image.Resampling.LANCZOS)

        buf = io.BytesIO()
        im.save(buf, format="PNG", optimize=False)
        data = buf.getvalue()

    try:
        tmp = Path(str(cache_path) + ".tmp")
        tmp.write_bytes(data)
        tmp.replace(cache_path)
    except Exception:
        pass

    return data
