"""Record image requests locally without retaining credentials or response bodies."""
from __future__ import annotations

import hashlib
import io
import time

from PIL import Image

from birdframe.image_client import _usage


class AlreadyReserved(RuntimeError):
    """An automatic slot has already had a turn, including before a restart."""


def paint(store, client, prompt, created_at, trigger, *, slot_time="", limit=None):
    def text(field, default=""):
        value = getattr(client, field, None)
        return value if isinstance(value, str) else default

    provider = text("provider", "other")
    model = text("model", "unknown")
    digest = hashlib.sha256(prompt.encode()).hexdigest()
    slot = (f"{created_at.date()}T{slot_time}"
            if trigger == "scheduled" and slot_time else None)
    attempt = store.begin_render(created_at, provider, model, trigger, slot, digest, limit)
    if attempt is None:
        raise AlreadyReserved()
    if not attempt:
        raise RuntimeError("automatic budget or provider cooldown active")
    receipt = {"attempt_id": attempt, "provider": provider, "model": model,
               "quality": text("quality") or text("image_size"),
               "requested_size": text("size") or text("ASPECT_RATIO"),
               "prompt_hash": digest}
    token = _usage.set(receipt)
    started = time.monotonic()
    state = "unknown"
    try:
        data = client.generate(prompt)
        with Image.open(io.BytesIO(data)) as im:
            receipt["width"], receipt["height"] = im.size
            im.verify()
        state = "received"
        return data, receipt
    except Exception as exc:
        if getattr(exc, "code", None) in ("insufficient_quota", "billing_hard_limit_reached", "quota_exceeded"):
            state = "quota"
        elif getattr(exc, "status_code", None) in (400, 401, 403, 404, 422, 429):
            state = "rejected"
        raise
    finally:
        _usage.reset(token)
        receipt["elapsed_ms"] = round((time.monotonic() - started) * 1000)
        store.finish_render(attempt, state, receipt)
