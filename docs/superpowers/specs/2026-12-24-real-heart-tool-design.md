# One real heart tool: plan

Date: 2026-12-24. Status: **version 3, waiting for the Owner's approval. Nothing is built.**

Version 2: the Owner does not want buttons that switch between walls, blood and electricity. Everything is in the
heart all the time, and you find it by zooming in.
Version 3: the heart becomes the chosen patient's heart, and the machine-learning results are shown on it.

## What you will get

You open the page and a heart is beating. Nothing to switch on. You scroll to go closer, and keep going, until you
are inside it. What you can see depends only on where you are, like walking up to a real thing.

| How close | What you see |
|---|---|
| **1. Outside** | The whole heart pumping. Arteries on its surface (one is narrowed on the example heart). Blood streaming in and out of the big pipes |
| **2. At the surface** | Zoom to an artery: its wall turns clear and you see the blood inside (on the example heart, squeezing through the narrow spot) |
| **3. Through the wall** | Zoom to the heart itself: the wall in front of you opens. You see how thick it is, the chambers, the valves, and the blood moving inside |
| **4. Deep inside** | At the inner wall, the electric wires appear. A glowing signal runs down them, and the muscle squeezes just after it passes |

Each stage fades smoothly into the next. Zooming out plays it backwards. Nothing jumps and the beat never stops.

On screen there is only: the heart, one short line saying what is happening, pause, a speed slider, "back to
start", the patient list and card, and a small "What is real?" link. Names appear for the parts near you. No view buttons.

### Pick a patient, and the heart becomes theirs

You choose patient 1. The heart changes size and shape to match that patient's MRI, and beats the way theirs beats.
A small card says what the machine learning thinks, how sure it is, and why. The sick places are marked on the
heart itself. Choosing a patient is the only choice on the page.

Checked in the saved results (`model` masks, out-of-fold: the AI had not trained on that patient):

| Patient | AI says | How sure | What you would see on the heart |
|---|---|---|---|
| 001 | Weak, stretched heart (DCM) | 67%; heart attack 33% | Big left chamber (292 mL), pumps out only 23% |
| 021 | Thick heart muscle (HCM) | 99.99% | Wall up to 18.5 mm thick, strong squeeze (70%) |
| 041 | Old heart attack (MINF) | 99.9% | Part of the wall barely thickens; pumps out 27% |
| 061 | Healthy (NOR) | 97% | Even walls, normal squeeze (63%) |
| 081 | Right side problem (ARV) | 89% | Large right chamber, weak right squeeze |

The card also has:
- the reasons the AI gives (its top features), and the warning flags;
- the doctors' label from the dataset, next to the AI's answer;
- the AI's record: **89 of 100 training patients right, out-of-fold**. These five were all right, so they look
  better than the AI really is. The card says this.

**What comes from the patient, and what cannot.** The MRI covers the two lower chambers and the left muscle only.

| Part | In a patient's heart |
|---|---|
| Both lower chambers, left wall thickness, how they move | From this patient's MRI, outlined by our AI |
| Weak or thick places | Calculated from this patient (16 wall areas) |
| Upper chambers, valves, pipes, right wall | Borrowed from the CT heart and stretched to fit |
| Chamber blood flow | Calculated from this patient's volumes |
| Arteries | Borrowed. **Shown without a narrowing**: this MRI does not show arteries |
| Electric signal | Typical timing, not this patient's. No ECG exists for these patients |

Borrowed parts look slightly paler. The narrowed artery stays on the **example heart**, the first entry in the
list. Putting it in a patient would invent a disease they may not have. For the heart attack patient we mark the weak
wall and say which artery *usually* feeds that area.

The ECG machine learning (M12) was trained on other people's ECGs, so it cannot be used for these patients. It fits
later, with a person who has both a scan and an ECG.

### The big pipes

Blood does not leave through all the pipes. It **leaves through two** (aorta to the body, lung artery to the lungs)
and **comes in through the others** (two large body veins and the lung veins). The page shows it that way.
The scan has only short stubs of these pipes, so we draw them a little longer. The added parts are labelled as added.

### What is real on the example heart

| Part | Real or calculated |
|---|---|
| Heart shape, walls, chambers | Real: one healthy person's CT |
| Arteries and the narrow spot | Real, but **from another person**, fitted onto this heart |
| Beat, blood in the chambers | Calculated |
| Blood inside the arteries | Calculated from typical flow. New work; no sample shows it yet |
| Electric wires and signal | Calculated; a CT cannot show the wires |
| Longer pipe ends | Drawn by us |

## Why

To see a patient's own disease on their own heart, with what the AI found, instead of a generic shiny heart. It is for the Owner's own learning and for
showing other people.

## Where it goes: three ways

| Way | Good | Bad |
|---|---|---|
| **A. New page in your viewer, linked in the top menu (my pick)** | One place for everything. The current page keeps working while we build | For a while there are two heart pages |
| B. Replace the heart on the current Heart Twin page | Only one heart page from the start | That page has unsaved (uncommitted) work and its own tests. Easy to break |
| C. A separate program | Cannot break anything | A second tool to look after, away from your patients' results |

With A, once you are happy with the new page, you decide whether the old generic heart goes.

## Rules for the page

1. **One heart, one beat.** Everything shares one shape and one clock.
2. **Zoom decides, not buttons.** The heart parts are always there; closeness only changes how clear the wall is.
3. **"What is real?" is always one click away**, with the numbers and where each one came from.
4. **Simple words first.** Medical names come second.
5. **Never show a finding the patient's scan does not support.** Borrowed parts are marked as borrowed.
6. **The AI card always shows how sure it is.** An unsure answer looks unsure.
7. **The beat must fit the narrowed artery (example heart).** Our estimate says this narrowing still gives the muscle all it needs at
   rest, so a normal resting beat next to it is fair. The page shows rest only, not exercise.

