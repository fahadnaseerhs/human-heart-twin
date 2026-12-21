"""The 1D convolutional network (S12-07), and the head swap that makes the experiment possible.

Family: an xresnet1d — a ResNet with a three-convolution stem, 1D bottleneck
blocks, and concat pooling (average **and** max) before the classifier. This is
the family that tops the PTB-XL benchmark `[Strodthoff2021]`, and it is written
out here rather than imported from fastai so that the architecture is in the
repository, versioned, and identical between the pretraining run on Colab and
the evaluation run on the laptop.

The transfer step is :func:`swap_head`. Pretraining learns six CODE labels;
fine-tuning predicts five PTB-XL superclasses. Everything but the final linear
layer carries over, and the control model is **the same class with the same
arguments**, initialised from scratch. That is the whole experiment: one
difference, stated in one function call.
"""

from __future__ import annotations

from typing import Any, Sequence

import torch
from torch import nn

from hearttwin.ecg.spec import N_LEADS, n_labels

#: Block counts per stage for the named sizes. 'r1d34' is the working default:
#: it trains in a Colab session and is within a point of the deeper variants on
#: PTB-XL. 'r1d101' is the benchmark's strongest and is there for the stretch.
DEPTHS: dict[str, tuple[int, ...]] = {
    "r1d18": (2, 2, 2, 2),
    "r1d34": (3, 4, 6, 3),
    "r1d50": (3, 4, 6, 3),
    "r1d101": (3, 4, 23, 3),
}

#: Which sizes use the bottleneck block.
BOTTLENECK: frozenset[str] = frozenset({"r1d50", "r1d101"})


