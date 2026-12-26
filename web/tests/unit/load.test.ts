import { readFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadHealthy, loadHeart, loadPatient, loadPatients, loadRhythm } from "../../src/data/load";

const FIXTURES = new URL("../fixtures/made-up/", import.meta.url);
let replaced: Record<string, string | Uint8Array | null>;
let asked: string[];

const fixture = (path: string): Uint8Array | null => {
  if (path in replaced) {
    const value = replaced[path];
    return typeof value === "string" ? new TextEncoder().encode(value) : (value ?? null);
  }
  const file = new URL(path, FIXTURES);
  return existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
};
const serve = async (url: string | URL | Request) => {
  const path = String(url).replace(/^\/bundles\//, "");
  asked.push(path);
  const body = fixture(path);
  return body ? new Response(body.slice()) : new Response("not found", { status: 404 });
};
const json = (path: string) => JSON.parse(new TextDecoder().decode(fixture(path)!)) as Record<string, unknown>;
const signal = () => new AbortController().signal;

beforeEach(() => {
  const size = (pid: string) => JSON.stringify({ patient: { pid, height_cm: 170, weight_kg: 70 } }); // made up
  replaced = { "patient001/bundle.json": size("patient001"), "patient002/bundle.json": size("patient002") };
  asked = [];
  vi.stubGlobal("fetch", vi.fn(serve));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("loadPatients", () => {
  it("lists the patients and leaves out the example heart", async () => {
    expect(await loadPatients()).toEqual([
      { id: "patient001", label: "Patient 001" },
      { id: "patient002", label: "Patient 002" },
    ]);
  });

  it("never lists a held-out test patient or an odd id", async () => {
    replaced["real_heart/index.json"] = JSON.stringify({ hearts: [{ id: "patient101" }, { id: "../x" }, { id: "patient100" }] });
    expect((await loadPatients()).map((p) => p.id)).toEqual(["patient100"]);
  });

  it("says in words that there is no patient list", async () => {
    replaced["real_heart/index.json"] = null;
    await expect(loadPatients()).rejects.toThrow("The patient list has not been built yet.");
  });
});

describe("loadPatient", () => {
  it("returns the card, story, exercise table and rhythm", async () => {
    const p = await loadPatient("patient001", signal());
    expect(p.id).toBe("patient001");
    expect(p.card.pid).toBe("patient001");
    expect(p.story.work).toHaveLength(3);
    expect(p.exercise?.rows[1]?.bpm).toBe(120);
    expect(p.rhythm?.frames).toBe(3);
    expect(p.problems).toEqual([]);
  });

  it("returns the patient with problems filled when the exercise file is missing", async () => {
    replaced["exercise/patient001.json"] = null;
    const p = await loadPatient("patient001", signal());
    expect(p.exercise).toBeNull();
    expect(p.rhythm).not.toBeNull();
    expect(p.problems).toEqual(["No exercise table has been built for this patient."]);
  });

  it("names both optional files when both are missing", async () => {
    const p = await loadPatient("patient002", signal());
    expect(p.problems).toEqual([
      "No exercise table has been built for this patient.",
      "No computed rhythm has been built for this patient.",
    ]);
  });

  it('rejects a table whose version is not 1 with "This file was made by a different version"', async () => {
    replaced["exercise/patient001.json"] = JSON.stringify({ ...json("exercise/patient001.json"), version: 2 });
    const p = await loadPatient("patient001", signal());
    expect(p.exercise).toBeNull();
    expect(p.problems).toEqual(["The exercise table was not used. This file was made by a different version."]);
  });

  it("a truncated JSON gives a sentence, not a stack trace", async () => {
    replaced["exercise/patient001.json"] = '{"version": 1, "pid": "pati';
    const p = await loadPatient("patient001", signal());
    expect(p.problems).toEqual(["The exercise table was not used. The file is damaged or only partly written."]);
  });

  it.each([
    ["a number that overflows", (t: string) => t.replace('"bpm": 120', '"bpm": 1e999')],
    ["a missing number", (t: string) => t.replace('"bpm": 120', '"bpm": null')],
    ["no rows", (t: string) => JSON.stringify({ ...(JSON.parse(t) as object), rows: [] })],
    ["rows out of order", (t: string) => t.replace('"o2_l_min": 1.2', '"o2_l_min": 0.1')],
    ["another patient's table", (t: string) => t.replace('"pid": "patient001"', '"pid": "patient002"')],
  ])("does not use an exercise table with %s", async (_, spoil) => {
    replaced["exercise/patient001.json"] = spoil(new TextDecoder().decode(fixture("exercise/patient001.json")!));
    const p = await loadPatient("patient001", signal());
    expect(p.exercise).toBeNull();
    expect(p.problems).toHaveLength(1);
    expect(p.problems[0]).toMatch(/^The exercise table was not used\. [A-Z].*\.$/);
  });

  it("does not use a rhythm whose loop starts after its last frame", async () => {
    replaced["exercise/patient001-rhythm.json"] = JSON.stringify({ ...json("exercise/patient001-rhythm.json"), loop_from: 3 });
    const p = await loadPatient("patient001", signal());
    expect(p.rhythm).toBeNull();
    expect(p.problems).toHaveLength(1);
  });

  it("does not use a rhythm from another version", async () => {
    replaced["exercise/patient001-rhythm.json"] = JSON.stringify({ ...json("exercise/patient001-rhythm.json"), version: 2 });
    const p = await loadPatient("patient001", signal());
    expect(p.rhythm).toBeNull();
    expect(p.problems).toEqual(["The computed rhythm was not used. This file was made by a different version."]);
  });

  it("reads height and weight from the result file, and does without them", async () => {
    expect((await loadPatient("patient001", signal())).size).toEqual({ heightCm: 170, weightKg: 70 });
    replaced["patient001/bundle.json"] = JSON.stringify({ patient: { pid: "patient002", height_cm: 170, weight_kg: 70 } });
    const p = await loadPatient("patient001", signal());
    expect(p.size).toBeNull();
    expect(p.problems).toHaveLength(1);
    expect(p.problems[0]).toMatch(/^The file with the patient's height and weight was not used/);
  });

  it("refuses a heart file whose scan warnings are not words", async () => {
    const file = json("real_heart/patient001.json");
    for (const bad of [[3], [null], [{ text: "x" }], "x"]) {
      replaced["real_heart/patient001.json"] = JSON.stringify({ ...file, card: { ...(file.card as object), scanWarnings: bad } });
      await expect(loadPatient("patient001", signal())).rejects.toThrow("could not be used");
    }
    replaced["real_heart/patient001.json"] = JSON.stringify({ ...file, card: { ...(file.card as object), scanWarnings: ["A slice is missing."] } });
    await expect(loadPatient("patient001", signal())).resolves.toBeTruthy();
  });

  it("a missing heart file is an error for that patient only", async () => {
    replaced["real_heart/patient001.json"] = null;
    await expect(loadPatient("patient001", signal())).rejects.toThrow("The heart file for Patient 001 is missing.");
    await expect(loadPatient("patient002", signal())).resolves.toMatchObject({ id: "patient002" });
  });

  it("a half-written heart file is an error in words", async () => {
    replaced["real_heart/patient001.json"] = '{"name": "patient0';
    await expect(loadPatient("patient001", signal())).rejects.toThrow(
      "The heart file for Patient 001 could not be used. The file is damaged or only partly written.",
    );
  });

  it("refuses a heart file with no story", async () => {
    replaced["real_heart/patient001.json"] = JSON.stringify({ ...json("real_heart/patient001.json"), story: undefined });
    await expect(loadPatient("patient001", signal())).rejects.toThrow("The heart file for Patient 001 could not be used.");
  });

  it("asks for nothing when the id is not a training patient", async () => {
    await expect(loadPatient("patient101", signal())).rejects.toThrow("not a patient");
    await expect(loadPatient("../studies", signal())).rejects.toThrow("not a patient");
    expect(asked).toEqual([]);
  });

  it("an aborted load never replaces a newer one", async () => {
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    // A server that ignores the abort signal and answers the first patient late.
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("patient001")) await gate;
      return serve(url);
    });
    let shown: string | null = null;
    const show = (p: { id: string }) => (shown = p.id);
    const first = new AbortController();
    const old = loadPatient("patient001", first.signal).then(show);
    first.abort();
    await loadPatient("patient002", signal()).then(show);
    release();
    await expect(old).rejects.toMatchObject({ name: "AbortError" });
    expect(shown).toBe("patient002");
  });
});

describe("loadHeart", () => {
  it("reads the plain heart file in development", async () => {
    const heart = await loadHeart("patient001", "rest", signal());
    expect(heart.buffer.byteLength).toBe(40);
    expect(new Float32Array(heart.buffer, 0, 9)[8]).toBe(8);
    expect(asked).toContain("real_heart/patient001.bin");
  });

  it("unpacks the gzipped heart file in a build", async () => {
    vi.stubEnv("PROD", true);
    const plain = fixture("real_heart/patient001.bin")!;
    replaced["real_heart/patient001.bin.gz"] = new Uint8Array(gzipSync(plain));
    const heart = await loadHeart("patient001", "rest", signal());
    expect(new Uint8Array(heart.buffer)).toEqual(plain);
    expect(asked).toContain("real_heart/patient001.bin.gz");
  });

  it("copes with a server that has already unpacked it", async () => {
    vi.stubEnv("PROD", true);
    replaced["real_heart/patient001.bin.gz"] = fixture("real_heart/patient001.bin")!;
    expect((await loadHeart("patient001", "rest", signal())).buffer.byteLength).toBe(40);
  });

  it.each([
    ["cut short", () => fixture("real_heart/patient001.bin")!.slice(0, 20)],
    ["a cut-short gzip", () => new Uint8Array(gzipSync(fixture("real_heart/patient001.bin")!)).slice(0, 20)],
    ["holding a number that is not finite", () => {
      const bad = fixture("real_heart/patient001.bin")!.slice();
      new DataView(bad.buffer).setFloat32(0, Number.NaN, true);
      return bad;
    }],
  ])("refuses a heart file %s, in words", async (_, spoil) => {
    replaced["real_heart/patient001.bin"] = spoil();
    await expect(loadHeart("patient001", "rest", signal())).rejects.toThrow("The heart file for Patient 001 could not be used.");
  });

  it.each([
    ["a negative offset", [-4, 4, "u1", 1]],
    ["an offset between two bytes", [0.5, 4, "u1", 1]],
    ["a negative count", [36, -1, "u1", 1]],
    ["a count of one and a half", [36, 1.5, "u1", 1]],
  ])("refuses a heart description with %s", async (_, entry) => {
    const info = json("real_heart/patient001.json") as { meta: Record<string, unknown> };
    info.meta.heart_s = entry;
    replaced["real_heart/patient001.json"] = JSON.stringify(info);
    await expect(loadHeart("patient001", "rest", signal())).rejects.toThrow("The heart file for Patient 001 could not be used.");
    await expect(loadPatient("patient001", signal())).rejects.toThrow("The heart file for Patient 001 could not be used.");
  });

  it("asks for the attack heart only when the attack is wanted", async () => {
    await expect(loadHeart("patient001", "attack", signal())).rejects.toThrow("The attack heart file for Patient 001 is missing.");
    expect(asked[0]).toMatch(/^real_heart\/patient001-attack\./);
  });
});

describe("loadRhythm", () => {
  it("unpacks frames of the size its description gives", async () => {
    const p = await loadPatient("patient001", signal());
    const data = await loadRhythm("patient001", p.rhythm!, signal());
    expect(data.frames).toHaveLength(24);
    expect(data.frames[23]).toBe(230);
  });

  it("refuses frames that are cut short", async () => {
    const p = await loadPatient("patient001", signal());
    replaced["exercise/patient001-rhythm.bin.gz"] = new Uint8Array(gzipSync(new Uint8Array(23)));
    await expect(loadRhythm("patient001", p.rhythm!, signal())).rejects.toThrow("The computed rhythm was not used.");
  });
});

describe("loadHealthy", () => {
  it("returns the model", async () => {
    expect((await loadHealthy())?.peak_spread_bpm).toBe(10);
  });

  it.each([
    ["missing", null],
    ["half-written", '{"version": 1,'],
    ["from another version", '{"version": 9, "model": "x", "peak_spread_bpm": 1}'],
    ["holding an impossible number", '{"version": 1, "model": "x", "peak_spread_bpm": 1, "weights": [1e999]}'],
  ])("returns null when the file is %s", async (_, text) => {
    replaced["exercise/healthy.json"] = text;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await loadHealthy()).toBeNull();
  });
});
