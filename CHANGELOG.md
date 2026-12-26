# Changelog

## 1.0.0 — 2026-12-26

The first locked version. Read [`docs/VERSION_1.md`](docs/VERSION_1.md) before trusting anything in it: it lists
every restriction, including the ones that are uncomfortable.

### The reader's page (new)

A React app in `web/`: one scrolling page. Choose a diagnosis and you get that patient's own heart, outlined by our
network from their MRI, beating beside a healthy one; what the classifier decided and the measurements it decided
from; all 100 development patients with the 89 it named right and the 11 it named wrong; and a heart attack you
cause yourself.

The attack is solved **in the browser**, 1,000 integration steps a second, from that heart's measured MRI volumes:
six blood volumes, valve rules, chamber elastance and the autonomic reflexes. All four arteries can be shut and
opened again. Nothing after the start is typed in, and no equation appears on the page — they are all in
[`docs/LIVE_HEART.md`](docs/LIVE_HEART.md) with their sources.

What it draws from measurements rather than invention:

- **ECG beats** — medians from STAFF III recordings made while a balloon blocked that very artery, 26 people, 27
  inflations; the lead shown is the one that artery moves most (LAD → V3, RCA → III, LCX → II, LM → aVR).
- **Muscle dying** — Reimer and Jennings 1977, interpolated against the logarithm of time.
- **Oxygen, the brain, breathing** — the oxygen curve, a wet-lung shunt, the brain's own oxygen pressure,
  unconsciousness in the published 4 to 10 s after flow stops, and a heart that stops when its own muscle starves.
- **Pain and the body's answer** — Webb, Adgey and Pantridge 1972. The front artery gives 82 beats and 136 systolic;
  the right gives 47 beats and 97 systolic, the bradycardia and hypotension of an inferior attack.
- **The rhythm breaking** — offered with its published chance (GISSI-2, and an earlier series of 301), never
  predicted. Its chaotic line's rate, size and fading are measured over vfdb's fibrillation episodes.

### Also

- Every number on the page carries a source tag; a value that does not exist reads *not available*.
- First load capped at 12 MB a heart and enforced by a test; measured 6.9 to 8.8 MB.
- ADR 0005 records why there is a second front end and what it must keep.
- `CONTRIBUTING.md`, `CITATION.cff`, CI for the web app, pull-request and issue templates.

### Known misses in this version

- The first heart is **drawn at 5.08 s against a 5 s gate**. A miss, recorded as a miss.
- No treatment of any kind is simulated; vital signs do not wobble; the fibrillation statistics rest on four
  episodes in six recordings.
- One browser test, `a rhythm lights the muscle where the file says`, fails under a full sequential run on a
  loaded machine and passes 3 of 3 on its own. It samples a frame before the light arrives. Not fixed, written
  down: see `docs/VERSION_1.md`.
- Nothing is pushed yet, so there is no backup and CI has never run.
- Licensed Apache-2.0 (code) and CC BY 4.0 (writing); `NOTICE` names every borrowed dataset. Figures of these
  hearts are held back until ACDC's terms are confirmed in writing.
