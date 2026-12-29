// Pembuat arsip ZIP sederhana (metode "store", tanpa kompresi) yang berjalan di browser.
// EmulatorJS membutuhkan .cue dan .bin dalam satu arsip supaya bisa memuat game multi-file.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** Hitung CRC32 dari Blob, dibaca per potongan agar hemat memori. */
export async function crc32Blob(blob, onChunk) {
  let crc = 0xffffffff;
  const CHUNK = 4 * 1024 * 1024;
  for (let offset = 0; offset < blob.size; offset += CHUNK) {
    const bytes = new Uint8Array(await blob.slice(offset, offset + CHUNK).arrayBuffer());
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    if (onChunk) onChunk(Math.min(blob.size, offset + CHUNK), blob.size);
    // Beri kesempatan UI bernapas di perangkat lambat.
    if (blob.size > CHUNK) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() / 2) & 0x1f);
  const day = (((date.getFullYear() - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { time, day };
}

function writer(size) {
  const buffer = new Uint8Array(size);
  const view = new DataView(buffer.buffer);
  let pos = 0;
  return {
    u16(v) {
      view.setUint16(pos, v, true);
      pos += 2;
    },
    u32(v) {
      view.setUint32(pos, v >>> 0, true);
      pos += 4;
    },
    bytes(b) {
      buffer.set(b, pos);
      pos += b.length;
    },
    done() {
      return buffer;
    },
  };
}

/**
 * Buat ZIP (store) dari daftar entri.
 * @param {{name: string, blob: Blob}[]} entries
 * @param {(info: {name: string, index: number, total: number, loaded: number, size: number}) => void} [onProgress]
 * @returns {Promise<Blob>}
 */
export async function createZip(entries, onProgress) {
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  const { time, day } = dosDateTime();
  let offset = 0;

  for (let index = 0; index < entries.length; index++) {
    const { name, blob } = entries[index];
    if (blob.size > 0xffffffff) throw new Error(`File terlalu besar untuk ZIP: ${name}`);
    const nameBytes = encoder.encode(name);
    const crc = await crc32Blob(blob, (loaded, size) => onProgress?.({ name, index, total: entries.length, loaded, size }));

    const local = writer(30 + nameBytes.length);
    local.u32(0x04034b50);
    local.u16(20);
    local.u16(0x0800); // nama file UTF-8
    local.u16(0); // metode: store
    local.u16(time);
    local.u16(day);
    local.u32(crc);
    local.u32(blob.size);
    local.u32(blob.size);
    local.u16(nameBytes.length);
    local.u16(0);
    local.bytes(nameBytes);
    parts.push(local.done(), blob);

    const dir = writer(46 + nameBytes.length);
    dir.u32(0x02014b50);
    dir.u16(20);
    dir.u16(20);
    dir.u16(0x0800);
    dir.u16(0);
    dir.u16(time);
    dir.u16(day);
    dir.u32(crc);
    dir.u32(blob.size);
    dir.u32(blob.size);
    dir.u16(nameBytes.length);
    dir.u16(0);
    dir.u16(0);
    dir.u16(0);
    dir.u16(0);
    dir.u32(0);
    dir.u32(offset);
    dir.bytes(nameBytes);
    central.push(dir.done());

    offset += 30 + nameBytes.length + blob.size;
    if (offset > 0xffffffff) throw new Error("Total ukuran file terlalu besar untuk satu arsip ZIP.");
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = writer(22);
  end.u32(0x06054b50);
  end.u16(0);
  end.u16(0);
  end.u16(entries.length);
  end.u16(entries.length);
  end.u32(centralSize);
  end.u32(offset);
  end.u16(0);

  return new Blob([...parts, ...central, end.done()], { type: "application/zip" });
}
