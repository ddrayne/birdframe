import base64

import httpx
import openai
import pytest

from birdframe.image_client import (GeminiImageClient, NoImageError,
                                    OpenAIImageClient)


def test_generate_returns_decoded_bytes(mocker):
    fake = mocker.Mock()
    fake.images.generate.return_value = mocker.Mock(
        data=[mocker.Mock(b64_json=base64.b64encode(b"PNGDATA").decode())]
    )
    client = OpenAIImageClient(api_key="sk-test", model="gpt-image-1",
                               quality="high", sdk=fake)
    out = client.generate("a robin in a garden")
    assert out == b"PNGDATA"
    fake.images.generate.assert_called_once()
    kwargs = fake.images.generate.call_args.kwargs
    assert kwargs["model"] == "gpt-image-1"
    assert kwargs["size"] == "1024x1536"


def test_generate_retries_then_raises(mocker):
    fake = mocker.Mock()
    fake.images.generate.side_effect = httpx.ConnectError("offline")
    client = OpenAIImageClient(api_key="sk-test", model="gpt-image-1",
                               quality="high", sdk=fake, max_retries=3, backoff=0)
    with pytest.raises(httpx.ConnectError):
        client.generate("x")
    assert fake.images.generate.call_count == 3


def test_openai_no_image_raises_without_retry_burn(mocker):
    """A 200 whose item has neither b64_json nor url is a hard error, and must
    not burn paid retries."""
    fake = mocker.Mock()
    fake.images.generate.return_value = mocker.Mock(
        data=[mocker.Mock(b64_json=None, url=None)])
    client = OpenAIImageClient(api_key="sk-test", model="gpt-image-1",
                               quality="high", sdk=fake, max_retries=3, backoff=0)
    with pytest.raises(NoImageError):
        client.generate("p")
    assert fake.images.generate.call_count == 1


def _gemini_resp(mocker, parts):
    return mocker.Mock(candidates=[mocker.Mock(content=mocker.Mock(parts=parts))])


def _image_part(mocker, data):
    return mocker.Mock(inline_data=mocker.Mock(data=data))


def _text_part(mocker):
    return mocker.Mock(inline_data=None)


def test_gemini_returns_image_bytes(mocker):
    fake = mocker.Mock()
    fake.models.generate_content.return_value = _gemini_resp(
        mocker, [_text_part(mocker), _image_part(mocker, b"PNGDATA")])
    client = GeminiImageClient(api_key="AIza-test", sdk=fake)
    assert client.generate("a robin in a garden") == b"PNGDATA"
    kwargs = fake.models.generate_content.call_args.kwargs
    assert kwargs["model"] == "gemini-3-pro-image"
    assert kwargs["config"]["image_config"]["aspect_ratio"] == "4:5"
    assert kwargs["config"]["image_config"]["image_size"] == "2K"


def test_gemini_quality_maps_to_size(mocker):
    fake = mocker.Mock()
    fake.models.generate_content.return_value = _gemini_resp(
        mocker, [_image_part(mocker, b"x")])
    GeminiImageClient(api_key="k", quality="medium", sdk=fake).generate("p")
    kwargs = fake.models.generate_content.call_args.kwargs
    assert kwargs["config"]["image_config"]["image_size"] == "1K"


def test_gemini_base64_string_data(mocker):
    fake = mocker.Mock()
    fake.models.generate_content.return_value = _gemini_resp(
        mocker, [_image_part(mocker, base64.b64encode(b"PNGDATA").decode())])
    client = GeminiImageClient(api_key="k", sdk=fake)
    assert client.generate("p") == b"PNGDATA"


def test_gemini_no_image_part_raises_without_retry_burn(mocker):
    """A 200 with only text (e.g. a refusal) is a hard error, and must not
    burn paid retries."""
    fake = mocker.Mock()
    fake.models.generate_content.return_value = _gemini_resp(
        mocker, [_text_part(mocker)])
    client = GeminiImageClient(api_key="k", sdk=fake, max_retries=3, backoff=0)
    with pytest.raises(NoImageError):
        client.generate("p")
    assert fake.models.generate_content.call_count == 1


