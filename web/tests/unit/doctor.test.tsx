// @vitest-environment jsdom
// The doctor drawer's reading and wording, on made-up values only.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ASSUMPTIONS } from "../../src/sim/assumptions";
import { loadBundle, loadCine } from "../../src/ui/doctor/files";
import Method, { healthyErrors } from "../../src/ui/doctor/Method";
import WallMap, { readout } from "../../src/ui/doctor/WallMap";
import { percent, place, reason } from "../../src/ui/doctor/words";

const wall = Array.from({ length: 16 }, (_, i) => ({ id: i + 1, name: "mid anterior", mm: 8, thickening: 30 }));
wall[6] = { id: 7, name: "mid anterior", mm: 7.219, thickening: -12.4 };

const bundle = () => ({
  patient: { pid: "patient001", split: "train", true_group: "DCM", holdout_fold: 4, n_frames: 3 },
  temporal: { qc_flags: [] },
  modes: {
    model: {
      provenance: "model:oof_baseline_5fold",
      diagnosis: { model_name: "logreg", probabilities: { DCM: 0.6, MINF: 0.4 }, top_class: "DCM", low_confidence: false, evaluation_mode: "out-of-fold" },
    },
  },
});

const serve = (body: unknown, status = 200) => {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("words", () => {
  it("rounds chances without claiming certainty", () => {
    expect([percent(0.6666), percent(0.999), percent(0.0002), percent(0), percent(1)]).toEqual(["67%", ">99%", "<1%", "0%", "100%"]);
  });
  it("says where an area is and what a negative thickening means", () => {
    expect(place("basal anteroseptal")).toBe("top, front, between the chambers");
    expect(reason({ feature: "thickening_min", label: "x", value: -9.04 })).toBe("Wall area that thickens least: gets 9% thinner instead");
  });
});

describe("result file", () => {
  it("copies the AI answer as saved", async () => {
    serve(bundle());
    const result = await loadBundle("patient001", new AbortController().signal);
    expect(result).toMatchObject({ top: "DCM", probabilities: { DCM: 0.6, MINF: 0.4 }, doctors: "DCM", fold: 4, unseen: true });
  });
  it("claims an unseen patient only when the file says so", async () => {
    const b = bundle();
    b.modes.model.diagnosis.evaluation_mode = "trained-model-on-expert-features";
    serve(b);
    expect((await loadBundle("patient001", new AbortController().signal)).unseen).toBe(false);
  });
  it("refuses a half-written file in words", async () => {
    const b = bundle();
    (b.modes.model.diagnosis.probabilities as Record<string, unknown>).DCM = null;
    serve(b);
    await expect(loadBundle("patient001", new AbortController().signal)).rejects.toThrow(/result file could not be used/);
  });
  it("never asks for a held-out patient", async () => {
    const fetch = serve(bundle());
    for (const id of ["patient101", "patient150", "../patient001"]) {
      await expect(loadBundle(id, new AbortController().signal)).rejects.toThrow(/not a patient/);
      await expect(loadCine(id, 3, new AbortController().signal)).rejects.toThrow(/not a patient/);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it("refuses outlines that do not match the scan", async () => {
    serve({ pid: "patient001", slice: 3, fold: 4, frames: [{ RV: [], MYO: [], LV: [] }] });
    await expect(loadCine("patient001", 3, new AbortController().signal)).rejects.toThrow(/outline/);
  });
});

describe("wall map", () => {
  const card = { wall, flags: { LOW_THICKENING: [7] } };
  const props = { card, attackAreas: [1, 7], attacked: false };

  it("reports the touched area and reads it out", () => {
    const pick = vi.fn();
    render(<WallMap {...props} onPickArea={pick} />);
    fireEvent.click(screen.getByRole("button", { name: /^Area 7 / }));
    expect(pick).toHaveBeenLastCalledWith(7);
    expect(screen.getByTestId("wall-text").textContent).toContain("7.2 mm thick, gets 12% thinner in a beat");
  });
  it("answers to the keyboard", () => {
    const pick = vi.fn();
    render(<WallMap {...props} onPickArea={pick} />);
    fireEvent.keyDown(screen.getByRole("button", { name: /^Area 3 / }), { key: "Enter" });
    expect(pick).toHaveBeenLastCalledWith(3);
  });
  it("in an attack says the fed areas get no blood", () => {
    expect(readout(card, 7, [1, 7])).toContain("now gets no blood");
    expect(readout(card, 7, [])).toContain("weaker than in healthy hearts");
  });
});

describe("healthy errors", () => {
  it("reads what is there and nothing else", () => {
    const signal = { people: 40, mean_abs_error: 7.25, averaged_curve_error: 9, beats_averaged_curve: true, by_group: {} };
    expect(healthyErrors({ errors: { validation: { bpm: signal, breaths_min: signal }, test: null } })).toMatchObject({ test: null });
    expect(healthyErrors({ errors: { validation: { bpm: {} } } }).validation).toBeNull();
    expect(healthyErrors({})).toEqual({ validation: null, test: null });
  });
});

describe("method", () => {
  const signal = (beats: boolean) => ({ people: 40, mean_abs_error: 7, averaged_curve_error: 9, beats_averaged_curve: beats, by_group: {} });
  const note = "45 s: assumed, not learned (made-up wording for this test).";
  const healthy = {
    version: 1 as const,
    model: "made-up",
    peak_spread_bpm: 10,
    assumed: ["rise_s"],
    meaning: { rise_s: note },
    errors: { validation: { bpm: signal(true), breaths_min: signal(false) }, test: { bpm: signal(true), breaths_min: signal(true) } },
  };
  const peak = { centre: 170, spread: 10, low: 160, high: 180, source: "Tanaka 2001" as const, spreadSource: "published" as const };
  const show = () => render(<Method exercise={null} peak={peak} healthy={healthy} healthyProblem="" />);

  it("says the rise time is assumed and shows the file's note as given", () => {
    show();
    expect(screen.getByText(note)).toBeTruthy();
    expect(screen.getByTestId("method").textContent).toContain("The healthy line's rise time is assumed, not measured.");
    expect(screen.getByTestId("method").textContent).toContain("The patient's 45 s rise time is assumed, not measured.");
  });
  it("says where breathing is no better than the average, even if another group disagrees", () => {
    show();
    expect(screen.getByTestId("method").textContent).toContain(
      "Breathing, on the people used to choose the model: no better than the simple averaged curve",
    );
  });
  it("without an exercise table gives no exercise value for the patient", () => {
    show();
    expect(screen.getByTestId("method").textContent).toContain("No exercise value is shown for this patient");
    expect(screen.queryByTestId("peak-compare")).toBeNull();
    expect(screen.getByTestId("method").textContent).not.toContain("160–180");
  });
});

describe("assumptions", () => {
  it("include the resting pressure", () => {
    expect(ASSUMPTIONS.map((a) => a.text).join(" ")).toContain("120/80");
  });
});
