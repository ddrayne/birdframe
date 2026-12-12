import io
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from birdframe.rendering import AlreadyReserved, paint
from birdframe.store import Detection, Store
from birdframe.web.app import AppContext, create_app

NOW = datetime(2026, 12, 11, 10)
ROBIN = "European Robin"
SCI = "Erithacus rubecula"


def client_for(store):
    config = SimpleNamespace(min_species_confidence=.8, capture_window_minutes=20)
    return TestClient(create_app(AppContext(store, None, None, now=lambda: NOW,
                                           config=config, geo_lookup={SCI: .7})))


def test_measured_time_is_union_of_successful_audio_and_clipped_at_midnight(tmp_path):
    db = Store(tmp_path / "birds.db")
    assert db.listening_coverage("2026-12-10")["seconds"] is None
    midnight = NOW.replace(hour=0)
    for offset in (10, 15, 50, 5, 15, 40, 27):
        db.record_listening(midnight + timedelta(seconds=offset), 15)
    assert db.listening_coverage("2026-12-09")["seconds"] is None
    assert db.listening_coverage("2026-12-10")["seconds"] == 10
    assert db.listening_coverage("2026-12-11", midnight + timedelta(seconds=20))["seconds"] == 20
    assert db.listening_coverage("2026-12-11")["seconds"] == 50
    assert db.listening_coverage("2026-12-12")["seconds"] == 0
    assert db.listening_coverage("2026-12-12")["analysed_through"] is None
    result = client_for(db).get("/api/journal/2026-12-11").json()
    assert result["coverage"]["seconds"] == 50 and not result["species"]


def test_stream_cursor_survives_veto_and_hidden_pages(tmp_path):
    path = tmp_path / "birds.db"
    db = Store(path)
    db.add_detection(Detection(NOW - timedelta(days=1), SCI, ROBIN, .93))
    db.add_detection(Detection(NOW, SCI, ROBIN, .9))
    client = client_for(db)
    snap = client.get("/api/now").json()
    assert snap["listener_state"] == "unknown" and snap["listening"] is None
    assert snap["prior_heard"] == {ROBIN: "2026-12-10"} and not snap["new_today"]
    assert snap["today_species"][0]["count"] == 1 and snap["window_minutes"] == 20
    assert datetime.fromisoformat(snap["latest"]["timestamp"]).tzinfo is not None
    hidden = db.add_detection(Detection(NOW, SCI, ROBIN, .52))
    page = client.get("/api/detections", params={"display": True, "after_id": snap["raw_cursor"]}).json()
    assert page["detections"] == [] and page["next_cursor"] == hidden
    assert client.get("/api/now").json()["raw_cursor"] == hidden
    assert client.get("/api/detections", params={"after_id": snap["raw_cursor"]}).json()["detections"]
    db.delete_species(ROBIN)
    db = Store(path)
    assert db.stream_position()[0] != snap["source_epoch"]
    assert db.stream_position()[1] == hidden
    assert db.add_detection(Detection(NOW, SCI, ROBIN, .99)) > hidden
    visible = client_for(db).get(f"/api/detections?display=true&after_id={hidden}").json()
    assert datetime.fromisoformat(visible["detections"][0]["ts"]).utcoffset() is not None


