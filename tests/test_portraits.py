import hashlib
import io
import json

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

from birdframe.web.portraits import mount_portraits


def _client(folder):
    app = FastAPI()
    mount_portraits(app, folder)
    return TestClient(app)


def test_optional_cache():
    client = _client(None)
    assert client.get("/api/portraits?name=Robin").json() == {}
    assert client.get("/api/portraits/no.webp").status_code == 404


def test_only_credited_cache_entries_and_local_thumbnails(tmp_path):
    name = "Erithacus rubecula"
    key = hashlib.sha256(name.encode()).hexdigest()[:20]
    record = tmp_path / f"{key}.json"
    filename = "a" * 20 + ".webp"
    client = _client(tmp_path)
    meta = {"file": filename, "author": "Example", "license": "CC BY 4.0",
            "source": "https://commons.wikimedia.org/wiki/File:Robin",
            "licenseUrl": "https://creativecommons.org/licenses/by/4.0/"}
    record.write_text(json.dumps({"photo": meta}))
    url = "/api/portraits"
    params = {"name": [name, "Other"]}
    assert client.get(url, params=params).json() == {}
    Image.new("RGB", (500, 400)).save(tmp_path / filename)
    assert client.get(url, params=params).json() == {name: meta}
    assert client.get(url, params={"name": [name] * 49}).status_code == 422
    photo = client.get(f"{url}/{filename}?small=true")
    assert Image.open(io.BytesIO(photo.content)).size == (240, 192)
    assert client.get(f"{url}/{filename}").content == (tmp_path / filename).read_bytes()
    assert client.get(f"{url}/{key}.json").status_code == 404
    for bad in [dict(meta, file="../bogus.webp"), dict(meta, source="javascript:alert()"),
                dict(meta, author=""), {}]:
        record.write_text(json.dumps({"photo": bad}))
        assert client.get(url, params=params).json() == {}
