"""Intensity normalisation, in-plane resampling and the preprocessed cache (M2-T1, S2-02 / S2-03).

Everything here is deterministic: the same patient always produces the same
arrays, which is what makes the cache safe and the training run reproducible.

Axis order is the M0 contract's `(Z, H, W)` with spacing `(dz, dy, dx)`. Only
the in-plane axes are resampled; `dz` is left alone, because ACDC's slice
spacing is 5-10 mm and interpolating through it would invent anatomy.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.ndimage import zoom

REPO = Path(__file__).resolve().parents[3]
CACHE_ROOT = REPO / "outputs" / "cache"

DEFAULT_TARGET_SPACING: float = 1.5
CLIP_PERCENTILES: tuple[float, float] = (0.5, 99.5)


def normalise_volume(
    img: np.ndarray,
    p_lo: float = CLIP_PERCENTILES[0],
    p_hi: float = CLIP_PERCENTILES[1],
) -> np.ndarray:
    """Clip to the 0.5-99.5 percentiles of this volume, then z-score it.

    Per volume, not per slice and not per dataset: MRI intensities have no
    absolute unit, so each scan is put on its own scale. Clipping first stops a
    single bright artefact from flattening the heart into a narrow band.

    A constant volume has no spread to divide by, so it comes back as zeros
    rather than NaNs.
    """
    arr = np.asarray(img, dtype=np.float32)
    lo, hi = np.percentile(arr, [p_lo, p_hi])
    clipped = np.clip(arr, lo, hi)
    mean = float(clipped.mean())
    std = float(clipped.std())
    if std < 1e-8:
        return np.zeros_like(clipped, dtype=np.float32)
    return ((clipped - mean) / std).astype(np.float32)


def resample_inplane(
    img: np.ndarray,
    mask: np.ndarray | None,
    spacing: tuple[float, float, float],
    target: float = DEFAULT_TARGET_SPACING,
) -> tuple[np.ndarray, np.ndarray | None, tuple[float, float, float]]:
    """Resample the in-plane axes to `target` mm. Image bilinear, mask nearest.

    Returns `(image, mask, new_spacing)`. `new_spacing` is `(dz, target, target)`:
    the slice spacing is unchanged.

    The mask must use `order=0`; any smooth interpolation would produce
    fractional labels, and rounding those back creates a one-pixel rim of the
    wrong structure all around the heart.
    """
    dz, dy, dx = (float(v) for v in spacing)
    if target <= 0:
        raise ValueError(f"target spacing must be > 0, got {target!r}")
    for name, v in (("dz", dz), ("dy", dy), ("dx", dx)):
        if not np.isfinite(v) or v <= 0:
            raise ValueError(f"spacing {name}={v!r} must be finite and > 0")

    factors = (1.0, dy / target, dx / target)
    image = np.asarray(img, dtype=np.float32)
    if abs(factors[1] - 1.0) < 1e-6 and abs(factors[2] - 1.0) < 1e-6:
        out_img = image.copy()
        out_mask = None if mask is None else np.asarray(mask).astype(np.uint8).copy()
    else:
        out_img = zoom(image, factors, order=1, mode="nearest").astype(np.float32)
        out_mask = (
            None
            if mask is None
            else zoom(np.asarray(mask).astype(np.uint8), factors, order=0, mode="nearest").astype(np.uint8)
        )
    return out_img, out_mask, (dz, float(target), float(target))


def crop_or_pad_2d(
    array: np.ndarray,
    size: int,
    offset: tuple[int, int] = (0, 0),
    pad_value: float = 0.0,
) -> np.ndarray:
    """Centre crop or pad one 2D slice to `size` x `size`, shifted by `offset`.

    Padding uses `pad_value` (0 for a z-scored image is the volume mean, and 0
    for a mask is background, so the same call is right for both).
    """
    arr = np.asarray(array)
    h, w = arr.shape[-2:]
    top = (h - size) // 2 + offset[0]
    left = (w - size) // 2 + offset[1]

    out = np.full((size, size), pad_value, dtype=arr.dtype)
    src_top, src_left = max(top, 0), max(left, 0)
    src_bottom, src_right = min(top + size, h), min(left + size, w)
    if src_bottom <= src_top or src_right <= src_left:
        return out
    dst_top, dst_left = src_top - top, src_left - left
    out[dst_top : dst_top + (src_bottom - src_top), dst_left : dst_left + (src_right - src_left)] = arr[
        src_top:src_bottom, src_left:src_right
    ]
    return out


def pad_to_multiple_2d(array: np.ndarray, multiple: int = 32, pad_value: float = 0.0) -> tuple[np.ndarray, tuple]:
    """Pad one 2D slice up to the next multiple of `multiple` on both axes.

    Returns the padded array and the `((top, bottom), (left, right))` padding,
    so inference can crop the prediction back to the original shape.
    """
    arr = np.asarray(array)
    h, w = arr.shape[-2:]
    new_h = int(np.ceil(h / multiple) * multiple)
    new_w = int(np.ceil(w / multiple) * multiple)
    pad_h, pad_w = new_h - h, new_w - w
    pads = ((pad_h // 2, pad_h - pad_h // 2), (pad_w // 2, pad_w - pad_w // 2))
    if pad_h == 0 and pad_w == 0:
        return arr.copy(), pads
    return np.pad(arr, pads, mode="constant", constant_values=pad_value), pads


def foreground_extent(mask: np.ndarray) -> tuple[int, int]:
    """In-plane height and width of the foreground bounding box, in pixels.

    Used to check that a 224 px window cannot cut the heart (S2-04).
    """
    arr = np.asarray(mask)
    rows = np.any(arr > 0, axis=(0, 2)) if arr.ndim == 3 else np.any(arr > 0, axis=1)
    cols = np.any(arr > 0, axis=(0, 1)) if arr.ndim == 3 else np.any(arr > 0, axis=0)
    if not rows.any() or not cols.any():
        return 0, 0
    r = np.where(rows)[0]
    c = np.where(cols)[0]
    return int(r[-1] - r[0] + 1), int(c[-1] - c[0] + 1)


# ------------------------------------------------------------------ cache ----


def cache_dir(target_spacing: float = DEFAULT_TARGET_SPACING, root: Path = CACHE_ROOT) -> Path:
    """Cache folder whose name carries the target spacing, so two spacings never mix."""
    tag = f"{target_spacing:.2f}".replace(".", "p")
    return Path(root) / f"seg_{tag}mm"


@dataclass(frozen=True)
class PreparedPatient:
    """One patient, resampled and normalised once, ready to be sliced.

    `original_spacing` and `original_shape` are kept so M2-T2 inference can put
    a prediction back on the scanner's own grid.
    """

    pid: str
    image_ed: np.ndarray  # (Z, H, W) float32, normalised, at target spacing
    image_es: np.ndarray
    mask_ed: np.ndarray | None  # (Z, H, W) uint8 at target spacing
    mask_es: np.ndarray | None
    spacing: tuple[float, float, float]  # (dz, target, target)
    original_spacing: tuple[float, float, float]
    original_shape: tuple[int, int, int]
    group: str | None = None

    @property
    def n_slices(self) -> int:
        return int(self.image_ed.shape[0])


def prepare_patient(patient, target_spacing: float = DEFAULT_TARGET_SPACING) -> PreparedPatient:
    """Resample and normalise one loaded `Patient`. Pure: no file access."""
    original_spacing = tuple(float(v) for v in patient.spacing)
    original_shape = tuple(int(v) for v in np.asarray(patient.img_ed).shape)

    img_ed, mask_ed, spacing = resample_inplane(
        patient.img_ed, patient.mask_ed, original_spacing, target_spacing
    )
    img_es, mask_es, _ = resample_inplane(patient.img_es, patient.mask_es, original_spacing, target_spacing)

    return PreparedPatient(
        pid=patient.pid,
        image_ed=normalise_volume(img_ed),
        image_es=normalise_volume(img_es),
        mask_ed=mask_ed,
        mask_es=mask_es,
        spacing=spacing,
        original_spacing=original_spacing,  # type: ignore[arg-type]
        original_shape=original_shape,  # type: ignore[arg-type]
        group=getattr(patient, "group", None),
    )


def write_prepared(prepared: PreparedPatient, directory: Path) -> Path:
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{prepared.pid}.npz"
    arrays: dict[str, np.ndarray] = {
        "image_ed": prepared.image_ed,
        "image_es": prepared.image_es,
        "spacing": np.asarray(prepared.spacing, dtype=np.float64),
        "original_spacing": np.asarray(prepared.original_spacing, dtype=np.float64),
        "original_shape": np.asarray(prepared.original_shape, dtype=np.int64),
    }
    if prepared.mask_ed is not None:
        arrays["mask_ed"] = prepared.mask_ed
    if prepared.mask_es is not None:
        arrays["mask_es"] = prepared.mask_es
    np.savez_compressed(path, group=np.array(prepared.group or "", dtype=object), **arrays)
    return path


def read_prepared(pid: str, directory: Path) -> PreparedPatient:
    z = np.load(Path(directory) / f"{pid}.npz", allow_pickle=True)
    return PreparedPatient(
        pid=pid,
        image_ed=z["image_ed"],
        image_es=z["image_es"],
        mask_ed=z["mask_ed"] if "mask_ed" in z.files else None,
        mask_es=z["mask_es"] if "mask_es" in z.files else None,
        spacing=tuple(float(v) for v in z["spacing"]),  # type: ignore[arg-type]
        original_spacing=tuple(float(v) for v in z["original_spacing"]),  # type: ignore[arg-type]
        original_shape=tuple(int(v) for v in z["original_shape"]),  # type: ignore[arg-type]
        group=str(z["group"]) or None,
    )


def load_prepared(
    pid: str,
    root: Path,
    target_spacing: float = DEFAULT_TARGET_SPACING,
    cache_root: Path | None = None,
    use_cache: bool = True,
) -> PreparedPatient:
    """Prepared patient from the cache, computing and caching it on a miss.

    `cache_root` defaults to the module's `CACHE_ROOT` **looked up at call time**,
    not bound at import time. That matters: a test that redirects the cache to a
    temporary folder would otherwise still read the real one, pass on a machine
    where the real cache happens to exist, and fail in CI where it does not.
    """
    directory = cache_dir(target_spacing, CACHE_ROOT if cache_root is None else cache_root)
    if use_cache and (directory / f"{pid}.npz").exists():
        return read_prepared(pid, directory)

    from hearttwin.io.acdc import load_patient

    prepared = prepare_patient(load_patient(pid, root), target_spacing)
    if use_cache:
        write_prepared(prepared, directory)
    return prepared
