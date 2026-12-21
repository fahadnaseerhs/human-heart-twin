"""Generate notebooks/colab_m2_folds1to4.ipynb.

The notebook is the artifact, but it is generated from this file because a
.ipynb is unreviewable in a diff: a one-word change to a markdown cell shows up
as a rewritten JSON blob. Edit here, re-run, commit both.

    python scripts/build_colab_folds1to4_notebook.py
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
        "# M2 - Baseline 2D U-Net, folds 1-4 (Colab GPU)",
        "",
        "Runs the remaining four folds (**folds 1, 2, 3, 4**) of M2 Baseline 2D U-Net with the exact same",
        "150-epoch config (`configs/seg/unet_r34_dicece.yaml`, M2-Q02 Option A) used for fold 0",
        "(`dcf72c93e056486aa7cf1f61b0001c15`).",
        "",
        "- **Reuses `MyDrive/heart-twin/colab_fold0.zip`:** `scripts/pack_for_colab.py` already bundled all 100",
        "  prepared training patients, so no re-packing or re-upload is needed.",
        "- **Skips the S2-15 overfit gate:** already passed at **0.9550** in E01 (`dcf72c93e056486aa7cf1f61b0001c15`).",
        "- **Expected runtime:** ~20.5 min/fold on an L4 (~80-85 min total for folds 1-4), or longer on a T4.",
    ),
    md(
        "## 1. Check the GPU",
        "",
        "Verify a CUDA GPU (L4 or T4) is attached before mounting Drive or installing packages.",
    ),
    code(
        "!nvidia-smi",
        "import torch",
        "print('torch', torch.__version__, '| cuda available:', torch.cuda.is_available())",
        "assert torch.cuda.is_available(), 'No GPU. Runtime -> Change runtime type -> GPU (L4 or T4).'",
        "print('device:', torch.cuda.get_device_name(0))",
    ),
    md(
        "## 2. Mount Drive and unpack",
        "",
        "Checkpoints are written **to Drive** every epoch, so a disconnect costs at most one epoch.",
    ),
    code(
        "from google.colab import drive",
        "drive.mount('/content/drive')",
    ),
    code(
        "import os",
        "from pathlib import Path",
        "",
        "DRIVE  = Path('/content/drive/MyDrive/heart-twin')",
        "BUNDLE = DRIVE / 'colab_fold0.zip'",
        "CKPT   = DRIVE / 'checkpoints'",
        "CKPT.mkdir(parents=True, exist_ok=True)",
        "os.environ['BUNDLE_PATH'] = str(BUNDLE)",
        "os.environ['CKPT_DIR'] = str(CKPT)",
        "",
        "assert BUNDLE.exists(), f'{BUNDLE} not found. Upload colab_fold0.zip to MyDrive/heart-twin/.'",
        "print(f'{BUNDLE} ({BUNDLE.stat().st_size/1e6:.0f} MB)')",
    ),
    code(
        '!unzip -q -o "$BUNDLE_PATH" -d /content',
        "%cd /content/heart-twin",
        "!cat COLAB_MANIFEST.json",
    ),
    md(
        "## 3. Install",
        "",
        "Install missing dependencies first, then `--no-deps -e .` so pip does not replace Colab's CUDA torch.",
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
        "Confirm splits integrity and verify all 100 prepared patients exist in the cache for folds 1-4.",
    ),
    code(
        "placeholder = Path('/content/acdc_not_uploaded')",
        "placeholder.mkdir(exist_ok=True)",
        "(placeholder / 'README.txt').write_text(",
        "    'Deliberately empty. Training reads the prepared cache in outputs/cache/seg_1p50mm/.\\n'",
        "    'The raw 2.3 GB ACDC dataset is not uploaded to Colab.\\n')",
        "os.environ['HEARTTWIN_DATA'] = str(placeholder)",
        "",
        "!python -m hearttwin.splits.check",
        "!hearttwin seg check-cache --fold 1",
        "!hearttwin seg check-cache --fold 2",
        "!hearttwin seg check-cache --fold 3",
        "!hearttwin seg check-cache --fold 4",
    ),
    md(
        "## 5. Train Folds 1, 2, 3, and 4",
        "",
        "150 fixed epochs per fold; `last.pt` is the model (M2-Q02 Option A) and checkpoints land on Drive",
        "every epoch. Each fold runs in its own cell so output streams cleanly and partial progress is preserved.",
    ),
    code(
        '!hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold 1 --checkpoint-dir "$CKPT_DIR"',
    ),
    code(
        '!hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold 2 --checkpoint-dir "$CKPT_DIR"',
    ),
    code(
        '!hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold 3 --checkpoint-dir "$CKPT_DIR"',
    ),
    code(
        '!hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold 4 --checkpoint-dir "$CKPT_DIR"',
    ),
    code(
        "# Optional resume cell (skipped automatically during Run All unless both values are set).",
        "RESUME_FOLD = None",
        "RUN_ID = ''",
        "if RESUME_FOLD is not None and RUN_ID:",
        "    os.environ['RESUME'] = str(CKPT / RUN_ID / 'last.pt')",
        "    os.environ['RESUME_FOLD'] = str(RESUME_FOLD)",
        '    !hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold "$RESUME_FOLD" --checkpoint-dir "$CKPT_DIR" --resume "$RESUME"',
        "else:",
        "    print('Resume skipped (set RESUME_FOLD and RUN_ID to resume an interrupted fold).')",
    ),
    md(
        "## 6. Summary, Leakage Alarm Check & Loss Curves",
        "",
        "Summarises all completed 150-epoch runs under `CKPT`, checks AC-1 (`LV > 0.90`) and the leakage",
        "alarms (`LV > 0.96`, `RV > 0.93`, `MYO > 0.92`), generates `loss_curve.png` where missing, and prints",
        "a HANDOFF block.",
    ),
    code(
        "import glob",
        "import json",
        "import pandas as pd",
        "import matplotlib.pyplot as plt",
        "",
        "summary_paths = sorted(glob.glob(str(CKPT / '*' / 'summary.json')), key=os.path.getmtime)",
        "records = []",
        "for sp in summary_paths:",
        "    s = json.loads(Path(sp).read_text(encoding='utf-8'))",
        "    if s.get('epochs') != 150:",
        "        continue",
        "    run_dir = Path(sp).parent",
        "    lv = s.get('final_val_LV')",
        "    myo = s.get('final_val_MYO')",
        "    rv = s.get('final_val_RV')",
        "    alarms = [n for n, v, t in (('LV', lv, 0.96), ('RV', rv, 0.93), ('MYO', myo, 0.92)) if v and v > t]",
        "    records.append({",
        "        'run_id': s.get('run_id'),",
        "        'final_val_LV': lv,",
        "        'final_val_MYO': myo,",
        "        'final_val_RV': rv,",
        "        'wall_clock_s': s.get('wall_clock_s'),",
        "        'AC1_PASS': bool(lv and lv > 0.90),",
        "        'leakage_alarms': ','.join(alarms) if alarms else 'none',",
        "        'run_dir': str(run_dir),",
        "    })",
        "    hist_path = run_dir / 'history.json'",
        "    curve_path = run_dir / 'loss_curve.png'",
        "    if hist_path.exists() and not curve_path.exists():",
        "        h = pd.DataFrame(json.loads(hist_path.read_text(encoding='utf-8')))",
        "        if not h.empty and 'epoch' in h.columns and 'loss' in h.columns:",
        "            fig, ax = plt.subplots(1, 2, figsize=(11, 3.6), dpi=140)",
        "            ax[0].plot(h['epoch'], h['loss'])",
        "            ax[0].set_xlabel('epoch'); ax[0].set_ylabel('training loss'); ax[0].grid(alpha=.3)",
        "            if 'val_LV' in h.columns:",
        "                v = h.dropna(subset=['val_LV'])",
        "                for c, lab in (('val_LV', 'LV'), ('val_MYO', 'MYO'), ('val_RV', 'RV')):",
        "                    if c in v.columns:",
        "                        ax[1].plot(v['epoch'], v[c], marker='o', ms=3, label=lab)",
        "                ax[1].axhline(0.90, ls='--', c='k', lw=.8)",
        "                ax[1].legend(); ax[1].set_ylabel('validation Dice')",
        "            ax[1].set_xlabel('epoch'); ax[1].grid(alpha=.3)",
        "            fig.tight_layout()",
        "            fig.savefig(curve_path)",
        "            plt.close(fig)",
        "            print('saved', curve_path)",
        "        else:",
        "            print('skipped empty history:', hist_path)",
        "",
        "summary_df = pd.DataFrame(records)",
        "print('=== Completed 150-epoch runs ===')",
        "if not summary_df.empty:",
        "    print(summary_df.drop(columns=['run_dir']).round(4).to_string(index=False))",
        "else:",
        "    print('No completed 150-epoch runs found.')",
        "",
        "print('\\n=== HANDOFF ===')",
        "print('config:       configs/seg/unet_r34_dicece.yaml')",
        "print(f'GPU:          {torch.cuda.get_device_name(0)}')",
        "for r in records:",
        "    print(f\"{r['run_id']}: LV={r['final_val_LV']:.4f} MYO={r['final_val_MYO']:.4f} RV={r['final_val_RV']:.4f} | dir={r['run_dir']}\")",
    ),
]

notebook = {
    "cells": cells,
    "metadata": {
        "accelerator": "GPU",
        "colab": {"provenance": [], "gpuType": "L4", "toc_visible": True},
        "kernelspec": {"display_name": "Python 3", "name": "python3"},
        "language_info": {"name": "python"},
    },
    "nbformat": 4,
    "nbformat_minor": 0,
}

out = Path(__file__).resolve().parents[1] / "notebooks" / "colab_m2_folds1to4.ipynb"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(notebook, indent=1), encoding="utf-8")
print("wrote", out, "-", len(cells), "cells")
