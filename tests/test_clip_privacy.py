from datetime import datetime
import json
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from birdframe import app
from birdframe.public_site import build_site
from birdframe.store import Detection, Store


def make_archive(tmp_path):
    store = Store(tmp_path / 'birdframe.sqlite')
    day = datetime(2026, 7, 5, 6)
    for minute in range(3):
        store.add_detection(Detection(day.replace(minute=minute), 'Erithacus rubecula', 'European Robin', .9))
    clip = tmp_path / 'private.ogg'
    sf.write(clip, np.zeros(8000), 8000, format='OGG', subtype='VORBIS')
    store.upsert_clip('2026-07-05', 'European Robin', 'Erithacus rubecula', .9, str(clip), day)
    return store, clip


def site_data(folder):
    page = (folder / 'index.html').read_text()
    return json.loads(page.split('type="application/json">', 1)[1].split('</script>', 1)[0])


def test_withhold_release_and_replacement_preserve_private_source_and_fingerprint(tmp_path):
    store, clip = make_archive(tmp_path)
    out = tmp_path / 'site'
    def build():
        return build_site(store, [], out, geo_lookup={'Erithacus rubecula': .9}, public_audio=True)
    before = build()
    data = site_data(out)
    assert data['recordingCount'] == 1
    public_clip = out / data['species'][0]['clip']['url']
    assert public_clip.exists()
    store.set_clip_private('2026-07-05', 'European Robin', True)
    hidden = build()
    assert hidden['fingerprint'] != before['fingerprint']
    assert site_data(out)['recordingCount'] == 0
    assert not public_clip.exists()
    assert store.clip_path('2026-07-05', 'European Robin') == str(clip)
    assert clip.exists()
    store.upsert_clip('2026-07-05', 'European Robin', 'Erithacus rubecula', .99, str(clip), datetime(2026, 7, 5, 7))
    assert build()['fingerprint'] == hidden['fingerprint']
    assert site_data(out)['recordingCount'] == 0
    store.set_clip_private('2026-07-05', 'European Robin', False)
    assert build()['fingerprint'] != hidden['fingerprint']
    assert site_data(out)['recordingCount'] == 1


def test_cli_validates_lists_and_releases_without_removing_clip(tmp_path, monkeypatch, capsys):
    store, clip = make_archive(tmp_path)
    monkeypatch.setattr(app, 'DATA_DIR', tmp_path)
    assert app._clip_private(['2026-02-30', 'European Robin']) == 1
    assert app._clip_private(['2026-07-05', 'Made Up Bird']) == 1
    assert app._clip_private(['2026-07-06', 'European Robin']) == 1
    assert app._clip_private(['2026-07-05', 'European Robin']) == 0
    assert app._clip_private(['--list']) == 0
    assert '2026-07-05  European Robin' in capsys.readouterr().out
    assert app._clip_private(['--release', '2026-07-05', 'European Robin']) == 0
    assert app._clip_private(['--release', '2026-07-05', 'European Robin']) == 1
    assert app._clip_private(['--list', 'extra']) == 2
    assert store.clip_path('2026-07-05', 'European Robin') == str(clip)
    assert clip.exists()


def test_export_aborts_when_exclusion_query_fails(tmp_path, monkeypatch):
    store, _ = make_archive(tmp_path)
    out = tmp_path / 'site'
    def fail():
        raise RuntimeError('unavailable privacy policy')
    monkeypatch.setattr(store, 'private_clips', fail)
    with pytest.raises(RuntimeError, match='privacy policy'):
        build_site(store, [], out, geo_lookup={'Erithacus rubecula': .9}, public_audio=True)
    assert not (out / 'index.html').exists()
    assert not list(out.glob('audio/*.ogg'))


def test_withheld_audio_cannot_be_published_as_another_species_clip(tmp_path):
    store, clip = make_archive(tmp_path)
    when = datetime(2026, 7, 5, 6)
    store.add_detection(Detection(when, 'Turdus merula', 'Common Blackbird', .9))
    store.upsert_clip('2026-07-05', 'Common Blackbird', 'Turdus merula', .9, str(clip), when)
    store.set_clip_private('2026-07-05', 'European Robin', True)
    out = tmp_path / 'site'
    build_site(store, [], out, geo_lookup={'Erithacus rubecula': .9, 'Turdus merula': .9}, public_audio=True)
    assert site_data(out)['recordingCount'] == 0
    assert not list((out / 'audio').glob('*.ogg'))
