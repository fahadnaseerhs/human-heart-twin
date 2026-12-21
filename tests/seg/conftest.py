"""Fixtures for the M2 dataset tests.

The dataset reads patients through the prepared cache, so these tests write
fake prepared patients straight into a temporary cache folder. Nothing touches
the real ACDC data, and the tests run anywhere, including CI.
"""

from __future__ import annotations

import numpy as np
import pytest

import phantoms
from hearttwin.seg.dataset import fold_pids
from hearttwin.seg.preprocess import PreparedPatient, cache_dir, write_prepared


def make_prepared(pid: str, n_slices: int = 4, size: int = 64, group: str = "NOR") -> PreparedPatient:
    """A small fake patient: a labelled heart on the middle slices, empty at the ends."""
    rng = np.random.default_rng(abs(hash(pid)) % (2**32))
    shape = (n_slices, size, size)
    spacing = (10.0, 1.5, 1.5)

    mask = phantoms.labelled_heart(
        lv_radius_mm=12.0, wall_mm=5.0, rv_radius_mm=12.0, shape=shape, spacing=spacing
    )
    mask[0] = 0  # an empty basal slice, as in a real scan
    mask_es = mask.copy()
    mask_es[mask_es == 3] = 2  # a smaller cavity at end systole

    image = rng.normal(0.0, 1.0, size=shape).astype(np.float32)
    return PreparedPatient(
        pid=pid,
        image_ed=image,
        image_es=image.copy(),
        mask_ed=mask,
        mask_es=mask_es,
        spacing=spacing,
        original_spacing=(10.0, 1.367, 1.367),
        original_shape=(n_slices, 70, 70),
        group=group,
    )


@pytest.fixture
def fake_cache(tmp_path):
    """Returns `make(pids) -> root`; the root is unused because the cache always hits."""

    def _make(pids, n_slices: int = 4, size: int = 64) -> tuple:
        directory = cache_dir(1.5, tmp_path / "cache")
        for i, pid in enumerate(pids):
            group = ("NOR", "DCM", "HCM", "RV", "MINF")[i % 5]
            write_prepared(make_prepared(pid, n_slices=n_slices, size=size, group=group), directory)
        return tmp_path / "data", tmp_path / "cache"

    return _make


@pytest.fixture
def train_pids():
    return fold_pids(0, "train")


@pytest.fixture
def val_pids():
    return fold_pids(0, "val")
