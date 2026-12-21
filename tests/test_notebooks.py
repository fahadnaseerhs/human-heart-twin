"""Every notebook cell must be something a Colab kernel can actually parse.

This test exists because of a real failure on 2026-12-06: a cell in
`colab_m12_data.ipynb` ended with

    print(f'{name}: done, raw deleted'); !df -h /content | tail -1

which is a `SyntaxError`. IPython rewrites `!cmd` into a system call **only when
the `!` begins a line** — after a `;` it is left alone, and Python has no `!`
operator. The notebook had been checked as valid JSON and never parsed as code,
so the error waited until the cell ran, 40 minutes into a download.

The transformer below is the two rules of IPython's that matter here: a line
whose first non-whitespace character is `!` or `%` is a magic and is replaced;
everything else has to be Python. Then the cell is compiled. A `!` anywhere a
magic cannot legally be survives the replacement and the compile fails, which is
exactly the bug above.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

NOTEBOOKS = sorted((Path(__file__).resolve().parents[1] / "notebooks").glob("*.ipynb"))

#: A line that IPython turns into a system call or a magic: optional indent,
#: then `!` or `%`. Anything else is plain Python.
MAGIC = re.compile(r"^(\s*)[!%]")


def to_python(source: str) -> str:
    """Apply the magic substitution IPython would, and nothing else."""
    out = []
    for line in source.splitlines():
        match = MAGIC.match(line)
        out.append(f"{match.group(1)}pass  # magic" if match else line)
    return "\n".join(out)


def code_cells(path: Path) -> list[tuple[int, str]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    return [
        (index, "".join(cell["source"]))
        for index, cell in enumerate(payload["cells"])
        if cell.get("cell_type") == "code"
    ]


def test_there_are_notebooks_to_check():
    assert NOTEBOOKS, "no notebooks found; the generators should have been run"


@pytest.mark.parametrize("path", NOTEBOOKS, ids=lambda p: p.name)
def test_every_code_cell_parses(path: Path):
    for index, source in code_cells(path):
        try:
            compile(to_python(source), f"{path.name}#cell{index}", "exec")
        except SyntaxError as error:
            line = (source.splitlines() or [""])[max(0, (error.lineno or 1) - 1)]
            pytest.fail(
                f"{path.name} cell {index} does not parse: {error.msg}\n"
                f"  line {error.lineno}: {line}\n"
                "  A shell escape only works at the start of a line. Inside a loop or after a ';', "
                "call subprocess instead."
            )


@pytest.mark.parametrize("path", NOTEBOOKS, ids=lambda p: p.name)
def test_no_shell_escape_hides_behind_a_semicolon(path: Path):
    """The specific shape of the 2026-12-06 bug, named so a regression is obvious."""
    for index, source in code_cells(path):
        for number, line in enumerate(source.splitlines(), start=1):
            assert not re.search(r";\s*[!%]", line), (
                f"{path.name} cell {index} line {number} puts a magic after a ';': {line.strip()}"
            )


# ---------------------------------------------------------------- imports ----

#: A code cell importing the package into the *kernel* (not through `!hearttwin`).
IN_KERNEL_IMPORT = re.compile(r"^\s*(?:from|import)\s+hearttwin", re.MULTILINE)

#: The cell that makes that possible without a runtime restart.
PATH_FIX = "SRC not in sys.path"


def _first_cell_matching(path: Path, predicate) -> int | None:
    for index, source in code_cells(path):
        if predicate(source):
            return index
    return None


@pytest.mark.parametrize("path", NOTEBOOKS, ids=lambda p: p.name)
def test_an_in_kernel_import_is_preceded_by_the_sys_path_cell(path: Path):
    """The 2026-12-06 bug, second shape: `pip install -e .` does not reach a running kernel.

    An editable install registers the package through a `.pth` file in site-packages, and Python
    reads `.pth` files only at interpreter startup. So `!hearttwin --version` succeeds — it is a
    new process — while `import hearttwin` in a later cell raises `ModuleNotFoundError`. The
    notebooks put the source directory on `sys.path` instead of asking for a restart; this test
    fails if an import ever lands before that cell, or without it.
    """
    first_import = _first_cell_matching(path, lambda s: IN_KERNEL_IMPORT.search(s) is not None)
    if first_import is None:
        pytest.skip(f"{path.name} only shells out to the CLI, so the kernel never imports the package")
    fix = _first_cell_matching(path, lambda s: PATH_FIX in s)
    assert fix is not None, (
        f"{path.name} imports hearttwin into the kernel (cell {first_import}) but never puts "
        "/content/heart-twin/src on sys.path. In Colab that raises ModuleNotFoundError even though "
        "the install succeeded."
    )
    assert fix <= first_import, (
        f"{path.name} imports hearttwin in cell {first_import}, before the sys.path cell ({fix})."
    )
    if fix == first_import:
        # Same cell is fine, as long as sys.path is set before the import runs.
        source = dict(code_cells(path))[fix]
        assert source.index(PATH_FIX) < IN_KERNEL_IMPORT.search(source).start(), (
            f"{path.name} cell {fix} imports hearttwin before it adds src to sys.path."
        )


# ------------------------------------------------- names across the cells ----

#: Names Colab or IPython put in the namespace, which a static check cannot see.
NOTEBOOK_BUILTINS = ("get_ipython", "display", "In", "Out", "exit", "quit")


def as_one_module(path: Path) -> str:
    """Every code cell, in order, as one Python module with the magics stripped.

    A notebook runs top to bottom in **one** namespace, so that is what has to be checked.
    Checking cells separately would miss the bug this guards against: a helper defined in cell 16
    that used `time`, which was not imported until cell 21.
    """
    header = "\n".join(f"{name} = None  # notebook builtin" for name in NOTEBOOK_BUILTINS)
    cells = "\n\n".join(to_python(source) for _, source in code_cells(path))
    return f"{header}\n\n{cells}\n"


@pytest.mark.parametrize("path", NOTEBOOKS, ids=lambda p: p.name)
def test_no_cell_uses_a_name_the_earlier_cells_never_defined(path: Path):
    """Run ruff's undefined-name rule over the notebook as the kernel would see it.

    Added 2026-12-07, after this check — written as a one-off — immediately found two live bugs in
    cells that had already been read over by eye: a helper that used `time` and `shutil` before the
    cell importing them, and an error message referencing a constant that existed only in the
    generator, so its `NameError` would have fired *inside* the error path and hidden the real
    failure.
    """
    import subprocess
    import sys

    done = subprocess.run(
        [sys.executable, "-m", "ruff", "check", "--select", "F821", "--no-cache",
         "--output-format", "concise", "--stdin-filename", f"{path.stem}.py", "-"],
        input=as_one_module(path), capture_output=True, text=True,
    )
    if done.returncode not in (0, 1):
        pytest.skip(f"ruff unavailable: {done.stderr.strip()[:200]}")
    assert done.returncode == 0, (
        f"{path.name} uses names no earlier cell defines:\n{done.stdout.strip()}\n"
        "Line numbers are into the concatenated cells, not the notebook. In Colab this is a "
        "NameError at run time."
    )


# ----------------------------------------------------- imports, in order ----


def import_bindings(source: str) -> set[str]:
    """Names a cell binds with an `import`, at any nesting level."""
    import ast

    try:
        tree = ast.parse(to_python(source))
    except SyntaxError:  # test_every_code_cell_parses reports that properly
        return set()
    bound: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            bound |= {(alias.asname or alias.name).split(".")[0] for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            bound |= {alias.asname or alias.name for alias in node.names}
    return bound


def loaded_names(source: str) -> set[str]:
    """Names a cell *reads*, by AST — so text inside string literals does not count.

    The first version of this used a regex over the source and flagged `json` because the cell
    mentioned `'meta.json'`. A filename is not a name.
    """
    import ast

    try:
        tree = ast.parse(to_python(source))
    except SyntaxError:
        return set()
    return {
        node.id
        for node in ast.walk(tree)
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
    }


@pytest.mark.parametrize("path", NOTEBOOKS, ids=lambda p: p.name)
def test_nothing_is_imported_after_the_cell_that_uses_it(path: Path):
    """A module read in cell 16 must not be imported in cell 21.

    `ruff`'s F821 cannot see this: a module-level `import time` binds the name for the whole
    module however late it appears, so a helper defined earlier looks fine to a static check. But
    the kernel runs cells in order, and calling that helper before the import cell is a
    `NameError`. This is the second of the two bugs found on 2026-12-07, and the one the F821
    test does *not* catch — which is why both tests exist.
    """
    cells = code_cells(path)
    first_import: dict[str, int] = {}
    for index, source in cells:
        for name in import_bindings(source):
            first_import.setdefault(name, index)

    late = [
        (name, index, import_cell)
        for name, import_cell in first_import.items()
        for index, source in cells
        if index < import_cell and name in loaded_names(source)
    ]
    assert not late, "\n".join(
        f"{path.name}: `{name}` is read in cell {used} but first imported in cell {imported}. "
        "In Colab that cell raises NameError."
        for name, used, imported in sorted(set(late))
    )


# ---------------------------------------------------- long runs must stream ----

#: Commands that run for a long time. Piping one through `tail` hides every line until the
#: process exits, which on 2026-12-08 made a 60-minute pretraining run look hung.
LONG_RUNNING = ("ecg train", "seg train")

#: The short gates may keep their `tail`: they finish in seconds and the trim keeps them tidy.
SHORT_GATES = ("--smoke ", "--overfit ")


@pytest.mark.parametrize("path", NOTEBOOKS, ids=lambda p: p.name)
def test_a_long_run_is_not_piped_through_tail(path: Path):
    """`tail` buffers: nothing appears until the command ends, so the cell looks frozen.

    The person running it cannot tell a working hour-long job from a hung one, and the obvious
    response — interrupt and re-run — is the wrong one. Short gates are exempt because they
    finish in seconds.
    """
    offenders = []
    for index, source in code_cells(path):
        for number, line in enumerate(source.splitlines(), start=1):
            if not any(command in line for command in LONG_RUNNING):
                continue
            if any(gate in line for gate in SHORT_GATES):
                continue
            if "tail" in line or "head" in line:
                offenders.append(f"cell {index} line {number}: {line.strip()[:110]}")
    assert not offenders, (
        f"{path.name} pipes a long run through tail/head, so its output is hidden until it ends:\n"
        + "\n".join(offenders)
    )


# ------------------------------------------------- checkpoints must not collide ----


@pytest.mark.parametrize("path", NOTEBOOKS, ids=lambda p: p.name)
def test_a_notebook_that_trains_defines_run_tag_before_using_it(path: Path):
    """A second experiment must not write over the first one's checkpoints.

    Added 2026-12-08, when the Owner decided to re-run pretraining on all 18 CODE parts. Without
    a tag the new run writes into the same `checkpoints/pretrain/`, and `--resume auto` would
    find a finished 15-epoch run there and do nothing at all -- silently, with the old encoder
    left in place and no sign that the bigger run never happened.
    """
    sources = dict(code_cells(path))
    trains = [index for index, source in sources.items() if "ecg train" in source and "--smoke" not in source]
    if not trains:
        pytest.skip(f"{path.name} does not train")
    tagged = [index for index, source in sources.items() if "RUN_TAG" in source and "CKPT" in source]
    assert tagged, f"{path.name} trains but never defines RUN_TAG alongside CKPT"
    assert min(tagged) < min(trains), (
        f"{path.name} trains in cell {min(trains)} but sets up RUN_TAG only in cell {min(tagged)}"
    )
