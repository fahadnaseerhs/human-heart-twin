"""Display assets for the combined viewer. ACDC development cine, separate ECG example and CC BY atlas."""

import argparse
import csv
import io
import json
import re
import zipfile
from collections import defaultdict
from pathlib import Path

import nibabel as nib
import numpy as np
import trimesh
from PIL import Image

from hearttwin.ecg.spec import LEADS, SAMPLE_RATE
from hearttwin.research.case import BUNDLES, ROOT


def cine(root, pid):
    if not re.fullmatch(r"patient(?:00[1-9]|0[1-9][0-9]|100)", pid):
        raise ValueError("Development participant required")
    folder = BUNDLES / pid
    meta = json.loads((folder / "bundle.json").read_bytes())["patient"]
    if meta["pid"] != pid or meta["split"] != "train":
        raise ValueError("Unexpected identity or split")
    scan = nib.load(root / "training" / pid / (pid + "_4d.nii.gz"))
    if scan.shape[3] != meta["n_frames"]:
        raise ValueError("Unexpected frame count")
    volume = np.asarray(scan.dataobj)
    for phase in ["ed", "es"]:
        frame = meta[phase + "_frame"]
        if not np.array_equal(volume[..., frame], np.asarray(nib.load(folder / ("mri_" + phase + ".nii.gz")).dataobj)):
            raise ValueError("Cine and bundle mismatch")
    z = volume.shape[2] // 2
    frames = volume[:, :, z, :].transpose(2, 1, 0).astype(float)
    low, high = np.percentile(frames, [1, 99.85])
    if not high > low:
        raise ValueError("Empty MRI")
    strip = np.clip((frames - low) * 255 / (high - low), 0, 255).astype(np.uint8)
    Image.fromarray(np.vstack(strip)).save(folder / "cine.png")
    print(pid, strip.shape)


def reference_ecg():
    # Access only a single explicitly identified training row. No patient linkage.
    folder = ROOT / "data" / "shards" / "ptbxl"
    with (folder / "index.csv").open(encoding="utf8") as f:
        rec = next(csv.DictReader(f))
    if (rec["record_id"], rec["fold"], rec["shard"], rec["row"], rec["source"]) != ("1", "3", "0", "0", "ptbxl"):
        raise ValueError("Expected PTB-XL development reference 1")
    data = np.load(folder / "shard_0000.npy", mmap_mode="r")
    trace = data[0, int(rec["start"]) : int(rec["stop"]), LEADS.index("DII")].astype(float)
    if len(trace) != 10 * SAMPLE_RATE or not np.isfinite(trace).all():
        raise ValueError("Invalid reference")
    (BUNDLES / "ecg-reference.json").write_text(
        json.dumps(
            dict(
                source="PTB-XL", record=1, fold=3, lead="II", hz=SAMPLE_RATE, unit="z", samples=trace.round(5).tolist()
            )
        ),
        encoding="utf8",
    )


def heart(folder):
    groups = defaultdict(list)
    with (folder / "partof_element_parts.txt").open(encoding="utf8") as fh:
        for _, group, file in list(csv.reader(fh, delimiter="\t"))[1:]:
            groups[group].append(file)
    scene = trimesh.Scene()
    with zipfile.ZipFile(folder / "atlas.zip") as assets:
        files = {Path(s).stem: s for s in assets.namelist() if s.endswith(".obj")}
        remaining = set(groups["heart"])
        proximal = {"aorta": {"FJ3417", "FJ3483", "FJ3479"}, "pulmonary": {"FJ3019", "FJ2908"}}
        assigned = set()
        for key, names in [
            ("coronary", ["left coronary artery", "right coronary artery"]),
            ("venous", ["coronary sinus tree"]),
            ("aorta", ["ascending aorta", "arch of aorta"]),
            ("cava", ["superior vena cava"]),
            ("pulmonary", ["pulmonary trunk"]),
            ("ra", ["right atrium"]),
            ("la", ["left atrium"]),
            ("lv", ["left ventricle"]),
            ("rv", ["right ventricle"]),
            ("heart", ["heart"]),
        ]:
            ids = ({f for name in names for f in groups[name]} | proximal.get(key, set())) - assigned
            if not ids:
                continue
            meshes = []
            for file in sorted(ids):
                obj = trimesh.load(
                    io.BytesIO(assets.read(files[file])), file_type="obj", force="mesh", skip_materials=True
                )
                if file in proximal.get(key, set()):
                    obj.update_faces(obj.triangles[:, :, 2].min(axis=1) < 1332)
                    obj.remove_unreferenced_vertices()
                    obj.vertices[:, 2] = np.minimum(obj.vertices[:, 2], 1332)
                meshes.append(obj)
            mesh = trimesh.util.concatenate(meshes)
            # Map atlas (left, posterior, superior) to Three.js (left, superior, anterior).
            mesh.apply_translation([-21, 124, -1247])
            mesh.apply_transform(trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0]))
            print(key, len(mesh.faces), mesh.bounds.round().tolist())
            scene.add_geometry(mesh, node_name=key, geom_name=key)
            assigned.update(ids)
            remaining.difference_update(ids)
    if remaining or len(scene.geometry) < 8:
        raise ValueError("Incomplete atlas")
    # A display-only surface across gaps between the separate atlas wall and coronary parts.
    # Never used for MRI measurements or solver inputs.
    vessels = np.vstack([scene.geometry[k].vertices for k in ("coronary", "venous")])
    apex = vessels[(vessels[:, 1] < -19) & (vessels[:, 0] > 10)]
    wall = scene.geometry["lv"].vertices
    shell = trimesh.convex.convex_hull(np.vstack([wall[wall[:, 1] < -12], 0.94 * apex + 0.06 * np.array([18, -34, 0])]))
    shell = shell.subdivide()
    trimesh.smoothing.filter_taubin(shell, iterations=6)
    scene.add_geometry(shell, node_name="surface", geom_name="surface")
    scene.export(BUNDLES / "cardiac-atlas.glb")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("atlas", type=Path)
    parser.add_argument("acdc", type=Path)
    args = parser.parse_args()
    heart(args.atlas)
    reference_ecg()
    for case in json.loads((BUNDLES / "index.json").read_bytes())["patients"]:
        cine(args.acdc, case["pid"])
