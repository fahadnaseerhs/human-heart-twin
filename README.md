# heart-twin

Patient-specific beating heart twin built from ACDC cardiac cine MRI.
The plan, decisions and module notes live in the Obsidian vault, not here.

See the [M8 research runbook](docs/research.md) for the existing creator dashboard,
MRI evidence explorer, frozen exercise forecasts, verification and optional atlas and circulation adapters.
See the [personalized exercise MRI comparison](docs/physiology.md) for the optional 0D simulator,
paired errors, reproduction commands and numerical limitations.

## Setup (Windows, PowerShell)

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install torch --index-url https://download.pytorch.org/whl/cpu
pip install -e ".[dev]"
hearttwin --version
```

Data lives outside the repository. Point `HEARTTWIN_DATA` at the folder that holds `training/` and `testing/`:

```powershell
$env:HEARTTWIN_DATA = "C:\data\acdc_official"
```

## Checks

```powershell
ruff check .
pytest -q
pytest -q -m "not slow"   # skip the tests that build a full-size network
```

The tests use synthetic phantoms and a fake cache, so they pass with no ACDC data present.

## Layout

| Package | Module | What |
|---|---|---|
| `hearttwin.io` | M0 | ACDC loading, `Info.cfg`, NIfTI read/write, the per-patient cache |
| `hearttwin.splits` | M0 | the 5-fold split and the leakage assertion |
| `hearttwin.metrics` | M1 | volumes, EF, LV mass, BSA, reference ranges, the clinical table and its figures |
| `hearttwin.seg` | M2 | the 2D U-Net: preprocessing, slice dataset, transforms, training, inference |
| `hearttwin.ecg` | M12 | the ECG arm: CODE-15%/PTB-XL readers, the common representation, shards, the 1D ResNet, training, evaluation |
| `hearttwin.config` | — | config loading, `--set` overrides and the LR schedule, shared by both arms |
| `hearttwin.diagnosis`, `.mesh`, `.regional`, `.temporal` | M3–M6 | cine segmentation and curves, surfaces, regional measurements, MRI classification |
| `hearttwin.research`, `viewer/` | M8 | development case evidence, forecast and verification, independent reference flow |

Axis order everywhere is `(Z, H, W)` with spacing `(dz, dy, dx)` in mm, where `dz` is the **slice spacing** from the
header. Labels are the ACDC convention: 0 background, 1 RV, 2 MYO, 3 LV.

## Commands

```powershell
# M1 — the clinical table from the expert masks
hearttwin metrics --source expert --split train --figures

# M8 — the dashboard's living heart (then `node viewer/serve.mjs` and open the front page)
python scripts/build_real_heart.py --example --patients patient001,patient021   # about 5 minutes a patient; needs the exercise study
python scripts/build_cine_outlines.py C:/data/acdc_official patient001 patient021   # the AI's outlines on the moving MRI

# M2 — the data pipeline
hearttwin seg stats --fold 0                 # slice counts, empty-slice rate, per-class counts
hearttwin seg preview --fold 0               # augmentation preview grid

# M2 — training
hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold 0 --overfit 4   # S2-15 sanity check
hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold 0               # the real run (needs a GPU)
hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold 0 --set train.epochs 5

# M2 — inference
hearttwin seg infer --pid patient101 --checkpoint outputs/checkpoints/<run_id>/last.pt
```

## Training on Colab

There is no NVIDIA GPU on the development laptop, so the real runs happen on a Colab T4 (decision C03).

```powershell
hearttwin seg check-cache --fold 0        # is every patient of the fold prepared?
python scripts/pack_for_colab.py --fold 0 # -> outputs/colab_fold0.zip (315 MB)
```

Upload the archive to `MyDrive/heart-twin/`, then open `notebooks/colab_m2_fold0.ipynb` on a T4.

The archive ships the **prepared cache**, not the raw ACDC — 315 MB instead of 2.3 GB — so Colab does no
preprocessing. The notebook gates itself on the S2-15 overfit check before spending an hour on the 150-epoch run,
checks the leakage alarm afterwards, and prints a handoff block for the vault.

Edit the notebook through `scripts/build_colab_notebook.py` and regenerate it; a `.ipynb` is unreviewable in a diff.

Reading the **test** patients is guarded: `hearttwin metrics --split test` refuses without `--confirm-test-access`,
because every test-set touch has to be recorded in the vault's Test-Set Access Log.

## M12 — the ECG arm (the headline claim, C09)

A 1D ResNet pretrained on CODE-15% (345,779 exams) and fine-tuned on PTB-XL (21,799 records) for five diagnostic
superclasses **including myocardial infarction**, against a PTB-XL-only control. The reported result is the
difference between them.

Install the extras (`h5py` for CODE's HDF5 parts, `wfdb` for PTB-XL's records):

```powershell
pip install -e ".[ecg,dev]"
```

**The 46 GB never comes to this laptop** (ADR 0003). It is downloaded inside Colab, converted once to float16
shards, and the raw parts are deleted; Drive keeps the shards. The pipeline is three notebooks and one local step:

```powershell
python scripts/pack_for_colab.py --code-only --out outputs/colab_code.zip   # upload to MyDrive/heart-twin/
```

| | where | what |
|---|---|---|
| `notebooks/colab_m12_data.ipynb` | Colab | download → probe keys and padding → shard → freeze the split. Resumable per part |
| `notebooks/colab_m12_pretrain.ipynb` | Colab | CODE-15% pretraining. `--resume auto`, checkpoint every epoch to Drive |
| `notebooks/colab_m12_finetune.ipynb` | Colab | the control **and** the fine-tune, same recipe, one session |
| `hearttwin ecg import-run` / `eval` | laptop | import both runs, then open PTB-XL fold 10 **once** |

```powershell
# the CPU gate, before any Colab time is spent
hearttwin ecg train --config configs/ecg/control_ptbxl.yaml --shards <shards> --split splits/ecg_v1.json --smoke 512

# after Colab: import, pick the MI operating point on validation, then the test fold once
hearttwin ecg import-run --source <drive>/heart-twin/ecg/checkpoints/control --kind control
hearttwin ecg eval --shards <shards> --split val  --split-file splits/ecg_v1.json --model control <ckpt> --model pretrained <ckpt>
hearttwin ecg eval --shards <shards> --split test --confirm-test-access --threshold <from val> ...
```

Reading PTB-XL's **fold 10** is guarded the same way as the ACDC test patients: `hearttwin ecg eval --split test`
refuses without `--confirm-test-access`, and every access goes in the vault's Test-Set Access Log.

Edit the notebooks through `scripts/build_colab_ecg_notebooks.py` and regenerate them.

## Experiment tracking

MLflow with a local SQLite store (decision C02):

```powershell
mlflow ui --backend-store-uri sqlite:///mlruns/mlflow.db
```

Every training run logs the resolved config, the seed, the git commit and a `git.dirty` tag before the first batch.

See `docs/adr/` for recorded decisions.
