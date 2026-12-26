## What this changes

<!-- One paragraph, plain English. -->

## Checks

- [ ] `ruff check .`
- [ ] `pytest -q`
- [ ] `cd web; npm run check`
- [ ] `cd web; npx playwright test --workers 1`  (or: why not)

Paste the counts, including anything that failed or was skipped.

## The five rules

- [ ] No limit was loosened after a result was seen.
- [ ] Any null or failure is reported as one.
- [ ] Every new number on the page carries a source tag, or reads *not available*.
- [ ] No patient data, recording or checkpoint is added to git.
- [ ] No held-out set was opened; or it was, and it is in the Test-Set Access Log.

## New assumptions

<!-- Anything added to web/src/sim/assumptions.ts must also appear word for word in docs/PROJECT_REPORT.md. -->
