"""The real-heart tool: outlines, beat, mesh lightening, and what the build command refuses."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import numpy as np
import pytest

from hearttwin.realheart.beat import SAMPLES, example_beat, kick, patient_beat
from hearttwin.realheart.contours import ANGLES, contours
from hearttwin.realheart.pack import lighten
from hearttwin.realheart.template import signed_volume_ml

REPO = Path(__file__).resolve().parents[1]
SPACING = (8.0, 1.5, 1.5)
HEARTS = REPO / "viewer" / "bundles" / "real_heart"


@pytest.fixture(scope="module")
def build():
    spec = importlib.util.spec_from_file_location("build_real_heart", REPO / "scripts" / "build_real_heart.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def scan(slices=8, lv=24.0, wall=9.0, rv=True, drop=()):
    """Round left ventricle with the right ventricle on the low-column side."""
    y, x = np.mgrid[:128, :128] * 1.5
    out = np.zeros((slices, 128, 128), np.uint8)
    for k in range(slices):
        r = lv * np.sqrt(1 - (k / slices) ** 2)
        d = np.hypot(y - 96, x - 96)
        if rv and k not in drop:
            out[k][np.hypot(y - 96, x - 66) < r + 4] = 1
        out[k][d < r + wall] = 2
        out[k][d < r] = 3
    return out


def one_rise_one_fall(y):
    y = np.roll(y, -int(np.argmin(y)))
    top = int(np.argmax(y))
    return (np.diff(y[: top + 1]) >= -1e-9).all() and (np.diff(y[top:]) <= 1e-9).all()


def test_contours_recover_a_round_heart():
    c = contours(scan(), SPACING)
    assert np.allclose(c.epi[12:] - c.endo[12:], 9, atol=1.2)
    assert c.endo[-1].mean() == pytest.approx(24, abs=1.5)
    assert abs(abs(c.rv_angle) - np.pi) < 0.05  # right ventricle at low columns
    facing, away = np.cos(ANGLES) > 0.95, np.cos(ANGLES) < -0.9
    assert c.gap[15:, facing].min() > 5 and c.gap[15:, away].max() < 1


def test_contours_stay_finite_when_slices_miss_the_right_ventricle():
    c = contours(scan(drop=(3, 6, 7)), SPACING)
    for a in (c.endo, c.epi, c.gap, c.centre):
        assert np.isfinite(a).all()
    assert (c.epi > c.endo).all()


def test_contours_refuse_what_cannot_be_placed():
    with pytest.raises(ValueError, match="cannot be oriented"):
        contours(scan(rv=False), SPACING)
    with pytest.raises(ValueError, match="at least 3"):
        contours(scan(slices=2), SPACING)


@pytest.mark.parametrize("seed", range(5))
def test_noisy_volume_curve_gives_one_squeeze(seed):
    n = 30
    t = np.arange(n) / n
    v = 150 - 80 * np.sin(np.pi * np.clip(t / 0.75, 0, 1)) ** 2
    v = v + np.random.default_rng(seed).normal(0, 6, n)
    v[11] += 35  # a badly outlined frame
    y = patient_beat(v, np.arange(n), n)
    assert len(y) == SAMPLES and y.min() == pytest.approx(0) and y.max() == pytest.approx(1)
    assert one_rise_one_fall(y)


def test_beats_and_kick_stay_in_range():
    y = example_beat()
    assert y[0] == 0 and 0.95 < y.max() <= 1 and y.min() > -0.01
    k = kick(np.arange(0, 900, 5.0))
    assert k.min() >= 0 and k.max() == pytest.approx(1, abs=0.01) and k[60:].max() < 1e-12


@pytest.mark.parametrize("v", [[100, 100, 100], [100, np.nan, 60], [100]])
def test_unusable_volume_curve_is_refused(v):
    with pytest.raises(ValueError):
        patient_beat(v, np.arange(len(v)), 3)


def test_lightening_a_ball_keeps_its_volume():
    from scipy.spatial import ConvexHull

    i = np.arange(4000) + 0.5
    phi, theta = np.arccos(1 - 2 * i / 4000), np.pi * (1 + 5**0.5) * i
    P = 30 * np.c_[np.cos(theta) * np.sin(phi), np.sin(theta) * np.sin(phi), np.cos(phi)]
    F = ConvexHull(P).simplices
    flip = np.einsum("fc,fc->f", np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]]), P[F[:, 0]]) < 0
    F[flip] = F[flip][:, ::-1]
    s = lighten(P, F, np.zeros(len(P), int), 3.0)
    Q = s.mean @ P
    assert len(Q) < len(P) / 2
    assert signed_volume_ml(Q, s.faces) == pytest.approx(signed_volume_ml(P, F), rel=0.04)


@pytest.mark.parametrize("pid", ["patient101", "patient150"])
def test_guarded_test_patients_are_refused(build, pid, tmp_path):
    with pytest.raises(SystemExit, match="guarded"):
        build.main(["--patients", pid, "--template", str(tmp_path), "--out", str(tmp_path)])
    assert not list(tmp_path.iterdir())


def test_missing_ml_result_is_named(build, tmp_path, monkeypatch):
    monkeypatch.setattr(build, "BUNDLES", tmp_path)
    with pytest.raises(SystemExit, match="No saved ML result for patient001"):
        build.main(["--patients", "patient001", "--template", str(tmp_path), "--out", str(tmp_path)])


BUILT = sorted(p.stem for p in HEARTS.glob("patient???.json")) if HEARTS.is_dir() else []
ATTACKED = sorted(p.stem for p in HEARTS.glob("patient???-attack.json")) if HEARTS.is_dir() else []


@pytest.mark.parametrize("name", ATTACKED)
def test_attacked_heart_matches_its_story(name):
    pid = name.removesuffix("-attack")
    sick = json.loads((HEARTS / f"{name}.json").read_text(encoding="utf-8"))["checks"]
    well = json.loads((HEARTS / f"{pid}.json").read_text(encoding="utf-8"))
    rest, attack = well["story"]["work"][0], well["story"]["attack"]
    assert attack["left_ml"] == pytest.approx(sick["tight_ml"]["lv"], rel=0.02)
    assert sick["tight_ml"]["lv"] > well["checks"]["lv_tight_ml"]
    assert attack["ef_pct"] < rest["ef_pct"]
    assert sum(attack["ai"].values()) == pytest.approx(1, abs=0.001)
    assert sick["flow"]["mass_error"] < 1e-4


@pytest.mark.parametrize("pid", BUILT)
def test_built_heart_shows_the_saved_ml_result(pid):
    heart = json.loads((HEARTS / f"{pid}.json").read_text(encoding="utf-8"))
    bundle = json.loads((HEARTS.parent / pid / "bundle.json").read_text(encoding="utf-8"))["modes"]["model"]
    card, checks, report = heart["card"], heart["checks"], bundle["clinical_report"]
    assert card["probabilities"] == bundle["diagnosis"]["probabilities"]
    assert card["top"] == bundle["diagnosis"]["top_class"]
    assert all(card["measured"][k] == report[k] for k in card["measured"])
    for side in ("lv", "rv"):
        assert checks[f"{side}_full_ml"] == pytest.approx(report[f"{side}_edv_ml"], rel=0.05)
        assert checks[f"{side}_tight_ml"] == pytest.approx(report[f"{side}_esv_ml"], rel=0.05)
    assert checks["wall"]["mean_abs_mm"] < 1.5
    assert checks["flow"]["mass_error"] < 1e-4


@pytest.mark.skipif(not (HEARTS / "example.json").is_file(), reason="example heart is not built")
def test_built_example_matches_its_publication():
    c = json.loads((HEARTS / "example.json").read_text(encoding="utf-8"))["checks"]
    assert c["lv_full_ml"] == pytest.approx(120, rel=0.02)
    assert c["muscle_ml"] == pytest.approx(163.3, rel=0.02)
    assert c["flow"]["mass_error"] < 1e-4


def test_every_diagnosis_measurement_has_plain_words():
    from hearttwin.diagnosis.features import FEATURE_COLUMNS

    page = (REPO / "viewer" / "real-heart-card.js").read_text(encoding="utf-8")
    assert [f for f in FEATURE_COLUMNS if f"{f}: [" not in page] == []
