import test from "node:test";
import assert from "node:assert/strict";
import { decodeCue, matchCue, normalizeCue, countTracks, biosFileName, baseName, fileKey } from "../src/cue.js";
import { createZip } from "../src/zip.js";
import { parsePpf, applyPpfToBytes, applyPpfToBlob } from "../src/ppf.js";
import { classifyModFile, makeModRecord, applyModsToGame } from "../src/mods.js";
import { PRESETS, loadPreset, savePreset, buildDefaultOptions, defaultPresetId } from "../src/performance.js";
import {
  PS_BUTTONS,
  DEFAULT_KEYBOARD,
  DEFAULT_GAMEPAD,
  loadMapping,
  saveMapping,
  defaultMapping,
  normalizeKey,
  keyLabel,
  padButtonLabel,
  STORAGE_KEY as MAPPING_KEY,
} from "../src/mapping.js";
import handler, { fetchGameBananaData, normalizeMod, stripHtml } from "../api/gamebanana.js";

/* ---------- cue.js ---------- */

const SAMPLE_CUE = `FILE "Harvest Moon (USA).bin" BINARY\r\n  TRACK 01 MODE2/2352\r\n    INDEX 01 00:00:00\r\n  TRACK 02 AUDIO\r\n    INDEX 00 12:34:56\r\n    INDEX 01 12:36:00\r\n`;

test("decodeCue membaca teks cue", () => {
  const bytes = new TextEncoder().encode(SAMPLE_CUE);
  assert.match(decodeCue(bytes.buffer), /TRACK 02 AUDIO/);
});

test("decodeCue mengurai UTF-16", () => {
  const text = 'FILE "Game.bin" BINARY\n  TRACK 01 MODE2/2352\n';
  const buf = Buffer.from("\ufeff" + text, "utf16le");
  const out = decodeCue(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.match(out, /TRACK 01 MODE2\/2352/);
});

test("matchCue menemukan file yang ada dan yang kurang", () => {
  const result = matchCue(SAMPLE_CUE, new Map([["harvest moon (usa).bin", { name: "Harvest Moon (USA).bin" }]]));
  assert.equal(result.error, undefined);
  assert.deepEqual(result.refs, ["Harvest Moon (USA).bin"]);
  assert.deepEqual(result.missing, []);
  assert.equal(result.present.get("harvest moon (usa).bin").name, "Harvest Moon (USA).bin");
});

test("matchCue melaporkan file yang kurang", () => {
  const cue = 'FILE "a.bin" BINARY\n  TRACK 01 MODE2/2352\nFILE "b.bin" BINARY\n  TRACK 02 AUDIO\n';
  const result = matchCue(cue, new Map([["a.bin", { name: "a.bin" }]]));
  assert.deepEqual(result.missing, ["b.bin"]);
});

test("matchCue menolak cue tanpa FILE", () => {
  const result = matchCue("TRACK 01 MODE2/2352\n", new Map());
  assert.match(result.error, /FILE/);
});

test("matchCue melaporkan bentuk FILE yang tidak didukung", () => {
  const result = matchCue('FILE "game.bin" WAVE\n  TRACK 01 AUDIO\n', new Map([["game.bin", { name: "game.bin" }]]));
  assert.match(result.error, /BINARY/);
});

test("normalizeCue membuang FILE yang tidak ada, menyamakan nama file, dan mempertahankan baris lain", () => {
  const cue = [
    'FILE "Game (USA).bin" BINARY',
    "  TRACK 01 MODE2/2352",
    "    INDEX 01 00:00:00",
    '    FILE "Missing.bin" BINARY',
    "  TRACK 02 AUDIO",
    "    INDEX 01 01:00:00",
  ].join("\n");
  const present = new Map([
    ["game (usa).bin", { name: "Game (USA).bin" }],
    ["missing.bin", { name: "Missing.bin" }],
  ]);
  // missing.bin dianggap tidak ada karena tidak disertakan di result.present
  present.delete("missing.bin");
  const out = normalizeCue(cue, present);
  assert.match(out, /^FILE "Game \(USA\)\.bin" BINARY\n/);
  assert.match(out, /TRACK 01 MODE2\/2352/);
  assert.doesNotMatch(out, /Missing\.bin/);
  assert.match(out, /TRACK 02 AUDIO/);
});

test("normalizeCue mempertahankan FILE yang ada dengan nama asli", () => {
  const cue = 'FILE "Game.bin" BINARY\n  TRACK 01 MODE2/2352\n';
  const present = new Map([["game.bin", { name: "Game.bin" }]]);
  assert.match(normalizeCue(cue, present), /^FILE "Game\.bin" BINARY/);
});

test("countTracks menghitung TRACK", () => {
  assert.equal(countTracks(SAMPLE_CUE), 2);
});

test("biosFileName memetakan nama BIOS ke nama yang dicari EmulatorJS", () => {
  assert.equal(biosFileName("scph5501.bin"), "scph5501.bin");
  assert.equal(biosFileName("SCPH1001.BIN"), "scph1001.bin");
  assert.equal(biosFileName("psx-bios.bin"), "scph5501.bin");
});

test("baseName dan fileKey menormalkan path dan huruf besar-kecil", () => {
  assert.equal(baseName("C:\\Games\\Harvest Moon (USA).BIN"), "Harvest Moon (USA).BIN");
  assert.equal(fileKey("C:\\Games\\Harvest Moon (USA).BIN"), "harvest moon (usa).bin");
});

/* ---------- zip.js (sanity) ---------- */

test("createZip menghasilkan arsip ZIP yang bisa dibaca kembali", async () => {
  const files = [
    { name: "game.cue", blob: new Blob(["FILE \"game.bin\" BINARY\n"]) },
    { name: "game.bin", blob: new Blob([new Uint8Array([1, 2, 3, 4, 5])]) },
  ];
  const zip = await createZip(files);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  // Signature lokal file header
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);
  assert.ok(bytes.length > 20);
});

