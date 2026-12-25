"""Reconstruct inspectable evidence from M8's development bundles, without retraining."""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

import nibabel as nib
import numpy as np
from PIL import Image
from pydantic import BaseModel, ConfigDict, Field, model_validator
from skimage.measure import find_contours

from hearttwin.io.nifti import read_volume
from hearttwin.mesh.surface import compute_heart_center_mm
from hearttwin.metrics.function import ejection_fraction_pct, ventricle_function
from hearttwin.metrics.volumes import LABELS, validate_spacing
from hearttwin.regional.features import analyze_masks

ROOT = Path(__file__).resolve().parents[3]
BUNDLES = ROOT / "viewer" / "bundles"
UNITS = {"edv": "mL", "esv": "mL", "sv": "mL/beat", "ef": "%", "co": "L/min"}


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, allow_inf_nan=False)


class Volumes(Record):
    """One chamber, one acquisition window. A supplied HR must be from that window."""

    edv_ml: float = Field(gt=0)
    esv_ml: float = Field(ge=0)
    hr_bpm: float | None = Field(default=None, gt=0)
    rate_source: str | None = Field(default=None, min_length=1)

    @model_validator(mode="after")
    def check_pair(self):
        if self.esv_ml > self.edv_ml:
            raise ValueError("ESV exceeds EDV")
        if (self.hr_bpm is None) != (self.rate_source is None):
            raise ValueError("matched HR and its source are required together")
        return self

    def metrics(self) -> dict[str, float | None]:
        sv = self.edv_ml - self.esv_ml
        return dict(
            edv=self.edv_ml,
            esv=self.esv_ml,
            sv=sv,
            ef=ejection_fraction_pct(self.edv_ml, self.esv_ml),
            co=None if self.hr_bpm is None else self.hr_bpm * sv / 1000,
        )


class Phase(Record):
    frame: int
    image: str
    mask: str
    mesh: str
    # One entry per source slice. Coordinates are pixel centres, x then y.
    outlines: list[dict[str, list[list[list[float]]]]]
    support: dict[int, dict[int, list[list[int]]]]
    excluded: list[dict]


class CaseResult(Record):
    schema_version: Literal["case-1"] = "case-1"
    participant: str
    session: str
    protocol: str = "ACDC cine"
    modality: str = "MRI"
    acquisition_time: datetime | None = None
    posture: str | None = None
    workload_w: float | None = None
    generated_at: datetime
    source: str
    model_version: str
    origin: Literal["image-derived"] = "image-derived"
    validation: str = "development OOF / research only"
    uncertainty: float | None = None
    quality: list[str]
    units: dict[str, str] = UNITS
    unavailable: dict[str, str]
    spacing_mm: tuple[float, float, float]
    affine_xyz: list[list[float]]
    center_zyx_mm: list[float]
    shape_zyx: tuple[int, int, int]
    chambers: dict[str, dict[str, float | None]]
    phases: dict[str, Phase]
    segments: dict[str, dict]


def phase_evidence(out, phase, frame, mesh, image, mask, mapping, excluded):
    lo, hi = np.percentile(image, [0.5, 99.8])
    if not np.isfinite(image).all() or hi <= lo:
        raise ValueError("Invalid MRI intensity window")
    pixels = np.clip((image - lo) * 255 / (hi - lo), 0, 255).astype(np.uint8)
    outlines = []
    for z, plane in enumerate(mask):
        Image.fromarray(pixels[z]).save(out / f"{phase}-{z}.png")
        outlines.append(
            {
                name: [line[:, ::-1].tolist() for line in find_contours(plane == value, 0.5)]
                for name, value in LABELS.items()
            }
        )
    support = {}
    for sl in mapping.thickness.slices:
        labels = mapping.slice_segments[sl.slice_idx]
        for seg in np.unique(labels):
            support.setdefault(int(seg), {})[sl.slice_idx] = sl.points[labels == seg, ::-1].tolist()
    return Phase(
        frame=frame,
        image=f"mri_{phase}.nii.gz",
        mask=f"mask_model_{phase}.nii.gz",
        mesh=mesh,
        outlines=outlines,
        support=support,
        excluded=excluded,
    )


