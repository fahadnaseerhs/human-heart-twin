# From body to beat · M8 research extension

**Coder handoff · in review · 2026-12-23.** Baseline Ruff clean and 354 Python tests passed with slow tests excluded. Full extension run 375 passed, five notebook checks skipped by design, 63 existing scikit-image deprecation warnings. Three Chrome tests passed. Ruff, scoped formatting, mypy on eight files, JS syntax and Python wheel build passed. After type narrowing, the 16 research tests and patient001 adapter passed again. Both public archive checksums matched. No retraining, split edits, protected test access or external deployment. Independent review of phase correspondence and calibration is still needed.

**Local research only.** The creator dashboard remains at `/` or `/#creator`. Use Explore for the same development scan. Under Effort choose an independent acquisition to leave the ACDC context, inspect a frozen forecast and reveal its matched observation. The public exercise participant has no connection to the selected ACDC case.

## Runbook

From the checkout in PowerShell, use Python 3.12, Node 24 and local Chrome. The existing CPU environment suffices. The viewer now uses npm's locked copies of Three r160 and NiiVue 0.68.2. No CDN or inference service is needed at replay time.

```powershell
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev,ecg]"
npm ci --prefix viewer
python -m hearttwin.research case patient001 patient021 patient041 patient061 patient081
npm run dev --prefix viewer
# http://127.0.0.1:5173/#heart
```

The case command expects the saved M8 bundles, the matching M2 manifest and predicted NIfTIs under `outputs/pred/baseline_5fold/`. For one case pass just `patient001`. To regenerate a missing development bundle, use the existing `python scripts/build_patient_bundle.py --patient patient001 --data-root C:\data\acdc_official` with the five local checkpoint paths listed there. It runs cine inference and updates the index. **Never point it at protected participants.** No training, split edits or test access are required. Re-run the case command after replacing any bundle.

Optional independent reference flow and atlas, both replayable without the solver or source OBJ archive once generated

```powershell
python -m pip install "svzerod==3.2"
python -m hearttwin.research reference-flow
python scripts/build_reference_atlas.py "$env:LOCALAPPDATA\Temp\ht-reference"
```

