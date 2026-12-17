// Local preview of the site, the /admin dashboard and its API, without a Vercel account.
// Uses an in-memory Postgres (PGlite) and DRY_RUN, so nothing is stored or emailed.
//   npm install && npm run dev   ->  http://localhost:3000/admin
// Settings come from .env.local if it exists (see .env.example).
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "../lib/outreach.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const env = {
  ADMIN_EMAIL: "admin@example.com",
  ADMIN_PASSWORD: "change-me",
  SESSION_SECRET: "local-development-secret",
  DRY_RUN: "1",
  PGLITE: "1",
  ...process.env,
};
const envFile = join(root, ".env.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".json": "application/json", ".csv": "text/csv; charset=utf-8", ".txt": "text/plain", ".xml": "application/xml",
  ".webmanifest": "application/manifest+json" };

async function serveStatic(pathname, res) {
  let file = normalize(join(root, decodeURIComponent(pathname)));
  if (!file.startsWith(root)) return false;
  try {
    let s = await stat(file);
    if (s.isDirectory()) { file = join(file, "index.html"); s = await stat(file); }
  } catch {
    try { file += ".html"; await stat(file); } catch { return false; }
  }
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
  res.end(await readFile(file));
  return true;
}

const port = Number(process.env.PORT) || 3000;
createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/u/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
    const response = await handle(request, env, url.pathname);
    const headers = {};
    response.headers.forEach((v, k) => { headers[k] = v; });
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }
  if (!(await serveStatic(url.pathname, res))) {
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    res.end(await readFile(join(root, "404.html")));
  }
}).listen(port, () => console.log(`Start Growth: http://localhost:${port}  ·  admin: http://localhost:${port}/admin  (${env.ADMIN_EMAIL})`));
