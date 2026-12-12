import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from types import SimpleNamespace

import numpy as np
import pytest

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


ROBIN = "Erithacus rubecula_European Robin"
BLACKBIRD = "Turdus merula_Common Blackbird"
WHEN = datetime(2026, 7, 5, 6)
AUDIO = np.zeros(48_000, dtype=np.float32)


def geo_rows(*rows):
    array = np.array(list(rows), dtype=[("species_label", "O"), ("probability", "f8")])
    return SimpleNamespace(to_structured_array=lambda: array)


def acoustic_rows(*rows):
    array = np.array(list(rows), dtype=[("start_time", "f4"), ("end_time", "f4"),
                                       ("taxon_name", "O"), ("score", "f4")])
    return SimpleNamespace(to_structured_array=lambda: array)


@pytest.fixture
def models(mocker):
    first = mocker.MagicMock()
    first.run_arrays.return_value = acoustic_rows((0., 1., ROBIN, .8))
    acoustic = mocker.Mock(predict_session=mocker.Mock(return_value=first))
    acoustic.get_sample_rate.return_value = 48_000
    geo = mocker.Mock()
    geo.predict.return_value = geo_rows((ROBIN, .73), (BLACKBIRD, .24))
    load = mocker.Mock(side_effect=(acoustic, geo))
    mocker.patch.dict(sys.modules, {"birdnet": SimpleNamespace(load=load)})
    mocker.patch("birdframe.detector.model_options", return_value={"library": "litert"})
    return acoustic, first, geo, load


@pytest.fixture
def detector(models):
    return Detector(55.95, -3.19, .55, .3, WHEN)


@pytest.mark.parametrize("whitelist", [set(), None])
def test_filter_detections_does_not_allow_an_unrestricted_list(whitelist):
    assert filter_detections([(ROBIN, .99)], whitelist, .55, WHEN) == []


def test_live_session_uses_24_litert_and_one_inference_worker(detector, models, mocker):
    acoustic, session, geo, load = models
    assert load.call_args_list == [
        mocker.call("acoustic", "2.4", "tf", library="litert"),
        mocker.call("geo", "2.4", "tf", library="litert"),
    ]
    geo.predict.assert_called_once_with(55.95, -3.19, week=25)
    acoustic.predict_session.assert_called_once_with(
        n_workers=1, custom_species_list=frozenset({ROBIN}),
        default_confidence_threshold=.55, top_k=5,
    )
    session.__enter__.assert_called_once()
    assert detector.geo_by_scientific == {"Erithacus rubecula": .73, "Turdus merula": .24}


def test_predict_chunk_uses_model_and_dynamic_columns(detector, models):
    _, session, _, _ = models
    out = detector.predict_chunk(AUDIO, 48_000, WHEN)
    assert out[0].common_name == "European Robin"
    assert out[0].segment_start_s == 0 and out[0].segment_end_s == 1
    session.run_arrays.assert_called_once()


def test_empty_initial_geo_never_opens_an_acoustic_session(models):
    acoustic, _, geo, _ = models
    geo.predict.return_value = geo_rows()
    with pytest.raises(ValueError, match="no species"):
        Detector(55.95, -3.19, .55, .3, WHEN)
    acoustic.predict_session.assert_not_called()


@pytest.mark.parametrize("rows", [
    (),
    ((ROBIN, .05),),
    ((ROBIN, .73), (BLACKBIRD, float("nan"))),
    ((ROBIN, .73), ("_Missing scientific name", .9)),
])
def test_invalid_geo_refresh_retains_the_current_whitelist_session_and_lookup(detector, models, rows):
    acoustic, session, geo, _ = models
    shared_lookup = detector.geo_by_scientific
    geo.predict.return_value = geo_rows(*rows)
    with pytest.raises(ValueError, match="geographic"):
        detector.refresh_whitelist(55.95, -3.19, .3, WHEN)
    assert detector.geo_by_scientific is shared_lookup
    assert shared_lookup == {"Erithacus rubecula": .73, "Turdus merula": .24}
    assert detector.whitelist == {ROBIN}
    assert detector.predict_chunk(AUDIO, 48_000, WHEN)[0].common_name == "European Robin"
    acoustic.predict_session.assert_called_once()
    session.__exit__.assert_not_called()


