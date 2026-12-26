<h1 align="center">Heart Twin</h1>

<p align="center">
  A patient's own heart, outlined by a neural network from cardiac MRI, beating in a browser —
  and a heart attack you can cause in it, solved live while you watch.
</p>

<p align="center">
  <strong>Research use only. Not a medical device. Not for diagnosis or advice.</strong>
</p>

---

## What this is

Five people's hearts, one for each diagnosis in the [ACDC](https://creatis.insa-lyon.fr/Challenge/acdc/databases.html)
cardiac MRI dataset. For each of them the page shows the heart our network outlined, what the classifier decided and
the measurements it decided from, every one of the 100 development patients with the 89 it got right and the 11 it got
wrong, and a heart attack you can start yourself.

The attack is not a recording. Six blood volumes, valve rules, chamber elastance and the autonomic reflexes are
integrated at 1 ms steps **in your tab**, starting from that patient's measured MRI volumes. Shut the front artery and
the pain answer drives the pulse up; shut the right one and you get the bradycardia and the falling pressure of an
inferior attack. Wait and the muscle dies on a published timetable. Break the rhythm and nothing pumps: the pressure
collapses, consciousness goes in seconds, the heart stops minutes later.

> **Why there are no pictures here yet.** Every figure of one of these hearts is drawn from ACDC data, whose
> official distribution states no licence — only that the paper be cited. Screenshots are held back until those
> terms are confirmed in writing. Run it yourself and you will see all of it. See [`NOTICE`](NOTICE).

### The rules the page keeps

- **Every number says where it comes from** — measured, learned, simulated or assumed. A number that does not exist
  reads *not available*; it is never a zero and never a guess. A test fails the build if an untagged number appears.
- **Measured beats assumed.** The ECG shapes are median beats from recordings made while a balloon blocked that very
  artery ([STAFF III](https://physionet.org/content/staffiii/)); how fast muscle dies comes from
  Reimer and Jennings 1977; the chaotic rhythm's rate, size and fading are measured
  over [vfdb](https://physionet.org/content/vfdb/)'s fibrillation episodes; which way the nerves swing follows
  [Webb 1972](https://pubmed.ncbi.nlm.nih.gov/4402759/). What is fitted or assumed says so, in one list, repeated word
  for word in the report.
- **Nothing is predicted that cannot be.** Whether the rhythm breaks is offered with its published chance, never as a
  forecast for a person.
- **Nulls are reported as nulls.** Pretraining the ECG arm on 345,754 exams produced no measurable improvement, and
  the project says so in the same breath as its good results.

## What it scored

| | Result | Measured on |
|---|---|---|
| Heart outlining (2D U-Net, 5-fold) | Dice **0.913** out-of-fold | 100 patients, each scored by a model that never saw them |
| Naming the disease from the MRI | **89 / 100** (logistic regression) | the same 100, nested cross-validation |
| ECG arm, separate | macro AUC **0.914**, MI **0.929** | PTB-XL fold 10, opened once |
| ECG pretraining (345,754 exams) | **no measurable gain** | all ten paired deltas span zero |

The 50 held-out ACDC test patients have never been opened.

**Read [`docs/VERSION_1.md`](docs/VERSION_1.md) before trusting anything here.** It lists every restriction: whose
hearts these are, what the simulation leaves out, and what this version may not be used for.

## The page

```powershell
cd web
npm install
$env:HEARTTWIN_BUNDLES = "<repo>\viewer\bundles"   # built patient files, never in git
npm run dev
```

```powershell
npm run check     # types, lint and unit tests
npx playwright test --workers 1
```

It is a React 19 + TypeScript + Vite app in [`web/`](web/), drawn with three.js and uPlot. The first load is capped at
**12 MB** per heart and the cap is enforced by a test. The equations behind the attack, with their sources, are in
[`docs/LIVE_HEART.md`](docs/LIVE_HEART.md); none of them appears on the page itself.

## The pipeline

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

## Where to read what

| | |
|---|---|
| [`docs/VERSION_1.md`](docs/VERSION_1.md) | What this version is, and **every restriction**. Read first. |
| [`docs/LIVE_HEART.md`](docs/LIVE_HEART.md) | The heart-attack equations, their constants and their sources |
| [`docs/PROJECT_REPORT.md`](docs/PROJECT_REPORT.md) | The page's own report: whose hearts, credits, every assumption word for word |
| [`CHANGELOG.md`](CHANGELOG.md) | What landed in 1.0, including the gate it misses |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | The five rules that keep the claims honest, and how to check your work |
| [`docs/adr/`](docs/adr/) | Recorded decisions, including ADR 0005 on the page and the live heart |
| [`docs/research.md`](docs/research.md), [`docs/physiology.md`](docs/physiology.md) | The expert viewer and the exercise comparison |

## Licence

The **code** is licensed under [Apache-2.0](LICENSE). The **writing** in this repository — the README, `docs/`, the
ADRs and the report — is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Neither covers the data this rests on, or anything drawn from it. **ACDC and the Málaga treadmill tests are
non-commercial**; the PhysioNet sets require credit. [`NOTICE`](NOTICE) names every borrowed part and its terms, and
Apache-2.0 requires that `NOTICE` travel with any copy.

## What it is not

Not a medical device. Not a diagnosis, a prognosis, or advice to exercise or stop. It cannot say what will happen to
the person whose scan is drawn. It is a research instrument that shows what the data supports, and says where that
stops.
