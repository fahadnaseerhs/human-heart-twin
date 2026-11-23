# 0002. ACDC splits: 5 stratified folds over the training patients, fixed test set

- Status: Accepted
- Date: 2026-11-23

## Context

ACDC has 100 training patients (001–100) and 50 test patients (101–150). Results in the
write-up must come from splits that no model saw during tuning. The test patients must not
influence any training or threshold choice.

## Decision

- Training patients 001–100 are split into 5 folds, stratified by pathology group (4 per class per fold), using seed 0.
- Test patients 101–150 are fixed as the test set. They are never in any training or validation list.
- The split is written once to `splits/acdc_v1.json` and committed. It is never regenerated.
- The loader checks the split on every load (`hearttwin.splits.leakage`). A test patient in a training list, or a training patient in not exactly one validation fold, raises an error.
- Test-set access is logged in the vault's Test-Set Access Log.

## Consequences

- Five-fold cross-validation on 100 patients is the default for model selection (M2-Q02, option A).
- Test-set evaluation happens at the milestone gates only.
- Any change to the split is a new version (`acdc_v2`) with a new ADR, not an edit to `acdc_v1`.
