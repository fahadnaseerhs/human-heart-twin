"""The prepared CT template heart (Rodero et al., heart 01) and its left-ventricle coordinates."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix, csr_matrix
from scipy.spatial import cKDTree

LV_TAG, RV_TAG, LA_TAG, RA_TAG, AORTA, PULMONARY = 1, 2, 3, 4, 5, 6
MITRAL, TRICUSPID, AORTIC_VALVE, PULMONARY_VALVE = 7, 8, 9, 10
LEFT_VEINS, RIGHT_VEINS = (12, 13, 14, 15), (16, 17)
SOLID = (1, 2, 3, 4, 5, 6, 11, 18, 19, 20, 21, 22, 23, 24)
CAVITY = {"LV": 42, "RV": 67, "LA": 22, "RA": 11}
OUTER = 37
FILES = ("heart01.npz", "surf.npz", "graph.npz", "motion.npz", "elec.npz", "arteries.npz")


def signed_volume_ml(points: np.ndarray, faces: np.ndarray) -> float:
    a, b, c = (points[faces[:, i]] for i in range(3))
    return float(abs(np.einsum("ij,ij->i", a, np.cross(b, c)).sum()) / 6000)


@dataclass
class Template:
    folder: Path
    P: np.ndarray  # node positions, LPS mm
    C: np.ndarray  # tetrahedra
    tag: np.ndarray
    B: np.ndarray  # boundary faces
    face_tag: np.ndarray
    face_label: np.ndarray
    graph: csr_matrix
    X: np.ndarray  # the example heart's own squeeze
    DA: np.ndarray  # upper-chamber squeeze
    lv: np.ndarray = field(init=False)
    rv: np.ndarray = field(init=False)
    apex: np.ndarray = field(init=False)
    axis: np.ndarray = field(init=False)
    length: float = field(init=False)
    h: np.ndarray = field(init=False)  # mm above the inner apex
    R: np.ndarray = field(init=False)
    theta: np.ndarray = field(init=False)  # 0 at the right ventricle, growing toward the front wall
    basis: np.ndarray = field(init=False)  # rows: toward the right ventricle, toward the front

    @classmethod
    def load(cls, folder: str | Path) -> Template:
        folder = Path(folder)
        missing = [f for f in FILES if not (folder / f).is_file()]
        if missing:
            raise FileNotFoundError(f"Template folder {folder} lacks {', '.join(missing)}")
        d, s, g, m = (np.load(folder / f) for f in FILES[:4])
        n = len(d["P"])
        i, j = g["I"], g["J"]
        graph = coo_matrix((np.ones(2 * len(i)), (np.r_[i, j], np.r_[j, i])), shape=(n, n)).tocsr()
        return cls(
            folder,
            d["P"].astype(float),
            d["C"],
            d["tag"],
            s["B"],
            s["tb"],
            s["lf"],
            graph,
            m["X"].astype(float),
            m["DA"].astype(float),
        )

    def __post_init__(self) -> None:
        self.lv = self.nodes(LV_TAG)
        self.rv = np.setdiff1d(self.nodes(RV_TAG), self.lv)
        mitral = self.P[self.nodes(MITRAL)].mean(0)
        endo = self.endo_nodes
        far = np.argsort(np.linalg.norm(self.P[endo] - mitral, axis=1))[-60:]
        self.apex = self.P[endo[far]].mean(0)
        self.length = float(np.linalg.norm(mitral - self.apex))
        self.axis = (mitral - self.apex) / self.length
        toward_rv = self.P[self.cavity_nodes("RV")].mean(0) - self.P[endo].mean(0)
        toward_rv -= self.axis * (toward_rv @ self.axis)
        toward_rv /= np.linalg.norm(toward_rv)
        # Seen from the apex with the right ventricle on the left, the front wall is on top.
        front = np.cross(self.axis, toward_rv)
        self.basis = np.stack([toward_rv, front])
        self.h = (self.P - self.apex) @ self.axis
        levels = np.linspace(0, self.length, 14)
        rel = self.P[endo] - self.apex
        ring = np.array([rel[np.abs(self.h[endo] - x) < 5].mean(0) for x in levels])
        ring -= np.outer(ring @ self.axis, self.axis)
        hc = np.clip(self.h, 0, self.length * 0.85)
        middle = np.stack([np.interp(hc, levels, ring[:, k]) for k in range(3)], 1)
        side = self.P - self.apex - np.outer(self.h, self.axis) - middle
        self.R = np.linalg.norm(side, axis=1)
        self.theta = np.arctan2(side @ front, side @ toward_rv)

    def nodes(self, *tags: int) -> np.ndarray:
        return np.unique(self.C[np.isin(self.tag, tags)])

    def cavity_faces(self, name: str) -> np.ndarray:
        return self.B[self.face_label == CAVITY[name]]

    def cavity_nodes(self, name: str) -> np.ndarray:
        return np.unique(self.cavity_faces(name))

    @property
    def endo_nodes(self) -> np.ndarray:
        return np.unique(self.B[(self.face_label == CAVITY["LV"]) & (self.face_tag == LV_TAG)])

    @property
    def epi_nodes(self) -> np.ndarray:
        """Outer side of the left ventricle's muscle, including the side facing the right ventricle."""
        return np.unique(self.B[np.isin(self.face_label, (OUTER, CAVITY["RV"])) & (self.face_tag == LV_TAG)])

    @property
    def rv_free_nodes(self) -> np.ndarray:
        return np.unique(self.B[(self.face_label == CAVITY["RV"]) & (self.face_tag == RV_TAG)])

    @property
    def anchors(self) -> np.ndarray:
        """Vein mouths and the far ends of the two big arteries: they hold still during a beat."""
        out = [self.nodes(*LEFT_VEINS, *RIGHT_VEINS)]
        for t in (AORTA, PULMONARY):
            q = self.nodes(t)
            out.append(q[self.P[q, 2] > self.P[q, 2].max() - 5])
        return np.unique(np.concatenate(out))

    def lookup(self, source: np.ndarray, values: np.ndarray, query: np.ndarray) -> np.ndarray:
        """Average a surface quantity near the same height and angle."""

        def flat(q: np.ndarray) -> np.ndarray:
            return np.c_[self.h[q], 25 * np.cos(self.theta[q]), 25 * np.sin(self.theta[q])]

        dist, idx = cKDTree(flat(source)).query(flat(query), k=12)
        w = 1 / (dist + 0.8) ** 2
        return (values[source][idx] * w).sum(1) / w.sum(1)
