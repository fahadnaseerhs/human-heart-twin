// Static server for the smoke test: `npm run dev` then open http://localhost:5173
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".glb": "model/gltf-binary", ".css": "text/css" };

createServer(async (req, res) => {
  // Dev-only: POST /__save/<name>.png writes the body into reports/figures/.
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
  const path = normalize(join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)));
  const file = path.endsWith("/") ? join(path, "index.html") : path;
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(5173, () => console.log("viewer on http://localhost:5173"));
