"""Voxel-counting volumes (M1-T1, S1-01).

Pure functions only: nothing in `hearttwin.metrics` reads a file or a config.

Axis and spacing order follow the M0 Data Contract: masks are `(Z, H, W)` and
spacing is `(dz, dy, dx)` in millimetres, where `dz` is the **slice spacing**
taken from the NIfTI header, never the slice thickness. Using the thickness on
10 mm-spaced ACDC scans halves every volume, which is the first bug the phantom
tests look for.

ACDC label convention: 0 background, 1 RV, 2 MYO, 3 LV.
"""

from __future__ import annotations

import numpy as np

#: ACDC foreground labels. Used by every module that reads a mask.
LABELS: dict[str, int] = {"RV": 1, "MYO": 2, "LV": 3}

BACKGROUND: int = 0

#: The only values a valid ACDC-style mask may contain.
VALID_LABELS: frozenset[int] = frozenset({0, 1, 2, 3})

MM3_PER_ML: float = 1000.0


def validate_spacing(spacing: tuple[float, float, float]) -> tuple[float, float, float]:
    """Return the spacing as a 3-tuple of floats, or raise ValueError.

    A non-positive or non-finite spacing is a header-reading bug, not a patient
    property, so it fails loudly rather than producing a zero volume.
    """
    values = tuple(float(v) for v in spacing)
    if len(values) != 3:
        raise ValueError(f"spacing must have 3 values (dz, dy, dx), got {spacing!r}")
    for name, v in zip(("dz", "dy", "dx"), values, strict=True):
        if not np.isfinite(v) or v <= 0:
            raise ValueError(f"spacing {name}={v!r} must be finite and > 0 (spacing={spacing!r})")
    return values  # type: ignore[return-value]


def validate_mask(mask: np.ndarray) -> np.ndarray:
    """Return the mask as an integer array, or raise ValueError.

    Rejects any value outside {0, 1, 2, 3}: a float mask that has been
    interpolated with a bilinear kernel, or a model output with 4+ classes,
    would otherwise be counted silently.
    """
    arr = np.asarray(mask)
    if arr.ndim != 3:
        raise ValueError(f"mask must be 3D (Z, H, W), got shape {arr.shape}")
    if arr.size == 0:
        raise ValueError("mask is empty")
    if not np.issubdtype(arr.dtype, np.integer):
        if not np.all(arr == np.rint(arr)):
            raise ValueError(
                f"mask dtype {arr.dtype} holds non-integer values; masks must be labels, not probabilities"
            )
        arr = np.rint(arr).astype(np.int16)
    present = set(np.unique(arr).tolist())
    unexpected = present - VALID_LABELS
    if unexpected:
        raise ValueError(f"mask holds labels outside {sorted(VALID_LABELS)}: {sorted(unexpected)}")
    return arr


def voxel_volume_ml(spacing: tuple[float, float, float]) -> float:
    """Volume of one voxel in millilitres."""
    dz, dy, dx = validate_spacing(spacing)
    return dz * dy * dx / MM3_PER_ML


def label_volume_ml(mask: np.ndarray, spacing: tuple[float, float, float], label: int) -> float:
    """Volume of one label in millilitres: N_voxels x dz x dy x dx / 1000.

    No rounding happens here; rounding belongs at display time only.
    """
    if int(label) not in VALID_LABELS:
        raise ValueError(f"label {label!r} is not one of {sorted(VALID_LABELS)}")
    arr = validate_mask(mask)
    n = int(np.count_nonzero(arr == int(label)))
    return n * voxel_volume_ml(spacing)


def label_voxel_counts(mask: np.ndarray) -> dict[int, int]:
    """Voxel count per label present in the mask, including background."""
    arr = validate_mask(mask)
    labels, counts = np.unique(arr, return_counts=True)
    return {int(k): int(v) for k, v in zip(labels, counts, strict=True)}


def structure_volumes_ml(mask: np.ndarray, spacing: tuple[float, float, float]) -> dict[str, float]:
    """Volume in mL for RV, MYO and LV. A structure absent from the mask gives 0.0."""
    arr = validate_mask(mask)
    per_voxel = voxel_volume_ml(spacing)
    return {name: int(np.count_nonzero(arr == value)) * per_voxel for name, value in LABELS.items()}
