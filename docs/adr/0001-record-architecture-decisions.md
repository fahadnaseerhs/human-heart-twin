# 0001. Record architecture decisions

- Status: Accepted
- Date: 2026-11-22

## Context

The heart twin project has many choices that affect results: data splits, loss functions,
label conventions, the repository layout, and the tools we train and track with. A number
in the write-up must be traceable to the decision that produced it.

## Decision

We record each significant decision as an Architecture Decision Record (ADR) in `docs/adr/`.

- Files are named `NNNN-short-slug.md`, with `NNNN` a four-digit number.
- A number is claimed by committing its file. A number that has no file does not exist.
- An ADR is never edited to change its decision. A new ADR supersedes it and links back.
- Each ADR has: Status, Date, Context, Decision, and Consequences.

## Consequences

- Every decision that changes a metric, a split or a label convention has an ADR.
- Reviewers can read `docs/adr/` in order to see why the code is the way it is.
