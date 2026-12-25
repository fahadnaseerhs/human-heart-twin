"""Reshape the template heart so its ventricles follow one patient's MRI outlines."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.sparse import diags
from scipy.sparse.linalg import cg
from scipy.spatial import cKDTree

from hearttwin.realheart.contours import ANGLES, LV, MYO, N_ANGLE, N_HEIGHT, RV, Contours, contours
from hearttwin.realheart.template import AORTIC_VALVE, PULMONARY_VALVE, Template, signed_volume_ml

RV_WALL_THICKENING = 1.25
RING_HELD_MM, RING_FREE_MM = 6.0, 20.0


@dataclass
class Fitted:
    P: np.ndarray  # full heart
    X: np.ndarray  # movement from full to squeezed
    DA: np.ndarray
    scale: float
    checks: dict
    place: tuple  # (contours when full, function from nodes to patient image positions)


def _sample(grid: np.ndarray, height: np.ndarray, angle: np.ndarray) -> np.ndarray:
    row = np.clip(height, 0, 1) * (N_HEIGHT - 1)
    col = (angle % (2 * np.pi)) / (2 * np.pi) * N_ANGLE
    wrapped = np.concatenate([grid, grid[:, :1]], 1)
    return map_coordinates(wrapped, [row, col], order=1, mode="nearest")


def _sector(gap: np.ndarray, least: float = 3.0) -> tuple[np.ndarray, np.ndarray]:
    """Front and back edge angle of the right ventricle at each height, from angle 0 outwards."""
    front, back = np.full(N_HEIGHT, np.nan), np.full(N_HEIGHT, np.nan)
    half = N_ANGLE // 2
    for k, g in enumerate(gap):
        on = g > least
        if on.sum() < 6:
            continue
        a = np.arange(-half, half)
        inside = a[on[a % N_ANGLE]]
        front[k], back[k] = inside.max(), inside.min()
    ok = np.isfinite(front)
    if not ok.any():
        raise ValueError("The right ventricle is too thin to follow on every slice")
    k = np.arange(N_HEIGHT)
    step = 2 * np.pi / N_ANGLE
    return np.interp(k, k[ok], front[ok]) * step, np.interp(k, k[ok], back[ok]) * step


def _template_gap(t: Template, outer: np.ndarray) -> np.ndarray:
    """Depth of the template's right ventricle on the same grid the patient uses."""
    q = t.rv_free_nodes
    depth = t.R[q] - outer[q]
    k = np.clip(np.round(t.h[q] / t.length * (N_HEIGHT - 1)), 0, N_HEIGHT - 1).astype(int)
    a = np.round((t.theta[q] % (2 * np.pi)) / (2 * np.pi) * N_ANGLE).astype(int) % N_ANGLE
    total, count = np.zeros((N_HEIGHT, N_ANGLE)), np.zeros((N_HEIGHT, N_ANGLE))
    keep = (t.h[q] > -5) & (t.h[q] < t.length * 1.02) & (depth > 0)
    np.add.at(total, (k[keep], a[keep]), depth[keep])
    np.add.at(count, (k[keep], a[keep]), 1)
    mode = ("nearest", "wrap")
    return gaussian_filter(total, 0.8, mode=mode) / np.maximum(gaussian_filter(count, 0.8, mode=mode), 0.15)


class _Spreader:
    """Carries movement from the ventricles into the rest of the heart without tearing it."""

    def __init__(self, t: Template):
        self.t = t
        n = len(t.P)
        self.vent = np.r_[t.lv, t.rv]
        self.known = np.zeros(n, bool)
        self.known[self.vent] = True
        self.known[t.anchors] = True
        deg = np.asarray(t.graph.sum(1)).ravel()
        lap = diags(deg) - t.graph
        self.free, self.fixed = np.flatnonzero(~self.known), np.flatnonzero(self.known)
        self.M = lap.tocsr()[self.free][:, self.free]
        self.G = t.graph[self.free][:, self.fixed]
        self.pre = diags(1 / deg[self.free])
        sub = t.graph[self.vent][:, self.vent]
        self.avg = diags(1 / np.maximum(np.asarray(sub.sum(1)).ravel(), 1)) @ sub

    def __call__(self, move: np.ndarray, rounds: int = 10) -> np.ndarray:
        y = move[self.vent]
        for _ in range(rounds):
            y = 0.5 * y + 0.5 * (self.avg @ y)
        out = np.zeros_like(move)
        out[self.vent] = y
        rhs = self.G @ out[self.fixed]
        for k in range(3):
            out[self.free, k], info = cg(self.M, rhs[:, k], rtol=1e-3, maxiter=800, M=self.pre)
            if info:
                raise RuntimeError("The heart could not be reshaped smoothly")
        return out


