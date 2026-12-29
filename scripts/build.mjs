// Salin file statis ke dist/ dan cek tidak ada file game/BIOS besar yang ikut terbawa.
import { cp, mkdir, rm, readdir, stat } from "node:fs/promises";
import { join, extname } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const out = join(root, "dist");
const entries = ["index.html", "styles.css", "src", "README.md", "package.json"];

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const entry of entries) {
  await cp(join(root, entry), join(out, entry), { recursive: true });
}

// Pengaman: tolak file game/BIOS berhak cipta masuk ke folder publik.
const forbidden = new Set([".bin", ".cue", ".iso", ".img", ".chd", ".pbp", ".m3u", ".ccd", ".toc", ".mdf", ".zip", ".7z", ".rar"]);
const problems = [];
async function walk(dir) {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, item.name);
    if (item.isDirectory()) {
      await walk(full);
      continue;
    }
    const ext = extname(item.name).toLowerCase();
    const size = (await stat(full)).size;
    if (forbidden.has(ext) && size > 0) problems.push(full);
    if (item.name.includes("scph") || item.name.includes("bios")) problems.push(full);
  }
}
await walk(out);

if (problems.length) {
  console.error("Build gagal: file game/BIOS tidak boleh ikut ter-bundle:\n" + problems.join("\n"));
  process.exit(1);
}
console.log("Build statis selesai: dist/ siap di-deploy.");
