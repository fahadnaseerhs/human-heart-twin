# Real heart tool: work steps

> Executed natively in one session with superpowers:executing-plans. The Owner approved the design and said to start.

**Goal:** one page where a chosen patient's fitted heart beats, opens as you zoom in, and carries the ML result.

**Architecture:** Python fits a CT template heart to a patient's out-of-fold masks, calculates chamber flow, and packs
one binary per heart. A static three.js page draws it. Zoom distance is the only thing that changes what is visible.

**Tech stack:** numpy, scipy, existing `hearttwin` package; three.js 0.160; pytest; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-24-real-heart-tool-design.md`

## Global constraints

- Never read patients 101-150. No downloads. No commit or push. No new packages.
- Of existing viewer files, change only the nav line in `viewer/index.html`. Output only to `viewer/bundles/real_heart/`.
- Tests pass without ACDC or CT data. ML numbers are copied from `bundle.json`, never recomputed.
- No narrowed artery on a patient. Borrowed parts are marked.

## Changes from the spec, decided while planning

- Motion uses the full and squeezed shapes plus the patient's smoothed left-volume curve, not 16 separate warps.
  Single frames jump by up to 32% (patient 081), so 16 warps would show outlining noise as movement.
- "The wall opens" is a cut that slides into the heart toward the focus point as you zoom, always facing you, with a
  solid cut face. A soft round hole would show a hollow wall.

## Review focus

1. Patient with no saved bundle or a test patient id: the command refuses with a clear message.
2. RV or LV missing on some slices, or an LV area that vanishes at the apex when squeezed: the fit stays finite.
3. Noisy volume curve with several bumps: one squeeze and one refill per beat.
4. Switching patients quickly: the last choice wins; old data never lands on the new heart.
5. A heart file missing: the page says so in words and the other hearts still open.

## Tasks

- [ ] **1. Contours** `realheart/contours.py`, `tests/test_realheart.py`: `contours(mask, spacing) -> Contours` with
  `endo`, `epi`, `gap` sampled on (height, angle); phantom cylinder radius within 1 mm.
- [ ] **2. Fit** `realheart/template.py`, `realheart/fit.py`: `fit_patient(tpl, mask_ed, mask_es, spacing, volumes)`
  -> rest positions, squeeze movement, atrial kick, checks. LV/RV volumes within 5% full and squeezed; 16-area wall
  thickness within 1.5 mm on average.
- [ ] **3. Beat** `realheart/beat.py`: `patient_beat(v, frames, n_frames)` -> 90 samples over 900 ms, one rise, one fall.
- [ ] **4. Flow** `realheart/flow.py`: `solve_flow(...)`; mass error below 1e-4; each side ejects its own volume within 5%.
- [ ] **5. Pack** `realheart/pack.py`, `scripts/build_real_heart.py`: `--patients`, `--example`, `--template`; index file.
- [ ] **6. Page** `viewer/real-heart.{html,js,css}`: load, beat, zoom stages, cut face, labels.
- [ ] **7. Blood, pipes, arteries, signal.**
- [ ] **8. Patient list, ML card, marked areas, "What is real?".**
- [ ] **9. Tests** `viewer/tests/real-heart.spec.js`, `ruff check .`, `pytest -q`, frame time, narrow window, keyboard.
- [ ] **10. Vault:** M8 task, thread HANDOFF, licences, Overview line, Changelog.