def _conv(in_ch: int, out_ch: int, kernel: int = 5, stride: int = 1) -> nn.Conv1d:
    return nn.Conv1d(in_ch, out_ch, kernel_size=kernel, stride=stride, padding=kernel // 2, bias=False)


class BasicBlock1d(nn.Module):
    expansion = 1

    def __init__(self, in_ch: int, planes: int, stride: int = 1, kernel: int = 5, drop: float = 0.0) -> None:
        super().__init__()
        self.conv1 = _conv(in_ch, planes, kernel, stride)
        self.bn1 = nn.BatchNorm1d(planes)
        self.conv2 = _conv(planes, planes, kernel)
        self.bn2 = nn.BatchNorm1d(planes)
        self.act = nn.ReLU(inplace=True)
        self.drop = nn.Dropout(drop) if drop > 0 else nn.Identity()
        self.down = None
        if stride != 1 or in_ch != planes * self.expansion:
            self.down = nn.Sequential(
                nn.Conv1d(in_ch, planes * self.expansion, kernel_size=1, stride=stride, bias=False),
                nn.BatchNorm1d(planes * self.expansion),
            )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        identity = x if self.down is None else self.down(x)
        out = self.act(self.bn1(self.conv1(x)))
        out = self.drop(out)
        out = self.bn2(self.conv2(out))
        return self.act(out + identity)


class Bottleneck1d(nn.Module):
    expansion = 4

    def __init__(self, in_ch: int, planes: int, stride: int = 1, kernel: int = 5, drop: float = 0.0) -> None:
        super().__init__()
        out_ch = planes * self.expansion
        self.conv1 = nn.Conv1d(in_ch, planes, kernel_size=1, bias=False)
        self.bn1 = nn.BatchNorm1d(planes)
        self.conv2 = _conv(planes, planes, kernel, stride)
        self.bn2 = nn.BatchNorm1d(planes)
        self.conv3 = nn.Conv1d(planes, out_ch, kernel_size=1, bias=False)
        self.bn3 = nn.BatchNorm1d(out_ch)
        self.act = nn.ReLU(inplace=True)
        self.drop = nn.Dropout(drop) if drop > 0 else nn.Identity()
        self.down = None
        if stride != 1 or in_ch != out_ch:
            self.down = nn.Sequential(
                nn.Conv1d(in_ch, out_ch, kernel_size=1, stride=stride, bias=False),
                nn.BatchNorm1d(out_ch),
            )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        identity = x if self.down is None else self.down(x)
        out = self.act(self.bn1(self.conv1(x)))
        out = self.act(self.bn2(self.conv2(out)))
        out = self.drop(out)
        out = self.bn3(self.conv3(out))
        return self.act(out + identity)


class ConcatPool1d(nn.Module):
    """Average and max pooling, concatenated. Doubles the feature width.

    An ECG abnormality can be a sustained change (average finds it) or a single
    ectopic beat in ten seconds (max finds it). Taking both costs one extra
    linear row and stops the architecture from choosing between them.
    """

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return torch.cat([x.mean(dim=-1), x.amax(dim=-1)], dim=1)


class XResNet1d(nn.Module):
    """A 1D ResNet for 12-lead ECG.

    Input ``(batch, 12, samples)``, output ``(batch, n_out)`` **logits** — the
    loss applies the sigmoid, so nothing here hides the fact that the task is
    multi-label.
    """

    def __init__(
        self,
        size: str = "r1d34",
        n_out: int = 6,
        in_channels: int = N_LEADS,
        widths: Sequence[int] = (64, 128, 256, 512),
        kernel: int = 5,
        stem_kernel: int = 7,
        drop: float = 0.0,
        head_drop: float = 0.5,
    ) -> None:
        super().__init__()
        if size not in DEPTHS:
            raise ValueError(f"unknown size {size!r}; expected one of {sorted(DEPTHS)}")
        self.size = size
        self.n_out = int(n_out)
        block = Bottleneck1d if size in BOTTLENECK else BasicBlock1d
        depths = DEPTHS[size]

        stem_widths = (32, 32, 64)
        stem: list[nn.Module] = []
        channels = in_channels
        for position, width in enumerate(stem_widths):
            stem += [
                nn.Conv1d(channels, width, kernel_size=stem_kernel, stride=2 if position == 0 else 1,
                          padding=stem_kernel // 2, bias=False),
                nn.BatchNorm1d(width),
                nn.ReLU(inplace=True),
            ]
            channels = width
        stem.append(nn.MaxPool1d(kernel_size=3, stride=2, padding=1))
        self.stem = nn.Sequential(*stem)

        stages: list[nn.Module] = []
        for position, (width, count) in enumerate(zip(widths, depths, strict=True)):
            blocks = []
            for b in range(count):
                stride = 1 if (position == 0 and b == 0) else (2 if b == 0 else 1)
                blocks.append(block(channels, width, stride=stride, kernel=kernel, drop=drop))
                channels = width * block.expansion
            stages.append(nn.Sequential(*blocks))
        self.stages = nn.Sequential(*stages)

        self.pool = ConcatPool1d()
        self.features = channels * 2
        self.head = nn.Sequential(
            nn.BatchNorm1d(self.features),
            nn.Dropout(head_drop) if head_drop > 0 else nn.Identity(),
            nn.Linear(self.features, self.n_out),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.stem(x)
        x = self.stages(x)
        x = self.pool(x)
        return self.head(x)

    def encoder_state(self) -> dict[str, torch.Tensor]:
        """Everything except the head — what transfers between the two runs."""
        return {k: v for k, v in self.state_dict().items() if not k.startswith("head.")}


def build_model(cfg: dict[str, Any] | None = None) -> XResNet1d:
    """Build the network from a config's ``model`` block."""
    cfg = dict(cfg or {})
    target = cfg.get("target", "code6")
    n_out = int(cfg.get("n_out", 0)) or n_labels(target)
    return XResNet1d(
        size=str(cfg.get("size", "r1d34")),
        n_out=n_out,
        in_channels=int(cfg.get("in_channels", N_LEADS)),
        kernel=int(cfg.get("kernel", 5)),
        stem_kernel=int(cfg.get("stem_kernel", 7)),
        drop=float(cfg.get("drop", 0.0)),
        head_drop=float(cfg.get("head_drop", 0.5)),
    )


def swap_head(model: XResNet1d, n_out: int) -> XResNet1d:
    """Replace the classifier with a fresh one of `n_out` units, in place.

    This is step S12-11. The encoder keeps its pretrained weights; the head is
    new because the label sets differ — CODE has six rhythm and conduction
    labels, PTB-XL five diagnostic superclasses, and no column means the same
    thing in both.
    """
    head_drop = next((m.p for m in model.head if isinstance(m, nn.Dropout)), 0.5)
    model.head = nn.Sequential(
        nn.BatchNorm1d(model.features),
        nn.Dropout(head_drop) if head_drop > 0 else nn.Identity(),
        nn.Linear(model.features, int(n_out)),
    )
    model.n_out = int(n_out)
    return model


def load_encoder(model: XResNet1d, checkpoint: str | Any, map_location: Any = "cpu") -> dict[str, Any]:
    """Load an encoder from a pretraining checkpoint, leaving the head untouched.

    Returns the checkpoint's own metadata so the fine-tuning run can log *which*
    pretrained weights it used — "pretrained" without a run id is not a result.
    """
    state = torch.load(checkpoint, map_location=map_location, weights_only=False)
    weights = state.get("model_state", state)
    encoder = {k: v for k, v in weights.items() if not k.startswith("head.")}
    missing, unexpected = model.load_state_dict(encoder, strict=False)
    stray = [k for k in unexpected if not k.startswith("head.")]
    if stray:
        raise SystemExit(f"checkpoint holds unexpected encoder keys: {stray[:5]}")
    not_loaded = [k for k in missing if not k.startswith("head.")]
    if not_loaded:
        raise SystemExit(f"checkpoint is missing encoder keys: {not_loaded[:5]}")
    return {
        "pretrained_run_id": state.get("run_id"),
        "pretrained_epoch": state.get("epoch"),
        "pretrained_commit": state.get("commit"),
        "pretrained_target": state.get("target"),
    }


def count_parameters(model: nn.Module) -> int:
    return sum(p.numel() for p in model.parameters() if p.requires_grad)


def resolve_device(name: str | None = None) -> torch.device:
    if name:
        return torch.device(name)
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def build_loss(cfg: dict[str, Any] | None = None, pos_weight: Any = None) -> nn.Module:
    """Multi-label BCE over logits. Five (or six) independent sigmoids, not a softmax.

    A patient can have MI *and* an ST/T change; a softmax would force the model
    to choose. ``pos_weight`` rebalances the rare labels.
    """
    cfg = dict(cfg or {})
    weight = None
    if pos_weight is not None and bool(cfg.get("pos_weight", True)):
        weight = torch.as_tensor(pos_weight, dtype=torch.float32)
    return nn.BCEWithLogitsLoss(pos_weight=weight)
