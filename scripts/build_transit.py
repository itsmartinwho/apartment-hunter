#!/usr/bin/env python3
"""Build static/data/transit.json, the page's subway network, from the MTA subway GTFS zip.

    uv run python scripts/build_transit.py --gtfs gtfs_subway.zip

Stdlib only and offline. Station complexes and boroughs come from data/subway_stations.json.
"""

import argparse
import csv
import io
import json
import math
import statistics
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "apartment_hunter"
STATIONS = ROOT / "data" / "subway_stations.json"
OUTPUT = ROOT / "static" / "data" / "transit.json"

DAY_START, DAY_END = 7 * 3600, 20 * 3600
MIN_SHARE = 0.10  # Of a line's daytime trips in one direction; anything rarer is a variant.
MAX_WAIT = 600
# Express variants ride under their local's name; the shuttles and the railway use the station list's letters.
DISPLAY_LINE = {"6X": "6", "7X": "7", "FX": "F", "GS": "S", "FS": "S", "H": "S", "SI": "SIR"}

SIMPLIFY_M = 15
SAME_TRACK_M = 40  # Two shapes closer than this are drawn once.
MIN_BRANCH_M = 150  # Shorter departures from a drawn track are crossovers, not branches.
M_PER_LAT, M_PER_LON = 111_049, 84_460  # As in static/js/geo.js.


def seconds(clock):
    """GTFS time to seconds; hours run past 24 for trips that cross midnight."""
    h, m, s = clock.split(":")
    return int(h) * 3600 + int(m) * 60 + int(s)


def daytime_runs(trips, stop_times):
    """One run per weekday trip whose midpoint falls in the daytime."""
    wanted = {t["trip_id"]: t for t in trips if t["service_id"] == "Weekday"}
    calls = defaultdict(list)
    for row in stop_times:
        if row["trip_id"] in wanted:
            # A stop id is the parent station plus N or S.
            parent = row["stop_id"][:-1] if row["stop_id"][-1] in "NS" else row["stop_id"]
            calls[row["trip_id"]].append(
                (int(row["stop_sequence"]), parent, seconds(row["arrival_time"]), seconds(row["departure_time"]))
            )
    runs = []
    for trip_id, rows in calls.items():
        rows.sort()
        if len(rows) < 2 or not DAY_START <= (rows[0][3] + rows[-1][2]) / 2 <= DAY_END:
            continue
        trip = wanted[trip_id]
        # Departure to departure keeps each dwell; the last hop ends on arrival.
        marks = [r[3] for r in rows[:-1]] + [rows[-1][2]]
        runs.append(
            {
                "line": DISPLAY_LINE.get(trip["route_id"], trip["route_id"]),
                "route": trip["route_id"],
                "direction": trip.get("direction_id", "0"),
                "stops": tuple(r[1] for r in rows),
                "secs": [b - a for a, b in zip(marks, marks[1:])],
                "shape_id": trip.get("shape_id", ""),
            }
        )
    return runs


def make_patterns(runs, min_share=MIN_SHARE):
    """Group runs by exact stop sequence, drop rare variants, take median run times and the wait."""
    groups = defaultdict(list)
    total = Counter()
    for run in runs:
        # The shuttles share a display letter, so shares are counted per route (express counts with its local).
        family = run["route"].removesuffix("X")
        groups[(family, run["direction"], run["stops"])].append(run)
        total[(family, run["direction"])] += 1
    ordered = sorted(groups.items(), key=lambda kv: (kv[0][0], kv[0][1], -len(kv[1]), kv[0][2]))
    kept = [(key, g) for key, g in ordered if len(g) >= min_share * total[key[:2]]]
    # A station that only rare trips reach must not vanish from the map.
    covered = {(key[1], stop) for key, _ in kept for stop in key[2]}
    for key, group in sorted(ordered, key=lambda kv: -len(kv[1])):
        missing = {(key[1], stop) for stop in key[2]} - covered
        if missing:
            kept.append((key, group))
            covered |= missing
    patterns = []
    for (_, direction, stops), group in kept:
        headway = (DAY_END - DAY_START) / len(group)
        patterns.append(
            {
                "line": group[0]["line"],
                "direction": direction,
                "stops": list(stops),
                "secs": [round(statistics.median(hop)) for hop in zip(*(r["secs"] for r in group))],
                "wait": round(min(headway / 2, MAX_WAIT)),
                "shape_id": Counter(r["shape_id"] for r in group).most_common(1)[0][0],
                "trips": len(group),
            }
        )
    return patterns


