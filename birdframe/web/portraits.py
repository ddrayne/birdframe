"""Read-only portraits from the publisher's content-addressed Wikimedia cache.

No network access, database lookups, or dependencies on a public deployment.
The list API returns only the credits requested for the current view.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.responses import FileResponse
from PIL import Image

PHOTO = re.compile(r"[a-f0-9]{20}\.webp")


def _credits(folder: Path, scientific: str):
    key = hashlib.sha256(scientific.encode()).hexdigest()[:20]
    try:
        photo = json.loads((folder / f"{key}.json").read_text())["photo"]
        if not isinstance(photo, dict) or not PHOTO.fullmatch(photo.get("file", "")):
            return None
        if not (folder / photo["file"]).is_file():
            return None
        for field, hosts in (("source", {"commons.wikimedia.org"}),
                             ("licenseUrl", {"creativecommons.org", "commons.wikimedia.org"})):
            url = urlsplit(photo[field])
            if url.scheme != "https" or url.hostname not in hosts:
                return None
        if not photo["author"] or not photo["license"]:
            return None
        return {k: photo[k] for k in ("file", "author", "license", "licenseUrl", "source")}
    except (KeyError, ValueError, TypeError, OSError, AttributeError):
        return None


@lru_cache(maxsize=192)
def _thumbnail(path: Path) -> bytes:
    # Filename is a hash of the bytes. No expiry or invalidation needed.
    with Image.open(path) as image:
        image.thumbnail((240, 240), Image.Resampling.LANCZOS)
        buffer = io.BytesIO()
        image.save(buffer, "WEBP", quality=82)
        return buffer.getvalue()


def mount_portraits(app: FastAPI, folder: Path | None) -> None:
    @app.get("/api/portraits")
    def portraits(name: list[str] = Query(max_length=48)):
        if not folder:
            return {}
        return {n: credit for n in dict.fromkeys(name)
                if 0 < len(n) <= 120 and (credit := _credits(folder, n))}

    @app.get("/api/portraits/{filename}")
    def portrait(filename: str, small: bool = False):
        if not folder or not PHOTO.fullmatch(filename):
            raise HTTPException(404)
        path = folder / filename
        if path.is_symlink() or not path.is_file():
            raise HTTPException(404)
        headers = {"Cache-Control": "private, max-age=86400, immutable"}
        if small:
            try:
                return Response(_thumbnail(path), media_type="image/webp", headers=headers)
            except (OSError, ValueError):
                raise HTTPException(404) from None
        return FileResponse(path, media_type="image/webp", headers=headers)
