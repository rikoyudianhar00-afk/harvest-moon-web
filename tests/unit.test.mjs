import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseCueRefs, matchCue, normalizeCue, decodeCue, biosFileName, baseName, countTracks } from "../src/cue.js";
import { createZip, crc32Blob } from "../src/zip.js";
import { parsePpf, applyPpfToBytes, applyPpfToBlob } from "../src/ppf.js";
import { classifyModFile, makeModRecord, applyModsToGame } from "../src/mods.js";
import { PRESETS, buildDefaultOptions, loadPreset, savePreset, getPreset } from "../src/performance.js";
import { normalizeKey, keyLabel, padButtonLabel, defaultMapping, loadMapping, saveMapping, STORAGE_KEY as MAP_KEY } from "../src/mapping.js";
import { stripHtml, normalizeMod, fetchGameBananaData } from "../api/gamebanana.js";
import handler from "../api/gamebanana.js";

const MULTI_CUE = `REM contoh
FILE "Harvest Moon (Track 1).bin" BINARY
  TRACK 01 MODE2/2352
    INDEX 01 00:00:00
FILE "Harvest Moon (Track 2).bin" BINARY
  TRACK 02 AUDIO
    INDEX 00 00:00:00
    INDEX 01 00:02:00
`;

test("parse cue multi-track mengambil semua FILE unik", () => {
  assert.deepEqual(parseCueRefs(MULTI_CUE), ["Harvest Moon (Track 1).bin", "Harvest Moon (Track 2).bin"]);
  assert.equal(countTracks(MULTI_CUE), 2);
  // dua TRACK yang menunjuk file sama hanya dihitung sekali
  const single = `FILE "a.bin" BINARY\n TRACK 01 MODE2/2352\nFILE "a.bin" BINARY\n TRACK 02 AUDIO\n`;
  assert.deepEqual(parseCueRefs(single), ["a.bin"]);
});

test("parse cue menangani FILE tanpa kutip dan path folder", () => {
  const cue = `FILE folder\\sub/Game Track.bin BINARY\n  TRACK 01 MODE1/2352\n`;
  assert.deepEqual(parseCueRefs(cue), ["Game Track.bin"]);
});

test("baseName membuang folder", () => {
  assert.equal(baseName("C:\\games\\Harvest Moon\\disc.bin"), "disc.bin");
  assert.equal(baseName("dir/sub/disc.bin"), "disc.bin");
});

test("matchCue melaporkan .bin yang kurang", () => {
  const bins = new Map([["harvest moon (track 1).bin", { name: "Harvest Moon (Track 1).bin" }]]);
  const result = matchCue(MULTI_CUE, bins);
  assert.equal(result.error, null);
  assert.deepEqual(result.missing, ["Harvest Moon (Track 2).bin"]);
  assert.equal(result.refs.length, 2);
});

test("matchCue lengkap dan tidak peka huruf besar", () => {
  const bins = new Map([
    ["harvest moon (track 1).bin", { name: "HARVEST MOON (TRACK 1).BIN" }],
    ["harvest moon (track 2).bin", { name: "harvest moon (track 2).bin" }],
  ]);
  const result = matchCue(MULTI_CUE, bins);
  assert.deepEqual(result.missing, []);
  const fixed = normalizeCue(MULTI_CUE, result.present);
  assert.match(fixed, /FILE "HARVEST MOON \(TRACK 1\)\.BIN" BINARY/);
  assert.match(fixed, /FILE "harvest moon \(track 2\)\.bin" BINARY/);
  assert.match(fixed, /TRACK 02 AUDIO/); // baris lain tidak berubah
});

test("cue tanpa FILE memberi error jelas", () => {
  const result = matchCue("REM kosong\n", new Map());
  assert.match(result.error, /tidak berisi baris FILE/);
});

