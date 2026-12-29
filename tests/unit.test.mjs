import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseCueRefs, matchCue, normalizeCue, decodeCue, biosFileName, baseName, countTracks } from "../src/cue.js";
import { createZip, crc32Blob } from "../src/zip.js";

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