def test_unusable_geo_result_with_no_structured_array_retains_the_current_session(detector, models):
    acoustic, session, geo, _ = models
    geo.predict.return_value = None
    with pytest.raises(ValueError, match="invalid geographic prediction"):
        detector.refresh_whitelist(55.95, -3.19, .3, WHEN)
    acoustic.predict_session.assert_called_once()
    session.__exit__.assert_not_called()


def test_failed_replacement_session_keeps_inference_running(detector, models, mocker):
    acoustic, session, geo, _ = models
    next_session = mocker.MagicMock()
    next_session.__enter__.side_effect = RuntimeError("worker failed")
    acoustic.predict_session.return_value = next_session
    geo.predict.return_value = geo_rows((BLACKBIRD, .95))
    with pytest.raises(RuntimeError, match="worker failed"):
        detector.refresh_whitelist(55.95, -3.19, .3, WHEN)
    next_session.__exit__.assert_called_once()
    session.__exit__.assert_not_called()
    assert detector.geo_by_scientific["Turdus merula"] == .24
    assert detector.predict_chunk(AUDIO, 48_000, WHEN)[0].common_name == "European Robin"


def test_refresh_swaps_session_and_whitelist_after_in_flight_prediction(detector, models, mocker):
    acoustic, previous, geo, _ = models
    shared_lookup = detector.geo_by_scientific
    next_session = mocker.MagicMock()
    next_session.run_arrays.return_value = acoustic_rows((0., 1., BLACKBIRD, .89))
    acoustic.predict_session.return_value = next_session
    geo.predict.return_value = geo_rows((BLACKBIRD, .87))
    in_flight = threading.Event()
    finish_prediction = threading.Event()
    candidate_opened = threading.Event()
    retiring = threading.Event()
    finish_retiring = threading.Event()

    def predict(_samples):
        in_flight.set()
        assert finish_prediction.wait(5)
        return acoustic_rows((0., 1., ROBIN, .8), (0., 1., BLACKBIRD, .95))

    def retire(*_exc):
        retiring.set()
        assert finish_retiring.wait(5)

    previous.run_arrays.side_effect = predict
    previous.__exit__.side_effect = retire
    next_session.__enter__.side_effect = candidate_opened.set
    with ThreadPoolExecutor(max_workers=3) as pool:
        try:
            prediction = pool.submit(detector.predict_chunk, AUDIO, 48_000, WHEN)
            assert in_flight.wait(5)
            refresh = pool.submit(detector.refresh_whitelist, 55.95, -3.19, .3, WHEN)
            assert candidate_opened.wait(5)
            assert detector.whitelist == {ROBIN}
            previous.__exit__.assert_not_called()
            finish_prediction.set()
            assert [d.common_name for d in prediction.result(timeout=5)] == ["European Robin"]
            assert retiring.wait(5)
            new_prediction = pool.submit(detector.predict_chunk, AUDIO, 48_000, WHEN)
            assert [d.common_name for d in new_prediction.result(timeout=5)] == ["Common Blackbird"]
            assert shared_lookup is detector.geo_by_scientific
            assert shared_lookup == {"Turdus merula": .87}
            finish_retiring.set()
            refresh.result(timeout=5)
        finally:
            finish_prediction.set()
            finish_retiring.set()


def test_litert_runs_the_models_when_tensorflow_is_absent():
    from birdframe.detector import model_options
    only = lambda *present: (lambda name: object() if name in present else None)  # noqa: E731
    assert model_options(only("ai_edge_litert")) == {"library": "litert"}
    # An existing TensorFlow setup keeps birdnet's default.
    assert model_options(only("tensorflow", "ai_edge_litert")) == {}
    assert model_options(only("tensorflow")) == {}
    # Neither: leave it to birdnet, which explains what to install.
    assert model_options(only()) == {}
