import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, preview, type InlineConfig } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const web = fileURLToPath(new URL("../../", import.meta.url));
const SECRET = "made-up-secret-that-must-never-be-served";
const HELD_OUT = ["real_heart/patient101.json", "patient150/bundle.json", "exercise/patient101.json"];
let tmp: string;
const servers: { close(): Promise<void>; port: number }[] = [];

function fill(bundles: string) {
  cpSync(join(web, "tests/fixtures/made-up"), bundles, { recursive: true });
  for (const folder of ["studies", "physiology", "patient001/research"]) {
    mkdirSync(join(bundles, folder), { recursive: true });
    writeFileSync(join(bundles, folder, "bundle.json"), SECRET);
  }
  writeFileSync(join(bundles, "patient001/bundle.json"), '{"made_up": true}');
  // Held-out test patients (101 to 150): files are there, and must still never be served.
  for (const path of HELD_OUT) {
    mkdirSync(join(bundles, path, ".."), { recursive: true });
    writeFileSync(join(bundles, path), SECRET);
  }
  // Links that lead out of the folder, and into a blocked part of it.
  mkdirSync(join(tmp, "outside"), { recursive: true });
  writeFileSync(join(tmp, "outside", "bundle.json"), SECRET);
  symlinkSync(join(tmp, "outside"), join(bundles, "patient002"), "junction");
  symlinkSync(join(bundles, "studies"), join(bundles, "patient003"), "junction");
}

/** Sends the path exactly as written; fetch would tidy away the tricks. */
function get(port: number, path: string, method = "GET") {
  return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((done, fail) => {
    const req = request({ host: "127.0.0.1", port, path, method }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (c) => (body += c));
      res.on("end", () => done({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on("error", fail).end();
  });
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "hearttwin-web-"));
  writeFileSync(join(tmp, "secret.txt"), SECRET);
  const bundles = join(tmp, "bundles");
  fill(bundles);
  const dist = join(tmp, "dist");
  fill(join(dist, "bundles"));
  writeFileSync(join(dist, "index.html"), "<p>made up</p>");
  process.env.HEARTTWIN_BUNDLES = bundles;
  const common: InlineConfig = { root: web, configFile: join(web, "vite.config.ts"), logLevel: "silent" };
  const dev = await createServer({ ...common, server: { port: 0, strictPort: false } });
  await dev.listen();
  const built = await preview({ ...common, build: { outDir: dist }, preview: { port: 0, strictPort: false } });
  for (const s of [dev, built]) {
    const address = s.httpServer!.address() as AddressInfo;
    expect(address.address).toBe("127.0.0.1");
    servers.push({ port: address.port, close: () => s.close() });
  }
}, 60_000);

afterAll(async () => {
  for (const s of servers) await s.close();
  delete process.env.HEARTTWIN_BUNDLES;
  rmSync(tmp, { recursive: true, force: true });
});

describe.each([
  ["dev server", 0],
  ["preview server", 1],
])("%s", (_, which) => {
  const port = () => servers[which]!.port;

  it.each([
    "/bundles/real_heart/index.json",
    "/bundles/real_heart/patient001.json",
    "/bundles/real_heart/patient001.bin",
    "/bundles/exercise/patient001-rhythm.bin.gz",
    "/bundles/exercise/healthy.json",
    "/bundles/patient001/bundle.json",
  ])("serves %s", async (path) => {
    const res = await get(port(), path);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.headers["content-encoding"]).toBeUndefined();
  });

  it.each([
    "/bundles",
    "/bundles/",
    "/bundles/real_heart/",
    "/bundles/studies/bundle.json",
    "/bundles/physiology/bundle.json",
    "/bundles/patient001/research/bundle.json",
    "/bundles/patient002/bundle.json",
    "/bundles/patient003/bundle.json",
    "/bundles/../secret.txt",
    "/bundles/real_heart/../studies/bundle.json",
    "/bundles/real_heart/%2e%2e/studies/bundle.json",
    "/bundles/real_heart/%2E%2E%2Fstudies%2Fbundle.json",
    "/bundles/real_heart/..%2f..%2fsecret.txt",
    "/bundles/%252e%252e/secret.txt",
    "/bundles/..\\secret.txt",
    "/bundles/real_heart\\..\\studies\\bundle.json",
    "/bundles/..%5csecret.txt",
    "/bundles/%00",
    "/bundles/%",
    "/%62undles/studies/bundle.json",
    "/Bundles/studies/bundle.json",
  ])("refuses %s", async (path) => {
    const res = await get(port(), path);
    expect(res.status).toBe(404);
    expect(res.body).not.toContain(SECRET);
  });

  it.each(HELD_OUT)("never serves a held-out test patient: %s", async (path) => {
    const res = await get(port(), `/bundles/${path}`);
    expect(res.status).toBe(404);
    expect(res.body).not.toContain(SECRET);
  });

  it("does not leak through other ways of writing a path", async () => {
    const outside = join(tmp, "secret.txt").replaceAll("\\", "/");
    const tries = [
      `/@fs/${outside}`,
      `/@fs/${outside}?raw`,
      `//bundles/studies/bundle.json`,
      `/x/../bundles/studies/bundle.json`,
      `/%2e%2e/bundles/studies/bundle.json`,
      `/..%2f..%2fsecret.txt`,
      `/..\\..\\secret.txt`,
    ];
    for (const path of tries) expect((await get(port(), path)).body, path).not.toContain(SECRET);
  });

  it("allows only reading", async () => {
    expect((await get(port(), "/bundles/real_heart/index.json", "POST")).status).toBe(405);
  });
});
