"""Static files, the demo server, the export, and the first-run key checks. Offline; uses a real loopback server."""

import contextlib
import http.client
import io
import json
import subprocess
import sys
import threading
import zipfile
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

from apartment_hunter import config, demo, server
from apartment_hunter.pipeline import Hunter
from apartment_hunter.store import Store

ROOT = Path(__file__).resolve().parents[1]
KEYS = ("TYPESAFE_API_KEY", "TEXT_MODEL_API_KEY", "VISION_API_KEY", "TYPESAFE_IMAGES")
FILES = {
    "index.html": '<meta name="hunter-token" content="__TOKEN__"><meta name="hunter-mode" content="__MODE__">',
    "app.js": "app", "style.css": "css", "icon.svg": "<svg/>", "js/geo.js": "geo", "js/ui/list.js": "list",
    "data/transit.json": "{}", "data/city.bin.gz": b"\x1f\x8bcity", "demo/homes.json": "[]",
    "demo/photos/p001.webp": b"RIFF", "fonts/a.woff2": b"wOF2", "fonts/OFL.txt": "licence",
    # Never served or exported.
    "_proto.html": "no", "data/.x": "no", "data/_x.json": "no", "data/x.py": "no", "notes.md": "no",
    "js/__pycache__/a.js": "no",
}


@pytest.fixture(autouse=True)
def no_keys(monkeypatch):
    for name in KEYS:
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def static(tmp_path, monkeypatch):
    root = tmp_path / "static"
    for name, content in FILES.items():
        file = root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(content if isinstance(content, bytes) else content.encode())
    (tmp_path / "server.py").write_text("secret")
    (root / "js" / "out.js").symlink_to(tmp_path / "server.py")
    monkeypatch.setattr(demo, "STATIC", root)
    return root


@contextlib.contextmanager
def serving(app, token):
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), None)
    port = httpd.server_address[1]
    httpd.RequestHandlerClass = server.make_handler(app, token, port)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        yield port
    finally:
        httpd.shutdown()
        httpd.server_close()


