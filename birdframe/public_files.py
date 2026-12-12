"""Ownership and deploy boundaries for a static Birdframe export."""
from __future__ import annotations

import json
from pathlib import Path
import re

MANIFEST = ".birdframe-owned.json"
FOLDERS = {"assets", "images", "art", "daily", "audio", "recordings", "birds"}
SHELL = {"index.html", "version.json", "species.csv", "_headers", "og.jpg",
         "freshness.json", "assets/freshness.js", "assets/site.js", "assets/site.css",
         "assets/atlas.js", "assets/listening.js", "assets/chorus-core.js"}


def _legacy(root: Path) -> set[str]:
    """Migrate from the linked inventory of the previous export format."""
    page = (root / "index.html").read_text()
    block = re.search(r'<script id="journal-data" type="application/json">(.*?)</script>', page, re.S)
    if not block:
        raise ValueError("Choose a dedicated Birdframe export directory")
    data = json.loads(block[1])
    inventory = set()
    for image in data["paintings"]:
        inventory.update(image["images"].values())
        inventory.add(f"art/{image['id']}.json")
    for day in data["dayVersions"]:
        inventory.add(f"daily/{day}.json")
    for bird in data["species"]:
        if photo := bird.get("photo"):
            inventory.add(photo["url"])
        if clip := bird.get("clip"):
            inventory.add(clip["url"])
        if bird.get("recordings"):
            name = bird["recordings"].split("?", 1)[0]
            if not re.fullmatch(r"recordings/[A-Za-z0-9_-]+\.json", name):
                raise ValueError("Invalid public recordings index name")
            inventory.add(name)
            if (root / name).is_file():
                for clip in json.loads((root / name).read_text()):
                    inventory.add(clip["url"])
    return inventory


def _files(root: Path, *, strict=False):
    # Inspect both directory and file entries. A symlinked target can also
    # compromise a temporary write or disguise a private source on upload.
    if not root.exists():
        return
    for entry in root.iterdir():
        if entry.is_symlink():
            raise ValueError("Public export cannot contain symlinks")
        if entry.is_dir() and entry.name in FOLDERS:
            for child in entry.iterdir():
                if child.is_symlink() or not child.is_file():
                    raise ValueError("Unexpected nested path in public export")
                yield f"{entry.name}/{child.name}"
        elif entry.is_file():
            yield entry.name
        elif strict or entry.name in SHELL:
            raise ValueError("Unexpected directory in public export")


def owned_files(root: Path) -> set[str]:
    files = set(_files(root))
    if MANIFEST in files:
        entries = json.loads((root / MANIFEST).read_text())
        if not isinstance(entries, list) or not all(isinstance(e, str) for e in entries):
            raise ValueError("Malformed Birdframe export inventory")
        return set(entries)
    if "index.html" in files:
        return _legacy(root)
    if files & SHELL:
        raise ValueError("Choose a dedicated Birdframe export directory")
    return set()


def verify_upload(root: Path) -> None:
    """Directory uploaders send every file, including unlinked files."""
    files = set(_files(root, strict=True))
    expected = set(json.loads((root / MANIFEST).read_text()))
    if files - expected - SHELL - {MANIFEST} or expected - files:
        raise ValueError("Public export has unexpected or missing files. Upload stopped.")
