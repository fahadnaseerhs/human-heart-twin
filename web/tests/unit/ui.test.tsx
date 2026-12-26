// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoadError } from "../../src/data/load";
import type { Patient } from "../../src/data/types";
import type { Snapshot } from "../../src/sim/types";
import { useStore } from "../../src/state/store";
import { App } from "../../src/ui/App";
import { DoctorSlot } from "../../src/ui/DoctorSlot";
import { DrawingNotes } from "../../src/ui/DrawingNotes";
import { healthyLimits } from "../../src/ui/LineNotes";
import { SourceTag } from "../../src/ui/SourceTag";
import { columns, separate } from "../../src/ui/Trends";
import { bodyOf, healthy, madeUpFiles } from "../made-up";

// The drawing itself needs a real canvas: tests/e2e/page.spec.ts covers it.
const drawn = vi.hoisted(() => [] as { series: unknown[] }[]);
vi.mock("uplot", () => ({
  default: class {
    constructor(options: { series: unknown[] }) { drawn.push(options); }
    setData() {} setSize() {} setCursor() {} destroy() {}
  },
}));

// The body and the heart need real 3D drawing; here they only show what the page hands them.
type BodyProps = { snapshot: () => Snapshot; effort: number | null; visible: boolean };
type HeartProps = {
  heart: { info: { name: string } } | null; snapshot: () => Snapshot | null; area: number; visible: boolean;
  onZoomedOut(): void; onHandle(h: unknown): void;
};
const parts = vi.hoisted(() => ({
  body: null as unknown, heart: null as unknown, calls: [] as string[],
  state: { heart: "patient001", motion: "beating", heldStill: false, shape: { exact: true, note: null as string | null },
    sources: [{ part: "Pulse", origin: "simulated", text: "As shown on the page." }] },
}));
vi.mock("../../src/body/Body", async () => {
  const { useEffect } = await import("react");
  return { Body: function MockBody(p: { onDrawn(): void }) {
    parts.body = p;
    const { onDrawn } = p;
    useEffect(() => onDrawn(), [onDrawn]);
    return <i data-testid="body" />;
  } };
});
vi.mock("../../src/heart/HeartView", async () => {
  const { useEffect } = await import("react");
  return {
    HeartView: (p: { onHandle(h: unknown): void }) => {
      parts.heart = p;
      useEffect(() => {
        const say = (word: string) => (x?: unknown) => void parts.calls.push(x === undefined ? word : `${word} ${String(x)}`);
        p.onHandle({ get state() { return parts.state; }, goHome: say("home"), zoomBy: say("zoom"), allowMotion: say("motion") });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once, like the real view
      }, []);
      return <div className="heart-view" tabIndex={0} />;
    },
  };
});
vi.mock("../../src/data/load", async (real) => ({
  ...(await real<typeof import("../../src/data/load")>()),
  loadHeart: async (id: string, which: string) => {
    if (brokenHeart) throw new LoadError("The heart file for Patient 001 is missing.");
    return { info: { name: which === "attack" ? `${id}-attack` : id } };
  },
}));
const body = () => parts.body as BodyProps, heart = () => parts.heart as HeartProps;
let brokenHeart = false;

let files: Record<string, unknown>;
let frame: FrameRequestCallback | null;
let now: number;
/** Plays `seconds` of screen frames. */
function play(seconds: number) {
  act(() => {
    for (let i = 0; i < seconds * 10 && frame; i++) {
      const call = frame;
      frame = null;
      call((now += 100));
    }
  });
}

