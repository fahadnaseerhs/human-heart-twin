// @vitest-environment jsdom
// The diagnosis files, the wall map and the project report.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import report from "virtual:project-report";
import answers from "virtual:all-answers";
import { DRAWING_NOTES } from "../../src/body/gait";
import { ASSUMPTIONS } from "../../src/sim/assumptions";
import { loadBundle, loadCine } from "../../src/ui/doctor/files";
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

describe("project report", () => {
  const text = report.replace(/\s+/g, " ");
  it("holds every assumption and drawing rule, word for word", () => {
    for (const { text: line } of ASSUMPTIONS) expect(text).toContain(line);
    for (const line of DRAWING_NOTES) expect(text).toContain(line);
    expect(text).toContain("120/80");
  });
  it("says what is weak about the healthy line and that no exercise value exists", () => {
    expect(text).toContain("The healthy line's rise time is assumed, not measured.");
    expect(text).toContain("Breathing, on the people used to choose the model: no better than the simple averaged curve");
    expect(text).toContain("No exercise value is shown for this patient");
    expect(text).toContain("Tried as the exercise engine; no exercise value shown here comes from it.");
    expect(text).toContain("Tried for the chaotic rhythm; nothing shown here comes from it.");
  });
  it("keeps the AI's weak points for each heart", () => {
    expect(text).toContain("the measured volume jumps between some pictures");
    expect(text).toContain("the fullest moment was found in a different picture");
    expect(text).toContain("This may be an outlining error or a leaking valve.");
  });
});

describe("all answers", () => {
  it("are the saved ones: 100 patients, 89 right, 20 of each disease, no patient number", () => {
    expect(answers).toHaveLength(100);
    expect(answers.filter((a) => a.predicted === a.recorded)).toHaveLength(89);
    for (const group of ["NOR", "DCM", "HCM", "MINF", "ARV"]) expect(answers.filter((a) => a.recorded === group)).toHaveLength(20);
    expect(Object.keys(answers[0]!).sort()).toEqual(["chance", "predicted", "recorded"]);
  });
});

describe("wall area without a name", () => {
  it("says so", () => {
    const unnamed = [{ id: 7, mm: 7, thickening: 20 }] as unknown as typeof wall;
    expect(readout({ wall: unnamed, flags: {} }, 7, [])).toContain("Area 7 (place not recorded): 7.0 mm thick");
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
