"""Command-line entry point: `hearttwin <command>`.

Heavy imports (torch, matplotlib, pandas) happen inside the command functions,
so `hearttwin --version` stays instant and CI can run the cheap commands
without a GPU stack.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

from hearttwin import __version__

REPO = Path(__file__).resolve().parents[2]
DEFAULT_TABLES = REPO / "reports" / "tables"
DEFAULT_FIGURES = REPO / "reports" / "figures"


def git_commit_short() -> str:
    """Return the 7-character commit of the checkout this package runs from, or 'unknown'."""
    try:
        result = subprocess.run(
            ["git", "rev-parse", "--short=7", "HEAD"],
            cwd=Path(__file__).resolve().parent,
            capture_output=True,
            text=True,
            check=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return "unknown"
    return result.stdout.strip() or "unknown"


def version_string() -> str:
    return f"hearttwin {__version__} (commit {git_commit_short()})"


def resolve_data_root(given: str | None) -> Path:
    """Data root from --data-root, else $HEARTTWIN_DATA. Never a default guess."""
    root = given or os.environ.get("HEARTTWIN_DATA")
    if not root:
        raise SystemExit(
            "No data root. Pass --data-root, or set HEARTTWIN_DATA to the folder that holds "
            "training/ and testing/ (see the M0 Data Contract)."
        )
    path = Path(root)
    if not path.exists():
        raise SystemExit(f"Data root {path} does not exist.")
    return path


# ---------------------------------------------------------------- metrics ----


def cmd_metrics(args: argparse.Namespace) -> int:
    """M1-T2: the clinical table from expert masks, plus the sanity checks."""
    import json

    from hearttwin.io.acdc import TEST_IDS, TRAIN_IDS
    from hearttwin.io.cache import load_cached_or_fresh
    from hearttwin.metrics.reference import acdc_nor_reference
    from hearttwin.metrics.report import clinical_report
    from hearttwin.metrics.table import (
        body_size_summary,
        classwise_summary,
        completeness_check,
        ef_sanity_check,
        reports_to_dataframe,
        summary_markdown,
        sv_agreement,
    )

    if args.source != "expert":
        raise SystemExit(
            f"--source {args.source!r} is not implemented yet. Model-mask tables arrive with M2-T3 "
            "(out-of-fold masks); they will be written as source='model:<run_id>'."
        )

    if args.split == "test" and not args.confirm_test_access:
        raise SystemExit(
            "Refusing to read the 50 test patients without --confirm-test-access.\n"
            "Every test-set touch must be recorded in the vault's Test-Set Access Log "
            "(Protocol invariant 5). Pass the flag only when that entry is going to be written."
        )

    root = resolve_data_root(args.data_root)
    ids = TRAIN_IDS if args.split == "train" else TEST_IDS
    pids = [f"patient{n:03d}" for n in ids]
    if args.limit:
        pids = pids[: args.limit]

    reports = []
    failures: list[tuple[str, str]] = []
    papillary_samples: list[dict] = []
    seen_groups: set[str] = set()
    for pid in pids:
        try:
            patient = load_cached_or_fresh(pid, root)
            reports.append(clinical_report(patient, source="expert", sex=args.sex))
            # One mid-ventricular ED slice per class for the papillary-muscle check (S1-11).
            group = patient.group
            if args.figures and group and group not in seen_groups and patient.mask_ed is not None:
                z = patient.mask_ed.shape[0] // 2
                papillary_samples.append(
                    {"pid": pid, "group": group, "image": patient.img_ed[z], "mask": patient.mask_ed[z]}
                )
                seen_groups.add(group)
        except Exception as exc:  # a missing mask or a bad header must not lose the other 99 patients
            failures.append((pid, f"{type(exc).__name__}: {exc}"))
            print(f"  ! {pid}: {type(exc).__name__}: {exc}", file=sys.stderr)

    df = reports_to_dataframe(reports)
    agreement = sv_agreement(df)
    sanity = ef_sanity_check(df)

    tables = Path(args.out_dir or DEFAULT_TABLES)
    tables.mkdir(parents=True, exist_ok=True)
    csv_path = tables / f"clinical_{args.source}_{args.split}.csv"
    df.to_csv(csv_path, index=False)
    md_path = tables / f"clinical_{args.source}_{args.split}.md"
    md_path.write_text(summary_markdown(df, agreement, sanity), encoding="utf-8")

    classwise_path = tables / "m1_classwise_summary.csv"
    classwise_summary(df).to_csv(classwise_path, index=False)
    body_path = tables / "m1_body_size.csv"
    body_size_summary(df).to_csv(body_path, index=False)

    print(f"{len(df)} patients -> {csv_path}")
    print(f"summary -> {md_path}")
    print(f"class-wise mean/SD -> {classwise_path}")
    print(f"body size -> {body_path}")
    if failures:
        print(f"{len(failures)} patient(s) failed to load; see stderr.")

    if args.split == "train" and not df.empty:
        nor_ref = acdc_nor_reference(df)
        ref_path = tables / "acdc_nor_reference.json"
        ref_path.write_text(json.dumps(nor_ref, indent=2), encoding="utf-8")
        print(f"ACDC-normal reference (n = {nor_ref['n']}) -> {ref_path}")

    print()
    print("LV vs RV stroke volume:")
    if agreement["n"]:
        print(
            f"  bias {agreement['bias_ml']:+.2f} mL, SD {agreement['sd_ml']:.2f} mL, "
            f"LoA {agreement['loa_low_ml']:+.2f} to {agreement['loa_high_ml']:+.2f} mL, "
            f"r = {agreement['pearson_r']:.3f}, {len(agreement['outliers'])} outside the limits"
        )
        largest = sorted(agreement["outliers"], key=lambda o: abs(o["difference_ml"]), reverse=True)[:5]
        for o in largest:
            print(
                f"    {o['pid']} ({o['group']}): LV SV {o['lv_sv_ml']:.1f} mL, "
                f"RV SV {o['rv_sv_ml']:.1f} mL, difference {o['difference_ml']:+.1f} mL"
            )

    print()
    print("AC-1 class sanity check:")
    if not df.empty and "lv_ef_pct" in df.columns:
        nor = df.loc[df["group"] == "NOR", "lv_ef_pct"].astype(float)
        dcm = df.loc[df["group"] == "DCM", "lv_ef_pct"].astype(float)
        if len(nor):
            print(f"  NOR: n={len(nor)}, LV EF min={nor.min():.1f} (>50 required)")
        if len(dcm):
            print(f"  DCM: n={len(dcm)}, LV EF max={dcm.max():.1f} (<40 required)")
    for name, key in (("NOR", "nor_exceptions"), ("DCM", "dcm_exceptions")):
        for e in sanity[key]:
            print(f"    EXCEPTION {name} {e['pid']}: LV EF {e['lv_ef_pct']:.1f}%, "
                  f"LVEDVi {e['lv_edvi']:.1f} mL/m2")
    print(f"  AC-1: {'PASS' if sanity.get('passed') else 'FAIL'}")

    completeness = completeness_check(df, expected_rows=len(pids))
    print()
    print(
        f"AC-3 completeness: {completeness['rows']}/{completeness['expected_rows']} rows, "
        f"NaN in core volumes: {sum(completeness['nan_counts'].values())} "
        f"-> {'PASS' if completeness['passed'] else 'FAIL'}"
    )

    if args.figures and not df.empty:
        from hearttwin.metrics.figures import bland_altman_sv, classwise_boxplots, papillary_check

        figures = Path(args.figures_dir or DEFAULT_FIGURES)
        written = classwise_boxplots(df, figures)
        written.append(bland_altman_sv(df, agreement, figures / "m1_bland_altman_lvsv_rvsv.png"))
        if papillary_samples:
            order = {g: i for i, g in enumerate(("NOR", "MINF", "DCM", "HCM", "RV"))}
            papillary_samples.sort(key=lambda s: order.get(s["group"], 99))
            written.append(papillary_check(papillary_samples, figures / "m1_papillary_check.png"))
        print()
        for path in written:
            print(f"figure -> {path}")

    if args.bundle_dir and not df.empty:
        bundle_dir = Path(args.bundle_dir)
        bundle_dir.mkdir(parents=True, exist_ok=True)
        for report in reports:
            (bundle_dir / f"{report.pid}_function.json").write_text(report.to_json(), encoding="utf-8")
        print(f"{len(reports)} function-report bundles -> {bundle_dir}")

    return 0 if not failures else 1


# -------------------------------------------------------------------- seg ----


def cmd_seg_stats(args: argparse.Namespace) -> int:
    from hearttwin.seg.dataset import print_stats

    print_stats(fold=args.fold, root=resolve_data_root(args.data_root), target_spacing=args.target_spacing)
    return 0


def cmd_seg_check_cache(args: argparse.Namespace) -> int:
    """Preflight for a run that has only the prepared cache (the Colab case)."""
    from hearttwin.seg.dataset import print_cache_report

    complete = print_cache_report(
        fold=args.fold,
        target_spacing=args.target_spacing,
        cache_root=Path(args.cache_root) if args.cache_root else None,
    )
    return 0 if complete else 1


def cmd_seg_preview(args: argparse.Namespace) -> int:
    from hearttwin.seg.figures import augmentation_preview

    path = augmentation_preview(
        fold=args.fold,
        root=resolve_data_root(args.data_root),
        out_path=Path(args.out or DEFAULT_FIGURES / "m2_aug_preview.png"),
        n=args.n,
        seed=args.seed,
    )
    print(f"augmentation preview -> {path}")
    return 0


def cmd_seg_train(args: argparse.Namespace) -> int:
    from hearttwin.seg.train import train_from_config

    overrides = dict(args.set or [])
    if args.iters is not None:
        if not args.overfit:
            raise SystemExit("--iters only applies to the overfit check; use --set train.epochs N for a real run.")
        overrides["overfit_iterations"] = str(args.iters)

    summary = train_from_config(
        config_path=Path(args.config),
        fold=args.fold,
        data_root=resolve_data_root(args.data_root),
        overfit=args.overfit,
        resume=args.resume,
        device=args.device,
        overrides=overrides,
        checkpoint_dir=args.checkpoint_dir,
        cache_root=args.cache_root,
    )
    print()
    for key, value in summary.items():
        print(f"{key}: {value}")
    return 0


def cmd_seg_infer(args: argparse.Namespace) -> int:
    from hearttwin.seg.infer import infer_patient_to_nifti

    written = infer_patient_to_nifti(
        pid=args.pid,
        checkpoint=Path(args.checkpoint),
        root=resolve_data_root(args.data_root),
        out_dir=Path(args.out_dir) if args.out_dir else None,
        device=args.device,
        save_probabilities=args.save_probabilities,
    )
    for path in written:
        print(f"wrote {path}")
    return 0


# -------------------------------------------------------------------- ecg ----


def cmd_seg_oof(args: argparse.Namespace) -> int:
    """M2-T3 S2-18/S2-19: segment every training patient with the fold that held it out."""
    from hearttwin.io.cache import CACHE_DIR
    from hearttwin.seg.oof import predict_oof, resolve_fold_checkpoints, summarise_oof

    if args.checkpoint:
        checkpoints = {}
        for item in args.checkpoint:
            fold_str, _, path = item.partition("=")
            if not path:
                raise SystemExit(f"--checkpoint expects FOLD=PATH, got {item!r}")
            checkpoints[int(fold_str)] = Path(path)
    else:
        if not args.checkpoint_dir:
            raise SystemExit(
                "Give --checkpoint-dir (holding fold0/last.pt .. fold4/last.pt) or "
                "--checkpoint FOLD=PATH for each fold."
            )
        checkpoints = resolve_fold_checkpoints(args.checkpoint_dir, pattern=args.pattern)

    print(f"{len(checkpoints)} fold checkpoint(s): " + ", ".join(
        f"fold {f} -> {Path(p).name}" for f, p in sorted(checkpoints.items())
    ))

    run = predict_oof(
        checkpoints,
        run_group=args.run_group,
        out_root=Path(args.out_root) if args.out_root else None,
        cache_dir=Path(args.cache_root) if args.cache_root else CACHE_DIR,
        data_root=Path(args.data_root) if args.data_root else None,
        device=args.device,
        pids=[p.strip() for p in args.pids.split(",") if p.strip()] if args.pids else None,
        score=not args.no_score,
    )

    print(f"{len(run.patients)} patients -> {run.out_dir}")
    print(f"manifest -> {run.manifest_path}")
    if run.table_path is not None:
        print(f"per-patient Dice -> {run.table_path}")

    summary = summarise_oof(run)
    if summary:
        print("\nOut-of-fold Dice (mean over patients):")
        for key in sorted(summary):
            print(f"  {key:10s} {summary[key]:.4f}")
        # M2-Q03 pre-registered ship rule, printed where the numbers are.
        lv = summary.get("LV_ED", float("nan"))
        rv_es = summary.get("RV_ES", float("nan"))
        import math

        if math.isfinite(lv) and math.isfinite(rv_es):
            ok = lv >= 0.90 and rv_es >= 0.75
            verdict = "PASS: ship our model" if ok else "FAIL: ship nnU-Net instead (M2-T4), disclosed"
            print(
                f"\nShip rule (M2-Q03): LV_ED {lv:.4f} >= 0.90 and RV_ES {rv_es:.4f} >= 0.75 -> {verdict}"
            )
    print(
        f"\nNext: hearttwin regional --source oof:{args.run_group} --split train --figures"
    )
    return 0


def cmd_ecg_probe(args: argparse.Namespace) -> int:
    """S12-04: what are the HDF5 keys really called? Answer before anything else."""
    import json

    from hearttwin.ecg.code15 import probe_part, valid_bounds

    keys = probe_part(args.part)
    print(json.dumps(keys.as_dict(), indent=2))

    import h5py
    import numpy as np

    with h5py.File(args.part, "r") as handle:
        traces = handle[keys.tracings]
        n = min(args.n, traces.shape[0])
        bounds = [valid_bounds(np.asarray(traces[i], dtype=np.float32)) for i in range(n)]
    padded = [b for b in bounds if b[0] > 0 or b[1] < 4096]
    print(f"\nS12-03 padding, first {n} exams: {len(padded)}/{n} padded")
    for start, stop in bounds[:8]:
        print(f"  valid samples [{start}, {stop}) -> {(stop - start) / 400:.2f} s")
    print("\nWrite the key names and the padding rate into the vault (S12-04 asks for it).")
    return 0


def cmd_ecg_shard(args: argparse.Namespace) -> int:
    import json

    if args.source == "code15":
        from hearttwin.ecg.build import shard_code15

        parts = sorted(Path(args.parts_dir).glob(args.glob)) if args.parts_dir else [Path(p) for p in args.part]
        if not parts:
            raise SystemExit(f"no parts matched. Looked for {args.glob!r} in {args.parts_dir}.")
        report = shard_code15(
            parts=parts,
            exams_csv=args.exams_csv,
            out=args.out,
            batch=args.batch,
            limit_per_part=args.limit,
        )
    else:
        from hearttwin.ecg.build import shard_ptbxl

        report = shard_ptbxl(root=args.ptbxl_root, out=args.out, limit=args.limit)
    print(json.dumps(report, indent=2)[:4000])
    print(f"\nshards -> {args.out}")
    return 0


def cmd_ecg_split(args: argparse.Namespace) -> int:
    """S12-06: freeze the split, by patient, and assert no one crosses it."""
    import json

    from hearttwin.ecg.shards import ShardReader
    from hearttwin.ecg.splits import (
        assert_index_clean,
        attach_role,
        class_balance,
        code_split,
        ptbxl_roles,
        write_split,
    )

    code_roles: dict[int, str] = {}
    ptbxl_record_roles: dict[int, str] = {}
    summaries: dict[str, object] = {}

    if args.code_shards:
        reader = ShardReader(args.code_shards)
        code_roles = code_split(reader.index["patient_id"].tolist(), val_fraction=args.val_fraction)
        summaries["code15"] = assert_index_clean(attach_role(reader.index, code_roles))
        summaries["code15_balance"] = class_balance(reader.index, reader.meta.labels)

    if args.ptbxl_root:
        from hearttwin.ecg.ptbxl import load_records

        records = load_records(args.ptbxl_root)
        ptbxl_record_roles = ptbxl_roles(records)
        if args.ptbxl_shards:
            reader = ShardReader(args.ptbxl_shards)
            index = reader.index.copy()
            index["role"] = [ptbxl_record_roles.get(int(r), "train") for r in index["record_id"]]
            summaries["ptbxl"] = assert_index_clean(index)
            summaries["ptbxl_balance"] = class_balance(reader.index, reader.meta.labels)

    if not code_roles and not ptbxl_record_roles:
        raise SystemExit("nothing to split: pass --code-shards and/or --ptbxl-root")

    path = write_split(args.out, code=code_roles, ptbxl=ptbxl_record_roles, notes=summaries)
    print(json.dumps(summaries, indent=2, default=str))
    print(f"\nsplit -> {path}")
    print("AC-3: no patient appears in more than one role.")
    return 0


def cmd_ecg_verify(args: argparse.Namespace) -> int:
    """Is a shard set complete and usable? The check to run on both sides of a Drive copy."""
    import json

    from hearttwin.ecg.shards import verify

    report = verify(args.shards, deep=args.deep)
    print(json.dumps(report, indent=2))
    if report.get("ok"):
        print(
            f"\nOK: {report['shards']} shard(s), {report['bytes'] / 1e9:.2f} GB, "
            f"{report.get('n_records_index', 0):,} records, every file the exact expected size."
        )
        return 0
    print(f"\n{len(report['problems'])} problem(s) with {args.shards}:")
    for problem in report["problems"]:
        print(f"  - {problem}")
    print("\nA short file is an interrupted copy: copy it again. Do not train on this set.")
    return 1


def cmd_ecg_train(args: argparse.Namespace) -> int:
    from hearttwin.ecg.train import train_from_config

    summary = train_from_config(
        config_path=Path(args.config),
        shards=args.shards,
        val_shards=args.val_shards,
        resume=args.resume,
        device=args.device,
        overrides=dict(args.set or []),
        checkpoint_dir=args.checkpoint_dir,
        split_path=args.split,
        smoke=args.smoke,
    )
    print()
    for key, value in summary.items():
        print(f"{key}: {value}")
    return 0


def cmd_ecg_eval(args: argparse.Namespace) -> int:
    """S12-13 to S12-16. Opening the test fold needs --confirm-test-access."""

    from hearttwin.ecg.eval import (
        auc_table,
        calibration,
        choose_threshold,
        markdown_table,
        operating_point,
        paired_difference,
        parse_thresholds,
        score_checkpoint,
        write_report,
    )

    if args.split == "test" and not args.confirm_test_access:
        raise SystemExit(
            "Refusing to read the PTB-XL test fold without --confirm-test-access.\n"
            "AC-4 allows it to be opened once, and the Test-Set Access Log has to record it. "
            "Pick the operating point on --split val first."
        )

    models: dict[str, str] = dict(args.model or [])
    if not models:
        raise SystemExit("pass at least one --model name=path/to/last.pt")

    predictions = {
        name: score_checkpoint(
            checkpoint=path,
            shards=args.shards,
            role=args.split,
            split_path=args.split_file,
            device=args.device,
            name=name,
        )
        for name, path in models.items()
    }

    labels = next(iter(predictions.values())).labels
    tables = [auc_table(p, n_bootstrap=args.bootstrap) for p in predictions.values()]
    payload: dict[str, object] = {
        "split": args.split,
        "shards": str(args.shards),
        "bootstrap": args.bootstrap,
        "models": {name: {"checkpoint": p.checkpoint, "run_id": p.run_id} for name, p in predictions.items()},
        "auc": tables,
    }

    print(markdown_table(tables, labels))

    # Each model needs ITS OWN threshold. The models' probability scales differ -- on fold 9 the
    # Youden points were 0.404, 0.299 and 0.137 -- so one number applied to all three would
    # compare them at three different places on their ROC curves (2026-12-11).
    thresholds, shared = parse_thresholds(args.threshold)

    mi = args.label
    if mi in labels:
        missing = [n for n in predictions if n not in thresholds] if thresholds else list(predictions)
        if args.split == "test" and shared is None and missing:
            raise SystemExit(
                f"No validation-chosen threshold for {missing} and --split test.\n"
                "Choosing an operating point on the test fold is a second fit to it. Run "
                "--split val first and pass one per model:\n"
                "  --threshold control=0.404 --threshold pretrained_78k=0.299 ...\n"
                "(--threshold 0.5 alone applies one value to every model, if that is really wanted.)"
            )
        for name, p in predictions.items():
            scores, truth = p.column(mi)
            if name in thresholds:
                threshold, source = thresholds[name], "given"
            elif shared is not None:
                threshold, source = shared, "given (shared)"
            else:
                threshold, source = choose_threshold(scores, truth), f"chosen on this {args.split} split"
            entry = operating_point(p, mi, threshold, args.bootstrap)
            entry["threshold_source"] = source
            payload.setdefault("operating_point", {})[name] = entry
            payload.setdefault("calibration", {})[name] = calibration(p, mi)
        for name, entry in payload["operating_point"].items():
            print(
                f"\n{name} {mi} @ {entry['threshold']:.3f} ({entry['threshold_source']}): "
                f"sensitivity {entry['sensitivity']:.3f} {entry['sensitivity_ci']}, "
                f"specificity {entry['specificity']:.3f} {entry['specificity_ci']}"
            )

    # C09's result is every pretrained arm against the one control, each with a paired CI.
    if "control" in predictions:
        for name, prediction in predictions.items():
            if name == "control":
                continue
            difference = paired_difference(
                predictions["control"], prediction, n_bootstrap=args.bootstrap
            )
            payload.setdefault("difference", {})[name] = difference
            print(f"\nC09's result -- {name} minus control:")
            for label in labels:
                entry = difference[label]
                if entry.get("delta_auc") is None:
                    print(f"  {label}: {entry['favours']}")
                    continue
                lo, hi = entry["ci"]
                favours = entry["favours"].replace("pretrained", name)
                print(f"  {label}: {entry['delta_auc']:+.4f} [95% CI {lo:+.4f}, {hi:+.4f}] -> favours {favours}")

    out = Path(args.out or DEFAULT_TABLES / f"m12_ecg_{args.split}.json")
    write_report(out, payload)
    print(f"\nreport -> {out}")
    if args.split == "test":
        print("Now add one line per model to the vault's Test-Set Access Log (S12-17, AC-4).")
    return 0


def cmd_ecg_reselect(args: argparse.Namespace) -> int:
    """C10: apply the early-stopping rule to a finished run and record its model checkpoint."""
    from hearttwin.ecg.handoff import reselect

    for run in args.run:
        summary = reselect(run, patience=args.patience, min_delta=args.min_delta)
        print(
            f"{Path(run).name:10s} selected epoch {summary['selected_epoch']:>3} "
            f"(val macro AUC {summary['val_auc_macro_selected']:.4f}), "
            f"would have stopped at {summary['would_have_stopped_at_epoch']}, "
            f"model = {summary['model_file']}"
        )
    print("\nRecorded in each summary.json. `hearttwin ecg eval --model <name> <run folder>` now "
          "picks the right checkpoint by itself.")
    return 0


def cmd_ecg_import_run(args: argparse.Namespace) -> int:
    """Bring a Colab run's checkpoints and history into the local repo and MLflow."""
    from hearttwin.ecg.handoff import import_run

    result = import_run(source=args.source, kind=args.kind, destination=args.out, log_mlflow=not args.no_mlflow)
    for key, value in result.items():
        print(f"{key}: {value}")
    return 0


