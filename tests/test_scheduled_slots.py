from datetime import datetime
from types import SimpleNamespace

import pytest

from birdframe.runtime import Runtime
from birdframe.store import Store


WHEN = datetime(2026, 7, 5, 21, 5)
SLOT = ('21:00', 'evening')


def runtime(store, artist, publisher=None):
    rt = Runtime(None, store, None, artist, publisher, now=lambda: WHEN)
    rt.config = SimpleNamespace(post_mode='daily', post_times='21:00 evening', post_time='21:00',
                                live_min_gap_minutes=120, live_window_start='08:00',
                                live_window_end='22:00', backup_keep_days=0)
    return rt


class Artist:
    def __init__(self, result=None, fail=False):
        self.result, self.fail, self.calls = result, fail, 0
    def generate(self, *args, **kwargs):
        self.calls += 1
        if self.fail:
            raise RuntimeError('synthetic failure')
        return self.result


def state(store):
    return store._conn.execute('SELECT state FROM scheduled_slots').fetchone()[0]


def test_empty_slot_survives_restart_and_later_slot_still_runs(tmp_path):
    store = Store(tmp_path / 'db.sqlite')
    first = Artist()
    runtime(store, first).tick(WHEN)
    assert first.calls == 1 and state(store) == 'nothing to post'
    second = Artist()
    restarted = runtime(store, second)
    restarted.tick(WHEN.replace(minute=30))
    assert second.calls == 0
    restarted.config.post_times = '21:00 evening, 22:00 late'
    restarted.tick(WHEN.replace(hour=22, minute=0))
    assert second.calls == 1


def test_failed_and_interrupted_reservations_are_not_replayed(tmp_path):
    store = Store(tmp_path / 'db.sqlite')
    with pytest.raises(RuntimeError):
        runtime(store, Artist(fail=True)).tick(WHEN)
    assert state(store) == 'error'
    after = Artist()
    runtime(store, after).tick(WHEN.replace(minute=30))
    assert after.calls == 0
    tomorrow = WHEN.replace(day=6)
    assert store.reserve_scheduled_slot(tomorrow, '21:00')
    assert not store.reserve_scheduled_slot(tomorrow, '21:00')
    after = Artist()
    runtime(store, after).tick(tomorrow.replace(minute=30))
    assert after.calls == 0


@pytest.mark.parametrize('outcome', ['unchanged', 'kept painting', 'held'])
def test_other_terminal_outcomes_are_recorded(tmp_path, outcome):
    store = Store(tmp_path / 'db.sqlite')
    picture = tmp_path / 'picture.png'
    picture.write_bytes(b'picture')
    real = store.add_image(WHEN, str(picture), 'linocut', 'prompt', ['Robin'])
    if outcome == 'unchanged':
        store.mark_posted(real, WHEN)
        rec = store.get_image(real)
    elif outcome == 'kept painting':
        store.mark_posted(real, WHEN)
        poster = store.add_image(WHEN, str(picture), 'poster (fallback)', 'prompt', ['Robin'])
        rec = store.get_image(poster)
    else:
        rec = store.get_image(real)
    pub = SimpleNamespace(publish=lambda *a, **kw: SimpleNamespace(status='held', detail=''))
    result = runtime(store, Artist(rec), pub).scheduled_post(WHEN, 'daily', SLOT)
    assert result == outcome and state(store) == outcome
    assert runtime(store, Artist()).scheduled_post(WHEN, 'daily', SLOT) == 'already handled'


def test_live_posts_do_not_create_daily_reservations(tmp_path):
    store = Store(tmp_path / 'db.sqlite')
    assert runtime(store, Artist()).scheduled_post(WHEN, 'live', None) == 'nothing to post'
    assert store._conn.execute('SELECT count(*) FROM scheduled_slots').fetchone()[0] == 0


def test_reservation_is_unique_across_store_connections(tmp_path):
    first = Store(tmp_path / 'db.sqlite')
    second = Store(tmp_path / 'db.sqlite')
    assert first.reserve_scheduled_slot(WHEN, '21:00')
    assert not second.reserve_scheduled_slot(WHEN, '21:00')
    assert second.reserve_scheduled_slot(WHEN, '22:00')
