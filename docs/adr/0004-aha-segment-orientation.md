# 0004. AHA 16-segment orientation and short-axis regional convention

- Status: Accepted
- Date: 2026-12-15 (amended 2026-12-16: decisions 2 and 4 restated after a debug pass)

## Context

Module 5 maps per-slice LV myocardial wall thickness (`hearttwin.regional`) onto
the American Heart Association (AHA) myocardial segments `[Cerqueira2002]` so that
regional features (segments 1–16) and 3D viewer colouring align consistently with
anterior, septal, inferior, and lateral cardiac anatomy across all patients.

Without a fixed, verified angular convention:
- a 60° shift silently swaps "anterior" for "septal" or "lateral", invalidating
  territory interpretations (LAD vs RCA vs LCx);
- breath-hold and heart-orientation differences across patients rotate the LV in
  short-axis slices;
- mixed NIfTI slice orderings reverse base and apex.

## Decision

1. **16 segments (segment 17 omitted).** ACDC provides short-axis cine stacks only
   without long-axis 2-chamber/4-chamber views, so the apical cap (segment 17)
   cannot be resolved and is omitted (`n_segments = 16`).
2. **Base-to-apex slice ordering from the epicardial taper, not the affine.**
   The LV epicardium (`myo | lv`) is widest at the base and tapers to the apex,
   so `epicardial_area_order_reversed` compares the two halves of the stack and
   is the **authority** for the ordering. The affine is consulted only when the
   stack does not taper (a synthetic prism) *and* it genuinely encodes geometry,
   tested by its column norms matching the header spacing; in RAS a **positive**
   `affine[2, 2]` means increasing index runs inferior → superior, i.e.
   apex → base, so that is the case that reverses. ACDC ships a bare
   `diag(-1, -1, 1)`: unit columns, with the real voxel size only in `pixdim`
   (see `hearttwin.io.nifti`), so its third column carries no trustworthy slice
   direction and decides nothing. With neither signal available the order is
   recorded as `slice_order_source = "array_order_assumed"`, never assumed in
   silence.

   *Amended 2026-12-16.* The original rule — reverse when `affine[2, 2] < 0` —
   was never exercised (all 100 ACDC affines have `affine[2, 2] = +1`, determinant
   +1, no mirror) and, read against the RAS convention, had its sign inverted: it
   would have reversed the wrong way on the first dataset with a real affine. On
   the 100 training patients the taper decides 99 cases, 1 is inconclusive, and
   **0 are reversed** — array order is base → apex throughout, now established
   from the image data instead of from a placeholder header. Excluded slices (`no_cavity`,
   `apical_dot`, `myo_too_small`, `open_base`) are dropped before splitting into
   thirds (`basal = ceil(n/3)`, `apex = floor(n/3)`, `mid = n - base - apex`).
3. **Reference angle (0°) = anterior RV insertion point.** On each valid slice,
   MYO pixels adjacent to the RV mask form an arc about the LV cavity centroid
   `(lr, lc)`. In `(row, col)` image coordinates (`row` downward, `col` rightward),
   angles `atan2(row - lr, col - lc)` increase clockwise on screen. Relative to
   the RV centroid angle `rv_ang`, the unwrapped contact arc
   `rel = (angs - rv_ang + pi) % (2 * pi) - pi` has its clockwise extreme
   (`argmax(rel)`) at the **anterior RV insertion point** (`0°` reference) and
   its counter-clockwise extreme (`argmin(rel)`) at the inferior RV insertion
   point. Slices lacking RV contact (typically apical) inherit the angle from the
   nearest valid slice in base → apex order, with `inherited=True` recorded.
4. **Counter-clockwise screen sweep through the septum.** From `ref_angle`,
   `phi = (ref_angle - angle) % (2 * pi)` sweeps counter-clockwise on screen:
   - Basal (`1–6`) and Mid (`7–12`): 6 × 60° bins starting at `phi = 0°` in order
     `[2, 3, 4, 5, 6, 1]` (basal) and `[8, 9, 10, 11, 12, 7]` (mid), placing
     anteroseptal (`2, 8`) in `[0°, 60°)` and inferoseptal (`3, 9`) in
     `[60°, 120°)` directly adjacent to the RV.
   - Apical (`13–16`): 4 × 90° quadrants rotated **15°** relative to the 90° grid
     (`shifted = (phi - pi/12) % 2π`, bin boundaries `15°, 105°, 195°, 285°`), so
     the quadrant centers align with the four walls: 60° septal = `14`,
     150° inferior = `15`, 240° lateral = `16`, 330° anterior = `13`. *Amended
     2026-12-16:* this clause previously said "rotated 45°" while listing the 15°
     boundaries. The boundaries and the code are correct; the phrase was not. A
     literal 45° offset would center a quadrant at 90°, straddling the septal and
     inferior walls, and so would not match the AHA figure.
5. **Visual verification (S5-04 / AC-3), plus a cohort-wide numeric check.**
   Verified numerically on all 100 training patients (2026-12-16): expressed in
   the sweep coordinate `phi = (ref_angle - angle) % 2π`, the RV centre direction
   lands at a median of **57°** (p5 30°, p95 77°) over 843 valid slices — inside
   the septal window `[0°, 120°)` for **99.6%** of slices and inside the lateral
   window `[180°, 300°)` for **0%**. A mirrored convention would put the RV on the
   lateral side, so the anterior/inferior choice of decision 3 is confirmed by the
   data and not only by eye. Also verified on 3 ACDC training patients
   across distinct groups (`patient061` NOR, `patient041` MINF, `patient021` HCM)
   in `outputs/regional/expert/figures/orientation_<pid>.png`: segments `2, 3`
   (basal), `8, 9` (mid), and `14` (apical) lie on the septum directly adjacent
   to the RV, while `5, 6 / 11, 12 / 16` lie on the opposite lateral wall.

## Consequences

- Every downstream consumer (M6 regional features, M4 vertex colouring, M8
  bull's-eye plots) shares one deterministic, rotation-invariant orientation.
- Changes to the angular mapping or segment count require a new ADR.
- Slice ordering no longer depends on header quality: a dataset whose affine is a
  placeholder is handled the same way as one whose affine is sound, and the
  provenance travels with every result (`slice_order_source` in the per-patient
  JSON and in `features.csv`).