/* ---------- ppf.js ---------- */

function makePpf(version, records, { desc = "Test patch", undo = false } = {}) {
  const bytes = [];
  const pushAscii = (text) => {
    for (const ch of text) bytes.push(ch.charCodeAt(0));
  };
  const headerSize = version === 3 ? 60 : 56;
  const header = new Uint8Array(headerSize);
  header.set(Buffer.from(`PPF${version}0`, "ascii"), 0);
  header.set(Buffer.from(desc, "ascii").subarray(0, 50), 6);
  if (version === 3) {
    header[57] = 0; // tanpa validasi file ID
    header[58] = undo ? 1 : 0;
    header[59] = 0;
  }
  bytes.push(...header);
  if (version === 2) bytes.push(...new Array(1024).fill(0));
  for (const rec of records) {
    if (version === 3) {
      const off = BigInt(rec.offset);
      for (let i = 0; i < 8; i++) bytes.push(Number((off >> BigInt(8 * i)) & 255n));
    } else {
      const off = rec.offset >>> 0;
      bytes.push(off & 255, (off >>> 8) & 255, (off >>> 16) & 255, (off >>> 24) & 255);
    }
    bytes.push(rec.data.length);
    bytes.push(...rec.data);
    if (undo) bytes.push(...(rec.undo || new Array(rec.data.length).fill(0)));
  }
  if (version === 3) bytes.push(...Buffer.from("@BEGIN_FILE_ID.DIZ", "ascii"));
  return { bytes: new Uint8Array(bytes), header, pushAscii };
}

test("parsePpf membaca PPF 1.0 dan applyPpfToBytes menerapkan perubahannya", () => {
  const { bytes } = makePpf(1, [{ offset: 4, data: [9, 9] }, { offset: 10, data: [7] }]);
  const patch = parsePpf(bytes);
  assert.equal(patch.version, 1);
  assert.equal(patch.description, "Test patch");
  assert.equal(patch.records.length, 2);
  const base = new Uint8Array(16).fill(1);
  const out = applyPpfToBytes(base, bytes);
  assert.equal(out[0], 1);
  assert.deepEqual([...out.slice(4, 6)], [9, 9]);
  assert.equal(out[10], 7);
  assert.equal(out[14], 1);
});