def make_stations(listed, stops, patterns):
    """One station per complex, at the mean position, named after its busiest platform."""
    where = {s["stop_id"]: (float(s["stop_lat"]), float(s["stop_lon"])) for s in stops}
    departures = Counter()
    for p in patterns:
        for stop in p["stops"]:
            departures[stop] += p["trips"]
    complexes = defaultdict(list)
    for row in listed:
        complexes[row["complex_id"]].append(row)
    stations = []
    for complex_id, rows in sorted(complexes.items(), key=lambda kv: int(kv[0])):
        rows = sorted(rows, key=lambda r: (-departures[r["stop_id"]], r["stop_id"]))
        points = [where.get(r["stop_id"], (r["lat"], r["lon"])) for r in rows]
        names = list(dict.fromkeys(r["name"] for r in rows))
        station = {
            "id": complex_id,
            "name": names[0],
            "lat": round(sum(p[0] for p in points) / len(points), 5),
            "lon": round(sum(p[1] for p in points) / len(points), 5),
            "lines": sorted({line for r in rows for line in r["lines"]}, key=lambda x: (len(x), x)),
            "borough": rows[0]["borough"],
        }
        if names[1:]:
            station["also"] = names[1:]
        stations.append(station)
    return stations


def make_changes(transfers, complex_of, index):
    """Walking links between different complexes; changes inside one complex are the page's flat 3 minutes."""
    best = {}
    for row in transfers:
        a, b = complex_of.get(row["from_stop_id"]), complex_of.get(row["to_stop_id"])
        if a is None or b is None or a == b or row.get("transfer_type") == "3":
            continue
        key = (index[a], index[b])
        secs = int(row.get("min_transfer_time") or 180)
        best[key] = min(secs, best.get(key, secs))
    return [[a, b, secs] for (a, b), secs in sorted(best.items())]


def to_xy(point):
    return point[1] * M_PER_LON, point[0] * M_PER_LAT


def segment_distance(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    len2 = dx * dx + dy * dy
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) if len2 else 0.0
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)


def simplify(points, tolerance=SIMPLIFY_M):
    """Douglas-Peucker on [lat, lon] points, tolerance in metres."""
    if len(points) < 3:
        return list(points)
    xy = [to_xy(p) for p in points]
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        lo, hi = stack.pop()
        far, at = 0.0, None
        for i in range(lo + 1, hi):
            d = segment_distance(xy[i], xy[lo], xy[hi])
            if d > far:
                far, at = d, i
        if far > tolerance:
            keep.add(at)
            stack += [(lo, at), (at, hi)]
    return [points[i] for i in sorted(keep)]


