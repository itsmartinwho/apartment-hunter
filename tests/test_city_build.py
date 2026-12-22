"""The city model build on tiny made-up shapes: no downloads, nothing written outside tmp."""

import gzip
import importlib.util
import json
import struct
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "build_city", Path(__file__).resolve().parents[1] / "scripts" / "build_city.py"
)
build_city = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_city)

SQUARE = [(0, 0), (10, 0), (10, 10), (0, 10)]


def test_simplify_ring_drops_points_on_a_straight_side_and_the_closing_point():
    ring = [(0, 0), (5, 0.1), (10, 0), (10, 10), (0, 10), (0, 0)]
    assert build_city.simplify_ring(ring, 0.7) == SQUARE
    assert build_city.simplify_ring([(0, 0), (1, 0), (0, 1), (0, 0)], 0.7) == [(0, 0), (1, 0), (0, 1)]


def test_snap_uses_half_metres_without_repeats_and_turns_anticlockwise():
    clockwise = [(0, 0), (0, 1), (0.1, 1.1), (1, 1), (1, 0), (0, 0)]
    out = build_city.snap(clockwise)
    zero = build_city.SHIFT * 2
    assert sorted(out) == [(zero, zero), (zero, zero + 2), (zero + 2, zero), (zero + 2, zero + 2)]
    assert build_city.area(out) == 4


def test_join_hole_keeps_the_outer_area_less_the_courtyard():
    hole = [(3, 3), (7, 3), (7, 7), (3, 7)]
    joined = build_city.join_hole(SQUARE, hole)
    assert len(joined) == len(SQUARE) + len(hole) + 2
    assert build_city.area(joined) == 100 - 16
    assert build_city.join_hole(SQUARE, hole[::-1]) == joined


def test_street_name():
    assert build_city.street_name("W   10 ST") == "W 10th St"
    assert build_city.street_name("EAST 112 STREET") == "E 112th St"
    assert build_city.street_name("5 AVE") == "5th Av"
    assert build_city.street_name("MCDOUGAL STREET") == "McDougal St"
    assert build_city.street_name("AVE OF THE AMERICAS") == "Av of the Americas"


def test_middle_is_the_centre_of_mass_not_of_the_corners():
    x, y = build_city.middle([(0, 0), (5, 0), (10, 0), (10, 10), (0, 10)])
    assert (round(x, 6), round(y, 6)) == (5, 5)


def test_write_city_writes_the_documented_header(tmp_path):
    ring = build_city.snap(SQUARE)
    built = [{"ring": ring, "height": 12.0, "year": 1930, "ground": 4, "floors": 4, "solids": [(ring, 0, 12.0)]}]
    path = tmp_path / "city.bin.gz"
    build_city.write_city(path, built, [ring], [ring], ["A Park"], [("Elm St", 70, [(0, 0), (70, 0)])])

    raw = gzip.decompress(path.read_bytes())
    size = struct.unpack_from("<I", raw)[0]
    header = json.loads(raw[4 : 4 + size])
    assert header.pop("sections").keys() == {
        "year", "floors", "ground", "solids", "corners", "tops", "bases", "shape", "land", "parks", "streets",
    }
    assert header == {
        "version": 1, "unit": 0.5, "shift": 16_000, "buildings": 1, "solids": 1, "corners": 4,
        "parks": ["A Park"], "streets": ["Elm St"],
    }
    sections = json.loads(raw[4 : 4 + size])["sections"]
    end = 0
    for offset, length in sections.values():
        assert offset == end
        end += length
    assert 4 + size + end == len(raw)
    offset, length = sections["tops"]
    assert raw[4 + size + offset : 4 + size + offset + length] == bytes([120, 0])


def test_write_addresses_stores_differences_in_number_order(tmp_path):
    lots = {
        "1": (4, 1900, "12 WEST 4 STREET", 100.0, 50.0),
        "2": (4, 1900, "10 WEST 4 STREET", 90.0, 55.0),
        "3": (4, 1900, "31-10 31 AVE", 1.0, 2.0),
    }
    path = tmp_path / "addresses.json.gz"
    build_city.write_addresses(path, lots)
    assert json.loads(gzip.decompress(path.read_bytes())) == {
        "31st Av": [3110, 1, 2],
        "W 4th St": [10, 90, 55, 2, 10, -5],
    }
