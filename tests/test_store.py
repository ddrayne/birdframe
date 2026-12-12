import sqlite3
import threading
import time
from datetime import datetime, timedelta

from birdframe.store import Store, Detection


def _dt(h, m=0):
    return datetime(2026, 7, 5, h, m, 0)


def test_add_and_count_species_for_day(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    s.add_detection(Detection(_dt(5, 2), "Erithacus rubecula", "European Robin", 0.9))
    s.add_detection(Detection(_dt(6, 0), "Erithacus rubecula", "European Robin", 0.7))
    s.add_detection(Detection(_dt(7, 0), "Turdus merula", "Common Blackbird", 0.8))
    rows = s.species_for_day(datetime(2026, 7, 5, 12))
    by_name = {r.common_name: r for r in rows}
    assert by_name["European Robin"].count == 2
    assert by_name["European Robin"].first_heard == _dt(5, 2)
    assert by_name["European Robin"].best_confidence == 0.9
    assert rows[0].common_name == "European Robin"


def test_first_ever_species(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    s.add_detection(Detection(datetime(2026, 6, 1, 8), "Turdus merula", "Common Blackbird", 0.8))
    s.add_detection(Detection(_dt(7), "Turdus merula", "Common Blackbird", 0.8))
    s.add_detection(Detection(_dt(8), "Erithacus rubecula", "European Robin", 0.8))
    first_ever = s.first_ever_on_day(datetime(2026, 7, 5, 12))
    assert first_ever == {"European Robin"}


def test_min_confidence_filters_false_positives(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    # a confident robin, and a single low-confidence "grebe" (likely a false positive)
    s.add_detection(Detection(_dt(6), "Erithacus rubecula", "European Robin", 0.9))
    s.add_detection(Detection(_dt(7), "Podiceps cristatus", "Great Crested Grebe", 0.52))
    all_species = {sp.common_name for sp in s.species_for_day(_dt(12))}
    assert "Great Crested Grebe" in all_species          # kept in the raw data
    filtered = {sp.common_name for sp in s.species_for_day(_dt(12), min_confidence=0.65)}
    assert filtered == {"European Robin"}                 # grebe dropped from the report
    feed = s.recent_detections(min_confidence=0.65)
    assert all(d.common_name == "European Robin" for d in feed)


def test_clip_upsert_keeps_best_and_serves_path(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    assert s.best_clip_confidence("2026-07-05", "European Robin") is None
    s.upsert_clip("2026-07-05", "European Robin", "Erithacus rubecula", 0.7, "/a.ogg", _dt(6))
    assert s.best_clip_confidence("2026-07-05", "European Robin") == 0.7
    s.upsert_clip("2026-07-05", "European Robin", "Erithacus rubecula", 0.9, "/b.ogg", _dt(7))
    assert s.best_clip_confidence("2026-07-05", "European Robin") == 0.9
    assert s.clip_path("2026-07-05", "European Robin") == "/b.ogg"   # upgraded to the better clip
    assert s.species_with_clips("2026-07-05") == {"European Robin"}


def test_first_ever_flag(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    assert s.first_ever("European Robin") is True
    s.add_detection(Detection(_dt(6), "Erithacus rubecula", "European Robin", 0.9))
    assert s.first_ever("European Robin") is False


def test_recent_detections_newest_first(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    s.add_detection(Detection(_dt(5), "Erithacus rubecula", "European Robin", 0.9))
    s.add_detection(Detection(_dt(7), "Turdus merula", "Common Blackbird", 0.8))
    s.add_detection(Detection(_dt(6), "Troglodytes troglodytes", "Eurasian Wren", 0.7))
    recent = s.recent_detections(limit=2)
    assert [d.common_name for d in recent] == ["Common Blackbird", "Eurasian Wren"]
    assert recent[0].confidence == 0.8
    assert recent[0].id is not None


def test_acoustic_metrics_migrate_and_roundtrip(tmp_path):
    path = tmp_path / "legacy.sqlite"
    conn = sqlite3.connect(path)
    conn.execute(
        "CREATE TABLE detections (id INTEGER PRIMARY KEY, ts TEXT NOT NULL,"
        " day TEXT NOT NULL, scientific_name TEXT NOT NULL,"
        " common_name TEXT NOT NULL, confidence REAL NOT NULL)"
    )
    conn.commit()
    conn.close()

    store = Store(path)
    detection_id = store.add_detection(Detection(
        _dt(6), "Erithacus rubecula", "European Robin", 0.9,
        rms_dbfs=-24.2, peak_dbfs=-10.5, noise_floor_dbfs=-48.0, snr_db=23.8,
    ))
    row = store.query_detections(after_id=0)[0]
    assert row["id"] == detection_id
    assert row["rms_dbfs"] == -24.2 and row["snr_db"] == 23.8


def test_realtime_cursor_waits_for_next_detection(tmp_path):
    store = Store(tmp_path / "db.sqlite")
    result = []

    def wait():
        result.extend(store.query_detections(after_id=0, wait_seconds=1))

    thread = threading.Thread(target=wait)
    thread.start()
    time.sleep(0.03)
    detection_id = store.add_detection(
        Detection(_dt(6), "Erithacus rubecula", "European Robin", 0.9))
    thread.join(timeout=2)
    assert not thread.is_alive()
    assert result[0]["id"] == detection_id


def test_public_store_calls_serialize_shared_connection_access(tmp_path, monkeypatch):
    store = Store(tmp_path / "db.sqlite")
    store.add_detection(Detection(
        _dt(6), "Erithacus rubecula", "European Robin", 0.9))
    aggregate_started = threading.Event()
    release_aggregate = threading.Event()
    second_call_completed = threading.Event()
    original_aggregate = Store._aggregate

    def slow_aggregate(rows, min_confidence=0.0):
        aggregate_started.set()
        release_aggregate.wait(timeout=1)
        return original_aggregate(rows, min_confidence)

    monkeypatch.setattr(Store, "_aggregate", staticmethod(slow_aggregate))
    first = threading.Thread(target=lambda: store.species_for_day(_dt(12)))
    second = threading.Thread(
        target=lambda: (store.totals(), second_call_completed.set()))
    first.start()
    assert aggregate_started.wait(timeout=1)
    second.start()
    try:
        assert not second_call_completed.wait(timeout=0.05)
    finally:
        release_aggregate.set()
        first.join(timeout=1)
        second.join(timeout=1)
    assert second_call_completed.is_set()


def test_rank_species_supports_counts_chronology_and_sound(tmp_path):
    store = Store(tmp_path / "db.sqlite")
    store.add_detection(Detection(
        _dt(5), "Erithacus rubecula", "European Robin", 0.9,
        rms_dbfs=-30, peak_dbfs=-12, noise_floor_dbfs=-50, snr_db=20))
    store.add_detection(Detection(
        _dt(6), "Erithacus rubecula", "European Robin", 0.8,
        rms_dbfs=-28, peak_dbfs=-10, noise_floor_dbfs=-50, snr_db=22))
    store.add_detection(Detection(
        _dt(4), "Turdus merula", "Eurasian Blackbird", 0.95,
        rms_dbfs=-18, peak_dbfs=-4, noise_floor_dbfs=-45, snr_db=27))

    assert store.rank_species("detections")[0]["common_name"] == "European Robin"
    assert store.rank_species("earliest_time")[0]["common_name"] == "Eurasian Blackbird"
    loudest = store.rank_species("rms_dbfs")[0]
    assert loudest["common_name"] == "Eurasian Blackbird"
    assert loudest["loudest_rms_dbfs"] == -18


def test_species_in_window(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    s.add_detection(Detection(_dt(5), "Erithacus rubecula", "European Robin", 0.9))
    s.add_detection(Detection(_dt(9), "Turdus merula", "Common Blackbird", 0.8))
    s.add_detection(Detection(_dt(9, 30), "Turdus merula", "Common Blackbird", 0.6))
    window = s.species_in_window(_dt(8), _dt(10))
    assert len(window) == 1
    assert window[0].common_name == "Common Blackbird"
    assert window[0].count == 2


def test_image_record_roundtrip(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    img_id = s.add_image(datetime(2026, 7, 5, 21), "/tmp/x.png", "ukiyo-e", "a prompt", ["European Robin"])
    img = s.get_image(img_id)
    assert img.path == "/tmp/x.png"
    assert img.style == "ukiyo-e"
    assert img.species == ["European Robin"]
    assert img.posted_at is None
    s.mark_posted(img_id, datetime(2026, 7, 5, 21, 1))
    assert s.get_image(img_id).posted_at == datetime(2026, 7, 5, 21, 1)


def test_image_art_provenance_and_source_day_roundtrip(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    img_id = s.add_image(
        datetime(2026, 7, 13, 14), "/tmp/x.png", "dawn-chorus-clock", "prompt",
        ["European Robin"], source_day="2026-07-05",
        style_reason="The dawn rhythm suits a clock.",
        art_profile={"archetype": "Dawn chorus", "hours": [0] * 24},
    )
    image = s.get_image(img_id)
    assert image.generated_at.date().isoformat() == "2026-07-13"
    assert image.source_day == "2026-07-05"
    assert image.style_reason.startswith("The dawn")
    assert image.art_profile["archetype"] == "Dawn chorus"
    assert s.images_for_day("2026-07-05")[0]["id"] == img_id


def test_hours_for_day_can_be_limited_without_altering_rows(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    s.add_detection(Detection(_dt(5), "A a", "Alpha", .9))
    s.add_detection(Detection(_dt(5, 20), "B b", "Beta", .9))
    s.add_detection(Detection(_dt(8), "A a", "Alpha", .9))
    assert s.hours_for_day(_dt(12), {"Alpha"})[5] == 1
    assert s.hours_for_day(_dt(12), {"Alpha"})[8] == 1
    assert sum(s.hours_for_day(_dt(12), set())) == 0
    assert s.totals()["detections"] == 3


def test_life_list_has_time_of_day_and_peak(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    s.add_detection(Detection(datetime(2026, 7, 5, 5, 2), "Erithacus rubecula", "European Robin", 0.9))
    s.add_detection(Detection(datetime(2026, 7, 5, 5, 40), "Erithacus rubecula", "European Robin", 0.8))
    s.add_detection(Detection(datetime(2026, 7, 5, 20, 10), "Erithacus rubecula", "European Robin", 0.7))
    r = s.life_list()[0]
    assert r["earliest"] == "05:02" and r["latest"] == "20:10"
    assert r["peak_hour"] == 5      # 2 of 3 detections in the 05:00 hour


def test_species_detail_and_activity_matrix(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    for h in (5, 5, 6, 21):
        s.add_detection(Detection(datetime(2026, 7, 5, h, 0), "Turdus merula", "Common Blackbird", 0.9))
    s.add_detection(Detection(datetime(2026, 7, 6, 5, 0), "Turdus merula", "Common Blackbird", 0.8))
    d = s.species_detail("Common Blackbird")
    assert d["total"] == 5 and d["days"] == 2
    assert d["hours"][5] == 3 and d["hours"][21] == 1
    assert d["earliest"] == "05:00" and d["latest"] == "21:00"
    assert [x["day"] for x in d["daily"]] == ["2026-07-05", "2026-07-06"]
    assert s.species_detail("Nonexistent Bird") is None
    m = s.activity_matrix(days=14)
    assert {x["day"] for x in m} == {"2026-07-05", "2026-07-06"}
    assert m[0]["hours"][5] == 2      # day 5 had two 05:00 detections
    assert m[1]["hours"][5] == 1      # day 6 had one


def test_best_clip_for_species(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    assert s.best_clip_for_species("European Robin") is None
    s.upsert_clip("2026-07-05", "European Robin", "Erithacus rubecula", 0.7, "/d5.ogg", _dt(6))
    s.upsert_clip("2026-07-06", "European Robin", "Erithacus rubecula", 0.95, "/d6.ogg", _dt(6))
    best = s.best_clip_for_species("European Robin")
    assert best["path"] == "/d6.ogg" and best["confidence"] == 0.95   # clearest across days
    assert s.species_with_any_clip() == {"European Robin"}


def test_species_dossier_keeps_raw_rows_and_builds_longitudinal_views(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    # Robin and blackbird share two 15-minute soundscape windows.
    for when, confidence in [
        (datetime(2026, 7, 5, 5, 2), 0.8),
        (datetime(2026, 7, 5, 5, 8), 0.9),
        (datetime(2026, 7, 6, 6, 1), 0.7),
    ]:
        s.add_detection(Detection(when, "Erithacus rubecula", "European Robin", confidence))
    s.add_detection(Detection(datetime(2026, 7, 5, 5, 10), "Turdus merula", "Eurasian Blackbird", 0.95))
    s.add_detection(Detection(datetime(2026, 7, 6, 6, 12), "Turdus merula", "Eurasian Blackbird", 0.92))

    d = s.species_dossier("European Robin")
    assert d["total"] == 3 and d["days"] == 2
    assert d["daily"][0]["detections"] == 2
    assert d["hours"][5] == 2 and sum(d["confidence_histogram"]) == 3
    assert d["companions"][0]["common_name"] == "Eurasian Blackbird"
    assert d["companions"][0]["shared_windows"] == 2
    assert len(s.species_observations("European Robin", limit=2)) == 2

    recent = s.species_dossier("European Robin", start_day="2026-07-06")
    assert recent["total"] == 1 and recent["first_day"] == "2026-07-06"


def test_journal_day_and_pattern_aggregates(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    s.add_detection(Detection(datetime(2026, 7, 5, 5, 2), "Erithacus rubecula", "European Robin", 0.9))
    s.add_detection(Detection(datetime(2026, 7, 5, 5, 18), "Turdus merula", "Eurasian Blackbird", 0.8))
    s.add_detection(Detection(datetime(2026, 7, 6, 8, 4), "Erithacus rubecula", "European Robin", 0.85))

    journal = s.journal_days()
    assert [d["day"] for d in journal] == ["2026-07-06", "2026-07-05"]
    assert journal[1]["new_species"] == ["Eurasian Blackbird", "European Robin"]
    detail = s.day_detail("2026-07-05")
    assert detail["detections"] == 2 and detail["species_count"] == 2
    assert detail["quarters"][5 * 4] == 1 and detail["quarters"][5 * 4 + 1] == 1
    assert detail["hour_species"][5]["species_count"] == 2
    assert detail["quarter_species"][5 * 4]["species"][0]["common_name"] == "European Robin"

    robin_only = s.pattern_summary(species_names=["European Robin"])
    assert robin_only["totals"]["detections"] == 2
    assert robin_only["by_species"][0]["common_name"] == "European Robin"
    assert robin_only["by_species"][0]["hours"][5] == 1
    assert robin_only["hour_species"][5]["species"][0]["common_name"] == "European Robin"
    assert len(robin_only["heatmap"]) == 2
    assert robin_only["heatmap"][0]["species"][5]["species_count"] == 1


def test_trigger_roundtrip_and_migration(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    plain = s.add_image(datetime(2026, 7, 5, 21), "/tmp/a.png", "ukiyo-e", "p", ["Robin"])
    manual = s.add_image(datetime(2026, 7, 5, 22), "/tmp/b.png", "linocut", "p", ["Robin"],
                         trigger="manual")
    assert s.get_image(plain).trigger is None       # legacy rows stay NULL
    assert s.get_image(manual).trigger == "manual"


def test_count_paid_images_ignores_manual_and_studio(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    when = datetime(2026, 7, 5, 12)
    s.add_image(when, "/tmp/a.png", "ukiyo-e", "p", ["Robin"], trigger="manual")
    s.add_image(when, "/tmp/b.png", "linocut", "p", ["Robin"], trigger="studio")
    assert s.count_paid_images_for_day(when) == 0   # user actions don't eat the budget
    s.add_image(when, "/tmp/c.png", "cyanotype", "p", ["Robin"], trigger="scheduled")
    s.add_image(when, "/tmp/d.png", "field-guide", "p", ["Robin"])          # legacy NULL
    s.add_image(when, "/tmp/e.png", "riso (fallback)", "p", ["Robin"], trigger="scheduled")
    assert s.count_paid_images_for_day(when) == 2   # scheduled + legacy; fallback free


def test_last_posted_at(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    assert s.last_posted_at() is None
    a = s.add_image(datetime(2026, 7, 5, 6), "/tmp/a.png", "ukiyo-e", "p", ["Robin"])
    s.mark_posted(a, datetime(2026, 7, 5, 6, 31))
    b = s.add_image(datetime(2026, 7, 5, 12), "/tmp/b.png", "linocut", "p", ["Robin"])
    s.mark_posted(b, datetime(2026, 7, 5, 12, 1))
    assert s.last_posted_at() == datetime(2026, 7, 5, 12, 1)


def test_last_automatic_image_at_ignores_manual_and_includes_unposted(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    assert s.last_automatic_image_at() is None
    s.add_image(datetime(2026, 7, 5, 20), "/tmp/a.png", "ukiyo-e", "p", ["Robin"],
                trigger="scheduled")
    s.add_image(datetime(2026, 7, 5, 21), "/tmp/b.png", "linocut", "p", ["Robin"],
                trigger="manual")
    assert s.last_automatic_image_at() == datetime(2026, 7, 5, 20)


def test_real_posted_on_day_excludes_fallbacks_and_unposted(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    day = "2026-07-05"
    assert s.real_posted_on_day(day) is False
    poster = s.add_image(datetime(2026, 7, 5, 6), "/tmp/a.png", "riso (fallback)", "p", ["Robin"])
    s.mark_posted(poster, datetime(2026, 7, 5, 6, 31))
    assert s.real_posted_on_day(day) is False       # a poster is not a painting
    real = s.add_image(datetime(2026, 7, 5, 12), "/tmp/b.png", "linocut", "p", ["Robin"])
    assert s.real_posted_on_day(day) is False       # generated but never posted
    s.mark_posted(real, datetime(2026, 7, 5, 12, 1))
    assert s.real_posted_on_day(day) is True


def test_timestamp_index_serves_the_live_feed_without_sorting(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    plan = " ".join(row[3] for row in s._conn.execute(
        "EXPLAIN QUERY PLAN SELECT id FROM detections WHERE confidence >= 0"
        " ORDER BY ts DESC, id DESC LIMIT 40"))
    assert "idx_det_ts" in plan
    assert "TEMP B-TREE" not in plan


def test_first_ever_on_day_counts_only_the_debut_day(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    s.add_detection(Detection(datetime(2026, 7, 5, 6), "Erithacus rubecula", "European Robin", 0.9))
    s.add_detection(Detection(datetime(2026, 7, 6, 6), "Erithacus rubecula", "European Robin", 0.9))
    s.add_detection(Detection(datetime(2026, 7, 6, 7), "Turdus merula", "Eurasian Blackbird", 0.8))
    assert s.first_ever_on_day(datetime(2026, 7, 5, 12)) == {"European Robin"}
    assert s.first_ever_on_day(datetime(2026, 7, 6, 12)) == {"Eurasian Blackbird"}
    assert s.first_ever_on_day(datetime(2026, 7, 7, 12)) == set()


def test_hour_histogram_counts_every_detection_by_hour(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    for day, hour in [(5, 5), (5, 5), (6, 5), (6, 23), (7, 0)]:
        s.add_detection(Detection(datetime(2026, 7, day, hour, 30),
                                  "Erithacus rubecula", "European Robin", 0.9))
    hours = s.hour_histogram()
    assert len(hours) == 24
    assert hours[5] == 3 and hours[23] == 1 and hours[0] == 1 and sum(hours) == 5


def test_day_probes_for_existence_and_journal_neighbours(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    for day in (3, 5, 9):
        s.add_detection(Detection(datetime(2026, 7, day, 6), "Erithacus rubecula",
                                  "European Robin", 0.9))
    assert s.has_day("2026-07-05") and not s.has_day("2026-07-04")
    assert s.day_neighbours("2026-07-05") == ("2026-07-03", "2026-07-09")
    assert s.day_neighbours("2026-07-03") == (None, "2026-07-05")
    assert s.day_neighbours("2026-07-09") == ("2026-07-05", None)


def test_listening_span_probes_the_index_for_first_and_last_day(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    assert s.listening_span() == (None, None)
    for day in (9, 3, 5):
        s.add_detection(Detection(datetime(2026, 7, day, 6), "Erithacus rubecula",
                                  "European Robin", 0.9))
    assert s.listening_span() == ("2026-07-03", "2026-07-09")


def test_day_profile_folds_a_day_into_species_quarter_hours(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    robin, wren = ("Erithacus rubecula", "European Robin"), ("Troglodytes troglodytes", "Eurasian Wren")
    s.add_detection(Detection(datetime(2026, 7, 5, 4, 2, 10), *robin, 0.7))
    s.add_detection(Detection(datetime(2026, 7, 5, 4, 14, 50), *robin, 0.9, snr_db=12))
    s.add_detection(Detection(datetime(2026, 7, 5, 4, 15), *robin, 0.8))       # next slot
    s.add_detection(Detection(datetime(2026, 7, 5, 23, 59), *wren, 0.6))
    s.add_detection(Detection(datetime(2026, 7, 6, 4, 3), *robin, 0.99))       # another day
    rows = {(r["common_name"], r["quarter"]): r for r in s.day_profile("2026-07-05")}
    assert set(rows) == {("European Robin", 16), ("European Robin", 17), ("Eurasian Wren", 95)}
    first = rows[("European Robin", 16)]
    assert (first["n"], first["best"], first["first"], first["last"]) == (
        2, 0.9, "2026-07-05T04:02:10", "2026-07-05T04:14:50")
    assert first["scientific_name"] == "Erithacus rubecula"
    assert s.day_profile("2026-07-04") == []

    through = datetime(2026, 7, 5, 4, 14, 50)
    s.record_listening(through + timedelta(seconds=5), 10)
    full, = s.day_profile("2026-07-05", through=through, min_confidence=.8)
    lean, coverage = s.listening_day_profile("2026-07-05", through, .8)
    assert full["c9"] == full["snr_n"] == 1 and full["snr_sum"] == 12
    assert lean == [{key: full[key] for key in
                     ("common_name", "scientific_name", "quarter", "n", "best", "first", "last")}]
    assert lean[0]["n"] == 1 and coverage["seconds"] == 5


def test_species_companions_respect_the_date_range(tmp_path):
    s = Store(tmp_path / "db.sqlite")
    robin, wren = ("Erithacus rubecula", "European Robin"), ("Troglodytes troglodytes", "Eurasian Wren")
    s.add_detection(Detection(datetime(2026, 7, 5, 6, 1), *robin, 0.9))
    s.add_detection(Detection(datetime(2026, 7, 5, 6, 14), *wren, 0.9))    # same 06:00 bucket
    s.add_detection(Detection(datetime(2026, 7, 6, 6, 1), *robin, 0.9))
    s.add_detection(Detection(datetime(2026, 7, 6, 6, 16), *wren, 0.9))    # next bucket: not shared
    everything = s.species_dossier("European Robin")["companions"]
    assert [(c["common_name"], c["shared_windows"]) for c in everything] == [("Eurasian Wren", 1)]
    assert s.species_dossier("European Robin", start_day="2026-07-06")["companions"] == []
