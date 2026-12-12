import os
from datetime import datetime
from pathlib import Path

import numpy as np
import pytest

FIXTURE = Path(__file__).parent / "fixtures" / "robin.wav"


@pytest.mark.skipif(not FIXTURE.exists(), reason="no fixture audio")
@pytest.mark.skipif(os.environ.get("BIRDFRAME_SMOKE") != "1", reason="opt-in smoke test")
def test_detector_identifies_the_robin_and_keeps_silence_quiet():
    import soundfile as sf

    from birdframe.detector import Detector

    audio, sr = sf.read(str(FIXTURE))
    if audio.ndim > 1:
        audio = audio[:, 0]
    when = datetime(2026, 7, 5, 6)
    det = Detector(latitude=55.95, longitude=-3.19, threshold=0.55, geo_floor=0.03,
                   when=when)
    try:
        heard = det.predict_chunk(audio.astype(np.float32), sr, when)
        predictions = [(d.scientific_name, d.common_name, round(d.confidence, 3)) for d in heard]
        assert any(scientific == "Erithacus rubecula" and common == "European Robin"
                   for scientific, common, _ in predictions), predictions

        silence = np.zeros(3 * sr, dtype=np.float32)
        false_matches = det.predict_chunk(silence, sr, when)
        assert not false_matches, [(d.common_name, d.confidence) for d in false_matches]
    finally:
        det._close_session()
