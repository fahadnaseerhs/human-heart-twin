# Personalized LV simulation and exercise MRI

## Revision 2 · One-page viewer and corrected flow audit

The [local viewer](http://127.0.0.1:5173/) uses Three.js for interactive anatomy and Python for offline simulation.
The old body, heart, flow and effort links now open the same workspace. Advanced tools retains the original
research dashboard. Use the + button to see the illustrative flow routes or Conduction to see the right and
left bundle branches. The MRI view uses all time points from one central short-axis slice per development case.
The rendered beat follows the normalized LV volume curve. Its playback speed does not measure heart rate.

The 3D heart uses BodyParts3D heart parts, coronary arteries, veins, cropped great vessels and a smoothed
display surface between the LV wall and the coronary tree. The surface, twist, shortening, electrical pathways,
vessel highlights and four chamber routes are anatomical illustrations. They cannot localize disease or supply
velocities. The electrical schematic follows the [cardiac conduction sequence](https://my.clevelandclinic.org/health/body/21648-heart-conduction-system).
The separate ECG is a normalized lead II excerpt from [PTB-XL](https://physionet.org/content/ptb-xl/), development
record 1, fold 3. There is no ECG link to ACDC or the exercise volunteers. The displayed MRI class comes from
the pre-existing research classifier and is never fed to the solver.

After the standard local setup, case generation and reference-flow command below, use the same atlas folder
as scripts/build_reference_atlas.py. The asset builder expects the prepared PTB-XL training shard and
local development cine files. Generated files stay in ignored viewer/bundles. These commands create the
current viewer assets and recheck the revised predictions.

```powershell
python scripts/build_live_anatomy.py "$env:LOCALAPPDATA\Temp\ht-reference" C:\data\acdc_official
python -m hearttwin.research.cohort "$env:LOCALAPPDATA\Temp\ht-research-10639392" --revision
python -m hearttwin.research.flow_audit --revision
```

The revised output is in viewer/bundles/revision. The earlier forecasts remain in viewer/bundles/physiology.
This is a retrospective revision after seeing prior results. The original forecasts, MRI observations, stage
inputs and raw original volume curves matched exactly across all 13 scored transitions. The two stages overlap.
The revised forecast blends 25% of the 481-point physiological extrema with 75% of the latest individual
measurement plus mean development-stage change. These fixed weights were selected as a conservative
engineering choice. They have no established clinical meaning. SV and EF follow from the new pair of volumes.
The viewer draws the revised extrema on the normalized simulated curve. The solver conservation check is on
the raw unscaled physical network. The observation-scale forecast is not a measured flow field.

| Stage | EDV error mL | ESV error mL | SV error mL/beat | EF error pp |
|---|---:|---:|---:|---:|
| A · original → revised | 11.36 → 8.51 | 14.79 → 13.01 | 15.49 → 18.30 | 9.37 → 9.65 |
| B · original → revised | 13.06 → 12.78 | 8.00 → 7.41 | 6.15 → 6.99 | 3.48 → 4.37 |

The paired change intervals in B include zero for both volume endpoints. The stage mean still has lower
ESV error in A and lower EDV and ESV errors in B. The earlier solver performed better for SV and EF.
These data do not establish superiority on unseen volunteers.

The original audit integrated internal states even with closed valves. We now apply the
[solver's pressure and flow switch](https://github.com/SimVascular/svZeroDSolver/blob/b56efa185d65eef4659aeb8b5ebd1966c9ef3ddc/src/model/ClosedLoopHeartPulmonary.cpp#L247-L285)
before integrating inflow minus outflow. We also compare mitral inflow with the external outlet, accounting
for LV storage and the change in aortic pressure times compliance. The largest LV residual went from
22.440 mL to 0.0269 mL at 241 samples and 0.00311 mL at 481 samples. The independent outlet residual
was at most 0.00655 mL. The raw internal states can still be negative. These checks address the adapter's
interpretation of solver outputs, without changing the native solver. The 0.1 mL tolerance applies to the
revised high-resolution forecasts. Refinement from 241 to 481 points moved an extremum by up to 1.08 mL.

## Original experiment and setup

This optional experiment uses [Schilling et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC10866998/) and
[Zenodo 10639392, v1.1.0](https://zenodo.org/records/10639392) (CC BY 4.0).
It reuses the manual polygon reader, volume metrics, matched readings, statistical forecasts and
frozen verification workflow from the [pilot](experiments.md). It uses corrected contour coordinates,
without running a segmentation model. The results do not measure segmentation accuracy.

## Run locally

From the repository root in the project environment, place the two original Zenodo archives
`contour_files.tgz` and `end_expiration_indexes.tgz` in the same folder outside Git, named
`contours.tgz` and `indexes.tgz`. The reader checks both published MD5s. The first reference run
downloads the [pinned network](https://github.com/SimVascular/svZeroDSolver/blob/b56efa185d65eef4659aeb8b5ebd1966c9ef3ddc/tests/cases/closedLoopHeart_singleVessel.json)
to outputs and checks SHA-256. Later runs can use the cached file offline.

```powershell
python -m pip install -e ".[flow]"
python -m hearttwin.research reference-flow
$study = "$env:LOCALAPPDATA\Temp\ht-research-10639392"
python -m hearttwin.research.cohort $study --revision
python -m hearttwin.research.flow_audit --revision
python -m pytest -q tests/test_research.py tests/test_physiology.py
npm ci --prefix viewer
npm test --prefix viewer
node viewer/serve.mjs
```

Open [Exercise](http://127.0.0.1:5173/#effort), choose MRI cohort A or B and reveal the
observations. Change the Before selector for other comparators. Each card scales its own two bars.
Change Metric to inspect individual values. A fresh clone also needs the normal viewer setup
described in [research.md](research.md). No solver or archive is needed for browser replay.
Keep the local bundles and output screenshots out of Git and public deployments.

## Design

* Development A uses vol01–06. Evaluation uses vol07, 08, 10, 11, 12, 13, 14 and 15.
  Previous pilot vol05 stays in development and vol09 is omitted. B removes vol05, 11 and 13
  because they lack maximum-stress data. A and B overlap, so their counts cannot be added as unique people.
* A predicts first stress from rest. Index orientation follows the [authors' script](https://github.com/mrirecon/dl-segmentation-realtime-cmr/blob/main/scripts/assess_dl_seg.py).
  After freezing eight A predictions, the ES index for vol14 referenced missing slice/frame (10, 76).
  The original eight files were retained. All models were scored on the other seven, without shifting
  to frame 77. B can still use the available contours because its phase method does not use this index.
* B predicts maximum effort after the first workload. Rest and first fits are recorded. The first
  fit anchors the simulation, while the linear comparator uses both scans. Maximum-stress end-expiration
  indices are absent. B groups alternating annotations by phase within slice and uses the larger mean
  as ED at every stage. Breathing and skipped annotations can bias these estimates. Treat B as exploratory.
* The reader only decodes whitelisted files. Development acquisitions and evaluation rest are read first.
  All forecasts for a stage are saved before the evaluation target contours are parsed. A first-stage
  observations then become available for B calibration. The original archive hashes are integrity checks.
  Replays reuse identical forecasts and check saved reports against recomputed errors. This is a retrospective
  development experiment, without an externally blinded test set.
* Under ignored `viewer/bundles/physiology`, each experiment has an input-only forecast index
  and a separate SHA-256-addressed scored bundle loaded on reveal. Individual forecast folders are keyed
  by the original forecast bytes. The viewer checks the result digest, frozen forecasts and identities.
  This separation protects against accidental preview and file mix-ups. Local files remain accessible to the operator.

## What is personalized

The [timing method](https://github.com/mrirecon/dl-segmentation-realtime-cmr/blob/main/scripts/assess_dl_seg_utils.py)
uses successive ED frame gaps within slices at 33.28 ms/frame. We use LV annotations with sufficient
paired phases. This provides an MRI-derived rate estimate. Target-stage rates, contours, power and BP
are never used as predictors. The matched exercise stage is ordinal.

`physiology.py` sets the cardiac period in svZeroDSolver 3.2, runs 12 cycles and fits the effective
LV systolic elastance multiplier to the volume fraction ejected using a bracket of 0.35 to 12.
It scales the resulting LV volume curve to the earlier EDV. The gain is an observation scale,
not a rescaling of all blood volumes in the closed circuit. These effective parameters cannot uniquely
identify contractility, vascular resistance or compliance. There is no individualized pressure fit.
Development medians supply the additive rate change and multiplicative elastance and gain changes
between adjacent stages. The simulator uses 121 points per cycle during fitting and 241 for prediction.
The resulting extrema yield EDV and ESV, their difference gives SV and 100 × SV / EDV gives EF.
The control called stage mean simply adds the development group's average first-to-maximum EDV
and ESV changes to the person's first exercise scan.

## Results on corrected LV contours

Mean absolute error. Lower is better. EF error uses percentage points. Each comparison uses
the same volunteers within its experiment. The viewer reports 10,000 paired volunteer bootstrap
resamples (seed 10639392), conditional on the development fit. Small samples and protocol
uncertainty limit inference. The intervals do not include refitting or measurement uncertainty.

| Stage | Method | EDV mL | ESV mL | SV mL/beat | EF pp |
|---|---|---:|---:|---:|---:|
| A · 7 | Rest | 8.82 | 12.56 | 19.65 | 9.99 |
| A | Rest + development mean | 8.80 | 12.25 | 19.18 | 9.65 |
| A | Personalized 0D | 11.36 | 14.79 | 15.49 | 9.37 |
| B · 6 | Rest | 24.50 | 23.13 | 5.63 | 8.82 |
| B | Rest + twice the first-stage mean change | 38.94 | 24.26 | 14.69 | 4.62 |
| B | Individual linear extrapolation | 45.74 | 21.82 | 23.92 | 4.11 |
| B | First exercise unchanged | 35.12 | 22.48 | 12.64 | 5.11 |
| B | First exercise + stage mean | 12.62 | 7.15 | 7.31 | 4.92 |
| B | Personalized 0D | 13.06 | 8.00 | 6.15 | 3.48 |

The paired A stroke-volume change versus rest was −4.16 mL/beat (95% interval −5.09 to −3.15).
Every A stroke-volume forecast was still below the observed value. ESV error worsened for every A volunteer.
In B, EDV and ESV did not beat the stage mean. Their differences were +0.44 mL (−3.38 to +4.02) and
+0.85 mL (−2.55 to +4.06). The results do not justify replacing a simple model for absolute volumes.

## Original numerical checks before the valve correction

`flow_audit.py` reproduced every scored unscaled LV waveform with its saved gain. The maximum
absolute end-to-start LV difference was 0.026 mL. The maximum integrated difference between
external venous return and aortic output was below 0.005 mL per cycle. However, the internal
Q_LV signal showed large negative transients. The frozen internal Q_LA minus Q_LV integral
differed from LV storage change by up to 22.44 mL. Do not use that signal for output estimation.
Changing the resolution from 121 to 241 samples moved a scaled extremum by up to 5.25 mL in A
and 2.69 mL in B. Small differences between models may be sensitive to numerics. Cardiac output,
pressures, recovery, spatial flow and exercise safety are outside this comparison.
