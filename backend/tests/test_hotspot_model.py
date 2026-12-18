from math import isclose

import pytest

from app.hotspots.model import (
    Source,
    cell_demand,
    distance_m,
    find_hotspots,
    heatmap,
    level,
    score,
    z_score,
)

CENTRAAL = (51.2172, 4.4211)
BERCHEM = (51.1993, 4.4325)


def src(id, lat, lng, points=10.0, sigma=250.0):
    return Source("station", id, id, lng, lat, points, sigma)


def test_distance_is_zero_for_the_same_point_and_symmetric():
    assert distance_m(*CENTRAAL, *CENTRAAL) == 0
    assert isclose(distance_m(*CENTRAAL, *BERCHEM), distance_m(*BERCHEM, *CENTRAAL))


def test_distance_between_two_stations_is_realistic():
    assert 2000 < distance_m(*CENTRAAL, *BERCHEM) < 2400  # ~2,2 km


def test_heatmap_keeps_the_points_of_each_source():
    heat = heatmap([src("a", *CENTRAAL, points=10), src("b", *BERCHEM, points=4)])
    assert isclose(sum(e["demand"] for e in heat.values()), 14)
    assert isclose(sum(e["sources"]["a"] for e in heat.values()), 10)


def test_heatmap_skips_sources_without_points():
    assert heatmap([src("a", *CENTRAAL, points=0), src("b", *CENTRAAL, points=-3)]) == {}


def test_heatmap_is_highest_at_the_source():
    heat = heatmap([src("a", *CENTRAAL)])
    top = max(heat, key=lambda c: heat[c]["demand"])
    from app.hotspots.model import RESOLUTION
    import h3

    assert top == h3.latlng_to_cell(*CENTRAAL, RESOLUTION)


def test_no_hotspots_without_heat():
    assert find_hotspots({}) == []


def test_two_far_sources_make_two_hotspots_biggest_first():
    spots = find_hotspots(heatmap([src("small", *BERCHEM, points=20), src("big", *CENTRAAL, points=40)]))
    assert len(spots) == 2
    assert spots[0]["sources"].most_common(1)[0][0] == "big"
    assert spots[0]["demand"] > spots[1]["demand"]
    assert distance_m(spots[0]["lat"], spots[0]["lng"], *CENTRAAL) < 200


def test_close_sources_merge_into_one_hotspot():
    near = (CENTRAAL[0] + 0.001, CENTRAAL[1])
    spots = find_hotspots(heatmap([src("a", *CENTRAAL, points=30), src("b", *near, points=30)]))
    assert len(spots) == 1
    assert set(spots[0]["sources"]) == {"a", "b"}


def test_cell_demand_ignores_unknown_cells():
    heat = heatmap([src("a", *CENTRAAL)])
    cells = list(heat)[:3]
    assert isclose(cell_demand(heat, cells + ["not-a-cell"]), sum(heat[c]["demand"] for c in cells))


def test_score_grows_with_demand_and_drops_with_drivers():
    assert score(0, 0) == 0
    assert 0 < score(10, 0) < score(40, 0) < 1
    assert score(40, 5) < score(40, 0)
    assert isclose(score(20, 0), 1 - 2.718281828 ** -1, rel_tol=1e-6)


@pytest.mark.parametrize("value, expected", [(0, "low"), (0.32, "low"), (0.33, "medium"), (0.65, "medium"), (0.66, "high"), (1, "high")])
def test_level_thresholds(value, expected):
    assert level(value) == expected


def test_z_score_needs_history():
    assert z_score(10, []) is None
    assert z_score(10, [0, 0, 5]) is None


def test_z_score_compares_with_previous_weeks():
    assert z_score(20, [10, 10, 10, 10]) == 10.0  # std < 1 punt wordt 1
    assert z_score(10, [8, 12, 8, 12]) == 0.0
    assert z_score(4, [8, 12, 8, 12]) < 0
