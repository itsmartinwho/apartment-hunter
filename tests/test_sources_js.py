"""The website reads search pages in the browser. Its readers must agree with the Python ones, on the same pages."""

import copy
import json
import random
import shutil
import subprocess
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest

from apartment_hunter import dedupe, demo, enrich
from apartment_hunter.criteria import default_limits
from apartment_hunter.pipeline import Hunter
from apartment_hunter.sources import streeteasy, zillow

ROOT = Path(__file__).parent.parent
FIXTURES = ROOT / "tests" / "fixtures"
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed, so the page modules cannot run")
MODULES = {"streeteasy": streeteasy, "zillow": zillow}
CONFIG = demo.demo_config()
LISTS = {"areas": CONFIG["areas"], "amenities": CONFIG["amenities"]}


def page_answers(**request):
    result = subprocess.run([NODE, str(ROOT / "tests/js/tools/read-pages.mjs")], capture_output=True, text=True,
                            input=json.dumps({"lists": LISTS, **request}), timeout=60)
    assert result.returncode == 0, result.stderr[-3000:]
    return json.loads(result.stdout)


def flight():
    return (FIXTURES / "streeteasy_search_flight.txt").read_text()


def next_data():
    return (FIXTURES / "zillow_search_next_data.json").read_text()


def map_node(number, rng):
    beds = rng.choice([0, 1, 2, 3])
    return {"id": str(8_000_000 + number), "status": rng.choice(["ACTIVE", "ACTIVE", "RENTED"]),
            "price": 2500 + 50 * number,
            "street": f"{100 + number} East {rng.randint(2, 90)}th Street",
            "unit": rng.choice(["4B", "PH1", "GARDEN", "1203", None]),
            "displayUnit": rng.choice(["#4B", None]),
            "areaName": rng.choice(["East Village", "Tribeca", "Nowhere", None]),
            "geoPoint": {"latitude": 40.70 + rng.random() * 0.1, "longitude": -74.01 + rng.random() * 0.06},
            "bedroomCount": beds, "fullBathroomCount": rng.choice([1, 2, None]),
            "halfBathroomCount": rng.choice([0, 1, None]),
            "netEffectivePrice": rng.choice([None, 0, 2400]), "livingAreaSize": rng.choice([None, 0, 700]),
            "leadMedia": rng.choice([None, {"photo": {"key": f"{number:032x}"}}]),
            "urlPath": f"/building/b-{number}/4b"}


def map_body(count=120):
    rng = random.Random(7)
    edges = [{"node": map_node(i, rng)} for i in range(count)]
    return json.dumps({"data": {"searchRentals": {"totalCount": 900, "edges": edges}}})


def test_search_addresses_agree():
    base = {**default_limits(), "move_in_by": "2027-02-15"}
    changes = [{}, {"areas": [100]}, {"beds_min": 0, "beds_max": 0}, {"beds_min": 1, "beds_max": 2},
               {"beds_min": 0, "beds_max": 2}, {"baths_min": 1.5, "sqft_min": 700}, {"baths_min": 2.0},
               {"price_min": 2000, "price_max": 4000}, {"move_in_by": None}, {"areas": [100, 300]},
               {"must_have": ["doorman", "laundry_in_unit", "pets", "elevator"]}]
    searches = [{"site": site, "limits": {**base, **change}} for change in changes for site in MODULES]
    out = page_answers(searches=searches)
    for search, url, flags in zip(searches, out["urls"], out["unverified"], strict=True):
        module, limits = MODULES[search["site"]], search["limits"]
        expected = module.search_url(limits)
        assert flags == (zillow.unverified(limits) if module is zillow else [])
        if module is streeteasy:
            assert url == expected
        else:
            assert url.split("?")[0] == expected.split("?")[0]
            ours, theirs = (json.loads(parse_qs(urlparse(u).query)["searchQueryState"][0]) for u in (url, expected))
            assert ours == theirs


def test_captured_pages_agree():
    captures = [
        {"site": "streeteasy", "extracted": flight(), "answers": [{"status": 200, "body": map_body()}]},
        {"site": "streeteasy", "extracted": flight(),
         "answers": [{"status": 500, "body": map_body()}, {"status": 200, "body": "{}"}]},
        {"site": "streeteasy", "extracted": None, "answers": [{"status": 200, "body": map_body(5)}]},
        {"site": "zillow", "extracted": next_data(), "answers": [{"status": 200, "body": "not json"}]},
    ]
    hunter = Hunter.__new__(Hunter)
    hunter.log = lambda *_, **__: None
    for capture, got in zip(captures, page_answers(captures=captures)["captures"], strict=True):
        module = MODULES[capture["site"]]
        homes, total = hunter._read_search(module, {"extracted": capture["extracted"], "responses": capture["answers"]})
        assert got["total"] == total and len(got["listings"]) == len(homes) > 3
        for mine, theirs in zip(got["listings"], homes, strict=True):
            theirs = {**theirs, "area_id": None}  # The page looks the neighborhood up in the next step.
            assert mine == {k: v for k, v in theirs.items() if k in mine} and set(theirs) == set(mine), theirs["id"]


def test_joining_both_sites_agrees():
    homes = streeteasy.parse_page(flight())["listings"] + streeteasy.parse_map(map_body())["listings"]
    others = copy.deepcopy(zillow.parse_page(next_data())["listings"])
    twins = []
    for number, home in enumerate(homes[:40]):  # The same homes again, as Zillow would show them.
        same = {key: home[key] for key in ("street", "lat", "lon", "beds")}
        twins.append({**others[0], **same, "id": f"z:{number}", "source": "zillow", "kind": "unit", "sqft": 640,
                      "price": home["price"] + (number % 3) * 60, "unit": home["unit"] if number % 2 else None,
                      "photos": ["a", "b"] * (number % 2)})
    everything = homes + others + twins
    expected = dedupe.merge(copy.deepcopy(everything))
    got = page_answers(join=everything)["joined"]
    assert got == expected
    assert sum("merged_ids" in x for x in got) > 20


def test_completing_a_home_agrees():
    homes = [*streeteasy.parse_page(flight())["listings"], *streeteasy.parse_map(map_body())["listings"],
             *zillow.parse_page(next_data())["listings"]]
    outlines = json.loads((ROOT / "apartment_hunter/static/data/neighborhoods.json").read_text())
    stations = json.loads((ROOT / "apartment_hunter/static/data/transit.json").read_text())["stations"]
    request = {"homes": homes, "areas": LISTS["areas"], "outlines": outlines, "stations": stations}
    got = page_answers(complete=request)["completed"]
    same_area = close = told = 0
    for mine, home in zip(got, homes, strict=True):
        theirs = enrich.enrich(dict(home))
        for key in ("floor", "is_penthouse", "floor_source", "sqft_estimated"):
            assert mine[key] == theirs[key], (home["id"], key)
        same_area += mine["area_id"] == theirs["area_id"]
        if theirs["borough"] in demo.UI_BOROUGHS:
            close += abs(mine["subway"]["walk_min"] - theirs["subway"]["walk_min"]) <= 1.5
            told += 1
    assert same_area >= 0.97 * len(homes)  # The page's outlines are simplified: a home on a border may differ.
    assert close >= 0.95 * told > 50