@pytest.mark.parametrize("candidates", [None, []])
def test_gemini_blocked_prompt_raises_without_retry_burn(mocker, candidates):
    """A fully blocked prompt returns no candidates at all (only
    prompt_feedback) — a hard error, and must not burn paid retries."""
    fake = mocker.Mock()
    fake.models.generate_content.return_value = mocker.Mock(candidates=candidates)
    client = GeminiImageClient(api_key="k", sdk=fake, max_retries=3, backoff=0)
    with pytest.raises(NoImageError):
        client.generate("p")
    assert fake.models.generate_content.call_count == 1


def test_gemini_retries_then_raises(mocker):
    fake = mocker.Mock()
    fake.models.generate_content.side_effect = httpx.ConnectError("offline")
    client = GeminiImageClient(api_key="k", sdk=fake, max_retries=3, backoff=0)
    with pytest.raises(httpx.ConnectError):
        client.generate("p")
    assert fake.models.generate_content.call_count == 3


@pytest.mark.parametrize("model, size", [
    ("gpt-image-2", "1200x1504"),               # custom sizes: the frame's own 4:5
    ("gpt-image-2.5-sunburst", "1200x1504"),
    ("gpt-image-2.5-flare-2026-09-08", "1200x1504"),
    ("gpt-image-1.5", "1024x1536"),             # fixed sizes only
])
def test_openai_requests_the_frames_aspect_when_the_model_allows(mocker, model, size):
    fake = mocker.Mock()
    fake.images.generate.return_value = mocker.Mock(
        data=[mocker.Mock(b64_json=base64.b64encode(b"PNG").decode())])
    OpenAIImageClient(api_key="k", model=model, sdk=fake).generate("p")
    assert fake.images.generate.call_args.kwargs["size"] == size


@pytest.mark.parametrize("model, asked, sent", [
    ("gpt-image-2.5-sunburst", "xhigh", "xhigh"),
    ("gpt-image-2.5-flare", "max", "max"),
    ("gpt-image-2.6-sunburst", "xhigh", "xhigh"),
    ("gpt-image-2.6-sunburst", "max", "max"),
    ("gpt-image-2.6-flare", "xhigh", "xhigh"),
    ("gpt-image-2.6-flare", "max", "max"),
    ("gpt-image-2", "xhigh", "high"),           # tier doesn't exist there: best valid
    ("gpt-image-2", "medium", "medium"),
])
def test_openai_quality_tiers_are_only_sent_where_they_exist(mocker, model, asked, sent):
    fake = mocker.Mock()
    fake.images.generate.return_value = mocker.Mock(
        data=[mocker.Mock(b64_json=base64.b64encode(b"PNG").decode())])
    OpenAIImageClient(api_key="k", model=model, quality=asked, sdk=fake).generate("p")
    assert fake.images.generate.call_args.kwargs["quality"] == sent


def test_gemini_top_quality_tiers_stay_at_2k(mocker):
    assert GeminiImageClient(api_key="k", quality="xhigh", sdk=mocker.Mock()).image_size == "2K"
    assert GeminiImageClient(api_key="k", quality="low", sdk=mocker.Mock()).image_size == "1K"


@pytest.fixture
def openai_transport(mocker):
    """Exercise the real SDK's exception mapping and count every HTTP request."""
    send = mocker.Mock()
    constructor = openai.OpenAI
    with httpx.Client(transport=httpx.MockTransport(send)) as http:
        mocker.patch("openai.OpenAI", side_effect=lambda **kw: constructor(http_client=http, **kw))
        yield send


@pytest.mark.parametrize("status, error, after", [
    (400, {"code": "invalid_request_error"}, ""),
    (401, {}, ""),
    (403, {}, ""),
    (404, {}, ""),
    (422, {}, ""),
    (429, {"code": "insufficient_quota"}, "4"),
    (429, {"type": "insufficient_quota"}, ""),
    (429, {"code": "billing_hard_limit_reached"}, ""),
    (429, {"code": "rate_limit_exceeded"}, "120"),
    (504, {}, ""),  # ambiguous whether the upstream request finished
])
def test_openai_does_not_retry_permanent_or_ambiguous_errors(
        openai_transport, mocker, status, error, after):
    sleep = mocker.patch("birdframe.image_client.time.sleep")
    openai_transport.return_value = httpx.Response(
        status, json={"error": error}, headers={"Retry-After": after})
    with pytest.raises(openai.APIStatusError):
        OpenAIImageClient("test").generate("p")
    assert openai_transport.call_count == 1
    sleep.assert_not_called()