test("parsePpf membaca PPF 2.0 dengan undo data", () => {
  const { bytes } = makePpf(2, [{ offset: 2, data: [5, 6], undo: [1, 1] }], { undo: true });
  const patch = parsePpf(bytes);
  assert.equal(patch.version, 2);
  assert.equal(patch.records.length, 1);
  assert.deepEqual([...patch.records[0].data], [5, 6]);
  assert.deepEqual([...patch.records[0].undo], [1, 1]);
});

test("parsePpf membaca PPF 3.0 dan berhenti di penanda FILE_ID", () => {
  const { bytes } = makePpf(3, [{ offset: 3, data: [8], undo: [0] }], { undo: true });
  const patch = parsePpf(bytes);
  assert.equal(patch.version, 3);
  assert.equal(patch.records.length, 1);
  assert.equal(applyPpfToBytes(new Uint8Array(8), bytes)[3], 8);
  assert.equal(patch.description, "Test patch");
});

test("parsePpf menolak file yang bukan PPF", () => {
  assert.throws(() => parsePpf(new Uint8Array(60)), /bukan patch PPF/);
  assert.throws(() => parsePpf(new Uint8Array(10)), /terlalu pendek/);
});

test("applyPpfToBlob menghasilkan isi yang sama dengan applyPpfToBytes", async () => {
  const { bytes } = makePpf(3, [{ offset: 0, data: [1, 2, 3] }, { offset: 8, data: [9, 8] }]);
  const base = new Uint8Array([0, 0, 0, 0, 4, 4, 4, 4, 0, 0, 0, 0]);
  const out = await applyPpfToBlob(new Blob([base]), bytes);
  const result = new Uint8Array(await out.blob.arrayBuffer());
  assert.deepEqual([...result], [1, 2, 3, 0, 4, 4, 4, 4, 9, 8, 0, 0]);
  assert.equal(out.records, 2);
  assert.equal(out.version, 3);
  assert.equal(result.length, base.length);
});

test("applyPpfToBlob menolak patch yang di luar ukuran file", async () => {
  const { bytes } = makePpf(1, [{ offset: 20, data: [1] }]);
  await assert.rejects(() => applyPpfToBlob(new Blob([new Uint8Array(10)]), bytes), /tidak cocok/);
});

/* ---------- mods.js ---------- */

test("classifyModFile mengenali PPF sebagai didukung", () => {
  const info = classifyModFile("Patch Terjemahan.PPF");
  assert.equal(info.kind, "ppf");
  assert.equal(info.compatible, true);
  assert.match(info.reason, /PPF/);
});

test("classifyModFile menandai mod PC tidak kompatibel dengan pesan jelas", () => {
  for (const name of ["setup.exe", "patch.dll", "data.pak", "mod.jar", "halo.psarc"]) {
    const info = classifyModFile(name);
    assert.equal(info.compatible, false, name);
    assert.equal(info.kind, "pc", name);
    assert.match(info.reason, /Tidak kompatibel dengan versi PS1\/browser/, name);
  }
});

test("classifyModFile menandai texture pack, arsip, dan file tak dikenal tidak didukung", () => {
  assert.equal(classifyModFile("hd.png").kind, "texture");
  assert.equal(classifyModFile("hd.png").compatible, false);
  assert.match(classifyModFile("hd.png").reason, /tidak kompatibel dengan versi PS1\/browser/i);
  assert.equal(classifyModFile("mod.zip").kind, "archive");
  assert.equal(classifyModFile("readme.txt").compatible, false);
});

