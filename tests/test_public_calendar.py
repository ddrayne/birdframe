from datetime import date, datetime, timedelta

from birdframe.public_calendar import calendar_payload
from birdframe.seasons import Sun


def test_calendar_reuses_only_reliable_daily_counts_and_keeps_gaps():
    daybook = {
        "2026-10-26": {
            "birds": [{"slug": "wren", "dailyTier": "probable"}],
            "voices": [[0, "wren", 4]],
        },
        "2026-10-24": {
            "birds": [
                {"slug": "wren", "dailyTier": "confirmed", "first": "05:47",
                 "clip": {"url": "audio/recording.ogg"}},
                {"slug": "goose", "tier": "confirmed"},
                {"slug": "heron", "dailyTier": "tentative"},
            ],
            "voices": [[0, "goose", 16], [9, "heron", 15], [23, "wren", 7], [95, "wren", 3]],
            "coverage": {"seconds": 184},
            "id": 90243,
        },
    }
    def sun(day):
        return Sun(None, 475.8, 1093, 1132) if day == "2026-10-25" else Sun(420, 480, 1080, 1110)

    result = calendar_payload(daybook, date(2026, 10, 27), sun)
    assert list(result) == ["slugs", "days"]
    assert result["slugs"] == ["wren"]
    days = result["days"]
    assert [d["day"] for d in days] == ["2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27"]
    assert [d["voices"] for d in days] == [
        [[0, "confirmed", 23, 7, 95, 3]], [], [[0, "probable", 0, 4]], [],
    ]
    assert all(set(d) == {"day", "dawn", "sunrise", "sunset", "dusk",
                           "utc_offset_minutes", "voices"} for d in days)
    assert (days[1]["dawn"], days[1]["sunrise"], days[1]["sunset"], days[1]["dusk"]) == (
        None, "07:56", "18:13", "18:52")
    for row in days:
        midday = datetime.fromisoformat(row["day"] + "T12:00:00").astimezone()
        assert row["utc_offset_minutes"] == midday.utcoffset().total_seconds() // 60


def test_year_is_bounded_by_civil_dates_even_after_a_long_silence():
    today = date(2028, 2, 29)
    old = {"birds": [{"slug": "old", "dailyTier": "probable"}], "voices": [[0, "old", 5]]}
    payload = calendar_payload({"2022-06-01": old, "2028-03-01": old}, today)
    assert payload["slugs"] == []
    assert len(payload["days"]) == 366
    assert payload["days"][0]["day"] == (today - timedelta(days=365)).isoformat()
    assert payload["days"][-1]["day"] == "2028-02-29"
    assert all(d["sunrise"] is None and not d["voices"] for d in payload["days"])


def test_empty_archive_has_a_single_quiet_date():
    payload = calendar_payload({}, date(2026, 7, 5))
    assert payload["slugs"] == []
    assert [d["day"] for d in payload["days"]] == ["2026-07-05"]