Flow fetches a single pinned [network](https://github.com/SimVascular/svZeroDSolver/blob/b56efa185d65eef4659aeb8b5ebd1966c9ef3ddc/tests/cases/closedLoopHeart_singleVessel.json) on first use, checks its SHA-256 and caches it under `outputs/`. The atlas command expects [partof_element_parts.txt](https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/partof_element_parts.txt) and [partof_BP3D_4.0_obj_99.zip](https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/partof_BP3D_4.0_obj_99.zip) saved as `atlas.zip` in the given folder. BodyParts3D © The Database Center for Life Science, [CC BY 4.0](https://dbarchive.biosciencedbc.jp/update_histories/180). Selected, grouped, transformed and recoloured for display.

For the public LV pilot, keep [contour_files.tgz and end_expiration_indexes.tgz](https://zenodo.org/records/10639392) outside Git as `contours.tgz` and `indexes.tgz` in the same directory. Schilling, Uecker & Unterberg-Buchwald, v1.1.0, CC BY 4.0. Compare `Get-FileHash -Algorithm MD5` with the record's checksums before use. No extraction, BART installation, ECG or weights required. Temporary files may be evicted.

```powershell
$study = "$env:LOCALAPPDATA\Temp\ht-research-10639392"
python -m hearttwin.research.exercise $study A
python -m hearttwin.research.exercise $study B
# Refresh /#effort. Each command prints a new immutable-by-convention path and per-model errors.
```

For a different local study, supply a deidentified Plan JSON and a separate Reading JSON outside the viewer. These commands are independent. Give the forecast process only the former. Run verification after freezing, then refresh the page.

```powershell
python -m hearttwin.research freeze C:\study\plan.json
python -m hearttwin.research verify viewer\bundles\studies\<printed-id>\forecast.json C:\study\observation.json
```

Compact example of a valid A input using the pilot rest measurement, rounded for readability

```json
{"experiment":"A","target":"first","workload":1,"rest":{"identity":{"participant":"vol09","session":"zenodo10639392-vol09","protocol":"rt-end-expiration","posture":"supine","activity":"ergometer","chamber":"LV","workload_unit":"stage"},"stage":"rest","workload":0,"source":"10639392/vol09_rt_manual.txt","origin":"image-derived","volumes":{"edv_ml":95.31306,"esv_ml":50.32967}}}
```

A target Reading has the same structure as `rest`, with the new stage, workload, source and observed volumes. A B plan needs the matched first Reading and targets second. Supply `hr_bpm` and `rate_source` together inside volumes only for a rate measured in that same window. The importer must establish timing and identity before creating a Reading. A source string alone cannot verify clock alignment. Only W and ordinal stage are accepted workload units.

```powershell
ruff check .
ruff format --check src/hearttwin/research tests/test_research.py scripts/build_reference_atlas.py
python -m pytest -q
python -m pip install mypy==1.19.1
python -m mypy --ignore-missing-imports --follow-imports=silent --cache-dir outputs/mypy src/hearttwin/research scripts/build_reference_atlas.py
python -m pip wheel --no-deps --no-build-isolation . -w outputs/wheels
npm test --prefix viewer
```

The repo has no frontend compilation step. Playwright starts loopback port 5193, uses Chrome or `$env:HT_BROWSER="msedge"`, and stores deidentified captures in ignored `outputs/browser-tests`. Local case, verified study and optional solver tests skip when their respective prerequisites are absent. Other Python tests use phantoms. Only changed Python files are formatter-gated.

## Architecture and audit

```text
training NIfTI + Info.cfg → io/acdc.py, io/cache.py → seg/preprocess.py → seg/infer.py
  → seg/oof.py → predicted NIfTI + manifest ─┐
expert mask → separate M1/M5 comparison     ├→ scripts/build_patient_bundle.py → viewer/bundles/<pid>/
cine → temporal/cine.py → mesh/surface.py ──┘   bundle.json, GLB sequence, NIfTI
  → research/case.py → research/case.json + slice PNGs → viewer/app.js + explore.js
public manual polygons + indices → research/exercise.py → Reading → forecast.Plan
  → forecast.freeze → studies/<digest>/forecast.json → verify.verify ← independent target Reading
  → verification.json → viewer/experiments.js on reveal
pinned JSON → research/flow.py → reference-flow.json ↗       reference atlas → atlas.glb
Drive + Colab → M12 ECG arm (separate data, models and evaluation)
```

* Package root is `src/hearttwin/`. The existing `cli.py` owns metrics, seg and ecg commands. M1 uses `metrics/volumes.py`, `function.py` and `report.py`. M5 uses `regional/features.analyze_masks`, thickness and AHA assignment. M4 produces per-frame marching cubes surfaces centred at ED. These share an origin but have no tracked vertices. `sim/` contained no working M7 engine. Decision C08's cuff-based PV work still needs a pressure acquisition.
* New `research/case.build_case(pid) → CaseResult` verifies development ID, fold, run manifest, ED/ES indices, saved mask equality, affine/grid, spacing and cine volumes. It uses the same original model masks as M8 and exports display-windowed images, subpixel contour lines and per-region endocardial points. Annotation indices govern ED/ES comparisons. M3 detected extrema remain in Creator. ACDC headers can omit the unit code and affine scale. This adapter accepts unknown units only under the established ACDC mm convention, uses pixdim and preserves the source affine separately. An irregular series requires physical slice coordinates and a separate adapter.
* The case contract includes participant, derived session key, scan modality, nullable acquisition time, build UTC, posture and workload, zero-based phase frames, Z/Y/X shape and mm spacing, XYZ affine, ED centroid, source masks, checkpoint run ID, units, QC, exclusions, origin, validation and nullable uncertainty. Session denotes the dataset series, not an independently verified visit timestamp. GLB points are `[z,y,x] * spacing - center` in local mm. Source pixel centres use x,y. No scanner-to-torso transform is asserted.
* `forecast.predict(Plan)` has no label reader. `freeze(plan, root)` writes canonicalized inputs, cutoff stage, UTC freeze time, target, versions, development slopes, units and forecasts into a new digest directory. `verify(path, observation)` checks the digest **before** loading the target, requires full identity, protocol, posture, activity, chamber, workload unit, stage and load, then exclusively creates a report. Signed error is forecast minus observation. Null pairs stay null. Change workload, source or parameters by freezing anew. Missing calibration never becomes a simulation. A SHA directory detects accidental edits, not malicious rewriting.
* Node `viewer/serve.mjs` serves static files and the existing PNG save route. New loopback GET `/studies.json` lists IDs and verification presence only. No Python API or cloud deployment. The local browser loads forecasts ahead of reveal and verification only on request. This is a replay gate, not access control. For prospective work keep target files in separate restricted storage until all forecasts are sealed. Keep local bundles, outputs, raw signals and weights out of Git, public builds and shared sync folders. The checkout is under OneDrive, so check local sync policy before introducing new private records. Use only deidentified data here.
* The current checkout supersedes older “unbuilt” README and vault entries. `configs/seg/unet_r34_dicece.yaml`, model code, five checkpoints and `outputs/pred/baseline_5fold/manifest.json` support the reported ResNet-34 U-Net pipeline. Re-averaging `reports/tables/m2_oof_seg.csv` gives 0.912833 over 100 development IDs. Fold 0 phase means averaged equally give LV 0.9333, MYO 0.8806 and RV 0.9126. The earlier 0.930/0.874/0.909 may reflect a different aggregation or evaluation. No raw training replay or independent validation. Mirror checks and nnU-Net references do not establish either.
* M6 `diagnosis/features.py` extracts 18 columns. `diagnosis/classifier.py` aligns outer folds with `splits/acdc_v1.json`, tunes in four inner folds and fits preprocessing in pipelines. `reports/tables/m6_nested_cv.json` records OOF masks, rules 81%, logistic 89% (selected by log loss 0.2888), RF 91%, Extra Trees 92%. `outputs/models/m6_diagnosis_oof.joblib` feeds Creator. Patient-level M2 holdout is checked. Features are precomputed across folds, so segmenters for outer training rows can have seen outer validation cases. No proof of strictly nested end-to-end isolation. Refit segmentation within training partitions for that claim. Keep expert features and M5 reference z-scores separate from OOF evaluation. M6 scores have no mechanical meaning.
* `ecg/spec.py`, `preprocess.to_common`, `model.py`, `train.py`, `eval.py`, `configs/ecg/`, `splits/ecg_v1.json` and Colab notebooks define M12. Common input is 4096 × 12, 400 Hz, mV before normalization. The vault reports 21,375 PTB-XL records sharded vs 21,799 nominal and 345,754 CODE vs 345,779 nominal. Version and exclusion reconciliation remains open. Macro/MI AUC 0.914/0.929 and no measurable pretraining gain are reported cohort results only. No fold 10 replay, no matching ECG, no mapping to injury location, probabilities of personal disease, exercise limits or global health score. The 50 ACDC test cases and fold 10 stayed closed.
* [Experimental evidence and calculations](experiments.md) and [viewer and dependency decisions](integration.md) complete the handoff.
