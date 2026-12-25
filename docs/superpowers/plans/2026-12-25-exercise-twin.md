# Exercise Twin and New Front End Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A production web app where a glowing 3D body exercises at a chosen speed and shows this patient's simulated pulse, breathing and blood flow beside a healthy line, including a computed worst case.

**Architecture:** Python computes everything heavy ahead of time and writes small JSON and binary files per patient. A new React app in `web/` reads them, runs a light time model in the browser, and draws a body canvas that fades into the existing heart renderer. The old `viewer/` page keeps working throughout.

**Tech Stack:** Python 3.12, numpy, scipy, torch, svzerod (existing); OpenCRS and Finitewave in a separate environment; React 19.3, TypeScript, Vite 8.4, three 0.188, @react-three/fiber 9.8, drei 10.7, zustand 5.1, uPlot 1.6; vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-25-exercise-twin-design.md`

## Order

| Phase | Tasks | What works at the end | Needs |
|---|---|---|---|
| 0 Ground | 1 | Decisions recorded, work saved | Owner's yes |
| A Engine | 2–5 | Every patient has an exercise table | — |
| B Healthy line | 6–7 | Learned pulse and breathing with a tested error | Owner accepts the data licence |
| C Worst case | 8 | A computed chaotic rhythm file | Task 2's environment |
| D App | 9–15 | The new page | A and C files; made-up fixtures until then |

**Stop at the end of Task 3.** Its result picks the engine. B, C and Tasks 9–12 do not depend on that choice.

## Global Constraints

- Python 3.12, ruff line length 120. Windows and PowerShell. Checks: `ruff check .` and `pytest -q -m "not slow"`.
- Tests pass without ACDC, Málaga data, OpenCRS, Finitewave or built bundles: use fixtures, or skip with a reason.
- Never read ACDC patients 101–150: call `refuse_test_patient(pid)`. Never open PTB-XL fold 10.
- ML results are copied from `bundle.json`, never recomputed.
- Málaga rows never enter the repo, a bundle, a log, a chat or the page. Only fitted parameters and grouped errors do. Data path: env `HEARTTWIN_TREADMILL`, default `C:\data\treadmill`.
- OpenCRS (MIT) is pinned to commit `0035238e0607dc7a1913906a793ce90e28cc0909`, Finitewave (MIT) to `0.9.3`. Both live in `C:\work\hearttwin-engines\.venv`, never the project's `.venv` (Finitewave needs numpy below 2; the project has 2.5.5).
- Axis order `(Z, H, W)`, spacing `(dz, dy, dx)` in mm.
- Units in names: `bpm`, `breaths_min`, `air_l_min`, `litres_min`, `o2_l_min`, `kmh`, `ml`, `mmhg`.
- Page words, tags and defaults come from the spec, exactly. Plain English on the page; no "OOF", "EDV" or "ESV" outside the doctor drawer.
- Black `#000`, white text, Inter (self-hosted). Colour only on living things. No mindcorpus asset, text or layout.
- React stays below 19.4 (react-three-fiber 9.8.2 requires it).
- No commit or push unless the Owner says so. Where a step says **Checkpoint**: run the checks, add a `HANDOFF` entry to the task's vault thread, and commit only if allowed. Only the Researcher ticks vault tasks.

## Review Focus

1. **Speed changed quickly or dragged:** pulse moves smoothly, never jumps, never leaves 30–220. (Task 10)
2. **Speed above what this heart's simulation covers:** hold the last computed values and say "Above this simulation's range". Never extrapolate. (Task 10)
3. **Age typed as empty, 0, 200 or text:** keep the last valid value and show the allowed range, 18–90. (Task 13)
4. **A patient file missing or half-written:** say so in words; other patients still open. (Task 9)
5. **Tab hidden for ten minutes, then reopened:** time does not leap; the body and lines carry on from where they were. (Task 10)

## Files

