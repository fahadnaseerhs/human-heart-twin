# Working on Heart Twin

This repository holds a research instrument about people's hearts. The rules below are not style preferences; they
are what keeps its claims honest.

## The five rules

1. **Never loosen a limit after seeing a result.** A threshold, a budget or a pass mark is set before the run. If the
   result misses it, the result misses it, and the miss is written down.
2. **Report nulls as nulls.** The ECG arm's pretraining produced no measurable gain; that sentence stays in the
   README. Anything that fails goes in the report with its output.
3. **Every number shown to a reader says where it came from** — measured, learned, simulated or assumed. A value that
   does not exist reads *not available*. Never a zero, never a plausible guess.
4. **No patient data in git.** No scans, no per-patient rows, no recordings, no checkpoints. Medians and aggregate
   statistics only. Data lives outside the repository and is pointed at by `HEARTTWIN_DATA` and `HEARTTWIN_BUNDLES`.
5. **Held-out sets are opened once, on purpose, and recorded.** `--split test` refuses without
   `--confirm-test-access`, and every access goes in the vault's Test-Set Access Log. The 50 ACDC test patients are
   still untouched; PTB-XL's fold 10 is spent.

## Before you say something works

```powershell
ruff check .
pytest -q                     # or -m "not slow"
cd web; npm run check         # types, lint, unit tests
cd web; npx playwright test --workers 1
```

The Python tests use synthetic phantoms and a fake cache, so they pass with no data present. The browser tests need
Chrome and built bundles (`HEARTTWIN_BUNDLES`); without them the heart tests skip rather than pass quietly.

A notebook has to be **executed**, not read. `web/tests/test_notebooks.py` and `tests/test_notebooks.py` hold the
static checks that guard failures we have actually hit.

## Generated files

Do not hand-edit these. Edit the script and run it again:

| File | Written by |
|---|---|
| `notebooks/*.ipynb` | `scripts/build_colab_notebook.py`, `scripts/build_colab_ecg_notebooks.py` |
| `web/src/sim/ecgShape.ts` | `scripts/build_ecg_shape.py` (needs STAFF III in `C:\data\staffiii`) |
| `web/src/sim/vfShape.ts` | `scripts/build_vf_shape.py` (needs vfdb in `C:\data\vfdb`) |

## Conventions

- Axis order is `(Z, H, W)`, spacing `(dz, dy, dx)` in mm, `dz` the slice spacing from the header.
- Labels follow ACDC: 0 background, 1 RV, 2 MYO, 3 LV.
- Windows and PowerShell; the virtual environment is `.venv`.
- Decisions that shape the code are recorded in `docs/adr/`. Add one rather than explaining a choice in a commit.
- Assumptions shown on the page live in one list, `web/src/sim/assumptions.ts`, and are repeated word for word in
  `docs/PROJECT_REPORT.md`. A test enforces that; it is how the page cannot quietly drift from its own report.

## Plain English

The page is written for someone who is not a doctor, and so is the code around it: short words, real sentences in
comments, and names that say what a thing is. "What the body does with the pain" beats "autonomic modulation".
