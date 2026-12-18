from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId

from app.irail.collector import TZ
from app.irail.crowding import jsonable
from app.irail.export import export, parse_time


def close_to(actual: datetime, expected: datetime) -> bool:
    return abs((actual - expected).total_seconds()) < 5


def test_now():
    assert close_to(parse_time("now"), datetime.now(timezone.utc))
    assert close_to(parse_time("  NOW "), datetime.now(timezone.utc))


@pytest.mark.parametrize(
    "value, delta",
    [("-1h", -timedelta(hours=1)), ("3h", timedelta(hours=3)), ("+3h", timedelta(hours=3)),
     (" 3h", timedelta(hours=3)), ("-30m", -timedelta(minutes=30)), ("1d", timedelta(days=1))],
)
def test_relative_times(value, delta):
    assert close_to(parse_time(value), datetime.now(timezone.utc) + delta)


def test_date_without_timezone_is_brussels_time():
    assert parse_time("2026-10-30T17:00") == datetime(2026, 10, 30, 17, 0, tzinfo=TZ)
    assert parse_time("2026-10-30") == datetime(2026, 10, 30, tzinfo=TZ)


def test_date_with_timezone_keeps_it():
    assert parse_time("2026-10-30T17:00+01:00") == datetime(2026, 10, 30, 16, 0, tzinfo=timezone.utc)


def test_plus_that_became_a_space_in_the_url():
    assert parse_time("2026-10-30T17:00 01:00") == parse_time("2026-10-30T17:00+01:00")


@pytest.mark.parametrize("value", ["1 uur geleden", "tomorrow", "", "5x", "2026-13-01", "$where"])
def test_invalid_times_are_refused_with_help(value):
    with pytest.raises(ValueError, match="ongeldige tijd"):
        parse_time(value)


def test_jsonable_converts_dates_and_ids_deeply():
    oid = ObjectId()
    when = datetime(2026, 1, 1, tzinfo=timezone.utc)
    assert jsonable({"a": [{"id": oid, "at": when}], "n": 1, "s": "x"}) == {
        "a": [{"id": str(oid), "at": "2026-01-01T00:00:00+00:00"}],
        "n": 1,
        "s": "x",
    }


def test_export_refuses_unknown_kinds(db):
    with pytest.raises(ValueError, match="onbekend type"):
        export(db, "drivers")


def test_export_stations_hides_mongo_ids(db):
    db.transitHubs.insert_many([
        {"source": "irail", "externalId": "B", "name": "Berchem"},
        {"source": "irail", "externalId": "A", "name": "Antwerpen"},
        {"source": "other", "externalId": "X", "name": "Bus"},
    ])
    stations = export(db, "stations")
    assert [s["name"] for s in stations] == ["Antwerpen", "Berchem"]
    assert all("_id" not in s for s in stations)


def test_export_disturbances_filters_on_station(db):
    db.transitDisturbances.insert_many([
        {"source": "irail", "active": True, "stationIds": ["A"], "title": "a", "publishedAt": 1},
        {"source": "irail", "active": True, "stationIds": ["B"], "title": "b", "publishedAt": 2},
        {"source": "irail", "active": False, "stationIds": ["A"], "title": "old", "publishedAt": 3},
    ])
    assert [d["title"] for d in export(db, "disturbances", station_id="A")] == ["a"]
    assert [d["title"] for d in export(db, "disturbances")] == ["b", "a"]


def test_export_movements_respects_limit_and_window(db):
    base = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
    db.trainMovements.insert_many(
        [{"stationId": "A", "expectedAt": base + timedelta(minutes=i)} for i in range(10)]
    )
    rows = export(db, "movements", start=base + timedelta(minutes=2), end=base + timedelta(minutes=8), limit=3)
    assert [r["expectedAt"] for r in rows] == [(base + timedelta(minutes=i)).isoformat() for i in (2, 3, 4)]
