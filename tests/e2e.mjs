// Uji ujung-ke-ujung dengan Playwright (Chromium headless).
// Jalankan: npm run build && npm run test:e2e
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";

const PORT = await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const port = probe.address().port;
    probe.close(() => resolve(port));
  });
});
const BASE = `http://127.0.0.1:${PORT}/`;
const results = [];
let failed = 0;

function check(name, condition, detail = "") {
  if (condition) {
    results.push(`  OK   ${name}`);
  } else {
    failed++;
    results.push(`  FAIL ${name}${detail ? " — " + detail : ""}`);
  }
}

const CUE_TEXT = `FILE "Harvest Moon (Track 1).bin" BINARY\r\n  TRACK 01 MODE2/2352\r\n    INDEX 01 00:00:00\r\nFILE "Harvest Moon (Track 2).bin" BINARY\r\n  TRACK 02 AUDIO\r\n    INDEX 00 00:00:00\r\n    INDEX 01 00:02:00\r\n`;

mkdirSync("test-results", { recursive: true });
const server = spawn(process.execPath, ["scripts/serve.mjs", "dist", String(PORT)], { stdio: ["ignore", "pipe", "pipe"] });
server.stderr.on("data", (data) => process.stderr.write("[server] " + data));
const stopServer = () => {
  if (server.exitCode === null) server.kill();
};
process.on("exit", stopServer);
process.on("uncaughtException", (error) => {
  console.error(error);
  stopServer();
  process.exit(1);
});

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(BASE);
      if (res.ok) return;
    } catch {
      /* belum siap */
    }
    await sleep(100);
  }
  throw new Error("Server statis tidak siap.");
}

async function readIdb(page, store) {
  return page.evaluate(async (storeName) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("harvest-moon-web");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const value = await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get("current");
      tx.oncomplete = () => resolve(req.result ?? null);
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    if (value && value.files) {
      return { cueName: value.cueName, totalSize: value.totalSize, files: value.files.map((f) => ({ name: f.name, size: f.size, role: f.role })) };
    }
    return value ? { name: value.name, originalName: value.originalName, size: value.size } : null;
  }, store);
}

// Ambil isi cue dari blob di dalam halaman (Blob tidak bisa dikirim utuh lewat evaluate).
async function readIdbCueText(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("harvest-moon-web");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction("game", "readonly");
      const req = tx.objectStore("game").get("current");
      tx.oncomplete = () => resolve(req.result ?? null);
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return record ? record.files[0].blob.text() : "";
  });
}

// Periksa tombol kontrol sentuh: semua di dalam layar dan tidak saling tumpang tindih.
async function touchLayout(page) {
  return page.evaluate(() => {
    const rects = [...document.querySelectorAll("#touchControls .tc-btn")].map((b) => {
      const r = b.getBoundingClientRect();
      return { id: b.id || b.getAttribute("aria-label"), left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    });
    const bar = document.getElementById("gameBar").getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const outside = rects.filter((r) => r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5).map((r) => r.id);
    const overlaps = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 1 && oy > 1) overlaps.push(a.id + "×" + b.id);
      }
    }
    return {
      count: rects.length,
      minWidth: Math.min(...rects.map((r) => r.width)),
      minHeight: Math.min(...rects.map((r) => r.height)),
      outside,
      overlaps,
      barOutside: bar.left < -0.5 || bar.right > vw + 0.5 || bar.top < -0.5 || bar.bottom > vh + 0.5,
      overflowX: document.documentElement.scrollWidth > vw + 1,
    };
  });
}

await waitForServer();

// Pastikan CDN EmulatorJS dan core PS1 benar-benar tersedia.
const loaderRes = await fetch("https://cdn.emulatorjs.org/stable/data/loader.js");
const loaderText = await loaderRes.text();
check("CDN loader.js EmulatorJS dapat diakses", loaderRes.ok && loaderText.includes("emulator.min.js"));
const coreRes = await fetch("https://cdn.emulatorjs.org/stable/data/cores/mednafen_psx_hw-wasm.data", { method: "HEAD" });
check("CDN core PS1 mednafen_psx_hw tersedia", coreRes.ok, String(coreRes.status));