| Path | Responsibility |
|---|---|
| `src/hearttwin/sim/energy.py` | Speed and body size to oxygen need |
| `src/hearttwin/sim/peak.py` | Peak pulse and its range |
| `src/hearttwin/sim/engine.py` | Runs an engine as a separate process; engine-neutral types |
| `src/hearttwin/sim/table.py` | Fits a patient's heart and builds the exercise table |
| `src/hearttwin/sim/healthy.py` | Málaga loading, splits, models, scoring, export |
| `src/hearttwin/sim/rhythm.py` | Packs the electrical simulation for the page |
| `engines/opencrs_run.py`, `engines/rhythm_run.py` | Run inside the engine environment only. JSON or npz in and out |
| `engines/opencrs/` | The few OpenCRS files we use, its LICENSE, and `CHANGES.md` |
| `scripts/build_exercise.py`, `scripts/build_healthy.py`, `scripts/build_rhythm.py` | Build commands |
| `web/` | The app: `src/data`, `src/sim`, `src/state`, `src/body`, `src/heart`, `src/ui`, `tests` |

---

## Phase 0: Ground

### Task 1: Record decisions and protect current work

**Files:** Create vault notes from `_Templates/`: decision `C11 - Exercise engine and new front end`, tasks and threads for M7 and M8. Modify: `Decisions Register.md`, `Data, Models & Licences.md`, the Dashboard, and C06.

- [ ] **Step 1:** Ask the Owner for three answers: approve C11 (this spec); choose C06's exercise half; and may we commit. Today 38 paths are uncommitted, including `realheart/` and most of the viewer, and nothing is pushed, so there is no backup.
- [ ] **Step 2:** If allowed, commit current work on a branch `exercise-twin` before any new code. If not, copy the uncommitted files to `outputs/backup_2026-12-25/`.
- [ ] **Step 3:** Record the answers in C11 and C06. Add licence rows for OpenCRS (MIT), Finitewave (MIT), Málaga tests (PhysioNet Contributor Review Health Data License 1.5.0), Quaternius packs (CC0), and Inter (check its licence file).
- [ ] **Step 4:** Run `ruff check .` and `pytest -q -m "not slow"`. Write the pass count in the thread as the baseline.

---

## Phase A: Exercise engine

### Task 2: Engine trial

**Files:** Create: `engines/opencrs/`, `engines/opencrs_run.py`, `engines/requirements.txt`, `tests/sim/test_engine_contract.py`

**Interfaces — Produces:** `python engines/opencrs_run.py job.json out.json`

```json
{"levels_o2_l_min": [0.5, 0.8, 1.2], "heart": {"squeeze": 1.0, "stiffness": 1.0}}
```
```json
{"engine": "opencrs@0035238", "rows": [{"o2_l_min": 0.25, "settled": true, "bpm": 0, "full_ml": 0, "left_ml": 0,
  "upper_mmhg": 0, "lower_mmhg": 0, "breaths_min": 0, "air_l_min": 0}]}
```
`rows[0]` is always rest. `squeeze` multiplies OpenCRS `Emax_lv0`; `stiffness` multiplies `KE_lv`.

- [ ] **Step 1:** With the Owner's yes, download the pinned commit to `C:\work\hearttwin-engines\opencrs-src`. Read each file before running it. Create the environment with `numpy==1.26.4 scipy==1.14.1 numba==0.61.2`.
- [ ] **Step 2:** Run the authors' model unchanged and save the rest and exercise output. Start from `Entire_system/DGSM_Union_Paper_gas`; its README names a `HM_MCMC_3/Run_model.py` that is **not in the repo**, so use `DGSM_Union_Paper_Final_50/HM_MCMC/Run_model.py` as the guide to driving it. The fitted parameters are only in the 2.7 GB Zenodo set: try the nominal values in `fixed_params.py` first, and ask before downloading the one parameter file if those fail.
- [ ] **Step 3:** Write the contract test (skips when the engine environment is absent):

```python
def test_rows_match_contract(engine_output):
    rows = engine_output["rows"]
    assert set(rows[0]) == {"o2_l_min", "settled", "bpm", "full_ml", "left_ml", "upper_mmhg", "lower_mmhg", "breaths_min", "air_l_min"}
    assert all(r["full_ml"] > r["left_ml"] > 0 for r in rows if r["settled"])
```
- [ ] **Step 4:** Copy only the needed files to `engines/opencrs/` with the LICENSE. Replace the fixed `1.2 / 60` for `MRO2` and `MRCO2` in `All_derivatives_njit.py` with inputs, keeping the authors' equal O2 and CO2 values. List every edit in `CHANGES.md`. At 1.2 L/min the edited copy must match Step 2 within 0.1%.
- [ ] **Step 5:** Write `opencrs_run.py`. "Settled" means pulse and air per minute each change by less than 1% over the last 30 simulated seconds.
- [ ] **Step 6:** Run `pytest tests/sim/test_engine_contract.py -v` → PASS. **Checkpoint.**