def new_parts(shapes):
    """The stretches of one line's shapes that no longer shape already covers: the trunk once, then branches."""
    cell = 200
    grid = defaultdict(list)

    def add(a, b):
        for x in range(int(min(a[0], b[0]) // cell) - 1, int(max(a[0], b[0]) // cell) + 2):
            for y in range(int(min(a[1], b[1]) // cell) - 1, int(max(a[1], b[1]) // cell) + 2):
                grid[(x, y)].append((a, b))

    def covered(p):
        near = grid.get((int(p[0] // cell), int(p[1] // cell)), ())
        return any(segment_distance(p, a, b) <= SAME_TRACK_M for a, b in near)

    def length(xy):
        return sum(math.dist(a, b) for a, b in zip(xy, xy[1:]))

    parts = []
    for shape in sorted(shapes, key=lambda s: -length([to_xy(p) for p in s])):
        xy = [to_xy(p) for p in shape]
        fresh = [not covered(p) for p in xy]
        i = 0
        while i < len(xy):
            if not fresh[i]:
                i += 1
                continue
            j = i
            while j < len(xy) and fresh[j]:
                j += 1
            # One covered point each side joins a branch to its trunk.
            lo, hi = max(i - 1, 0), min(j + 1, len(xy))
            if length(xy[lo:hi]) >= MIN_BRANCH_M:
                parts.append(shape[lo:hi])
            i = j
        for a, b in zip(xy, xy[1:]):
            add(a, b)
    return parts


def make_tracks(patterns, shapes):
    points = defaultdict(list)
    for row in shapes:
        points[row["shape_id"]].append(
            (int(row["shape_pt_sequence"]), float(row["shape_pt_lat"]), float(row["shape_pt_lon"]))
        )
    by_line = defaultdict(dict)
    for p in patterns:
        if p["shape_id"] in points:
            by_line[p["line"]][p["shape_id"]] = [[lat, lon] for _, lat, lon in sorted(points[p["shape_id"]])]
    return [
        {"line": line, "points": [[round(lat, 5), round(lon, 5)] for lat, lon in simplify(part)]}
        for line in sorted(by_line)
        for part in new_parts(list(by_line[line].values()))
    ]


def build(tables, listed):
    """tables: GTFS file name (without .txt) to rows. listed: the rows of subway_stations.json."""
    patterns = make_patterns(daytime_runs(tables["trips"], tables["stop_times"]))
    complex_of = {row["stop_id"]: row["complex_id"] for row in listed}
    stations = make_stations(listed, tables["stops"], patterns)
    index = {s["id"]: i for i, s in enumerate(stations)}
    out_patterns = []
    for p in patterns:
        unknown = [s for s in p["stops"] if s not in complex_of]
        if unknown:
            raise SystemExit(f"Stops missing from subway_stations.json: {unknown}. Run scripts/build_data.py.")
        out_patterns.append(
            {
                "line": p["line"],
                "stops": [index[complex_of[s]] for s in p["stops"]],
                "secs": p["secs"],
                "wait": p["wait"],
            }
        )
    info = next(iter(tables.get("feed_info", [])), {})
    date = (info.get("feed_version") or info.get("feed_start_date") or "")[:8]
    date = f"{date[:4]}-{date[4:6]}-{date[6:]}" if date.isdigit() else "undated"
    return {
        "source": f"MTA GTFS subway, {date}",
        "stations": stations,
        "patterns": out_patterns,
        "changes": make_changes(tables["transfers"], complex_of, index),
        "tracks": make_tracks(patterns, tables["shapes"]),
    }


def read_zip(path):
    names = ("feed_info", "trips", "stop_times", "stops", "transfers", "shapes")

    def rows(archive, name):
        with archive.open(f"{name}.txt") as raw:
            yield from csv.DictReader(io.TextIOWrapper(raw, "utf-8-sig"))

    with zipfile.ZipFile(path) as archive:
        # build() reads each table once, so the large ones can stream.
        return build({name: rows(archive, name) for name in names}, json.loads(STATIONS.read_text()))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--gtfs", required=True, help="MTA subway GTFS zip")
    parser.add_argument("--out", default=OUTPUT, type=Path)
    args = parser.parse_args()
    data = read_zip(args.gtfs)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(
        f"{args.out}: {args.out.stat().st_size / 1024:.0f} KB, {len(data['stations'])} stations, "
        f"{len(data['patterns'])} patterns, {len(data['changes'])} walking links, {len(data['tracks'])} track pieces"
    )


if __name__ == "__main__":
    main()