test("classifyModFile menjelaskan .bin/.cue hasil modifikasi", () => {
  const info = classifyModFile("Harvest Moon (USA).bin");
  assert.equal(info.kind, "disc");
  assert.equal(info.compatible, false);
  assert.match(info.reason, /\.bin\/\.cue hasil modifikasi/);
  assert.match(info.reason, /Ganti file/);
});

test("makeModRecord: PPF aktif, mod PC tidak aktif", () => {
  const ppf = makeModRecord(new Blob([new Uint8Array(80)], { name: "x.ppf" }), "m1");
  const exe = makeModRecord(new Blob([new Uint8Array(10)], { name: "Setup.exe" }), "m2");
  assert.equal(ppf.id, "m1");
  assert.equal(ppf.enabled, true);
  assert.equal(exe.enabled, false);
  assert.equal(exe.compatible, false);
  assert.match(exe.reason, /Tidak kompatibel dengan versi PS1\/browser/);
});

test("applyModsToGame menerapkan PPF aktif ke .bin pertama dan melaporkan yang dilewati", async () => {
  const { bytes } = makePpf(1, [{ offset: 2, data: [7, 7] }]);
  const binBytes = new Uint8Array([1, 2, 3, 4, 5]);
  const cueBlob = new Blob(['FILE "game.bin" BINARY\n  TRACK 01 MODE2/2352\n']);
  const files = [
    { name: "game.cue", role: "cue", blob: cueBlob },
    { name: "game.bin", role: "bin", blob: new Blob([binBytes]) },
  ];
  const mods = [
    { id: "ppf1", fileName: "patch.ppf", kind: "ppf", compatible: true, enabled: true, blob: new Blob([bytes]) },
    { id: "exe1", fileName: "setup.exe", kind: "pc", compatible: false, enabled: true, blob: new Blob([new Uint8Array(4)]), reason: "Tidak kompatibel dengan versi PS1/browser." },
    { id: "ppf2", fileName: "off.ppf", kind: "ppf", compatible: true, enabled: false, blob: new Blob([bytes]) },
  ];
  const out = await applyModsToGame(files, mods);
  assert.equal(out.applied.length, 1);
  assert.equal(out.applied[0].name, "patch.ppf");
  assert.equal(out.applied[0].records, 1);
  assert.equal(out.skipped.length, 1);
  assert.match(out.skipped[0].reason, /Tidak kompatibel/);
  const resultBin = new Uint8Array(await out.files[1].blob.arrayBuffer());
  assert.deepEqual([...resultBin], [1, 2, 7, 7, 5]);
  // File asli tidak berubah.
  assert.deepEqual([...new Uint8Array(await files[1].blob.arrayBuffer())], [1, 2, 3, 4, 5]);
});

test("applyModsToGame tanpa mod aktif mengembalikan file apa adanya", async () => {
  const files = [{ name: "game.bin", role: "bin", blob: new Blob([new Uint8Array([1, 2])]) }];
  const out = await applyModsToGame(files, []);
  assert.deepEqual(out.applied, []);
  assert.equal(out.files, files);
});

/* ---------- performance.js ---------- */

function memStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
  };
}

test("PRESETS: low memakai pcsx_rearmed dengan opsi hemat; high memakai mednafen_psx_hw 2x", () => {
  assert.equal(PRESETS.low.core, "pcsx_rearmed");
  assert.equal(PRESETS.high.core, "mednafen_psx_hw");
  const low = buildDefaultOptions("low");
  assert.equal(low.retroarch_core, "pcsx_rearmed");
  assert.equal(low.shader, "disabled");
  assert.equal(low.vsync, "disabled");
  assert.equal(low.fps, "hide");
  assert.equal(low.pcsx_rearmed_frameskip_type, "Auto (Threshold)");
  assert.equal(low.pcsx_rearmed_frameskip_threshold, "45");
  assert.equal(low.pcsx_rearmed_dithering, "disabled");
  assert.equal(low.pcsx_rearmed_spu_reverb, "disabled");
  const high = buildDefaultOptions("high");
  assert.equal(high.retroarch_core, "mednafen_psx_hw");
  assert.equal(high.beetle_psx_hw_internal_resolution, "2x");
  assert.equal(high.shader, "disabled");
});

