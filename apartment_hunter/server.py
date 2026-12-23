"""Loopback-only HTTP server for the UI and JSON API. Entry point: uv run hunt."""

import argparse
import json
import math
import re
import secrets
import sys
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

from . import areas, demo, jev, preferences
from .config import load_env, settings
from .criteria import (
    DEFAULT_SAFETY,
    DEFAULT_WEIGHTS,
    clean_limits,
    clean_safety,
    clean_weights,
)
from .pipeline import Busy, Hunter
from .store import Store

MAX_BODY = 512 * 1024
PUBLIC_PHOTOS = 8
NYC_LAT, NYC_LON = (40.47, 40.93), (-74.27, -73.68)
MAX_MARKS, MAX_PLACES = 5000, 3


def public(listing):
    """What the UI needs: trimmed photo lists and no raw page text."""
    out = dict(listing)
    out["photos"] = (listing.get("photos") or [])[:PUBLIC_PHOTOS]
    out["photo_count"] = listing.get("photo_count") or len(listing.get("photos") or [])
    if listing.get("detail"):
        detail = dict(listing["detail"])
        detail.pop("text", None)
        detail["photos"] = (detail.get("photos") or [])[:PUBLIC_PHOTOS]
        out["detail"] = detail
    if listing.get("inspection"):
        inspection = dict(listing["inspection"])
        inspection.pop("vision", None)
        inspection.pop("jev", None)
        out["inspection"] = inspection
    return out


def clean_tiers(tiers):
    out = {}
    for key, value in (tiers or {}).items():
        try:
            value = int(value)
        except (TypeError, ValueError):
            continue
        if str(key).isdigit() and value in (1, 2, 3, 4):
            out[str(key)] = value
    return out


def clean_marks(marks):
    """{id: {state, side, level}}. A mark with nothing set is dropped; past the limit, the newest stay."""
    out = {}
    for key, value in (marks if isinstance(marks, dict) else {}).items():
        if not isinstance(value, dict) or not 0 < len(str(key)) <= 100:
            continue
        state, side, level = value.get("state"), value.get("side"), value.get("level")
        mark = {
            "state": state if state in ("keep", "pass") else None,
            # A corner home has two sides: "S" or "SW", letters in the order N, E, S, W.
            "side": side if isinstance(side, str) and len(side) <= 3 and re.fullmatch("(?=.)N?E?S?W?", side) else None,
            "level": level if type(level) is int and level in (0, 1, 2) else None,
        }
        if any(v is not None for v in mark.values()):
            out[str(key)] = mark
    return dict(list(out.items())[-MAX_MARKS:])


def clean_places(places):
    """At most three of {id, label, lat, lon} inside New York."""
    out = []
    for place in places if isinstance(places, list) else []:
        if not isinstance(place, dict):
            continue
        key, label = str(place.get("id") or "")[:40], str(place.get("label") or "").strip()[:60]
        lat, lon = place.get("lat"), place.get("lon")
        if not key or not label or any(x["id"] == key for x in out):
            continue
        if all(type(v) in (int, float) and math.isfinite(v) for v in (lat, lon)) and (
                NYC_LAT[0] <= lat <= NYC_LAT[1] and NYC_LON[0] <= lon <= NYC_LON[1]):
            out.append({"id": key, "label": label, "lat": lat, "lon": lon})
    return out[:MAX_PLACES]


def missing_photo_keys(s):
    """Names of the .env variables that photo checks still need."""
    missing = [] if s["typesafe_key"] else ["TYPESAFE_API_KEY"]
    if not s["vision_key"] and not s["typesafe_images"]:
        missing.append("TEXT_MODEL_API_KEY (or VISION_API_KEY)")
    return missing


def require_photo_keys():
    """Refuse before a job starts: a deep look would load listing pages and then fail on every photo."""
    missing = missing_photo_keys(settings())
    if missing:
        raise ValueError(f"Photo checks need {' and '.join(missing)} in the .env file. Add the key, "
                         "then restart Apartment Hunter.")