beforeEach(() => {
  files = madeUpFiles();
  frame = null;
  now = 1000;
  drawn.length = 0;
  brokenHeart = false;
  parts.calls.length = 0;
  Object.assign(parts.state, { heldStill: false, shape: { exact: true, note: null } });
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => ((frame = f), 1));
  vi.stubGlobal("cancelAnimationFrame", () => (frame = null));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", async (url: string) => {
    const file = files[String(url).split("bundles/")[1]!];
    return file === undefined ? new Response("", { status: 404 }) : new Response(bodyOf(file));
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  act(() => useStore.getState().close());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const vital = (name: string) => screen.getByRole("group", { name });
const mode = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
const choose = (label: string) =>
  fireEvent.change(screen.getByRole("combobox", { name: "Patient" }), { target: { value: `patient${label}` } });
async function opened() {
  render(<App />);
  await screen.findByText("This heart is at rest.");
}
async function openedWithoutTable() {
  delete files["exercise/patient001.json"];
  render(<App />);
  await screen.findByText("Exercise simulation not available for this patient");
}

describe("numbers", () => {
  it("every vital shows its source tag", async () => {
    await opened();
    for (const name of ["Pulse", "Pressure", "Breaths", "Blood", "Pumped"])
      expect(within(vital(name)).getByRole("button", { name: /^(Measured|Learned|Simulated|Assumed)$/ })).toBeTruthy();
    expect(vital("Pumped").textContent).toContain("26");
    expect(within(vital("Pumped")).getByRole("button", { name: "Measured" })).toBeTruthy();
    expect(within(vital("Pulse")).getByRole("button", { name: "Assumed" })).toBeTruthy();
  });

  it("in exercise every number is simulated", async () => {
    await opened();
    mode("Exercise");
    play(60);
    for (const name of ["Pulse", "Pressure", "Breaths", "Blood", "Pumped"])
      expect(within(vital(name)).getByRole("button", { name: "Simulated" })).toBeTruthy();
    expect(Number.parseInt(vital("Pulse").querySelector("dd")!.textContent!)).toBeGreaterThan(75);
  });

  it("in a heart attack, what no simulation gave is called assumed", async () => {
    await opened();
    mode("Heart attack");
    play(5);
    for (const [name, tag] of [["Pulse", "Assumed"], ["Breaths", "Assumed"], ["Pressure", "Simulated"], ["Pumped", "Simulated"]])
      expect(within(vital(name!)).getByRole("button", { name: tag })).toBeTruthy();
  });

  it("made-up data says so on the page", async () => {
    await opened();
    expect(screen.getByText("Made-up test numbers")).toBeTruthy();
  });
});

describe("a patient without an exercise simulation", () => {
  const label = () => screen.getByTestId("stage-label").textContent;
  const toHeart = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Go to the heart" }));
    await waitFor(() => expect(heart().heart).not.toBeNull());
    play(1);
  };

  it('reads "not available" in every mode, and shows only the MRI\'s own number', async () => {
    await openedWithoutTable();
    for (const m of ["Rest", "Exercise", "Heart attack"]) {
      mode(m);
      play(20);
      for (const name of ["Pulse", "Pressure", "Breaths", "Blood"]) {
        expect(vital(name).querySelector("dd")!.textContent).toBe("not available");
        expect(within(vital(name)).getByRole("button", { name: "Why?" })).toBeTruthy();
      }
      expect(vital("Pumped at rest").textContent).toContain("26");
      expect(within(vital("Pumped at rest")).getByRole("button", { name: "Measured" })).toBeTruthy();
    }
    expect(screen.getByText(/^Patient: not available/)).toBeTruthy();
  });

  it("the body follows the healthy line at the chosen speed, says so, and keeps its chest still", async () => {
    await openedWithoutTable();
    await waitFor(() => expect(body()).toBeTruthy());
    fireEvent.change(screen.getByRole("slider"), { target: { value: "8" } });
    play(120);
    const now = useStore.getState().read()!, shown = body().snapshot();
    expect(now.patient).toBeNull();
    expect(shown.kmh).toBe(8);
    expect(shown.patient).toMatchObject({ bpm: now.healthy!.bpm, breathsMin: now.healthy!.breathsMin, airLMin: null });
    expect(shown.beatPhase).toBe(now.healthyBeatPhase);
    expect(body().effort).toBeCloseTo(now.healthy!.bpm / (208 - 0.7 * 55), 1);
    expect(label()).toBe("A healthy person at this speed, not this patient");
    mode("Heart attack"); // the healthy person keeps going, at the speed the slider still shows
    play(5);
    expect(body().snapshot()).toMatchObject({ kmh: 8, stage: "steady" });
    expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe("8 km/h");
    expect(label()).toBe("A healthy person at this speed, not this patient");
  });

  it("the heart beats at this patient's rest and does not follow the speed", async () => {
    await openedWithoutTable();
    await toHeart();
    expect(label()).toBe("This patient at rest");
    const { work } = useStore.getState().patientId === "patient001" ? (files["real_heart/patient001.json"] as { story: { work: { ef_pct: number; upper: number }[] } }).story : { work: [] };
    const rest = heart().snapshot()!.patient!;
    expect(rest).toMatchObject({ bpm: 67, efPct: work[0]!.ef_pct, upper: work[0]!.upper });
    fireEvent.change(screen.getByRole("slider"), { target: { value: "12" } });
    play(120);
    expect(heart().snapshot()!.patient).toEqual(rest);
    mode("Heart attack");
    play(5);
    expect(label()).toBe("This patient at rest, with the front artery shut");
    await waitFor(() => expect(heart().heart!.info.name).toBe("patient001-attack"));
  });

  it("the worst case is off, and says why", async () => {
    await openedWithoutTable();
    const worst = screen.getByRole("radio", { name: "Worst case" }) as HTMLInputElement;
    expect(worst.disabled).toBe(true);
    expect(document.getElementById(worst.getAttribute("aria-describedby")!)!.textContent).toMatch(/no exercise simulation/);
    act(() => useStore.getState().setMode("worst"));
    expect(useStore.getState().mode).toBe("rest");
  });

  it("draws the healthy line, and no graph that would stay empty", async () => {
    await openedWithoutTable();
    expect(drawn.map((c) => c.series.length)).toEqual([3, 3]);
    expect(screen.getByText(/^Blood pumped: not available/)).toBeTruthy();
  });

  it("with no healthy line either, exercise is off and the body stands still", async () => {
    delete files["exercise/healthy.json"];
    await openedWithoutTable();
    expect((screen.getByRole("radio", { name: "Exercise" }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("slider") as HTMLInputElement).disabled).toBe(true);
    expect(label()).toMatch(/^The body stands still/);
    expect(drawn).toHaveLength(0);
  });

  it("switches by itself when a simulation is there", async () => {
    await opened();
    expect(screen.queryByTestId("stage-label")).toBeNull();
    expect((screen.getByRole("radio", { name: "Worst case" }) as HTMLInputElement).disabled).toBe(false);
    fireEvent.change(screen.getByRole("slider"), { target: { value: "8" } });
    play(60);
    const now = useStore.getState().read()!;
    expect(body().snapshot().patient).toEqual(now.patient);
    await toHeart();
    expect(heart().snapshot()!.patient).toEqual(useStore.getState().read()!.patient);
    expect(screen.queryByText(/not available/)).toBeNull();
  });
});

describe("body and heart", () => {
  const stage = () => document.querySelector<HTMLElement>(".stage")!;
  const wheel = (deltaY: number) => fireEvent.wheel(stage(), { deltaY });

  it("zooming past the body opens the heart, and zooming fully out returns", async () => {
    await opened();
    await waitFor(() => expect(heart()?.heart).toBeTruthy());
    wheel(-240);
    expect(stage().dataset.view).toBe("body");
    wheel(-240);
    expect(stage().dataset.view).toBe("heart");
    expect(parts.calls).toEqual(["home"]);
    expect(vital("Pulse")).toBeTruthy();
    await waitFor(() => expect(body().visible).toBe(false), { timeout: 2000 }); // drawn until its fade has ended
    act(() => heart().onZoomedOut());
    expect(stage().dataset.view).toBe("body");
    expect(body().visible).toBe(true);
  });

  it("has a button for each zoom, for the start, and for the beat only when it is held back", async () => {
    await opened();
    fireEvent.click(screen.getByRole("button", { name: "Go to the heart" }));
    await waitFor(() => expect(heart().heart).toBeTruthy());
    parts.calls.length = 0;
    for (const name of ["Zoom in", "Zoom out", "Back to start"]) fireEvent.click(screen.getByRole("button", { name }));
    expect(parts.calls).toEqual(["zoom 0.8", "zoom 1.25", "home"]);
    expect(screen.queryByRole("button", { name: "Show the beat" })).toBeNull();
    parts.state.heldStill = true;
    play(1);
    fireEvent.click(screen.getByRole("button", { name: "Show the beat" }));
    parts.state.heldStill = false;
    play(1);
    fireEvent.click(screen.getByRole("button", { name: "Hold still" }));
    expect(parts.calls.slice(3)).toEqual(["motion true", "motion false"]);
    fireEvent.click(screen.getByRole("button", { name: "Whole body" }));
    expect(stage().dataset.view).toBe("body");
  });

  it("says how each is drawn, and when the drawn size is not the number's", async () => {
    await opened();
    expect(screen.getByText("Lines on the ground are 1 metre apart.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Go to the heart" }));
    parts.state.shape.note = "The picture stops there.";
    play(1);
    expect(screen.getByText("The picture stops there.")).toBeTruthy();
    expect(screen.getByText("Pulse (simulated): As shown on the page.")).toBeTruthy();
  });

  it("a heart that cannot be read is said in words, and the way back stays", async () => {
    brokenHeart = true;
    await opened();
    fireEvent.click(screen.getByRole("button", { name: "Go to the heart" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The heart file for Patient 001 is missing.");
    fireEvent.click(screen.getByRole("button", { name: "Whole body" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a wall area picked in the doctor's panel is lit on the heart, which comes into view", async () => {
    await opened();
    fireEvent.click(screen.getByRole("button", { name: "For doctors" }));
    await screen.findByRole("group", { name: "16 wall areas" });
    expect(screen.getByText(/Quaternius/)).toBeTruthy();
    fireEvent.click(document.querySelectorAll(".dd-wall [role=button]")[6]!); // drawn in the order of their numbers
    expect(heart().area).toBe(7);
    expect(screen.queryByText(/Quaternius/)).toBeNull();
    expect(stage().dataset.view).toBe("heart");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(heart().area).toBe(0);
  });
});

describe("source tag", () => {
  it("opens and closes one sentence with the keyboard or a click, and closes on Escape or a click elsewhere", () => {
    render(<SourceTag kind="measured">Read from the MRI.</SourceTag>);
    const tag = screen.getByRole("button", { name: "Measured" });
    expect(screen.queryByText("Read from the MRI.")).toBeNull();
    fireEvent.click(tag);
    expect(screen.getByText("Read from the MRI.")).toBeTruthy();
    expect(tag.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(tag, { key: "Escape" });
    expect(screen.queryByText("Read from the MRI.")).toBeNull();
    fireEvent.click(tag);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByText("Read from the MRI.")).toBeNull();
  });
  it("has a sentence of its own for each kind", () => {
    for (const kind of ["measured", "learned", "simulated", "assumed"] as const) {
      const { unmount } = render(<SourceTag kind={kind} />);
      fireEvent.click(screen.getByRole("button"));
      expect(screen.getByRole("status").textContent!.length).toBeGreaterThan(20);
      unmount();
    }
  });
});

describe("the person", () => {
  const type = (label: string, value: string) => {
    const box = screen.getByRole("textbox", { name: label }) as HTMLInputElement;
    fireEvent.change(box, { target: { value } });
    fireEvent.blur(box);
    return box;
  };

  it('age accepts 18–90 and otherwise keeps the last value and says "Enter an age from 18 to 90"', async () => {
    await opened();
    expect(type("Age", "40").value).toBe("40");
    expect(useStore.getState().person.age).toBe(40);
    for (const bad of ["", "0", "17", "91", "180", "200", "old", "40.5", "-20", "1e1"]) {
      expect(type("Age", bad).value).toBe("40");
      expect(useStore.getState().person.age).toBe(40);
      expect(screen.getByText("Enter an age from 18 to 90")).toBeTruthy();
      type("Age", "41");
      type("Age", "40");
      expect(screen.queryByText("Enter an age from 18 to 90")).toBeNull();
    }
    for (const good of ["18", "90"]) type("Age", good);
    expect(useStore.getState().person.age).toBe(90);
  });

  it("resting pulse accepts 40–110", async () => {
    await opened();
    for (const good of [40, 110]) {
      type("Resting pulse", String(good));
      expect(useStore.getState().person.restBpm).toBe(good);
    }
    for (const bad of ["39", "111", ""]) {
      type("Resting pulse", bad);
      expect(useStore.getState().person.restBpm).toBe(110);
      expect(screen.getByText("Enter a resting pulse from 40 to 110")).toBeTruthy();
    }
  });

  it("a value is assumed until it is typed, and never follows to another patient", async () => {
    await opened();
    const person = screen.getByRole("group", { name: "This person" });
    const assumed = () => within(person).getAllByRole("button", { name: "Assumed" }).length;
    const before = assumed();
    type("Age", "30");
    expect(assumed()).toBe(before - 1);
    choose("002");
    await screen.findByText("Exercise simulation not available for this patient");
    expect(useStore.getState().person.age).toBe(55);
    choose("001");
    await screen.findByText("This heart is at rest.");
    expect((screen.getByRole("textbox", { name: "Age" }) as HTMLInputElement).value).toBe("55");
  });

  it('peak pulse is written as a range, such as "about 102–137", with its source', async () => {
    await opened();
    expect(screen.getByText("about 103–138")).toBeTruthy();
    expect(screen.getByText(/MECKI 2022.*patients on beta-blockers/)).toBeTruthy();
    type("Age", "35");
    expect(screen.getByText("about 113–148")).toBeTruthy();
  });

  it("a stronger heart uses the equation from healthy adults", async () => {
    await opened();
    choose("002");
    await screen.findByText("Exercise simulation not available for this patient");
    expect(screen.getByText(/Tanaka 2001/)).toBeTruthy();
    expect(screen.queryByText(/beta-blockers/)).toBeNull();
  });
});

describe("words that must stay", () => {
  it("the research line is visible in every mode", async () => {
    await opened();
    for (const m of ["Rest", "Exercise", "Heart attack", "Worst case"]) {
      mode(m);
      expect(screen.getByText("Research use only. Not for diagnosis or exercise advice.")).toBeTruthy();
    }
  });

  it("the what-if line is visible in attack and worst", async () => {
    await opened();
    const line = "A what-if. It does not predict when this heart would fail.";
    for (const m of ["Rest", "Exercise"]) {
      mode(m);
      expect(screen.queryByText(line)).toBeNull();
    }
    for (const m of ["Heart attack", "Worst case"]) {
      mode(m);
      expect(screen.getByText(line)).toBeTruthy();
    }
  });
});

describe("the sentence", () => {
  const sentence = () => screen.getByTestId("sentence").textContent;

  it("changes only when the state changes", async () => {
    await opened();
    mode("Exercise");
    const seen: (string | null)[] = [];
    for (let i = 0; i < 120; i++) {
      play(1);
      if (seen.at(-1) !== sentence()) seen.push(sentence());
    }
    expect(seen).toEqual(["This heart is working harder than at rest."]);
  });

  it("goes through the worst case in order and starts again at rest", async () => {
    await opened();
    mode("Worst case");
    const seen: (string | null)[] = [];
    for (let i = 0; i < 60; i++) {
      play(1);
      if (seen.at(-1) !== sentence()) seen.push(sentence());
    }
    expect(seen).toEqual([
      "The front artery is shut. Part of the heart wall gets no blood.",
      "The rhythm is chaos. The heart pumps no blood.",
      "Breathing has stopped.",
    ]);
    mode("Rest");
    play(1);
    expect(sentence()).toBe("This heart is at rest.");
  });

  it('above the table it says "Above this simulation\'s range"', async () => {
    await opened();
    fireEvent.change(screen.getByRole("slider"), { target: { value: "14" } });
    play(1);
    expect(screen.getByText(/Above this simulation's range/)).toBeTruthy();
  });

  it("near the estimated peak it says close to its limit, and calls the peak an estimate", async () => {
    await opened();
    fireEvent.change(screen.getByRole("slider"), { target: { value: "7" } });
    play(300);
    expect(sentence()).toBe("This heart is close to its limit.");
    expect(screen.getByText("Its pulse is inside the range estimated for its peak.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/fails? at/i);
  });
});

describe("speed", () => {
  it("moving the slider starts the exercise, in words a screen reader can say", async () => {
    await opened();
    const slider = screen.getByRole("slider", { name: "Speed" });
    fireEvent.change(slider, { target: { value: "8" } });
    expect(useStore.getState()).toMatchObject({ mode: "exercise", kmh: 8 });
    expect((screen.getByRole("radio", { name: "Exercise" }) as HTMLInputElement).checked).toBe(true);
    expect(slider.getAttribute("aria-valuetext")).toBe("8 km/h");
  });
  it("in the worst case the shown speed is the patient's own, slowing to a stop", async () => {
    await opened();
    const slider = screen.getByRole("slider") as HTMLInputElement;
    fireEvent.change(slider, { target: { value: "8" } });
    mode("Worst case");
    play(6);
    expect(Number.parseFloat(slider.getAttribute("aria-valuetext")!)).toBeCloseTo(4, 0);
    play(7);
    expect(slider.getAttribute("aria-valuetext")).toBe("0 km/h");
  });
  it("choosing Exercise first starts at a walk, and later returns to the last speed", async () => {
    await opened();
    mode("Exercise");
    expect(useStore.getState().kmh).toBe(5);
    fireEvent.change(screen.getByRole("slider"), { target: { value: "7.5" } });
    mode("Rest");
    expect((screen.getByRole("slider") as HTMLInputElement).value).toBe("0");
    mode("Exercise");
    expect(useStore.getState().kmh).toBe(7.5);
  });
});

describe("the healthy line", () => {
  it('no healthy file: one line and the words "Healthy comparison not available"', async () => {
    delete files["exercise/healthy.json"];
    await opened();
    expect(screen.getByText("Healthy comparison not available")).toBeTruthy();
    expect(drawn).toHaveLength(3);
    for (const chart of drawn) expect(chart.series).toHaveLength(2); // time and the patient
    expect(screen.queryByText(/athletes/)).toBeNull();
  });

  it("is named by where it comes from, and the blood graph shows the patient only", async () => {
    await opened();
    expect(screen.getByText(/learned from athletes' treadmill tests/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/normal/i);
    expect(drawn.map((c) => c.series.length)).toEqual([3, 3, 2]);
  });

  it("keeps its own speed in the attack", async () => {
    await opened();
    fireEvent.change(screen.getByRole("slider"), { target: { value: "8" } });
    play(5);
    mode("Heart attack");
    expect(screen.getByText(/keeps going at 8 km\/h/)).toBeTruthy();
  });

  it("says when it is outside the data it was learned from, and why", async () => {
    await opened(); // 55 is outside the made-up women's ages
    expect(screen.getByText("Outside the data this line was learned from.")).toBeTruthy();
    expect(screen.getByText(/Age 55 is outside the data \(22 to 42 for women\)/)).toBeTruthy();
    const age = screen.getByRole("textbox", { name: "Age" });
    fireEvent.change(age, { target: { value: "35" } });
    fireEvent.blur(age);
    expect(screen.queryByText("Outside the data this line was learned from.")).toBeNull();
  });

  it("carries the healthy file's own warnings, and only while the file gives them", async () => {
    await opened();
    expect(screen.getByText(/rise time of 45 s is assumed/).textContent).toContain("no better than an average curve");
    expect(healthyLimits({ ...healthy(), meaning: undefined, errors: undefined })).toEqual([]);
    const better = { breaths_min: { beats_averaged_curve: true } };
    expect(healthyLimits({ ...healthy(), meaning: undefined, errors: { validation: better, test: better } })).toEqual([]);
  });
});

describe("how this is drawn", () => {
  it("lists the drawing's own rules, and is not there without any", () => {
    const { container, rerender } = render(<DrawingNotes notes={[]} />);
    expect(container.textContent).toBe("");
    rerender(<DrawingNotes notes={["Lines on the ground are 1 metre apart."]} />);
    expect(screen.getByText("How this is drawn")).toBeTruthy();
    expect(screen.getByText("Lines on the ground are 1 metre apart.")).toBeTruthy();
  });
});

describe("graphs", () => {
  const patient = { bpm: 80, breathsMin: 15, airLMin: 9, litresMin: 5, efPct: 60, upper: 120, lower: 80 };
  it("put a gap where there is no value, never a zero", () => {
    const history = [{ t: 0, patient, healthy: null }, { t: 0.5, patient: null, healthy: { bpm: 70, breathsMin: 14 } }];
    expect(columns(history, "bpm", true)).toEqual([[0, 0.5], [80, null], [null, 70]]);
    expect(columns(history, "litresMin", false)).toEqual([[0, 0.5], [5, null]]);
  });
  it("keep end names apart and inside the graph", () => {
    expect(separate([50, 52], 14, 0, 100)).toEqual([44, 58]);
    expect(separate([52, 50], 14, 0, 100)).toEqual([58, 44]);
    expect(separate([10, 80], 14, 0, 100)).toEqual([10, 80]);
    expect(separate([99, 99], 14, 0, 100)).toEqual([86, 100]);
    expect(separate([30], 14, 0, 100)).toEqual([30]);
  });
});

describe("patients and files", () => {
  it("a broken patient file is said in words, shows no numbers, and the others still open", async () => {
    await opened();
    choose("003");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Patient 003/);
    expect(vital("Pulse").querySelector("dd")!.textContent).toBe("not available");
    choose("001");
    await screen.findByText("This heart is at rest.");
  });
  it("says why a damaged exercise table was not used", async () => {
    files["exercise/patient001.json"] = '{"version": 1';
    render(<App />);
    expect(await screen.findByText(/The exercise table was not used/)).toBeTruthy();
  });
  it("says so when the list itself cannot be read", async () => {
    delete files["real_heart/index.json"];
    render(<App />);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});

describe("for doctors", () => {
  const patient = { id: "patient001" } as Patient;
  it("opens beside the page, gives the panel its patient, and Escape closes it", async () => {
    const onClose = vi.fn(), onPickArea = vi.fn();
    const load = () => Promise.resolve({
      default: (p: { patientId: string; onPickArea(a: number): void }) => <button onClick={() => p.onPickArea(7)}>{p.patientId}</button>,
    });
    render(<DoctorSlot patientId={patient.id} onClose={onClose} onPickArea={onPickArea} load={load} />);
    fireEvent.click(await screen.findByRole("button", { name: "patient001" }));
    expect(onPickArea).toHaveBeenCalledWith(7);
    fireEvent.keyDown(screen.getByRole("region", { name: "For doctors" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
  it("a panel that cannot be read says so", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<DoctorSlot patientId="patient001" onClose={vi.fn()} onPickArea={vi.fn()} load={() => Promise.reject(new Error("x"))} />);
    expect(await screen.findByText("The doctor's panel could not be opened. Close it and try again.")).toBeTruthy();
  });
  it("the button opens it, keeps the numbers, and gets the focus back", async () => {
    await opened();
    const button = screen.getByRole("button", { name: "For doctors" });
    fireEvent.click(button);
    const region = await screen.findByRole("region", { name: "For doctors" });
    expect(vital("Pulse")).toBeTruthy();
    fireEvent.keyDown(region, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "For doctors" })).toBeNull());
    expect(document.activeElement).toBe(button);
  });
});
