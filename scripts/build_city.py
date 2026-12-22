"""Build the model of the city that the page draws and measures sunlight in: static/data/city.bin.gz,
addresses.json.gz and neighborhoods.json. Open data only; no listing site is involved.

uv run python scripts/build_city.py --raw FOLDER            # FOLDER holds the downloads (see fetch below)
uv run python scripts/build_city.py --raw FOLDER --fetch    # download them first (about 150 MB)

Sources: NYC Building Footprints, PLUTO, Borough Boundaries, Parks Properties and Centerline (NYC Open Data);
building parts of towers (OpenStreetMap, ODbL).

The pack: a gzip stream of [u32 header length][header JSON][sections]. The header lists each section's offset and
length. Positions are metres east and north of the origin in static/js/geo.js, stored in half metres.
"""

import argparse
import gzip
import json
import math
import re
import struct
import subprocess
from array import array
from collections import Counter, defaultdict
from pathlib import Path

from apartment_hunter import areas
from apartment_hunter.config import STATIC

BOX = (40.655, -74.03, 40.882, -73.905)  # South, west, north, east: Manhattan and the near side of Brooklyn.
ORIGIN = (40.74, -73.97)  # Keep equal to static/js/geo.js.
M_PER_LAT, M_PER_LON = 111_049, 84_460
FOOT = 0.3048
UNIT = 0.5  # Stored grid, metres.
SHIFT = 16_000  # Added to every coordinate so the stored numbers are positive.
TILE = 500  # Metres; buildings are sorted by tile so neighbours sit together.
MIN_AREA, MIN_HEIGHT = 24, 3.0  # Sheds and porches do not shade a window.
MIN_HOLE = 14  # Smaller light wells are lost.
PARTS_COVER = 0.6  # OpenStreetMap parts replace an outline when they fill this much of it.
SHOWN_STREETS = {"1", "3", "13"}  # Street, bridge, boulevard.

NYC = "https://data.cityofnewyork.us/resource/"
WITHIN = "within_box({},40.882,-74.03,40.655,-73.905)"


def xy(lon, lat):
    return (lon - ORIGIN[1]) * M_PER_LON, (lat - ORIGIN[0]) * M_PER_LAT


def area(ring):
    """Signed area; positive when the ring runs anticlockwise."""
    return sum(ax * by - bx * ay for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1])) / 2


def centroid(ring):
    return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)


def simplify(points, tolerance):
    """Douglas-Peucker on an open line."""
    if len(points) < 3:
        return points
    (ax, ay), (bx, by) = points[0], points[-1]
    dx, dy = bx - ax, by - ay
    length = math.hypot(dx, dy)
    worst, index = 0, 0
    for i, (px, py) in enumerate(points[1:-1], 1):
        d = abs(dx * (py - ay) - dy * (px - ax)) / length if length else math.hypot(px - ax, py - ay)
        if d > worst:
            worst, index = d, i
    if worst <= tolerance:
        return [points[0], points[-1]]
    return simplify(points[: index + 1], tolerance)[:-1] + simplify(points[index:], tolerance)