# --------------------------------------------------------------- regional ----


def cmd_regional(args: argparse.Namespace) -> int:
    """M5: regional wall thickness, AHA 16 segments, NOR reference, M6 features, figures."""
    import json

    import numpy as np
    import pandas as pd

    from hearttwin.io.acdc import TEST_IDS, TRAIN_IDS
    from hearttwin.io.cache import CACHE_DIR, cache_path, load_cached_or_fresh, read_cache
    from hearttwin.regional.aha import AHA_SEGMENT_NAMES
    from hearttwin.regional.features import M6_FEATURE_KEYS, analyze_masks, analyze_patient
    from hearttwin.regional.sources import SourceError, masks_for_source, parse_source, source_dirname
    from hearttwin.regional.zscore import fit_normal_reference

    try:
        source_kind, run_group = parse_source(args.source)
    except SourceError as exc:
        raise SystemExit(str(exc)) from exc

    if args.split == "test" and not args.confirm_test_access:
        raise SystemExit(
            "Refusing to read the 50 test patients without --confirm-test-access.\n"
            "Every test-set touch must be recorded in the vault's Test-Set Access Log "
            "(Protocol invariant 5). Pass the flag only when that entry is going to be written."
        )

    data_root_str = args.data_root or os.environ.get("HEARTTWIN_DATA")
    data_root = Path(data_root_str) if data_root_str else None
    cache_dir = Path(args.cache_root) if args.cache_root else CACHE_DIR

    ids = TRAIN_IDS if args.split == "train" else TEST_IDS
    pids = [f"patient{n:03d}" for n in ids]
    if args.limit:
        pids = pids[: args.limit]

    results = []
    patients_by_pid = {}
    failures: list[tuple[str, str]] = []
    for pid in pids:
        try:
            if cache_path(pid, cache_dir).exists():
                patient = read_cache(pid, cache_dir)
            elif data_root is not None:
                patient = load_cached_or_fresh(pid, data_root, cache_dir=cache_dir)
            else:
                patient = load_cached_or_fresh(pid, resolve_data_root(None), cache_dir=cache_dir)
            if source_kind == "expert":
                res = analyze_patient(patient, source=args.source)
            else:
                mask_ed, mask_es = masks_for_source(
                    patient,
                    args.source,
                    pred_root=Path(args.pred_root) if args.pred_root else None,
                )
                res = analyze_masks(
                    mask_ed,
                    mask_es,
                    patient.spacing,
                    pid=patient.pid,
                    group=patient.group,
                    source=args.source,
                    affine=patient.affine,
                )
            results.append(res)
            patients_by_pid[pid] = patient
        except Exception as exc:
            failures.append((pid, f"{type(exc).__name__}: {exc}"))
            print(f"  ! {pid}: {type(exc).__name__}: {exc}", file=sys.stderr)

    # ':' is illegal in a Windows path, so 'model:r1' lands in 'model_r1'.
    out_dir = Path(args.out_dir or (REPO / "outputs" / "regional" / source_dirname(args.source)))
    per_patient_dir = out_dir / "per_patient"
    per_patient_dir.mkdir(parents=True, exist_ok=True)

    nor_ref = None
    if args.split == "train" and any(r.group == "NOR" for r in results):
        nor_ref = fit_normal_reference(
            {r.pid: r.segments_ed for r in results},
            {r.pid: r.thickening_pct for r in results},
            [r.pid for r in results],
            groups={r.pid: (r.group or "") for r in results},
            group="NOR",
        )
        ref_path = out_dir / "normal_reference.json"
        ref_path.write_text(json.dumps(nor_ref.to_dict(), indent=2), encoding="utf-8")
        print(f"ACDC-normal reference (n = {len(nor_ref.patient_ids)}) -> {ref_path}")

    commit = git_commit_short()
    run_id = f"m5_{args.source}_{args.split}_{commit}"

    seg_rows: list[dict[str, object]] = []
    feat_rows: list[dict[str, object]] = []
    for res in results:
        (per_patient_dir / f"{res.pid}.json").write_text(
            json.dumps(res.to_dict(reference=nor_ref), indent=2),
            encoding="utf-8",
        )
        feat_row: dict[str, object] = {
            "pid": res.pid,
            "group": res.group,
            "source": res.source,
            "run_id": run_id,
            "commit": commit,
        }
        for key in M6_FEATURE_KEYS:
            feat_row[key] = res.features[key]
        feat_row["lv_ef_pct"] = res.lv_ef_pct
        # Spacing travels with the features: nearest-distance thickness carries a
        # sub-pixel bias, so M6 must be able to test resolution as a confounder.
        dz_mm, dy_mm, dx_mm = res.thickness_ed.spacing
        feat_row["spacing_dz_mm"] = dz_mm
        feat_row["spacing_dy_mm"] = dy_mm
        feat_row["spacing_dx_mm"] = dx_mm
        feat_row["slice_order_source"] = res.thickness_ed.slice_order_source
        feat_row["slice_order_reversed"] = res.thickness_ed.slice_order_reversed
        feat_row["n_valid_ed"] = len(res.thickness_ed.slices)
        feat_row["n_excluded_ed"] = len(res.thickness_ed.excluded)
        feat_row["n_valid_es"] = len(res.thickness_es.slices)
        feat_row["n_excluded_es"] = len(res.thickness_es.excluded)
        feat_rows.append(feat_row)

        for seg in range(1, 17):
            s_ed = res.segments_ed[seg]
            s_es = res.segments_es[seg]
            th = res.thickening_pct[seg]
            # thickening_pct is a property of the ED/ES pair, not of one phase:
            # written on the ED row only, so a groupby().mean() cannot double-count it.
            for phase, st, th_val in (("ED", s_ed, th), ("ES", s_es, None)):
                seg_rows.append(
                    {
                        "patient": res.pid,
                        "group": res.group,
                        "source": res.source,
                        "segment": seg,
                        "segment_name": AHA_SEGMENT_NAMES[seg],
                        "phase": phase,
                        "thickness_mm": st.mean_mm,
                        "thickness_std_mm": st.std_mm,
                        "thickening_pct": th_val,
                        "n_points": st.n_points,
                        "n_slices": st.n_slices,
                    }
                )

    seg_df = pd.DataFrame(seg_rows)
    feat_df = pd.DataFrame(feat_rows)
    seg_path = out_dir / "segments.csv"
    feat_path = out_dir / "features.csv"
    seg_df.to_csv(seg_path, index=False)
    feat_df.to_csv(feat_path, index=False)
    print(f"{len(results)} patients -> {per_patient_dir}")
    print(f"segments -> {seg_path}")
    print(f"features -> {feat_path}")

    if failures:
        print(f"{len(failures)} patient(s) failed; see stderr.")

    # Stage 3 verification summary
    if not feat_df.empty and "group" in feat_df.columns:
        print("\nClass-wise summary (median [min..max]):")
        for grp in ("NOR", "HCM", "DCM", "MINF", "RV"):
            sub = feat_df[feat_df["group"] == grp]
            if sub.empty:
                continue
            print(
                f"  {grp:4s} (n={len(sub):2d}): "
                f"wt_ed_max={sub['wt_ed_max'].median():.2f} "
                f"[{sub['wt_ed_max'].min():.1f}..{sub['wt_ed_max'].max():.1f}] mm, "
                f"wt_ed_mean={sub['wt_ed_mean'].median():.2f} mm, "
                f"thickening_mean={sub['thickening_mean'].median():.1f}%, "
                f"thickening_std={sub['thickening_std'].median():.1f}%, "
                f"thickening_min={sub['thickening_min'].median():.1f}%"
            )
        nor_res = [r for r in results if r.group == "NOR"]
        if nor_ref is not None and nor_res:
            from hearttwin.regional.zscore import flags as _flags

            per_patient_codes = {
                r.pid: {f.code for f in _flags(r.segments_ed, r.thickening_pct, nor_ref, ef_pct=r.lv_ef_pct)}
                for r in results
            }
            nor_pids = [r.pid for r in nor_res]
            print(
                f"\nFlag calibration on the reference cohort (M5-Q04), thresholds fitted on "
                f"{len(nor_ref.patient_ids)} NOR training patients:"
            )
            print(
                f"  THIN_WALL gate = mu - 2 sigma of mean ED thickness = "
                f"{nor_ref.thin_wall_gate_mm:.2f} mm (NOR mean {nor_ref.mean_ed_mm:.2f} "
                f"+- {nor_ref.mean_ed_std_mm:.2f} mm)"
            )
            for code in ("HYPERTROPHY", "LOW_THICKENING", "THIN_WALL", "LOW_EF"):
                false_pos = sum(1 for pid in nor_pids if code in per_patient_codes[pid])
                by_group = {
                    grp: sum(
                        1
                        for r in results
                        if r.group == grp and code in per_patient_codes[r.pid]
                    )
                    for grp in ("NOR", "HCM", "DCM", "MINF", "RV")
                }
                hits = " ".join(f"{g}={n}" for g, n in by_group.items())
                print(f"  {code:15s} NOR false positives {false_pos}/{len(nor_pids)}   patients flagged: {hits}")

        tot_ed = int(feat_df["n_valid_ed"].sum()) + int(feat_df["n_excluded_ed"].sum())
        exc_ed = int(feat_df["n_excluded_ed"].sum())
        tot_es = int(feat_df["n_valid_es"].sum()) + int(feat_df["n_excluded_es"].sum())
        exc_es = int(feat_df["n_excluded_es"].sum())
        print(f"\nExcluded slices: ED {exc_ed}/{tot_ed} ({100*exc_ed/max(1,tot_ed):.1f}%), "
              f"ES {exc_es}/{tot_es} ({100*exc_es/max(1,tot_es):.1f}%)")

    if args.figures and results:
        from hearttwin.regional.figures import (
            plot_ac2_boxplot,
            plot_bullseye,
            plot_orientation_check,
            plot_regional_claims,
        )

        fig_dir = out_dir / "figures"
        fig_dir.mkdir(parents=True, exist_ok=True)

        # Orientation checks on 3 patients (S5-04): explicit list or 1 each from NOR, MINF, HCM.
        if args.orientation_pids:
            ori_pids = [p.strip() for p in args.orientation_pids.split(",") if p.strip()]
        else:
            ori_pids = []
            for target_grp in ("NOR", "MINF", "HCM"):
                match = next((r.pid for r in results if r.group == target_grp), None)
                if match:
                    ori_pids.append(match)
            if len(ori_pids) < 3:
                for r in results:
                    if r.pid not in ori_pids:
                        ori_pids.append(r.pid)
                    if len(ori_pids) == 3:
                        break

        res_by_pid = {r.pid: r for r in results}
        for pid in ori_pids:
            if pid in res_by_pid and pid in patients_by_pid:
                p_out = plot_orientation_check(
                    patients_by_pid[pid],
                    res_by_pid[pid],
                    fig_dir / f"orientation_{pid}.png",
                )
                print(f"figure -> {p_out}")

        # Class-mean bull's-eye plots
        for grp in ("NOR", "HCM", "DCM", "MINF", "RV"):
            grp_res = [r for r in results if r.group == grp]
            if not grp_res:
                continue
            ed_mean = {
                seg: float(np.nanmean([r.segments_ed[seg].mean_mm for r in grp_res]))
                for seg in range(1, 17)
            }
            th_mean = {
                seg: float(np.nanmean([r.thickening_pct[seg] for r in grp_res]))
                for seg in range(1, 17)
            }
            b_out = plot_bullseye(
                ed_mean,
                th_mean,
                title=f"AHA 16-Segment Mean — {grp}",
                out_path=fig_dir / f"bullseye_{grp}.png",
                n_patients=len(grp_res),
            )
            print(f"figure -> {b_out}")

        if not feat_df.empty and "HCM" in set(feat_df["group"].dropna()) and "NOR" in set(feat_df["group"].dropna()):
            ac2_stats = plot_ac2_boxplot(feat_df, fig_dir / "boxplot_ac2.png")
            print(
                f"AC-2 (HCM > NOR wt_ed_max): MWU p={ac2_stats['p_value']:.3e}, "
                f"overlap HCM<=NOR_max: {ac2_stats['overlap_hcm_below_nor_max']}, "
                f"NOR>=HCM_min: {ac2_stats['overlap_nor_above_hcm_min']}"
            )
            claims = plot_regional_claims(feat_df, fig_dir / "boxplot_regional_claims.png")
            for col, info in claims.items():
                print(
                    f"  claim {col}: median_a={info.get('median_a', float('nan')):.2f} vs "
                    f"median_b={info.get('median_b', float('nan')):.2f}, MWU p={info['p_value']:.3e}"
                )

    return 0 if not failures else 1


