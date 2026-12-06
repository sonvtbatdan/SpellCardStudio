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
STATE_FILE = DATA_DIR / "studio_state.json"
THUMB_CACHE_DIR = DATA_DIR / "thumb_cache"
TRIM_CACHE_DIR = DATA_DIR / "trim_cache"
FRAME_META_FILE = TRIM_CACHE_DIR / "frame_meta.json"
UPLOADS_DIR = DATA_DIR / "uploads"

DEFAULT_PORT = 7755

DEFAULT_PATHS = {
    "spells_xlsx": r"D:\GitHub Projects\03_games\Behind The Curtain\docs\spells_4slots.xlsx",
    "workplace_dir": r"D:\GitHub Projects\03_games\Behind The Curtain\assets\Workplace",
    "fonts_dir": r"D:\GitHub Projects\03_games\Behind The Curtain\assets\Global\Fonts",
    "export_dir": r"D:\GitHub Projects\03_games\Behind The Curtain\assets\Workplace\exported_cards",
}


def ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    THUMB_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    TRIM_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    for sub in ("art", "bg", "frames", "icons", "desc_bg"):
        (UPLOADS_DIR / sub).mkdir(parents=True, exist_ok=True)