### Task 3: The gate

**Files:** Create: `scripts/check_engine_gate.py`, `reports/tables/m7_engine_gate.json`

- [ ] **Step 1:** Script the four checks. Levels: rest, 0.5, 0.8, 1.2, 1.8 L/min.

| Gate | Passes when |
|---|---|
| G1 Runs | Rest and at least three work levels settle on this laptop. Record the time per level |
| G2 Order | Pulse, blood flow and air per minute rise at every level |
| G3 Healthy | At 1.1 L/min: pulse 134 ± 15%, flow 10.2 L/min ± 15%, air 25.5 L/min ± 20% |
| G4 Weak heart | Some `squeeze` and `stiffness` give patient 001 at rest (full 291.8 mL, left 224.5 mL) within 10% and 3 EF points, still settle at 0.8 L/min, and pump less than the healthy heart there |

G3 targets are Fresiello 2016's top workload (73 W). Its oxygen use is our calculation: 10.2 L/min × 10.8 mL/dL ≈ 1.1 L/min. That paper is itself a simulation, so say so in the report.

- [ ] **Step 2:** Run it, save the JSON, and write a `REPORT` in the thread with every number, pass or fail. Do not loosen a limit after seeing a result.
- [ ] **Step 3: STOP.** Give the Owner the table.
  - All pass: continue.
  - G3 fails only: ask before downloading the authors' fitted parameters, then rerun once.
  - Otherwise: write `engines/pulse_run.py` with the same contract against Pulse 4.4.1 and rerun the gate. Its C++ build needs its own estimate first.

### Task 4: Oxygen need and peak pulse

**Files:** Create: `src/hearttwin/sim/energy.py`, `src/hearttwin/sim/peak.py`. Test: `tests/sim/test_energy_peak.py`

**Interfaces — Produces:**
- `oxygen_need(kmh: float, weight_kg: float) -> float` (L/min, flat ground)
- `peak_bpm(age: float, rest_bpm: float, ef_pct: float, anaemia: bool = False) -> Peak`, `Peak(centre: float, spread: float, source: str)`

- [ ] **Step 1:** Write the tests:

```python
@pytest.mark.parametrize("kmh,kg,expected", [(0, 70, 0.245), (5, 95, 1.124), (10, 70, 2.578)])
def test_oxygen_need(kmh, kg, expected):
    assert oxygen_need(kmh, kg) == pytest.approx(expected, abs=0.002)

def test_oxygen_need_never_drops_as_speed_rises():
    assert np.all(np.diff([oxygen_need(v, 80) for v in np.arange(0, 14.1, 0.1)]) > 0)

def test_weak_heart_uses_the_patient_formula():
    p = peak_bpm(55, 67, 23.06)
    assert p.centre == pytest.approx(119.6, abs=0.1) and p.spread == 17.5 and p.source == "MECKI 2022"

def test_other_hearts_use_the_healthy_formula():
    assert peak_bpm(55, 67, 63).centre == pytest.approx(169.5) and peak_bpm(55, 67, 63).source == "Tanaka 2001"
```
- [ ] **Step 2:** Run → FAIL (module missing).
- [ ] **Step 3:** Implement. Walking to 6 km/h: `3.5 + 0.1·v` mL/kg/min with v in m/min. Running from 8 km/h: `3.5 + 0.2·v`. Blend linearly between. Weak means EF of 40 or less: `109 − 0.5·age + 0.5·rest + 0.2·EF − 5 if anaemia`. Otherwise `208 − 0.7·age`, with a spread of 10 until Task 7 replaces it with the error measured on Málaga. Confirm both walking and running equations against a citable ACSM source and add it to the Bibliography.
- [ ] **Step 4:** Run → PASS. **Checkpoint.**

### Task 5: Each patient's exercise table

**Files:** Create: `src/hearttwin/sim/engine.py`, `src/hearttwin/sim/table.py`, `scripts/build_exercise.py`. Test: `tests/sim/test_table.py`