class App:
    def __init__(self, store, hunter, interpret_preferences=preferences.interpret):
        self.store, self.hunter = store, hunter
        self.interpret_preferences = interpret_preferences

    def tiers(self, override=None):
        """Default tiers, then saved tiers, then tiers sent with the request. Values must be 1 to 4."""
        out = dict(areas.DEFAULT_TIERS)
        for source in (self.store.get_setting("tiers") or {}, override or {}):
            out.update(clean_tiers(source))
        return out

    def config(self):
        s = settings()
        return demo.page_config(
            mode="live",
            keys={"photos": not missing_photo_keys(s), "text": bool(s["text_key"] and s["typesafe_key"])},
            weights=clean_weights(self.store.get_setting("weights") or DEFAULT_WEIGHTS),
            limits=clean_limits(self.store.get_setting("limits")),
            safety=clean_safety(self.store.get_setting("safety") or DEFAULT_SAFETY),
            tiers=self.tiers(),
            marks=clean_marks(self.store.get_setting("marks")),
            places=clean_places(self.store.get_setting("places")),
            last_search=self.store.last_run("search"),
            settings={k: s[k] for k in ("chrome_mode", "vision_model", "typesafe_model", "text_model")},
        )

    def listings(self):
        """Every saved listing. The page ranks them."""
        return {"listings": [public(x) for x in self.store.all()], "last_search": self.store.last_run("search")}

    def save_settings(self, body):
        cleaners = {"limits": clean_limits, "weights": clean_weights, "safety": clean_safety}
        for key, clean in cleaners.items():
            if isinstance(body.get(key), dict):
                self.store.set_setting(key, clean(body[key]))
        if isinstance(body.get("tiers"), dict):
            self.store.set_setting("tiers", clean_tiers(body["tiers"]))
        if isinstance(body.get("marks"), dict):
            self.store.set_setting("marks", clean_marks(body["marks"]))
        if isinstance(body.get("places"), list):
            self.store.set_setting("places", clean_places(body["places"]))
        return {"ok": True}

    def post(self, path, body):
        hunter = self.hunter
        if path == "/api/search":
            self.save_settings({"limits": body.get("limits"), "safety": body.get("safety")})
            return {"job": hunter.search(body.get("limits") or {}, body.get("safety") or {}).to_dict()}
        if path == "/api/inspect":
            ids = [str(i) for i in body.get("ids") or []][:60]
            if not ids:
                raise ValueError("Pick at least one listing to inspect")
            require_photo_keys()
            return {"job": hunter.inspect(ids).to_dict()}
        if path == "/api/deep":
            ids = [str(i) for i in body.get("ids") or []][:10]
            if not ids:
                raise ValueError("Pick at least one listing for a deep look")
            require_photo_keys()
            return {"job": hunter.deep_look(ids, body.get("safety") or {}).to_dict()}
        if path == "/api/cancel":
            hunter.cancel()
            return {"ok": True}
        if path == "/api/settings":
            return self.save_settings(body)
        if path == "/api/preferences":
            # A preview only: neither persist settings nor start a search here.
            return self.interpret_preferences(
                body.get("text"), body.get("limits") or {}, body.get("weights") or {},
                self.tiers(body.get("tiers") if isinstance(body.get("tiers"), dict) else None))
        if path == "/api/interpret":
            try:
                return jev.interpret(str(body.get("text") or ""), clean_weights(body.get("weights") or {}))
            except jev.JevError as error:
                raise ValueError(str(error)) from None
        raise LookupError(path)


def make_handler(app, token, port):
    """Without an app this is the demo: the page's files and nothing under /api/."""
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    origins = {None, f"http://127.0.0.1:{port}", f"http://localhost:{port}"}
    mode = "live" if app else "demo"

    class Handler(BaseHTTPRequestHandler):
        def send(self, status, content, mime="application/json", cache="no-store"):
            data = content if isinstance(content, bytes) else content.encode()
            self.send_response(status)
            self.send_header("Content-Type", mime + ("; charset=utf-8" if mime.startswith("text") else ""))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", cache)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)

        def json(self, status, value):
            self.send(status, json.dumps(value))

        def static(self, path):
            if path == "/" + demo.CONFIG:
                return self.json(200, demo.demo_config())
            if path == "/" + demo.EXTENSION and not app:
                return self.send(200, demo.extension_zip(f"http://localhost:{port}/"), demo.TYPES[".zip"])
            found = demo.find(path)
            if not found:
                return self.send(404, "Not found", "text/plain")
            name, file = found
            data = file.read_bytes()
            if name == "index.html":
                data = demo.fill(data.decode(), token, mode).encode()
            # Large files that rarely change may stay in the browser; code and settings are always fetched.
            keep = name.startswith(("data/", "fonts/", "demo/photos/"))
            self.send(200, data, demo.TYPES[file.suffix], "private, max-age=3600" if keep else "no-store")

        def do_GET(self):
            if self.headers.get("Host") not in hosts:
                return self.send(403, "Forbidden", "text/plain")
            path = urlparse(self.path).path
            if app:
                if path == "/api/config":
                    return self.json(200, app.config())
                if path == "/api/listings":
                    return self.json(200, app.listings())
                if path == "/api/status":
                    return self.json(200, app.hunter.status())
            return self.static(path)

        do_HEAD = do_GET

        def do_POST(self):
            if not app and self.headers.get("Host") in hosts:
                return self.json(404, {"error": "The demo has no server actions"})
            if (self.headers.get("Host") not in hosts or self.headers.get("X-Hunter-Token") != token
                    or self.headers.get("Origin") not in origins):
                return self.json(403, {"error": "Local requests from the Apartment Hunter page only"})
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= MAX_BODY:
                    raise ValueError("Invalid request size")
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    raise ValueError("Send a JSON object")
                self.json(200, app.post(urlparse(self.path).path, body))
            except Busy as error:
                self.json(409, {"error": str(error)})
            except LookupError:
                self.json(404, {"error": "Unknown endpoint"})
            except (ValueError, TypeError) as error:
                self.json(400, {"error": str(error)})
            except Exception as error:  # Report, do not hide: the UI shows this message.
                self.json(500, {"error": f"Server error: {type(error).__name__}: {error}"[:400]})

        def log_message(self, *_):
            pass

    return Handler


