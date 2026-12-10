"""Persistent JSON state store for Spell Card Studio."""

from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any, Dict

from backend.config import DEFAULT_PATHS, DEFAULT_STATE_FILE, ENEMY_STATE_FILE, STATE_FILE, STUDIO_WORKPLACE_DIR, ensure_dirs

_LOCK = threading.Lock()


def default_state() -> Dict[str, Any]:
    state: Dict[str, Any] = {
        "version": 1,
        "paths": dict(DEFAULT_PATHS),
        "globalConfig": {},
        "cardOverrides": {},
        "spellEdits": {},
        "gameplayEdits": {},
        "customPresets": [],
    }
    if DEFAULT_STATE_FILE.is_file():
        try:
            seed = json.loads(DEFAULT_STATE_FILE.read_text(encoding="utf-8"))
            if isinstance(seed, dict):
                if isinstance(seed.get("globalConfig"), dict):
                    state["globalConfig"] = seed["globalConfig"]
                if isinstance(seed.get("cardOverrides"), dict):
                    state["cardOverrides"] = seed["cardOverrides"]
                if isinstance(seed.get("spellEdits"), dict):
                    state["spellEdits"] = seed["spellEdits"]
                if isinstance(seed.get("gameplayEdits"), dict):
                    state["gameplayEdits"] = seed["gameplayEdits"]
                if isinstance(seed.get("customPresets"), list):
                    state["customPresets"] = seed["customPresets"]
        except Exception:
            pass
    return state


def _load_enemy_state() -> Dict[str, Any]:
    """The enemy card set's own state; until first saved it starts from the player's layout. It always uses the
    app's own picture folder (the player's may point elsewhere); the other paths are shared."""
    player = load_state()
    art = {**(player["globalConfig"].get("art") or {}), "scale": 1.1}
    state: Dict[str, Any] = {
        "version": 1,
        "globalConfig": {**player["globalConfig"], "art": art},
        "cardOverrides": {},
        "spellEdits": {},
        "gameplayEdits": {},
        "customPresets": [],
    }
    if ENEMY_STATE_FILE.is_file():
        try:
            state.update(json.loads(ENEMY_STATE_FILE.read_text(encoding="utf-8")))
        except Exception:
            pass
    state["paths"] = {**player["paths"], "workplace_dir": str(STUDIO_WORKPLACE_DIR)}
    return state


def load_state(card_set: str = "player") -> Dict[str, Any]:
    if card_set == "enemy":
        return _load_enemy_state()
    ensure_dirs()
    with _LOCK:
        if not STATE_FILE.exists():
            return default_state()
        try:
            raw = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except Exception:
            return default_state()
        base = default_state()
        if isinstance(raw, dict):
            if isinstance(raw.get("paths"), dict):
                base["paths"].update({k: str(v) for k, v in raw["paths"].items() if v is not None})
            if isinstance(raw.get("globalConfig"), dict):
                base["globalConfig"] = raw["globalConfig"]
            if isinstance(raw.get("cardOverrides"), dict):
                base["cardOverrides"] = raw["cardOverrides"]
            if isinstance(raw.get("spellEdits"), dict):
                base["spellEdits"] = raw["spellEdits"]
            if isinstance(raw.get("gameplayEdits"), dict):
                base["gameplayEdits"] = raw["gameplayEdits"]
            if isinstance(raw.get("customPresets"), list):
                base["customPresets"] = raw["customPresets"]
        for key in ("spells_xlsx", "workplace_dir", "fonts_dir"):
            val = base["paths"].get(key, "")
            if not val or not Path(val).exists():
                base["paths"][key] = DEFAULT_PATHS[key]
        gd_val = base["paths"].get("game_dir", "")
        if not gd_val or not Path(gd_val).exists():
            wp_cand = Path(base["paths"].get("workplace_dir", ""))
            inferred = wp_cand.parent.parent if wp_cand.name.lower() == "workplace" else None
            if inferred and (inferred / "project.godot").is_file():
                base["paths"]["game_dir"] = str(inferred)
            else:
                base["paths"]["game_dir"] = DEFAULT_PATHS["game_dir"]
        return base


def save_state(patch: Dict[str, Any], card_set: str = "player") -> Dict[str, Any]:
    ensure_dirs()
    if card_set == "enemy":
        current = _load_enemy_state()
        for key in ("globalConfig", "cardOverrides", "spellEdits", "gameplayEdits", "customPresets"):
            if patch.get(key) is not None:
                current[key] = patch[key]
        with _LOCK:
            tmp_path = Path(str(ENEMY_STATE_FILE) + ".tmp")
            tmp_path.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp_path, ENEMY_STATE_FILE)
        return current
    with _LOCK:
        current = default_state()
        if STATE_FILE.exists():
            try:
                loaded = json.loads(STATE_FILE.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    current.update(loaded)
            except Exception:
                pass
        if not isinstance(current.get("paths"), dict):
            current["paths"] = dict(DEFAULT_PATHS)
        else:
            merged_paths = dict(DEFAULT_PATHS)
            merged_paths.update(current["paths"])
            current["paths"] = merged_paths

        for key in ("globalConfig", "cardOverrides", "spellEdits", "gameplayEdits", "customPresets"):
            if key in patch and patch[key] is not None:
                current[key] = patch[key]
        if "paths" in patch and isinstance(patch["paths"], dict):
            current["paths"].update({k: str(v) for k, v in patch["paths"].items() if v is not None})
        current["version"] = 1

        tmp_path = Path(str(STATE_FILE) + ".tmp")
        tmp_path.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp_path, STATE_FILE)
        return current
