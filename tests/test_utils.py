import random

import numpy as np

from hearttwin.utils import seed_everything


def test_seed_everything_is_repeatable():
    seed_everything(0)
    a = (random.random(), float(np.random.rand()))
    seed_everything(0)
    b = (random.random(), float(np.random.rand()))
    assert a == b


# ------------------------------------------- provenance without a .git ----


def test_manifest_state_reads_a_bundle_commit(tmp_path):
    """On Colab there is no .git, so the bundle's manifest is the provenance."""
    import json

    from hearttwin.utils import manifest_state

    (tmp_path / "COLAB_MANIFEST.json").write_text(
        json.dumps({"commit": "466b0b2", "dirty_working_tree": False}), encoding="utf-8"
    )
    assert manifest_state(tmp_path) == ("466b0b2", False)


def test_manifest_state_keeps_the_dirty_flag(tmp_path):
    """A dirty archive does not describe its commit either, so the flag survives."""
    import json

    from hearttwin.utils import manifest_state

    (tmp_path / "COLAB_MANIFEST.json").write_text(
        json.dumps({"commit": "466b0b2", "dirty_working_tree": True}), encoding="utf-8"
    )
    assert manifest_state(tmp_path) == ("466b0b2", True)


def test_manifest_state_without_a_manifest_is_unknown(tmp_path):
    from hearttwin.utils import manifest_state

    assert manifest_state(tmp_path) == ("unknown", True)


def test_manifest_state_survives_a_damaged_manifest(tmp_path):
    from hearttwin.utils import manifest_state

    (tmp_path / "COLAB_MANIFEST.json").write_text("{not json", encoding="utf-8")
    assert manifest_state(tmp_path) == ("unknown", True)


def test_git_state_still_prefers_real_git():
    """In this checkout git works, so the manifest fallback must not take over."""
    from hearttwin.utils import git_state

    commit, _ = git_state()
    assert commit != "unknown" and len(commit) == 7
