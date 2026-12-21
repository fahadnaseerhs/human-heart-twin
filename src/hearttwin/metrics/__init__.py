"""Module 1 — Clinical Metrics Engine.

Pure functions that turn a labelled mask and its voxel spacing into the numbers
a cardiologist reads: volumes, stroke volume, ejection fraction, muscle mass,
and each of those indexed to body surface area.

Nothing in this package reads a file, loads a config or rounds a number. The
mask comes from the expert (M1) or from a model (M2), and every result carries
which one it was.
"""

from hearttwin.metrics.function import (
    MYOCARDIAL_DENSITY_G_PER_ML,
    bsa_mosteller,
    ejection_fraction_pct,
    index_by_bsa,
    lv_mass_g,
    ventricle_function,
)
from hearttwin.metrics.reference import REFERENCE, Range, classify, classify_report, normalise_sex
from hearttwin.metrics.report import TABLE_COLUMNS, ClinicalReport, clinical_report
from hearttwin.metrics.volumes import (
    BACKGROUND,
    LABELS,
    VALID_LABELS,
    label_volume_ml,
    label_voxel_counts,
    structure_volumes_ml,
    voxel_volume_ml,
)

__all__ = [
    "BACKGROUND",
    "LABELS",
    "MYOCARDIAL_DENSITY_G_PER_ML",
    "REFERENCE",
    "TABLE_COLUMNS",
    "VALID_LABELS",
    "ClinicalReport",
    "Range",
    "bsa_mosteller",
    "classify",
    "classify_report",
    "clinical_report",
    "ejection_fraction_pct",
    "index_by_bsa",
    "label_volume_ml",
    "label_voxel_counts",
    "lv_mass_g",
    "normalise_sex",
    "structure_volumes_ml",
    "ventricle_function",
    "voxel_volume_ml",
]
