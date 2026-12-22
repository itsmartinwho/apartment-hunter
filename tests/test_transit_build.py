"""The transit.json build on a few hand-written GTFS rows: no zip, no network."""

import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "build_transit", Path(__file__).resolve().parents[1] / "scripts" / "build_transit.py"
)
build_transit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_transit)


def clock(secs):
    return f"{secs // 3600:02}:{secs % 3600 // 60:02}:{secs % 60:02}"


def trip(trip_id, stops, start, hops, route="F", service="Weekday", direction="0"):
    """A trip row and its stop_times, leaving at `start` and taking `hops` seconds between stops."""
    row = {"trip_id": trip_id, "route_id": route, "service_id": service, "direction_id": direction, "shape_id": "s"}
    times, at = [], start
    for i, stop in enumerate(stops):
        times.append(
            {
                "trip_id": trip_id,
                "stop_id": f"{stop}S",
                "arrival_time": clock(at),
                "departure_time": clock(at),
                "stop_sequence": str(i + 1),
            }
        )
        at += hops[i] if i < len(hops) else 0
    return row, times


def runs_of(specs):
    trips = [trip(f"t{i}", *args, **kwargs) for i, (args, kwargs) in enumerate(specs)]
    return build_transit.daytime_runs([t for t, _ in trips], [row for _, times in trips for row in times])


def test_only_weekday_daytime_trips_count():
    runs = runs_of(
        [
            ((["A", "B"], 8 * 3600, [60]), {}),
            ((["A", "B"], 3 * 3600, [60]), {}),
            ((["A", "B"], 25 * 3600, [60]), {}),
            ((["A", "B"], 8 * 3600, [60]), {"service": "Sunday"}),
        ]
    )
    assert [r["stops"] for r in runs] == [("A", "B")]


def test_median_run_times_and_half_headway():
    runs = runs_of(
        [((["A", "B", "C"], 8 * 3600 + i * 500, [hop, 90]), {}) for i, hop in enumerate([100, 120, 500] * 26)]
    )
    [pattern] = build_transit.make_patterns(runs)
    assert pattern["secs"] == [120, 90]
    assert pattern["wait"] == 300  # 78 trips in 13 hours: every 10 minutes.
    assert pattern["trips"] == 78


def test_wait_is_capped():
    [pattern] = build_transit.make_patterns(runs_of([((["A", "B"], 8 * 3600, [60]), {})]))
    assert pattern["wait"] == 600


def test_rare_variants_are_dropped_unless_a_station_would_vanish():
    common = [((["A", "B", "C"], 8 * 3600 + i * 300, [60, 60]), {}) for i in range(30)]
    short = [((["A", "B"], 9 * 3600, [60]), {})]
    branch = [((["A", "B", "D"], 9 * 3600, [60, 60]), {})]
    express = [((["A", "C"], 9 * 3600, [100]), {"route": "FX"})]
    patterns = build_transit.make_patterns(runs_of(common + short + branch + express))
    assert [p["stops"] for p in patterns] == [["A", "B", "C"], ["A", "B", "D"]]
    assert {p["line"] for p in patterns} == {"F"}


def test_express_and_shuttle_names():
    runs = runs_of([((["A", "B"], 8 * 3600, [60]), {"route": route}) for route in ("6X", "GS", "H", "SI")])
    assert [r["line"] for r in runs] == ["6", "S", "S", "SIR"]


def test_build_joins_complexes_changes_and_names():
    listed = [
        {"stop_id": s, "complex_id": c, "name": name, "lines": ["F"], "lat": 40.7, "lon": -74.0, "borough": "Queens"}
        for s, c, name in [("A", "1", "Alpha"), ("B", "2", "Quiet St"), ("B2", "2", "Busy St"), ("C", "3", "Gamma")]
    ]
    one, two = trip("t1", ["A", "B2", "C"], 8 * 3600, [60, 70]), trip("t2", ["B", "C"], 8 * 3600, [60])
    again = trip("t3", ["A", "B2", "C"], 9 * 3600, [60, 70])
    data = build_transit.build(
        {
            "feed_info": [{"feed_version": "20261028-fall"}],
            "trips": [one[0], two[0], again[0]],
            "stop_times": one[1] + two[1] + again[1],
            "stops": [],
            "transfers": [
                {"from_stop_id": "B", "to_stop_id": "B2", "transfer_type": "2", "min_transfer_time": "180"},
                {"from_stop_id": "A", "to_stop_id": "C", "transfer_type": "2", "min_transfer_time": "300"},
            ],
            "shapes": [],
        },
        listed,
    )
    assert data["source"] == "MTA GTFS subway, 2026-10-28"
    assert data["stations"][1]["name"] == "Busy St"
    assert data["stations"][1]["also"] == ["Quiet St"]
    assert data["changes"] == [[0, 2, 300]]
    assert data["patterns"][0]["stops"] == [0, 1, 2]


def test_simplify_keeps_corners_only():
    line = [[40.7, -74.0], [40.701, -74.00001], [40.702, -74.0], [40.702, -73.99]]
    assert build_transit.simplify(line) == [line[0], line[2], line[3]]


def test_a_shared_trunk_is_drawn_once():
    trunk = [[40.70 + i * 0.001, -74.0] for i in range(11)]
    branch = trunk[:6] + [[40.705, -74.0 + i * 0.002] for i in range(1, 6)]
    parts = build_transit.new_parts([trunk, trunk[::-1], branch])
    assert len(parts) == 2
    # The branch keeps only its own stretch, joined to the trunk by one shared point.
    assert sorted(len(p) for p in parts) == [6, 11]
