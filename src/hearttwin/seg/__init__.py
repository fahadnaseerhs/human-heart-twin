"""Module 2 — Segmentation AI (AI #1).

A 2D U-Net that turns a short-axis cine slice into four labels: background,
right ventricle, myocardium, left ventricle. The pipeline is deliberately
boring and fully specified in `Module 2/Specs/M2 Training Spec`; the interest
is in the evaluation discipline, not in the architecture.

Import order note: `dataset`, `train` and `infer` pull in torch and MONAI, so
they are not imported here. `from hearttwin.seg.dataset import SliceDataset`
when you need them.
"""
