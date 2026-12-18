from datetime import datetime, timezone

import pytest

from app.irail import collector
from app.irail.collector import _station_patterns, to_disturbance, to_hub, to_movement, tracked_stations

STATION = {"id": "BE.NMBS.008821006", "name": "Antwerpen-Centraal", "standardname": "Antwerpen-Centraal",
           "locationX": "4.421101", "locationY": "51.2172"}
NOW = datetime(2026, 10, 30, 16, 0, tzinfo=timezone.utc)


def entry(**overrides):
    return {
        "time": str(int(datetime(2026, 10, 30, 16, 0, tzinfo=timezone.utc).timestamp())),
        "delay": "600",
        "vehicle": "BE.NMBS.IC1234",
        "vehicleinfo": {"type": "IC"},
        "stationinfo": {"id": "BE.NMBS.008814001", "name": "Brussel-Zuid"},
        "canceled": "0",
        "platform": "5",
        "platforminfo": {"normal": "0"},
        "occupancy": {"name": "high"},
        **overrides,
    }


def test_tracked_stations_default_and_env(monkeypatch):
    monkeypatch.delenv("IRAIL_STATIONS", raising=False)
    assert tracked_stations() == collector.DEFAULT_STATIONS
    monkeypatch.setenv("IRAIL_STATIONS", " A, B ,,C ")
    assert tracked_stations() == ["A", "B", "C"]


def test_to_hub():
    hub = to_hub(STATION, NOW)
    assert hub["externalId"] == STATION["id"]
    assert hub["location"] == {"type": "Point", "coordinates": [4.421101, 51.2172]}
    assert hub["source"] == "irail" and hub["kind"] == "train"


def test_arrival_with_delay():
    m = to_movement(entry(), STATION, "arrival", NOW)
    assert m["vehicle"] == "IC1234"
    assert m["delayS"] == 600
    assert (m["expectedAt"] - m["scheduledAt"]).total_seconds() == 600
    assert m["longDistance"] is True
    assert m["platformChanged"] is True
    assert m["localHour"] == 17  # 16:10 UTC = 17:10 in Brussel (wintertijd)
    assert "occupancy" not in m  # enkel bij vertrekken


def test_departure_has_occupancy_and_cancellation():
    m = to_movement(entry(canceled="1", vehicleinfo={"type": "L"}), STATION, "departure", NOW)
    assert m["occupancy"] == "high"
    assert m["canceled"] is True
    assert m["longDistance"] is False


def test_missing_delay_means_on_time():
    assert to_movement(entry(delay=None), STATION, "arrival", NOW)["delayS"] == 0


def test_disturbance_is_linked_to_named_stations_only():
    hubs = [
        {"externalId": "ANT", "name": "Antwerpen-Centraal", "standardName": "Antwerpen-Centraal"},
        {"externalId": "BER", "name": "Berchem", "standardName": "Antwerpen-Berchem"},
        {"externalId": "LIER", "name": "Lier", "standardName": "Lier"},
    ]
    d = to_disturbance(
        {"title": "Antwerpen-Centraal - Antwerpen-Berchem: vertraging", "timestamp": "1790000000", "link": "x"},
        _station_patterns(hubs),
        NOW,
    )
    assert d["stationIds"] == ["ANT", "BER"]
    assert d["active"] is True
    assert len(d["externalId"]) == 16


@pytest.mark.parametrize("title", ["Atelier in Lierde", "Hollier"])
def test_disturbance_does_not_match_part_of_a_word(title):
    hubs = [{"externalId": "LIER", "name": "Lier", "standardName": "Lier"}]
    assert to_disturbance({"title": title, "timestamp": "1"}, _station_patterns(hubs), NOW)["stationIds"] == []
