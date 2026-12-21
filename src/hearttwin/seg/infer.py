"""Inference: patient in, mask on the scanner's own grid out (M2-T2, S2-14).

The order matters and is the spec's (section 5):

    slice -> softmax at 1.5 mm -> resample the **probabilities** to the native
    spacing -> argmax

Resampling the probabilities rather than the labels is what keeps the boundary
smooth. Nearest-neighbour on a label map at this scale produces a staircased
edge and costs real Dice, and it cannot represent "this pixel is 60% LV".
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import torch
from scipy.ndimage import zoom

from hearttwin.io.nifti import write_volume
from hearttwin.seg.model import N_CLASSES, build_model, resolve_device
from hearttwin.seg.preprocess import PreparedPatient, pad_to_multiple_2d

REPO = Path(__file__).resolve().parents[3]
DEFAULT_PRED_DIR = REPO / "outputs" / "pred"


@torch.no_grad()
def predict_probabilities(
    model: torch.nn.Module,
    volume: np.ndarray,
    device: torch.device | str = "cpu",
    pad_multiple: int = 32,
    batch_size: int = 8,
) -> np.ndarray:
    """Softmax probabilities for one volume, at the volume's own (prepared) spacing.

    Returns `(Z, C, H, W)` float32, cropped back to the input's H and W.
    """
    model.eval()
    device = torch.device(device)
    model.to(device)

    arr = np.asarray(volume, dtype=np.float32)
    z, h, w = arr.shape
    padded = np.stack([pad_to_multiple_2d(arr[i], pad_multiple, 0.0)[0] for i in range(z)])
    _, pads = pad_to_multiple_2d(arr[0], pad_multiple, 0.0)
    (top, bottom), (left, right) = pads

    out = np.empty((z, N_CLASSES, h, w), dtype=np.float32)
    for start in range(0, z, batch_size):
        chunk = padded[start : start + batch_size]
        batch = torch.as_tensor(chunk, dtype=torch.float32, device=device).unsqueeze(1)
        probs = torch.softmax(model(batch), dim=1).cpu().numpy()
        bottom_idx = probs.shape[2] - bottom if bottom else probs.shape[2]
        right_idx = probs.shape[3] - right if right else probs.shape[3]
        out[start : start + len(chunk)] = probs[:, :, top:bottom_idx, left:right_idx]
    return out


def probabilities_to_native(
    probs: np.ndarray,
    from_spacing: tuple[float, float, float],
    to_spacing: tuple[float, float, float],
    target_shape: tuple[int, int, int],
) -> np.ndarray:
    """Resample `(Z, C, H, W)` probabilities back to the native in-plane spacing.

    Each class channel is resampled with bilinear interpolation, then the shape
    is trimmed or padded to `target_shape` to absorb the half-pixel that
    rounding can leave behind.
    """
    z, c, h, w = probs.shape
    _, target_h, target_w = target_shape
    factors = (1.0, 1.0, from_spacing[1] / to_spacing[1], from_spacing[2] / to_spacing[2])

    resampled = zoom(probs, factors, order=1, mode="nearest") if factors[2:] != (1.0, 1.0) else probs.copy()

    out = np.zeros((z, c, target_h, target_w), dtype=np.float32)
    out[:, 0] = 1.0  # anything outside the resampled extent is background
    hh = min(resampled.shape[2], target_h)
    ww = min(resampled.shape[3], target_w)
    out[:, :, :hh, :ww] = resampled[:, :, :hh, :ww]
    return out


def predict_patient(
    model: torch.nn.Module,
    prepared: PreparedPatient,
    device: torch.device | str = "cpu",
    native: bool = True,
) -> dict[str, np.ndarray]:
    """Predicted masks (and probabilities) for one prepared patient, both phases."""
    result: dict[str, np.ndarray] = {}
    for phase, image in (("ED", prepared.image_ed), ("ES", prepared.image_es)):
        probs = predict_probabilities(model, image, device)
        if native:
            probs = probabilities_to_native(
                probs, prepared.spacing, prepared.original_spacing, prepared.original_shape
            )
        result[f"prob_{phase}"] = probs
        result[f"mask_{phase}"] = np.argmax(probs, axis=1).astype(np.uint8)
    return result


def load_checkpoint(path: str | Path, device: torch.device | str = "cpu") -> tuple[torch.nn.Module, dict]:
    """Rebuild the model recorded in a checkpoint and load its weights."""
    state = torch.load(str(path), map_location=device, weights_only=False)
    model = build_model(state.get("model_cfg", {}))
    model.load_state_dict(state["model_state"])
    model.to(device)
    model.eval()
    return model, state


def infer_patient_to_nifti(
    pid: str,
    checkpoint: str | Path,
    root: str | Path,
    out_dir: str | Path | None = None,
    device: str | None = None,
    save_probabilities: bool = False,
) -> list[Path]:
    """Predict one patient and write the masks as NIfTI with the source affine."""
    from hearttwin.io.acdc import load_patient
    from hearttwin.seg.preprocess import prepare_patient

    dev = resolve_device(device)
    model, state = load_checkpoint(checkpoint, dev)
    run_id = state.get("run_id", "unknown")

    patient = load_patient(pid, root)
    prepared = prepare_patient(patient, state.get("target_spacing", 1.5))
    predicted = predict_patient(model, prepared, dev, native=True)

    directory = Path(out_dir) if out_dir else DEFAULT_PRED_DIR / str(run_id)
    directory.mkdir(parents=True, exist_ok=True)

    written: list[Path] = []
    for phase, frame in (("ED", patient.ed + 1), ("ES", patient.es + 1)):
        mask = predicted[f"mask_{phase}"]
        path = directory / f"{pid}_frame{frame:02d}_pred.nii.gz"
        # spacing must be passed explicitly: ACDC's affine carries no voxel size.
        written.append(write_volume(path, mask, patient.affine, dtype=np.uint8, spacing=patient.spacing))
        if save_probabilities:
            prob_path = directory / f"{pid}_frame{frame:02d}_prob.npz"
            np.savez_compressed(prob_path, prob=predicted[f"prob_{phase}"].astype(np.float16))
            written.append(prob_path)
    return written
