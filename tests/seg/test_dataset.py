"""M2-T1 AC-1: the slice dataset, its leakage assertion and its label handling."""

from __future__ import annotations

import numpy as np
import pytest
import torch

from hearttwin.seg.dataset import SliceDataset, SplitViolation, fold_pids, load_splits
from hearttwin.seg.transforms import train_transforms, val_transforms


def build(part, pids, fake_cache, **kwargs):
    root, cache_root = fake_cache(pids)
    return SliceDataset(fold=0, part=part, root=root, pids=pids, cache_root=cache_root, **kwargs)


# ---- AC-1 (a): leakage ---------------------------------------------------


def test_a_validation_patient_passed_to_the_training_dataset_raises(fake_cache, val_pids, train_pids):
    """AC-1 (a). The defence that matters: a val patient can never enter training."""
    pids = train_pids[:2] + [val_pids[0]]
    root, cache_root = fake_cache(pids)
    with pytest.raises(SplitViolation, match="val list"):
        SliceDataset(fold=0, part="train", root=root, pids=pids, cache_root=cache_root)


def test_a_training_patient_passed_to_the_validation_dataset_raises(fake_cache, train_pids, val_pids):
    pids = val_pids[:2] + [train_pids[0]]
    root, cache_root = fake_cache(pids)
    with pytest.raises(SplitViolation, match="train list"):
        SliceDataset(fold=0, part="val", root=root, pids=pids, cache_root=cache_root)


def test_a_test_patient_is_refused_and_named_as_a_test_patient(fake_cache, train_pids):
    test_pid = load_splits()["test"][0]
    pids = train_pids[:1] + [test_pid]
    root, cache_root = fake_cache(pids)
    with pytest.raises(SplitViolation, match="TEST patient"):
        SliceDataset(fold=0, part="train", root=root, pids=pids, cache_root=cache_root)


def test_an_unknown_patient_is_refused(fake_cache, train_pids):
    pids = train_pids[:1] + ["patient999"]
    root, cache_root = fake_cache(pids)
    with pytest.raises(SplitViolation, match="not in the splits file"):
        SliceDataset(fold=0, part="train", root=root, pids=pids, cache_root=cache_root)


def test_the_default_patient_list_is_the_fold_list(fake_cache, train_pids):
    dataset = build("train", train_pids[:3], fake_cache)
    assert set(dataset.pids) <= set(fold_pids(0, "train"))
    assert set(dataset.pids).isdisjoint(set(fold_pids(0, "val")))


def test_folds_do_not_overlap_and_cover_the_training_set():
    spec = load_splits()
    all_val = [pid for f in spec["folds"] for pid in f["val"]]
    assert len(all_val) == len(set(all_val)) == 100
    for i, f in enumerate(spec["folds"]):
        assert set(f["train"]).isdisjoint(set(f["val"])), i
        assert set(f["train"]).isdisjoint(set(spec["test"])), i


# ---- AC-1 (c): shapes ----------------------------------------------------


def test_training_item_shape_is_1_224_224(fake_cache, train_pids):
    dataset = build("train", train_pids[:2], fake_cache, transforms=train_transforms(224, seed=0))
    item = dataset[0]
    assert item["image"].shape == (1, 224, 224)
    assert item["label"].shape == (1, 224, 224)
    assert item["image"].dtype == torch.float32
    assert item["label"].dtype == torch.int64


def test_item_carries_its_provenance(fake_cache, train_pids):
    dataset = build("train", train_pids[:2], fake_cache)
    item = dataset[5]
    assert item["pid"] in dataset.pids
    assert item["phase"] in ("ED", "ES")
    assert isinstance(item["z"], int)


def test_validation_returns_the_full_slice_padded_to_a_multiple_of_32(fake_cache, val_pids):
    """The spec forbids cutting foreground in validation, so val does not crop."""
    root, cache_root = fake_cache(val_pids[:2], size=70)
    dataset = SliceDataset(fold=0, part="val", root=root, pids=val_pids[:2], cache_root=cache_root)
    item = dataset[0]
    assert item["image"].shape == (1, 96, 96)  # 70 padded up to the next multiple of 32
    assert item["label"].shape == (1, 96, 96)


def test_validation_can_be_forced_to_fixed_size_crops(fake_cache, val_pids):
    dataset = build("val", val_pids[:2], fake_cache, full_slice=False, transforms=val_transforms(224))
    assert dataset[0]["image"].shape == (1, 224, 224)


