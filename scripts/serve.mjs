// Server statis kecil untuk mencoba hasil build secara lokal.
// Ikut menyajikan /api/gamebanana memakai fungsi serverless yang sama dengan Vercel.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";

const dir = resolve(process.argv[2] || "dist");
const port = Number(process.argv[3] || process.env.PORT || 4173);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

let apiHandler = null;
try {
  const mod = await import("../api/gamebanana.js");
  apiHandler = mod.default;
} catch {
  /* fungsi API tidak tersedia; server statis tetap jalan */
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const urlPath = decodeURIComponent(url.pathname);
    if (urlPath === "/api/gamebanana" && apiHandler) {
      await apiHandler(req, res);
      return;
    }
    let file = normalize(join(dir, urlPath));
    if (!file.startsWith(dir)) throw new Error("forbidden");
    let info = await stat(file).catch(() => null);
    if (info?.isDirectory()) {
      file = join(file, "index.html");
      info = await stat(file).catch(() => null);
    }
    if (!info) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
    res.end(await readFile(file));
  } catch {
    res.writeHead(500, { "content-type": "text/plain" });
    res.end("Server error");
  }
}).listen(port, "0.0.0.0", () => {
  console.log(`Server statis: http://localhost:${port} (folder: ${dir})`);
});