def _bisect(fn, target: float, lo: float, hi: float) -> float:
    rising = fn(hi) > fn(lo)
    for _ in range(40):
        mid = (lo + hi) / 2
        if (fn(mid) < target) == rising:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def mask_volume_ml(mask: np.ndarray, spacing: tuple[float, float, float], label: int) -> float:
    return float((mask == label).sum() * np.prod(spacing) / 1000)


def fit_patient(
    t: Template,
    mask_ed: np.ndarray,
    mask_es: np.ndarray,
    spacing: tuple[float, float, float],
    volumes: dict[str, float],
) -> Fitted:
    """``volumes`` holds the saved lv_edv_ml, lv_esv_ml, rv_edv_ml and rv_esv_ml."""
    full = contours(mask_ed, spacing)
    tight = contours(mask_es, spacing, full.rv_angle)
    n = len(t.P)
    vent = np.r_[t.lv, t.rv]
    inner, outer = np.zeros(n), np.zeros(n)
    inner[vent] = t.lookup(t.endo_nodes, t.R, vent)
    outer[vent] = np.maximum(t.lookup(t.epi_nodes, t.R, vent), inner[vent] + 1)
    tgap = _template_gap(t, outer)

    eta = t.h / t.length
    # Line up the right ventricle's front and back edges, so walls meet where the patient's do.
    level = np.clip(eta, 0, 1) * (N_HEIGHT - 1)
    ks = np.arange(N_HEIGHT)
    edges = [
        np.interp(level, ks, gaussian_filter(e, 1.5, mode="nearest")) for g in (tgap, full.gap) for e in _sector(g)
    ]
    f0, b0, f1, b1 = (np.clip(e, lo, hi) for e, (lo, hi) in zip(edges, [(0.4, 2.4), (-2.4, -0.4)] * 2, strict=True))
    th = t.theta
    angle = np.where(
        th >= 0,
        np.where(th < f0, th * f1 / f0, f1 + (th - f0) * (np.pi - f1) / (np.pi - f0)),
        np.where(th > b0, th * b1 / b0, b1 + (th - b0) * (-np.pi - b1) / (-np.pi - b0)),
    )
    is_rv = np.zeros(n, bool)
    is_rv[t.rv] = True
    tg = np.maximum(_sample(tgap, np.clip(eta, 0.05, 0.97), th), 2.0)
    template_ratio = {}
    for name, val in (("endo", inner), ("epi", outer)):
        template_ratio[name] = np.maximum(val, 1.0)

    base = np.array([full.z_apex, *full.centre[0]])

    def place(c: Contours, wall_k: float, endo_k: float, gap_k: float) -> np.ndarray:
        """Node positions in the patient's (height, column, row) frame, then turned into the template's space."""
        look = np.clip(eta, 0.12, 0.97)
        ri = _sample(c.endo, look, angle)
        ro = _sample(c.epi, look, angle)
        # Near the tip the template's own rounding is kept and only scaled.
        ti, to = template_ratio["endo"], template_ratio["epi"]
        tip = np.clip((0.12 - eta) / 0.12, 0, 1)
        if tip.any():
            near = np.abs(eta[vent] - 0.12) < 0.03
            ti = np.where(tip > 0, np.median(ti[vent][near]), ti)
            to = np.where(tip > 0, np.median(to[vent][near]), to)
        fi, fo = ri / ti * endo_k, ro / to
        r_in, r_out = inner * fi, np.maximum(outer * fo, inner * fi + 1.5)
        across = np.clip((t.R - inner) / np.maximum(outer - inner, 1), 0, None)
        rad = np.where(t.R <= inner, t.R * fi, r_in + across * (r_out - r_in))
        gap = np.maximum(_sample(c.gap, np.clip(eta, 0.05, 0.97), angle), 1.5) * gap_k
        x = t.R - outer
        rad_rv = r_out + np.where(x < tg, x * gap / tg, gap + (x - tg) * wall_k)
        rad = np.where(is_rv, rad_rv, rad)
        height = np.where(eta >= 0, eta * c.length, t.h * float(np.clip(c.length / t.length, 0.8, 1.3)))
        z = c.z_apex + height
        row = np.clip(eta, 0, 1) * (N_HEIGHT - 1)
        mid = np.stack([np.interp(row, ks, full.centre[:, i]) for i in range(2)], 1)
        img = np.stack(
            [mid[:, 0] + rad * np.cos(angle + full.rv_angle), mid[:, 1] + rad * np.sin(angle + full.rv_angle)], 1
        )
        return np.c_[z, img]

    turn = np.array([[np.cos(full.rv_angle), np.sin(full.rv_angle)], [-np.sin(full.rv_angle), np.cos(full.rv_angle)]])
    # Height, toward the right ventricle, and across. The image angle grows from the right
    # ventricle toward the back or front depending on how the slice is viewed; ACDC slices are
    # seen from the apex, so a growing image angle there turns toward the front wall.
    frame = np.stack([t.axis, t.basis[0], t.basis[1]])

    def to_space(img: np.ndarray) -> np.ndarray:
        d = img - base
        flat = d[:, 1:] @ turn.T
        return t.apex + np.c_[d[:, 0], flat] @ frame

    def to_image(points: np.ndarray) -> np.ndarray:
        d = (points - t.apex) @ frame.T
        return np.c_[d[:, 0], d[:, 1:] @ turn] + base

    grown = volumes["lv_edv_ml"] + mask_volume_ml(mask_ed, spacing, MYO) + volumes["rv_edv_ml"]
    lv_f, rv_f = t.cavity_faces("LV"), t.cavity_faces("RV")
    muscle = tet_volume_ml(t.P, t.C[t.tag == 1])
    scale = float(
        np.clip((grown / (signed_volume_ml(t.P, lv_f) + signed_volume_ml(t.P, rv_f) + muscle)) ** (1 / 3), 0.75, 1.45)
    )
    mitral = t.apex + t.axis * t.length
    similar = to_space(place(full, 1, 1, 1))
    ring = t.lv[np.abs(eta[t.lv] - 0.95) < 0.05]
    offset = (similar[ring] - (mitral + scale * (t.P[ring] - mitral))).mean(0)
    sim = mitral + scale * (t.P - mitral) + offset
    spread = _Spreader(t)

    # The outlet valves sit in stiff rings. The muscle beside a ring travels with it as one
    # piece; bent like ordinary wall, a small right ventricle would crush its valve flat.
    rings = []
    for tag in (AORTIC_VALVE, PULMONARY_VALVE):
        away = cKDTree(t.P[t.nodes(tag)]).query(t.P[vent])[0]
        held = 1 - np.clip((away - RING_HELD_MM) / (RING_FREE_MM - RING_HELD_MM), 0, 1)
        rings.append((away < RING_HELD_MM, (held * held * (3 - 2 * held))[:, None]))

    def keep_rings(target: np.ndarray) -> np.ndarray:
        out = target
        for near, held in rings:
            whole = target[near].mean(0) + scale * (t.P[vent] - t.P[vent][near].mean(0))
            out = out + held * (whole - target)
        return out

    def solve(c: Contours, wall_k: float, start: np.ndarray, lv_ml: float, rv_ml: float) -> np.ndarray:
        def moved(endo_k: float, gap_k: float) -> np.ndarray:
            y = np.zeros((n, 3))
            y[vent] = keep_rings(to_space(place(c, wall_k, endo_k, gap_k))[vent]) - start[vent]
            return spread(y)

        y0 = moved(1, 1)
        d_lv, d_rv = moved(1.1, 1) - y0, moved(1, 1.2) - y0
        for _ in range(3):
            k = _bisect(lambda a, y0=y0: signed_volume_ml(start + y0 + a * d_lv, lv_f), lv_ml, -5, 5)
            y0 = y0 + k * d_lv
            k = _bisect(lambda a, y0=y0: signed_volume_ml(start + y0 + a * d_rv, rv_f), rv_ml, -4, 6)
            y0 = y0 + k * d_rv
        return y0

    P = sim + solve(full, 1.0, sim, volumes["lv_edv_ml"], volumes["rv_edv_ml"])
    X = solve(tight, RV_WALL_THICKENING, P, volumes["lv_esv_ml"], volumes["rv_esv_ml"])
    checks = {
        "lv_full_ml": signed_volume_ml(P, lv_f),
        "lv_tight_ml": signed_volume_ml(P + X, lv_f),
        "rv_full_ml": signed_volume_ml(P, rv_f),
        "rv_tight_ml": signed_volume_ml(P + X, rv_f),
        "muscle_full_ml": tet_volume_ml(P, t.C[t.tag == 1]),
        "muscle_tight_ml": tet_volume_ml(P + X, t.C[t.tag == 1]),
        "muscle_mask_full_ml": mask_volume_ml(mask_ed, spacing, MYO),
        "muscle_mask_tight_ml": mask_volume_ml(mask_es, spacing, MYO),
        "largest_move_mm": float(np.linalg.norm(X, axis=1).max()),
        "folded_share": float((tet_signed(P, t.C) * np.sign(tet_signed(t.P, t.C)) <= 0).mean()),
        "scale": scale,
    }
    return Fitted(P, X, t.DA * scale, scale, checks, (full, to_image))


