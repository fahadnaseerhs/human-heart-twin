import re

import pytest

from hearttwin import __version__
from hearttwin.cli import main, version_string


def test_version_is_set():
    assert re.fullmatch(r"\d+\.\d+\.\d+", __version__)


def test_version_string_has_version_and_commit():
    text = version_string()
    assert __version__ in text
    assert re.search(r"commit ([0-9a-f]{7}|unknown)", text)


def test_cli_version_flag_exits_zero(capsys):
    with pytest.raises(SystemExit) as exc:
        main(["--version"])
    assert exc.value.code == 0
    assert __version__ in capsys.readouterr().out
