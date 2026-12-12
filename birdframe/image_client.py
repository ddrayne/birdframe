"""Concrete image backends: OpenAI gpt-image family and Google Gemini image
models. Keys come from the Keychain.

Run generation off any request/UI thread.
"""
from __future__ import annotations

import base64
import time
from contextvars import ContextVar
from email.utils import parsedate_to_datetime
from itertools import count

import httpx

from birdframe.config import DEFAULT_OPENAI_MODEL

# Scoped to one generation, even when the Studio and scheduler share a client.
_usage = ContextVar("image_usage", default=None)


def _record_usage(response):
    facts = _usage.get()
    if facts is None:
        return
    for key, attr in (("response_model", "model"), ("response_model", "model_version"),
                      ("request_id", "_request_id"), ("request_id", "response_id")):
        value = getattr(response, attr, None)
        if isinstance(value, str):
            facts[key] = value[:128]
    for usage in (getattr(response, "usage", None), getattr(response, "usage_metadata", None)):
        for key in ("input_tokens", "output_tokens", "total_tokens", "prompt_token_count",
                    "candidates_token_count", "thoughts_token_count", "total_token_count"):
            count = getattr(usage, key, None)
            if isinstance(count, int):
                facts[key] = count


class NoImageError(RuntimeError):
    """The API returned 200 but no usable image — a bug or blocked prompt, not
    a transient failure; retrying would only burn paid generations."""


def _decode_image(encoded) -> bytes:
    try:
        return base64.b64decode(encoded, validate=True)
    except (ValueError, TypeError):
        raise NoImageError("invalid base64 image data") from None


def _retry_delay(exc: Exception, fallback: float) -> float | None:
    """Only replay clear transient failures. A read timeout may mean we paid."""
    code = getattr(exc, "code", None)
    # OpenAI has a numeric status_code and a symbolic code. Gemini uses code
    # for the HTTP status itself.
    status = getattr(exc, "status_code", None)
    if status is None and isinstance(code, int):
        status = code
    if status is None:
        # OpenAI wraps httpx errors. Retry only failures before transmission.
        before_send = (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout)
        if isinstance(exc.__cause__ or exc, before_send):
            return fallback
        return None
    # Gateway failures (502/504) can hide a successful upstream render.
    if status not in (429, 500, 503):
        return None
    exhausted = ("insufficient_quota", "billing_hard_limit_reached", "quota_exceeded")
    if code in exhausted or getattr(exc, "type", None) in exhausted:
        return None

    headers = getattr(getattr(exc, "response", None), "headers", {}) or {}
    after = headers.get("retry-after")
    if not after:
        return fallback
    try:
        delay = float(after)
    except ValueError:
        try:
            delay = parsedate_to_datetime(after).timestamp() - time.time()
        except (TypeError, ValueError, OverflowError):
            return fallback
    # Defer to the next scheduled opportunity if the server asks for a long
    # wait. Never shorten a long cooldown just to retry within this job.
    if delay > 60:
        return None
    return delay if delay > 0 else fallback


def _generate_with_retries(request, max_retries: int, backoff: float, **kwargs):
    # Historically max_retries counts total attempts, including the first.
    for attempt in count(1):
        try:
            return request(**kwargs)
        except Exception as exc:
            if attempt >= max_retries:
                raise
            delay = _retry_delay(exc, backoff * attempt)
            if delay is None:
                raise
            time.sleep(delay)


