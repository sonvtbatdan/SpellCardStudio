"""Enemy cards: a second card set, independent from the player's, with a muted gloomy look."""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path
from typing import Any, Dict, List
from urllib.parse import quote

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

from backend.config import ASSETS_DIR
from backend.game_sync import resolve_game_dir
from backend.state_store import load_state

ENEMY_CARDS_FILE = ASSETS_DIR / "enemy_cards.json"
ENEMY_WP = ASSETS_DIR / "workplace_enemy"
BG_COLORS = {"offensive": (66, 30, 28), "defensive": (24, 50, 52), "utility": (46, 40, 58)}


def _cards() -> List[Dict[str, Any]]:
    return json.loads(ENEMY_CARDS_FILE.read_text(encoding="utf-8"))["cards"]


def load_enemy_spells(workplace_dir: str) -> List[Dict[str, Any]]:
    empty = {"value": "", "icon": "", "kind": "", "raw": ""}
    out = []
    for c in _cards():
        art = ""
        if (Path(workplace_dir) / "enemy_art" / f"{c['name']}.png").is_file():
            art = "/api/asset/workplace/" + quote(f"enemy_art/{c['name']}.png") + "?trim=1&max=900"
        code = c["code"]
        out.append({
            "id": c["id"], "name": c["name"], "code": code, "patternLength": len(code),
            "pattern": " → ".join({"F": "Fire", "W": "Water", "A": "Air"}.get(ch, ch) for ch in code),
            "rarity": "Common" if c["group"] == "wizard" else "Legendary",
            "category": c["category"], "type": "Spell", "target": "",
            "fire": code.count("F"), "water": code.count("W"), "air": code.count("A"), "cooldown": None,
            "effect": c["effect"], "cleanEffect": c["effect"], "flavor": c["enemy"], "reviewNote": "",
            "slot1Stat": dict(empty), "slot2Stat": dict(empty), "slot3Stat": dict(empty), "slot4Stat": dict(empty),
            "hasDurability": False, "durabilityValue": "", "hasCharge": False, "chargeValue": "", "tubeMode": "none",
            "matchedArt": art, "matchedArtV3": art,
            "matchedBg": f"/api/asset/workplace/enemy_bg/{c['category'].lower()}.png",
        })
    return out


def mute(im: Image.Image) -> Image.Image:
    """Drained, darker, a cold blue-violet cast. Same pixel size, alpha untouched."""
    im = im.convert("RGBA")
    alpha = im.getchannel("A")
    rgb = ImageEnhance.Brightness(ImageEnhance.Color(im.convert("RGB")).enhance(0.25)).enhance(0.55)
    r, g, b = rgb.split()
    out = Image.merge("RGB", (r.point(lambda v: int(v * 0.95)), g.point(lambda v: int(v * 0.94)), b.point(lambda v: min(255, int(v * 1.12)))))
    out.putalpha(alpha)
    return out


def _background(color: tuple, size=(1160, 1378)) -> Image.Image:
    w, h = size
    base = Image.new("RGB", size, color)
    noise = Image.effect_noise(size, 90).filter(ImageFilter.GaussianBlur(14))
    base = ImageChops.multiply(base, Image.merge("RGB", [noise.point(lambda v: max(0, min(255, 255 + (v - 128) * 5)))] * 3))
    light = Image.new("L", size, 60)
    ImageDraw.Draw(light).ellipse((w * 0.12, h * 0.12, w * 0.88, h * 0.82), fill=255)
    light = light.filter(ImageFilter.GaussianBlur(190))
    return ImageChops.multiply(base, Image.merge("RGB", [light] * 3)).convert("RGBA")


def ensure_enemy_assets(workplace_dir: str) -> None:
    """Builds what is missing or older than its source in assets/workplace_enemy."""
    wp = Path(workplace_dir)
    sources = list((wp / "card_frame_v2").glob("*.png")) + list(wp.glob("Description BG *.png"))
    for src in sources:
        dest = ENEMY_WP / src.relative_to(wp)
        if not dest.is_file() or dest.stat().st_mtime < src.stat().st_mtime:
            dest.parent.mkdir(parents=True, exist_ok=True)
            mute(Image.open(src)).save(dest)
    for name, color in BG_COLORS.items():
        dest = ENEMY_WP / "enemy_bg" / f"{name}.png"
        if not dest.is_file():
            dest.parent.mkdir(parents=True, exist_ok=True)
            _background(color).save(dest)


def sync_enemy_to_game() -> Dict[str, Any]:
    t0 = time.perf_counter()
    state = load_state("enemy")
    paths = state["paths"]
    wp = Path(paths["workplace_dir"])
    game = resolve_game_dir(paths)
    player_out = game / "assets" / "Puppet" / "Card" / "Studio"
    out = game / "assets" / "Puppet" / "Card" / "Enemy" / "Studio"
    ensure_enemy_assets(str(wp))
    for sub in ("arts", "bg", "frames", "desc_bg"):
        (out / sub).mkdir(parents=True, exist_ok=True)
    for sub in ("frames", "desc_bg"):
        for src in (player_out / sub).glob("*.png"):
            mute(Image.open(src)).save(out / sub / src.name)
    for name in BG_COLORS:
        shutil.copyfile(ENEMY_WP / "enemy_bg" / f"{name}.png", out / "bg" / f"{name}.png")

    base_art = (state.get("globalConfig") or {}).get("art") or {}
    overrides = state.get("cardOverrides") or {}
    cards: Dict[str, Any] = {}
    copied = 0
    for c in _cards():
        src = wp / "enemy_art" / f"{c['name']}.png"
        if src.is_file():
            shutil.copyfile(src, out / "arts" / f"{c['id']}.png")
            copied += 1
        art = {**base_art, **((overrides.get(c["id"]) or {}).get("art") or {})}
        cards[c["id"]] = {
            "name": c["name"], "category": c["category"].lower(), "art": src.is_file(),
            "x": float(art.get("x", 312)), "y": float(art.get("y", 400)), "scale": float(art.get("scale", 1.0)),
        }
    (game / "data" / "enemy_cards_studio.json").write_text(
        json.dumps({"version": 1, "cards": cards}, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"ok": True, "cardsCount": len(cards), "balanceCardsCount": len(cards), "rebakedArts": copied,
            "elapsedMs": int((time.perf_counter() - t0) * 1000)}
