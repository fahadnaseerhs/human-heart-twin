"""The common representation and the two documented traps (S12-03, S12-05)."""

from __future__ import annotations

import numpy as np
import pytest
from tests.ecg.phantoms import beat_train, padded_beat_train

from hearttwin.ecg import spec
from hearttwin.ecg.code15 import is_padded, valid_bounds
from hearttwin.ecg.preprocess import fit_length, resample_to, to_common, zscore


def test_lead_orders_line_up():
    """PTB-XL and CODE name the same twelve leads in the same order (no remapping)."""
    assert len(spec.LEADS) == len(spec.PTBXL_LEADS) == 12
    assert spec.LEADS[3:] == spec.PTBXL_LEADS[3:]  # AVR onwards are named identically
    assert spec.LEADS[:3] == ("DI", "DII", "DIII") and spec.PTBXL_LEADS[:3] == ("I", "II", "III")


def test_n_labels_rejects_an_unknown_target():
    assert spec.n_labels("code6") == 6
    assert spec.n_labels("ptbxl5") == 5
    with pytest.raises(ValueError):
        spec.n_labels("code5")


def test_padding_bounds_find_the_real_signal():
    trace, (start, stop) = padded_beat_train(valid_samples=2800)
    found = valid_bounds(trace)
    assert abs(found[0] - start) <= 4, found
    assert abs(found[1] - stop) <= 4, found
    assert is_padded(*found)


def test_an_unpadded_record_reports_no_padding():
    trace = beat_train()
    start, stop = valid_bounds(trace)
    assert (start, stop) == (0, spec.LENGTH)
    assert not is_padded(start, stop)


def test_a_dead_record_does_not_crash_the_detector():
    start, stop = valid_bounds(np.zeros((spec.LENGTH, 12), dtype=np.float32))
    assert (start, stop) == (0, spec.LENGTH)


def test_zscore_statistics_come_from_the_valid_region_only():
    """The padding trap's second half: a 7-second record must be scaled like a 10-second one."""
    full = beat_train(spec.LENGTH)
    short, bounds = padded_beat_train(valid_samples=2800)

    naive = zscore(short)                      # statistics over the whole padded window
    careful = zscore(short, bounds=bounds)     # statistics inside the signal
    reference = zscore(full)

    inside = slice(*bounds)
    assert abs(careful[inside].std() - reference.std()) < 0.1
    assert abs(naive[inside].std() - reference.std()) > abs(careful[inside].std() - reference.std())
    # the padding stays zero either way
    assert np.allclose(careful[: bounds[0]], 0.0)


def test_resample_lands_on_the_right_length():
    signal = beat_train(5000, rate=500)
    out = resample_to(signal, 500, 400)
    assert out.shape == (4000, 12)
    assert out.dtype == np.float32


def test_fit_length_pads_and_crops_centred():
    short = fit_length(np.ones((4000, 12), dtype=np.float32), 4096)
    assert short.shape == (4096, 12)
    assert np.allclose(short[:48], 0.0) and np.allclose(short[48:4048], 1.0)
    long = fit_length(np.ones((5000, 12), dtype=np.float32), 4096)
    assert long.shape == (4096, 12)


def test_to_common_puts_a_ptbxl_shaped_record_into_the_code_representation():
    signal = beat_train(5000, rate=500)
    out, bounds = to_common(signal, 500)
    assert out.shape == (spec.LENGTH, spec.N_LEADS)
    assert out.dtype == np.float32
    assert 0 < bounds[0] < 100 and bounds[1] <= spec.LENGTH
    assert np.isfinite(out).all()


def test_to_common_leaves_a_code_record_unresampled():
    trace, bounds_in = padded_beat_train(valid_samples=2800)
    out, bounds_out = to_common(trace, spec.SAMPLE_RATE, bounds_in, already_400hz=True)
    assert out.shape == (spec.LENGTH, spec.N_LEADS)
    assert bounds_out == bounds_in
    assert np.allclose(out[: bounds_out[0]], 0.0)


def test_to_common_rejects_the_wrong_lead_count():
    with pytest.raises(ValueError):
        to_common(np.zeros((4096, 8), dtype=np.float32), 400)


def test_a_zip_is_named_as_a_zip_not_as_a_broken_hdf5(tmp_path):
    """The 2026-12-07 failure: h5py's "file signature not found" explains nothing."""
    from hearttwin.ecg.code15 import assert_hdf5

    archive = tmp_path / "exams_part0.hdf5"
    archive.write_bytes(b"PK\x03\x04" + b"\0" * 64)
    with pytest.raises(SystemExit, match="ZIP archive"):
        assert_hdf5(archive)


def test_an_error_page_is_named_as_an_error_page(tmp_path):
    from hearttwin.ecg.code15 import assert_hdf5

    page = tmp_path / "exams_part0.hdf5"
    page.write_bytes(b"<!DOCTYPE html><html>404</html>")
    with pytest.raises(SystemExit, match="web page or JSON"):
        assert_hdf5(page)


def test_a_real_hdf5_signature_passes(tmp_path):
    from hearttwin.ecg.code15 import HDF5_MAGIC, assert_hdf5

    good = tmp_path / "exams_part0.hdf5"
    good.write_bytes(HDF5_MAGIC + b"\0" * 64)
    assert_hdf5(good)  # must not raise