class OpenAIImageClient:
    provider = "openai"
    # gpt-image-1.x only offers fixed sizes; this 2:3 portrait is letterboxed
    # into the frame's 4:5 art area downstream.
    SIZE = "1024x1536"
    # gpt-image-2 and later take any WIDTHxHEIGHT divisible by 16: ask for the
    # frame's own 1200x1500 art area (4px of height is trimmed when composing).
    NATIVE_SIZE = "1200x1504"
    EXTRA_QUALITIES = ("xhigh", "max")
    EXTRA_QUALITY_MODELS = ("gpt-image-2.5", "gpt-image-2.6-sunburst", "gpt-image-2.6-flare")

    def __init__(self, api_key: str, model: str = DEFAULT_OPENAI_MODEL,
                 quality: str = "high", sdk=None, max_retries: int = 3,
                 backoff: float = 2.0, timeout: float = 300.0):
        self.model = model
        if quality in self.EXTRA_QUALITIES and not model.startswith(self.EXTRA_QUALITY_MODELS):
            quality = "high"   # the best this model accepts, rather than a 400
        self.quality = quality
        self.size = self.NATIVE_SIZE if model.startswith("gpt-image-2") else self.SIZE
        self.max_retries = max_retries
        self.backoff = backoff
        if sdk is not None:
            self._client = sdk
        else:
            from openai import OpenAI
            # A single retry budget for this paid request.
            self._client = OpenAI(api_key=api_key, timeout=timeout, max_retries=0)

    def _image_bytes(self, item) -> bytes:
        """gpt-image models return base64; some models/paths return a URL."""
        b64 = getattr(item, "b64_json", None)
        if b64:
            return _decode_image(b64)
        url = getattr(item, "url", None)
        if url:
            try:
                response = httpx.get(url, timeout=60)
                response.raise_for_status()
            except (httpx.HTTPError, httpx.InvalidURL):
                # The URL can be signed. Do not include it in the artist's log.
                raise NoImageError("image download failed") from None
            if not response.content:
                raise NoImageError("image download was empty")
            return response.content
        raise NoImageError("image response had neither b64_json nor url")

    def generate(self, prompt: str) -> bytes:
        resp = _generate_with_retries(
            self._client.images.generate, self.max_retries, self.backoff,
            model=self.model, prompt=prompt, size=self.size, quality=self.quality, n=1,
        )
        _record_usage(resp)
        # Never request another generation to recover from a malformed success
        # or a failed download of an already generated image.
        data = getattr(resp, "data", None)
        if not data:
            raise NoImageError("image response contained no data")
        return self._image_bytes(data[0])


class GeminiImageClient:
    provider = "gemini"
    # 4:5 exactly fills the frame's 1200x1500 art area (no letterbox bars).
    ASPECT_RATIO = "4:5"

    def __init__(self, api_key: str, model: str = "gemini-3-pro-image",
                 quality: str = "high", sdk=None, max_retries: int = 3,
                 backoff: float = 2.0, timeout: float = 300.0):
        self.model = model
        # 2K comfortably covers the 1200x1500 art area; 4K would cost more for
        # detail the e-ink frame can't show.
        self.image_size = "2K" if quality in ("high", "xhigh", "max") else "1K"
        self.max_retries = max_retries
        self.backoff = backoff
        if sdk is not None:
            self._client = sdk
        else:
            from google import genai
            # google-genai takes its HTTP timeout in milliseconds.
            self._client = genai.Client(
                api_key=api_key,
                http_options={"timeout": int(timeout * 1000)})

    def _image_bytes(self, resp) -> bytes:
        # A fully blocked prompt returns no candidates at all (only
        # prompt_feedback) — same hard-error treatment as a text-only reply.
        candidates = getattr(resp, "candidates", None)
        content = candidates[0].content if candidates else None
        parts = getattr(content, "parts", None) if content else None
        if not parts:
            raise NoImageError("Gemini response contained no candidates/parts")
        for part in parts:
            inline = getattr(part, "inline_data", None)
            if inline is not None and getattr(inline, "data", None):
                data = inline.data
                if isinstance(data, str):
                    return _decode_image(data)
                return data
        # A 200 with no image (e.g. a text-only safety refusal) is a bug or a
        # blocked prompt, not a transient error — don't burn paid retries on it.
        raise NoImageError("Gemini response contained no image part")

    def generate(self, prompt: str) -> bytes:
        resp = _generate_with_retries(
            self._client.models.generate_content, self.max_retries, self.backoff,
            model=self.model, contents=prompt,
            config={
                "response_modalities": ["TEXT", "IMAGE"],
                "image_config": {
                    "aspect_ratio": self.ASPECT_RATIO,
                    "image_size": self.image_size,
                },
            },
        )
        _record_usage(resp)
        return self._image_bytes(resp)
