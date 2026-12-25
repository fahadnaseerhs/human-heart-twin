"""Blood flow calculated from how the walls move. Not measured, and without swirls.

Every chamber's change in volume has to go somewhere, so the smoothest flow that carries it
through the open valves is solved on a 2 mm grid. There are two valve states: squeezing
(outlets open) and relaxing (inlets open).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy import ndimage
from scipy.sparse import coo_matrix, diags
from scipy.sparse.linalg import cg
from scipy.spatial import Delaunay, cKDTree

from hearttwin.realheart.template import (
    AORTA,
    AORTIC_VALVE,
    CAVITY,
    LEFT_VEINS,
    MITRAL,
    PULMONARY,
    PULMONARY_VALVE,
    RIGHT_VEINS,
    SOLID,
    TRICUSPID,
    Template,
    signed_volume_ml,
)

H = 2.0
LV, RV, LA, RA, AO, PA, MV, TV, AV, PV = range(1, 11)
CHAMBER = {LV: "LV", RV: "RV", LA: "LA", RA: "RA"}
SIDES = [(a, s) for a in range(3) for s in (1, -1)]


@dataclass
class Flow:
    label: np.ndarray
    origin: np.ndarray
    move: dict[str, np.ndarray]  # X and A: wall movement carried across the blood
    grow: dict[str, np.ndarray]  # X and A: local change of volume
    speed: dict[str, np.ndarray]  # SX SA DX DA: velocity on cell faces per unit of squeeze
    out: dict[str, np.ndarray]  # same keys: velocity out through the open ends
    ends: dict[str, np.ndarray]  # pipe name -> cells
    checks: dict


def boundary(C: np.ndarray, n: int) -> np.ndarray:
    F = np.concatenate([C[:, q] for q in ([1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1])])
    s = np.sort(F, 1).astype(np.int64)
    ix = np.lexsort((s[:, 2], s[:, 0] * n + s[:, 1]))
    q = s[ix]
    same = (q[1:] == q[:-1]).all(1)
    return F[ix[~(np.r_[False, same] | np.r_[same, False])]]


def inside(Q: np.ndarray, F: np.ndarray, lo: np.ndarray, dim: np.ndarray) -> np.ndarray:
    """Cells whose centre lies inside a closed surface, by counting crossings along x."""
    a, b, c = ((Q[F[:, k]] - lo) / H - 0.5 + np.array([0, 1.3e-4, 2.1e-4]) for k in range(3))
    hit = np.zeros(dim + [1, 0, 0], np.int32)
    mn = np.ceil(np.minimum(np.minimum(a, b), c)[:, 1:]).astype(int)
    mx = np.floor(np.maximum(np.maximum(a, b), c)[:, 1:]).astype(int)
    size = (mx - mn).max(0) + 1
    D = (b[:, 1] - a[:, 1]) * (c[:, 2] - a[:, 2]) - (c[:, 1] - a[:, 1]) * (b[:, 2] - a[:, 2])
    for i in range(size[0]):
        for j in range(size[1]):
            y, z = mn[:, 0] + i, mn[:, 1] + j
            ok = (y <= mx[:, 0]) & (z <= mx[:, 1]) & (np.abs(D) > 1e-12)
            d = np.where(ok, D, 1)
            u = ((y - a[:, 1]) * (c[:, 2] - a[:, 2]) - (c[:, 1] - a[:, 1]) * (z - a[:, 2])) / d
            v = ((b[:, 1] - a[:, 1]) * (z - a[:, 2]) - (y - a[:, 1]) * (b[:, 2] - a[:, 2])) / d
            ok &= (u >= 0) & (v >= 0) & (u + v <= 1)
            x = (a[:, 0] + u * (b[:, 0] - a[:, 0]) + v * (c[:, 0] - a[:, 0]))[ok]
            np.add.at(hit, (np.clip(np.ceil(x).astype(int), 0, dim[0]), y[ok], z[ok]), 1)
    return np.cumsum(hit, 0)[:-1] % 2 == 1


def solve_flow(t: Template, Q: np.ndarray, X: np.ndarray, DA: np.ndarray) -> Flow:
    """All positions and movements in page axes, millimetres."""
    n = len(Q)
    tet = lambda *tags: boundary(t.C[np.isin(t.tag, tags)], n)  # noqa: E731
    solid = np.unique(t.C[np.isin(t.tag, SOLID)])
    lo = Q[solid].min(0) - 3 * H
    dim = np.ceil((Q[solid].max(0) + 3 * H - lo) / H).astype(int)
    lab = np.zeros(dim, np.int8)
    wall = inside(Q, tet(*SOLID), lo, dim)
    cen = lo + (np.stack(np.meshgrid(*[np.arange(k) for k in dim], indexing="ij"), -1) + 0.5) * H
    for tag, label in ((MITRAL, MV), (TRICUSPID, TV), (AORTIC_VALVE, AV), (PULMONARY_VALVE, PV)):
        lab[inside(Q, tet(tag), lo, dim) & ~wall] = label
    faces = {k: t.cavity_faces(name) for k, name in CHAMBER.items()}
    for k in CHAMBER:
        parts, count = ndimage.label(inside(Q, faces[k], lo, dim))
        if not count:
            raise RuntimeError(f"The {CHAMBER[k]} chamber is empty")
        # Cells pinched off by a fold cannot pass blood on, so only the joined pool counts.
        lab[parts == np.bincount(parts.ravel())[1:].argmax() + 1] = k
    ends = {}
    for label, tag, valve, vtag in ((AO, AORTA, AV, AORTIC_VALVE), (PA, PULMONARY, PV, PULMONARY_VALVE)):
        p = Q[t.nodes(tag)]
        hull = Delaunay(p).find_simplex(cen.reshape(-1, 3)).reshape(dim) >= 0
        free = hull & ~wall & (lab == 0)
        parts, _ = ndimage.label(free | (lab == valve))
        sizes = np.bincount(parts[lab == valve])
        sizes[0] = 0
        lab[(parts == sizes.argmax()) & free] = label
        root = Q[t.nodes(vtag)].mean(0)
        along = p.mean(0) - root
        along /= np.linalg.norm(along)
        ends[CAPS[label]] = ndimage.binary_dilation(~hull & ~wall) & (lab == label) & ((cen - root) @ along > 6)
    # A later chamber or a valve can cut a sliver off an earlier pool; drop what is left alone.
    for k in range(1, 11):
        parts, count = ndimage.label(lab == k)
        if count > 1:
            keep = np.bincount(parts.ravel())[1:].argmax() + 1
            lab[(parts > 0) & (parts != keep)] = 0
    ends = {k: v & (lab > 0) for k, v in ends.items()}
    mouth = np.full(dim, 0)
    for label, tags in ((LA, LEFT_VEINS), (RA, RIGHT_VEINS)):
        cells = lab == label
        dist = np.stack([cKDTree(Q[t.nodes(tag)]).query(cen[cells])[0] for tag in tags])
        mouth[cells] = np.where(dist.min(0) < 2.2, np.array(tags)[dist.argmin(0)], 0)
    for tag, name in VEINS.items():
        ends[name] = mouth == tag
    empty = [k for k, v in ends.items() if not v.any()]
    if empty:
        raise RuntimeError(f"No blood reaches these pipe ends: {', '.join(empty)}")
    blood = lab > 0
    idx = -np.ones(dim, int)
    idx[blood] = np.arange(blood.sum())
    N = int(blood.sum())
    here = np.arange(N)
    l0 = lab[blood]
    nbr = {s: np.roll(idx, -s[1], s[0])[blood] for s in SIDES}

    def solve(A, b, x0=None):
        r, info = cg(A, b, rtol=1e-7, maxiter=8000, M=diags(1 / A.diagonal()), x0=x0)
        if info:
            raise RuntimeError("The blood flow did not settle")
        return r

    def links(allowed) -> tuple[np.ndarray, list, list]:
        dia, rows, cols = np.zeros(N), [], []
        for q in nbr.values():
            m = q >= 0
            m[m] = allowed(l0[m], l0[q[m]])
            dia += m
            rows.append(here[m])
            cols.append(q[m])
        return dia, np.concatenate(rows), np.concatenate(cols)

    _, rows, cols = links(lambda a, b: np.ones(len(a), bool))
    lap = diags(np.full(N, 6.0)).tocsr() - coo_matrix((np.ones(len(rows)), (rows, cols)), shape=(N, N)).tocsr()
    near = ndimage.binary_dilation(blood, iterations=3)
    dist, ii = cKDTree(Q).query(cen[near], k=6)
    w = 1 / (dist + 0.3) ** 2
    w /= w.sum(1)[:, None]
    move, grow, checks = {}, {}, {"grid_ml": {}, "mass_error": 0.0, "out_ml": {}}
    for k in CHAMBER:
        checks["grid_ml"][CHAMBER[k]] = float((lab == k).sum() * H**3 / 1000)
    for key, V in (("X", X), ("A", DA)):
        edge = np.zeros((*dim, 3))
        edge[near] = np.einsum("vk,vkc->vc", w, V[ii])
        T = edge.copy()
        for c in range(3):
            b = np.zeros(N)
            for (a, s), q in nbr.items():
                b += np.where(q < 0, np.roll(edge[..., c], -s, a)[blood], 0)
            T[..., c][blood] = solve(lap, b, edge[..., c][blood])
        G = np.stack([np.stack(np.gradient(T[..., c], H), -1) for c in range(3)], -2)
        s = np.linalg.det(np.eye(3) + G) - 1
        s[~blood] = 0
        for k, F in faces.items():
            m = lab == k
            want = signed_volume_ml(Q + V, F) - signed_volume_ml(Q, F)
            s[m] += (want * 1000 / H**3 - s[m].sum()) / m.sum()
        s[lab > RA] = 0
        move[key], grow[key] = T, s
    gate = np.zeros(dim, bool)
    for v in ends.values():
        gate |= v
    opened = gate[blood]
    speed, out = {}, {}
    for state, valves, groups in (
        ("S", (AV, PV), ((LV, AV, AO), (RV, PV, PA))),
        ("D", (MV, TV), ((LV, MV, LA), (RV, TV, RA))),
    ):
        allow = np.eye(11, dtype=bool)
        allow[[0, MV, TV, AV, PV], [0, MV, TV, AV, PV]] = False
        for g in groups:
            allow[np.ix_(g, g)] = True
        live = np.isin(l0, [LV, RV, LA, RA, AO, PA, *valves])
        dia, rows, cols = links(lambda a, b, allow=allow: allow[a, b])
        A = (
            diags(dia + opened * 2.0 + (~live) * 1.0 + 1e-9).tocsr()
            - coo_matrix((np.ones(len(rows)), (rows, cols)), shape=(N, N)).tocsr()
        )
        for key in "XA":
            b = grow[key][blood] * H * H
            b[~live] = 0
            phi = solve(A, b)
            U = np.zeros((*dim, 3))
            for a in range(3):
                q = nbr[(a, 1)]
                m = q >= 0
                m[m] = allow[l0[m], l0[q[m]]]
                f = np.zeros(N)
                f[m] = (phi[q[m]] - phi[m]) / H
                U[..., a][blood] = f
            leave = np.zeros(dim)
            leave[blood] = np.where(opened, -2.0 * phi / H, 0.0)
            div = sum(U[..., a] - np.roll(U[..., a], 1, a) for a in range(3)) / H + leave / H
            chambers = np.isin(lab, [LV, RV, LA, RA])
            err = np.abs((div + grow[key])[chambers]).max() / np.abs(grow[key][chambers]).max()
            checks["mass_error"] = max(checks["mass_error"], float(err))
            speed[state + key], out[state + key] = U, leave
            checks["out_ml"][state + key] = {k: float(leave[m].sum() * H * H / 1000) for k, m in ends.items()}
    return Flow(lab, lo, move, grow, speed, out, ends, checks)


CAPS = {AO: "Aorta", PA: "Lung artery"}
VEINS = {
    12: "Left lung vein, upper",
    13: "Left lung vein, lower",
    14: "Right lung vein, lower",
    15: "Right lung vein, upper",
    16: "Upper body vein",
    17: "Lower body vein",
}
assert set(VEINS) == {*LEFT_VEINS, *RIGHT_VEINS} and set(CHAMBER.values()) == set(CAVITY)