def request(port, path, method="GET", body=None, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    conn.request(method, path, body=json.dumps(body).encode() if body is not None else None,
                 headers={"Host": f"127.0.0.1:{port}", **(headers or {})})
    response = conn.getresponse()
    return response.status, response.headers, response.read()


@pytest.fixture
def live(tmp_path, static):
    store = Store(tmp_path / "t.db")
    app = server.App(store, Hunter(store, chrome_factory=lambda: None))
    with serving(app, "tok") as port:
        yield port, app


@pytest.mark.parametrize("path, mime, cached", [
    ("/app.js", "text/javascript; charset=utf-8", False), ("/style.css", "text/css; charset=utf-8", False),
    ("/js/geo.js?v=2", "text/javascript; charset=utf-8", False), ("/js/ui/list.js", "text/javascript; charset=utf-8",
                                                                  False),
    ("/data/transit.json", "application/json", True), ("/data/city.bin.gz", "application/gzip", True),
    ("/demo/homes.json", "application/json", False), ("/demo/photos/p001.webp", "image/webp", True),
    ("/fonts/a.woff2", "font/woff2", True), ("/fonts/OFL.txt", "text/plain; charset=utf-8", True),
    ("/icon.svg", "image/svg+xml", False), ("/js/%67eo.js", "text/javascript; charset=utf-8", False),
])
def test_static_files_keep_their_bytes_and_type(live, static, path, mime, cached):
    status, headers, data = request(live[0], path)
    name = path.split("?")[0].lstrip("/").replace("%67", "g")
    assert status == 200 and data == (static / name).read_bytes() and headers["Content-Type"] == mime
    assert headers["Cache-Control"] == ("private, max-age=3600" if cached else "no-store")
    assert headers["Content-Encoding"] is None
    status, headers, empty = request(live[0], path, "HEAD")
    assert status == 200 and empty == b"" and headers["Content-Length"] == str(len(data))


@pytest.mark.parametrize("path", [
    "/js/../server.py", "/js/%2e%2e/%2e%2e/server.py", "/js/..%2f..%2fserver.py", "/js/%252e%252e/server.py",
    "/%2e%2e/server.py", "/data/.x", "/data/_x.json", "/_proto.html", "/%5fproto.html", "/data/x.py", "/notes.md",
    "/js/__pycache__/a.js", "/js/out.js", "/js", "/js/", "/js//geo.js", "/js/geo.js%00", "/missing.js",
    "/data/" + "a" * 600 + ".json",
])
def test_nothing_else_is_served(live, path):
    status, _, data = request(live[0], path)
    assert status == 404 and b"secret" not in data


def test_static_files_check_the_host(live):
    assert request(live[0], "/js/geo.js", headers={"Host": "evil.test"})[0] == 403


def test_live_page_gets_the_token_and_mode(live):
    for path in ("/", "/index.html"):
        status, headers, data = request(live[0], path)
        assert status == 200 and b'content="tok"' in data and b'content="live"' in data
        assert headers["Cache-Control"] == "no-store"


def test_demo_server_has_pages_and_no_api(static, tmp_path, monkeypatch):
    monkeypatch.setenv("HUNTER_HOME", str(tmp_path / "home"))
    with serving(None, "") as port:
        status, _, data = request(port, "/")
        assert status == 200 and b'name="hunter-token" content=""' in data and b'content="demo"' in data
        for path in ("/api/config", "/api/listings", "/api/status", "/api/nothing"):
            assert request(port, path)[0] == 404
        assert request(port, "/api/search", "POST", {})[0] == 404
        assert request(port, "/demo/config.json", headers={"Host": "evil.test"})[0] == 403
        assert json.loads(request(port, "/demo/config.json")[2])["mode"] == "demo"
    assert not (tmp_path / "home").exists()


def test_demo_command_reads_no_env_file_and_makes_no_data(tmp_path, monkeypatch, capsys):
    def forbidden(*args, **kwargs):
        raise AssertionError("the demo must not use this")

    for name in ("load_env", "Store", "Hunter"):
        monkeypatch.setattr(server, name, forbidden)
    monkeypatch.setattr(ThreadingHTTPServer, "serve_forever", lambda self: None)
    monkeypatch.setattr(server.webbrowser, "open", forbidden)
    monkeypatch.setenv("HUNTER_HOME", str(tmp_path / "home"))
    server.main(["--demo", "--no-open", "--port", "8791"])
    assert capsys.readouterr().out == "Apartment Hunter demo, invented homes: http://127.0.0.1:8791\n"
    server.main(["--export-demo", str(tmp_path / "out")])
    assert "Demo written to" in capsys.readouterr().out and not (tmp_path / "home").exists()


def test_demo_config_never_holds_saved_settings(live, monkeypatch):
    port, app = live
    monkeypatch.setenv("TEXT_MODEL", "my/own-model")
    app.save_settings({"weights": {"price": 1}, "limits": {"price_max": 1234}, "tiers": {"157": 4},
                       "marks": {"se:1": {"state": "keep"}},
                       "places": [{"id": "w", "label": "My work", "lat": 40.75, "lon": -73.99}]})
    mine = json.loads(request(port, "/api/config")[2])
    shown = json.loads(request(port, "/demo/config.json")[2])
    assert set(shown) == set(mine) and set(shown["settings"]) == set(mine["settings"])
    assert shown["limits"] == shown["default_limits"] and shown["tiers"] == shown["default_tiers"]
    assert shown["marks"] == {} and shown["places"] == [] and shown["last_search"] is None
    assert shown["weights"]["price"] != 1 and shown["keys"] == {"photos": True, "text": True}
    assert shown["settings"]["chrome_mode"] == "demo" and "my/own-model" not in json.dumps(shown)
    assert mine["mode"] == "live" and mine["places"][0]["label"] == "My work"


def test_demo_model_names_are_the_defaults(monkeypatch):
    for name in ("TEXT_MODEL", "VISION_MODEL", "TYPESAFE_MODEL"):
        monkeypatch.delenv(name, raising=False)
    defaults = config.settings()
    for key in ("text_model", "vision_model", "typesafe_model"):
        assert demo.SETTINGS[key] == defaults[key]


def test_export_writes_a_folder_a_plain_host_can_serve(static, tmp_path):
    out = tmp_path / "new" / "site"
    folder, count, size = demo.export(out)
    written = {p.relative_to(out).as_posix() for p in out.rglob("*") if p.is_file()}
    expected = {n for n in FILES if not any(x.startswith(("_", ".")) for x in n.split("/"))}
    assert written == expected - {"data/x.py", "notes.md"} | {"demo/config.json", demo.EXTENSION, demo.MARKER}
    assert folder == out and count == len(written) - 1 and size > 0
    assert (out / "index.html").read_text() == ('<meta name="hunter-token" content="">'
                                                '<meta name="hunter-mode" content="demo">')
    assert (out / "data" / "city.bin.gz").read_bytes() == FILES["data/city.bin.gz"]
    assert json.loads((out / "demo" / "config.json").read_text())["mode"] == "demo"


def test_a_link_to_the_hosted_page_has_a_title_and_a_picture(static, tmp_path):
    (static / "index.html").write_text("<head>\n</head>")
    demo.export(tmp_path / "a", "homes.example.com")
    page = (tmp_path / "a" / "index.html").read_text()
    assert f'<meta property="og:image" content="https://homes.example.com/{demo.PICTURE}">' in page
    for site in (None, "", 'x"><b>.com', "https://a.com"):  # Without a plain host name: words only.
        tags = demo.share_tags(site)
        assert "og:title" in tags and "og:image" not in tags and "<b>" not in tags
    assert (config.STATIC / demo.PICTURE).stat().st_size < 400_000


def unpacked(data):
    with zipfile.ZipFile(io.BytesIO(data)) as box:
        files = {"background.js", "bridge.js", "listen.js", "icon16.png", "icon48.png", "icon128.png", "manifest.json"}
        assert set(box.namelist()) == files
        return json.loads(box.read("manifest.json"))


def test_the_extension_talks_to_its_own_page_and_the_two_listing_sites_only(tmp_path):
    sites = ["https://*.streeteasy.com/*", "https://www.zillow.com/*"]
    for home, pages in (("https://homes.example.com/", ["https://homes.example.com/*"]),
                        ("http://localhost:3024/", ["http://localhost:3024/*", "http://127.0.0.1:3024/*"])):
        data = demo.extension_zip(home)
        manifest = unpacked(data)
        assert data == demo.extension_zip(home)
        assert manifest["host_permissions"] == sites + pages and manifest["homepage_url"] == home
        assert [script["matches"] for script in manifest["content_scripts"]] == [pages]
        assert manifest["permissions"] == ["scripting", "storage", "webRequest"]
    with serving(None, "") as port:
        status, headers, data = request(port, "/" + demo.EXTENSION)
        assert status == 200 and headers["Content-Type"] == "application/zip"
        assert unpacked(data)["homepage_url"] == f"http://localhost:{port}/"
    with pytest.raises(ValueError, match="host name"):
        demo.export(tmp_path / "a", "https://homes.example.com/")


def test_the_published_page_offers_the_file_that_is_there():
    script = (config.STATIC / "js" / "extension.js").read_text()
    assert f"FILE = '{demo.EXTENSION}'" in script


def test_the_web_host_builds_the_export_with_the_standard_library_only(tmp_path):
    settings = json.loads((ROOT / "vercel.json").read_text())
    assert settings["framework"] is None and settings["installCommand"] == ""  # Not a Python web app.
    command = settings["buildCommand"].split()
    assert command[command.index("-m"):] == ["-m", "apartment_hunter.demo", settings["outputDirectory"]]
    out = tmp_path / "site"
    built = subprocess.run([sys.executable, "-S", "-m", "apartment_hunter.demo", str(out)], cwd=ROOT, text=True,
                           env={"PATH": "", "VERCEL_PROJECT_PRODUCTION_URL": "homes.example.com"}, capture_output=True)
    assert built.returncode == 0, built.stderr
    page = (out / "index.html").read_text()
    assert 'content="demo"' in page and "https://homes.example.com/demo/share.jpg" in page
    assert (out / "demo" / "share.jpg").is_file() and (out / "js" / "backend-own.js").is_file()
    assert unpacked((out / demo.EXTENSION).read_bytes())["homepage_url"] == "https://homes.example.com/"


def test_export_refuses_a_folder_it_did_not_write(static, tmp_path):
    (tmp_path / "mine").mkdir()
    (tmp_path / "mine" / "index.html").write_text("keep me")
    with pytest.raises(ValueError, match="not an earlier demo export"):
        demo.export(tmp_path / "mine")
    with pytest.raises(ValueError):
        demo.export(tmp_path / "mine" / "index.html")
    with pytest.raises(SystemExit):
        server.main(["--export-demo", str(tmp_path / "mine")])
    assert [p.name for p in (tmp_path / "mine").iterdir()] == ["index.html"]
    assert (tmp_path / "mine" / "index.html").read_text() == "keep me"


def test_export_again_replaces_only_its_own_files(static, tmp_path):
    out = tmp_path / "site"
    out.mkdir()  # An empty folder is fine.
    demo.export(out)
    (out / "CNAME").write_text("added by the user")
    (static / "js" / "geo.js").unlink()
    (static / "app.js").write_text("newer")
    demo.export(out)
    assert not (out / "js" / "geo.js").exists() and (out / "app.js").read_text() == "newer"
    assert (out / "CNAME").read_text() == "added by the user"


def test_export_does_not_write_or_delete_through_links(static, tmp_path):
    out = tmp_path / "site"
    demo.export(out)
    (out / "app.js").unlink()
    (out / "app.js").symlink_to(tmp_path / "server.py")
    with pytest.raises(ValueError, match="links outside"):
        demo.export(out)
    (out / "app.js").unlink()
    (out / demo.MARKER).write_text("../server.py\njs/../../server.py\n")
    demo.export(out)
    assert (tmp_path / "server.py").read_text() == "secret"


@pytest.mark.parametrize("env, expected", [
    ({}, (False, False)),
    ({"TYPESAFE_API_KEY": "k-jev"}, (False, False)),
    ({"TEXT_MODEL_API_KEY": "k-text"}, (False, False)),
    ({"TYPESAFE_API_KEY": "k-jev", "VISION_API_KEY": "k-see"}, (True, False)),
    ({"TYPESAFE_API_KEY": "k-jev", "TEXT_MODEL_API_KEY": "k-text"}, (True, True)),
    ({"TYPESAFE_API_KEY": "k-jev", "TYPESAFE_IMAGES": "1"}, (True, False)),
])
def test_config_says_which_keys_are_set_and_never_shows_them(live, monkeypatch, env, expected):
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    data = request(live[0], "/api/config")[2]
    assert json.loads(data)["keys"] == {"photos": expected[0], "text": expected[1]}
    assert b"k-jev" not in data and b"k-text" not in data and b"k-see" not in data


@pytest.mark.parametrize("path", ["/api/inspect", "/api/deep"])
def test_photo_checks_without_keys_are_refused_before_a_job(live, monkeypatch, path):
    port, app = live
    token = {"X-Hunter-Token": "tok"}
    status, _, data = request(port, path, "POST", {"ids": ["se:1"]}, token)
    error = json.loads(data)["error"]
    assert status == 400 and "TYPESAFE_API_KEY" in error and "TEXT_MODEL_API_KEY" in error and ".env" in error
    monkeypatch.setenv("TYPESAFE_API_KEY", "k")
    error = json.loads(request(port, path, "POST", {"ids": ["se:1"]}, token)[2])["error"]
    assert "TEXT_MODEL_API_KEY" in error and "TYPESAFE_API_KEY" not in error
    assert app.hunter.job is None
