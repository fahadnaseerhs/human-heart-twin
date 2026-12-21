"""MONAI dictionary transforms for the 2D slice pipeline (M2-T1, S2-05).

Image and label move together through every spatial transform, with
`mode=("bilinear", "nearest")` so a label is never interpolated into a value
that is not a class.

**No flips in the baseline.** The heart has a fixed left-right layout in a
short-axis view: the right ventricle is always on the same side of the left.
A horizontal flip teaches the network that mirror-image anatomy is normal,
which makes RV/LV confusion more likely rather than less. E05 tests whether
that reasoning holds.
"""

from __future__ import annotations

from monai.transforms import (
    Compose,
    Rand2DElasticd,
    RandAdjustContrastd,
    RandAffined,
    RandGaussianNoised,
    RandGaussianSmoothd,
    SpatialPadd,
)

KEYS = ("image", "label")
MODES = ("bilinear", "nearest")


def train_transforms(patch: int = 224, seed: int | None = None) -> Compose:
    """Training augmentation, exactly the M2 Training Spec section 4 table.

    | transform      | parameters                                   | p   |
    |----------------|----------------------------------------------|-----|
    | random affine  | rotation +/-30 deg, scale 0.85-1.25, shift 10 px | 0.7 |
    | elastic 2D     | small deformation                            | 0.2 |
    | Gaussian noise | sigma 0.01-0.1                               | 0.2 |
    | contrast gamma | 0.7-1.5                                      | 0.3 |
    | Gaussian blur  | sigma 0.5-1.0                                | 0.2 |
    """
    transforms = Compose(
        [
            SpatialPadd(keys=KEYS, spatial_size=(patch, patch), mode="constant"),
            RandAffined(
                keys=KEYS,
                prob=0.7,
                rotate_range=(0.5235987755982988,),  # 30 degrees in radians
                scale_range=((-0.15, 0.25),) * 2,  # 0.85x to 1.25x
                translate_range=((-10, 10),) * 2,
                mode=MODES,
                padding_mode="zeros",
            ),
            Rand2DElasticd(
                keys=KEYS,
                prob=0.2,
                spacing=(24, 24),
                magnitude_range=(1.0, 2.0),
                mode=MODES,
                padding_mode="zeros",
            ),
            RandGaussianNoised(keys=["image"], prob=0.2, mean=0.0, std=0.1),
            RandAdjustContrastd(keys=["image"], prob=0.3, gamma=(0.7, 1.5)),
            RandGaussianSmoothd(keys=["image"], prob=0.2, sigma_x=(0.5, 1.0), sigma_y=(0.5, 1.0)),
        ]
    )
    if seed is not None:
        transforms.set_random_state(seed=seed)
    return transforms


def val_transforms(patch: int | None = 224) -> Compose:
    """Validation: geometry only. Pad up to the patch size, never augment.

    `patch=None` leaves the slice at its own size; the dataset then pads it to
    a multiple of 32, which is what inference does.
    """
    if patch is None:
        return Compose([])
    return Compose([SpatialPadd(keys=KEYS, spatial_size=(patch, patch), mode="constant")])
