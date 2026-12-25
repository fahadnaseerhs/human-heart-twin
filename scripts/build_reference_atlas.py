"""Local adaptation of the CC BY 4.0 BodyParts3D part-of distribution.

BodyParts3D, © The Database Center for Life Science. Select, group, centre,
reorient and uniformly scale reference meshes for display only.
"""

import argparse
import csv
import io
import zipfile
from pathlib import Path

import numpy as np
import trimesh

from hearttwin.research.case import BUNDLES

LAYERS = {
    "skin": "skin",
    "skeleton (in vivo)": "bones",
    "heart": "heart",
    "systemic arterial system": "arteries",
    "systemic venous system": "veins",
}


def build(folder: Path):
    layers: dict[str, list[trimesh.Trimesh]] = {key: [] for key in LAYERS.values()}
    with (
        zipfile.ZipFile(folder / "atlas.zip") as archive,
        (folder / "partof_element_parts.txt").open(encoding="utf8") as fp,
    ):
        assets = {Path(name).stem: name for name in archive.namelist() if name.endswith(".obj")}
        for _, name, part in list(csv.reader(fp, delimiter="\t"))[1:]:
            if name not in LAYERS:
                continue
            raw = archive.read(assets[part])
            mesh = trimesh.load(io.BytesIO(raw), file_type="obj", force="mesh", process=False, skip_materials=True)
            if not isinstance(mesh, trimesh.Trimesh):
                raise ValueError(f"Expected a triangle mesh for {part}")
            layers[LAYERS[name]].append(mesh)
    scene = trimesh.Scene()
    skin = layers["skin"][0]
    center = skin.bounds.mean(axis=0)
    scale = 165 / skin.extents[2]
    for name, meshes in layers.items():
        mesh = trimesh.util.concatenate(meshes)
        if not isinstance(mesh, trimesh.Trimesh):
            raise ValueError(f"Invalid reference layer {name}")
        print(name, len(mesh.faces), mesh.bounds.round(1).tolist())
        mesh.apply_translation(-center)
        mesh.apply_scale(scale)
        # Display upright in the initial orbit camera. This is not an MRI transform.
        mesh.apply_transform(trimesh.transformations.rotation_matrix(-np.arctan2(150, 140), [1, 0, 0]))
        scene.add_geometry(mesh, node_name=name, geom_name=name)
    BUNDLES.mkdir(exist_ok=True, parents=True)
    scene.export(BUNDLES / "atlas.glb")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    build(parser.parse_args().folder)
