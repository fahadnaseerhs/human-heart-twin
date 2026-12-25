"""Pack one fitted heart, its flow, arteries and saved ML result for the viewer page."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix, csr_matrix, diags
from scipy.spatial import cKDTree

from hearttwin.realheart.beat import STEP
from hearttwin.realheart.flow import Flow, boundary
from hearttwin.realheart.template import SOLID, Template

# How each part is painted; everything from RIGHT_WALL up is borrowed from the CT heart.
KINDS = {"left_wall": 0, "right_wall": 1, "upper": 2, "aorta": 3, "lung_artery": 4, "left_vein": 5, "right_vein": 6}
VALVES = {"mitral": 7, "tricuspid": 8, "aortic": 9, "pulmonary": 10}


def to_page(v: np.ndarray) -> np.ndarray:
    """LPS to page axes: right-handed, y up."""
    return np.stack([v[..., 0], v[..., 2], -v[..., 1]], -1)


def normals(P: np.ndarray, F: np.ndarray) -> np.ndarray:
    f = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]])
    out = np.zeros_like(P)
    for q in range(3):
        for a in range(3):
            out[:, a] += np.bincount(F[:, q], f[:, a], len(P))
    return out / np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None]


@dataclass
class Light:
    """A lighter surface: each point is the average of a few template nodes."""

    faces: np.ndarray
    mean: csr_matrix
    first: np.ndarray


def lighten(P: np.ndarray, F: np.ndarray, group: np.ndarray, cell: float) -> Light:
    """Merge points sharing a small box, but never the two sides of a thin wall."""
    used, f = np.unique(F, return_inverse=True)
    f = f.reshape(-1, 3)
    p, n = P[used], len(used)
    nr = normals(p, f)
    _, r0, i0 = np.unique(np.floor(p / cell), axis=0, return_index=True, return_inverse=True)
    side = np.einsum("ij,ij->i", nr, nr[r0][i0.ravel()]) < 0
    _, rep, inv = np.unique(
        np.c_[np.floor(p / cell), group[used], side], axis=0, return_index=True, return_inverse=True
    )
    inv = inv.ravel()
    g = inv[f]
    g = g[(g[:, 0] != g[:, 1]) & (g[:, 1] != g[:, 2]) & (g[:, 0] != g[:, 2])]
    # Opposite copies of the same triangle cancel; that keeps the surface closed for the cut face.
    s = np.sort(g, 1)
    order = np.lexsort(s.T)
    s2 = s[order]
    gid = np.r_[0, np.cumsum(~(s2[1:] == s2[:-1]).all(1))]
    even = (
        ((s[:, 0] == g[:, 0]) & (s[:, 1] == g[:, 1]))
        | ((s[:, 0] == g[:, 1]) & (s[:, 1] == g[:, 2]))
        | ((s[:, 0] == g[:, 2]) & (s[:, 1] == g[:, 0]))
    )
    sign = np.where(even, 1, -1)[order]
    net = np.bincount(gid, sign)
    pick = []
    for want in (1, -1):
        ok = np.flatnonzero((sign == want) & (net[gid] * want > 0))
        ids, at = np.unique(gid[ok], return_index=True)
        pick.append(np.repeat(ok[at], np.abs(net[ids]).astype(int)))
    g = g[order[np.concatenate(pick)]]
    kept, g = np.unique(g, return_inverse=True)
    count = np.bincount(inv)
    M = coo_matrix((1 / count[inv], (inv, used)), shape=(len(count), len(P))).tocsr()[kept]
    assert n == len(inv)
    return Light(g.reshape(-1, 3), M, used[rep][kept])


class Prepared:
    """Everything that is the same for every heart, worked out once."""

    def __init__(self, t: Template):
        self.t = t
        e = np.load(t.folder / "elec.npz")
        self.elec = e
        n = len(t.P)
        self.kind = np.full(n, KINDS["upper"])
        for name, tags in (
            ("right_wall", (2,)),
            ("left_wall", (1,)),
            ("aorta", (5,)),
            ("lung_artery", (6,)),
            ("left_vein", (18, 19, 20, 21, 22)),
            ("right_vein", (23, 24)),
        ):
            self.kind[t.nodes(*tags)] = KINDS[name]
        self.solid = t.nodes(*SOLID)
        self.heart = lighten(t.P, boundary(t.C[np.isin(t.tag, SOLID)], n), self.kind, 1.9)
        self.valves = {k: lighten(t.P, boundary(t.C[t.tag == v], n), self.kind, 1.5) for k, v in VALVES.items()}
        self.signal = np.full(n, 9999.0)
        muscle = t.nodes(1, 2, 3, 4)
        at = e["AT_normal"][muscle]
        self.signal[muscle] = np.where(np.isfinite(at), at, 9999)
        vent = t.nodes(1, 2)
        self.start = float(e["start"])
        self.vent_delay = float(np.median(self.signal[vent][self.signal[vent] < 9000]) - self.start)
        atria = np.setdiff1d(t.nodes(3, 4), vent)
        self.atrial_signal = float(np.median(self.signal[atria][self.signal[atria] < 9000]))
        self.outer = np.unique(t.B[t.face_label == 37])


@dataclass
class Heart:
    P: np.ndarray
    X: np.ndarray
    DA: np.ndarray
    beat: np.ndarray
    flow: Flow
    origin: np.ndarray
    weak: np.ndarray  # 0..1 per node
    thick: np.ndarray
    healed: bool
    area: np.ndarray | None = None  # AHA wall area 1-16 per node, 0 elsewhere
    blocked: bool = False  # the front artery is shut


class _Blob:
    def __init__(self):
        self.parts: list[bytes] = []
        self.size = 0
        self.meta: dict[str, list] = {}

    def put(self, key: str, a: np.ndarray, dtype: str, scale: float = 1.0) -> None:
        a = np.asarray(a)
        if dtype in ("<i2", "i1"):
            top = np.iinfo(dtype).max
            a = np.round(a / scale * top).clip(-top, top)
        raw = np.ascontiguousarray(a.astype(dtype)).tobytes()
        pad = -self.size % 4
        self.parts.append(b"\0" * pad + raw)
        self.meta[key] = [self.size + pad, a.size, dtype, scale]
        self.size += pad + len(raw)


def _smooth(graph: csr_matrix, v: np.ndarray, rounds: int) -> np.ndarray:
    avg = diags(1 / np.maximum(np.asarray(graph.sum(1)).ravel(), 1)) @ graph
    for _ in range(rounds):
        v = 0.4 * v + 0.6 * (avg @ v)
    return v


def _ride(points: np.ndarray, t: Template, nodes: np.ndarray, heart: Heart):
    """Carry template points along with the nearest heart nodes: new place, squeeze, kick."""
    dist, ii = cKDTree(t.P[nodes]).query(points, k=6)
    w = 1 / (dist + 0.5) ** 2
    w /= w.sum(1)[:, None]
    q = nodes[ii]
    mix = lambda f: np.einsum("vk,vkc->vc", w, f[q])  # noqa: E731
    return points + mix(heart.P - t.P), mix(heart.X), mix(heart.DA)


def _pipes(prep: Prepared, heart: Heart) -> list[dict]:
    t, f = prep.t, heart.flow
    dim = f.label.shape
    centre = lambda m: f.origin + (np.argwhere(m) + 0.5) * 2.0  # noqa: E731
    chamber = {k: centre(f.label == k).mean(0) for k in (3, 4, 5, 6)}
    out = []
    for name, cells in f.ends.items():
        q = centre(cells)
        mid = q.mean(0)
        flat = np.linalg.svd(q - mid)[2][2]
        home = chamber[int(np.bincount(f.label[cells]).argmax())]
        if flat @ (mid - home) < 0:
            flat = -flat
        inplane = q - mid - np.outer((q - mid) @ flat, flat)
        out.append(
            {
                "name": name,
                "at": mid.round(2).tolist(),
                "dir": flat.round(4).tolist(),
                "r": round(float(np.sqrt(2) * np.sqrt((inplane**2).sum(1).mean())) + 0.6, 2),
                "blue": name in ("Lung artery", "Upper body vein", "Lower body vein"),
                "outflow": name in ("Aorta", "Lung artery"),
                "ml": {k: round(float(v[cells].sum() * 4 / 1000), 3) for k, v in f.out.items()},
            }
        )
    assert len(dim) == 3 and t is prep.t
    return out


def _arteries(prep: Prepared, heart: Heart, blob: _Blob) -> dict:
    t = prep.t
    a = np.load(t.folder / "arteries.npz")
    mesh = np.load(t.folder / "artery_mesh.npz")  # p (LPS), i
    Y, dist, i, j, n = a["Y"], a["dist"], a["ei"], a["ej"], len(a["Y"])
    graph = coo_matrix((np.ones(len(i)), (i, j)), shape=(n, n)).tocsr()
    new, X, A = _ride(Y, t, prep.outer, heart)
    shift, X, A = (_smooth(graph, v, 25) for v in (new - Y, X, A))
    parent = np.full(n, -1)
    for q in range(n):
        near = graph.indices[graph.indptr[q] : graph.indptr[q + 1]]
        if len(near):
            best = near[np.argmin(dist[near])]
            if dist[best] < dist[q]:
                parent[q] = best
    lesion = int(a["lp"])
    # Distance along the main front artery from the narrowest point.
    along = np.where((a["nm"] == "LAD"), dist - dist[lesion], 1e3)
    profile = np.array(mesh["profile"], float)
    g = np.arange(len(profile)) - 14.0
    narrowest = g[12 + int(np.nanargmin(profile[12:17]))]
    ok = np.isfinite(profile)
    width = lambda s: np.interp(s, g[ok], profile[ok])  # noqa: E731
    before, after = np.nanmedian(profile[:10]), np.nanmedian(profile[19:])
    normal = lambda s: np.interp(s, [narrowest - 6, narrowest + 10], [before, after])  # noqa: E731
    swell = np.where(np.abs(along) < 13, np.maximum(normal(along) / width(along), 1), 1)
    fade = np.clip((13 - np.abs(along)) / 3, 0, 1)
    swell = 1 + (swell - 1) * fade
    p = mesh["p"].astype(float)
    dd, ii = cKDTree(Y).query(p, k=8)
    w = np.exp(-0.5 * ((dd - dd[:, :1]) / 0.7) ** 2)
    w /= w.sum(1)[:, None]
    mix = lambda f: np.einsum("vk,vkc->vc", w, f[ii])  # noqa: E731
    if heart.healed:
        lad = np.flatnonzero(np.abs(along) < 13)
        if len(lad):
            d1, k1 = cKDTree(Y[lad]).query(p)
            keep = np.clip((3.6 - d1) / 0.8, 0, 1)
            p = p + (p - Y[lad][k1]) * ((swell[lad][k1] - 1) * keep)[:, None]
    q, F = p + mix(shift), mesh["i"]
    place = lambda v: to_page(v - heart.origin)  # noqa: E731
    mark = np.zeros(len(p)) if heart.healed else np.exp(-0.5 * (np.abs(along[ii[:, 0]] - narrowest) / 2.5) ** 2)
    if heart.blocked:
        beyond = np.arange(n) == lesion
        for node in np.argsort(dist):
            if parent[node] >= 0:
                beyond[node] |= beyond[parent[node]]
        mark = beyond[ii[:, 0]].astype(float)
    for key, v, ty, sc in (
        ("art_i", F.ravel(), "<u4", 1),
        ("art_p", place(q), "<f4", 1),
        ("art_n", to_page(normals(q, F)), "i1", 1),
        ("art_x", to_page(mix(X)), "<i2", 60),
        ("art_a", to_page(mix(A)), "<i2", 60),
        ("art_m", mark, "<f4", 1),
    ):
        if key == "art_n":
            v = np.c_[v, np.zeros(len(v))]
        blob.put(key, v, ty, sc)
    # One path from the root to every tip, for the moving dots.
    tips = np.setdiff1d(np.flatnonzero(parent >= 0), parent)
    order, spans, past = [], [], []
    normal_r = np.maximum(a["rad"], 0.5) * swell
    actual_r = normal_r if heart.healed else np.where(np.abs(along) < 13, width(along) / 2, a["rad"])
    for tip in tips:
        path = [tip]
        while parent[path[-1]] >= 0:
            path.append(parent[path[-1]])
        if len(path) > 12:
            spans.append([len(order), len(path)])
            order += path[::-1]
            seen = np.array(path[::-1]) == lesion
            past += np.maximum.accumulate(seen).tolist()
    # A wide pipe splits into narrow ones so that speed follows width; a narrowing in one pipe
    # must pass the same blood, so there the speed rises with the lost area.
    pace = normal_r / 1.8 * (normal_r / np.maximum(actual_r, 0.3)) ** 2
    blob.put("dot_p", place(Y + shift)[order], "<f4")
    blob.put("dot_x", to_page(X)[order], "<f4")
    blob.put("dot_a", to_page(A)[order], "<f4")
    blob.put("dot_r", np.c_[actual_r, pace][order], "<f4")
    blob.put("dot_s", np.array(past, np.uint8), "u1")  # 1 beyond the front artery's usual narrow spot
    names = {"Front artery (LAD)": ("LAD", 0.7), "Side artery (LCX)": ("LCX", 0.6), "Right artery (RCA)": ("RCA", 0.5)}
    spots = {}
    for label, (code, share) in names.items():
        m = np.flatnonzero(a["nm"] == code)
        spots[label] = place((Y + shift)[m[np.argsort(dist[m])[int(len(m) * share)]]]).round(2).tolist()
    lad = np.flatnonzero(np.abs(along - narrowest) < 1.5)
    clot = place((Y + shift)[lesion])
    info = {
        "clot": {
            "at": clot.round(2).tolist(),
            "x": to_page(X)[lesion].round(2).tolist(),
            "a": to_page(A)[lesion].round(2).tolist(),
        },
        "spans": spans,
        "names": spots,
        "width": [round(float(x), 2) for x in (before, np.nanmin(profile[12:17]), after)],
    }
    if not heart.healed:
        info["narrow"] = {
            "at": place((Y + shift)[lad].mean(0)).round(2).tolist(),
            "x": to_page(X)[lad].mean(0).round(2).tolist(),
            "a": to_page(A)[lad].mean(0).round(2).tolist(),
        }
    return info


def _wires(prep: Prepared, heart: Heart, blob: _Blob) -> dict:
    t, e = prep.t, prep.elec
    N, E, cls, T = e["wire"], e["E"], e["cls"], e["W_normal"]
    inner = {1: t.cavity_nodes("LV"), 2: t.cavity_nodes("RV")}
    tree = {k: cKDTree(t.P[v]) for k, v in inner.items()}
    nn = normals(t.P, t.B)
    seg, time, kind = [], [], []
    for a, b in E:
        k = int(max(cls[a], cls[b]))
        side = 0 if k == 0 else (1 if k % 2 else 2)
        m = max(1, int(np.ceil(np.linalg.norm(N[a] - N[b]) / 1.5)))
        f = np.linspace(0, 1, m + 1)[:, None]
        q = N[a] * (1 - f) + N[b] * f
        if side and cls[a] and cls[b]:
            ix = inner[side][tree[side].query(q)[1]]
            q = t.P[ix] + nn[ix] * 0.5
        z = T[a] * (1 - f[:, 0]) + T[b] * f[:, 0]
        for u in range(m):
            seg.append([q[u], q[u + 1]])
            time.append([z[u], z[u + 1]])
            kind.append(k)
    for u in range(len(e["path"]) - 1):
        seg.append(e["path"][u : u + 2])
        time.append(e["pathT"][u : u + 2])
        kind.append(5)
    pts = np.array(seg).reshape(-1, 3)
    q, X, A = _ride(pts, t, np.arange(len(t.P)), heart)
    tm = np.array(time).ravel()
    place = lambda v: to_page(v - heart.origin)  # noqa: E731
    blob.put("wire_p", place(q), "<f4")
    blob.put("wire_x", to_page(X), "<i2", 60)
    blob.put("wire_a", to_page(A), "<i2", 60)
    blob.put("wire_t", np.where(np.isfinite(tm), tm, 9999), "<f4")
    blob.put("wire_k", np.repeat(kind, 2), "<f4")
    k = np.repeat(kind, 2)
    spots = {"Left bundle branch": q[k == 1].mean(0), "Right bundle branch": q[k == 2].mean(0)}
    ends, _, _ = _ride(np.stack([e["sa"], e["av"]]), t, np.arange(len(t.P)), heart)
    spots |= {"Sinus node (the pacemaker)": ends[0], "AV node": ends[1]}
    return {k: place(v).round(2).tolist() for k, v in spots.items()}


def write_heart(prep: Prepared, heart: Heart, folder: Path, name: str, extra: dict) -> dict:
    t, f = prep.t, heart.flow
    blob = _Blob()
    place = lambda v: to_page(v - heart.origin)  # noqa: E731
    reach = float(np.ceil(max(np.abs(heart.X).max(), np.abs(heart.DA).max()) + 1))

    def surface(key: str, s: Light) -> None:
        P, X, A = (s.mean @ v for v in (heart.P, heart.X, heart.DA))
        blob.put(key + "_i", s.faces.ravel(), "<u4")
        blob.put(key + "_p", place(P), "<f4")
        blob.put(key + "_x", to_page(X), "<i2", reach)
        blob.put(key + "_a", to_page(A), "<i2", reach)
        for tail, q in (("_n0", P), ("_n1", P + X)):
            blob.put(key + tail, np.c_[to_page(normals(q, s.faces)), np.zeros(len(P))], "i1")
        blob.put(key + "_t", prep.signal[s.first], "<f4")
        blob.put(key + "_k", np.c_[prep.kind[s.first], s.mean @ heart.weak, s.mean @ heart.thick], "<f4")

    surface("heart", prep.heart)
    area = np.zeros(len(heart.P)) if heart.area is None else heart.area
    blob.put("heart_s", area[prep.heart.first], "u1")
    for key, s in prep.valves.items():
        surface(key, s)
    rest = place(heart.P[prep.solid])
    lo, hi = rest.min(0) - 14, rest.max(0) + 14
    dim = np.ceil((hi - lo) / 2).astype(int)
    axes = [lo[q] + (np.arange(dim[q]) + 0.5) * (hi - lo)[q] / dim[q] for q in (2, 1, 0)]
    zz, yy, xx = np.meshgrid(*axes, indexing="ij")
    ix = prep.solid[cKDTree(rest).query(np.c_[xx.ravel(), yy.ravel(), zz.ravel()], workers=4)[1]]
    sig = np.where(prep.signal[ix] > 9000, 255, np.clip(prep.signal[ix] / 1.6, 0, 254))
    blob.put("cut_t", np.c_[sig, heart.weak[ix] * 255, heart.thick[ix] * 255, prep.kind[ix] * 30], "u1")
    blob.put("cut_x", np.c_[to_page(heart.X[ix]) / reach * 127 + 128, np.zeros(len(ix))], "u1")
    wires = _wires(prep, heart, blob)
    arteries = _arteries(prep, heart, blob)

    order = lambda a: np.transpose(a, (2, 1, 0, 3)) if a.ndim == 4 else np.transpose(a, (2, 1, 0))  # noqa: E731
    blob.put("flow_label", order(f.label), "u1")
    for key, v in f.speed.items():
        blob.put("flow_" + key, order(v), "<i2", float(np.abs(v).max()))
    for key in "XA":
        blob.put("flow_move" + key, order(f.move[key]), "<i2", float(np.abs(f.move[key]).max()))
        blob.put("flow_grow" + key, order(f.grow[key]), "<i2", float(np.abs(f.grow[key]).max()))
    gate = np.zeros(f.label.shape, np.int8)
    for k, m in enumerate(f.ends.values(), 1):
        gate[m] = k
    flat = order(gate).ravel()
    cells = np.flatnonzero(flat)
    chambers = {
        "Left ventricle": "LV",
        "Right ventricle": "RV",
        "Left atrium": "LA",
        "Right atrium": "RA",
    }
    spots = {k: place(heart.P[t.cavity_nodes(v)].mean(0)).round(2).tolist() for k, v in chambers.items()}
    spots["Aorta"] = place(heart.P[t.nodes(5)].mean(0)).round(2).tolist()
    spots["Lung artery"] = place(heart.P[t.nodes(6)].mean(0)).round(2).tolist()
    apex = heart.P[t.lv[np.argmin(t.h[t.lv])]]
    pts = np.array([*list(spots.values())[:4], place(apex)])
    face = np.linalg.svd(pts - pts.mean(0))[2][2]
    info = {
        "name": name,
        "meta": blob.meta,
        "reach": reach,
        "step": STEP,
        "beat": heart.beat.round(4).tolist(),
        "ventClock": round(prep.start + prep.vent_delay, 1),
        "atrialSignal": round(prep.atrial_signal, 1),
        "cut": {"dim": dim.tolist(), "lo": lo.tolist(), "hi": hi.tolist()},
        "flow": {
            "dim": list(f.label.shape),
            "lo": f.origin.tolist(),
            "h": 2.0,
            "cells": cells.tolist(),
            "gate": flat[cells].tolist(),
            "out": {k: order(v).ravel()[cells].round(3).tolist() for k, v in f.out.items()},
        },
        "pipes": _pipes(prep, heart),
        "wires": wires,
        "arteries": arteries,
        "chambers": spots,
        "face": (face if face[2] > 0 else -face).round(4).tolist(),
        "apex": place(apex).round(2).tolist(),
        **extra,
    }
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{name}.bin").write_bytes(b"".join(blob.parts))
    (folder / f"{name}.json").write_text(json.dumps(info, allow_nan=False), encoding="utf-8")
    return info