**Interfaces:**
- Consumes: Task 2's contract; `oxygen_need`; `refuse_test_patient`, `load_bundle` from `scripts/build_real_heart.py` (move both to `hearttwin/realheart/guard.py` and import them back)
- Produces: `run_engine(job: dict) -> dict`; `fit_heart(full_ml, left_ml, run) -> HeartFit(squeeze, stiffness, full_error_pct, ef_error_points)`; `build_table(pid, run) -> dict`; file `viewer/bundles/exercise/<pid>.json`:

```json
{"version": 1, "pid": "patient001", "engine": "opencrs@0035238", "height_cm": 184, "weight_kg": 95, "ef_pct": 23.06,
 "fit": {"full_error_pct": 0, "ef_error_points": 0}, "covers_o2_l_min": [0.0, 0.0],
 "rows": [{"o2_l_min": 0, "bpm": 0, "full_ml": 0, "left_ml": 0, "pumped_ml": 0, "ef_pct": 0, "litres_min": 0,
           "upper": 0, "lower": 0, "breaths_min": 0, "air_l_min": 0}]}
```

- [ ] **Step 1:** Tests, using a made-up engine function:

```python
def test_rest_row_matches_the_scan(fake_engine):
    rest = build_table("patient001", fake_engine)["rows"][0]
    assert rest["full_ml"] == pytest.approx(291.8, rel=0.10) and rest["ef_pct"] == pytest.approx(23.06, abs=3)

def test_unsettled_levels_are_dropped_and_shrink_the_range(engine_failing_above_1_2):
    t = build_table("patient001", engine_failing_above_1_2)
    assert t["covers_o2_l_min"][1] == 1.2 and all(r["o2_l_min"] <= 1.2 for r in t["rows"])

def test_a_bad_fit_is_refused(engine_that_cannot_match):
    with pytest.raises(FitError, match="patient001"): build_table("patient001", engine_that_cannot_match)

def test_guarded_patients_are_refused():
    with pytest.raises(SystemExit): build_table("patient101", None)
```
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Fit two values with `scipy.optimize.least_squares` on filled volume and EF at rest. Levels every 0.2 L/min from rest to 2.6, stopping at the first unsettled level. Do **not** change the engine's pulse to fit the peak formula: the page shows both, and the gap goes in the report.
- [ ] **Step 4:** Run → PASS. Then `python scripts/build_exercise.py --patients patient001,patient021,patient041,patient061,patient081`. Run patients in parallel, at most half the CPU cores.
- [ ] **Step 5:** Compare blood flow with today's svZeroD story at matching pulse for all five patients. Put the table in the thread. Flag any gap above 25%. **Checkpoint.**

---

## Phase B: Healthy line

### Task 6: Málaga data and split

**Files:** Create: `src/hearttwin/sim/healthy.py`, `splits/treadmill_v1.json`, vault note `Treadmill Test-Set Access Log`. Test: `tests/sim/test_healthy.py`

**Interfaces — Produces:** `load_tests(root: Path) -> list[RunTest]`; `RunTest(test_id, person, age, female, height_cm, weight_kg, t_s, kmh, bpm, breaths_min)` on a 5-second grid; `make_split(tests, seed=20261225) -> dict`

