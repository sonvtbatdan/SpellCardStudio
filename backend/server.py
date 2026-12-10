"""Threaded HTTP server for Spell Card Studio."""

from __future__ import annotations

import base64
import json
import mimetypes
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
from urllib.parse import parse_qs, unquote, urlparse

from backend.assets_index import build_assets_catalog, serve_processed_image
from backend.config import DATA_DIR, DEFAULT_PORT, STUDIO_CARD_FRAME_V2_DIR, STUDIO_WORKPLACE_DIR, UPLOADS_DIR, WEB_DIR, ensure_dirs
from backend.enemy_cards import ENEMY_WP, ensure_enemy_assets, load_enemy_spells, sync_enemy_to_game
from backend.game_sync import load_game_base_cards, resolve_game_dir, sync_studio_to_game
from backend.spells_loader import export_spells_excel, load_spells
from backend.state_store import load_state, save_state

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("font/ttf", ".ttf")
mimetypes.add_type("font/otf", ".otf")


def _safe_child(root: Path, rel_path: str) -> Optional[Path]:
    root_resolved = root.resolve()
    rel_clean = rel_path.lstrip("/\\")
    try:
        candidate = (root_resolved / rel_clean).resolve()
        candidate.relative_to(root_resolved)
        return candidate
    except Exception:
        return None


def _decode_data_url(data_url: str) -> bytes:
    if "," in data_url and data_url.startswith("data:"):
        _, b64 = data_url.split(",", 1)
    else:
        b64 = data_url
    return base64.b64decode(b64)


def _sanitize_filename(name: str, fallback: str = "card.png") -> str:
    stem = Path(name).stem
    ext = Path(name).suffix.lower() or ".png"
    clean = re.sub(r"[^A-Za-z0-9._ -]+", "_", stem).strip(" ._")
    if not clean:
        clean = Path(fallback).stem
    return f"{clean}{ext}"


def build_bootstrap_payload(card_set: str = "player") -> Dict[str, Any]:
    state = load_state(card_set)
    paths = state["paths"]
    if card_set == "enemy":
        ensure_enemy_assets(paths["workplace_dir"])
        return {
            "ok": True,
            "spells": load_enemy_spells(paths["workplace_dir"]),
            "spellsError": "",
            "baseGameplay": {},
            "assets": build_assets_catalog(paths["workplace_dir"], paths["fonts_dir"], UPLOADS_DIR),
            "state": state,
        }
    spells = []
    spells_error = ""
    try:
        spells = load_spells(paths["spells_xlsx"], paths["workplace_dir"], UPLOADS_DIR)
    except Exception as exc:
        spells_error = str(exc)

    game_dir = resolve_game_dir(paths)
    base_gameplay: Dict[str, Any] = {}
    try:
        base_gameplay = load_game_base_cards(game_dir)
    except Exception as exc:
        if not spells_error:
            spells_error = f"Game base cards load warning: {exc}"

    # Ensure every playable MarbleCards card (e.g. ghost_of_the_well) is listed in Studio
    existing_ids = {s.get("id") for s in spells}
    empty_slot = {"value": "", "icon": "", "kind": "", "raw": ""}
    for cid, gp in base_gameplay.items():
        if cid in existing_ids:
            continue
        code = str(gp.get("code", "")).upper()
        l0_txt = str((gp.get("levels") or [{}])[0].get("text", ""))
        spells.append({
            "id": cid,
            "name": gp.get("name", cid),
            "pattern": " → ".join({"F": "Fire", "W": "Water", "A": "Air"}.get(ch, ch) for ch in code),
            "code": code,
            "patternLength": len(code),
            "rarity": gp.get("rarity", "Common"),
            "category": gp.get("category", "Utility"),
            "type": gp.get("type", "Spell"),
            "target": "Target" if gp.get("targeted") else "",
            "fire": code.count("F"),
            "water": code.count("W"),
            "air": code.count("A"),
            "cooldown": None,
            "effect": l0_txt,
            "cleanEffect": l0_txt,
            "flavor": "",
            "reviewNote": "",
            "slot1Stat": dict(empty_slot),
            "slot2Stat": dict(empty_slot),
            "slot3Stat": dict(empty_slot),
            "slot4Stat": dict(empty_slot),
            "hasDurability": False,
            "durabilityValue": "",
            "hasCharge": False,
            "chargeValue": "",
            "tubeMode": "none",
            "matchedArt": "",
            "matchedArtV3": "",
            "matchedBg": "",
        })

    assets = build_assets_catalog(paths["workplace_dir"], paths["fonts_dir"], UPLOADS_DIR)
    return {
        "ok": True,
        "spells": spells,
        "spellsError": spells_error,
        "baseGameplay": base_gameplay,
        "assets": assets,
        "state": state,
    }


class StudioHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 64


class StudioHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "SpellCardStudio/1.0"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _card_set(self) -> str:
        return "enemy" if "cardset=enemy" in (self.headers.get("Cookie") or "") else "player"

    def _send_json(self, code: int, payload: Any) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _send_bytes(self, code: int, data: bytes, content_type: str, cache_sec: int = 0) -> None:
        try:
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            if cache_sec > 0:
                self.send_header("Cache-Control", f"public, max-age={cache_sec}")
            else:
                self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        data = json.loads(raw.decode("utf-8"))
        return data if isinstance(data, dict) else {}

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        qs = parse_qs(parsed.query)

        if path == "/api/health":
            self._send_json(200, {"ok": True, "app": "spell-card-studio", "port": self.server.server_port})
            return

        if path == "/api/bootstrap":
            try:
                self._send_json(200, build_bootstrap_payload(self._card_set()))
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)})
            return

        if path.startswith("/api/asset/"):
            self._handle_asset(path[len("/api/asset/"):], qs)
            return

        self._handle_static(path)

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
            return

        if path == "/api/reload":
            try:
                self._send_json(200, build_bootstrap_payload(self._card_set()))
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)})
            return

        if path == "/api/state":
            try:
                saved = save_state(body, self._card_set())
                self._send_json(200, {"ok": True, "state": saved})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)})
            return

        if path == "/api/upload-asset":
            self._handle_upload_asset(body)
            return

        if path == "/api/export-png":
            self._handle_export_png(body)
            return

        if path == "/api/export-excel":
            self._handle_export_excel(body)
            return

        if path == "/api/sync-to-game":
            self._handle_sync_to_game(body)
            return

        self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path}"})

    def _handle_asset(self, rest: str, qs: Dict[str, list[str]]) -> None:
        parts = rest.split("/", 1)
        if len(parts) != 2:
            self._send_json(400, {"ok": False, "error": "Invalid asset path"})
            return
        root_name, rel_path = parts
        state = load_state(self._card_set())
        paths = state["paths"]

        root_map = {
            "workplace": Path(paths["workplace_dir"]),
            "fonts": Path(paths["fonts_dir"]),
            "uploads": UPLOADS_DIR,
        }
        root_dir = root_map.get(root_name)
        if root_dir is None:
            self._send_json(404, {"ok": False, "error": f"Unknown asset root: {root_name}"})
            return

        target = _safe_child(root_dir, rel_path)
        # (the same URL is a different picture in each card set: the browser must not keep it)
        per_set = root_name == "workplace" and rel_path.startswith(("card_frame_v2/", "Description BG", "enemy_"))
        if root_name == "workplace" and self._card_set() == "enemy":
            muted = _safe_child(ENEMY_WP, rel_path)
            if muted is not None and muted.is_file():
                target = muted
        if (target is None or not target.is_file()) and root_name == "workplace" and rel_path.replace("\\", "/").lstrip("/").startswith("card_frame_v2/"):
            studio_cand = _safe_child(STUDIO_WORKPLACE_DIR, rel_path)
            if studio_cand is not None and studio_cand.is_file():
                target = studio_cand
        if target is None or not target.is_file():
            self._send_json(404, {"ok": False, "error": f"Asset not found: {rel_path}"})
            return

        ext = target.suffix.lower()
        if ext in (".ttf", ".otf", ".woff", ".woff2"):
            ctype = "font/ttf" if ext == ".ttf" else ("font/otf" if ext == ".otf" else "application/octet-stream")
            self._send_bytes(200, target.read_bytes(), ctype, cache_sec=3600)
            return

        trim = qs.get("trim", ["0"])[0] in ("1", "true", "yes")
        thumb_raw = qs.get("thumb", [None])[0]
        max_raw = qs.get("max", [None])[0]
        thumb = int(thumb_raw) if thumb_raw and thumb_raw.isdigit() else None
        max_dim = int(max_raw) if max_raw and max_raw.isdigit() else None

        if ext in (".png", ".jpg", ".jpeg", ".webp"):
            try:
                data = serve_processed_image(target, trim=trim, thumb=thumb, max_dim=max_dim)
                self._send_bytes(200, data, "image/png" if (trim or thumb or max_dim or ext == ".png") else "image/jpeg", cache_sec=0 if per_set else 1800)
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)})
            return

        ctype, _ = mimetypes.guess_type(str(target))
        self._send_bytes(200, target.read_bytes(), ctype or "application/octet-stream", cache_sec=300)

    def _handle_upload_asset(self, body: Dict[str, Any]) -> None:
        category = str(body.get("category") or "art").strip().lower()
        if category not in ("art", "bg", "frames", "icons", "desc_bg"):
            self._send_json(400, {"ok": False, "error": f"Invalid upload category: {category}"})
            return

        filename = _sanitize_filename(str(body.get("filename") or "upload.png"), "upload.png")
        data_url = str(body.get("dataUrl") or "")
        if not data_url:
            self._send_json(400, {"ok": False, "error": "Missing dataUrl"})
            return

        try:
            raw = _decode_data_url(data_url)
        except Exception as exc:
            self._send_json(400, {"ok": False, "error": f"Invalid image data: {exc}"})
            return

        ensure_dirs()
        dest_dir = UPLOADS_DIR / category
        dest = dest_dir / filename
        if dest.exists():
            stem = dest.stem
            idx = 2
            while (dest_dir / f"{stem}_{idx}{dest.suffix}").exists():
                idx += 1
            dest = dest_dir / f"{stem}_{idx}{dest.suffix}"
        dest.write_bytes(raw)

        state = load_state(self._card_set())
        paths = state["paths"]
        catalog = build_assets_catalog(paths["workplace_dir"], paths["fonts_dir"], UPLOADS_DIR)
        url_base = f"/api/asset/uploads/{category}/{dest.name}"
        self._send_json(200, {
            "ok": True,
            "category": category,
            "filename": dest.name,
            "url": url_base,
            "assets": catalog,
        })

    def _handle_export_png(self, body: Dict[str, Any]) -> None:
        state = load_state()
        export_dir = Path(str(body.get("exportDir") or state["paths"]["export_dir"]))
        if self._card_set() == "enemy":
            export_dir = export_dir / "enemy"
        filename = _sanitize_filename(str(body.get("filename") or "spell_card.png"), "spell_card.png")
        data_url = str(body.get("dataUrl") or "")
        if not data_url:
            self._send_json(400, {"ok": False, "error": "Missing dataUrl"})
            return
        try:
            raw = _decode_data_url(data_url)
            export_dir.mkdir(parents=True, exist_ok=True)
            out_path = export_dir / filename
            out_path.write_bytes(raw)
            self._send_json(200, {"ok": True, "path": str(out_path)})
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _handle_export_excel(self, body: Dict[str, Any]) -> None:
        state = load_state()
        paths = state["paths"]
        out_str = str(body.get("outputPath") or (DATA_DIR / "spells_edited.xlsx"))
        out_path = Path(out_str)
        try:
            spells = load_spells(paths["spells_xlsx"], paths["workplace_dir"], UPLOADS_DIR)
            saved_path = export_spells_excel(spells, state.get("spellEdits", {}), out_path)
            self._send_json(200, {"ok": True, "path": str(saved_path)})
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _handle_sync_to_game(self, body: Dict[str, Any]) -> None:
        try:
            res = sync_enemy_to_game() if self._card_set() == "enemy" else sync_studio_to_game(force_all=bool(body.get("force", False)))
            self._send_json(200, res)
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _handle_static(self, path: str) -> None:
        rel = "index.html" if path in ("", "/") else path.lstrip("/")
        target = _safe_child(WEB_DIR, rel)
        if target is None or not target.is_file():
            self._send_json(404, {"ok": False, "error": f"Not found: {path}"})
            return
        ctype, _ = mimetypes.guess_type(str(target))
        self._send_bytes(200, target.read_bytes(), ctype or "application/octet-stream", cache_sec=0)


def create_server(host: str = "127.0.0.1", port: int = DEFAULT_PORT) -> Tuple[ThreadingHTTPServer, int]:
    ensure_dirs()
    server = StudioHTTPServer((host, port), StudioHandler)
    return server, server.server_port
