from birdframe.publisher import Publisher


class FakeResponse:
    def __init__(self, status_code):
        self.status_code = status_code
        self.text = ""


def test_publish_success_202():
    posts = []

    def fake_post(url, files, data, timeout, headers=None):
        posts.append((url, files, data))
        return FakeResponse(202)

    pub = Publisher("http://frame.local:5000", hold_minutes=180, saturation=0.6,
                    http_post=fake_post)
    result = pub.publish(b"PNGBYTES")
    assert result.status == "posted"
    assert posts[0][0] == "http://frame.local:5000/display"
    assert posts[0][2]["source"] == "birdframe"
    assert posts[0][2]["hold_minutes"] == 180
    assert "force" not in posts[0][2]        # automatic posts stay polite


def test_publish_force_overrides_hold():
    posts = []

    def fake_post(url, files, data, timeout, headers=None):
        posts.append(data)
        return FakeResponse(202)

    pub = Publisher("http://frame.local:5000", hold_minutes=180, saturation=0.6,
                    http_post=fake_post)
    pub.publish(b"PNGBYTES", force=True)
    assert posts[0]["force"] == "1"          # explicit post overrides the hold


def test_publish_held_409_is_not_retried():
    calls = {"n": 0}

    def fake_post(url, files, data, timeout, headers=None):
        calls["n"] += 1
        return FakeResponse(409)

    pub = Publisher("http://frame.local:5000", hold_minutes=180, saturation=0.6,
                    http_post=fake_post, max_retries=3, backoff=0)
    result = pub.publish(b"PNGBYTES")
    assert result.status == "held"
    assert calls["n"] == 1


def test_publish_network_error_retries_then_fails():
    calls = {"n": 0}

    def boom(url, files, data, timeout, headers=None):
        calls["n"] += 1
        raise ConnectionError("frame offline")

    pub = Publisher("http://frame.local:5000", hold_minutes=0, saturation=0.6,
                    http_post=boom, max_retries=3, backoff=0)
    result = pub.publish(b"PNGBYTES")
    assert result.status == "unreachable"
    assert calls["n"] == 3


def test_retries_of_one_publish_share_an_idempotency_key():
    keys = []

    def flaky(url, files, data, timeout, headers=None):
        keys.append(headers["Idempotency-Key"])
        if len(keys) == 1:
            raise TimeoutError("read timed out after the frame accepted it")
        return FakeResponse(200)

    pub = Publisher("http://frame.local:5000", hold_minutes=0, saturation=0.6,
                    http_post=flaky, max_retries=3, backoff=0)
    assert pub.publish(b"PNGBYTES").status == "posted"
    assert len(keys) == 2 and keys[0] == keys[1]
    pub.publish(b"PNGBYTES")
    assert keys[2] != keys[0]                 # a new publish is a new request


def test_no_frame_configured_means_no_network_and_no_error():
    calls = []
    pub = Publisher("", hold_minutes=0, saturation=0.6,
                    http_post=lambda *args: calls.append(args))
    assert not pub.enabled
    result = pub.publish(b"PNGBYTES")
    assert result.status == "disabled" and calls == []


def test_receipts_distinguish_acceptance_from_terminal_failure():
    class JsonResponse(FakeResponse):
        def __init__(self, status, body):
            super().__init__(status)
            self.body = body
        def json(self):
            return self.body

    for state in ("failed", "skipped", "superseded"):
        pub = Publisher("http://frame", 0, 0.6,
                        http_post=lambda *args: JsonResponse(200, {"status": state, "job_id": "j", "item_id": "i"}))
        result = pub.publish(b"png")
        assert result.status == state and result.state == state
        assert (result.job_id, result.item_id) == ("j", "i")

    sent = []
    pub = Publisher("http://frame", 0, 0.6,
                    http_post=lambda url, files, data, timeout, headers: (sent.append(data.copy()) or JsonResponse(202, {"status": "queued", "job_id": "j", "item_id": "i"})))
    result = pub.publish(b"png")
    assert (result.status, result.state, result.job_id, result.item_id) == ("posted", "queued", "j", "i")
    assert sent[0]["replace_pending"] == "0"


def test_job_receipt_checks_identity_and_is_simulator_aware():
    class Response:
        status_code = 200
        def __init__(self, job_id): self.job_id = job_id
        def json(self):
            return {"status": "completed", "simulated": True,
                    "item_id": "item", "job": {"id": self.job_id, "state": "completed", "item_id": "item"}}
    calls = []
    pub = Publisher("http://fake", 0, 0.6,
                    http_get=lambda url, timeout: (calls.append(url) or Response("job")))
    assert pub.get_job("job")["simulated"] is True
    assert pub.get_job("other") is None
    assert pub.get_job("../bad") is None
    assert len(calls) == 2
