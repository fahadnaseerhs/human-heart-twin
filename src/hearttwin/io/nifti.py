"""NIfTI reading with spacing taken from the header."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import nibabel as nib
import numpy as np


@dataclass(frozen=True)
class Volume:
    """A volume in the package axis order.

    data: (Z, H, W) for a 3D image, (T, Z, H, W) for a 4D cine.
    spacing: (dz, dy, dx) in mm. dz is the slice spacing (pixdim[3]), never the slice thickness.
    affine: 4x4 voxel-to-world matrix of the source file, kept for writing predictions back.
    """

    data: np.ndarray
    spacing: tuple[float, float, float]
    affine: np.ndarray


def write_volume(
    path: str | Path,
    data: np.ndarray,
    affine: np.ndarray,
    dtype=np.uint8,
    spacing: tuple[float, float, float] | None = None,
) -> Path:
    """Write a `(Z, H, W)` array back to NIfTI with the source affine and spacing.

    The inverse of `read_volume`'s axis transpose, so a prediction lands on the
    same grid as the image it came from and any viewer overlays it correctly
    (M0 Data Contract section 4).

    `spacing` is `(dz, dy, dx)` in mm and **must be passed for ACDC**. ACDC's
    affine is a bare unit matrix with axis flips -- it encodes no voxel size at
    all, and the real spacing lives only in the header's `pixdim`. Letting
    nibabel derive `pixdim` from such an affine writes 1 mm isotropic, and every
    volume computed from the file afterwards comes out about 24x too small. That
    is the spacing bug, reappearing at the point where we write a file instead
    of where we read one.

    When `spacing` is omitted it is taken from the norms of the affine's columns,
    which is right for a file whose affine does carry its scale.
    """
    arr = np.asarray(data)
    if arr.ndim != 3:
        raise ValueError(f"expected a 3D (Z, H, W) array, got shape {arr.shape}")
    out = np.ascontiguousarray(np.transpose(arr, (2, 1, 0)), dtype=dtype)

    affine = np.asarray(affine, dtype=np.float64)
    img = nib.Nifti1Image(out, affine)

    if spacing is None:
        dx, dy, dz = (float(v) for v in np.linalg.norm(affine[:3, :3], axis=0))
    else:
        dz, dy, dx = (float(v) for v in spacing)
    for name, v in (("dz", dz), ("dy", dy), ("dx", dx)):
        if not np.isfinite(v) or v <= 0:
            raise ValueError(f"spacing {name}={v!r} must be finite and > 0")
    # nibabel order is (x, y, z), the reverse of the package's (dz, dy, dx).
    img.header.set_zooms((dx, dy, dz))

    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    nib.save(img, str(path))
    return path


def read_volume(path: str | Path, dtype=np.float32) -> Volume:
    img = nib.load(str(path))
    zooms = img.header.get_zooms()
    # nibabel stores (X, Y, Z[, T]); the package uses (Z, H, W) = (Z, Y, X).
    arr = np.asarray(img.dataobj)
    if arr.ndim == 3:
        data = np.transpose(arr, (2, 1, 0))
        dx, dy, dz = (float(z) for z in zooms[:3])
    elif arr.ndim == 4:
        data = np.transpose(arr, (3, 2, 1, 0))
        dx, dy, dz = (float(z) for z in zooms[:3])
    else:
        raise ValueError(f"{path}: expected 3D or 4D, got shape {arr.shape}")
    return Volume(
        data=np.ascontiguousarray(data, dtype=dtype),
        spacing=(dz, dy, dx),
        affine=np.asarray(img.affine, dtype=np.float64),
    )
