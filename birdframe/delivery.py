"""Record frame receipts and follow accepted jobs without resubmitting them."""
from __future__ import annotations

import logging
import threading
import time

log = logging.getLogger("birdframe")
_TERMINAL = {"completed", "failed", "skipped", "superseded"}
_POLL_ATTEMPTS = 24
_POLL_INTERVAL = 5.0


def _follow(store, publisher, image_id, when, job_id, item_id, simulated,
            *, attempts=_POLL_ATTEMPTS, interval=_POLL_INTERVAL, sleep=time.sleep):
    for _ in range(attempts):
        sleep(interval)
        try:
            receipt = publisher.get_job(job_id)
            if not isinstance(receipt, dict):
                continue
            job = receipt.get("job")
            if not isinstance(job, dict) or job.get("id") != job_id:
                continue
            state = job.get("state")
            receipt_item = job.get("item_id")
            if state not in {"queued", "displaying", *_TERMINAL}:
                continue
            if item_id and receipt_item != item_id:
                continue
            if receipt.get("status") != state:
                continue
            current_item = receipt_item if isinstance(receipt_item, str) else item_id
            current_simulated = receipt.get("simulated")
            if isinstance(current_simulated, bool):
                simulated = current_simulated
            store.update_delivery(image_id, when, job_id, current_item, state, simulated)
            if state in _TERMINAL:
                return
        except Exception:
            log.exception("Could not update frame delivery receipt")


def record_delivery(store, publisher, image_id, when, result):
    """Persist the outcome and monitor accepted jobs for a bounded time.

    Legacy publishers and test doubles may lack receipts; their acceptance is
    still recorded, but is not evidence of physical completion.
    """
    status = getattr(result, "status", "unreachable")
    job_id = getattr(result, "job_id", None)
    item_id = getattr(result, "item_id", None)
    state = getattr(result, "state", None) or status
    simulated = getattr(result, "simulated", None)
    update = getattr(store, "update_delivery", None)
    if callable(update):
        update(image_id, when, job_id, item_id, state, simulated)
    if status == "posted":
        store.mark_posted(image_id, when)
        if job_id and callable(update) and callable(getattr(publisher, "get_job", None)):
            thread = threading.Thread(
                target=_follow, args=(store, publisher, image_id, when, job_id, item_id, simulated),
                name="birdframe-delivery", daemon=True,
            )
            thread.start()