test("loadPreset/savePreset memakai localStorage dan default di perangkat sentuh", () => {
  const store = memStorage();
  assert.equal(savePreset("low", store), "low");
  assert.equal(loadPreset(store), "low");
  assert.equal(savePreset("high", store), "high");
  assert.equal(loadPreset(store), "high");
  // nilai tidak valid kembali ke default
  store.setItem("hmbtn-gfx", "turbo");
  assert.equal(loadPreset(store), defaultPresetId());
  // id preset tidak valid saat save -> default
  assert.equal(savePreset("nope", store), defaultPresetId());
});

/* ---------- mapping.js ---------- */

test("PS_BUTTONS mencakup 14 tombol PS1 tanpa input ganda", () => {
  assert.equal(PS_BUTTONS.length, 14);
  assert.equal(new Set(PS_BUTTONS.map((b) => b.input)).size, 14);
  assert.equal(new Set(PS_BUTTONS.map((b) => b.id)).size, 14);
});

test("default mapping keyboard dan gamepad lengkap untuk 14 tombol", () => {
  for (const btn of PS_BUTTONS) {
    assert.equal(typeof DEFAULT_KEYBOARD[btn.input], "string", "keyboard " + btn.input);
    assert.ok(DEFAULT_KEYBOARD[btn.input].length > 0);
    assert.equal(typeof DEFAULT_GAMEPAD[btn.input], "number", "gamepad " + btn.input);
  }
  // tidak ada dua tombol PS1 dengan tombol default yang sama
  assert.equal(new Set(Object.values(DEFAULT_KEYBOARD)).size, 14);
  assert.equal(new Set(Object.values(DEFAULT_GAMEPAD)).size, 14);
});

test("mapping disimpan dan dibaca dari localStorage", () => {
  const store = memStorage();
  const map = defaultMapping();
  map.keyboard[0] = "k";
  map.gamepad[0] = 5;
  saveMapping(map, store);
  assert.ok(store.getItem(MAPPING_KEY));
  const loaded = loadMapping(store);
  assert.equal(loaded.keyboard[0], "k");
  assert.equal(loaded.gamepad[0], 5);
  assert.equal(loaded.keyboard[1], DEFAULT_KEYBOARD[1]);
});

test("loadMapping tahan terhadap data rusak dan mengisi tombol yang hilang", () => {
  const store = memStorage({ [MAPPING_KEY]: "{bukan json" });
  assert.deepEqual(loadMapping(store), defaultMapping());
  store.setItem(MAPPING_KEY, JSON.stringify({ keyboard: { 0: "k" }, gamepad: { 0: 5 } }));
  const loaded = loadMapping(store);
  assert.equal(loaded.keyboard[0], "k");
  assert.equal(loaded.keyboard[9], DEFAULT_KEYBOARD[9]);
  assert.equal(loaded.gamepad[13], DEFAULT_GAMEPAD[13]);
});

test("normalizeKey, keyLabel, dan padButtonLabel", () => {
  assert.equal(normalizeKey(" "), "space");
  assert.equal(normalizeKey("Z"), "z");
  assert.equal(normalizeKey("ArrowUp"), "arrowup");
  assert.equal(keyLabel("arrowleft"), "←");
  assert.equal(keyLabel("enter"), "Enter");
  assert.equal(keyLabel("z"), "Z");
  assert.equal(keyLabel(""), "—");
  assert.equal(padButtonLabel(0), "Tombol 1");
  assert.equal(padButtonLabel(null), "—");
});

/* ---------- api/gamebanana.js ---------- */

test("stripHtml membersihkan tag dan entity", () => {
  assert.equal(stripHtml("<b>Halo</b> &amp; <i>dunia</i><br>baris"), "Halo & dunia baris");
  assert.equal(stripHtml("x".repeat(300), 20).length <= 20, true);
});