- [ ] **Step 1: Owner action.** Read and accept the [licence](https://physionet.org/content/treadmill-exercise-cardioresp/view-license/1.0.1/), including its human-subjects training clause, and download the 6.3 MB ZIP to `C:\data\treadmill`. Phase B waits for this; the rest does not. Without it the page shows no healthy line.
- [ ] **Step 2:** Tests on made-up CSVs with the real columns (`time, Speed, HR, VO2, VCO2, RR, VE, ID, ID_test`):

```python
def test_no_person_is_in_two_parts(tests_with_repeat_visits):
    s = make_split(tests_with_repeat_visits)
    assert not (set(s["train"]) & set(s["val"]) or set(s["train"]) & set(s["test"]) or set(s["val"]) & set(s["test"]))

def test_impossible_values_become_gaps_not_zeros(csv_with_bpm_0_and_300):
    t = load_tests(csv_with_bpm_0_and_300)[0]
    assert np.isnan(t.bpm).any() and np.nanmin(t.bpm) >= 30 and np.nanmax(t.bpm) <= 220
```
- [ ] **Step 3:** Run → FAIL. Implement: split people 70/15/15; adults 18 and over only, because the page serves adults; drop tests with under 5 minutes of valid pulse and report how many. The split file holds dataset IDs: check that the licence allows it, otherwise store only the seed and a hash.
- [ ] **Step 4:** Run → PASS. Write an audit of counts, ages, sexes and gaps, as totals only. **Checkpoint.**

### Task 7: Learn, score and export the healthy response

**Files:** Modify: `src/hearttwin/sim/healthy.py`. Create: `scripts/build_healthy.py`, `reports/tables/m7_healthy.json`. Test: `tests/sim/test_healthy.py`

**Interfaces — Produces:** `Response(rest, top, bend, rise_s, fall_s)`; `simulate_response(p: Response, demand: np.ndarray, dt_s: float) -> np.ndarray`; file `viewer/bundles/exercise/healthy.json` with version, model name, weights for pulse and breathing, validation and test errors, `peak_spread_bpm`, and 20 reference cases for Task 10.

The equation, for pulse and breathing alike:
```
demand = clip((oxygen_need(kmh, kg) − rest_need) / (peak_need − rest_need), 0, 1)
goal   = rest + (top − rest) · demand ** bend
dy/dt  = (goal − y) / (rise_s if goal > y else fall_s)
```

- [ ] **Step 1:** Tests:

```python
def test_response_rises_then_recovers():
    y = simulate_response(Response(60, 180, 1.0, 40, 70), np.r_[np.ones(120), np.zeros(120)], 5.0)
    assert y[119] == pytest.approx(180, abs=1) and 60 < y[-1] < 65 and np.all(np.diff(y[:120]) >= 0)

def test_fit_recovers_known_values(made_up_people):
    assert fit(made_up_people).rise_s == pytest.approx(40, rel=0.1)
```
- [ ] **Step 2:** Run → FAIL. Implement three candidates: (a) average curve by speed and time; (b) the equation with values linear in age, sex, height and weight; (c) the equation with values from a 2-layer, 16-unit torch network on the same inputs.
- [ ] **Step 3:** Fit on train, score on validation: mean absolute error per person, then averaged. Compare with a bootstrap over people, 2,000 draws. **Ship the simplest of b and c** unless c's improvement has a 95% interval that excludes zero. If neither beats (a), report that plainly and ask the Owner.
- [ ] **Step 4:** Log runs in MLflow with config, seed, commit and `git.dirty`. Freeze the choice in the thread. Then open the test people **once** with `--confirm-test-access` and log it.
- [ ] **Step 5:** Export `healthy.json`. Report error by sex and age group. Women are 15% of tests, so expect a wider error, and show it in the doctor drawer. **Checkpoint.**

---

## Phase C: Worst case

### Task 8: Computed chaotic rhythm

**Files:** Create: `engines/rhythm_run.py`, `src/hearttwin/sim/rhythm.py`, `scripts/build_rhythm.py`. Test: `tests/sim/test_rhythm.py`

**Interfaces — Produces:** `viewer/bundles/exercise/<pid>-rhythm.bin.gz`, unsigned bytes shaped `(frames, z, y, x)`, and `<pid>-rhythm.json`:
`{"version": 1, "frames": 90, "ms_per_frame": 33, "dim": [x, y, z], "lo": [..], "hi": [..], "loop_from": 30}`. The box is the heart file's `cut.lo` and `cut.hi`.

- [ ] **Step 1:** Tests:

```python
def test_pack_round_trip(made_up_waves):
    assert np.abs(unpack(pack(made_up_waves)) - made_up_waves).max() <= 1 / 255

def test_chaos_check_tells_a_normal_beat_from_fibrillation(one_plane_wave, many_wavelets):
    assert not is_chaotic(one_plane_wave) and is_chaotic(many_wavelets)
```
`is_chaotic`: over the last 2 simulated seconds there is no moment when under 5% of the muscle is active, and activity in the wall areas is out of step (mean pairwise correlation below 0.3).
- [ ] **Step 2:** Run → FAIL. Implement packing and the check.
- [ ] **Step 3:** Install `finitewave==0.9.3` in the engine environment. Start from its `examples/models/3D/aliev_panfilov_3d.py` and `examples/basics/3D/ventricle_geometry_3d.py`. Use the patient's lower-chamber muscle on a grid of about 1.5 mm. Muscle fed by the front artery (areas 1, 2, 7, 8, 13, 14) conducts slowly and activates weakly. Start the chaos with an early second beat (S1–S2).
- [ ] **Step 4:** Run patient 001. If `is_chaotic` fails, change only the second beat's timing, up to 10 tries, and record all of them. Still failing: keep today's flicker, tag it "drawn, not simulated", and tell the Owner.
- [ ] **Step 5:** Build the other four. Each file must be under 5 MB. **Checkpoint.** On the page this is "simulated after we triggered it", never "this patient's risk".

---

## Phase D: The app

### Task 9: App skeleton and data loading

**Files:** Create: `web/package.json`, `web/vite.config.ts`, `web/tsconfig.json`, `web/index.html`, `web/src/main.tsx`, `web/src/data/{types,load}.ts`, `web/scripts/pack.mjs`, `web/tests/unit/load.test.ts`, `web/tests/fixtures/`. Modify: `.gitignore` (`web/node_modules/`, `web/dist/`)

**Interfaces — Produces:** `loadPatients(): Promise<PatientRef[]>`; `loadPatient(id: string, signal: AbortSignal): Promise<Patient>`, with `Patient { id; card; story; exercise: ExerciseTable | null; rhythm: RhythmInfo | null; problems: string[] }`; `loadHealthy(): Promise<HealthyModel | null>`. TypeScript types mirror the JSON in Tasks 5, 7 and 8.

- [ ] **Step 1:** Create the app with the versions in Tech Stack, strict TypeScript and a lockfile. Dev server on 5180 bound to `127.0.0.1`; it serves `../viewer/bundles` at `/bundles`. Block `studies`, `physiology` and any path outside that folder.
- [ ] **Step 2:** Tests: `returns the patient with problems filled when the exercise file is missing`; `rejects a table whose version is not 1 with "This file was made by a different version"`; `an aborted load never replaces a newer one`; `a truncated JSON gives a sentence, not a stack trace`.
- [ ] **Step 3:** Run `npm test` → FAIL. Implement → PASS.
- [ ] **Step 4:** `pack.mjs` copies only the files the app reads into `dist/bundles` and gzips `.bin` files; the app unpacks them with `DecompressionStream`. Patient 001's heart goes from 27.4 MB to 7.2 MB this way (measured). Expected: `npm run build` passes and one patient's first load is under 12 MB. **Checkpoint.**

### Task 10: Session model in the browser

**Files:** Create: `web/src/sim/{energy,peak,response,session}.ts`, `web/src/state/store.ts`. Test: `web/tests/unit/session.test.ts`

**Interfaces — Produces:**
```ts
type Mode = "rest" | "exercise" | "attack" | "worst";
interface Person { age: number; restBpm: number; sex: "female" | "male" | null }
interface Reading { bpm: number; breathsMin: number; airLMin: number | null; litresMin: number; efPct: number; upper: number; lower: number }
interface Snapshot { t: number; mode: Mode; kmh: number; patient: Reading; healthy: Pick<Reading, "bpm" | "breathsMin"> | null;
  limit: null | "range" | "peak"; stage: "steady" | "starved" | "chaos" | "stopped" }
function step(s: Session, dtSeconds: number, input: { mode: Mode; kmh: number; person: Person }): Session
function snapshot(s: Session): Snapshot
```

- [ ] **Step 1:** Tests:
  - `energy and peak match the Python values`: the same cases as Task 4.
  - `healthy response matches Python within 0.1` on the 20 reference cases in `healthy.json`.
  - `dragging speed 0→14→0 each frame keeps bpm within 30–220 and changes it under 5 bpm per second`.
  - `speed above the table holds the last row and sets limit "range"`.
  - `a pulse at or above the peak centre sets limit "peak"`.
  - `a 600-second gap advances time by at most 0.25 s`.
  - `worst case goes starved → chaos → stopped; blood flow is under 0.1 L/min within 10 s of chaos; the healthy line keeps running`.
  - `leaving worst case returns to rest and clears the history`.
- [ ] **Step 2:** Run → FAIL. Implement `step` as a pure function: no clock, no DOM. The patient's goal comes from the table by oxygen need; its rise and fall times reuse the healthy model's, or 45 s and 60 s tagged "assumed" when that is missing. Typed resting pulse shifts the rest value and fades out towards the top of the table.
- [ ] **Step 3:** Worst-case timing, all tagged assumed: starved for 12 s, then chaos; pressure falls as in today's `real-heart-life.js` (2.6 s decay to 12 mmHg); breathing turns to slow gasps and stops 40 s after chaos starts.
- [ ] **Step 4:** Run → PASS. **Checkpoint.**

### Task 11: The moving body

**Files:** Create: `web/public/body/`, `web/src/body/{Body.tsx,points.ts,gait.ts}`. Test: `web/tests/unit/gait.test.ts`

**Interfaces — Produces:** `<Body snapshot={() => Snapshot} />`; `gait(kmh): { idle: number; walk: number; jog: number; sprint: number; stepsPerMin: number }`; `samplePoints(mesh: SkinnedMesh, count: number): BufferGeometry`

- [ ] **Step 1:** Download the free Quaternius base character and animation packs (CC0; ask the Owner first). Check that idle, walk, jog and sprint clips exist. If there is no walk clip, slow the jog below 6 km/h and record it.
- [ ] **Step 2:** Tests: `weights always add to 1`; `0 km/h is fully idle`; `steps per minute never falls as speed rises`; `4 km/h is mostly walk, 9 km/h mostly jog, 14 km/h has sprint`.
- [ ] **Step 3:** Run → FAIL. Implement. Draw the body as 14,000 soft points that follow the skeleton, not as skin. Chest points swell with each breath at `breathsMin`; a heart glow at the chest pulses at `bpm`. Cool blue-white at rest, warmer with effort. Halve the points if the frame rate stays under 30.
- [ ] **Step 4:** In worst case the body slows, stands still and dims over 4 s. No fall, no gore. With reduced motion set, hold one pose and let only the numbers move.
- [ ] **Step 5:** Run → PASS. Send the Owner screenshots at 0, 5, 9 and 14 km/h. **The look is theirs to approve before Task 13.** **Checkpoint.**

### Task 12: Move the heart renderer

**Files:** Create: `web/src/heart/{engine,blood,life,tags}.ts`, `web/src/heart/HeartView.tsx`. Test: `web/tests/e2e/heart.spec.ts`

**Interfaces — Produces:**
```ts
function createHeart(el: HTMLElement, o: { onReady(id: string): void; onZoomedOut(): void }): HeartHandle
interface HeartHandle { show(data: HeartData): void; drive(s: Snapshot): void; pick(area: number): void; zoomBy(f: number): void;
  setRhythm(r: RhythmData | null): void; setVisible(on: boolean): void; dispose(): void; readonly state: HeartState }
```

- [ ] **Step 1:** With three 0.160 on the old page, save reference pictures of all five hearts: outside, cut open, deep, and attack.
- [ ] **Step 2:** Port `viewer/real-heart*.js` to typed modules. Remove page lookups (`$()`), `window.realHeart`, the iframe and the parent event; keep shaders and zoom rules unchanged. Turn the background transparent.
- [ ] **Step 3:** Compare with Step 1 under three 0.188. Same framing and visible parts, no missing cut face. Colour shifts are fixed by light strength or accepted by the Owner. If the shaders break and take more than a day, pin three 0.160 for this canvas only and record it.
- [ ] **Step 4:** Feed the rhythm file as a 3D texture sequence sampled at the muscle's resting position, for wall and cut face, replacing the random `uShiver` pattern.
- [ ] **Step 5:** Browser tests: `each heart opens and beats at the shown pulse ± 2`; `worst case stops the pumping motion`; `opening and closing 20 patients does not grow GPU geometries or textures` (`renderer.info.memory`). **Checkpoint.**

### Task 13: The page

**Files:** Create: `web/src/ui/{App,Sentence,Vitals,SpeedControl,PersonForm,Trends,ModeBar,PatientPicker,SourceTag}.tsx`, `web/src/styles.css`. Test: `web/tests/unit/ui.test.tsx`, `web/tests/e2e/page.spec.ts`

**Interfaces — Consumes:** `Snapshot`, `<Body>`, `HeartHandle`, `loadPatient`. **Produces:** `<SourceTag kind="measured" | "learned" | "simulated" | "assumed" />`

```
 Heart Twin              Patient 001 ▾                 For doctors
 Pulse 118    Pressure 138/92    Breaths 31    Blood 8.6 L/min    Pumped 26%
                          ( glowing body )
 This heart is
 close to its limit.
 ─── healthy   ─── patient                pulse · breathing · blood
 Rest   Exercise ──●── 8 km/h   Heart attack   Worst case
 Research use only. Not for diagnosis or exercise advice.
```

- [ ] **Step 1:** Load the frontend-design and dataviz skills before writing styles or graphs.
- [ ] **Step 2:** Tests: `every vital shows its source tag`; `age accepts 18–90 and otherwise keeps the last value and says "Enter an age from 18 to 90"`; `resting pulse accepts 40–110`; `the research line is visible in every mode`; `the what-if line is visible in attack and worst`; `peak pulse is written as a range, such as "about 102–137"`; `no healthy file: one line and the words "Healthy comparison not available"`.
- [ ] **Step 3:** Run → FAIL. Build it. The sentence changes only when the state changes. Graphs use uPlot: last 5 minutes, thin lines on black, no cards, healthy pale grey, patient warm, each named at its end. The blood graph shows the patient only: Málaga did not record blood flow.
- [ ] **Step 4:** Zooming past the body fades to the heart in 600 ms; zooming fully out returns. The numbers stay throughout.
- [ ] **Step 5:** All controls work by keyboard. Body text contrast is at least 4.5:1. State is never shown by colour alone. Check 1280×720, 1920×1080 and a 375 px phone. **Checkpoint.**

### Task 14: Doctor drawer

**Files:** Create: `web/src/ui/doctor/{Drawer,Scan,AiResult,WallMap,Method}.tsx`. Test: `web/tests/e2e/doctor.spec.ts`

- [ ] **Step 1:** Tests: `AI answer and chances equal bundle.json for all five patients`; `touching wall area 7 lights area 7 on the heart`; `the MRI plays with the AI outline and can hide it`; `Method lists engine, fit error, healthy model error, and every assumed value`.
- [ ] **Step 2:** Run → FAIL. Port the logic in `viewer/twin.js` (`answer`, `readout`, `wall`, `quality`) and `viewer/live.js` (scan and outlines). Medical terms are allowed here, each with its plain meaning.
- [ ] **Step 3:** `Method` shows simulated top pulse beside the published range, and says so when they disagree. It credits every source in the licence register. Contours and the measurement workbench stay on the old page, linked as "Advanced tools".
- [ ] **Step 4:** Run → PASS. **Checkpoint.**

### Task 15: Final checks and switch-over

**Files:** Modify: `README.md`, `.github/workflows/` (add `web` lint, test and build), `docs/integration.md`. Create: `docs/adr/0005-react-app-and-exercise-engine.md`

- [ ] **Step 1:** Run together: `ruff check .`; `pytest -q -m "not slow"`; `pytest -q -m slow`; `npm test`; `npm run build`; and the old page's Playwright suite, which must still pass. Then run the new Playwright suite against the built app.
- [ ] **Step 2:** On this laptop (Intel UHD 620, 1280×720): median at least 30 frames per second for body and heart, first picture within 5 s from local disk, and steady memory over a 10-minute run. Report the numbers, pass or fail.
- [ ] **Step 3:** Walk through the spec's story by hand for patients 001 and 061 with the Owner. Ask a doctor to read the labels, if one is available.
- [ ] **Step 4:** Update the README, ADR, Dashboard, M7 and M8 notes and Changelog. Set tasks to `in-review`.
- [ ] **Step 5:** When the Owner accepts, make `web/` the default start command. Keep `viewer/` for the advanced tools. **Checkpoint.**

## Known risks

| Risk | Sign | What we do |
|---|---|---|
| OpenCRS fails for weak hearts | Gate G4 | Pulse, same contract |
| Its fitted values are not on GitHub | Gate G3 | Ask to fetch them from Zenodo |
| Healthy line comes from athletes | Always true | Say it on the page; never call it "normal" |
| No open patient exercise data to test against | Always true | Call the patient line simulated; compare only with published ranges |
| Heart shaders change under the newer three.js | Task 12, Step 3 | Pin the old version for that canvas |