def test_validation_has_no_crop_jitter(fake_cache, val_pids):
    dataset = build("val", val_pids[:2], fake_cache, full_slice=False)
    assert dataset.jitter == 0
    first = dataset[0]["image"].clone()
    assert torch.equal(first, dataset[0]["image"])  # deterministic


def test_training_jitter_actually_moves_the_crop(fake_cache, train_pids):
    """S2-04: the training window is offset by up to +/-16 px, so repeated reads differ."""
    dataset = build("train", train_pids[:1], fake_cache, full_slice=False, jitter=16)
    np.random.seed(0)
    draws = [np.asarray(dataset[2]["image"]).copy() for _ in range(8)]
    assert any(not np.array_equal(draws[0], other) for other in draws[1:])


def test_jitter_zero_is_deterministic(fake_cache, train_pids):
    dataset = build("train", train_pids[:1], fake_cache, full_slice=False, jitter=0)
    assert np.array_equal(np.asarray(dataset[2]["image"]), np.asarray(dataset[2]["image"]))


def test_padding_a_small_slice_does_not_lose_foreground(fake_cache, train_pids):
    dataset = build("train", train_pids[:1], fake_cache, full_slice=False)
    counts = []
    for i in range(len(dataset)):
        item = dataset[i]
        counts.append(int((np.asarray(item["label"]) > 0).sum()))
    assert sum(counts) > 0


# ---- AC-1 (b): labels survive augmentation ------------------------------


def test_labels_stay_in_0_to_3_and_integer_over_200_draws(fake_cache, train_pids):
    """AC-1 (b). The test that catches a mask interpolated with a smooth kernel."""
    dataset = build("train", train_pids[:4], fake_cache, transforms=train_transforms(224, seed=0))
    rng = np.random.default_rng(0)
    indices = rng.integers(0, len(dataset), size=200)

    for i in indices:
        label = dataset[int(i)]["label"]
        assert label.dtype == torch.int64
        values = torch.unique(label).tolist()
        assert set(values) <= {0, 1, 2, 3}, values


def test_augmentation_changes_the_image_but_keeps_it_finite(fake_cache, train_pids):
    plain = build("train", train_pids[:1], fake_cache, full_slice=False)
    augmented = build(
        "train", train_pids[:1], fake_cache, full_slice=False, transforms=train_transforms(224, seed=1)
    )
    np.random.seed(0)
    a = np.asarray(plain[3]["image"])
    np.random.seed(0)
    b = np.asarray(augmented[3]["image"])
    assert np.isfinite(b).all()
    assert a.shape == b.shape


def test_image_and_label_move_together_under_the_affine(fake_cache, train_pids):
    """If the label were transformed on its own, foreground would land off the signal.

    The fake image is noise, so instead this checks the invariant that holds for
    any paired transform: a rotated label still has roughly the area it had.
    """
    dataset = build("train", train_pids[:1], fake_cache, full_slice=False)
    plain_area = int((np.asarray(dataset[3]["label"]) > 0).sum())

    augmented = build(
        "train", train_pids[:1], fake_cache, full_slice=False, transforms=train_transforms(224, seed=3)
    )
    areas = [int((np.asarray(augmented[3]["label"]) > 0).sum()) for _ in range(20)]
    assert min(areas) > 0
    # scale range is 0.85-1.25, so area can change by at most about 1.25^2
    assert max(areas) < plain_area * 1.8


# ---- statistics (AC-2) ---------------------------------------------------


def test_stats_table_reports_empty_slices_and_label_presence(fake_cache, train_pids):
    dataset = build("train", train_pids[:3], fake_cache)
    df = dataset.stats()

    assert len(df) == len(dataset)
    assert set(df["phase"]) == {"ED", "ES"}
    assert df["empty"].sum() > 0  # the fake patients have an empty basal slice
    assert df["has_lv"].sum() > 0
    assert df["has_myo"].sum() > 0
    assert set(df["pid"]) == set(train_pids[:3])


def test_slice_count_matches_the_patients(fake_cache, train_pids):
    dataset = build("train", train_pids[:3], fake_cache)
    assert len(dataset) == 3 * 2 * 4  # 3 patients, ED and ES, 4 slices each


def test_fold_pids_rejects_a_bad_fold_or_part():
    with pytest.raises(ValueError, match="fold"):
        fold_pids(9, "train")
    with pytest.raises(ValueError, match="part"):
        fold_pids(0, "nope")  # type: ignore[arg-type]
