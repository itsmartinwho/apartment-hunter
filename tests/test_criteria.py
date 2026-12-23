"""Settings cleaning: safety bounds, the move-in window, limits, and presets."""

from datetime import date, timedelta

from apartment_hunter import criteria, jev


def test_clean_safety_keeps_minimum_pauses():
    safe = criteria.clean_safety({"pause_s": 1, "page_loads_per_site": 99, "deep_look_pause_s": "x"})
    assert safe["pause_s"] == 20 and safe["page_loads_per_site"] == 3 and safe["deep_look_pause_s"] == 30


def test_move_in_window_runs_from_two_to_eight_weeks_ahead():
    assert criteria.move_in_window(date(2026, 12, 22)) == ("2027-01-05", "2027-02-16")
    today = date.today()
    limits = criteria.clean_limits({})
    assert limits["move_in_from"] == (today + timedelta(weeks=2)).isoformat()
    assert limits["move_in_by"] == (today + timedelta(weeks=8)).isoformat()
    assert criteria.clean_limits({"move_in_by": "2027-05-01"})["move_in_by"] == "2027-05-01"


def test_clean_limits_bounds_the_trip_limit():
    clean = criteria.clean_limits
    assert clean({})["max_travel_min"] == 0
    assert clean({"max_travel_min": "35"})["max_travel_min"] == 35
    assert clean({"max_travel_min": 500})["max_travel_min"] == 90
    assert clean({"max_travel_min": "x"})["max_travel_min"] == 0


def test_clean_limits_bounds_sun_and_fair_rent():
    clean = criteria.clean_limits
    assert (clean({})["sun_min"], clean({})["fair_max"]) == (0, 100)
    assert clean({"sun_min": "2.5", "fair_max": "-10"})["sun_min"] == 2.5
    assert clean({"sun_min": 40, "fair_max": 900})["sun_min"] == 8
    assert clean({"fair_max": -900})["fair_max"] == -40
    assert clean({"sun_min": "x", "fair_max": None})["fair_max"] == 100


def test_every_criterion_has_help_and_a_meaning():
    assert set(jev.MEANINGS) == set(criteria.CRITERION_IDS)
    assert all(c["help"] and c["group"] for c in criteria.CRITERIA)
    presets = {p["id"]: p["weights"] for p in criteria.PRESETS}
    assert presets["budget"]["value"] == 10 and presets["location"]["travel"] == 10
    assert presets["light"]["sunlight"] == 10