def simplify_ring(ring, tolerance):
    """The ring without its closing point, simplified from its two farthest corners."""
    if len(ring) > 1 and ring[0] == ring[-1]:
        ring = ring[:-1]
    if len(ring) < 4:
        return ring
    far = max(range(len(ring)), key=lambda i: (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2)
    one = simplify(ring[: far + 1], tolerance)
    two = simplify(ring[far:] + ring[:1], tolerance)
    return one[:-1] + two[:-1]


def snap(ring):
    """Grid units, without repeated points, anticlockwise."""
    out = []
    for x, y in ring:
        p = (round((x + SHIFT) / UNIT), round((y + SHIFT) / UNIT))
        if not out or p != out[-1]:
            out.append(p)
    while len(out) > 1 and out[0] == out[-1]:
        out.pop()
    return out if len(out) < 3 or area(out) > 0 else out[::-1]


def join_hole(outer, hole):
    """One ring that walks into the hole and back, so a courtyard needs no special case later."""
    if area(hole) > 0:
        hole = hole[::-1]
    i, j = min(((i, j) for i in range(len(outer)) for j in range(len(hole))),
               key=lambda ij: (outer[ij[0]][0] - hole[ij[1]][0]) ** 2 + (outer[ij[0]][1] - hole[ij[1]][1]) ** 2)
    return outer[: i + 1] + hole[j:] + hole[: j + 1] + outer[i:]


def inside(x, y, ring):
    result = False
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
        if (ay > y) != (by > y) and x < ax + (y - ay) * (bx - ax) / (by - ay):
            result = not result
    return result


def metres(value):
    match = re.match(r"\s*(-?\d+(?:\.\d+)?)", str(value or ""))
    return float(match.group(1)) if match else None


# Buildings -----------------------------------------------------------------------------------------------------------


def lot_facts(raw):
    """Lot number -> (floors, year built, address, x, y) from PLUTO."""
    out = {}
    for path in sorted((raw / "lots").glob("*.json")):
        for lot in json.loads(path.read_text()):
            if lot.get("latitude") and lot.get("longitude"):
                x, y = xy(float(lot["longitude"]), float(lot["latitude"]))
                out[str(int(float(lot["bbl"])))] = (float(lot.get("numfloors") or 0), int(lot.get("yearbuilt") or 0),
                                                    lot.get("address") or "", x, y)
    return out


def outlines(raw, lots):
    seen = set()
    for path in sorted((raw / "bld").glob("*.json"), key=lambda p: int(p.stem)):
        for row in json.loads(path.read_text()):
            if row["objectid"] in seen or not row.get("the_geom"):
                continue
            seen.add(row["objectid"])
            height = float(row.get("height_roof") or 0) * FOOT
            floors, year, *_ = lots.get(str(row.get("base_bbl") or ""), (0, 0))
            for polygon in row["the_geom"]["coordinates"]:
                outer = simplify_ring([xy(*p) for p in polygon[0]], 0.7)
                if len(outer) < 3 or abs(area(outer)) < MIN_AREA or height < MIN_HEIGHT:
                    continue
                ring = snap(outer)
                for hole in polygon[1:]:
                    hole = simplify_ring([xy(*p) for p in hole], 0.7)
                    if len(hole) >= 3 and abs(area(hole)) >= MIN_HOLE:
                        hole = snap(hole)
                        if len(hole) >= 3 and len(ring) >= 3:
                            ring = join_hole(ring, hole)
                if len(ring) >= 3:
                    yield {"ring": ring, "height": height, "year": int(row.get("construction_year") or year or 0),
                           "ground": max(0, float(row.get("ground_elevation") or 0) * FOOT), "floors": floors}


def tower_parts(raw):
    """OpenStreetMap parts: setbacks, crowns and spires, each with a bottom and a top above the ground."""
    for item in json.loads((raw / "parts.json").read_text())["elements"]:
        tags = item["tags"]
        top = metres(tags.get("height")) or (metres(tags.get("building:levels")) or 0) * 3.4
        base = metres(tags.get("min_height")) or 0
        ring = snap(simplify_ring([xy(p["lon"], p["lat"]) for p in item["geometry"]], 0.5))
        if len(ring) >= 3 and top - base >= 1 and top >= MIN_HEIGHT and area(ring) * UNIT * UNIT >= 4:
            yield ring, base, top


def buildings(raw, lots):
    """Outlines, with the parts of a tower in place of its single block when OpenStreetMap has them."""
    out = list(outlines(raw, lots))
    grid = defaultdict(list)
    cell = int(60 / UNIT)
    for index, b in enumerate(out):
        xs, ys = [p[0] for p in b["ring"]], [p[1] for p in b["ring"]]
        for gx in range(min(xs) // cell, max(xs) // cell + 1):
            for gy in range(min(ys) // cell, max(ys) // cell + 1):
                grid[gx, gy].append(index)
    found = defaultdict(list)
    for ring, base, top in tower_parts(raw):
        x, y = centroid(ring)
        for index in grid.get((int(x) // cell, int(y) // cell), ()):
            if inside(x, y, out[index]["ring"]):
                found[index].append((ring, base, top))
                break
    replaced = 0
    for index, parts in found.items():
        b = out[index]
        low = sum(area(ring) for ring, base, _ in parts if base < 4)
        tall = max(top for _, _, top in parts)
        # Parts that cover only a roof hut, or that disagree with the city's measured height, are left out.
        if low >= PARTS_COVER * area(b["ring"]) and tall >= 0.7 * b["height"]:
            b["solids"] = [(ring, base, top) for ring, base, top in parts]
            replaced += 1
    for b in out:
        b.setdefault("solids", [(b["ring"], 0, b["height"])])
    print(f"{len(out):,} buildings, {replaced:,} towers drawn from their parts")
    return out


def tile_order(b):
    x, y = centroid(b["ring"])
    row = int(y * UNIT // TILE)
    column = int(x * UNIT // TILE)
    return row, column if row % 2 == 0 else -column, y // 40, x


class Bytes:
    """Variable-length numbers: seven bits per byte, small numbers first."""

    def __init__(self):
        self.data = bytearray()

    def add(self, value):
        value = value * 2 if value >= 0 else -value * 2 - 1
        while value > 127:
            self.data.append(value & 127 | 128)
            value >>= 7
        self.data.append(value)

    def ring(self, ring, last):
        x, y = last
        for px, py in ring:
            self.add(px - x)
            self.add(py - y)
            x, y = px, py
        return ring[0]


def planes(numbers):
    """16-bit numbers as all low bytes, then all high bytes; it packs better."""
    return bytes(n & 255 for n in numbers) + bytes(n >> 8 for n in numbers)


# Ground --------------------------------------------------------------------------------------------------------------


def land(raw):
    rings = []
    for borough in json.loads((raw / "boro.json").read_text()):
        for polygon in borough["the_geom"]["coordinates"]:
            ring = simplify_ring([xy(*p) for p in polygon[0]], 5)
            if len(ring) >= 3 and abs(area(ring)) > 4000:
                rings.append(ring)
    for town in areas.load().values():  # The New Jersey bank, so the Hudson has a far side.
        if town.borough == "New Jersey" and town.level == 2 and len(town.polygon) > 3:
            rings.append(simplify_ring([xy(lon, lat) for lat, lon in town.polygon], 12))
    return [snap(r) for r in rings if all(abs(v) < SHIFT for p in r for v in p) or clip(r)]


def clip(ring):
    """Keep far land inside the stored range."""
    ring[:] = [(max(-SHIFT + 1, min(SHIFT - 1, x)), max(-SHIFT + 1, min(SHIFT - 1, y))) for x, y in ring]
    return True


def parks(raw):
    rings, names = [], []
    skip = {"Buildings/Institutions", "Lot", "Operations", "Managed Sites", "Jointly Operated Playground"}
    for park in json.loads((raw / "parks.json").read_text()):
        if park.get("typecategory") in skip or not park.get("multipolygon"):
            continue
        for polygon in park["multipolygon"]["coordinates"]:
            ring = simplify_ring([xy(*p) for p in polygon[0]], 3)
            if len(ring) >= 3 and abs(area(ring)) > 1500:
                rings.append(snap(ring))
                names.append(park.get("signname") or "")
    return rings, names


STREET_WORDS = {"ST": "St", "AVE": "Av", "AV": "Av", "BLVD": "Blvd", "PL": "Pl", "RD": "Rd", "DR": "Dr", "LN": "Ln",
                "PKWY": "Pkwy", "SQ": "Sq", "TER": "Ter", "CT": "Ct", "BRG": "Bridge", "HWY": "Hwy", "E": "E",
                "W": "W", "N": "N", "S": "S", "OF": "of", "THE": "the", "FDR": "FDR", "STREET": "St", "AVENUE": "Av",
                "PLACE": "Pl", "ROAD": "Rd", "BOULEVARD": "Blvd", "DRIVE": "Dr", "LANE": "Ln", "EAST": "E",
                "WEST": "W", "NORTH": "N", "SOUTH": "S", "PARKWAY": "Pkwy", "SQUARE": "Sq", "TERRACE": "Ter",
                "COURT": "Ct", "HIGHWAY": "Hwy"}


def ordinal(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def street_name(name):
    """"W   10 ST" -> "W 10th St"."""
    words = []
    for word in name.upper().split():
        words.append(ordinal(int(word)) if word.isdigit() else STREET_WORDS.get(word) or word.capitalize())
    text = " ".join(words)
    return re.sub(r"\b(Mc)([a-z])", lambda m: m.group(1) + m.group(2).upper(), text)


def streets(raw):
    """Centre lines joined into long lines by name, for the labels."""
    segments = defaultdict(list)
    for path in sorted((raw / "streets").glob("*.json")):
        for row in json.loads(path.read_text()):
            name = row.get("full_street_name")
            if row.get("rw_type") not in SHOWN_STREETS or not name or not row.get("the_geom"):
                continue
            for line in row["the_geom"]["coordinates"]:
                segments[street_name(name)].append([tuple(round(v) for v in xy(*p)) for p in line])
    out = []
    for name, lines in segments.items():
        ends = defaultdict(set)
        for i, line in enumerate(lines):
            ends[line[0]].add(i)
            ends[line[-1]].add(i)
        left = set(range(len(lines)))
        while left:
            chain = list(lines[left.pop()])
            for _ in range(2):  # Grow from one end, then from the other.
                while True:
                    step = next((i for i in ends[chain[-1]] if i in left), None)
                    if step is None:
                        break
                    left.discard(step)
                    line = lines[step]
                    chain += line[1:] if line[0] == chain[-1] else line[::-1][1:]
                chain.reverse()
            length = sum(math.dist(a, b) for a, b in zip(chain, chain[1:]))
            if length > 60:
                out.append((name, round(length), simplify(chain, 3)))
    return sorted(out, key=lambda s: -s[1])


# Files ---------------------------------------------------------------------------------------------------------------


def write_city(path, built, shores, green, green_names, roads):
    year, floors, ground, count, top = array("H"), bytearray(), bytearray(), bytearray(), array("H")
    corners, tops, bases, shape = bytearray(), array("H"), array("H"), Bytes()
    last = (0, 0)
    for b in sorted(built, key=tile_order):
        solids = [s for s in b["solids"] if len(s[0]) <= 255]
        if not solids:
            continue
        year.append(b["year"] if 1600 < b["year"] < 2100 else 0)
        floors.append(min(255, round(b["floors"])))
        ground.append(min(255, round(b["ground"])))
        solids = solids[:255]
        count.append(len(solids))
        top.append(min(65535, round(max(s[2] for s in solids) * 10)))
        for ring, low, high in solids:
            corners.append(len(ring))
            tops.append(min(65535, round(high * 10)))
            bases.append(max(0, round(low * 10)))
            last = shape.ring(ring, last)

    def rings(items):
        out, spot = Bytes(), (0, 0)
        out.add(len(items))
        for ring in items:
            out.add(len(ring))
            spot = out.ring(ring, spot)
        return bytes(out.data)

    names = sorted({name for name, _, _ in roads})
    index = {name: i for i, name in enumerate(names)}
    lines, spot = Bytes(), (0, 0)
    lines.add(len(roads))
    for name, _, points in roads:
        lines.add(index[name])
        lines.add(len(points))
        spot = lines.ring([(round(x + SHIFT), round(y + SHIFT)) for x, y in points], spot)
    sections = {
        "year": planes(year), "floors": bytes(floors), "ground": bytes(ground), "solids": bytes(count),
        "corners": bytes(corners), "tops": planes(tops), "bases": planes(bases), "shape": bytes(shape.data),
        "land": rings(shores), "parks": rings(green), "streets": bytes(lines.data),
    }
    header = {"version": 1, "unit": UNIT, "shift": SHIFT, "buildings": len(count), "solids": len(corners),
              "corners": sum(corners), "parks": green_names, "streets": names, "sections": {}}
    offset = 0
    for name, data in sections.items():
        header["sections"][name] = [offset, len(data)]
        offset += len(data)
    text = json.dumps(header, separators=(",", ":")).encode()
    raw = struct.pack("<I", len(text)) + text + b"".join(sections.values())
    with gzip.GzipFile(path, "wb", compresslevel=9, mtime=0) as file:
        file.write(raw)
    print(f"{path.name}: {path.stat().st_size / 1e6:.2f} MB ({len(raw) / 1e6:.1f} MB open), "
          f"{len(count):,} buildings, {len(corners):,} blocks, {sum(corners):,} corners")
    print("  ", {k: f"{len(gzip.compress(v, 9)) / 1e3:.0f} KB" for k, v in sections.items()})


def write_addresses(path, lots):
    """Street name -> [house number, x, y, ...], to find a typed address without asking a map service."""
    out = defaultdict(list)
    for _, _, address, x, y in lots.values():
        match = re.match(r"(\d+)(?:-(\d+))?[A-Z]?\s+(.+)", address.strip().upper())
        if match and abs(x) < SHIFT and abs(y) < SHIFT:
            number = int(match.group(1)) * (100 if match.group(2) else 1) + int(match.group(2) or 0)
            out[street_name(match.group(3))].append((number, round(x), round(y)))
    table = {}
    for name, items in sorted(out.items()):
        flat, last = [], (0, 0, 0)
        for item in sorted(set(items)):
            flat += [a - b for a, b in zip(item, last)]
            last = item
        table[name] = flat
    with gzip.GzipFile(path, "wb", compresslevel=9, mtime=0) as file:
        file.write(json.dumps(table, separators=(",", ":")).encode())
    print(f"{path.name}: {path.stat().st_size / 1e3:.0f} KB, {sum(map(len, out.values())):,} addresses")


def middle(ring):
    """The centre of mass of a ring, for its name on the map."""
    whole = area(ring) * 6
    pairs = [(a, b, a[0] * b[1] - b[0] * a[1]) for a, b in zip(ring, ring[1:] + ring[:1])]
    return sum((a[0] + b[0]) * k for a, b, k in pairs) / whole, sum((a[1] + b[1]) * k for a, b, k in pairs) / whole


def write_neighborhoods(path):
    """Outline and middle of each neighborhood the settings can name, to colour and label the map."""
    south, west, north, east = BOX
    out = []
    for place in areas.load().values():
        if len(place.polygon) < 4 or place.borough == "New Jersey" or place.name.startswith("All ") or place.level < 2:
            continue
        ring = simplify_ring([xy(lon, lat) for lat, lon in place.polygon], 14)
        x, y = middle(ring)
        lat, lon = ORIGIN[0] + y / M_PER_LAT, ORIGIN[1] + x / M_PER_LON
        if south < lat < north and west < lon < east:
            out.append({"id": place.id, "name": place.name, "borough": place.borough, "level": place.level,
                        "lat": round(lat, 5), "lon": round(lon, 5), "ring": [round(v) for p in ring for v in p]})
    path.write_text(json.dumps(out, separators=(",", ":")))
    print(f"{path.name}: {path.stat().st_size / 1e3:.0f} KB, {len(out)} neighborhoods")


def fetch(raw):
    def get(target, url, params):
        target.parent.mkdir(parents=True, exist_ok=True)
        command = ["curl", "-sf", "--compressed", "--retry", "4", "-G", url, "-o", str(target)]
        for key, value in params.items():
            command += ["--data-urlencode", f"{key}={value}"]
        subprocess.run(command, check=True)

    def pages(folder, dataset, select, where, order, size):
        offset = 0
        while True:
            target = raw / folder / f"{offset}.json"
            get(target, f"{NYC}{dataset}.json",
                {"$select": select, "$where": where, "$order": order, "$limit": size, "$offset": offset})
            if len(json.loads(target.read_text())) < size:
                return
            offset += size

    pages("bld", "5zhs-2jue", "objectid,the_geom,height_roof,ground_elevation,construction_year,base_bbl",
          WITHIN.format("the_geom"), "objectid", 10_000)
    pages("lots", "64uk-42ks", "address,latitude,longitude,bbl,numfloors,yearbuilt",
          "latitude > 40.655 AND latitude < 40.882 AND longitude > -74.03 AND longitude < -73.905", "bbl", 50_000)
    pages("streets", "inkn-q76z", "the_geom,full_street_name,rw_type", WITHIN.format("the_geom"), "objectid", 30_000)
    get(raw / "boro.json", f"{NYC}gthc-hcne.json", {"$limit": 10})
    get(raw / "parks.json", f"{NYC}enfh-gkve.json", {"$select": "signname,typecategory,multipolygon",
                                                     "$where": WITHIN.format("multipolygon"), "$limit": 5000})
    south, west, north, east = BOX
    get(raw / "parts.json", "https://overpass-api.de/api/interpreter", {
        "data": f'[out:json][timeout:160][bbox:{south},{west},{north},{east}];way["building:part"];out tags geom;'})


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--raw", type=Path, required=True)
    parser.add_argument("--fetch", action="store_true", help="Download the open data into --raw first")
    args = parser.parse_args()
    if args.fetch:
        fetch(args.raw)
    out = STATIC / "data"
    out.mkdir(parents=True, exist_ok=True)
    lots = lot_facts(args.raw)
    built = buildings(args.raw, lots)
    green, names = parks(args.raw)
    roads = streets(args.raw)
    write_city(out / "city.bin.gz", built, land(args.raw), green, names, roads)
    write_addresses(out / "addresses.json.gz", lots)
    write_neighborhoods(out / "neighborhoods.json")
    print("Longest streets:", ", ".join(name for name, _ in Counter(
        {name: length for name, length, _ in roads}).most_common(12)))


if __name__ == "__main__":
    main()
