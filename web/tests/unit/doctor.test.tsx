// @vitest-environment jsdom
// The doctor drawer's reading and wording, on made-up values only.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExerciseTable } from "../../src/data/types";
import { ASSUMPTIONS } from "../../src/sim/assumptions";
import AiResult from "../../src/ui/doctor/AiResult";
import Drawer from "../../src/ui/doctor/Drawer";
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
    expect([percent(0.6666), percent(0.999), percent(0.0002)]).toEqual(["67%", ">99%", "<1%"]);
    // A model's chance is never certain either way.
    expect([percent(0), percent(1), percent(0.995), percent(0.005)]).toEqual(["<1%", ">99%", ">99%", "1%"]);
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
    expect(healthyErrors({ errors: { validation: { bpm: {} } } }).validation).toBe("damaged");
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
  const show = () => render(<Method exercise={null} rhythm={false} peak={peak} healthy={healthy} healthyProblem="" />);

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

const signal = { people: 40, mean_abs_error: 7, averaged_curve_error: 9, beats_averaged_curve: true, by_group: {} };
const both = { bpm: signal, breaths_min: signal };
const method = (errors: unknown, more: { exercise?: ExerciseTable; rhythm?: boolean } = {}) => {
  const healthy = { version: 1 as const, model: "made-up", peak_spread_bpm: 10, errors };
  render(<Method exercise={more.exercise ?? null} rhythm={more.rhythm ?? false} peak={null} healthy={healthy} healthyProblem="" />);
  return screen.getByTestId("method").textContent!;
};
const withGroups = (by_group: unknown) => ({ validation: { bpm: { ...signal, by_group }, breaths_min: signal } });

describe("credits", () => {
  const table = { engine: "opencrs@0035238", rows: [{ bpm: 70 }], fit: {}, covers_o2_l_min: [0, 1] } as unknown as ExerciseTable;
  it("says the engines produced nothing shown when their files are absent", () => {
    const text = method(null);
    expect(text).toContain("Tried as the exercise engine; no value shown here comes from it.");
    expect(text).toContain("Tried for the chaotic rhythm; nothing shown here comes from it.");
    expect(text).not.toContain("Heart and lung simulation engine.");
    expect(text).not.toContain("Electrical simulation of the chaotic rhythm.");
    expect(text).toContain("OpenCRS");
  });
  it("credits them for what they made when the files exist", () => {
    const text = method(null, { exercise: table, rhythm: true });
    expect(text).toContain("Heart and lung simulation engine.");
    expect(text).toContain("Electrical simulation of the chaotic rhythm.");
    expect(text).not.toContain("Tried as the exercise engine");
    expect(text).not.toContain("Tried for the chaotic rhythm");
  });
});

describe("damaged fields", () => {
  const damaged = "The error figures in the healthy model's file are damaged, so none are shown.";
  it("a null list of groups", () => {
    expect(method(withGroups(null))).toContain(damaged);
  });
  it("a group without its number of people", () => {
    expect(method(withGroups({ female: { mean_abs_error: 8 } }))).toContain(damaged);
  });
  it("a group without its error", () => {
    expect(method(withGroups({ "over 45": { people: 12 } }))).toContain(damaged);
  });
  it("says so when the groups for women and over 45 are not there", () => {
    expect(method({ validation: both })).toContain("The figures for women and for people over 45 are not in the file.");
  });
  it("an incomplete unseen-people score is damaged, not 'not run yet'", () => {
    const text = method({ validation: both, test: { bpm: signal } });
    expect(text).toContain("The unseen-people score in the file is damaged and is not shown.");
    expect(text).not.toContain("not run yet");
  });
  it("an absent or null unseen-people score has not been run", () => {
    expect(method({ validation: both, test: null })).toContain("not run yet");
    cleanup();
    expect(method({ validation: both })).toContain("not run yet");
  });
  it("a wall area without a name", () => {
    const unnamed = [{ id: 7, mm: 7, thickening: 20 }] as unknown as typeof wall;
    expect(readout({ wall: unnamed, flags: {} }, 7, [])).toContain("Area 7 (place not recorded): 7.0 mm thick");
  });
  it("a heart attack without an AI answer", () => {
    const result = { top: "DCM", probabilities: { DCM: 1 }, lowConfidence: false, model: "logreg", doctors: "DCM", fold: 4, unseen: true, frames: 3 };
    render(<AiResult patientId="patient001" result={result} attackAi={{}} mode="attack" scores={null} />);
    expect(screen.getByTestId("ai-answer").textContent).toContain("The heart file holds no AI answer for this attack.");
  });
});

