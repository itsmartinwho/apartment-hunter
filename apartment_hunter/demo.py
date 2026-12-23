"""The page's files, its settings lists, and the demo: invented homes, no server work, hostable as it is."""

import json
import os
import re
import shutil
import sys
import zipfile
from html import escape
from io import BytesIO
from pathlib import Path
from urllib.parse import unquote, urlsplit

from . import areas, subway
from .config import STATIC
from .criteria import (
    AMENITIES,
    CRITERIA,
    DEFAULT_SAFETY,
    DEFAULT_WEIGHTS,
    PRESETS,
    clean_limits,
    clean_safety,
    clean_weights,
    default_limits,
)

UI_BOROUGHS = ("Manhattan", "Brooklyn")
TYPES = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
         ".gz": "application/gzip", ".webp": "image/webp", ".jpg": "image/jpeg", ".woff2": "font/woff2",
         ".svg": "image/svg+xml", ".txt": "text/plain", ".zip": "application/zip"}
TOP_FILES = ("index.html", "app.js", "style.css", "icon.svg")
FOLDERS = {"js": (".js",), "data": (".json", ".gz"), "demo": (".json", ".webp", ".jpg"), "fonts": (".woff2", ".txt")}
TITLE = "Find your New York apartment"
ABOUT = "StreetEasy and Zillow in one search, best first."
PICTURE = "demo/share.jpg"  # 1200 by 630, example homes.
CONFIG = "demo/config.json"  # Generated, never read from disk.
EXTENSION = "apartment-hunter-extension.zip"  # Generated: the browser extension that brings the homes in.
EXTENSION_FILES = Path(__file__).parent / "extension"
LOCAL = "http://localhost:8777/"
HOST_NAME = re.compile(r"[a-z0-9-]+(\.[a-z0-9-]+)+")
MARKER = ".apartment-hunter-demo"  # Marks a folder as an export and lists the files the export wrote there.
# Fixed, not from the environment: the demo must say nothing about this computer. A test keeps the model names
# equal to the defaults in config.py.
SETTINGS = {"chrome_mode": "demo", "vision_model": "google/gemini-3.8-flash", "typesafe_model": "jev-latest",
            "text_model": "inception/mercury-2.5"}


def page_config(*, mode, keys, weights, limits, safety, tiers, marks, places, last_search, settings):
    """The shape of /api/config: the user's part as given, plus the lists every page needs."""
    table = areas.load()
    stations = {}
    for s in subway.load():
        if s.borough in UI_BOROUGHS:
            stations.setdefault((s.complex_id, s.name), {"name": s.name, "lines": list(s.lines), "lat": s.lat,
                                                         "lon": s.lon})
    return {
        "mode": mode,
        "keys": keys,
        "criteria": [{k: c[k] for k in ("id", "label", "pass", "weight", "group", "help")} for c in CRITERIA],
        "weights": weights,
        "limits": limits,
        "safety": safety,
        "tiers": tiers,
        "marks": marks,
        "places": places,
        "default_tiers": dict(areas.DEFAULT_TIERS),
        "default_limits": default_limits(),
        "areas": [{"id": a.id, "name": a.name, "short": a.short, "level": a.level, "parent_id": a.parent_id,
                   "borough": a.borough, "box": [round(v, 5) for v in a.box] if a.box else None}
                  for a in sorted(table.values(), key=lambda a: (a.borough, a.level, a.name))
                  if a.borough in UI_BOROUGHS],
        "amenities": [{"id": k, **v} for k, v in AMENITIES.items()],  # With each site's own code for it.
        "presets": PRESETS,
        "stations": list(stations.values()),
        "last_search": last_search,
        "settings": settings,
    }


def demo_config():
    """Defaults only: the user's saved settings never reach the demo."""
    return page_config(
        mode="demo", keys={"photos": True, "text": True}, weights=clean_weights(DEFAULT_WEIGHTS),
        limits=clean_limits(None), safety=clean_safety(DEFAULT_SAFETY), tiers=dict(areas.DEFAULT_TIERS),
        marks={}, places=[], last_search=None, settings=dict(SETTINGS))


def allowed(parts):
    """True for a path inside the static folder that may be served. No "..", dot-files, or "_" files."""
    if not parts or any(not p or p.startswith((".", "_")) or "\\" in p or "\0" in p for p in parts):
        return False
    if len(parts) == 1:
        return parts[0] in TOP_FILES or parts[0] == EXTENSION
    return Path(parts[-1]).suffix in FOLDERS.get(parts[0], ())


def find(path):
    """(relative name, file) behind a URL path, or None. A symlink that leaves the static folder is not followed."""
    name = unquote(path.removeprefix("/")) or "index.html"
    parts = name.split("/")
    if not allowed(parts):
        return None
    try:
        root = STATIC.resolve()
        file = root.joinpath(*parts).resolve(strict=True)
        if not file.is_relative_to(root) or not file.is_file():
            return None
    except (OSError, ValueError):
        return None
    return name, file


