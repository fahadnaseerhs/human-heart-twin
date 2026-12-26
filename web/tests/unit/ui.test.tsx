// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoadError } from "../../src/data/load";
import type { Snapshot } from "../../src/sim/types";
import { useStore } from "../../src/state/store";
import { App } from "../../src/ui/App";
import { mistakes } from "../../src/ui/AllPatients";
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
  name: string; pair?: object; onReady?(id: string): void;
};
const parts = vi.hoisted(() => ({
  body: null as unknown, hearts: {} as Record<string, unknown>, calls: [] as string[],
  state: { heart: "patient001", motion: "beating", heldStill: false, shape: { exact: true, note: null as string | null },
    turned: [0, 0] },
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
    HeartView: (p: { name: string; heart: { info: { name: string } } | null; onReady?(id: string): void; onHandle(h: unknown): void }) => {
      parts.hearts[p.name] = p;
      useEffect(() => {
        const say = (word: string) => (x?: unknown) => void parts.calls.push(`${p.name}: ${x === undefined ? word : `${word} ${String(x)}`}`);
        p.onHandle({ get state() { return { ...parts.state, heart: p.name }; }, goHome: say("home"), goInside: say("inside"), zoomBy: say("zoom"), allowMotion: say("motion") });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once, like the real view
      }, []);
      const id = p.heart?.info.name;
      useEffect(() => {
        if (id) p.onReady?.(id);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each heart, like the real view
      }, [id]);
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
// The fake heart has no wall to measure.
vi.mock("../../src/heart/shares", () => ({ wallShares: () => ({ front: 20, right: 18, side: 16 }) }));
const body = () => parts.body as BodyProps;
const heart = (name = "This heart") => parts.hearts[name] as HeartProps;
let brokenHeart = false;

let files: Record<string, unknown>;
/** What waits for the next frame of the screen: the session's clock and the live heart's. */
const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;
let now: number;
/** Plays `seconds` of screen frames. */
function play(seconds: number) {
  act(() => {
    for (let i = 0; i < seconds * 10 && frames.size; i++) {
      const calls = [...frames.values()];
      frames.clear();
      now += 100;
      calls.forEach((call) => call(now));
    }
  });
}

beforeEach(() => {
  files = madeUpFiles();
  frames.clear();
  now = 1000;
  drawn.length = 0;
  brokenHeart = false;
  parts.calls.length = 0;
  parts.hearts = {};
  localStorage.setItem("heart-twin-body", "on");
  Object.assign(parts.state, { heldStill: false, shape: { exact: true, note: null } });
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => (frames.set(++frameId, f), frameId));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  // Everything counts as being on screen.
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly tell: (seen: { isIntersecting: boolean }[]) => void) {}
    observe() { this.tell([{ isIntersecting: true }]); }
    disconnect() {}
  });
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
  fireEvent.click(within(screen.getByRole("group", { name: "Choose a disease" })).getByRole("button", { name: label }));
async function opened() {
  render(<App />);
  await screen.findByText("This heart is at rest.");
}
/** As every real heart is today: no exercise simulation. */
async function openedWithoutTable() {
  delete files["exercise/patient001.json"];
  render(<App />);
  await waitFor(() => expect(useStore.getState().patientId).toBe("patient001"));
  await screen.findByText("Not ready yet");
}
/** The five diseases under their real ids, each a copy of the made-up heart. */
function fiveHearts() {
  const one = files["real_heart/patient001.json"] as { name: string; card: Record<string, unknown> };
  const groups = { "061": "NOR", "001": "DCM", "021": "HCM", "041": "MINF", "081": "ARV" };
  for (const [n, group] of Object.entries(groups)) {
    const id = `patient${n}`;
    files[`real_heart/${id}.json`] = { ...one, name: id, card: { ...one.card, pid: id, top: group, doctors: group } };
  }
  files["real_heart/index.json"] = { hearts: Object.keys(groups).sort().map((n) => ({ id: `patient${n}`, top: "NOR" })) };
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
  it("shows no exercise screen, no empty number and no control that would do nothing", async () => {
    await openedWithoutTable();
    expect(document.body.textContent).not.toMatch(/not available/i);
    expect(screen.queryByRole("slider", { name: "Speed" })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByTestId("body")).toBeNull();
    expect(drawn).toHaveLength(0);
    for (const name of ["Exercise", "Worst case", "Arteries"])
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("its switches in Settings are off, cannot be turned on, and say why", async () => {
    await openedWithoutTable();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const all = screen.getAllByRole("switch") as HTMLInputElement[];
    expect(all.map((s) => [s.checked, s.disabled])).toEqual([[false, true], [false, true]]);
    expect(screen.getByText(/The exercise model has not passed its test/)).toBeTruthy();
    act(() => useStore.getState().setMode("worst"));
    expect(useStore.getState().mode).toBe("rest");
  });
});

describe("settings", () => {
  it("switches the body on once there is a simulation, and remembers it", async () => {
    localStorage.removeItem("heart-twin-body");
    render(<App />);
    await screen.findByText("Switched off");
    const button = screen.getByRole("button", { name: "Settings" });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("switch", { name: /^Body, exercise/ }));
    expect(await screen.findByText("This heart is at rest.")).toBeTruthy();
    expect(localStorage.getItem("heart-twin-body")).toBe("on");
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Settings" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("the body follows the patient's own simulation", async () => {
    await opened();
    expect(screen.queryByTestId("stage-label")).toBeNull();
    fireEvent.change(screen.getByRole("slider", { name: "Speed" }), { target: { value: "8" } });
    play(60);
    expect(body().snapshot().patient).toEqual(useStore.getState().read()!.patient);
    expect(document.body.textContent).not.toMatch(/not available/i);
  });
});

describe("this heart", () => {
  const names = () => within(screen.getByRole("group", { name: "Choose a disease" })).getAllByRole("button").map((b) => b.textContent);

  it("is chosen by its disease, never by a patient number, and opens on a diseased one", async () => {
    fiveHearts();
    render(<App />);
    await screen.findByRole("heading", { name: "Dilated cardiomyopathy" });
    expect(names()).toEqual(["Normal heart", "Dilated cardiomyopathy", "Hypertrophic cardiomyopathy", "Previous myocardial infarction", "Abnormal right ventricle"]);
    expect(document.body.textContent).not.toMatch(/patient ?\d{3}/i);
    // Beside the medical name, what the condition is in plain words.
    expect(screen.getByText(/^A weak, stretched heart\. The main pumping chamber/)).toBeTruthy();
  });

  it("stands beside the healthy heart, which waits for the first one, and they move as a pair", async () => {
    fiveHearts();
    render(<App />);
    await waitFor(() => expect(heart("Healthy heart")?.heart).toBeTruthy());
    expect(heart("Healthy heart").heart!.info.name).toBe("patient061");
    expect(heart("Healthy heart").pair).toBe(heart().pair);
    expect(heart("Healthy heart").pair).toBeTruthy();
    await screen.findByText("A healthy heart, same scale");
    play(1); // its handle has reached the page
    parts.calls.length = 0;
    for (const name of ["Zoom in", "Back to start"]) fireEvent.click(screen.getAllByRole("button", { name })[0]!);
    expect(parts.calls).toEqual(["This heart: zoom 0.8", "Healthy heart: zoom 0.8", "This heart: inside", "Healthy heart: inside"]);
    choose("Normal heart");
    await screen.findByRole("heading", { name: "Normal heart" });
    expect(screen.queryByText("A healthy heart, same scale")).toBeNull();
  });

  it("shows at most three numbers, each measured and beside the healthy one", async () => {
    fiveHearts();
    render(<App />);
    await screen.findAllByText(/^Healthy: 26 %/);
    const part = within(document.querySelector<HTMLElement>(".heart-words .compare")!);
    expect(part.getAllByRole("button", { name: "Measured" })).toHaveLength(3);
    expect(part.getByRole("group", { name: "Pumped out each beat" }).textContent).toContain("26 %");
    expect(part.getByRole("group", { name: "Size when full" }).textContent).toContain("240 mL");
    choose("Abnormal right ventricle");
    await waitFor(() => expect(screen.getAllByRole("group", { name: "Pumped out each beat, right side" })).toHaveLength(2));
  });

  it("beats at the file's own rest row, whatever the other parts of the page do", async () => {
    await opened();
    const { work } = (files["real_heart/patient001.json"] as { story: { work: { bpm: number; ef_pct: number; upper: number }[] } }).story;
    const rest = heart().snapshot()!;
    expect(rest).toMatchObject({ mode: "rest", patient: { bpm: work[0]!.bpm, efPct: work[0]!.ef_pct, upper: work[0]!.upper } });
    mode("Heart attack");
    play(10);
    expect(heart().snapshot()!.patient).toEqual(rest.patient);
    expect(heart().heart!.info.name).toBe("patient001");
  });

  it("can be seen from outside, and beats when asked where less motion is wanted", async () => {
    await opened();
    await waitFor(() => expect(heart().heart).toBeTruthy());
    const first = (name: string) => screen.getAllByRole("button", { name })[0]!;
    parts.calls.length = 0;
    fireEvent.click(await screen.findByRole("button", { name: "See the outside" }));
    expect(parts.calls).toEqual(["This heart: home"]);
    expect(screen.queryByRole("button", { name: "Show the beat" })).toBeNull();
    parts.state.heldStill = true;
    play(1);
    fireEvent.click(first("Show the beat"));
    parts.state.heldStill = false;
    play(1);
    fireEvent.click(first("Hold still"));
    expect(parts.calls.slice(1)).toEqual(["This heart: motion true", "This heart: motion false"]);
  });

  it("a heart that cannot be read is said in words", async () => {
    brokenHeart = true;
    render(<App />);
    expect((await screen.findAllByRole("alert"))[0]!.textContent).toBe("The heart file for Patient 001 is missing.");
  });

  it("a touched wall area lights up on the heart, and goes out when the map is closed", async () => {
    await opened();
    const map = screen.getByRole("group", { name: "16 wall areas", hidden: true });
    fireEvent.click(map.querySelectorAll("[role=button]")[6]!); // drawn in the order of their numbers
    expect(heart().area).toBe(7);
    fireEvent(map.closest("details")!, new Event("toggle"));
    expect(heart().area).toBe(0);
  });
});

describe("the heart attack", () => {
  const table = () => document.querySelector(".attack-words .before-after")!;
  const cells = (name: string) => [...[...table().querySelectorAll("tbody tr")].find((r) => r.textContent!.startsWith(name))!.querySelectorAll("td")]
    .slice(0, 2).map((d) => d.textContent!);
  const artery = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) }) as HTMLButtonElement;
  const live = () => parts.hearts["Live heart"] as HeartProps;
  async function running() {
    await opened();
    await waitFor(() => expect(artery("Left main").disabled).toBe(false), { timeout: 15_000 });
    play(3);
  }

  it("offers all four arteries, and works out what follows when one shuts", async () => {
    await running();
    const { work } = (files["real_heart/patient001.json"] as { story: { work: { ef_pct: number }[] } }).story;
    expect(cells("Pumped out each beat")).toEqual(Array(2).fill(String(Math.round(work[0]!.ef_pct))));
    expect(cells("Blood pressure")).toEqual(["110/70", "110/70"]); // this made-up heart's own row
    expect(screen.queryByText("A simulated what-if, not a prediction for this person.")).toBeNull();
    for (const name of ["Left main", "Front", "Side", "Right"]) expect(artery(name).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(artery("Front"));
    fireEvent.click(artery("Right"));
    expect(artery("Front").getAttribute("aria-pressed")).toBe("true");
    screen.getByText("A simulated what-if, not a prediction for this person.");
    const seen = [];
    for (let k = 0; k < 3; k++) {
      play(10);
      seen.push(Number(cells("Pumped out each beat")[1]));
    }
    expect(seen[0]!).toBeLessThan(Number(cells("Pumped out each beat")[0]));
    expect(seen[2]!).toBeLessThan(seen[0]!);
    expect(live().snapshot()!.shut!.front).toBeGreaterThan(0.9);
    expect(live().snapshot()!.shut!.side).toBe(0);
    expect(screen.getByText(/^Time since it was shut: 0:(29|30)$/)).toBeTruthy();
    // The heart above is this heart at rest: it does not follow.
    expect(heart().snapshot()!.shut).toBeUndefined();
    fireEvent.click(within(document.getElementById("attack")!).getByRole("button", { name: "Start again" }));
    play(1);
    expect(cells("Blood pressure")).toEqual(["110/70", "110/70"]); // this made-up heart's own row
    expect(artery("Front").getAttribute("aria-pressed")).toBe("false");
  }, 40_000);

  it("the left main takes the blood from the front and the side artery with it", async () => {
    await running();
    fireEvent.click(artery("Left main"));
    expect(artery("Front").textContent).toContain("no blood arrives");
    expect(artery("Side").textContent).toContain("no blood arrives");
    expect(artery("Right").textContent).toContain("Open");
    play(20);
    expect(live().snapshot()!.shut).toMatchObject({ right: 0 });
    expect(live().snapshot()!.shut!.side).toBeGreaterThan(0.8);
  }, 40_000);

  it("runs five times faster when asked", async () => {
    await running();
    const from = live().snapshot()!.t;
    play(2);
    expect(live().snapshot()!.t - from).toBeCloseTo(2, 0);
    fireEvent.click(screen.getByRole("button", { name: "5 times faster" }));
    const then = live().snapshot()!.t;
    play(2);
    expect(live().snapshot()!.t - then).toBeGreaterThan(8);
  }, 40_000);

  it("says where the ECG comes from: real recordings of a blocked artery, not this patient", async () => {
    await running();
    const section = within(document.getElementById("attack")!);
    const ecg = within(section.getByText(/^ECG, mV/).closest("figure")!);
    fireEvent.click(ecg.getByRole("button", { name: "Simulated" }));
    expect(section.getByText(/^Not this patient's ECG/).textContent).toContain("STAFF III");
    // Nothing in this part is left as a bare assumption now that the breathing and the ECG are worked out.
    expect(section.queryAllByRole("button", { name: "Assumed" })).toHaveLength(0);
  }, 40_000);

  it("turns red and says there are no vital signs once the heart has stopped", async () => {
    await running();
    const grid = document.querySelector(".attack-grid")!;
    expect(grid.getAttribute("data-state")).toBeNull();
    for (const name of ["Left main", "Right"]) fireEvent.click(artery(name));
    // Shock comes first, then the person loses consciousness, then the heart stops.
    await waitFor(() => {
      play(10);
      expect(grid.getAttribute("data-state")).toBe("shock");
    }, { timeout: 30_000 });
    await waitFor(() => {
      play(10);
      expect(grid.getAttribute("data-state")).toBe("stopped");
    }, { timeout: 30_000 });
    expect(document.querySelector(".story")!.textContent).toContain("no pulse and no blood pressure");
    expect(cells("Pulse")[1]).toBe("0");
    expect(cells("Oxygen in the blood")[1]).toBe("not available");
    // The last gasps go on for a few minutes after the heart has stopped, and then there is nothing.
    expect(Number(cells("Breathing")[1])).toBeGreaterThan(0);
    for (let k = 0; k < 25; k++) play(10);
    expect(cells("Breathing")[1]).toBe("0");
    expect(document.querySelector(".story")!.textContent).toContain("no pulse, no blood pressure, no breathing");
  }, 90_000);

  it("lets an hour pass, and then the muscle is lost for good", async () => {
    await running();
    expect(cells("Muscle lost for good")).toEqual(["0", "0"]);
    fireEvent.click(artery("Front"));
    play(10);
    expect(cells("Muscle lost for good")[1]).toBe("0"); // nothing dies in the first twenty minutes
    const hour = screen.getByRole("button", { name: "Let an hour pass" });
    fireEvent.click(hour);
    play(1);
    expect(Number(cells("Muscle lost for good")[1])).toBeGreaterThan(40);
    expect(Number(cells("Muscle lost for good")[0])).toBe(0);
  }, 60_000);

  it("lets the body's answer to the pain be chosen, and says how many people give each", async () => {
    await running();
    const row = within(screen.getByRole("group", { name: "What the body does with the pain" }));
    for (const name of [/^Adrenaline/, /^Vagal/, /^None/, /^Whichever this artery brings$/]) row.getByRole("button", { name });
    expect(row.getByRole("button", { name: /^Vagal/ }).textContent).toContain("55 in 100 people");
    expect(row.getByRole("button", { name: /^Whichever this artery brings$/ }).getAttribute("aria-pressed")).toBe("true");
    // On a busy machine the first beat can be later than the first render, so wait for the resting pulse itself.
    await waitFor(() => expect(Number(cells("Pulse")[0])).toBeGreaterThan(30), { timeout: 15_000 });
    const rest = Number(cells("Pulse")[0]);
    // The right artery brings the vagal answer: the pulse falls instead of rising.
    fireEvent.click(artery("Right"));
    play(60);
    expect(Number(cells("Pulse")[1])).toBeLessThan(rest);
    // Told instead that this body answers with adrenaline, the same attack speeds the pulse up.
    fireEvent.click(within(document.getElementById("attack")!).getByRole("button", { name: "Start again" }));
    fireEvent.click(row.getByRole("button", { name: /^Adrenaline/ }));
    expect(row.getByRole("button", { name: /^Adrenaline/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(artery("Right"));
    play(60);
    expect(Number(cells("Pulse")[1])).toBeGreaterThan(rest);
  }, 90_000);

  it("offers the rhythm breaking as a chance, not a prediction", async () => {
    await running();
    const section = within(document.getElementById("attack")!);
    expect(section.queryByText(/Chance the rhythm has broken/)).toBeNull();
    const breakIt = section.getByRole("button", { name: "Break the rhythm" });
    expect(breakIt.hasAttribute("disabled")).toBe(true); // nothing to break while every artery is open
    fireEvent.click(artery("Front"));
    play(10);
    expect(section.getByText(/Chance the rhythm has broken by now/).textContent).toMatch(/so far/);
    fireEvent.click(breakIt);
    play(10);
    expect(document.querySelector(".story")!.textContent).toContain("pumping nothing");
    expect(cells("Pulse")[1]).toBe("0");
    expect(document.querySelector(".attack-grid")!.getAttribute("data-state")).toBe("shock");
    expect(section.getByRole("button", { name: "Break the rhythm" }).hasAttribute("disabled")).toBe(true);
  }, 90_000);

  it("gives the AI's saved answer only for the front artery alone, and says it is not live", async () => {
    await running();
    expect(screen.queryByTestId("attack-answer")).toBeNull();
    fireEvent.click(artery("Front"));
    const { ai } = (files["real_heart/patient001.json"] as { story: { attack: { ai: Record<string, number> } } }).story.attack;
    const answer = screen.getByTestId("attack-answer");
    for (const [group, p] of Object.entries(ai))
      expect((answer.querySelector(`[data-chance="${group}"] meter`) as HTMLMeterElement).getAttribute("value")).toBe(String(p));
    expect(answer.textContent).toContain("this answer is only a test");
    fireEvent.click(within(answer).getByRole("button", { name: "Simulated" }));
    expect(answer.textContent).toContain("Not live.");
    fireEvent.click(artery("Side"));
    expect(screen.queryByTestId("attack-answer")).toBeNull();
  }, 40_000);
});

describe("all 100 patients", () => {
  it("shows the wrong answers beside the right ones", async () => {
    await opened();
    const all = await screen.findByTestId("all-patients");
    expect(all.textContent).toContain("89 right, 11 wrong");
    expect(all.querySelectorAll(".squares i")).toHaveLength(100);
    expect(all.querySelectorAll(".squares .missed")).toHaveLength(11);
    expect(all.querySelectorAll("tbody tr")).toHaveLength(100);
    expect([...all.querySelectorAll("tbody tr")].slice(0, 11).every((r) => r.textContent!.endsWith("Wrong"))).toBe(true);
  });
  it("words each mistake", () => {
    const a = (recorded: string, predicted: string) => ({ recorded, predicted, chance: 0.9 });
    expect(mistakes([a("NOR", "NOR"), a("NOR", "ARV"), a("NOR", "ARV"), a("NOR", "MINF")]))
      .toEqual(['2 were called "Abnormal right ventricle"', '1 was called "Previous myocardial infarction"']);
  });
});

describe("about and sources", () => {
  it("opens the project report with every credit, and gives the focus back", async () => {
    await opened();
    const button = screen.getByRole("button", { name: "About and sources" });
    fireEvent.click(button);
    const about = await screen.findByRole("dialog", { name: /about and sources/ });
    for (const who of ["ACDC", "Rodero", "Riebel", "ImageCAS-X", "Mongin", "OpenCRS", "Quaternius", "Inter typeface", "PTB-XL", "CODE-15%"])
      expect(within(about).getByRole("link", { name: new RegExp(who) })).toBeTruthy();
    expect(within(about).getAllByRole("link", { name: "CC BY 4.0" }).length).toBeGreaterThan(2);
    fireEvent.keyDown(about, { key: "Escape" });
    play(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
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
    choose("Patient 002");
    await waitFor(() => expect(useStore.getState().patientId).toBe("patient002"));
    expect(useStore.getState().person.age).toBe(55);
    choose("Dilated cardiomyopathy");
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
    files["exercise/patient002.json"] = { ...(files["exercise/patient001.json"] as object), pid: "patient002", ef_pct: 62 };
    choose("Patient 002");
    expect(await screen.findByText(/Tanaka 2001/)).toBeTruthy();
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
    const line = "A simulated what-if, not a prediction for this person.";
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
    expect(document.getElementById("body")!.textContent).not.toMatch(/normal/i);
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
    choose("Patient 003");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Patient 003/);
    expect(document.querySelector("dd")).toBeNull();
    choose("Dilated cardiomyopathy");
    await screen.findByText("This heart is at rest.");
  });
  it("a damaged exercise table counts as none", async () => {
    files["exercise/patient001.json"] = '{"version": 1';
    render(<App />);
    expect(await screen.findByText("Not ready yet")).toBeTruthy();
  });
  it("says so when the list itself cannot be read", async () => {
    delete files["real_heart/index.json"];
    render(<App />);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