const browser = await chromium.launch({ args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const consoleErrors = [];
const requestedOrigins = new Set();
page.on("request", (req) => requestedOrigins.add(new URL(req.url()).origin));
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => consoleErrors.push("pageerror: " + error.message));

await page.goto(BASE, { waitUntil: "networkidle" });
check("judul halaman benar", (await page.title()).startsWith("Harvest Moon: Back to Nature"), await page.title());
check("heading utama tampil", (await page.locator("h1").innerText()).includes("Back"));
check("dropzone terlihat", await page.locator("#dropZone").isVisible());
check("input file menerima .cue dan .bin", (await page.locator("#gameInput").getAttribute("accept")) === ".cue,.bin");
check("input file mendukung banyak file", await page.locator("#gameInput").evaluate((node) => node.multiple));
check("kartu tersimpan tersembunyi saat belum ada file", await page.locator("#savedCard").isHidden());
check("kartu pemilih terlihat saat belum ada file", await page.locator("#pickerCard").isVisible());
check("kontrol sentuh tidak mengganggu halaman pemilih", (await page.locator("#touchControls").isHidden()) && (await page.locator("#gameView").isHidden()));
check("tidak ada error console saat memuat halaman", consoleErrors.length === 0, consoleErrors.join(" | "));

// Klik dropzone harus membuka file chooser.
const chooserPromise = page.waitForEvent("filechooser");
await page.locator("#dropZone").click();
const chooser = await chooserPromise;
check("klik dropzone membuka file picker", !!chooser && chooser.isMultiple());

// 1) Hanya .bin -> belum lengkap.
await page.setInputFiles("#gameInput", [{ name: "Harvest Moon (Track 1).bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4096, 1) }]);
let statusText = await page.locator("#status").innerText();
check("hanya .bin memberi pesan minta .cue", /\.cue/.test(statusText) && statusText.length > 0, statusText);
check("belum ada data tersimpan setelah hanya .bin", (await readIdb(page, "game")) === null);

// 2) Tambah cue, track 2 belum ada.
await page.setInputFiles("#gameInput", [{ name: "game.cue", mimeType: "application/x-cue", buffer: Buffer.from(CUE_TEXT) }]);
statusText = await page.locator("#status").innerText();
check("cue dengan track kurang menyebut file yang hilang", statusText.includes("Harvest Moon (Track 2).bin"), statusText);
check("status kurang berwarna peringatan", (await page.locator("#status").getAttribute("class")).includes("status--warn"));
check("file belum tersimpan saat track kurang", (await readIdb(page, "game")) === null);
check("daftar file terpilih menampilkan 2 file", (await page.locator("#pickList li").count()) === 2);

// 3) Tambah track 2 -> lengkap -> tersimpan otomatis.
await page.setInputFiles("#gameInput", [{ name: "Harvest Moon (Track 2).bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(6000, 2) }]);
await page.locator("#savedCard").waitFor({ state: "visible", timeout: 5000 });
const savedMeta = await page.locator("#savedMeta").innerText();
check("file lengkap langsung tersimpan dan kartu Main muncul", /2 file \.bin/.test(savedMeta), savedMeta);
check("tombol Main aktif", await page.locator("#playBtn").isEnabled());
check("kartu pemilih tersembunyi setelah tersimpan", await page.locator("#pickerCard").isHidden());

const record = await readIdb(page, "game");
check("IndexedDB menyimpan cue + 2 bin", record && record.files.length === 3 && record.files.map((f) => f.name).join("|") === "game.cue|Harvest Moon (Track 1).bin|Harvest Moon (Track 2).bin", JSON.stringify(record?.files?.map((f) => f.name)));
const cueStored = await readIdbCueText(page);
check("cue tersimpan sudah dinormalkan dengan nama bin asli", cueStored.includes('FILE "Harvest Moon (Track 2).bin" BINARY') && cueStored.includes("TRACK 02 AUDIO"), cueStored);
check("ukuran bin tersimpan utuh", record && record.files[2].size === 6000 && record.files[1].size === 4096);

// 4) BIOS opsional.
await page.setInputFiles("#biosInput", [{ name: "bios-psx-ku.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(2048, 9) }]);
await page.waitForFunction(() => document.querySelector("#biosName").textContent.includes("scph5501.bin"));
check("BIOS disimpan dan dinamai scph5501.bin", (await readIdb(page, "bios"))?.name === "scph5501.bin");

// 5) Muat ulang -> langsung ada tombol Main tanpa pilih file.
await page.reload({ waitUntil: "networkidle" });
check("setelah reload tombol Main langsung muncul", await page.locator("#savedCard").isVisible());
check("setelah reload pemilih file tidak tampil", await page.locator("#pickerCard").isHidden());
check("setelah reload tombol Main aktif", await page.locator("#playBtn").isEnabled());
check("setelah reload nama cue tampil", (await page.locator("#savedName").innerText()) === "game.cue");
check("setelah reload BIOS tersimpan terbaca", (await page.locator("#biosName").innerText()).includes("scph5501.bin"));

// 6) Ganti file: batal mempertahankan data lama.
await page.locator("#changeBtn").click();
check("tombol Ganti file membuka pemilih", await page.locator("#pickerCard").isVisible());
await page.locator("#cancelPickBtn").click();
check("Batal mengembalikan kartu Main", (await page.locator("#savedCard").isVisible()) && (await page.locator("#pickerCard").isHidden()));

// 7) Mainkan: cegat CDN EmulatorJS agar tidak menjalankan game sungguhan, tapi periksa konfigurasi, zip, dan UI.
await page.route("https://cdn.emulatorjs.org/**", async (route) => {
  const url = route.request().url();
  if (url.endsWith("/loader.js")) {
    await route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: `
        window.__inputs = [];
        window.__ejsStub = {
          core: window.EJS_core,
          pathtodata: window.EJS_pathtodata,
          gameUrl: window.EJS_gameUrl,
          gameName: window.EJS_gameName,
          gameId: window.EJS_gameID,
          defaultOptions: window.EJS_defaultOptions,
          buttons: window.EJS_Buttons,
          keyboardButtons: Object.keys((window.EJS_defaultControls || {})[0] || {}).length
        };
        window.EJS_emulator = { gameManager: { simulateInput: function (p, b, v) { window.__inputs.push([p, b, v]); } } };
        fetch(window.EJS_gameUrl).then(r => r.arrayBuffer()).then((buf) => {
          window.__ejsStub.zipBytes = buf.byteLength;
          window.__ejsStub.signature = Array.from(new Uint8Array(buf.slice(0, 4)));
          const text = new TextDecoder().decode(buf);
          window.__ejsStub.entries = ["game.cue", "Harvest Moon (Track 1).bin", "Harvest Moon (Track 2).bin", "scph5501.bin"].filter(n => text.includes(n));
          window.__ejsStub.ready = true;
        });
        window.EJS_onGameStart();
      `,
    });
    return;
  }
  await route.abort();
});

await page.locator("#playBtn").click();
await page.waitForFunction(() => window.__ejsStub?.ready === true, null, { timeout: 15000 });
const stub = await page.evaluate(() => window.__ejsStub);
check("Main membuka layar game", await page.locator("#gameView").isVisible());
check("EJS_core = psx", stub.core === "psx", stub.core);
check("EJS_pathtodata memakai CDN resmi", stub.pathtodata === "https://cdn.emulatorjs.org/stable/data/", stub.pathtodata);
check("core default mednafen_psx_hw", stub.defaultOptions?.retroarch_core === "mednafen_psx_hw", JSON.stringify(stub.defaultOptions));
check("save state disimpan di browser", stub.defaultOptions?.["save-state-location"] === "browser");
check("game URL berupa blob lokal", String(stub.gameUrl).startsWith("blob:"), stub.gameUrl);
check("game name dan game ID diisi", stub.gameName === "Harvest Moon: Back to Nature" && stub.gameId === 1717);
check("tombol fullscreen bawaan EmulatorJS dimatikan", stub.buttons?.fullscreen === false, JSON.stringify(stub.buttons));
check("arsip yang dibuat adalah ZIP valid", stub.signature.join(",") === "80,75,3,4", stub.signature.join(","));
check("ZIP berisi cue, 2 bin, dan BIOS", stub.entries.length === 4, JSON.stringify(stub.entries));
check("kontrol keyboard diisi", stub.keyboardButtons >= 12, String(stub.keyboardButtons));
check("file game tidak diunggah ke server lain", [...requestedOrigins].every((origin) => origin === new URL(BASE).origin || origin === "https://cdn.emulatorjs.org"), [...requestedOrigins].join(","));

// 8) Kontrol sentuh: default sembunyi di desktop, bisa ditampilkan, ikon & input benar.
check("loading tertutup dan game dianggap berjalan", (await page.locator("#gameLoading").isHidden()) && (await page.evaluate(() => document.getElementById("gameShell").classList.contains("is-running"))));
check("bar tombol game terlihat", await page.locator("#gameBar").isVisible());
check("kontrol sentuh default sembunyi di desktop", await page.locator("#touchControls").isHidden());
check("label tombol kontrol benar saat sembunyi", (await page.locator("#touchToggleLabel").innerText()) === "Kontrol: Sembunyi");

await page.locator("#touchToggle").click();
check("tombol Kontrol menampilkan kontrol sentuh", await page.locator("#touchControls").isVisible());
check("label tombol kontrol berubah saat tampil", (await page.locator("#touchToggleLabel").innerText()) === "Kontrol: Tampil");
check("aria-pressed tombol kontrol = true", (await page.locator("#touchToggle").getAttribute("aria-pressed")) === "true");

const controls = await page.evaluate(() => {
  const buttons = [...document.querySelectorAll("#touchControls .tc-btn[data-input]")];
  return {
    count: buttons.length,
    inputs: buttons.map((b) => Number(b.dataset.input)).sort((a, b) => a - b),
    shoulders: ["L1", "L2", "R1", "R2"].filter((label) => buttons.some((b) => b.getAttribute("aria-label") === label && b.textContent.trim() === label)),
    icons: buttons.filter((b) => b.querySelector("svg use")?.getAttribute("href")?.startsWith("#i-")).length,
    actionIcons: [...document.querySelectorAll("#touchControls .tc-action svg use")].map((u) => u.getAttribute("href")),
    dpadIcons: [...document.querySelectorAll("#touchControls .tc-dpad svg use")].map((u) => u.getAttribute("href")),
    pillText: [...document.querySelectorAll("#touchControls .tc-pill")].map((b) => b.textContent.trim()),
    hasFullscreenInLogo: false,
  };
});
check("ada 14 tombol sentuh dengan input PS1 lengkap", controls.count === 14 && controls.inputs.join(",") === "0,1,2,3,4,5,6,7,8,9,10,11,12,13", JSON.stringify(controls.inputs));
check("empat tombol bahu punya label L1/L2/R1/R2", controls.shoulders.length === 4, JSON.stringify(controls.shoulders));
check("10 tombol berikon SVG (D-pad, aksi, Start, Select)", controls.icons === 10, String(controls.icons));
check("ikon aksi adalah simbol PS", controls.actionIcons.join(",") === "#i-triangle,#i-square,#i-circle,#i-cross", controls.actionIcons.join(","));
check("ikon D-pad adalah panah", controls.dpadIcons.join(",") === "#i-up,#i-left,#i-right,#i-down", controls.dpadIcons.join(","));
check("tombol Start/Select berlabel", controls.pillText.join(",") === "Select,Start", controls.pillText.join(","));

const inputMap = await page.evaluate(() => {
  const log = [];
  for (const button of document.querySelectorAll("#touchControls .tc-btn[data-input]")) {
    const input = Number(button.dataset.input);
    const down = new PointerEvent("pointerdown", { pointerId: 40 + input, pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true });
    button.dispatchEvent(down);
    const pressedClass = button.classList.contains("is-pressed");
    const afterDown = window.__inputs.at(-1);
    const up = new PointerEvent("pointerup", { pointerId: 40 + input, pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true });
    button.dispatchEvent(up);
    log.push({ input, pressedClass, down: afterDown, up: window.__inputs.at(-1), releasedClass: !button.classList.contains("is-pressed") });
  }
  return log;
});
check("setiap tombol mengirim input 1 saat ditekan dan 0 saat dilepas", inputMap.every((r) => r.down[0] === 0 && r.down[1] === r.input && r.down[2] === 1 && r.up[1] === r.input && r.up[2] === 0), JSON.stringify(inputMap.filter((r) => !(r.down[2] === 1 && r.up[2] === 0))));
check("efek visual is-pressed muncul saat ditekan dan hilang saat dilepas", inputMap.every((r) => r.pressedClass && r.releasedClass));

// 9) Layout kontrol sentuh di berbagai ukuran HP.
for (const [label, width, height] of [["portrait 390x844", 390, 844], ["landscape 844x390", 844, 390], ["portrait kecil 360x640", 360, 640]]) {
  await page.setViewportSize({ width, height });
  await sleep(150);
  const layout = await touchLayout(page);
  check(`kontrol sentuh ${label}: 14 tombol di dalam layar`, layout.count === 14 && layout.outside.length === 0 && !layout.overflowX, JSON.stringify(layout));
  check(`kontrol sentuh ${label}: tombol tidak saling tumpang tindih`, layout.overlaps.length === 0, layout.overlaps.join(", "));
  check(`kontrol sentuh ${label}: bar tombol di dalam layar`, !layout.barOutside);
  check(`kontrol sentuh ${label}: ukuran tombol nyaman (lebar >= 40px, tinggi >= 32px)`, layout.minWidth >= 40 && layout.minHeight >= 32, `${layout.minWidth}x${layout.minHeight}`);
  if (label === "landscape 844x390") await page.screenshot({ path: "test-results/mobile-controls-landscape.png" });
  if (label === "portrait 390x844") await page.screenshot({ path: "test-results/mobile-controls-portrait.png" });
}

// 10) Fullscreen: tombol Layar penuh dan Keluar penuh.
await page.setViewportSize({ width: 844, height: 390 });
await page.locator("#fsBtn").click();
await page.waitForFunction(() => document.fullscreenElement?.id === "gameShell", null, { timeout: 3000 }).catch(() => {});
const fsEntered = await page.evaluate(() => document.fullscreenElement?.id === "gameShell");
check("tombol Layar penuh masuk mode fullscreen", fsEntered);
if (fsEntered) {
  check("label berubah menjadi Keluar penuh", (await page.locator("#fsLabel").innerText()) === "Keluar penuh");
  check("ikon tombol berubah menjadi keluar fullscreen", (await page.locator("#fsIcon").getAttribute("href")) === "#i-collapse");
  const fsState = await page.evaluate(() => {
    const shell = document.getElementById("gameShell").getBoundingClientRect();
    const tc = document.getElementById("touchControls");
    const bar = document.getElementById("gameBar");
    return {
      fills: Math.abs(shell.width - window.innerWidth) <= 1 && Math.abs(shell.height - window.innerHeight) <= 1,
      controlsVisible: !tc.hidden && getComputedStyle(tc).display !== "none",
      barVisible: !bar.hidden && getComputedStyle(bar).display !== "none",
      barInShell: document.getElementById("gameShell").contains(bar) && document.getElementById("gameShell").contains(tc),
    };
  });
  check("layar game mengisi seluruh layar saat fullscreen", fsState.fills);
  check("kontrol sentuh dan bar tombol tetap terlihat di fullscreen", fsState.controlsVisible && fsState.barVisible && fsState.barInShell, JSON.stringify(fsState));
  const fsLayout = await touchLayout(page);
  check("kontrol sentuh tidak terpotong saat fullscreen", fsLayout.outside.length === 0 && fsLayout.overlaps.length === 0, JSON.stringify(fsLayout));
  await page.screenshot({ path: "test-results/mobile-fullscreen-landscape.png" });
  await page.locator("#fsBtn").click();
  await page.waitForFunction(() => document.fullscreenElement === null, null, { timeout: 3000 }).catch(() => {});
  check("tombol Keluar penuh keluar dari fullscreen", await page.evaluate(() => document.fullscreenElement === null));
  check("label kembali menjadi Layar penuh", (await page.locator("#fsLabel").innerText()) === "Layar penuh");
}

// 11) Sembunyikan lagi kontrol sentuh, pilihan tersimpan di localStorage.
await page.locator("#touchToggle").click();
check("tombol Kontrol menyembunyikan kontrol sentuh", await page.locator("#touchControls").isHidden());
check("pilihan kontrol sentuh tersimpan di localStorage", (await page.evaluate(() => localStorage.getItem("hmbtn-touch"))) === "off");
check("label kembali menjadi Kontrol: Sembunyi", (await page.locator("#touchToggleLabel").innerText()) === "Kontrol: Sembunyi");

await page.unroute("https://cdn.emulatorjs.org/**");
await page.reload({ waitUntil: "networkidle" });

// 12) Halaman pemilih di HP tetap rapi dan kontrol sentuh tidak muncul.
await page.setViewportSize({ width: 390, height: 844 });
check("halaman pemilih HP portrait: tombol Main terlihat dan tidak overflow", (await page.locator("#playBtn").isVisible()) && (await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)));
check("kontrol sentuh tetap tersembunyi di halaman pemilih", await page.locator("#touchControls").isHidden());
await page.screenshot({ path: "test-results/mobile-portrait.png", fullPage: true });
await page.setViewportSize({ width: 844, height: 390 });
check("halaman pemilih HP landscape: tombol Main terlihat dan tidak overflow", (await page.locator("#playBtn").isVisible()) && (await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)));
await page.screenshot({ path: "test-results/mobile-landscape.png" });
await page.setViewportSize({ width: 1280, height: 900 });
await page.screenshot({ path: "test-results/desktop-saved.png", fullPage: true });

// 13) Hapus file.
page.once("dialog", (dialog) => dialog.accept());
await page.locator("#deleteBtn").click();
await page.locator("#pickerCard").waitFor({ state: "visible", timeout: 5000 });
check("Hapus file menghilangkan kartu Main", await page.locator("#savedCard").isHidden());
check("Hapus file mengosongkan IndexedDB", (await readIdb(page, "game")) === null);
await page.reload({ waitUntil: "networkidle" });
check("setelah reload tanpa data, pemilih file tampil", (await page.locator("#pickerCard").isVisible()) && (await page.locator("#savedCard").isHidden()));
check("tidak ada error console sepanjang alur utama", consoleErrors.filter((e) => !/Failed to load resource|net::ERR/.test(e)).length === 0, consoleErrors.join(" | "));

await browser.close();
server.kill();

console.log(results.join("\n"));
console.log(`\n${results.length - failed}/${results.length} pemeriksaan lulus.`);
if (failed) process.exit(1);