def tet_signed(P: np.ndarray, C: np.ndarray) -> np.ndarray:
    a, b, c, d = (P[C[:, i]] for i in range(4))
    return np.einsum("ij,ij->i", b - a, np.cross(c - a, d - a)) / 6000


def tet_volume_ml(P: np.ndarray, C: np.ndarray) -> float:
    return float(np.abs(tet_signed(P, C)).sum())


def outline_agreement(t: Template, points: np.ndarray, to_image, mask: np.ndarray, spacing) -> dict[str, float]:
    """Mean distance in mm from the patient's outlined edges to the fitted surfaces, mid-slices only."""
    out = {}
    img = to_image(points)
    for name, label, nodes in (("lv", LV, t.endo_nodes), ("rv", RV, t.rv_free_nodes)):
        kept = []
        tree = cKDTree(img[nodes])
        ks = [k for k in range(len(mask)) if (mask[k] == label).sum() > 40]
        for k in ks[1:-1]:
            region = mask[k] == label
            pad = np.pad(region, 1)
            edge = region & ~(pad[:-2, 1:-1] & pad[2:, 1:-1] & pad[1:-1, :-2] & pad[1:-1, 2:])
            if label == RV:  # only the free wall: skip edge touching the left ventricle's muscle
                wall = np.pad(mask[k] == MYO, 2)
                near = sum(np.roll(np.roll(wall, i, 0), j, 1) for i in (-1, 0, 1) for j in (-1, 0, 1))[2:-2, 2:-2] > 0
                edge &= ~near
            rc = np.argwhere(edge)
            if len(rc):
                q = np.c_[np.full(len(rc), -k * spacing[0]), rc[:, 1] * spacing[2], rc[:, 0] * spacing[1]]
                kept.append(tree.query(q)[0])
        out[name] = float(np.concatenate(kept).mean()) if kept else float("nan")
    return out


__all__ = ["ANGLES", "Fitted", "fit_patient", "mask_volume_ml", "outline_agreement", "tet_signed", "tet_volume_ml"]