def check():
    """Quick diagnostics: keys, model endpoints, and the Chrome connection."""
    from .client import post_json

    s = settings()
    print("TypeSafe key:", "set" if s["typesafe_key"] else "MISSING (TYPESAFE_API_KEY)")
    print("Vision key:", "set" if s["vision_key"] else "MISSING (VISION_API_KEY or TEXT_MODEL_API_KEY)")
    try:
        result = post_json("https://api.typesafe.ai/v1/systemone", s["typesafe_key"], {
            "model": s["typesafe_model"], "state": "A bright apartment with large windows.",
            "questions": {"bright": {"type": "noul", "instructions": "Is the apartment bright?"}}})
        print("Jev:", result.get("model"), "answered", result["answers"]["bright"]["noul"])
    except Exception as error:
        print("Jev: FAILED", error)
    print("Chrome mode:", s["chrome_mode"], "(if Chrome asks \"Allow remote debugging?\", click Allow)")
    try:
        from .pipeline import default_chrome

        default_chrome().connect()
        print("Chrome: connected")
    except Exception as error:
        print("Chrome: FAILED", error)


class PageServer(ThreadingHTTPServer):
    """A page load asks for some 40 small files at once; the standard queue of 5 drops part of them."""
    request_queue_size = 128
    daemon_threads = True


def serve(app, token, port, banner, open_page):
    try:
        server = PageServer(("127.0.0.1", port), make_handler(app, token, port))
    except OSError as error:
        sys.exit(f"Port {port} is busy ({error}). Is Apartment Hunter already running? Try --port.")
    url = f"http://127.0.0.1:{port}"
    print(banner.format(url=url), flush=True)
    if open_page:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def main(argv=None):
    parser = argparse.ArgumentParser(prog="hunt", description="Apartment Hunter: rank NYC rentals your way.")
    parser.add_argument("--port", type=int)
    parser.add_argument("--no-open", action="store_true", help="Do not open the page in your browser")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Check keys, Jev, and the Chrome connection")
    mode.add_argument("--demo", action="store_true", help="Show the page with invented homes; no keys or Chrome")
    mode.add_argument("--export-demo", metavar="FOLDER", help="Write the demo as static files for any web host")
    parser.add_argument("--site", metavar="HOST", help="With --export-demo: the host name the website will have")
    args = parser.parse_args(argv)
    # The demo modes come first: they must not read .env or touch the data folder.
    if args.export_demo:
        try:
            folder, count, size = demo.export(args.export_demo, args.site)
        except (ValueError, OSError) as error:
            sys.exit(str(error))
        return print(f"Demo written to {folder} ({count} files, {size / 1e6:.1f} MB)")
    if args.demo:
        return serve(None, "", args.port or settings()["port"], "Apartment Hunter demo, invented homes: {url}",
                     not args.no_open)
    load_env()
    if args.check:
        return check()
    s = settings()
    s["home"].mkdir(parents=True, exist_ok=True)
    store = Store(s["home"] / "hunter.db")
    serve(App(store, Hunter(store)), secrets.token_urlsafe(24), args.port or s["port"],
          f"Apartment Hunter: {{url}}  (data in {s['home']})", not args.no_open)


if __name__ == "__main__":
    main()
