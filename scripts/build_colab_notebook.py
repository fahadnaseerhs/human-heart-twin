"""Generate notebooks/colab_m2_fold0.ipynb.

The notebook is the artifact, but it is generated from this file because a
.ipynb is unreviewable in a diff: a one-word change to a markdown cell shows up
as a rewritten JSON blob. Edit here, re-run, commit both.

    python scripts/build_colab_notebook.py
"""

# The notebook's shell commands must each stay on one physical line: IPython's
# handling of backslash continuation inside a `!` escape is not dependable.
# ruff: noqa: E501

import json
from pathlib import Path


def md(*lines):
    return {"cell_type": "markdown", "metadata": {}, "source": [x + "\n" for x in lines]}


def code(*lines):
    return {
        "cell_type": "code",
        "execution_count": None,
        "metadata": {},
        "outputs": [],
        "source": [x + "\n" for x in lines],
    }


cells = [
    md(
        "# M2 - Baseline 2D U-Net, fold 0 (Colab T4)",
        "",
        "Runs experiment **E01** from the Heart Twin vault:",
        "`Module 2 - Segmentation AI/Experiments/E01 - Baseline fold 0`.",
        "",
        "**M2-Q01 was decided on 2026-11-28: option C, hybrid.** Our own 2D U-Net is AI #1, and nnU-Net v1 runs on",
        "the test set later as the ceiling and the fallback. So this run is cleared to go ahead.",
        "",
        "**One thing must be true before you start:** `colab_fold0.zip` is in your Drive. Build it on the laptop with",
        "`python scripts/pack_for_colab.py --fold 0` and upload it to `MyDrive/heart-twin/`.",
        "",
        "The notebook refuses to start the 150-epoch run until the S2-15 overfit check passes, which is the gate the",
        "plan asks for. Expect about **2 minutes** for the overfit check and **30-60 minutes** for fold 0 on a T4.",
    ),
    md(
        "## 1. Check the GPU",
        "",
        "If this reports anything other than a T4 or better, change it in *Runtime -> Change runtime type* before",
        "going on. The card is recorded with the run, so a different one is not a problem - it just has to be logged.",
    ),
    code(
        "!nvidia-smi",
        "import torch",
        "print('torch', torch.__version__, '| cuda available:', torch.cuda.is_available())",
        "assert torch.cuda.is_available(), 'No GPU. Runtime -> Change runtime type -> T4 GPU.'",
        "print('device:', torch.cuda.get_device_name(0))",
    ),
    md(
        "## 2. Mount Drive and unpack",
        "",
        "Checkpoints are written **to Drive**, not to the Colab disk, so a disconnect costs one epoch rather than",
        "the whole run.",
    ),
    code("from google.colab import drive", "drive.mount('/content/drive')"),
    code(
        "from pathlib import Path",
        "",
        "DRIVE  = Path('/content/drive/MyDrive/heart-twin')",
        "BUNDLE = DRIVE / 'colab_fold0.zip'",
        "CKPT   = DRIVE / 'checkpoints'",
        "CKPT.mkdir(parents=True, exist_ok=True)",
        "",
        "assert BUNDLE.exists(), f'{BUNDLE} not found. Upload the zip built by scripts/pack_for_colab.py.'",
        "print(f'{BUNDLE} ({BUNDLE.stat().st_size/1e6:.0f} MB)')",
    ),
    code(
        "import os",
        "os.environ['BUNDLE_PATH'] = str(BUNDLE)",
        '!unzip -q -o "$BUNDLE_PATH" -d /content',
        "%cd /content/heart-twin",
        "!cat COLAB_MANIFEST.json",
    ),
    md(
        "## 3. Install",
        "",
        "Colab already ships a CUDA build of torch. The package is installed with `--no-deps` on purpose so that",
        "pip cannot decide to swap that torch for a different build half way through - which would cost the GPU.",
        "The dependencies that Colab does *not* already have are installed explicitly on the line above it.",
        "",
        "The install must be **editable**: the code derives the repo root from the module's own location, which is",
        "how it finds `splits/acdc_v1.json` and `outputs/cache/`.",
    ),
    code(
        "!pip install -q segmentation-models-pytorch monai nibabel mlflow",
        "!pip install -q --no-deps -e .",
        "!hearttwin --version",
        "",
        "import importlib",
        "for m in ('torch', 'monai', 'segmentation_models_pytorch', 'nibabel', 'scipy', 'pandas', 'yaml'):",
        "    mod = importlib.import_module(m)",
        "    print(m.ljust(32), getattr(mod, '__version__', '?'))",
        "import torch",
        "assert torch.cuda.is_available(), 'torch lost CUDA during install - restart the runtime.'",
        "print('CUDA still available after install: OK')",
    ),
    md(
        "## 4. Preflight",
        "",
        "The bundle carries the **prepared cache**, not the raw ACDC, so there is nothing to preprocess here - but",
        "that only works if every patient of the fold is present. This check fails loudly now rather than hours into",
        "a run.",
        "",
        "`HEARTTWIN_DATA` points at an empty placeholder on purpose: the raw 2.3 GB dataset is deliberately not here.",
    ),
    code(
        "import os",
        "from pathlib import Path",
        "",
        "placeholder = Path('/content/acdc_not_uploaded')",
        "placeholder.mkdir(exist_ok=True)",
        "(placeholder / 'README.txt').write_text(",
        "    'Deliberately empty. Training reads the prepared cache in outputs/cache/seg_1p50mm/.\\n'",
        "    'The raw 2.3 GB ACDC dataset is not uploaded to Colab.\\n')",
        "os.environ['HEARTTWIN_DATA'] = str(placeholder)",
        "",
        "!hearttwin seg check-cache --fold 0",
    ),
    code(
        "# Independent confirmation that the splits are sane before anything trains on them.",
        "!python -m hearttwin.splits.check",
        "!hearttwin seg stats --fold 0",
    ),
    md(
        "## 5. The gate: S2-15 overfit check",
        "",
        "Four patients, one per pathology, no augmentation. If the pipeline cannot memorise four hearts, nothing",
        "downstream is worth a GPU hour and the Debugger checklist starts at the data path.",
        "",
        "On the laptop this reached only **0.876** in 200 CPU iterations, with the loss still falling, so the budget",
        "here is **1000 iterations** - about a minute on a T4. The verdict is 3D Dice over every slice of the four",
        "patients, not the noisy per-batch number.",
        "",
        "If it still fails at 1000 iterations, that changes the diagnosis: it would no longer be a budget limit, and",
        "the Debugger checklist should be run before anything else. The next cell stops the notebook in that case.",
    ),
    code(
        "os.environ['CKPT_DIR'] = str(CKPT)",
        '!hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold 0 --overfit 4 --iters 1000 --checkpoint-dir "$CKPT_DIR" 2>&1 | tail -40',
    ),
    code(
        "import json, glob",
        "",
        "runs = sorted(glob.glob(str(CKPT / '*' / 'summary.json')), key=os.path.getmtime)",
        "summary = json.load(open(runs[-1]))",
        "dice = summary.get('overfit_3d_mean')",
        "print(json.dumps(summary, indent=2))",
        "",
        "assert dice is not None, 'No overfit result found in the latest run.'",
        "if dice <= 0.95:",
        "    raise SystemExit(",
        "        f'AC-0 FAILED: 3D Dice {dice:.4f} <= 0.95.\\n'",
        "        'Do NOT run fold 0. Record it in the T2 thread and run the Debugger checklist:\\n'",
        "        '  labels -> spacing/orientation -> leakage -> augmentation -> loss/metric -> optimisation')",
        "print(f'\\nAC-0 PASSED: 3D Dice {dice:.4f} > 0.95. Fold 0 is cleared to run.')",
    ),
    md(
        "## 6. Fold 0 - the real run",
        "",
        "150 fixed epochs, and the **last checkpoint is the model**. Validation runs every 5 epochs and is logged but",
        "never used to stop or select (M2-Q02 option A); `best.pt` is written for diagnostics only. Checkpoints land",
        "on Drive every epoch.",
        "",
        "If the session drops, use the resume cell below.",
    ),
    code(
        '!hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold 0 --checkpoint-dir "$CKPT_DIR"',
    ),
    code(
        "# Resume after a disconnect: set RUN_ID from the output above, then run this cell.",
        "RUN_ID = ''",
        "if RUN_ID:",
        "    os.environ['RESUME'] = str(CKPT / RUN_ID / 'last.pt')",
        '    !hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold 0 --checkpoint-dir "$CKPT_DIR" --resume "$RESUME"',
        "else:",
        "    print('Set RUN_ID first.')",
    ),
    md(
        "## 7. Read the result, and check the leakage alarm",
        "",
        "**AC-1 is LV Dice > 0.90**, meaned over ED and ES on the 20 fold-0 validation patients.",
        "",
        "The alarm thresholds come from `Algorithms/Losses and Segmentation Metrics`: a score *above* human",
        "inter-observer repeatability is evidence of leakage, not of a good model. If one trips, stop and check the",
        "splits before celebrating.",
    ),
    code(
        "import pandas as pd",
        "",
        "runs = sorted(glob.glob(str(CKPT / '*' / 'summary.json')), key=os.path.getmtime)",
        "summary = json.load(open(runs[-1]))",
        "run_dir = Path(runs[-1]).parent",
        "print(json.dumps(summary, indent=2))",
        "",
        "rows = json.load(open(run_dir / 'val_per_patient.json'))",
        "df = pd.DataFrame(rows)",
        "print('\\nPer-patient validation Dice (20 patients):')",
        "print(df.round(3).to_string(index=False))",
        "print('\\nMeans:')",
        "print(df.drop(columns=['pid']).mean().round(4).to_string())",
    ),
    code(
        "lv  = summary.get('final_val_LV')",
        "myo = summary.get('final_val_MYO')",
        "rv  = summary.get('final_val_RV')",
        "print(f'LV {lv:.4f} | MYO {myo:.4f} | RV {rv:.4f}')",
        "print('\\nAC-1 (LV > 0.90):', 'PASS' if lv and lv > 0.90 else 'FAIL')",
        "",
        "alarms = [n for n, v, t in (('LV', lv, 0.96), ('RV', rv, 0.93), ('MYO', myo, 0.92)) if v and v > t]",
        "if alarms:",
        "    print(f'\\n*** LEAKAGE ALARM on {alarms}: above human inter-observer repeatability. ***')",
        "    print('Stop. Re-run the leakage check and confirm the splits before reporting this.')",
        "else:",
        "    print('\\nNo leakage alarm.')",
    ),
    md(
        "## 8. Take the evidence home",
        "",
        "Everything a HANDOFF needs under Protocol section 4: the config, seed, run id, commit, wall-clock time, GPU,",
        "the per-patient table and the loss curve. Copy these numbers into **E01 - Baseline fold 0**.",
    ),
    code(
        "import matplotlib.pyplot as plt",
        "",
        "h = pd.DataFrame(json.load(open(run_dir / 'history.json')))",
        "fig, ax = plt.subplots(1, 2, figsize=(11, 3.6), dpi=140)",
        "ax[0].plot(h['epoch'], h['loss'])",
        "ax[0].set_xlabel('epoch'); ax[0].set_ylabel('training loss'); ax[0].grid(alpha=.3)",
        "if 'val_LV' in h.columns:",
        "    v = h.dropna(subset=['val_LV'])",
        "    for c, lab in (('val_LV', 'LV'), ('val_MYO', 'MYO'), ('val_RV', 'RV')):",
        "        if c in v.columns:",
        "            ax[1].plot(v['epoch'], v[c], marker='o', ms=3, label=lab)",
        "    ax[1].axhline(0.90, ls='--', c='k', lw=.8)",
        "    ax[1].legend(); ax[1].set_ylabel('validation Dice')",
        "ax[1].set_xlabel('epoch'); ax[1].grid(alpha=.3)",
        "fig.tight_layout()",
        "fig.savefig(run_dir / 'loss_curve.png')",
        "print('saved', run_dir / 'loss_curve.png')",
    ),
    code(
        "print('=== paste this into the T2 thread as the HANDOFF ===')",
        "print('config:       configs/seg/unet_r34_dicece.yaml')",
        "print('fold:         0')",
        "print(f\"seed:         {summary.get('seed', 0)}\")",
        "print(f\"run id:       {summary.get('run_id')}\")",
        "print(f\"commit:       {summary.get('commit')} (dirty={summary.get('dirty')})\")",
        "print(f\"wall clock:   {summary.get('wall_clock_s')} s\")",
        "print(f'GPU:          {torch.cuda.get_device_name(0)}')",
        "print(f'val LV/MYO/RV: {lv:.4f} / {myo:.4f} / {rv:.4f}')",
        "print(f'checkpoints:  {run_dir}')",
    ),
    md(
        "---",
        "",
        "**Still to do after this run** (M2-T3 onward): the other four folds, the out-of-fold masks M6 depends on,",
        "the nnU-Net reference, post-processing and QC. The test set stays closed until MS1, and every touch goes in",
        "the Test-Set Access Log.",
    ),
]

notebook = {
    "cells": cells,
    "metadata": {
        "accelerator": "GPU",
        "colab": {"provenance": [], "gpuType": "T4", "toc_visible": True},
        "kernelspec": {"display_name": "Python 3", "name": "python3"},
        "language_info": {"name": "python"},
    },
    "nbformat": 4,
    "nbformat_minor": 0,
}

out = Path(__file__).resolve().parents[1] / "notebooks" / "colab_m2_fold0.ipynb"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(notebook, indent=1), encoding="utf-8")
print("wrote", out, "-", len(cells), "cells")
