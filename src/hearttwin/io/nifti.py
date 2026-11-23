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
