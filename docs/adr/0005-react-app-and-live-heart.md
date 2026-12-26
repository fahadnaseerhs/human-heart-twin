# 0005. The React page, and a heart attack solved in the browser

- Status: Accepted
- Date: 2026-12-26

## Context

Until Day 13 the project's front end was `viewer/`: hand-written ES modules served by a small Node script, with the
"real heart page" grown into the middle of `viewer/index.html`. Three things it could not carry:

1. **One scrolling page for a reader who is not a doctor.** The viewer is five expert panels. The Owner asked for a
   page that opens on a diagnosis, shows that patient's own heart beside a healthy one, and explains what the AI did.
2. **A simulation that runs where the reader is.** The exercise and heart-attack numbers were computed on the laptop
   and shipped as a table of frozen results. The Owner's words: *"these are the calculations that we have done in our
   laptop, and we are just showing the result. I don't want that."*
3. **Tests that can hold a moving picture to account.** The viewer's page tests could check text, not frames.

## Decision

1. **A React 19 + TypeScript + Vite app in `web/`**, built as a static bundle, with `three` for the heart and the body
   and `uPlot` for the graphs. State in `zustand`. `viewer/` stays for the expert panels and is not rewritten.
2. **The first-load budget is 12 MB and is not negotiable.** It is measured per heart in the Playwright suite (first
   heart 8.94 MB, then the healthy heart 6.44 MB, counted apart). A limit loosened after seeing a result is not a
   limit.
3. **Every number on the page carries a source tag** — `measured`, `learned`, `simulated` or `assumed` — and a value
   that does not exist reads `not available`, never a zero or a guess. A test fails the page if a tagless number
   appears.
4. **The heart attack is solved in the browser, live.** Six blood volumes, valve rules, chamber elastance and the
   Ursino nerve reflexes, integrated at 1 ms steps in the reader's own tab, from this patient's MRI volumes. Nothing
   after the start is typed in. The equations and their sources live in `docs/LIVE_HEART.md`; no equation is shown on
   the page itself.
5. **Measured before assumed, and labelled when assumed.** The ECG shapes are median beats from STAFF III recordings
   made while a balloon blocked that very artery; the dying timetable is Reimer's dog experiment; the chaotic rhythm's
   rate, size and fading are measured over vfdb's fibrillation episodes; the autonomic split follows Webb 1972. What
   is fitted or assumed says so, in `ASSUMPTIONS`, repeated word for word in `docs/PROJECT_REPORT.md`.
6. **Nothing the model cannot decide is predicted.** Whether the rhythm breaks is offered as a possibility with its
   published chance, never as a forecast for this person.
7. **Patient data stays out of git.** Bundles are built into `viewer/bundles/` (ignored) and pointed to by
   `HEARTTWIN_BUNDLES`; recordings live in `C:\data\…`; only medians and aggregate statistics enter the source.

## Consequences

- Two front ends are maintained until the Owner accepts the switch-over: `web/` for the reader, `viewer/` for the
  expert tools. The default start command does not change until then.
- The browser does real work: about 60 frames a second and 1,000 integration steps a second on an Intel UHD 620 at
  1280×720. Anything heavier than that budget cannot go on the page.
- The page can be wrong in a new way — a model that runs live can run live into nonsense — so the simulation carries
  its own unit tests (the dying timetable, the oxygen curve, unconsciousness timing, the jump-ahead shortcut) and the
  page carries its own browser tests. Equations are checked against the published figures they came from, not against
  what looks plausible.
- `.ipynb` files remain generated, never hand-edited; the same rule now covers `web/src/sim/ecgShape.ts` and
  `web/src/sim/vfShape.ts`, which `scripts/build_ecg_shape.py` and `scripts/build_vf_shape.py` write.

## Alternatives considered

- **Grow `viewer/` further.** Rejected: no component model, no type checking, and its page tests cannot hold frames.
- **Precompute the attack on the laptop and ship curves.** Rejected by the Owner, and it cannot answer a reader who
  shuts a second artery halfway through.
- **A published 0D circulation package in the browser.** None we found runs in a tab inside the budget; OpenCRS gave
  us its nerve constants, which we read from its source and cite, and nothing else.
