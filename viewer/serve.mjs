// Static server for Heart Digital Twin MVP v1 Clinical UI:
//   node viewer/serve.mjs   ->  http://localhost:5173
import { createServer } from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gz": "application/gzip",
  ".nii": "application/octet-stream",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const PORT = Number(process.env.PORT || 5173);

createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.url === "/studies.json") {
    const studies = join(root, "bundles", "studies");
    const ids = (await readdir(studies).catch(() => [])).filter(id => /^[a-f0-9]{64}$/.test(id));
    const entries = await Promise.all(ids.map(async id => ({
      id, verified: await stat(join(studies, id, "verification.json")).then(s => s.isFile(), () => false),
    })));
    res.writeHead(200, {"Content-Type":"application/json"}).end(JSON.stringify(entries));
    return;
  }
  if (req.method === "POST" && req.url.startsWith("/__save/")) {
    const name = decodeURIComponent(req.url.slice("/__save/".length));
    if (!/^[\w.-]+\.png$/.test(name)) { res.writeHead(400).end("bad name"); return; }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(root, "..", "reports", "figures", name), Buffer.concat(chunks));
    res.writeHead(200).end("saved");
    return;
  }

  const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  const resolved = normalize(join(root, pathname));
  const file = resolved.endsWith("\\") || resolved.endsWith("/") ? join(resolved, "index.html") : resolved;
  if (!file.startsWith(root)) { res.writeHead(403).end("forbidden"); return; }

  try {
    const body = await readFile(file);
    const ext = file.endsWith(".nii.gz") ? ".gz" : extname(file).toLowerCase();
    res.writeHead(200, {
      "Content-Type": types[ext] ?? "application/octet-stream",
      "Cache-Control": "no-store",
    }).end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("not found: " + pathname);
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Heart Digital Twin viewer running at http://127.0.0.1:${PORT}`));