test("decodeCue membaca UTF-8 dan Windows-1252", () => {
  assert.match(decodeCue(new TextEncoder().encode('FILE "é.bin" BINARY\n')), /é\.bin/);
  // 0xE9 = é di Windows-1252, bukan UTF-8 valid
  const bytes = Uint8Array.from([0x46, 0x49, 0x4c, 0x45, 0x20, 0x22, 0xe9, 0x2e, 0x62, 0x69, 0x6e, 0x22, 0x0a]);
  assert.match(decodeCue(bytes), /"é\.bin"/);
});

test("biosFileName menormalkan nama BIOS", () => {
  assert.equal(biosFileName("SCPH-5501.BIN"), "scph5501.bin");
  assert.equal(biosFileName("scph5502.bin"), "scph5502.bin");
  assert.equal(biosFileName("biosku.bin"), "scph5501.bin");
});

test("crc32Blob cocok dengan nilai standar", async () => {
  const blob = new Blob([new TextEncoder().encode("123456789")]);
  assert.equal(await crc32Blob(blob), 0xcbf43926);
});

test("createZip menghasilkan arsip ZIP valid berisi cue dan bin", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hmzip-"));
  try {
    const cueText = 'FILE "track 1.bin" BINARY\n  TRACK 01 MODE2/2352\n    INDEX 01 00:00:00\n';
    const zip = await createZip([
      { name: "game.cue", blob: new Blob([cueText]) },
      { name: "track 1.bin", blob: new Blob([new Uint8Array(70000).fill(7)]) },
    ]);
    const file = join(dir, "game.zip");
    writeFileSync(file, Buffer.from(await zip.arrayBuffer()));
    const list = execFileSync("unzip", ["-l", file], { encoding: "utf8" });
    assert.match(list, /game\.cue/);
    assert.match(list, /track 1\.bin/);
    execFileSync("unzip", ["-t", file], { stdio: "pipe" });
    const extracted = execFileSync("unzip", ["-p", file, "game.cue"], { encoding: "utf8" });
    assert.equal(extracted, cueText);
    // pastikan isi bin utuh
    const out = execFileSync("unzip", ["-p", file, "track 1.bin"], { maxBuffer: 1024 * 1024 });
    assert.equal(out.length, 70000);
    assert.equal(out[69999], 7);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- PPF ---------- */

function makePpf1(records, description = "Patch uji") {
  const header = Buffer.alloc(56, 0x20);
  header.write("PPF10", 0, "ascii");
  header.write(description, 6, "ascii");
  const parts = [header];
  for (const rec of records) {
    const head = Buffer.alloc(5);
    head.writeUInt32LE(rec.offset, 0);
    head[4] = rec.data.length;
    parts.push(head, Buffer.from(rec.data));
  }
  return Buffer.concat(parts);
}

function makePpf3(records, { undo = false, validation = false, footer = false } = {}) {
  const header = Buffer.alloc(60, 0);
  header.write("PPF30", 0, "ascii");
  header[5] = 0;
  header.write("Patch PPF3", 6, "ascii");
  header[56] = 0; // BIN
  header[57] = validation ? 1 : 0;
  header[58] = undo ? 1 : 0;
  const parts = [header];
  if (validation) parts.push(Buffer.alloc(1024, 0xaa));
  for (const rec of records) {
    const head = Buffer.alloc(9);
    head.writeUInt32LE(rec.offset, 0);
    head.writeUInt32LE(0, 4);
    head[8] = rec.data.length;
    parts.push(head, Buffer.from(rec.data));
    if (undo) parts.push(Buffer.alloc(rec.data.length, 0x11));
  }
  if (footer) {
    const text = "dibuat oleh tes";
    parts.push(Buffer.from("@BEGIN_FILE_ID.DIZ"), Buffer.from(text), Buffer.from("@END_FILE_ID.DIZ"));
    const len = Buffer.alloc(2);
    len.writeUInt16LE(text.length, 0);
    parts.push(len);
  }
  return Buffer.concat(parts);
}

test("PPF1: parse dan terapkan perubahan ke image", () => {
  const ppf = makePpf1([
    { offset: 16, data: Buffer.from("abc") },
    { offset: 40, data: Buffer.from([1, 2]) },
  ]);
  const patch = parsePpf(new Uint8Array(ppf));
  assert.equal(patch.version, 1);
  assert.equal(patch.description.startsWith("Patch uji"), true);
  assert.equal(patch.records.length, 2);
  const image = new Uint8Array(64).fill(0);
  const out = applyPpfToBytes(image, new Uint8Array(ppf));
  assert.equal(new TextDecoder().decode(out.slice(16, 19)), "abc");
  assert.deepEqual([...out.slice(40, 42)], [1, 2]);
  assert.equal(out[0], 0);
  assert.equal(image[16], 0); // image asli tidak dimodifikasi
});

test("PPF3: validasi, undo, dan footer file_id.diz diabaikan dengan benar", () => {
  const ppf = makePpf3(
    [
      { offset: 5, data: Buffer.from([9, 8, 7]) },
      { offset: 300, data: Buffer.from([4]) },
    ],
    { undo: true, validation: true, footer: true },
  );
  const patch = parsePpf(new Uint8Array(ppf));
  assert.equal(patch.version, 3);
  assert.equal(patch.records.length, 2);
  assert.equal(patch.records[0].offset, 5);
  assert.equal(patch.records[1].offset, 300);
  const out = applyPpfToBytes(new Uint8Array(512), new Uint8Array(ppf));
  assert.deepEqual([...out.slice(5, 8)], [9, 8, 7]);
  assert.equal(out[300], 4);
});

test("PPF ditolak kalau bukan PPF atau di luar ukuran image", async () => {
  assert.throws(() => parsePpf(new Uint8Array(10)), /terlalu pendek/);
  assert.throws(() => parsePpf(new TextEncoder().encode("BUKAN PATCH SAMA SEKALI".padEnd(80, " "))), /bukan patch PPF/);
  const ppf = makePpf1([{ offset: 500, data: Buffer.from([1]) }]);
  assert.throws(() => applyPpfToBytes(new Uint8Array(100), new Uint8Array(ppf)), /di luar ukuran/);
  await assert.rejects(applyPpfToBlob(new Blob([new Uint8Array(100)]), new Uint8Array(ppf)), /di luar ukuran/);
});

test("applyPpfToBlob hanya menyalin bagian yang berubah dan mempertahankan sisa file", async () => {
  const original = new Uint8Array(2048).map((_, i) => i % 251);
  const ppf = makePpf1([
    { offset: 10, data: Buffer.from("HELLO") },
    { offset: 1000, data: Buffer.from([0xde, 0xad, 0xbe, 0xef]) },
  ]);
  const result = await applyPpfToBlob(new Blob([original]), new Uint8Array(ppf));
  assert.equal(result.records, 2);
  assert.equal(result.bytes, 9);
  const bytes = new Uint8Array(await result.blob.arrayBuffer());
  assert.equal(bytes.length, original.length);
  assert.equal(new TextDecoder().decode(bytes.slice(10, 15)), "HELLO");
  assert.deepEqual([...bytes.slice(1000, 1004)], [0xde, 0xad, 0xbe, 0xef]);
  assert.equal(bytes[500], original[500]);
  assert.equal(bytes[2047], original[2047]);
});

/* ---------- Klasifikasi mod ---------- */

test("klasifikasi mod: PPF didukung, file PC ditolak dengan pesan jelas", () => {
  const ppf = classifyModFile("terjemahan.ppf");
  assert.equal(ppf.kind, "ppf");
  assert.equal(ppf.compatible, true);

  for (const name of ["installer.exe", "patch.dll", "data.pak", "game.zip"]) {
    const info = classifyModFile(name);
    assert.equal(info.compatible, false, name);
    assert.match(info.reason, /tidak kompatibel dengan versi PS1\/browser/i, name);
  }
  const pc = classifyModFile("setup.exe");
  assert.equal(pc.kind, "pc");
  assert.match(pc.reason, /Tidak kompatibel dengan versi PS1\/browser/);

  const texture = classifyModFile("pack.png");
  assert.equal(texture.compatible, false);
  assert.match(texture.reason, /Texture pack tidak didukung/);

  const disc = classifyModFile("modded.cue");
  assert.equal(disc.compatible, false);
  assert.match(disc.reason, /Ganti file/);
});

test("makeModRecord: mod tidak kompatibel selalu nonaktif", () => {
  const ppf = makeModRecord(new File([new Uint8Array(10)], "fix.ppf"));
  assert.equal(ppf.compatible, true);
  assert.equal(ppf.enabled, true);
  const exe = makeModRecord(new File([new Uint8Array(10)], "setup.exe"));
  assert.equal(exe.compatible, false);
  assert.equal(exe.enabled, false);
  assert.match(exe.reason, /Tidak kompatibel dengan versi PS1\/browser/);
});

test("applyModsToGame menerapkan PPF aktif ke .bin dan melewati yang nonaktif/tidak kompatibel", async () => {
  const cueText = 'FILE "track1.bin" BINARY\n  TRACK 01 MODE2/2352\n';
  const binBytes = new Uint8Array(256).fill(3);
  const files = [
    { name: "game.cue", role: "cue", blob: new Blob([cueText]) },
    { name: "track1.bin", role: "bin", blob: new Blob([binBytes]) },
  ];
  const ppfActive = makeModRecord(new File([makePpf1([{ offset: 20, data: Buffer.from("XYZ") }])], "aktif.ppf"), "m1");
  const ppfOff = makeModRecord(new File([makePpf1([{ offset: 30, data: Buffer.from("NO") }])], "mati.ppf"), "m2");
  ppfOff.enabled = false;
  const exe = makeModRecord(new File([new Uint8Array(4)], "aset.exe"), "m3");
  exe.enabled = true; // paksa aktif untuk menguji pengaman
  const broken = makeModRecord(new File([makePpf1([{ offset: 9999, data: Buffer.from("!") }])], "rusak.ppf"), "m4");

  const result = await applyModsToGame(files, [ppfActive, ppfOff, exe, broken]);
  assert.equal(result.applied.length, 1);
  assert.equal(result.applied[0].name, "aktif.ppf");
  assert.equal(result.applied[0].records, 1);
  assert.equal(result.skipped.length, 2);
  assert.ok(result.skipped.some((s) => s.name === "aset.exe" && /tidak kompatibel/i.test(s.reason)));
  assert.ok(result.skipped.some((s) => s.name === "rusak.ppf" && /di luar ukuran/.test(s.reason)));

  const patched = new Uint8Array(await result.files[1].blob.arrayBuffer());
  assert.equal(new TextDecoder().decode(patched.slice(20, 23)), "XYZ");
  assert.equal(patched[30], 3); // patch nonaktif tidak diterapkan
  assert.equal(patched.length, 256);
  assert.equal(result.files[1].size, 256);
  assert.equal(result.files[0].blob, files[0].blob); // cue tidak diubah
  const orig = new Uint8Array(await files[1].blob.arrayBuffer());
  assert.equal(orig[20], 3); // blob asli tidak berubah
});

/* ---------- Preset performa ---------- */

test("preset hemat memakai pcsx_rearmed, frameskip otomatis, tanpa shader", () => {
  const low = buildDefaultOptions("low");
  assert.equal(low.retroarch_core, "pcsx_rearmed");
  assert.equal(low.shader, "disabled");
  assert.equal(low.vsync, "disabled");
  assert.equal(low.pcsx_rearmed_frameskip_type, "Auto (Threshold)");
  assert.equal(low["save-state-location"], "browser");
  const high = buildDefaultOptions("high");
  assert.equal(high.retroarch_core, "mednafen_psx_hw");
  assert.equal(high.shader, "disabled");
  assert.equal(high.beetle_psx_hw_filter, "nearest");
  assert.equal(PRESETS.low.core, "pcsx_rearmed");
});

test("pilihan preset disimpan dan dibaca dari localStorage", () => {
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  assert.equal(loadPreset(storage), "high"); // tanpa data & tanpa media HP → normal
  assert.equal(savePreset("low", storage), "low");
  assert.equal(loadPreset(storage), "low");
  store.set("hmbtn-gfx", "ngawur");
  assert.equal(loadPreset(storage), "high");
  assert.equal(getPreset("low").core, "pcsx_rearmed");
});

/* ---------- Mapping ---------- */

test("normalizeKey dan label tombol", () => {
  assert.equal(normalizeKey("ArrowUp"), "arrowup");
  assert.equal(normalizeKey("Z"), "z");
  assert.equal(normalizeKey(" "), "space");
  assert.equal(keyLabel("arrowup"), "↑");
  assert.equal(keyLabel("z"), "Z");
  assert.equal(keyLabel("enter"), "Enter");
  assert.equal(padButtonLabel(0), "Tombol 1");
  assert.equal(padButtonLabel(5), "Tombol 6");
});

test("default mapping lengkap untuk 14 tombol PS1", () => {
  const map = defaultMapping();
  for (let input = 0; input <= 13; input++) {
    assert.equal(typeof map.keyboard[input], "string", "keyboard " + input);
    assert.equal(Number.isInteger(map.gamepad[input]), true, "gamepad " + input);
  }
  assert.equal(map.keyboard[0], "z");
  assert.equal(map.gamepad[0], 0);
});

test("loadMapping membaca localStorage, mengabaikan data rusak, dan saveMapping menyimpan", () => {
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  store.set(MAP_KEY, "{rusak");
  assert.deepEqual(loadMapping(storage).keyboard, defaultMapping().keyboard);
  const custom = defaultMapping();
  custom.keyboard[0] = "k";
  custom.gamepad[0] = 5;
  saveMapping(custom, storage);
  const loaded = loadMapping(storage);
  assert.equal(loaded.keyboard[0], "k");
  assert.equal(loaded.gamepad[0], 5);
  // input yang tidak ada di data tetap memakai default
  assert.equal(loaded.keyboard[3], "enter");
});

/* ---------- GameBanana proxy ---------- */

function gbMock() {
  const calls = [];
  const ok = (obj) => ({ ok: true, status: 200, json: async () => obj });
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const u = String(url);
    if (u.includes("/Util/Game/NameMatch")) {
      return ok({
        _aRecords: [
          { _idRow: 23966, _sName: "Harvest Moon: Animal Parade", _sProfileUrl: "https://gamebanana.com/games/23966" },
          { _idRow: 5, _sName: "Game Lain", _sProfileUrl: "https://gamebanana.com/games/5" },
        ],
      });
    }
    if (u.includes("/Mod/Index")) {
      return ok({
        _aRecords: [
          {
            _idRow: 760608,
            _sModelName: "Mod",
            _sName: "Faithful 4K Texture Pack",
            _sProfileUrl: "https://gamebanana.com/mods/760608",
            _bHasFiles: true,
            _tsDateAdded: 1000,
            _aSubmitter: { _sName: "Berny23" },
            _aRootCategory: { _sName: "Textures" },
          },
        ],
      });
    }
    if (u.includes("/Mod/760608/ProfilePage")) {
      return ok({
        _sText: "<strong>Remaster</strong> grafis &amp; tekstur HD <script>x</script>",
        _aGame: { _sName: "Harvest Moon: Animal Parade", _sProfileUrl: "https://gamebanana.com/games/23966" },
        _aSubmitter: { _sName: "Berny23" },
        _aRootCategory: { _sName: "Textures" },
      });
    }
    throw new Error("URL tidak terduga: " + u);
  };
  return { fetchImpl, calls };
}

test("stripHtml membersihkan tag dan entity", () => {
  assert.equal(stripHtml("<b>Halo</b> &amp; <i>dunia</i>"), "Halo & dunia");
  assert.equal(stripHtml("x".repeat(300), 20).length, 20);
});

test("normalizeMod memetakan field GameBanana", () => {
  const mod = normalizeMod(
    { _idRow: 1, _sName: "Mod A", _sProfileUrl: "https://gamebanana.com/mods/1", _bHasFiles: true, _tsDateAdded: 10 },
    { _sText: "<p>Deskripsi</p>", _aSubmitter: { _sName: "Budi" }, _aRootCategory: { _sName: "Gameplay" }, _aGame: { _sName: "Harvest Moon: Animal Parade" } },
  );
  assert.equal(mod.id, 1);
  assert.equal(mod.name, "Mod A");
  assert.equal(mod.author, "Budi");
  assert.equal(mod.category, "Gameplay");
  assert.equal(mod.description, "Deskripsi");
  assert.equal(mod.profileUrl, "https://gamebanana.com/mods/1");
  assert.equal(mod.hasFiles, true);
});

test("fetchGameBananaData mengambil mod Harvest Moon lewat API dan mengabaikan game lain", async () => {
  const { fetchImpl, calls } = gbMock();
  const data = await fetchGameBananaData({ fetchImpl });
  assert.equal(data.ok, true);
  assert.equal(data.dedicatedGamePage, false);
  assert.equal(data.mods.length, 1);
  assert.equal(data.mods[0].name, "Faithful 4K Texture Pack");
  assert.equal(data.mods[0].author, "Berny23");
  assert.equal(data.mods[0].category, "Textures");
  assert.equal(data.mods[0].game, "Harvest Moon: Animal Parade");
  assert.equal(data.mods[0].description, "Remaster grafis & tekstur HD x");
  assert.match(data.mods[0].profileUrl, /gamebanana\.com\/mods\/760608/);
  assert.match(data.searchUrl, /gamebanana\.com\/search/);
  assert.equal(calls.some((c) => c.includes("/games/5")), false);
  assert.equal(calls.some((c) => /Mod\/Index\?_aFilters%5BGeneric_Game%5D=23966/.test(c)), true);
});

test("fetchGameBananaData melempar error kalau API gagal (untuk fallback)", async () => {
  const fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(fetchGameBananaData({ fetchImpl }), /503/);
});

function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: "",
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(chunk) {
      this.body += chunk || "";
    },
  };
}

