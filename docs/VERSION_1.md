# Version 1.0 — what this is, and everything it may not be used for

Locked on 2026-12-26 on branch `et/t13`. This file is the honest account of the version: what was built, what each
number rests on, and every restriction. If a claim is not in here, the project does not make it.

**Research use only. Not a medical device. Not for diagnosis, treatment or exercise advice for any person.**

---

## 1. What this version is

Two things, from one codebase.

**A reader's page (`web/`).** Open it and you choose a diagnosis. You get that patient's own heart, outlined by our AI
from cardiac MRI, beating beside a healthy heart; what the AI decided and why; the whole development set of 100
patients with the 89 it got right and the 11 it got wrong, named; and a heart attack you can cause, artery by artery,
which the browser solves while you watch.

**A research pipeline (`src/hearttwin`, `viewer/`).** ACDC loading and caching, the clinical table, a 2D U-Net for
segmentation, cine motion curves, surfaces, regional wall analysis, an MRI diagnosis classifier, a separate ECG arm,
and the five-panel expert viewer.

## 2. What was measured, and what it came to

| What | Result | On what |
|---|---|---|
| Heart outlining (U-Net, 5-fold) | Dice **0.913** out-of-fold mean | 100 development patients, each scored by a model that never trained on them |
| Naming the disease from the MRI | **89 of 100** (`logreg`, log-loss 0.2888) | the same 100, nested cross-validation |
| Regional wall analysis | `p = 6.17e-08` for AC-2; no false hypertrophy in 20 normals | 100 out-of-fold patients |
| ECG arm (separate) | macro AUC **0.914** [0.905–0.922], MI **0.929** | PTB-XL fold 10, opened once |
| ECG pretraining on 345,754 exams | **no measurable improvement** | all ten paired deltas span zero |
| Healthy pulse line | average miss **10.6 beats a minute** | 111 people's treadmill tests |
| Healthy breathing line | **no better than an average curve** | the same people |

Two of those are nulls and are reported as nulls.

## 3. Every restriction

### 3.1 On the patients and the data
- **Five patients are shown**, one per diagnosis, from the ACDC development set. They are not a sample of anybody.
- **The 50 held-out ACDC test patients have never been opened.** Every number above is development data.
- **PTB-XL fold 10 is spent**: opened once, on 2026-12-14, as AC-4 allowed. It may not be opened again.
- **No patient has an ECG with their scan.** Every ECG on the page is other people's.
- **No patient has a treadmill test, a blood pressure, an age or a sex.** ACDC records none of them. Where the page
  needs one it is typed in or assumed, and says which.
- **Non-commercial data.** ACDC and the Málaga treadmill set forbid commercial use; the whole project inherits that.
- **Nothing identifying is in git**: no scans, no per-patient rows, no recordings. Only medians and aggregates.

### 3.2 On the AI
- The outlining and the diagnosis are **research results on 100 patients**, not clinical performance. 11 of 100 were
  named wrongly, and the page shows which.
- The diagnosis model is a **weighted sum of measurements** (logistic regression). It sees no image.
- It knows **five classes** and will force any heart into one of them. A heart with something else is misread by
  construction.
- The ECG arm's headline is a **null result**. Pretraining on 345,754 exams bought nothing measurable.
- No model here was trained, tuned or chosen on any held-out set, and **no pass limit was loosened after a result**.

### 3.3 On the live heart attack
- It is a **what-if on a heart with this condition, not a prediction for this patient.** The Owner agreed that wording.
- It starts from this heart's measured MRI volumes and **assumed** 120/80, a resting pulse of 67, 5 mmHg in the body's
  veins and 10 in the lung veins. Only the volumes are this patient's.
- **Each artery is taken to feed the same standard share of wall in every heart.** The MRI does not show arteries, so
  no narrowing, no second supply and no collateral circulation is modelled. A real person's anatomy would change
  everything that follows.
- The nerves are those of an **average healthy person** (Ursino 1998). A patient with a weak heart answers less.
- **How much muscle dies comes from dogs** whose artery was tied off (Reimer 1977), interpolated against the logarithm
  of time. Humans vary, and the paper's own denominator should be read before the percentages are quoted elsewhere.
