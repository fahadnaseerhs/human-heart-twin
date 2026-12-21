"""Build complete Heart Digital Twin MVP v1 patient bundles for the M8 viewer.

Produces ``viewer/bundles/<pid>/bundle.json`` plus:
- NIfTI MRI & mask volumes (``mri_ed.nii.gz``, ``mri_es.nii.gz``,
  ``mask_model_ed.nii.gz``, ``mask_model_es.nii.gz``,
  ``mask_expert_ed.nii.gz``, ``mask_expert_es.nii.gz``)
- M3 cine volume curves from the patient's held-out fold checkpoint (strictly OOF!)
- M4 3D beating-heart GLB sequence (``frame_00.glb`` .. ``frame_N.glb``)
  plus problem-area MYO meshes colored by AHA-16 z-scores
- M1 clinical report + Kawel-Bohm 2020 reference ranges (provenance-tagged)
- M5 regional wall thickness, thickening, AHA-16 z-scores & M5-Q04 flags
- M6 calibrated diagnosis probabilities, entropy, rules & feature attributions

Refuses test patients (``patient101``..``patient150``) unless ``--allow-test`` is passed.

    python scripts/build_patient_bundle.py --patients patient001,patient021,patient041,patient061,patient081
"""

from __future__ import annotations

import argparse
import json
import os
from dataclasses import replace
from pathlib import Path
from typing import Any

import joblib
import numpy as np

from hearttwin.diagnosis.features import extract_patient_feature_row, load_normal_reference
from hearttwin.diagnosis.rules import classify_rules
from hearttwin.io.acdc import load_patient, split_of
from hearttwin.io.cache import read_cache
from hearttwin.io.nifti import write_volume
from hearttwin.mesh.surface import export_cine_glb_sequence
from hearttwin.metrics.reference import classify_report
from hearttwin.metrics.report import clinical_report
from hearttwin.regional.features import analyze_patient
from hearttwin.regional.sources import masks_for_source
from hearttwin.seg.oof import holdout_fold
from hearttwin.temporal.cine import segment_cine, volume_curves

REPO = Path(__file__).resolve().parents[1]
VIEWER_BUNDLES = REPO / "viewer" / "bundles"

CHECKPOINTS: dict[int, Path] = {
    0: REPO / "outputs" / "checkpoints" / "dcf72c93e056486aa7cf1f61b0001c15" / "last.pt",
    1: REPO / "outputs" / "checkpoints" / "af05e236681d4959b26b1c40f42cea89" / "last.pt",
    2: REPO / "outputs" / "checkpoints" / "9efa69ac4788472bbe75a8027e8099fe" / "last.pt",
    3: REPO / "outputs" / "checkpoints" / "6da76221d4d3476a9a20000c628170f1" / "last.pt",
    4: REPO / "outputs" / "checkpoints" / "68db5563f3e840a4a9938a5a27d3173f" / "last.pt",
}


def _resolve_data_root(explicit: str | None) -> Path | None:
    if explicit:
        p = Path(explicit)
        return p if p.is_dir() else None
    env = os.environ.get("HEARTTWIN_DATA")
    if env and Path(env).is_dir():
        return Path(env)
    default = Path(r"C:\data\acdc_official")
    return default if default.is_dir() else None


def _format_clinical_payload(patient: Any, source: str) -> dict[str, Any]:
    rep = clinical_report(patient, source=source)
    classes = classify_report(rep, sex=None)
    refs = {k: v.as_dict() for k, v in classes.items()}
    return {
        "provenance": source,
        "bsa_m2": round(float(rep.bsa_m2), 3),
        "lv_edv_ml": round(float(rep.lv_edv_ml), 1),
        "lv_esv_ml": round(float(rep.lv_esv_ml), 1),
        "lv_sv_ml": round(float(rep.lv_sv_ml), 1),
        "lv_ef_pct": round(float(rep.lv_ef_pct), 1),
        "lv_edvi": round(float(rep.lv_edvi), 1),
        "lv_esvi": round(float(rep.lv_esvi), 1),
        "lv_svi": round(float(rep.lv_svi), 1),
        "rv_edv_ml": round(float(rep.rv_edv_ml), 1),
        "rv_esv_ml": round(float(rep.rv_esv_ml), 1),
        "rv_sv_ml": round(float(rep.rv_sv_ml), 1),
        "rv_ef_pct": round(float(rep.rv_ef_pct), 1),
        "rv_edvi": round(float(rep.rv_edvi), 1),
        "rv_esvi": round(float(rep.rv_esvi), 1),
        "rv_svi": round(float(rep.rv_svi), 1),
        "lv_mass_g": round(float(rep.lv_mass_g), 1),
        "lvmi": round(float(rep.lvmi), 1),
        "references": refs,
    }


