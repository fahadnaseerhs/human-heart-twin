"""S0-25 leakage assertion and S0-23 cache round-trip."""

import numpy as np
import pytest

from hearttwin.io.acdc import Patient
from hearttwin.io.cache import read_cache, write_cache
from hearttwin.splits.leakage import LeakageError, assert_not_leaked


def _spec():
    train = [f"patient{i:03d}" for i in range(1, 101)]
    folds = []
    for k in range(5):
        val = train[k::5]
        tr = [p for p in train if p not in val]
        folds.append({"val": val, "train": tr})
    return {"folds": folds, "test": [f"patient{i:03d}" for i in range(101, 151)]}


def test_train_patient_in_exactly_one_val_fold_passes():
    assert_not_leaked("patient001", "train", _spec())


def test_test_patient_in_training_list_is_rejected():
    spec = _spec()
    spec["folds"][0]["train"].append("patient120")
    with pytest.raises(LeakageError):
        assert_not_leaked("patient120", "test", spec)


def test_test_id_loaded_as_training_is_rejected():
    with pytest.raises(LeakageError):
        assert_not_leaked("patient120", "train", _spec())


def test_patient_missing_from_validation_is_rejected():
    spec = _spec()
    spec["folds"][0]["val"].remove("patient001")
    with pytest.raises(LeakageError):
        assert_not_leaked("patient001", "train", spec)


def test_cache_round_trip(tmp_path):
    p = Patient(
        pid="patient001",
        split="train",
        group="DCM",
        height_cm=184.0,
        weight_kg=95.0,
        ed=0,
        es=11,
        n_frames=30,
        cine=None,
        img_ed=np.random.default_rng(0).random((10, 16, 16)).astype(np.float32),
        img_es=np.zeros((10, 16, 16), np.float32),
        mask_ed=np.ones((10, 16, 16), np.uint8),
        mask_es=None,
        spacing=(10.0, 1.5, 1.5),
        affine=np.eye(4),
        extra={},
    )
    write_cache(p, tmp_path)
    q = read_cache("patient001", tmp_path)
    assert q.pid == p.pid and q.group == "DCM" and q.spacing == p.spacing
    assert q.ed == 0 and q.es == 11 and q.n_frames == 30
    assert np.array_equal(q.img_ed, p.img_ed)
    assert q.mask_es is None and np.array_equal(q.mask_ed, p.mask_ed)