- **The autonomic answer's strengths are fitted to the bedside picture, not published.** Which answer comes with which
  artery is published (Webb 1972); how hard it pulls is ours.
- **Whether the rhythm breaks is never predicted.** It is offered with the published chance so far (GISSI-2, and an
  earlier series of 301 for the shape inside the first hours). Those are people who reached a hospital alive, so the
  real early risk is higher than the page's figure.
- The chaotic line's rate, size and fading are measured over **four episodes in six recordings** — a thin sample. The
  wandering and the harmonics that make it look coarse are ours.
- **Breathing answers only to oxygen.** The acid that also drives it in a real attack is left out.
- **There is no treatment.** Opening the artery again is the only thing you can do: no oxygen, no drugs, no shock, no
  chest compressions. So the page shows what an untreated attack does, which is not what happens in a hospital.
- **No wobble.** Real vital signs are never this steady; nothing random is in the equations.
- The heart picture above the attack is **this heart at rest** and does not follow the simulation.
- The stopping rule (10 mmHg in the heart's own muscle for 20 s) is **assumed**; what follows from it matches what is
  seen, which is not the same as being measured.

### 3.4 On the page itself
- Colour is used only for living things; everything else is black and white. This is deliberate and not configurable.
- **12 MB first load** is a hard limit. Anything that does not fit does not ship.
- It needs WebGL. On a machine without it the hearts do not draw, and the page says so rather than showing nothing.
- It is **not internationalised**, not translated, and written in plain English for one reader at a time.
- It has never been read by a doctor. Step 3 of the plan's final task is the Owner's to arrange.

### 3.5 On the engineering
- **Nothing is pushed to GitHub yet.** Until it is, **this version has no backup**. M0-T1's AC-3
  is still unmet, and Colab runs still show as `dirty` because of it.
- The **code is Apache-2.0 and the writing CC BY 4.0** (decided 2026-12-26, C12). Neither grants anything over the
  data: ACDC and the Malaga treadmill tests stay non-commercial, the PhysioNet sets require credit, and `NOTICE`
  names every borrowed part. **Figures showing these hearts are held out of the repository** until ACDC's terms,
  which its official distribution does not state, are confirmed in writing.
- CI has never run, for the same reason.
- Windows and PowerShell only; nothing here has been run on Linux or macOS except in CI's Python job, which has never
  run either.
- The `web/` tests need Chrome for Playwright and the built bundles (`HEARTTWIN_BUNDLES`); without them the heart
  tests skip.

## 3.6 Measured speed, and the one gate it misses

Built app, this laptop, Chrome at 1280x720, files from local disk, nothing else running:

| What | Measured | Gate | |
|---|---|---|---|
| Words on screen | 1.2 s | — | |
| First heart **drawn** | **5.08 s** | 5 s | **misses by 0.08 s** |
| The live attack heart ready (third heart, after scrolling) | 8.5 s | — | |
| Frame rate, heart and body | **60.7** a second, steady | 30 | passes |
| Memory over ten minutes | 137-197 MB, no growth | steady | passes |
| First load per heart | 6.9 to 8.8 MB | 12 MB | passes |

The first-heart gate is missed, not met. It is recorded as a miss because it is one: the limit was set before the
result and is not being moved afterwards. An earlier reading of 18.7 s was taken while the Python test suite was
running on the same machine and is not the page's number.


## 3.7 One test that does not pass every time

On the final full browser run the suite gave **36 passed, 1 failed, 1 skipped**. The failure is
`heart.spec.ts › a rhythm lights the muscle where the file says`: it samples how bright the right side of the heart
is while the electrical rhythm plays, and read zero, which means it sampled a frame before the light arrived. Run on
its own it passes **3 times out of 3**, and two earlier full runs of the same code gave 37 passed, 1 skipped. It is
timing-sensitive under a long sequential run on a loaded laptop, and it is written down here rather than called a
pass. Two other frame-timing tests in the same file have behaved the same way before
(`the drawn dots carry the patient's blood`, `nothing moves unless the session moves`).


## 4. What this version is not

It is not a diagnosis, not a prognosis, not a treatment plan, not advice to exercise or to stop exercising, and not a
simulation of any particular person's heart attack. It cannot say what will happen to the patient whose scan is drawn.
It is a research instrument that shows, honestly and in plain words, what the data supports and where it stops.
