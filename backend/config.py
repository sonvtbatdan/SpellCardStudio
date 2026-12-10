"""Configuration and default paths for Spell Card Studio."""

from __future__ import annotations

import sys
from pathlib import Path

if getattr(sys, "frozen", False):
    APP_ROOT = Path(sys.executable).resolve().parent
    WEB_DIR = Path(getattr(sys, "_MEIPASS", APP_ROOT)) / "web"
else:
    APP_ROOT = Path(__file__).resolve().parent.parent
    WEB_DIR = APP_ROOT / "web"
DATA_DIR = APP_ROOT / "data"
ASSETS_DIR = APP_ROOT / "assets"
STUDIO_WORKPLACE_DIR = ASSETS_DIR / "workplace"
STUDIO_CARD_FRAME_V2_DIR = STUDIO_WORKPLACE_DIR / "card_frame_v2"
DEFAULT_STATE_FILE = ASSETS_DIR / "default_state.json"
STATE_FILE = DATA_DIR / "studio_state.json"
ENEMY_STATE_FILE = DATA_DIR / "studio_state_enemy.json"
THUMB_CACHE_DIR = DATA_DIR / "thumb_cache"
TRIM_CACHE_DIR = DATA_DIR / "trim_cache"
FRAME_META_FILE = TRIM_CACHE_DIR / "frame_meta.json"
SYNC_CACHE_FILE = DATA_DIR / "game_sync_cache.json"
UPLOADS_DIR = DATA_DIR / "uploads"

DEFAULT_PORT = 7755

DEFAULT_PATHS = {
    "spells_xlsx": str(ASSETS_DIR / "spells_4slots.xlsx"),
    "workplace_dir": str(ASSETS_DIR / "workplace"),
    "fonts_dir": str(ASSETS_DIR / "fonts"),
    "export_dir": str(DATA_DIR / "exported_cards"),
    "game_dir": r"D:\GitHub Projects\03_games\Behind The Curtain",
}


def ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    THUMB_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    TRIM_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    for sub in ("art", "bg", "frames", "icons", "desc_bg"):
        (UPLOADS_DIR / sub).mkdir(parents=True, exist_ok=True)
