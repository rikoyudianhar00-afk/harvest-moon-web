// Utilitas untuk membaca dan memeriksa file .cue (CDRWIN cue sheet).

const FILE_LINE = /^(\s*FILE\s+)(?:"([^"]+)"|(.+?))(\s+(?:BINARY|MOTOROLA|AIFF|WAVE|MP3)\s*)$/i;
const TRACK_LINE = /^\s*TRACK\s+\d+\s+\S+/i;

/** Ambil nama file dasar (buang folder dan pemisah Windows). */
export function baseName(path) {
  const parts = String(path).split(/[\\/]/);
  return parts[parts.length - 1].trim();
}

/** Nama kunci pembanding: huruf kecil, tanpa spasi berlebih. */
export function fileKey(name) {
  return baseName(name).toLowerCase();
}

/** Decode isi .cue. Coba UTF-8 dulu, lalu Windows-1252 untuk cue lama. */
export function decodeCue(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  if (!utf8.includes("\uFFFD")) return utf8;
  try {
    return new TextDecoder("windows-1252").decode(bytes);
  } catch {
    return utf8;
  }
}

/** Ambil daftar FILE yang dirujuk cue (urutan dipertahankan, duplikat dibuang). */
export function parseCueRefs(text) {
  const refs = [];
  const seen = new Set();
  for (const line of String(text).split(/\r?\n/)) {
    const match = line.match(FILE_LINE);
    if (!match) continue;
    const raw = baseName(match[2] ?? match[3] ?? "");
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push(raw);
  }
  return refs;
}

export function countTracks(text) {
  return String(text).split(/\r?\n/).filter((line) => TRACK_LINE.test(line)).length;
}

/**
 * Cocokkan isi cue dengan file .bin yang dipilih pengguna.
 * @param {string} cueText
 * @param {Map<string, {name: string}>} binMap kunci fileKey(nama) -> file
 * @returns {{refs: string[], present: Map<string,string>, missing: string[], error: string|null}}
 */
export function matchCue(cueText, binMap) {
  const refs = parseCueRefs(cueText);
  if (!refs.length) {
    return {
      refs,
      present: new Map(),
      missing: [],
      error: "File .cue tidak berisi baris FILE. Cue ini tidak bisa dipakai.",
    };
  }
  const present = new Map();
  const missing = [];
  for (const ref of refs) {
    const key = ref.toLowerCase();
    const hit = binMap.get(key);
    if (hit) present.set(key, hit.name);
    else missing.push(ref);
  }
  return { refs, present, missing, error: null };
}

/** Tulis ulang baris FILE di cue supaya menunjuk nama .bin yang benar-benar ada. */
export function normalizeCue(cueText, present) {
  return String(cueText)
    .split(/\r?\n/)
    .map((line) => {
      const match = line.match(FILE_LINE);
      if (!match) return line;
      const ref = baseName(match[2] ?? match[3] ?? "").toLowerCase();
      const actual = present.get(ref) ?? match[2] ?? match[3];
      return `${match[1]}"${actual}"${match[4]}`;
    })
    .join("\n");
}

/** Tebak nama BIOS yang dipakai core PS1. Harvest Moon BTN (NTSC-U) memakai seri 5501. */
export function biosFileName(originalName) {
  const base = baseName(originalName).toLowerCase();
  if (/^scph-?5500\.bin$/.test(base)) return "scph5500.bin";
  if (/^scph-?5501\.bin$/.test(base)) return "scph5501.bin";
  if (/^scph-?5502\.bin$/.test(base)) return "scph5502.bin";
  return "scph5501.bin";
}