def test_openai_one_retry_budget_including_sdk(openai_transport, mocker):
    sleep = mocker.patch("birdframe.image_client.time.sleep")
    openai_transport.side_effect = [
        httpx.Response(429, json={"error": {"code": "rate_limit_exceeded"}},
                       headers={"Retry-After": "7"}),
        httpx.Response(503, json={"error": {}}),
        httpx.Response(500, json={"error": {}}),
    ]
    with pytest.raises(openai.InternalServerError):
        OpenAIImageClient("test", max_retries=3).generate("p")
    assert openai_transport.call_count == 3
    assert sleep.call_args_list == [mocker.call(7), mocker.call(4)]


def test_openai_recovers_from_connection_failure(openai_transport, mocker):
    sleep = mocker.patch("birdframe.image_client.time.sleep")
    openai_transport.side_effect = [
        httpx.ConnectError("offline"),
        httpx.Response(200, json={"data": [{"b64_json": "UE5H"}]}),
    ]
    assert OpenAIImageClient("test").generate("p") == b"PNG"
    assert openai_transport.call_count == 2
    sleep.assert_called_once_with(2)


def test_openai_read_timeout_is_not_safe_to_replay(openai_transport, mocker):
    sleep = mocker.patch("birdframe.image_client.time.sleep")
    openai_transport.side_effect = httpx.ReadTimeout("lost reply")
    with pytest.raises(openai.APITimeoutError):
        OpenAIImageClient("test").generate("p")
    assert openai_transport.call_count == 1
    sleep.assert_not_called()


@pytest.mark.parametrize("data", [None, [], [{"b64_json": "!!!!"}]])
def test_openai_malformed_success_does_not_regenerate(openai_transport, data):
    openai_transport.return_value = httpx.Response(200, json={"data": data})
    with pytest.raises(NoImageError):
        OpenAIImageClient("test").generate("p")
    assert openai_transport.call_count == 1


def test_openai_failed_download_does_not_regenerate_or_expose_url(openai_transport, mocker):
    url = "https://example.invalid/image?signature=private"
    openai_transport.return_value = httpx.Response(200, json={"data": [{"url": url}]})
    mocker.patch("httpx.get", return_value=httpx.Response(503, request=httpx.Request("GET", url)))
    with pytest.raises(NoImageError) as error:
        OpenAIImageClient("test").generate("p")
    assert "private" not in str(error.value)
    assert openai_transport.call_count == 1


def test_gemini_invalid_base64_does_not_regenerate(mocker):
    fake = mocker.Mock()
    fake.models.generate_content.return_value = _gemini_resp(
        mocker, [_image_part(mocker, "!!!!")])
    with pytest.raises(NoImageError):
        GeminiImageClient("test", sdk=fake).generate("p")
    fake.models.generate_content.assert_called_once()


def test_gemini_obeys_numeric_http_status(mocker):
    from google.genai.errors import APIError

    fake = mocker.Mock()
    fake.models.generate_content.side_effect = [APIError(503, {}), APIError(400, {})]
    sleep = mocker.patch("birdframe.image_client.time.sleep")
    with pytest.raises(APIError) as error:
        GeminiImageClient("test", sdk=fake).generate("p")
    assert error.value.code == 400
    assert fake.models.generate_content.call_count == 2
    sleep.assert_called_once_with(2)


def test_openai_retry_after_http_date(openai_transport, mocker):
    sleep = mocker.patch("birdframe.image_client.time.sleep")
    mocker.patch("birdframe.image_client.time.time", return_value=1893455996)
    openai_transport.side_effect = [
        httpx.Response(429, json={"error": {"code": "rate_limit_exceeded"}},
                       headers={"Retry-After": "Tue, 01 Jan 2030 00:00:00 GMT"}),
        httpx.Response(200, json={"data": [{"b64_json": "UE5H"}]}),
    ]
    assert OpenAIImageClient("test").generate("p") == b"PNG"
    sleep.assert_called_once_with(4)


def test_unknown_failure_is_not_safe_to_replay(mocker):
    fake = mocker.Mock()
    fake.images.generate.side_effect = RuntimeError("unexpected reply")
    with pytest.raises(RuntimeError):
        OpenAIImageClient("test", sdk=fake).generate("p")
    fake.images.generate.assert_called_once()
