# 0003. The ECG arm's 46 GB stays in Drive; Colab trains, the laptop evaluates

- Status: Accepted
- Date: 2026-12-05

## Context

C09 moved the project's headline diagnosis claim to the ECG arm (M12): pretrain on CODE-15%,
fine-tune on PTB-XL for five superclasses including myocardial infarction, and report the
pretraining difference against a PTB-XL-only control.

That decision brings a data problem the MRI arm does not have. ACDC is 2.3 GB and its prepared
cache is 315 MB — small enough to zip and upload (C03). CODE-15% is **46.3 GB in 18 HDF5 parts
of 2.7 GB**, and PTB-XL adds ~2 GB. The development laptop has no NVIDIA GPU and ~145 GB free;
Google Drive has 2 TB. Downloading 46 GB to the laptop, to upload it again to a runtime that
will train on it, is pure waste: the bytes would make two trips over a domestic connection and
end up where they started.

A second problem is less obvious and more dangerous. Google Drive's FUSE mount is not a training
filesystem. Random reads of single records out of 2.7 GB HDF5 files across a network mount stall
every batch; a Colab session spends its hour on I/O rather than on the GPU, and the run does not
finish. Colab also has a session ceiling and a disconnect habit, so any plan that treats a long
run as atomic will lose it.

## Decision

**The raw data never reaches the laptop.** It is downloaded from Zenodo and PhysioNet *inside*
Colab, straight into the runtime's local disk.

**Raw is converted once, then discarded.** Each CODE part is streamed through
`hearttwin.ecg.build.shard_code15` into flat `float16` `.npy` shards with a CSV index, and the
2.7 GB part is deleted. Shards for four parts are ~7.6 GB against 46 GB of raw; for all eighteen,
~34 GB. Drive holds the shards, not the parts (`KEEP_RAW = True` archives them for anyone who
wants to re-shard without re-downloading).

**Training reads local disk, never Drive.** A session copies the shard set from Drive to
`/content` once, which costs minutes, and then every batch is a local memory-mapped read.

**Every run is resumable, by construction.**
- `ShardWriter` records each finished source unit in `progress.json`, so a conversion that dies
  at part 11 of 18 restarts at part 11.
- `hearttwin ecg train` writes `last.pt` to Drive **every epoch**, atomically (temp file then
  rename), and `--resume auto` picks it up. A dropped session costs one epoch.

**Colab trains; the laptop evaluates.** The PTB-XL test fold is opened by
`hearttwin ecg eval --split test --confirm-test-access`, on the laptop, where the vault's
Test-Set Access Log lives. No notebook reads fold 10. Inference over ~2,000 records is a couple
of CPU-minutes, so nothing is gained by doing it on the GPU and the audit trail is gained by not.

**What crosses back is small and verified.** `hearttwin ecg import-run` copies a run folder down,
checks that the checkpoint loads, that its recorded kind matches the summary, that the history
reaches the claimed epoch, and that the tree was clean — then re-logs the run into the local
MLflow store (C02) tagged `trained_on: colab`. A run that fails those checks is reported as
broken rather than quietly imported.

## Consequences

- Drive is the project's data home for the ECG arm. The laptop holds code, checkpoints and
  results — tens of megabytes.
- `float16` on disk is a deliberate, tested accuracy trade: the signal is z-scored, so it lives in
  roughly [-8, 8] where float16 resolves to about 0.001 — far finer than any ECG amplifier.
  `tests/ecg/test_shards_dataset.py` asserts the round-trip error.
- Starting with four CODE parts (~77k exams, already 3× PTB-XL) is the default. The shard set
  grows by re-running the data notebook with a longer `PARTS` list, and `code_split` hashes
  patient ids rather than shuffling them, so added parts never move a patient already placed.
- The split lives in `splits/ecg_v1.json` and travels with the checkpoints, because evaluation
  must use the split training used. It is built once, as `acdc_v1.json` is (ADR 0002), and any
  change is `ecg_v2`.
- A representation change (rate, length, lead order) invalidates every shard. `ShardReader`
  refuses a mismatch against `hearttwin.ecg.spec` rather than training on it.
