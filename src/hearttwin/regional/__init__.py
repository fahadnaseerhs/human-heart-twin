"""Module 5 — Regional Wall Analysis.

Slice-wise endocardial-to-epicardial wall thickness (mm), AHA 16-segment
assignment anchored at the anterior RV insertion point, systolic thickening (%),
the ACDC-normal reference (NOR training split only), clinical flags, and raw
M6 features 10–15.
"""

from hearttwin.regional.aha import (
    AHA_SEGMENT_NAMES,
    AHA_TERRITORIES,
    RVInsertionResult,
    SegmentMap,
    SegmentStat,
    aggregate_segments,
    rv_insertion_angle,
    rv_insertion_angles_volume,
    rv_insertion_details,
    segment_map,
    segment_thickening,
    slice_thirds,
)
from hearttwin.regional.features import (
    M6_FEATURE_KEYS,
    PatientRegionalResult,
    analyze_masks,
    analyze_patient,
    m6_features,
)
from hearttwin.regional.thickness import (
    EXCLUSION_REASONS,
    ExcludedSlice,
    OpenRingError,
    ThicknessSlice,
    ThicknessVolume,
    wall_thickness_slice,
    wall_thickness_volume,
)
from hearttwin.regional.zscore import (
    Flag,
    NormalReference,
    SegmentReference,
    fit_normal_reference,
    flags,
    z_scores,
)

__all__ = [
    "AHA_SEGMENT_NAMES",
    "AHA_TERRITORIES",
    "EXCLUSION_REASONS",
    "M6_FEATURE_KEYS",
    "ExcludedSlice",
    "Flag",
    "NormalReference",
    "OpenRingError",
    "PatientRegionalResult",
    "RVInsertionResult",
    "SegmentMap",
    "SegmentReference",
    "SegmentStat",
    "ThicknessSlice",
    "ThicknessVolume",
    "aggregate_segments",
    "analyze_masks",
    "analyze_patient",
    "fit_normal_reference",
    "flags",
    "m6_features",
    "rv_insertion_angle",
    "rv_insertion_angles_volume",
    "rv_insertion_details",
    "segment_map",
    "segment_thickening",
    "slice_thirds",
    "wall_thickness_slice",
    "wall_thickness_volume",
    "z_scores",
]
