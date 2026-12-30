// Mod Manager: klasifikasi file mod, penerapan patch PPF ke file game saat boot.
// File mod pengguna disimpan di IndexedDB (store "mods"), tidak diunggah ke server.

import { applyPpfToBlob, parsePpf } from "./ppf.js";

const PC_EXTENSIONS = new Set([
  "exe", "dll", "msi", "bat", "cmd", "com", "sys", "so", "dylib", "jar", "apk", "dmg", "app",
  "pak", "psarc", "vpk", "big", "bdt", "abgb", "loc", "dat", "arc", "pck", "ucas", "utoc",
  "sh", "py", "lua", "js", "ts", "c", "cpp", "h",
]);
const ARCHIVE_EXTENSIONS = new Set(["zip", "rar", "7z", "tar", "gz", "xz"]);
const TEXTURE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "bmp", "tga", "dds", "ktx", "webp", "gif"]);
const DISC_EXTENSIONS = new Set(["bin", "cue", "iso", "img", "chd", "pbp", "m3u", "ccd", "toc", "mdf"]);

export function fileExtension(name) {
  const base = String(name || "").split(/[\\/]/).pop();
  const idx = base.lastIndexOf(".");
  return idx > 0 ? base.slice(idx + 1).toLowerCase() : "";
}

/**
 * Tentukan apakah file mod bisa dipakai di emulator PS1 di browser.
 * @param {string} fileName
 */
export function classifyModFile(fileName) {
  const ext = fileExtension(fileName);
  if (ext === "ppf") {
    return {
      kind: "ppf",
      compatible: true,
      reason: "Patch PPF (PlayStation). Diterapkan ke track data .bin saat game dimulai.",
    };
  }
  if (DISC_EXTENSIONS.has(ext)) {
    return {
      kind: "disc",
      compatible: false,
      reason:
        "File .bin/.cue hasil modifikasi dipakai lewat tombol \"Ganti file\" di halaman utama, bukan lewat Mod Manager. File ini tidak diterapkan sebagai mod.",
    };
  }
  if (TEXTURE_EXTENSIONS.has(ext)) {
    return {
      kind: "texture",
      compatible: false,
      reason:
        "Texture pack tidak didukung core PS1 yang tersedia di EmulatorJS (pcsx_rearmed dan mednafen_psx_hw), jadi tidak kompatibel dengan versi PS1/browser ini.",
    };
  }
  if (ARCHIVE_EXTENSIONS.has(ext)) {
    return {
      kind: "archive",
      compatible: false,
      reason:
        "Arsip ini tidak kompatibel dengan versi PS1/browser dan tidak bisa diterapkan langsung. Ekstrak dulu; hanya file .ppf yang didukung.",
    };
  }
  if (PC_EXTENSIONS.has(ext)) {
    return {
      kind: "pc",
      compatible: false,
      reason:
        "Tidak kompatibel dengan versi PS1/browser. Mod PC (.exe/.dll/.pak dan aset game PC) tidak bisa dimuat di emulator PS1.",
    };
  }
  return {
    kind: "unknown",
    compatible: false,
    reason: "Jenis file ini tidak dikenali dan tidak kompatibel dengan versi PS1/browser.",
  };
}

export function makeModRecord(file, id) {
  const info = classifyModFile(file.name);
  return {
    id: id || `mod-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    fileName: file.name,
    name: file.name.replace(/\.[^.]+$/, ""),
    size: file.size,
    ext: fileExtension(file.name),
    kind: info.kind,
    compatible: info.compatible,
    reason: info.reason,
    // Mod yang tidak kompatibel tidak bisa diaktifkan.
    enabled: info.compatible,
    blob: file,
    addedAt: Date.now(),
  };
}

function toUint8(input) {
  if (input instanceof Uint8Array) return input;
  if (input && input.bytes instanceof Uint8Array) return input.bytes;
  return new Uint8Array(input);
}

/**
 * Terapkan semua mod aktif yang didukung ke daftar file game sebelum dibuat ZIP.
 * Patch PPF diterapkan ke file .bin pertama (track data).
 * @param {{name: string, role?: string, blob: Blob}[]} files
 * @param {object[]} mods
 */
export async function applyModsToGame(files, mods) {
  const result = {
    files: files.map((f) => ({ ...f })),
    applied: [],
    skipped: [],
  };
  const list = Array.isArray(mods) ? mods : [];
  for (const mod of list) {
    if (mod.enabled && !mod.compatible) {
      result.skipped.push({ name: mod.fileName, reason: mod.reason || "tidak kompatibel dengan versi PS1/browser" });
    }
  }
  const ppfs = list.filter((mod) => mod.enabled && mod.compatible && mod.kind === "ppf");
  if (!ppfs.length) return result;

  const dataIndex = result.files.findIndex((f) => f.role === "bin" || /\.bin$/i.test(f.name));
  if (dataIndex < 0) {
    for (const mod of ppfs) {
      result.skipped.push({ name: mod.fileName, reason: "File .bin game tidak ditemukan." });
    }
    return result;
  }

  const target = result.files[dataIndex];
  let blob = target.blob;
  for (const mod of ppfs) {
    try {
      if (mod.blob && typeof mod.blob.arrayBuffer !== "function") {
        throw new Error("File mod tidak bisa dibaca.");
      }
      const raw = mod.blob ? new Uint8Array(await mod.blob.arrayBuffer()) : toUint8(mod);
      const patch = parsePpf(raw);
      const out = await applyPpfToBlob(blob, patch);
      blob = out.blob;
      result.applied.push({
        id: mod.id,
        name: mod.fileName,
        version: out.version,
        records: out.records,
        bytes: out.bytes,
      });
    } catch (error) {
      result.skipped.push({ name: mod.fileName, reason: error.message || String(error) });
    }
  }
  result.files[dataIndex] = {
    ...target,
    blob,
    size: blob.size,
    type: target.type || "application/octet-stream",
  };
  return result;
}