describe("drawer", () => {
  /** Serves a good result file and a half-written heart file; nothing else exists. */
  const files = () =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("patient001/bundle.json")
          ? new Response(JSON.stringify(bundle()))
          : url.endsWith("real_heart/patient001.json")
            ? new Response("{")
            : new Response("", { status: 404 }),
      ),
    );

  it("keeps the AI answer when only the heart file is unusable", async () => {
    files();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    render(<Drawer patientId="patient001" onPickArea={() => {}} onClose={() => {}} />);
    const answer = await screen.findByTestId("ai-answer");
    expect(answer.textContent).toContain("Weak, stretched heart");
    expect(answer.textContent).toContain("come from the heart file, so they are not shown");
    expect(screen.getByRole("dialog").textContent).toContain("The heart file for Patient 001 could not be used.");
  });
  it("clears the lit area when the patient changes", () => {
    files();
    const pick = vi.fn();
    const view = render(<Drawer patientId="patient001" onPickArea={pick} onClose={() => {}} />);
    pick.mockClear();
    view.rerender(<Drawer patientId="patient002" onPickArea={pick} onClose={() => {}} />);
    expect(pick).toHaveBeenCalledWith(0);
  });
  it("leaves an Escape that something else has used", () => {
    files();
    const close = vi.fn();
    render(<Drawer patientId="patient001" onPickArea={() => {}} onClose={close} />);
    const used = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    used.preventDefault();
    document.body.dispatchEvent(used);
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("wall map focus", () => {
  const card = { wall, flags: {} };
  const show = () => {
    const pick = vi.fn();
    render(
      <>
        <WallMap card={card} attackAreas={[]} attacked={false} onPickArea={pick} />
        <button type="button">elsewhere</button>
      </>,
    );
    return { pick, area: screen.getByRole("button", { name: /^Area 7 / }), other: screen.getByRole("button", { name: /^Area 8 / }), out: screen.getByRole("button", { name: "elsewhere" }) };
  };
  it("clears the lit area when keyboard focus leaves the map, not between areas", () => {
    const { pick, area, other, out } = show();
    act(() => area.focus());
    act(() => other.focus());
    expect(pick).toHaveBeenLastCalledWith(8);
    act(() => out.focus());
    expect(pick).toHaveBeenLastCalledWith(0);
  });
  it("keeps the keyboard's area lit when scrolling moves the map from under a resting mouse", () => {
    const { pick, area, other, out } = show();
    const map = screen.getByRole("group", { name: "16 wall areas" });
    act(() => area.focus());
    fireEvent.pointerOver(other, { pointerType: "mouse", relatedTarget: area });
    expect(pick).toHaveBeenLastCalledWith(7);
    fireEvent.pointerLeave(map, { pointerType: "mouse" });
    fireEvent.pointerOut(map, { pointerType: "mouse", relatedTarget: out });
    expect(pick).toHaveBeenLastCalledWith(7);
    // With the focus elsewhere the mouse leaving the map still puts the light out.
    act(() => out.focus());
    pick.mockClear();
    fireEvent.pointerOut(map, { pointerType: "mouse", relatedTarget: out });
    expect(pick).toHaveBeenLastCalledWith(0);
  });
  it("lights the area a mouse moves over", () => {
    const { pick, other } = show();
    fireEvent.pointerMove(other, { pointerType: "mouse" });
    expect(pick).toHaveBeenLastCalledWith(8);
  });
  it("keeps an area lit that was clicked, so the heart can be turned", () => {
    const { pick, area, out } = show();
    fireEvent.pointerDown(area);
    act(() => area.focus());
    fireEvent.click(area);
    act(() => out.focus());
    expect(pick).toHaveBeenLastCalledWith(7);
  });
});
