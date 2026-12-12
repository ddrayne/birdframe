from datetime import datetime
from types import SimpleNamespace

from birdframe.delivery import _follow, record_delivery
from birdframe.publisher import PublishResult


class Store:
    def __init__(self):
        self.updates = []
        self.posts = []
    def update_delivery(self, *args):
        self.updates.append(args)
    def mark_posted(self, *args):
        self.posts.append(args)


def test_records_only_accepted_as_posted_with_legacy_fakes():
    when = datetime(2026, 7, 5, 12)
    store = Store()
    for state in ("held", "unreachable", "disabled", "failed", "skipped", "superseded"):
        record_delivery(store, object(), "image", when, PublishResult(state))
    assert not store.posts
    record_delivery(store, object(), "image", when, SimpleNamespace(status="posted"))
    assert store.posts == [("image", when)]
    assert store.updates[-1] == ("image", when, None, None, "posted", None)


def test_poll_is_bounded_and_updates_only_matching_receipts():
    when = datetime(2026, 7, 5, 12)
    store = Store()
    replies = iter([
        None,
        {"status": "completed", "simulated": False, "job": {"id": "other", "state": "completed", "item_id": "item"}},
        {"status": "completed", "simulated": False, "job": {"id": "job", "state": "completed", "item_id": "wrong"}},
        {"status": "displaying", "simulated": True, "job": {"id": "job", "state": "displaying", "item_id": "item"}},
        {"status": "completed", "simulated": True, "job": {"id": "job", "state": "completed", "item_id": "item"}},
    ])
    publisher = SimpleNamespace(get_job=lambda job_id: next(replies))
    _follow(store, publisher, "image", when, "job", "item", None,
            attempts=5, interval=0, sleep=lambda _: None)
    assert [row[4] for row in store.updates] == ["displaying", "completed"]
    assert all(row[1] == when and row[5] is True for row in store.updates)
    assert not store.posts


def test_follow_stops_after_limit_on_missing_receipt():
    calls = []
    publisher = SimpleNamespace(get_job=lambda job_id: calls.append(job_id))
    _follow(Store(), publisher, "image", datetime(2026, 7, 5), "job", "item", None,
            attempts=3, interval=0, sleep=lambda _: None)
    assert calls == ["job"] * 3


def test_accepted_job_starts_daemon_monitor(monkeypatch):
    started = []
    class FakeThread:
        def __init__(self, **kwargs):
            self.kwargs = kwargs
        def start(self):
            started.append(self.kwargs)
    monkeypatch.setattr("birdframe.delivery.threading.Thread", FakeThread)
    store = Store()
    when = datetime(2026, 7, 5)
    publisher = SimpleNamespace(get_job=lambda _: None)
    record_delivery(store, publisher, "image", when,
                    PublishResult("posted", job_id="job", item_id="item", state="queued"))
    assert store.updates == [("image", when, "job", "item", "queued", None)]
    assert store.posts == [("image", when)]
    assert len(started) == 1 and started[0]["daemon"] is True
    assert started[0]["args"] == (store, publisher, "image", when, "job", "item", None)