def test_daily_evidence_is_dated_and_atlas_preserves_holes(tmp_path):
    db = Store(tmp_path / "birds.db")
    clip = tmp_path / "bird.ogg"
    clip.touch()
    day = NOW.date().isoformat()
    for q in (31, 32):
        for n in range(4):
            db.add_detection(Detection(NOW.replace(hour=q//4, minute=q%4*15+n), SCI, ROBIN, .96))
    db.add_detection(Detection(NOW, SCI, ROBIN, .6))
    db.add_detection(Detection(NOW + timedelta(minutes=1), SCI, ROBIN, .99))
    db.upsert_clip(day, ROBIN, SCI, .96, str(clip), NOW.replace(hour=8))
    artwork = tmp_path / "edition.png"
    artwork.touch()
    db.add_image(NOW, str(artwork), "Woodblock", "private", [ROBIN],
                 art_profile={"cast": [ROBIN, "Unavailable"]})
    client = client_for(db)
    entry = client.get("/api/journal/" + day).json()
    assert entry["first_voice"]["common_name"] == ROBIN
    bird, = entry["species"]
    assert bird["tier"] == "confirmed" and bird["count"] == sum(bird["quarters"]) == 8
    assert client.get("/api/today").json()["species"][0]["count"] == 8
    snapshot = client.get("/api/now").json()
    assert snapshot["today_species"][0]["count"] == 8
    assert snapshot["latest"]["at"] == "08:03:00"
    assert bird["quarters"][31:33] == [4, 4] and len(bird["quarters"]) == 96
    assert bird["clip_url"] == "/api/clip/2026-12-11/European%20Robin" and bird["clip_at"] == "08:00"
    assert entry["images"][0]["cast"] == [ROBIN]
    assert str(tmp_path) not in str(entry) and "private" not in str(entry)
    atlas = client.get("/api/atlas?days=3").json()["days"]
    assert [d["day"] for d in atlas] == ["2026-12-09", "2026-12-10", day]
    assert not atlas[0]["species"] and atlas[0]["coverage"]["seconds"] is None
    assert atlas[-1]["species"][0]["quarters"] == bird["quarters"]
    assert "clip_url" not in str(atlas)
    assert client.get("/api/atlas?days=500").status_code == 422
    assert client.get("/api/journal/invalid").status_code == 400


def test_archive_receipts_resist_late_poll(tmp_path):
    db = Store(tmp_path / "birds.db")
    image_id = db.add_image(NOW, "img", "style", "prompt", [ROBIN])
    db.update_delivery(image_id, NOW, "1", "a", "queued", False)
    db.update_delivery(image_id, NOW + timedelta(seconds=1), "2", "b", "completed", True)
    db.update_delivery(image_id, NOW, "1", "a", "failed", False)
    assert db.delivery(image_id)["state"] == "completed" and db.delivery(image_id)["simulated"] is True


def test_render_budget_is_durable_even_when_network_outcome_unknown(tmp_path):
    path = tmp_path / "birds.db"
    store = Store(path)

    def fail(prompt):
        raise TimeoutError("not for logs")

    client = SimpleNamespace(provider="openai", model="fixture", generate=fail)
    with pytest.raises(TimeoutError):
        paint(store, client, "private", NOW, "scheduled", slot_time="10:00", limit=1)
    assert store.last_render()["state"] == "unknown"
    assert "private" not in str(store.last_render())
    store = Store(path)
    with pytest.raises(AlreadyReserved):
        paint(store, client, "private", NOW, "scheduled", slot_time="10:00")
    with pytest.raises(RuntimeError, match="budget"):
        paint(store, client, "private", NOW, "live", limit=1)


def test_render_quota_pauses_automatic_spend_and_manual_success_allows_recovery(tmp_path):
    store = Store(tmp_path / "birds.db")

    class Quota(Exception):
        code = "insufficient_quota"

    def fail(prompt):
        raise Quota()

    client = SimpleNamespace(provider="openai", model="fixture", generate=fail)
    with pytest.raises(Quota):
        paint(store, client, "bird", NOW, "live")
    assert store.last_render()["state"] == "quota"
    with pytest.raises(RuntimeError, match="cooldown"):
        paint(store, client, "bird", NOW, "scheduled", slot_time="11:00")
    buf = io.BytesIO()
    Image.new("RGB", (80, 100)).save(buf, "PNG")
    client.generate = lambda prompt: buf.getvalue()
    _, info = paint(store, client, "bird", NOW, "manual")
    assert info["width"] == 80 and info["height"] == 100
    assert store.last_render()["receipt"] == info
    paint(store, client, "bird", NOW, "scheduled", slot_time="11:00", limit=1)


def test_local_listening_coverage_uses_real_elapsed_time_across_clock_changes(tmp_path):
    import os
    import time
    if not hasattr(time, "tzset"):
        pytest.skip("requires local timezone support")
    old_zone = os.environ.get("TZ")
    try:
        os.environ["TZ"] = "Europe/London"
        time.tzset()
        db = Store(tmp_path / "birds.db")
        for day, hours in (("2026-03-29", 23), ("2026-10-25", 25)):
            midnight = datetime.fromisoformat(day) + timedelta(days=1)
            db.record_listening(midnight, hours * 3600)
            reading = db.listening_coverage(day)
            assert reading["seconds"] == reading["elapsed_seconds"] == hours * 3600
    finally:
        if old_zone is None:
            del os.environ["TZ"]
        else:
            os.environ["TZ"] = old_zone
        time.tzset()


def test_after_midnight_feed_and_window_clip_keep_original_recording_date(tmp_path):
    db = Store(tmp_path / "birds.db")
    before = datetime(2026, 12, 10, 23, 59)
    after = before + timedelta(minutes=2)
    db.add_detection(Detection(before, SCI, ROBIN, .95))
    path = tmp_path / "recording.ogg"
    path.touch()
    db.upsert_clip("2026-12-10", ROBIN, SCI, .95, str(path), before)
    ctx = AppContext(db, None, None, now=lambda: after, geo_lookup={SCI: .7})
    client = TestClient(create_app(ctx))
    snap = client.get("/api/now").json()
    assert snap["today_species"] == [] and snap["new_today"] == []
    assert snap["latest"]["clip_url"] == snap["window_species"][0]["clip_url"]
    assert snap["latest"]["clip_url"].startswith("/api/clip/2026-12-10/")
    assert client.get("/api/narration").json()["narration"].startswith("No well-supported")