def _format_regional_payload(
    reg_result: Any, reference: Any | None
) -> tuple[dict[str, Any], dict[int, float], dict[int, float]]:
    d = reg_result.to_dict(reference=reference)
    z_thick: dict[int, float] = {}
    z_thicken: dict[int, float] = {}
    segments: list[dict[str, Any]] = []
    for seg in range(1, 17):
        entry = d["segments"][str(seg)]
        ring = "basal" if seg <= 6 else ("mid" if seg <= 12 else "apical")
        ez = entry.get("ed_z")
        tz = entry.get("thickening_z")
        z_thick[seg] = float(ez) if ez is not None else float("nan")
        z_thicken[seg] = float(tz) if tz is not None else float("nan")
        segments.append(
            {
                "segment_id": seg,
                "name": entry["name"],
                "ring": ring,
                "ed_thickness_mm": entry.get("ed_mm"),
                "es_thickness_mm": entry.get("es_mm"),
                "thickening_pct": entry.get("thickening_pct"),
                "z_thickness": ez,
                "z_thickening": tz,
            }
        )
    # Hide THIN_WALL when not fired (M5-Q04 / M8 spec)
    raw_flags = d.get("flags", [])
    shown_flags = [f for f in raw_flags if f.get("code") != "THIN_WALL"]
    payload = {
        "reference_label": d.get("reference_label") or "ACDC-normal reference",
        "segments": segments,
        "flags": shown_flags,
        "m6_features": d.get("m6_features", {}),
    }
    return payload, z_thick, z_thicken


def _build_diagnosis_payload(
    pid: str,
    patient: Any,
    source: str,
    reg_result: Any,
    m6_artifact: dict[str, Any] | None,
    *,
    use_oof_lookup: bool,
) -> dict[str, Any]:
    feat_row = extract_patient_feature_row(patient, source, regional_result=reg_result)
    rules = classify_rules(feat_row)

    if m6_artifact is not None and use_oof_lookup and pid in m6_artifact.get("per_patient_oof", {}):
        card = dict(m6_artifact["per_patient_oof"][pid])
        card["rules"] = rules
        card["evaluation_mode"] = "out-of-fold"
        return card

    if m6_artifact is not None:
        from hearttwin.diagnosis.classifier import _align_proba, _explain_patient, normalized_entropy
        from hearttwin.diagnosis.rules import CLASSES

        cols = tuple(m6_artifact["feature_columns"])
        est = m6_artifact["final_estimator"]
        x_row = np.array([float(feat_row.get(c, float("nan"))) for c in cols], dtype=np.float64)
        aligned = _align_proba(est.predict_proba(x_row.reshape(1, -1)), est.classes_)[0]
        top_idx = int(np.argmax(aligned))
        ent = normalized_entropy(aligned)
        max_p = float(aligned[top_idx])
        est_cls_idx = int(np.where(est.classes_ == CLASSES[top_idx])[0][0])
        return {
            "model_name": m6_artifact["best_model_name"],
            "probabilities": {c: round(float(aligned[j]), 4) for j, c in enumerate(CLASSES)},
            "top_class": CLASSES[top_idx],
            "top_probability": round(max_p, 4),
            "entropy_norm": round(ent, 4),
            "low_confidence": bool(ent > 0.65 or max_p < 0.50),
            "true_group": "ARV" if patient.group == "RV" else patient.group,
            "rules": rules,
            "top_attributions": _explain_patient(est, x_row, cols, est_cls_idx, top_k=6),
            "evaluation_mode": "trained-model-on-expert-features",
        }

    return {
        "model_name": "rules_only",
        "probabilities": {},
        "top_class": rules["predicted_class"],
        "top_probability": None,
        "entropy_norm": None,
        "low_confidence": False,
        "true_group": patient.group,
        "rules": rules,
        "top_attributions": [],
        "evaluation_mode": "rules_only",
    }


