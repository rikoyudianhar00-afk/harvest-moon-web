// Pembaca dan penerap patch PPF (PlayStation Patch File) versi 1.0, 2.0, dan 3.0.
// Semua angka little endian, posisi dihitung dari awal file image.
// Referensi format: docs/FORMAT-PPF.md (aldirafa/PPFApplierNET).

const FILE_ID_START = "@BEGIN_FILE_ID.DIZ";

function readU32LE(bytes, pos) {
  return (bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 24)) >>> 0;
}

function readU64LE(bytes, pos) {
  const low = readU32LE(bytes, pos);
  const high = readU32LE(bytes, pos + 4);
  const value = high * 4294967296 + low;
  if (!Number.isSafeInteger(value)) throw new Error("Offset patch PPF terlalu besar.");
  return value;
}

function startsWithAscii(bytes, pos, text) {
  if (pos + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[pos + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function readDescription(bytes) {
  let text = "";
  for (let i = 6; i < 56 && i < bytes.length; i++) {
    const code = bytes[i];
    if (code === 0) break;
    text += code >= 32 && code < 127 ? String.fromCharCode(code) : " ";
  }
  return text.trim();
}

/**
 * Uraikan isi file PPF menjadi daftar record perubahan.
 * @param {Uint8Array} input
 */
export function parsePpf(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 56) throw new Error("File PPF terlalu pendek.");
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
  if (!/^PPF[123]0$/.test(magic)) throw new Error("File ini bukan patch PPF yang valid.");
  const version = Number(magic[3]);
  const description = readDescription(bytes);
  const records = [];

  let pos;
  let offsetSize;
  let hasUndo;
  if (version === 1) {
    pos = 56;
    offsetSize = 4;
    hasUndo = false;
  } else if (version === 2) {
    if (bytes.length < 1084) throw new Error("File PPF2 terlalu pendek.");
    pos = 56 + 4 + 1024;
    offsetSize = 4;
    hasUndo = true;
  } else {
    if (bytes.length < 60) throw new Error("File PPF3 terlalu pendek.");
    const hasValidation = bytes[57] !== 0;
    hasUndo = bytes[58] !== 0;
    pos = 60 + (hasValidation ? 1024 : 0);
    offsetSize = 8;
  }

  while (pos < bytes.length) {
    if (startsWithAscii(bytes, pos, FILE_ID_START)) break;
    if (pos + offsetSize + 1 > bytes.length) {
      // Sisa byte yang bukan record (misalnya penanda akhir) diabaikan.
      break;
    }
    const offset = offsetSize === 8 ? readU64LE(bytes, pos) : readU32LE(bytes, pos);
    pos += offsetSize;
    const length = bytes[pos];
    pos += 1;
    if (length === 0) continue;
    if (pos + length > bytes.length) throw new Error("Data patch PPF terpotong.");
    const data = bytes.slice(pos, pos + length);
    pos += length;
    let undo = null;
    if (hasUndo) {
      if (pos + length > bytes.length) throw new Error("Data undo patch PPF terpotong.");
      undo = bytes.slice(pos, pos + length);
      pos += length;
    }
    records.push({ offset, data, undo });
  }

  if (!records.length) throw new Error("Patch PPF tidak berisi perubahan.");
  return { version, description, records };
}

/**
 * Terapkan patch PPF ke sebuah Blob image tanpa menyalin seluruh image ke memori.
 * Hanya bagian yang berubah yang disalin; sisanya memakai potongan Blob asli.
 * @param {Blob} blob
 * @param {Uint8Array|ReturnType<typeof parsePpf>} ppfInput
 */
export async function applyPpfToBlob(blob, ppfInput) {
  const patch = ppfInput instanceof Uint8Array ? parsePpf(ppfInput) : ppfInput;
  const size = blob.size;
  for (const rec of patch.records) {
    if (rec.offset + rec.data.length > size) {
      throw new Error("Patch tidak cocok dengan file game (posisi patch di luar ukuran file).");
    }
  }
  const sorted = [...patch.records].sort((a, b) => a.offset - b.offset);
  const parts = [];
  let cursor = 0;
  let bytes = 0;
  for (const rec of sorted) {
    let offset = rec.offset;
    let data = rec.data;
    if (offset < cursor) {
      const skip = cursor - offset;
      if (skip >= data.length) continue;
      data = data.subarray(skip);
      offset = cursor;
    }
    if (offset > cursor) parts.push(blob.slice(cursor, offset));
    parts.push(new Blob([data]));
    cursor = offset + data.length;
    bytes += data.length;
  }
  if (cursor < size) parts.push(blob.slice(cursor));
  return {
    blob: new Blob(parts, { type: blob.type || "application/octet-stream" }),
    records: patch.records.length,
    bytes,
    version: patch.version,
  };
}

/**
 * Terapkan patch ke Uint8Array (dipakai untuk pengujian dan file kecil).
 * @param {Uint8Array} bytes
 * @param {Uint8Array} ppfBytes
 */
export function applyPpfToBytes(bytes, ppfBytes) {
  const patch = parsePpf(ppfBytes);
  const out = new Uint8Array(bytes);
  for (const rec of patch.records) {
    if (rec.offset + rec.data.length > out.length) {
      throw new Error("Patch tidak cocok dengan file game (posisi patch di luar ukuran file).");
    }
    out.set(rec.data, rec.offset);
  }
  return out;
}
