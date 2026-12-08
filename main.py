"""Spell Card Studio launcher for Behind The Curtain."""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import sys
import threading
import time
import traceback
import urllib.request
import webbrowser
from pathlib import Path

if getattr(sys, "frozen", False):
    HERE = Path(sys.executable).resolve().parent
else:
    HERE = Path(__file__).resolve().parent
os.chdir(HERE)
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

DATA_DIR = HERE / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
LOG_PATH = DATA_DIR / "app_debug.log"

if sys.stdout is None or sys.stderr is None:
    log_file = open(LOG_PATH, "a", encoding="utf-8", buffering=1)
    sys.stdout = log_file
    sys.stderr = log_file

from backend.config import DEFAULT_PORT  # noqa: E402
from backend.server import create_server  # noqa: E402


def _set_app_user_model_id() -> None:
    if os.name == "nt":
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("BehindTheCurtain.SpellCardStudio")
        except Exception:
            pass


def _is_own_server_running(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1.5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data.get("app") == "spell-card-studio"
    except Exception:
        return False


def run() -> None:
    _set_app_user_model_id()

    parser = argparse.ArgumentParser(description="Spell Card Studio — Behind The Curtain")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="HTTP port (default 7755)")
    parser.add_argument("--server-only", action="store_true", help="Run HTTP server without UI window")
    parser.add_argument("--browser", action="store_true", help="Open in default web browser instead of pywebview")
    args = parser.parse_args()

    if args.server_only and _is_own_server_running(args.port):
        return

    server = None
    actual_port = args.port
    last_err: OSError | None = None
    for attempt in range(10):
        try:
            server, actual_port = create_server("127.0.0.1", args.port)
            last_err = None
            break
        except OSError as exc:
            last_err = exc
            if _is_own_server_running(args.port):
                if args.server_only:
                    return
                server = None
                actual_port = args.port
                last_err = None
                break
            if attempt < 9:
                time.sleep(0.3)

    if last_err is not None:
        if args.server_only:
            print(f"[SpellCardStudio] Port {args.port} busy in --server-only mode: {last_err}")
            sys.exit(1)
        server, actual_port = create_server("127.0.0.1", 0)

    url = f"http://127.0.0.1:{actual_port}"

    if server is not None:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        print(f"[SpellCardStudio] Server listening at {url}")

    if args.server_only:
        try:
            while True:
                time.sleep(1.0)
        except KeyboardInterrupt:
            pass
        finally:
            if server is not None:
                server.shutdown()
        return

    if not args.browser:
        try:
            import webview  # type: ignore

            os.environ.setdefault(
                "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--autoplay-policy=no-user-gesture-required",
            )
            webview.create_window(
                "Spell Card Studio — Behind The Curtain",
                url,
                width=1540,
                height=940,
                min_size=(1100, 700),
                background_color="#0b101b",
            )
            webview.start(debug=False)
            if server is not None:
                server.shutdown()
            return
        except Exception as exc:
            print(f"[SpellCardStudio] pywebview unavailable ({exc}), falling back to browser.")

    webbrowser.open(url)
    try:
        while True:
            time.sleep(1.0)
    except KeyboardInterrupt:
        pass
    finally:
        if server is not None:
            server.shutdown()


if __name__ == "__main__":
    try:
        run()
    except BaseException:
        with open(LOG_PATH, "a", encoding="utf-8") as f:
            f.write(traceback.format_exc() + "\n")
        raise
