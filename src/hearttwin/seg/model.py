"""The segmentation network and its loss (M2-T2, S2-09 / S2-10).

Baseline: a 2D U-Net with a ResNet34 encoder initialised from ImageNet, four
output classes (background, RV, MYO, LV). `segmentation_models_pytorch` adapts
the first convolution to a single input channel by summing the RGB weights, so
the pretrained features survive the change.
"""

from __future__ import annotations

import warnings
from typing import Any

import segmentation_models_pytorch as smp
import torch
from monai.losses import DiceCELoss

N_CLASSES: int = 4


def build_model(cfg: dict[str, Any] | None = None) -> torch.nn.Module:
    """Build the U-Net from the `model` block of a config.

    If the ImageNet weights cannot be fetched (no network on the training box),
    the model is built from scratch and a warning says so, because "we used
    pretrained weights" must never end up in the write-up untested.
    """
    cfg = dict(cfg or {})
    encoder = cfg.get("encoder", "resnet34")
    weights = cfg.get("encoder_weights", "imagenet")
    in_channels = int(cfg.get("in_channels", 1))
    classes = int(cfg.get("classes", N_CLASSES))

    try:
        return smp.Unet(
            encoder_name=encoder,
            encoder_weights=weights,
            in_channels=in_channels,
            classes=classes,
        )
    except Exception as exc:  # offline, or a cache miss on the weights
        if weights is None:
            raise
        warnings.warn(
            f"could not load '{weights}' weights for {encoder} ({type(exc).__name__}: {exc}); "
            "building the encoder from scratch. Record this in the run notes: it is not the baseline.",
            RuntimeWarning,
            stacklevel=2,
        )
        return smp.Unet(encoder_name=encoder, encoder_weights=None, in_channels=in_channels, classes=classes)


def build_loss(cfg: dict[str, Any] | None = None) -> torch.nn.Module:
    """Dice + cross-entropy, foreground classes only.

    `include_background=False` keeps the Dice term from being dominated by the
    background class, which is over 90% of every slice. Cross-entropy still
    sees all four classes, which is what keeps the gradients healthy early on.
    """
    cfg = dict(cfg or {})
    return DiceCELoss(
        to_onehot_y=True,
        softmax=True,
        include_background=bool(cfg.get("include_background", False)),
        lambda_dice=float(cfg.get("lambda_dice", 1.0)),
        lambda_ce=float(cfg.get("lambda_ce", 1.0)),
    )


def count_parameters(model: torch.nn.Module) -> int:
    return sum(p.numel() for p in model.parameters() if p.requires_grad)


def resolve_device(requested: str | None = None) -> torch.device:
    if requested:
        return torch.device(requested)
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")