test("normalizeMod mengambil field penting dari record dan profile", () => {
  const mod = normalizeMod(
    { _idRow: 760608, _sProfileUrl: "https://gamebanana.com/mods/760608", _aGame: { _sName: "HM Animal Parade" }, _aRootCategory: { _sName: "Textures" }, _aSubmitter: { _sName: "Berny23" } },
    { _sText: "<p>Deskripsi <b>tebal</b></p>", _aGame: { _sName: "HM Animal Parade" }, _aRootCategory: { _sName: "Textures" }, _aSubmitter: { _sName: "Berny23" } },
  );
  assert.equal(mod.id, 760608);
  assert.equal(mod.name, "(tanpa nama)");
  assert.equal(mod.author, "Berny23");
  assert.equal(mod.category, "Textures");
  assert.equal(mod.game, "HM Animal Parade");
  assert.equal(mod.description, "Deskripsi tebal");
  assert.equal(mod.profileUrl, "https://gamebanana.com/mods/760608");
  assert.equal(mod.downloadUrl, "https://gamebanana.com/mods/760608");
});

test("fetchGameBananaData memakai API resmi dan tidak error saat sebagian permintaan gagal", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes("NameMatch")) {
      return {
        ok: true,
        json: async () => ({
          _aRecords: [
            { _idRow: 16983, _sName: "Harvest Moon: Tree of Tranquility", _sProfileUrl: "https://gamebanana.com/games/16983" },
            { _idRow: 16984, _sName: "Another Game", _sProfileUrl: "https://gamebanana.com/games/16984" },
          ],
        }),
      };
    }
    if (url.includes("/Mod/Index")) {
      return {
        ok: true,
        json: async () => ({
          _aRecords: [
            { _idRow: 1, _sModelName: "Mod", _sName: "Mod A", _aSubmitter: { _sName: "Ani" }, _aRootCategory: { _sName: "Gameplay" } },
            { _idRow: 2, _sModelName: "Mod", _sName: "Mod B" },
          ],
        }),
      };
    }
    return { ok: true, json: async () => ({ _sName: "Mod A", _sText: "<p>Isi A</p>" }) };
  };
  const data = await fetchGameBananaData({ fetchImpl });
  assert.equal(data.ok, true);
  assert.equal(data.dedicatedGamePage, false);
  assert.match(data.note, /belum punya halaman khusus Harvest Moon: Back to Nature/);
  assert.equal(data.mods.length, 2);
  assert.equal(data.mods[0].name, "Mod A");
  assert.equal(data.mods[0].author, "Ani");
  assert.equal(data.mods[0].category, "Gameplay");
  assert.equal(data.mods[0].description, "Isi A");
  assert.equal(data.mods[0].profileUrl, "https://gamebanana.com/mods/1");
  assert.equal(data.games.length, 1);
  assert.equal(data.games[0].modCount, 2);
  // Hanya game Harvest Moon yang dipakai; tidak ada scrape halaman HTML.
  assert.ok(calls.every((u) => u.startsWith("https://gamebanana.com/apiv11/")));
  assert.ok(!calls.some((u) => /Another%20Game|16984/.test(u)));
});

test("handler /api/gamebanana mengembalikan 502 dengan searchUrl saat fetch gagal", async () => {
  const headers = {};
  let body = "";
  const res = {
    statusCode: 0,
    setHeader: (k, v) => {
      headers[k.toLowerCase()] = v;
    },
    end: (chunk) => {
      body = chunk;
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("jaringan putus");
  };
  try {
    // Paksa cache kosong dengan refresh=1.
    await handler({ method: "GET", url: "/api/gamebanana?refresh=1" }, res);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(res.statusCode, 502);
  const data = JSON.parse(body);
  assert.equal(data.ok, false);
  assert.match(data.error, /jaringan putus/);
  assert.match(data.searchUrl, /gamebanana\.com\/search/);
});