## What it will not do

- **It is not your own heart.** That needs your own heart scan. This version does not load one.
- **It does not claim 97-98% accuracy.** There is no measured blood flow or motion for this heart to compare with,
  so no honest percentage exists. The page shows its checks instead.
- The AI's answer is a research result, not a doctor's diagnosis. The card says so. It uses the M6 result as saved; no
  model is retrained.
- It does not predict lifespan or show swirling blood.
- It does not show a fully blocked artery, a heart attack or a cut wire. Those change the beat and the blood, which
  would have to be calculated again. A possible later project.
- It reads the five showcase patients without changing them, and never opens the guarded test patients. It needs no new download.

This also needs one line changed in the vault. `Overview.md` says we may not claim blood flow, because ACDC has no
flow data. That stays true. We add: "The real heart page shows flow *calculated*
from wall motion. It is not measured, and not a claim about the patient."

## Build steps

Each step ends with something you can open.

0. **Sample with patient 1 (throwaway).** Fit the whole heart to patient 1's MRI, play their beat, let you zoom from
   outside to the wires, and show the AI card. This tests the riskiest things first: does the fitted heart look right,
   does the zoom feel right, and can the laptop draw it all? The plan is adjusted after this.
1. **Tidy the data maker.** One tested command that makes the heart files from the scans in `C:\data`.
   Explain the right ventricle size: ours is 182 mL, the published value is 274 mL. If we cannot, the page says so.
2. **Outside view.** Beating heart, arteries, longer pipes, blood streaming in and out.
3. **Going through the wall.** The opening wall, chambers, valves, blood. Fix the dots carrying too little (57-59 mL
   per beat; the calculation says 64) and look into the backflow into the veins.
4. **Electric wires, deep inside.**
5. **Inside the artery.** Blood through the narrow spot. Smooth the wobbly end of the main front artery.
6. **All five patients** and the AI card, using the same command as patient 1.
7. **"What is real?" panel, final check and handoff.** Then you decide about the old heart page.

## Done means

- You can go from outside to the electric wires, and into the narrow artery, using only zoom and turn. No jumps, and
  the beat never stops.
- For each patient, the fitted heart's left and right chamber volumes match the saved AI volumes within 5% when full
  and when squeezed, and its wall thickness matches in the 16 areas within 1.5 mm on average.
- Every number on the card equals the saved `bundle.json` value.
- On the example heart, left ventricle volume and muscle volume match the published values within 2% (120 mL and 163.3 mL).
- Example heart: blood out of the left and right sides matches within 1%, and the dots carry 64 mL per beat within 3%.
- Patients: each side pumps its own measured amount, within 5%. In patients 041 and 081 the two sides differ (28 and
  41 mL; 77 and 52 mL), which cannot last in a real body. It may be outlining error or a leaking valve; the page says so.
- At least 30 pictures per second on this laptop, with the page visible. The samples may miss this today: the cut
  view took about 38 ms to draw plus 13 ms for blood, measured while the pane was hidden.
- It is readable in a narrow window. Zoom, turn and pause also work from the keyboard.
- Automatic page tests check what is visible at each of the four stages. `ruff check .` and `pytest -q` pass.
- Credits are on the page for the heart, wiring and artery scans (all CC BY 4.0).

## For the builder

- New files `viewer/real-heart.html`, `.js` and `.css`, plus one link in the `index.html` nav. Edit no other viewer code.
- three.js 0.160 and the existing `serve.mjs`; no new packages. Tests go in `viewer/tests/` (Playwright) and `tests/`.
- Exporter: `scripts/build_real_heart.py`, with calculations in `src/hearttwin/`. Python tests use synthetic
  shapes and pass without the scans.
- Source paths are given to the exporter, never fixed in code. Output goes to `viewer/bundles/real_heart/`, which Git ignores.
- Patient fit: align by the LV axis and the anterior RV insertion point (ADR 0004), then warp the CT mesh smoothly to the
  patient's LV, RV and LV-wall surfaces at each of the 16 saved frames. Slices are 5-10 mm apart, so the apex and valve
  plane are guesses; mark them.
- AI data: read `modes.model` in `bundle.json` (`diagnosis`, `regional`, `clinical_report`, `temporal`). Do not recompute.
- Quality warnings in the bundle (`qc_flags`: 001, 041, 081) are shown on the card in plain words.
- Real beat length is unknown (ACDC has no frame duration, M3-Q01), so patients play at an assumed 67 beats per minute.
- Timing: one motion delay per chamber, as in the flow sample, so walls and blood agree. The signal uses the electric
  arrival times, so "squeezes just after" is true per chamber, not for each spot; say so in "What is real?".
- Zoom goes toward the pointer. The wall opens as a soft hole around the line of sight, driven by the distance from
  camera to the wall. To keep speed, draw only what the current stage can show.
- Starting material: `outputs/spike_real_heart/` and `viewer/bundles/_spike/`. Rewrite cleanly; keep the samples
  until the final check, then ask the Owner before deleting them.
- Record the three datasets in `Data, Models & Licences.md` and add the work as an M8 task in the vault.
- No commit or push unless the Owner asks.

## Calls I made for you

- Way A, a new page.
- The narrowed artery is always there, and "cut wire" is left out of this version.
- The five showcase patients plus the example heart. More patients, or your own scan, would come later.
- Patients have no narrowed artery drawn in.
