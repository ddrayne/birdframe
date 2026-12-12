from datetime import datetime, timedelta
from types import SimpleNamespace

from fastapi.testclient import TestClient

from birdframe.store import Store
from birdframe.web.app import AppContext, create_app


def test_archive_pages_by_id_while_default_history_keeps_timestamp_order(tmp_path):
    store = Store(tmp_path / "archive.sqlite")
    now = datetime(2026, 12, 12, 18)
    for offset in range(200):
        # Ties and timestamps in reverse ID order exercise the two distinct
        # orderings and ensure the archive cursor does not skip ties.
        when = now - timedelta(days=offset // 2)
        store.add_image(when, "print.png", "linocut", "Prompt", ["European Robin"])
    store.mark_posted(182, now)
    store.mark_posted(21, now - timedelta(days=1))
    client = TestClient(create_app(AppContext(store, None, None,
                                              config=SimpleNamespace(frame_url="test"))))

    legacy = client.get("/api/history").json()
    assert legacy.keys() == {"frame_enabled", "images"}
    assert len(legacy["images"]) == 100
    assert [row["generated_at"] for row in legacy["images"]] == sorted(
        (row["generated_at"] for row in legacy["images"]), reverse=True
    )

    page = client.get("/api/history", params={"before": 0}).json()
    assert [row["id"] for row in page["images"]] == list(range(200, 100, -1))
    assert [row["id"] for row in page["images"] if row["last_sent"]] == [182]
    assert page["frame_enabled"]
    assert page["next_before"] == 101

    # Arrivals between requests belong to later first pages.
    store.add_image(now, "new.png", "linocut", "Prompt", [])
    page = client.get("/api/history", params={"before": page["next_before"]}).json()
    assert [row["id"] for row in page["images"]] == list(range(100, 0, -1))
    assert all(not row["last_sent"] for row in page["images"])
    assert page["next_before"] is None

    empty = client.get("/api/history", params={"before": 1}).json()
    assert empty["images"] == []
    assert empty["next_before"] is None
    assert client.get("/api/history", params={"before": -1}).status_code == 422
    assert client.get("/api/history", params={"before": 2**63}).status_code == 422