def build_bundle(
    pid: str,
    *,
    run_group: str = "baseline_5fold",
    data_root: Path | None = None,
    frame_stride: int = 2,
    device: str = "cpu",
    allow_test: bool = False,
) -> dict[str, Any]:
    if split_of(pid) == "test" and not allow_test:
        raise SystemExit(
            f"Refusing to access test patient {pid}. Pass --allow-test only when logging test access."
        )

    out_dir = VIEWER_BUNDLES / pid
    out_dir.mkdir(parents=True, exist_ok=True)
    cache_root = REPO / "outputs" / "cache"
    pred_root = REPO / "outputs" / "pred"
    fold = holdout_fold(pid)
    ckpt = CHECKPOINTS[fold]
    if not ckpt.is_file():
        raise FileNotFoundError(f"Checkpoint for fold {fold} missing: {ckpt}")

    # Load model-OOF and expert versions of the patient
    p_expert = read_cache(pid, cache_root) if (cache_root / f"{pid}.npz").exists() else load_patient(pid, data_root)
    m_ed, m_es = masks_for_source(p_expert, f"oof:{run_group}", pred_root=pred_root)
    p_model = replace(p_expert, mask_ed=m_ed, mask_es=m_es)

    # Load M5 NOR references (OOF and expert kept strictly separate)
    ref_oof = load_normal_reference(REPO / "outputs" / "regional" / f"oof_{run_group}" / "normal_reference.json")
    ref_exp = load_normal_reference(REPO / "outputs" / "regional" / "expert" / "normal_reference.json")
    if ref_exp is None:
        ref_exp = load_normal_reference(REPO / "reports" / "tables" / "acdc_nor_reference.json")

    # Load M6 OOF diagnosis artifact
    m6_path = REPO / "outputs" / "models" / "m6_diagnosis_oof.joblib"
    m6_artifact = joblib.load(m6_path) if m6_path.is_file() else None

    # Write NIfTI files for NiiVue
    write_volume(
        out_dir / "mri_ed.nii.gz", p_expert.img_ed, p_expert.affine, dtype=np.float32, spacing=p_expert.spacing
    )
    write_volume(
        out_dir / "mri_es.nii.gz", p_expert.img_es, p_expert.affine, dtype=np.float32, spacing=p_expert.spacing
    )
    write_volume(
        out_dir / "mask_model_ed.nii.gz", p_model.mask_ed, p_expert.affine, dtype=np.uint8, spacing=p_expert.spacing
    )
    write_volume(
        out_dir / "mask_model_es.nii.gz", p_model.mask_es, p_expert.affine, dtype=np.uint8, spacing=p_expert.spacing
    )
    write_volume(
        out_dir / "mask_expert_ed.nii.gz", p_expert.mask_ed, p_expert.affine, dtype=np.uint8, spacing=p_expert.spacing
    )
    write_volume(
        out_dir / "mask_expert_es.nii.gz", p_expert.mask_es, p_expert.affine, dtype=np.uint8, spacing=p_expert.spacing
    )

    # M5 Regional Analysis
    reg_model = analyze_patient(p_model, source=f"oof:{run_group}")
    reg_expert = analyze_patient(p_expert, source="expert")
    reg_model_payload, z_thick_model, z_thicken_model = _format_regional_payload(reg_model, ref_oof or ref_exp)
    reg_expert_payload, z_thick_expert, z_thicken_expert = _format_regional_payload(reg_expert, ref_exp)

    # M1 Clinical Report
    clin_model = _format_clinical_payload(p_model, source=f"model:oof_{run_group}")
    clin_expert = _format_clinical_payload(p_expert, source="expert")

    # M6 Diagnosis Cards
    diag_model = _build_diagnosis_payload(
        pid, p_model, f"oof:{run_group}", reg_model, m6_artifact, use_oof_lookup=True
    )
    diag_expert = _build_diagnosis_payload(
        pid, p_expert, "expert", reg_expert, m6_artifact, use_oof_lookup=False
    )

    # M3 Cine 4D Segmentation (using held-out fold checkpoint!)
    cine_available = False
    if data_root is not None:
        raw_p = load_patient(pid, data_root, with_cine=True)
        if raw_p.cine is not None:
            cine_available = True
            print(
                f"[{pid}] segmenting 4D cine (T={raw_p.cine.shape[0]}, stride={frame_stride}) "
                f"with fold {fold} ckpt..."
            )
            masks_4d, frame_indices = segment_cine(
                raw_p.cine,
                raw_p.spacing,
                ckpt,
                device=device,
                frame_stride=frame_stride,
                required_frames=(raw_p.ed, raw_p.es),
            )
            ed_i = frame_indices.index(raw_p.ed) if raw_p.ed in frame_indices else 0
    if not cine_available:
        print(f"[{pid}] 4D cine not available; falling back to ED/ES pair.")
        masks_4d = np.stack([p_model.mask_ed, p_model.mask_es], axis=0)
        frame_indices = [p_expert.ed, p_expert.es]
        ed_i = 0

    temporal = volume_curves(
        masks_4d,
        p_expert.spacing,
        frame_indices=frame_indices,
        info_ed=p_expert.ed,
        info_es=p_expert.es,
    )

    # M4 3D Beating Heart GLB Sequence + Problem-Area Meshes
    print(f"[{pid}] exporting {masks_4d.shape[0]} 3D GLB frames + problem-area meshes...")
    glb_info = export_cine_glb_sequence(
        masks_4d,
        p_expert.spacing,
        out_dir,
        ed_index=ed_i,
        smooth_iters=6,
        myo_zscores_thickness=z_thick_model,
        myo_zscores_thickening=z_thicken_model,
    )
    # Also export expert problem-area meshes (optional fallback uses model GLB if same)
    temporal["glb_frames"] = [f"bundles/{pid}/{name}" for name in glb_info["frames"]]
    temporal["problem_area_glbs"] = {
        k: f"bundles/{pid}/{v}" for k, v in glb_info["problem_area_glbs"].items()
    }
    temporal["cine_source"] = "4d_oof" if cine_available else "ed_es_only"

    # Build bundle.json
    bundle = {
        "schema_version": "1.0",
        "patient": {
            "pid": pid,
            "split": split_of(pid),
            "true_group": "ARV" if p_expert.group == "RV" else p_expert.group,
            "holdout_fold": fold,
            "height_cm": float(p_expert.height_cm),
            "weight_kg": float(p_expert.weight_kg),
            "bsa_m2": round(float(clin_expert["bsa_m2"]), 3),
            "spacing_mm": [round(float(x), 4) for x in p_expert.spacing],
            "ed_frame": int(p_expert.ed),
            "es_frame": int(p_expert.es),
            "n_frames": int(p_expert.n_frames),
        },
        "modes": {
            "model": {
                "label": f"Model Masks (OOF · fold {fold})",
                "provenance": f"model:oof_{run_group}",
                "clinical_report": clin_model,
                "regional": reg_model_payload,
                "diagnosis": diag_model,
                "nifti": {
                    "mri_ed": f"bundles/{pid}/mri_ed.nii.gz",
                    "mri_es": f"bundles/{pid}/mri_es.nii.gz",
                    "mask_ed": f"bundles/{pid}/mask_model_ed.nii.gz",
                    "mask_es": f"bundles/{pid}/mask_model_es.nii.gz",
                },
            },
            "expert": {
                "label": "Expert Masks (ACDC GT)",
                "provenance": "expert",
                "clinical_report": clin_expert,
                "regional": reg_expert_payload,
                "diagnosis": diag_expert,
                "nifti": {
                    "mri_ed": f"bundles/{pid}/mri_ed.nii.gz",
                    "mri_es": f"bundles/{pid}/mri_es.nii.gz",
                    "mask_ed": f"bundles/{pid}/mask_expert_ed.nii.gz",
                    "mask_es": f"bundles/{pid}/mask_expert_es.nii.gz",
                },
            },
        },
        "temporal": temporal,
    }

    (out_dir / "bundle.json").write_text(json.dumps(bundle, indent=2), encoding="utf-8")
    print(f"[{pid}] wrote {out_dir / 'bundle.json'}")
    return bundle


