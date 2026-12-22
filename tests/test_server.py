"""HTTP API: host and token checks, config, listings, settings. Offline; uses a real loopback server."""

import http.client
import json
import threading
from http.server import ThreadingHTTPServer

import pytest

from apartment_hunter import criteria, demo, enrich, server
from apartment_hunter.pipeline import Hunter
from apartment_hunter.store import Store


@pytest.fixture
def running(tmp_path):
    store = Store(tmp_path / "t.db")
    store.upsert([enrich.enrich({"id": "se:1", "source": "streeteasy", "kind": "unit", "title": "1 Bank St #4B",
                                 "street": "1 Bank St", "unit": "#4B", "lat": 40.7359, "lon": -74.0036, "price": 4800,
                                 "beds": 1, "baths": 1, "photos": [f"https://photos.zillowstatic.com/fp/{i}.webp"
                                                                     for i in range(20)]})])
    app = server.App(store, Hunter(store, chrome_factory=lambda: None))
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), None)
    port = httpd.server_address[1]
    httpd.RequestHandlerClass = server.make_handler(app, "tok", port)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield port
    httpd.shutdown()


def request(port, method, path, body=None, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    data = json.dumps(body).encode() if body is not None else None
    base = {"Host": f"127.0.0.1:{port}", "Content-Type": "application/json"}
    conn.request(method, path, body=data, headers={**base, **(headers or {})})
    response = conn.getresponse()
    return response.status, response.read().decode()


def test_foreign_host_is_rejected(running):
    status, _ = request(running, "GET", "/api/config", headers={"Host": "evil.test"})
    assert status == 403


def test_post_needs_the_token(running):
    status, _ = request(running, "POST", "/api/settings", {"limits": {}})
    assert status == 403
    status, _ = request(running, "POST", "/api/settings", {"limits": {}},
                        {"X-Hunter-Token": "tok", "Origin": "https://evil.test"})
    assert status == 403


def test_config_lists_criteria_areas_and_stations(running):
    status, text = request(running, "GET", "/api/config")
    config = json.loads(text)
    assert status == 200 and {c["id"] for c in config["criteria"]} >= {"price", "views", "light"}
    assert any(a["name"] == "West Village" for a in config["areas"]) and len(config["stations"]) > 100
    assert config["limits"]["price_max"] == 7500 and "question" not in config["criteria"][-1]


def test_listings_returns_every_trimmed_listing(running):
    status, text = request(running, "GET", "/api/listings")
    data = json.loads(text)
    assert status == 200 and data["last_search"] is None and len(data["listings"]) == 1
    listing = data["listings"][0]
    assert len(listing["photos"]) == 8 and listing["photo_count"] == 20
    assert listing["area_name"] == "West Village" and listing["first_seen"] and "scores" not in listing


def test_listings_checks_the_host(running):
    status, _ = request(running, "GET", "/api/listings", headers={"Host": "evil.test"})
    assert status == 403


def test_ranking_moved_to_the_page(running):
    status, _ = request(running, "POST", "/api/rank", {"limits": {}}, {"X-Hunter-Token": "tok"})
    assert status == 404


def test_config_groups_criteria_and_computes_the_move_in_window(running):
    config = json.loads(request(running, "GET", "/api/config")[1])
    assert all(c["group"] for c in config["criteria"]) and config["marks"] == {} and config["places"] == []
    start, end = criteria.move_in_window()
    for limits in (config["limits"], config["default_limits"]):
        assert (limits["move_in_from"], limits["move_in_by"], limits["max_travel_min"]) == (start, end, 0)


def test_marks_and_places_round_trip(running):
    body = {"marks": {"se:1": {"state": "keep", "side": "SW", "level": 2}},
            "places": [{"id": "w", "label": "Work", "lat": 40.75, "lon": -73.99}]}
    status, _ = request(running, "POST", "/api/settings", body, {"X-Hunter-Token": "tok"})
    config = json.loads(request(running, "GET", "/api/config")[1])
    assert status == 200 and config["marks"] == body["marks"] and config["places"] == body["places"]


def test_clean_marks_drops_bad_values_and_keeps_the_newest():
    marks = server.clean_marks({
        "a": {"state": "maybe", "side": "WS", "level": True},
        "b": {"state": "pass", "side": "NESW", "level": 3, "extra": 1},
        "c": {"side": "N"}, "d": {"side": ""}, "e": "keep",
    })
    assert marks == {"b": {"state": "pass", "side": None, "level": None},
                     "c": {"state": None, "side": "N", "level": None}}
    for side in ("N", "E", "S", "W", "NE", "SW", "NSW"):
        assert server.clean_marks({"x": {"side": side}})["x"]["side"] == side
    many = server.clean_marks({str(i): {"state": "keep"} for i in range(5100)})
    assert len(many) == 5000 and "5099" in many and "0" not in many


def test_clean_places_keeps_three_inside_new_york():
    def place(i, **kw):
        return {"id": f"p{i}", "label": "x" * 80, "lat": 40.7, "lon": -73.9, **kw}

    out = server.clean_places([place(0, lat=51.5), place(1, lon=float("nan")), place(2, label=" "), "x",
                               place(3, lat="40.7"), *[place(i) for i in range(4, 9)]])
    assert [p["id"] for p in out] == ["p4", "p5", "p6"] and len(out[0]["label"]) == 60
    assert server.clean_places({"id": "p"}) == []


def test_settings_round_trip(running):
    status, _ = request(running, "POST", "/api/settings", {"weights": {"price": 2}, "tiers": {"157": 3, "x": 9}},
                        {"X-Hunter-Token": "tok"})
    assert status == 200
    config = json.loads(request(running, "GET", "/api/config")[1])
    assert config["weights"]["price"] == 2 and config["tiers"]["157"] == 3 and "x" not in config["tiers"]
    assert config["tiers"]["144"] == 4  # Saved tiers merge over the defaults.


def test_index_gets_the_token(running, tmp_path, monkeypatch):
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text('<meta name="hunter-token" content="__TOKEN__">')
    monkeypatch.setattr(demo, "STATIC", static)
    status, text = request(running, "GET", "/")
    assert status == 200 and 'content="tok"' in text


def test_bad_json_is_a_400(running):
    conn = http.client.HTTPConnection("127.0.0.1", running, timeout=5)
    conn.request("POST", "/api/settings", body=b"{not json", headers={"Host": f"127.0.0.1:{running}",
                                                                  "X-Hunter-Token": "tok"})
    assert conn.getresponse().status == 400
