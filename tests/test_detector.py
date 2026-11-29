import numpy as np
from datetime import datetime

from birdframe.detector import Detector, parse_species_name, filter_detections, week_of_year


def test_parse_species_name():
    sci, common = parse_species_name("Erithacus rubecula_European Robin")
    assert sci == "Erithacus rubecula"
    assert common == "European Robin"


def test_week_of_year_in_range():
    assert 1 <= week_of_year(datetime(2026, 1, 1)) <= 48
    assert 1 <= week_of_year(datetime(2026, 12, 31)) <= 48
    assert week_of_year(datetime(2026, 7, 5)) == 25


def test_filter_detections_applies_confidence_and_whitelist():
    raw = [
        ("Erithacus rubecula_European Robin", 0.91),
        ("Turdus merula_Common Blackbird", 0.40),   # below threshold
        ("Ara macao_Scarlet Macaw", 0.99),          # not on whitelist
    ]
    whitelist = {"Erithacus rubecula_European Robin", "Turdus merula_Common Blackbird"}
    when = datetime(2026, 7, 5, 6)
    dets = filter_detections(raw, whitelist, threshold=0.55, when=when)
    assert len(dets) == 1
    assert dets[0].common_name == "European Robin"
    assert dets[0].timestamp == when


def test_filter_detections_preserves_segment_and_uses_event_time():
    when = datetime(2026, 7, 5, 6)
    det = filter_detections(
        [("Erithacus rubecula_European Robin", 0.91, 3.0, 6.0)],
        {"Erithacus rubecula_European Robin"}, threshold=0.55, when=when,
        chunk_duration_s=15.0,
    )[0]
    assert det.segment_start_s == 3.0 and det.segment_end_s == 6.0
    assert det.timestamp == datetime(2026, 7, 5, 5, 59, 51)


def test_blocklist_vetoes_species():
    raw = [
        ("Erithacus rubecula_European Robin", 0.9),
        ("Podiceps cristatus_Great Crested Grebe", 0.87),   # confident but vetoed
    ]
    whitelist = {"Erithacus rubecula_European Robin", "Podiceps cristatus_Great Crested Grebe"}
    dets = filter_detections(raw, whitelist, threshold=0.5, when=datetime(2026, 7, 5, 6),
                             blocklist={"Great Crested Grebe"})
    assert [d.common_name for d in dets] == ["European Robin"]


def test_live_session_uses_one_inference_worker(mocker):
    det = Detector.__new__(Detector)
    det._acoustic = mocker.MagicMock()
    det.whitelist = {"Erithacus rubecula_European Robin"}
    det.threshold = 0.55

    det._open_session()

    assert det._acoustic.predict_session.call_args.kwargs["n_workers"] == 1


def test_predict_chunk_uses_model(mocker):
    det = Detector.__new__(Detector)          # bypass __init__ (no real model)
    det.threshold = 0.55
    det.blocklist = set()
    det.whitelist = {"Erithacus rubecula_European Robin"}
    fake_result = mocker.Mock()
    fake_result.to_structured_array.return_value = np.array([
        (0.0, 1.0, "Erithacus rubecula_European Robin", 0.8),
    ], dtype=[("start_time", "f4"), ("end_time", "f4"),
              ("species_name", "O"), ("confidence", "f4")])
    det._session = mocker.Mock()
    det._session.run_arrays.return_value = fake_result
    det._extract = Detector._extract.__get__(det)
    out = det.predict_chunk(np.zeros(48000, dtype=np.float32), 48000, datetime(2026, 7, 5, 6))
    assert out[0].common_name == "European Robin"
    assert out[0].segment_start_s == 0 and out[0].segment_end_s == 1
    det._session.run_arrays.assert_called_once()


def test_litert_runs_the_models_when_tensorflow_is_absent():
    from birdframe.detector import model_options
    only = lambda *present: (lambda name: object() if name in present else None)  # noqa: E731
    assert model_options(only("ai_edge_litert")) == {"library": "litert"}
    # An existing TensorFlow setup keeps birdnet's default.
    assert model_options(only("tensorflow", "ai_edge_litert")) == {}
    assert model_options(only("tensorflow")) == {}
    # Neither: leave it to birdnet, which explains what to install.
    assert model_options(only()) == {}