# ----------------------------------------------------------------- parser ----


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="hearttwin", description="Heart twin toolkit.")
    parser.add_argument("--version", action="version", version=version_string())
    sub = parser.add_subparsers(dest="command")

    # ---- metrics (M1)
    m = sub.add_parser("metrics", help="clinical table from expert or model masks (M1)")
    m.add_argument("--source", default="expert", help="'expert' (M1) or 'model:<run_id>' (M2-T3, not yet)")
    m.add_argument("--split", default="train", choices=["train", "test"])
    m.add_argument("--data-root", default=None, help="defaults to $HEARTTWIN_DATA")
    m.add_argument("--out-dir", default=None, help=f"default {DEFAULT_TABLES}")
    m.add_argument("--figures", action="store_true", help="also write the class-wise and Bland-Altman figures")
    m.add_argument("--figures-dir", default=None, help=f"default {DEFAULT_FIGURES}")
    m.add_argument("--bundle-dir", default=None, help="also write one function-report JSON per patient")
    m.add_argument("--sex", default=None, help="'male' or 'female'; ACDC has no sex field, so normally omitted")
    m.add_argument("--limit", type=int, default=None, help="only the first N patients (for a smoke run)")
    m.add_argument(
        "--confirm-test-access",
        action="store_true",
        help="required for --split test; the touch must be logged in the vault's Test-Set Access Log",
    )
    m.set_defaults(func=cmd_metrics)

    # ---- seg (M2)
    s = sub.add_parser("seg", help="segmentation AI (M2)")
    seg_sub = s.add_subparsers(dest="seg_command")

    st = seg_sub.add_parser("stats", help="slice counts for a fold (M2-T1 AC-2)")
    st.add_argument("--fold", type=int, default=0)
    st.add_argument("--data-root", default=None)
    st.add_argument("--target-spacing", type=float, default=1.5)
    st.set_defaults(func=cmd_seg_stats)

    cc = seg_sub.add_parser(
        "check-cache", help="is every patient of a fold already prepared? (preflight for Colab)"
    )
    cc.add_argument("--fold", type=int, default=0)
    cc.add_argument("--target-spacing", type=float, default=1.5)
    cc.add_argument("--cache-root", default=None)
    cc.set_defaults(func=cmd_seg_check_cache)

    pv = seg_sub.add_parser("preview", help="augmentation preview grid (M2-T1 S2-06)")
    pv.add_argument("--fold", type=int, default=0)
    pv.add_argument("--data-root", default=None)
    pv.add_argument("--out", default=None)
    pv.add_argument("--n", type=int, default=16)
    pv.add_argument("--seed", type=int, default=0)
    pv.set_defaults(func=cmd_seg_preview)

    tr = seg_sub.add_parser("train", help="train the 2D U-Net (M2-T2)")
    tr.add_argument("--config", required=True)
    tr.add_argument("--fold", type=int, default=0)
    tr.add_argument("--data-root", default=None)
    tr.add_argument("--device", default=None, help="cuda, cpu; default: cuda when available")
    tr.add_argument(
        "--overfit",
        type=int,
        default=0,
        metavar="N",
        help="S2-15 overfit check: N patients, no augmentation, training Dice must exceed 0.95",
    )
    tr.add_argument(
        "--iters",
        type=int,
        default=None,
        help="overfit iterations; shorthand for --set overfit_iterations (only with --overfit)",
    )
    tr.add_argument("--resume", default=None, help="checkpoint to resume from")
    tr.add_argument(
        "--checkpoint-dir",
        default=None,
        help="where to write checkpoints; point this at Drive on Colab so a disconnect costs one epoch",
    )
    tr.add_argument(
        "--cache-root",
        default=None,
        help="prepared-cache root; defaults to outputs/cache next to the package",
    )
    tr.add_argument(
        "--set",
        nargs=2,
        action="append",
        metavar=("KEY", "VALUE"),
        help="override one config value, e.g. --set epochs 5",
    )
    tr.set_defaults(func=cmd_seg_train)

    inf = seg_sub.add_parser("infer", help="predict one patient's masks (M2-T2 S2-14)")
    inf.add_argument("--pid", required=True)
    inf.add_argument("--checkpoint", required=True)
    inf.add_argument("--data-root", default=None)
    inf.add_argument("--out-dir", default=None)
    inf.add_argument("--device", default=None)
    inf.add_argument("--save-probabilities", action="store_true")
    inf.set_defaults(func=cmd_seg_infer)

    oof = seg_sub.add_parser(
        "oof", help="out-of-fold masks for the 100 training patients (M2-T3 S2-18/S2-19)"
    )
    oof.add_argument(
        "--checkpoint-dir",
        default=None,
        help="folder holding fold0/last.pt .. fold4/last.pt (e.g. your Drive folder)",
    )
    oof.add_argument(
        "--checkpoint",
        action="append",
        metavar="FOLD=PATH",
        help="checkpoint for one fold; repeat per fold instead of --checkpoint-dir",
    )
    oof.add_argument("--pattern", default="fold{fold}/last.pt", help="layout under --checkpoint-dir")
    oof.add_argument("--run-group", required=True, help="output folder name under outputs/pred/")
    oof.add_argument("--out-root", default=None, help="default outputs/pred")
    oof.add_argument("--cache-root", default=None, help="default outputs/cache")
    oof.add_argument("--data-root", default=None, help="raw ACDC, only if a patient is not cached")
    oof.add_argument("--device", default=None)
    oof.add_argument("--pids", default=None, help="comma-separated subset (smoke run)")
    oof.add_argument("--no-score", action="store_true", help="skip Dice against the expert masks")
    oof.set_defaults(func=cmd_seg_oof)


    # ---- ecg (M12)
    e = sub.add_parser("ecg", help="ECG diagnosis AI (M12) - the headline claim, C09")
    ecg_sub = e.add_subparsers(dest="ecg_command")

    pr = ecg_sub.add_parser("probe", help="report a CODE part's real HDF5 keys and padding (S12-04)")
    pr.add_argument("--part", required=True, help="one exams_partN.hdf5")
    pr.add_argument("--n", type=int, default=64, help="how many exams to measure padding on")
    pr.set_defaults(func=cmd_ecg_probe)

    sh = ecg_sub.add_parser("shard", help="convert a raw dataset into training shards (S12-05)")
    sh.add_argument("--source", required=True, choices=["code15", "ptbxl"])
    sh.add_argument("--out", required=True, help="shard directory; re-running appends and skips finished parts")
    sh.add_argument("--parts-dir", default=None, help="CODE: folder of exams_part*.hdf5")
    sh.add_argument("--glob", default="exams_part*.hdf5", help="CODE: which parts in --parts-dir")
    sh.add_argument("--part", action="append", default=[], help="CODE: one part path; repeatable")
    sh.add_argument("--exams-csv", default=None, help="CODE: exams.csv with patient_id and the six labels")
    sh.add_argument("--ptbxl-root", default=None, help="PTB-XL: folder holding ptbxl_database.csv")
    sh.add_argument("--batch", type=int, default=256, help="rows read from HDF5 at a time")
    sh.add_argument("--limit", type=int, default=0, help="stop after N records per unit (a dry run)")
    sh.set_defaults(func=cmd_ecg_shard)

    sp = ecg_sub.add_parser("split", help="freeze the patient-level split and assert no leakage (S12-06, AC-3)")
    sp.add_argument("--code-shards", default=None)
    sp.add_argument("--ptbxl-shards", default=None)
    sp.add_argument("--ptbxl-root", default=None)
    sp.add_argument("--val-fraction", type=float, default=0.02, help="CODE validation share, by patient")
    sp.add_argument("--out", default=None, help="default splits/ecg_v1.json")
    sp.set_defaults(func=cmd_ecg_split)

    vf = ecg_sub.add_parser("verify", help="is a shard set complete and undamaged? run it on both sides of a copy")
    vf.add_argument("--shards", required=True)
    vf.add_argument("--deep", action="store_true", help="also read one record from every shard")
    vf.set_defaults(func=cmd_ecg_verify)

    et = ecg_sub.add_parser("train", help="pretrain, control or fine-tune (S12-08 to S12-12)")
    et.add_argument("--config", required=True)
    et.add_argument("--shards", required=True)
    et.add_argument("--val-shards", default=None, help="only when validation lives in another shard set")
    et.add_argument("--split", default=None, help="splits/ecg_v1.json; without it the index's role column is used")
    et.add_argument("--checkpoint-dir", default=None, help="point this at Drive on Colab")
    et.add_argument("--resume", default=None, help="a checkpoint path, or 'auto' to pick up <dir>/<kind>/last.pt")
    et.add_argument("--device", default=None)
    et.add_argument("--smoke", type=int, default=0, help="N records, 2 epochs: the CPU gate before Colab")
    et.add_argument(
        "--set", action="append", nargs=2, metavar=("KEY", "VALUE"), default=[], help="override a config value"
    )
    et.set_defaults(func=cmd_ecg_train)

    ee = ecg_sub.add_parser("eval", help="AUC with bootstrap CIs, MI operating point, calibration (S12-13+)")
    ee.add_argument("--shards", required=True, help="the PTB-XL shard set")
    ee.add_argument(
        "--model", action="append", nargs=2, metavar=("NAME", "CHECKPOINT"), default=[],
        help=("repeatable; name one of them 'control' and every other arm is compared against it. "
              "A run FOLDER resolves to the checkpoint its summary records as the model."),
    )
    ee.add_argument("--split", default="val", choices=["train", "val", "test"])
    ee.add_argument("--split-file", default=None, help="splits/ecg_v1.json")
    ee.add_argument("--label", default="MI", help="which label gets the operating point and calibration")
    ee.add_argument(
        "--threshold", action="append", default=[], metavar="[NAME=]VALUE",
        help=("repeatable. NAME=VALUE gives one model its own operating point, chosen on "
              "validation; a bare VALUE applies to all. Required per model for --split test."),
    )
    ee.add_argument("--bootstrap", type=int, default=2000)
    ee.add_argument("--device", default=None)
    ee.add_argument("--out", default=None)
    ee.add_argument(
        "--confirm-test-access", action="store_true",
        help="required for --split test; the Test-Set Access Log has to record it (AC-4)",
    )
    ee.set_defaults(func=cmd_ecg_eval)

    rs = ecg_sub.add_parser("reselect", help="C10: apply the early-stopping rule to finished runs and record the model")
    rs.add_argument("--run", action="append", required=True, metavar="FOLDER",
                    help="an imported run folder; repeatable")
    rs.add_argument("--patience", type=int, default=8)
    rs.add_argument("--min-delta", type=float, default=5e-4, dest="min_delta")
    rs.set_defaults(func=cmd_ecg_reselect)

    ir = ecg_sub.add_parser("import-run", help="pull a finished Colab run into the local repo and MLflow")
    ir.add_argument("--source", required=True, help="the run folder copied down from Drive")
    ir.add_argument("--kind", default=None, help="pretrain, control or finetune; read from the checkpoint if absent")
    ir.add_argument("--out", default=None, help="default outputs/ecg/<kind>")
    ir.add_argument("--no-mlflow", action="store_true")
    ir.set_defaults(func=cmd_ecg_import_run)

    # ---- regional (M5)
    reg = sub.add_parser("regional", help="regional wall thickness, AHA 16 segments, and M6 features (M5)")
    reg.add_argument(
        "--source",
        default="expert",
        help="'expert', 'oof:<run_group>' or 'model:<run_id>' (a folder under outputs/pred/)",
    )
    reg.add_argument("--pred-root", default=None, help="default outputs/pred")
    reg.add_argument("--split", default="train", choices=["train", "test"])
    reg.add_argument("--data-root", default=None, help="defaults to $HEARTTWIN_DATA (optional when cache is present)")
    reg.add_argument("--cache-root", default=None, help="defaults to outputs/cache")
    reg.add_argument("--out-dir", default=None, help="default outputs/regional/<source>")
    reg.add_argument("--figures", action="store_true", help="write orientation, bull's-eye, and claim boxplots")
    reg.add_argument("--orientation-pids", default=None, help="comma-separated pids for S5-04 orientation plots")
    reg.add_argument("--limit", type=int, default=None, help="only the first N patients (smoke run)")
    reg.add_argument(
        "--confirm-test-access",
        action="store_true",
        help="required for --split test; the touch must be logged in the vault's Test-Set Access Log",
    )
    reg.set_defaults(func=cmd_regional)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)  # --version prints and exits here
    func = getattr(args, "func", None)
    if func is None:
        parser.print_help()
        return 0
    return int(func(args))


if __name__ == "__main__":
    sys.exit(main())