def build_case(pid: str) -> CaseResult:
    if not re.fullmatch(r"patient(?:00[1-9]|0[1-9][0-9]|100)", pid):
        raise ValueError("ACDC development IDs only")
    from hearttwin.seg.oof import assert_heldout

    folder = BUNDLES / pid
    bundle = json.loads((folder / "bundle.json").read_text())
    p, t = bundle["patient"], bundle["temporal"]
    if p["pid"] != pid or p["split"] != "train" or not 0 <= p["ed_frame"] < p["es_frame"] < p["n_frames"]:
        raise ValueError("Check participant, split or ED/ES frame order")
    assert_heldout(pid, p["holdout_fold"])
    source = bundle["modes"]["model"]["provenance"]
    if source != "model:oof_baseline_5fold":
        raise ValueError("Expected baseline_5fold saved OOF masks")
    pred = ROOT / "outputs/pred/baseline_5fold"
    manifest = json.loads((pred / "manifest.json").read_text())
    rows = [r for r in manifest["patients"] if r["pid"] == pid]
    if (
        len(rows) != 1
        or rows[0]["fold"] != p["holdout_fold"]
        or rows[0]["checkpoint"] != manifest["checkpoints"][str(p["holdout_fold"])]
    ):
        raise ValueError("OOF manifest mismatch")
    images, masks, meshes = {}, {}, {}
    spacing = validate_spacing(p["spacing_mm"])
    reference = None
    for phase in ("ed", "es"):
        frame = p[phase + "_frame"]
        idx = t["frame_indices"].index(frame)
        meshes[phase] = t["glb_frames"][idx]
        if meshes[phase] != f"bundles/{pid}/frame_{idx:02}.glb" or not (ROOT / "viewer" / meshes[phase]).is_file():
            raise ValueError("Missing matching M4 surface")
        saved = f"{pid}_frame{frame + 1:02}_pred.nii.gz"
        if saved not in rows[0]["files"]:
            raise ValueError("Prediction frame absent from manifest")
        paths = [folder / f"mri_{phase}.nii.gz", folder / f"mask_model_{phase}.nii.gz", pred / saved]
        for path in paths:
            header = nib.load(path).header
            if not isinstance(header, nib.Nifti1Header) or header.get_xyzt_units()[0] not in ("mm", "unknown"):
                raise ValueError("Expected ACDC millimetres")
        image, mask, original = map(read_volume, paths)
        if not np.array_equal(mask.data, original.data):
            raise ValueError("Bundle differs from saved prediction")
        if reference is None:
            reference = image
        for vol in (image, mask, original):
            if (
                vol.data.shape != reference.data.shape
                or not np.allclose(vol.affine, reference.affine)
                or not np.allclose(validate_spacing(vol.spacing), spacing, atol=0.000051)
                or not np.allclose(vol.spacing, reference.spacing)
            ):
                raise ValueError("Incompatible grids or spacing")
        images[phase], masks[phase] = image.data, mask.data
    if reference is None:
        raise ValueError("Missing MRI reference grid")
    spacing = reference.spacing
    chambers = {}
    for name in ("LV", "RV"):
        v = ventricle_function(masks["ed"], masks["es"], spacing, LABELS[name])
        if not v["esv_ml"]:
            raise ValueError(f"Missing ES {name} contour")
        chambers[name] = Volumes(edv_ml=v["edv_ml"], esv_ml=v["esv_ml"]).metrics()
        for phase in ("ed", "es"):
            idx = t["frame_indices"].index(p[phase + "_frame"])
            if not np.isclose(t[f"v_{name.lower()}_ml"][idx], v[phase + "v_ml"], atol=0.01):
                raise ValueError("Cine volume disagrees with source mask")
    reg = analyze_masks(masks["ed"], masks["es"], spacing, pid=pid, source=source, affine=reference.affine)
    regional = reg.to_dict()
    out = folder / "research"
    out.mkdir(exist_ok=True)
    phases = {
        key: phase_evidence(
            out, key, p[key + "_frame"], meshes[key], images[key], masks[key], mapping, regional["exclusions"][key]
        )
        for key, mapping in (("ed", reg.segment_map_ed), ("es", reg.segment_map_es))
    }
    result = CaseResult(
        participant=pid,
        session=pid + "-cine",
        generated_at=datetime.now(UTC),
        source=source,
        model_version=rows[0]["checkpoint"].replace(chr(92), "/").split("/")[-2],
        quality=t["qc_flags"],
        spacing_mm=spacing,
        affine_xyz=reference.affine.tolist(),
        center_zyx_mm=compute_heart_center_mm(masks["ed"], spacing).tolist(),
        shape_zyx=reference.data.shape,
        unavailable={
            "co": "No matched heart rate",
            "exercise": "No paired exercise acquisition",
            "flow": "No measured vessel or velocity field",
            "time": "Frame duration unknown",
        },
        chambers=chambers,
        phases=phases,
        segments=regional["segments"],
    )
    (out / "case.json").write_text(result.model_dump_json(), encoding="utf8")
    return result