test("handler /api/gamebanana: sukses, cache HIT, dan fallback 502 dengan link pencarian", async () => {
  const realFetch = globalThis.fetch;
  const { fetchImpl } = gbMock();
  globalThis.fetch = fetchImpl;
  try {
    const req = { method: "GET", url: "/api/gamebanana?refresh=1" };
    const res1 = fakeRes();
    await handler(req, res1);
    assert.equal(res1.statusCode, 200);
    assert.equal(res1.headers["x-cache"], "MISS");
    const data1 = JSON.parse(res1.body);
    assert.equal(data1.mods.length, 1);

    const res2 = fakeRes();
    await handler({ method: "GET", url: "/api/gamebanana" }, res2);
    assert.equal(res2.statusCode, 200);
    assert.equal(res2.headers["x-cache"], "HIT");
    assert.equal(JSON.parse(res2.body).mods.length, 1);

    const res405 = fakeRes();
    await handler({ method: "POST", url: "/api/gamebanana" }, res405);
    assert.equal(res405.statusCode, 405);
  } finally {
    globalThis.fetch = realFetch;
  }

  const realFetch2 = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("jaringan mati");
  };
  try {
    const res = fakeRes();
    await handler({ method: "GET", url: "/api/gamebanana?refresh=1" }, res);
    assert.equal(res.statusCode, 502);
    const body = JSON.parse(res.body);
    assert.equal(body.ok, false);
    assert.match(body.searchUrl, /gamebanana\.com\/search/);
    assert.match(body.error, /jaringan mati/);
  } finally {
    globalThis.fetch = realFetch2;
  }
});
