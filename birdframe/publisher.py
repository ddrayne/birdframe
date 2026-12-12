"""Publish the day's picture to the shared Inky Frame. Never fight the frame."""
from __future__ import annotations

import logging
import time
import uuid
from dataclasses import dataclass
from typing import Callable

import httpx

log = logging.getLogger("birdframe")


@dataclass
class PublishResult:
    status: str  # posted | held | unreachable | disabled | failed | skipped | superseded
    detail: str = ""
    job_id: str | None = None
    item_id: str | None = None
    state: str | None = None
    simulated: bool | None = None


def _default_post(url, files, data, timeout, headers=None):
    # Fail fast if the frame can't be reached (unreachable/mDNS), but allow a
    # long read — the Pi can take ~30s to answer while refreshing the e-ink.
    t = httpx.Timeout(connect=6.0, read=timeout, write=timeout, pool=timeout)
    return httpx.post(url, files=files, data=data, headers=headers, timeout=t)


class Publisher:
    def __init__(self, frame_url: str, hold_minutes: int, saturation: float,
                 http_post: Callable = _default_post, max_retries: int = 3,
                 backoff: float = 5.0, timeout: float = 60.0,
                 http_get: Callable = httpx.get):
        self.frame_url = frame_url.rstrip("/")
        self.hold_minutes = hold_minutes
        self.saturation = saturation
        self.http_post = http_post
        self.max_retries = max_retries
        self.backoff = backoff
        self.timeout = timeout
        self.http_get = http_get

    @property
    def enabled(self) -> bool:
        return bool(self.frame_url)

    def publish(self, png_bytes: bytes, force: bool = False) -> PublishResult:
        if not self.enabled:
            # No frame configured: paintings are archived (and published to the
            # public site, if set up) but never sent anywhere.
            return PublishResult("disabled", "no frame is configured")
        url = f"{self.frame_url}/display"
        data = {"source": "birdframe", "hold_minutes": self.hold_minutes,
                "saturation": self.saturation}
        if not force:
            data["replace_pending"] = "0"
        if force:
            # Explicit user action → override any hold another source placed.
            data["force"] = "1"
        # Every attempt of this publish carries the same key, so when the frame
        # accepted an upload but the reply was lost, the retry is recognised
        # (the frame's /display honours Idempotency-Key) instead of queueing
        # and redrawing the same picture twice.
        headers = {"Idempotency-Key": f"birdframe-{uuid.uuid4().hex}"}
        last = ""
        for attempt in range(self.max_retries):
            try:
                files = {"file": ("birdframe.png", png_bytes, "image/png")}
                resp = self.http_post(url, files, data, self.timeout, headers)
                if resp.status_code in (200, 202):
                    try:
                        body = resp.json()
                    except (AttributeError, ValueError, TypeError):
                        body = {}
                    if not isinstance(body, dict):
                        body = {}
                    state = body.get("status") if isinstance(body.get("status"), str) else None
                    job_id = body.get("job_id") if isinstance(body.get("job_id"), str) else None
                    item_id = body.get("item_id") if isinstance(body.get("item_id"), str) else None
                    simulated = body.get("simulated") if isinstance(body.get("simulated"), bool) else None
                    if state in {"failed", "skipped", "superseded"}:
                        return PublishResult(state, "frame job " + state, job_id, item_id, state, simulated)
                    return PublishResult("posted", job_id=job_id, item_id=item_id,
                                         state=state, simulated=simulated)
                if resp.status_code == 409:
                    # Someone else is holding the frame — leave it be.
                    return PublishResult("held", "frame held by another source")
                last = f"HTTP {resp.status_code}"
            except Exception as exc:
                last = f"{type(exc).__name__}: {exc}"
            if attempt < self.max_retries - 1:
                time.sleep(self.backoff * (attempt + 1))
        # Surface the failure — silent frame failures were undiagnosable before.
        log.warning("Could not reach the frame at %s after %d tries: %s",
                    url, self.max_retries, last)
        return PublishResult("unreachable", last)

    def get_job(self, job_id: str) -> dict | None:
        """Read a receipt; missing or malformed replies never imply completion."""
        if not self.enabled or not job_id or not all(c.isalnum() or c in "-_" for c in job_id):
            return None
        try:
            response = self.http_get(f"{self.frame_url}/api/v2/jobs/{job_id}", timeout=6.0)
            if response.status_code != 200:
                return None
            body = response.json()
            if not isinstance(body, dict) or not isinstance(body.get("job"), dict):
                return None
            job = body["job"]
            if job.get("id") != job_id or body.get("status") != job.get("state"):
                return None
            return body
        except Exception:
            return None