def update_index() -> Path:
    VIEWER_BUNDLES.mkdir(parents=True, exist_ok=True)
    entries = []
    for bfile in sorted(VIEWER_BUNDLES.glob("*/bundle.json")):
        b = json.loads(bfile.read_text(encoding="utf-8"))
        p = b["patient"]
        m_diag = b["modes"]["model"]["diagnosis"]
        entries.append(
            {
                "pid": p["pid"],
                "true_group": p["true_group"],
                "predicted_group": m_diag.get("top_class"),
                "holdout_fold": p["holdout_fold"],
                "lv_ef_pct_model": b["modes"]["model"]["clinical_report"]["lv_ef_pct"],
                "bundle_url": f"bundles/{p['pid']}/bundle.json",
            }
        )
    idx_path = VIEWER_BUNDLES / "index.json"
    idx_path.write_text(json.dumps({"patients": entries}, indent=2), encoding="utf-8")
    print(f"updated {idx_path} ({len(entries)} patient(s))")
    return idx_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--patient", default=None, help="single patient id")
    parser.add_argument("--patients", default=None, help="comma-separated patient ids")
    parser.add_argument("--run-group", default="baseline_5fold")
    parser.add_argument("--data-root", default=None)
    parser.add_argument("--frame-stride", type=int, default=2)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--allow-test", action="store_true")
    args = parser.parse_args(argv)

    pids: list[str] = []
    if args.patient:
        pids.append(args.patient.strip())
    if args.patients:
        pids.extend([x.strip() for x in args.patients.split(",") if x.strip()])
    if not pids:
        raise SystemExit("Provide --patient or --patients.")

    data_root = _resolve_data_root(args.data_root)
    print(f"data_root={data_root} | frame_stride={args.frame_stride} | device={args.device}")
    for pid in pids:
        build_bundle(
            pid,
            run_group=args.run_group,
            data_root=data_root,
            frame_stride=args.frame_stride,
            device=args.device,
            allow_test=args.allow_test,
        )
    update_index()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