def fill(html, token, mode):
    return html.replace("__TOKEN__", token).replace("__MODE__", mode)


def extension_zip(home):
    """The browser extension, able to talk to the page at `home` and no other. The same input gives the same bytes."""
    manifest = json.loads((EXTENSION_FILES / "manifest.json").read_text(encoding="utf-8"))
    live, url = manifest["content_scripts"][0]["matches"][0], urlsplit(home)
    names = ("localhost", "127.0.0.1") if url.hostname in ("localhost", "127.0.0.1") else (url.hostname,)
    port = f":{url.port}" if url.port else ""
    pages = [f"{url.scheme}://{name}{port}/*" for name in names]
    manifest["homepage_url"] = f"{url.scheme}://{url.netloc}/"
    manifest["content_scripts"][0]["matches"] = pages
    manifest["host_permissions"] = [x for x in manifest["host_permissions"] if x != live] + pages
    out = BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as box:
        for file in sorted(EXTENSION_FILES.iterdir()):
            if file.suffix in (".js", ".json", ".png") and not file.name.startswith("."):
                data = json.dumps(manifest, indent=2).encode() if file.name == "manifest.json" else file.read_bytes()
                box.writestr(zipfile.ZipInfo(file.name, (2026, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)
    return out.getvalue()


def share_tags(site=None):
    """What a link to the hosted page shows in a chat or a post. The picture needs the site's own host name."""
    tags = [("name", "description", ABOUT), ("property", "og:type", "website"), ("property", "og:title", TITLE),
            ("property", "og:description", ABOUT)]
    if site and HOST_NAME.fullmatch(site):
        tags += [("property", "og:url", f"https://{site}/"), ("property", "og:image", f"https://{site}/{PICTURE}"),
                 ("property", "og:image:width", "1200"), ("property", "og:image:height", "630"),
                 ("property", "og:image:alt", "One sentence as filters, and the three best homes on a sunlit New York"),
                 ("name", "twitter:card", "summary_large_image")]
    return "".join(f'  <meta {kind}="{name}" content="{escape(text)}">\n' for kind, name, text in tags)


def page_files():
    """[(relative name, file)] of everything the page may load from disk."""
    names = sorted(p.relative_to(STATIC).as_posix() for p in STATIC.rglob("*") if p.is_file())
    found = (find("/" + name.replace("%", "%25")) for name in names if name != CONFIG)
    return [item for item in found if item]


def _inside(folder, name):
    """The target path for an exported file; refuses a link that would lead outside the folder."""
    target = folder / name
    if not target.resolve().is_relative_to(folder.resolve()):
        raise ValueError(f"{target} links outside {folder}. Remove that link first.")
    return target


def export(folder, site=None):
    """Write the website as static files. Returns (folder, file count, bytes). `site`: the host name it will have,
    which its extension needs. Without one the extension works only with the page at LOCAL.

    Only an empty folder or an earlier export is accepted, and only files an earlier export wrote are removed.
    """
    folder = Path(folder).expanduser().resolve()
    marker = folder / MARKER
    if folder.exists() and (not folder.is_dir() or (any(folder.iterdir()) and not marker.is_file())):
        raise ValueError(f"{folder} exists and is not an earlier demo export. Choose a new or empty folder.")
    sources = dict(page_files())
    names = [*sources, CONFIG, EXTENSION]
    if site and not HOST_NAME.fullmatch(site):
        raise ValueError(f"{site} is not a host name like homes.example.com")
    old = marker.read_text().splitlines() if marker.is_file() else []
    folder.mkdir(parents=True, exist_ok=True)
    for name in set(old) - set(names):
        if allowed(name.split("/")):
            _inside(folder, name).unlink(missing_ok=True)
    # Listed before copying, so an export that stops halfway can be run again.
    _inside(folder, MARKER).write_text("\n".join(names) + "\n")
    size = 0
    for name in names:
        target = _inside(folder, name)
        target.parent.mkdir(parents=True, exist_ok=True)
        if name == CONFIG:
            target.write_text(json.dumps(demo_config()), encoding="utf-8")
        elif name == EXTENSION:
            target.write_bytes(extension_zip(f"https://{site}/" if site else LOCAL))
        elif name == "index.html":
            html = fill(sources[name].read_text(encoding="utf-8"), "", "demo")
            target.write_text(html.replace("</head>", share_tags(site) + "</head>", 1), encoding="utf-8")
        else:
            shutil.copyfile(sources[name], target)
        size += target.stat().st_size
    return folder, len(names), size


if __name__ == "__main__":  # Standard library only, so a web host can build the site without installing anything.
    folder, count, size = export(sys.argv[1], os.environ.get("VERCEL_PROJECT_PRODUCTION_URL"))
    print(f"{count} files, {size / 1e6:.1f} MB, in {folder}")
