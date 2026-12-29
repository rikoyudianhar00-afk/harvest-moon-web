import * as db from "./db.js";
import { normalizeCue, matchCue, decodeCue, countTracks, biosFileName, fileKey, baseName } from "./cue.js";
import { createZip } from "./zip.js";
import { createTouchControls } from "./touch-controls.js";

const EJS_CDN = "https://cdn.emulatorjs.org/stable/data/";
const GAME_TITLE = "Harvest Moon: Back to Nature";
const GAME_ID = 1717;

const $ = (id) => document.getElementById(id);
const el = {
  setupView: $("setupView"),
  gameView: $("gameView"),
  savedCard: $("savedCard"),
  savedName: $("savedName"),
  savedMeta: $("savedMeta"),
  playBtn: $("playBtn"),
  changeBtn: $("changeBtn"),
  deleteBtn: $("deleteBtn"),
  pickerCard: $("pickerCard"),
  pickerTitle: $("pickerTitle"),
  dropZone: $("dropZone"),
  gameInput: $("gameInput"),
  pickList: $("pickList"),
  status: $("status"),
  savePlayBtn: $("savePlayBtn"),
  cancelPickBtn: $("cancelPickBtn"),
  biosCard: $("biosCard"),
  biosInput: $("biosInput"),
  biosChooseBtn: $("biosChooseBtn"),
  biosName: $("biosName"),
  biosRemoveBtn: $("biosRemoveBtn"),
  gameShell: $("gameShell"),
  game: $("game"),
  gameLoading: $("gameLoading"),
  gameLoadingText: $("gameLoadingText"),
  gameBar: $("gameBar"),
  touchControls: $("touchControls"),
  touchToggle: $("touchToggle"),
  touchToggleLabel: $("touchToggleLabel"),
  fsBtn: $("fsBtn"),
  fsLabel: $("fsLabel"),
  fsIcon: $("fsIcon"),
  exitBtn: $("exitBtn"),
  header: $("topbar"),
};

const touch = createTouchControls({
  container: el.touchControls,
  toggleButton: el.touchToggle,
  toggleLabel: el.touchToggleLabel,
});

const state = {
  saved: null,
  bios: null,
  pendingCue: null, // { name, file }
  pendingBins: new Map(), // fileKey -> File
  pickerOpen: false,
  playing: false,
  busy: false,
  loaderLoaded: false,
};

/* ---------- Tampilan ---------- */

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return "-";
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(2) + " GB";
  if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toFixed(1) + " MB";
  if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
  return bytes + " B";
}

function formatDate(value) {
  try {
    return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  } catch {
    return "";
  }
}

function setStatus(kind, html) {
  el.status.className = "status" + (kind ? " status--" + kind : "");
  el.status.innerHTML = html || "";
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function render() {
  const saved = state.saved;
  el.savedCard.hidden = !saved || state.playing;
  if (saved) {
    const bins = saved.files.filter((f) => f.role === "bin");
    el.savedName.textContent = saved.cueName;
    el.savedMeta.textContent = `${bins.length} file .bin · ${formatSize(saved.totalSize)} · disimpan ${formatDate(saved.savedAt)}`;
    el.playBtn.disabled = state.busy;
    el.changeBtn.disabled = state.busy;
    el.deleteBtn.disabled = state.busy;
  }

  const showPicker = state.pickerOpen || (!saved && !state.playing);
  el.pickerCard.hidden = !showPicker || state.playing;
  el.pickerTitle.textContent = saved ? "Ganti file game" : "Pilih file game";
  el.cancelPickBtn.hidden = !saved;
  el.savePlayBtn.hidden = !saved;

  // Daftar file yang sedang dipilih (belum lengkap atau menunggu disimpan).
  const items = [];
  if (state.pendingCue) items.push({ name: state.pendingCue.name, note: "cue" });
  for (const file of state.pendingBins.values()) items.push({ name: file.name, note: formatSize(file.size) });
  el.pickList.innerHTML = items
    .map((item) => `<li><span class="file-name">${escapeHtml(item.name)}</span><span class="file-note">${escapeHtml(item.note)}</span></li>`)
    .join("");
  el.pickList.hidden = items.length === 0;

  el.biosName.textContent = state.bios
    ? `${state.bios.originalName} → dipakai sebagai ${state.bios.name}`
    : "Belum ada BIOS. Game akan dicoba tanpa BIOS.";
  el.biosRemoveBtn.hidden = !state.bios;
}

function showGame() {
  state.playing = true;
  el.setupView.hidden = true;
  el.gameView.hidden = false;
  el.header.hidden = true;
  el.gameShell.classList.remove("is-running");
  el.gameBar.hidden = true;
  touch.releaseAll();
  document.body.classList.add("is-playing");
  render();
}

/* ---------- Pemilihan file ---------- */

function addFiles(fileList) {
  if (state.busy) return;
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const messages = [];
  let changed = false;

  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".cue")) {
      if (state.pendingCue && fileKey(state.pendingCue.name) !== fileKey(file.name)) {
        messages.push(`Hanya satu file .cue yang didukung. "${escapeHtml(file.name)}" diabaikan.`);
        continue;
      }
      changed = true;
      state.pendingCue = { name: baseName(file.name), file };
    } else if (lower.endsWith(".bin")) {
      state.pendingBins.set(fileKey(file.name), file);
      changed = true;
    } else {
      messages.push(`File "${escapeHtml(file.name)}" bukan .bin atau .cue, jadi diabaikan.`);
    }
  }
  if (!changed && messages.length) {
    setStatus("warn", messages.join("<br>"));
    return;
  }
  evaluateSelection(messages);
}

async function evaluateSelection(extraMessages = []) {
  const cue = state.pendingCue;
  const bins = state.pendingBins;
  render();

  if (!cue) {
    if (bins.size) {
      setStatus("warn", "File .bin sudah dipilih. Sekarang pilih file <b>.cue</b> pasangannya.");
    } else {
      setStatus("", "");
    }
    return;
  }

  let cueText;
  try {
    cueText = decodeCue(await cue.file.arrayBuffer());
  } catch {
    setStatus("error", "File .cue tidak bisa dibaca.");
    return;
  }

  const result = matchCue(cueText, new Map([...bins].map(([key, file]) => [key, { name: baseName(file.name) }])));
  const prefix = extraMessages.length ? extraMessages.join("<br>") + "<br>" : "";

  if (result.error) {
    setStatus("error", prefix + escapeHtml(result.error));
    return;
  }
  if (result.missing.length) {
    const list = result.missing.map((name) => `<code>${escapeHtml(name)}</code>`).join(", ");
    const haveNote = result.refs.length - result.missing.length;
    setStatus(
      "warn",
      `${prefix}File belum lengkap. Cue ini membutuhkan ${result.refs.length} file .bin` +
        (haveNote ? ` (${haveNote} sudah ada)` : "") +
        `.<br>Masih kurang: ${list}<br>Pilih file yang kurang, atau pilih ulang semua file sekaligus.`,
    );
    return;
  }

  // Lengkap. Bin yang tidak dirujuk cue tidak disertakan.
  const binNames = new Set(result.refs.map((ref) => ref.toLowerCase()));
  const extraBins = [...bins.values()].filter((file) => !binNames.has(fileKey(file.name)));
  if (extraBins.length) {
    extraMessages.push(
      `.bin yang tidak dirujuk cue diabaikan: ${extraBins.map((file) => escapeHtml(file.name)).join(", ")}.`,
    );
  }

  await saveSelection(cue, cueText, result, extraMessages);
}

async function saveSelection(cue, cueText, result, extraMessages) {
  state.busy = true;
  render();
  try {
    const normalized = normalizeCue(cueText, result.present);
    const cueName = baseName(cue.name);
    const cueBlob = new Blob([normalized], { type: "application/x-cue" });
    const files = [{ name: cueName, role: "cue", type: "application/x-cue", size: cueBlob.size, blob: cueBlob }];
    let totalSize = cueBlob.size;

    for (const ref of result.refs) {
      const file = state.pendingBins.get(ref.toLowerCase());
      const name = baseName(file.name);
      files.push({ name, role: "bin", type: file.type || "application/octet-stream", size: file.size, blob: file });
      totalSize += file.size;
    }

    const record = {
      id: "current",
      cueName,
      tracks: countTracks(normalized),
      files,
      totalSize,
      savedAt: Date.now(),
    };

    setStatus("", "Menyimpan file ke browser ini…");
    await db.saveGame(record);
    state.saved = record;
    state.pendingCue = null;
    state.pendingBins.clear();
    state.pickerOpen = false;
    setStatus("ok", "File game tersimpan di browser ini. Tekan <b>Main</b> untuk mulai bermain.");
    render();
    el.savedCard.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    el.playBtn.focus({ preventScroll: true });
  } catch (error) {
    setStatus("error", "Gagal menyimpan file: " + escapeHtml(error.message || String(error)));
  } finally {
    state.busy = false;
    render();
  }
  if (extraMessages.length && state.saved) {
    const current = el.status.innerHTML;
    setStatus("ok", current + "<br>" + extraMessages.join(" "));
  }
}

function resetPending() {
  state.pendingCue = null;
  state.pendingBins.clear();
  el.gameInput.value = "";
  setStatus("", "");
  render();
}

/* ---------- BIOS ---------- */

async function handleBiosFile(file) {
  if (!file) return;
  if (state.playing) return;
  if (file.size < 128 * 1024 || file.size > 8 * 1024 * 1024) {
    setStatus("warn", `Ukuran file BIOS (${formatSize(file.size)}) tidak biasa. BIOS PS1 umumnya 512 KB. File tetap disimpan.`);
  }
  try {
    const record = {
      id: "current",
      originalName: baseName(file.name),
      name: biosFileName(file.name),
      size: file.size,
      blob: file,
      savedAt: Date.now(),
    };
    await db.saveBios(record);
    state.bios = record;
    render();
  } catch (error) {
    setStatus("error", "Gagal menyimpan BIOS: " + escapeHtml(error.message || String(error)));
  }
}

/* ---------- Kontrol game ---------- */

const KEYBOARD_CONTROLS = {
  0: { 0: { value: "z", value2: "BUTTON_2" }, 1: { value: "a", value2: "BUTTON_4" }, 2: { value: "v", value2: "SELECT" }, 3: { value: "enter", value2: "START" },
    4: { value: "up arrow", value2: "DPAD_UP" }, 5: { value: "down arrow", value2: "DPAD_DOWN" }, 6: { value: "left arrow", value2: "DPAD_LEFT" }, 7: { value: "right arrow", value2: "DPAD_RIGHT" },
    8: { value: "x", value2: "BUTTON_1" }, 9: { value: "s", value2: "BUTTON_3" }, 10: { value: "q", value2: "LEFT_TOP_SHOULDER" }, 11: { value: "e", value2: "RIGHT_TOP_SHOULDER" },
    12: { value: "1", value2: "LEFT_BOTTOM_SHOULDER" }, 13: { value: "3", value2: "RIGHT_BOTTOM_SHOULDER" }, 14: { value: "", value2: "LEFT_STICK" }, 15: { value: "", value2: "RIGHT_STICK" } },
  1: {}, 2: {}, 3: {},
};

function setLoading(text) {
  el.gameLoading.hidden = false;
  el.gameLoadingText.textContent = text;
}

async function startGame() {
  if (state.playing || state.busy) return;
  const record = await db.getGame().catch(() => null);
  if (!record || !record.files?.length) {
    setStatus("error", "File game belum tersimpan. Pilih file .cue dan .bin dulu.");
    return;
  }
  state.saved = record;
  state.busy = true;
  render();
  showGame();
  setLoading("Menyiapkan file game…");

  try {
    const entries = [];
    for (const file of record.files) entries.push({ name: file.name, blob: file.blob });
    if (state.bios) entries.push({ name: state.bios.name, blob: state.bios.blob });

    const zip = await createZip(entries, (info) => {
      const percent = info.size ? Math.floor((info.loaded / info.size) * 100) : 100;
      setLoading(`Menyiapkan ${baseName(info.name)} (${info.index + 1}/${info.total}) — ${percent}%`);
    });
    const gameUrl = URL.createObjectURL(zip);
    state.gameUrl = gameUrl;
    setLoading("Memuat EmulatorJS…");
    launchEmulator(gameUrl);
  } catch (error) {
    showFatal("Gagal menyiapkan game: " + (error.message || String(error)));
  } finally {
    state.busy = false;
    render();
  }
}

function showFatal(message) {
  setLoading(message);
  el.gameLoading.classList.add("is-error");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "btn btn--ghost";
  retry.textContent = "Kembali ke menu";
  retry.addEventListener("click", () => window.location.reload());
  el.gameLoading.appendChild(retry);
}

function launchEmulator(gameUrl) {
  if (state.loaderLoaded) return;

  Object.assign(window, {
    EJS_player: "#game",
    EJS_core: "psx",
    EJS_gameUrl: gameUrl,
    EJS_gameName: GAME_TITLE,
    EJS_gameID: GAME_ID,
    EJS_pathtodata: EJS_CDN,
    EJS_color: "#7ec850",
    EJS_backgroundColor: "#0b120d",
    EJS_volume: 0.8,
    EJS_language: "en-US",
    EJS_disableAutoLang: true,
    EJS_startOnLoaded: true,
    EJS_disableCue: false,
    EJS_AdUrl: "",
    EJS_defaultOptions: {
      retroarch_core: "mednafen_psx_hw",
      "save-state-location": "browser",
      "save-state-slot": 1,
    },
    // Kontrol sentuh dan fullscreen memakai tombol sendiri, jadi tombol fullscreen bawaan disembunyikan.
    EJS_Buttons: { fullscreen: false },
    EJS_defaultControls: KEYBOARD_CONTROLS,
    EJS_ready: () => setLoading("Menyiapkan konsol PlayStation…"),
    EJS_onGameStart: () => {
      el.gameLoading.hidden = true;
      el.gameLoading.classList.remove("is-error");
      el.gameShell.classList.add("is-running");
      el.gameBar.hidden = false;
      updateFullscreenUi();
      // Coba kunci orientasi landscape di HP (tidak didukung di semua browser).
      try {
        screen.orientation?.lock?.("landscape").catch(() => {});
      } catch {
        /* abaikan */
      }
    },
  });

  // Catat error tak terduga dari script CDN supaya lebih mudah didiagnosis.
  window.addEventListener("error", (event) => {
    if (!state.playing) return;
    if (event.message && !/Script error/i.test(event.message)) {
      console.warn("EmulatorJS error:", event.message);
    }
  });

  state.loaderLoaded = true;
  const script = document.createElement("script");
  script.src = EJS_CDN + "loader.js";
  script.async = true;
  script.onerror = () => {
    state.loaderLoaded = false;
    showFatal("Gagal memuat EmulatorJS dari CDN. Periksa koneksi internet, lalu coba lagi.");
  };
  document.body.appendChild(script);
}

/* ---------- Fullscreen ---------- */

function fullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function updateFullscreenUi() {
  const active = fullscreenElement() === el.gameShell;
  el.gameShell.classList.toggle("is-fullscreen", active);
  el.fsBtn.setAttribute("aria-pressed", String(active));
  el.fsBtn.setAttribute("aria-label", active ? "Keluar dari layar penuh" : "Masuk layar penuh");
  el.fsLabel.textContent = active ? "Keluar penuh" : "Layar penuh";
  el.fsIcon.setAttribute("href", active ? "#i-collapse" : "#i-expand");
}

async function enterFullscreen() {
  const target = el.gameShell;
  const request = target.requestFullscreen?.bind(target) || target.webkitRequestFullscreen?.bind(target);
  if (!request) return false;
  try {
    await request({ navigationUI: "hide" });
  } catch {
    return false;
  }
  // Kunci landscape hanya bisa dicoba setelah masuk fullscreen, dan hanya di browser yang mendukung.
  try {
    await screen.orientation?.lock?.("landscape");
  } catch {
    /* orientasi tidak dikunci di browser ini */
  }
  return true;
}

async function exitFullscreen() {
  try {
    if (document.exitFullscreen) await document.exitFullscreen();
    else document.webkitExitFullscreen?.();
  } catch {
    /* abaikan */
  }
}

async function toggleFullscreen() {
  if (!state.playing) return;
  touch.releaseAll();
  if (fullscreenElement()) await exitFullscreen();
  else await enterFullscreen();
  updateFullscreenUi();
}

function handleFullscreenChange() {
  if (!fullscreenElement()) {
    try {
      screen.orientation?.unlock?.();
    } catch {
      /* abaikan */
    }
  }
  touch.releaseAll();
  updateFullscreenUi();
}

function leaveGame() {
  touch.releaseAll();
  const message = "Keluar ke menu? Simpan dulu progres lewat menu Save State atau simpan game di dalam game, karena keduanya belum tentu tersimpan otomatis.";
  if (!window.confirm(message)) return;
  if (fullscreenElement()) exitFullscreen().finally(() => window.location.reload());
  else window.location.reload();
}

/* ---------- Event ---------- */

el.dropZone.addEventListener("click", () => el.gameInput.click());
el.dropZone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    el.gameInput.click();
  }
});
el.gameInput.addEventListener("change", () => {
  addFiles(el.gameInput.files);
  el.gameInput.value = "";
});

["dragenter", "dragover"].forEach((type) =>
  el.dropZone.addEventListener(type, (event) => {
    event.preventDefault();
    el.dropZone.classList.add("is-dragover");
  }),
);
["dragleave", "dragend"].forEach((type) =>
  el.dropZone.addEventListener(type, () => el.dropZone.classList.remove("is-dragover")),
);
el.dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  el.dropZone.classList.remove("is-dragover");
  addFiles(event.dataTransfer?.files);
});

// Cegah browser membuka file kalau file dijatuhkan di luar drop zone.
["dragover", "drop"].forEach((type) =>
  window.addEventListener(type, (event) => {
    if (!el.dropZone.contains(event.target)) event.preventDefault();
  }),
);

el.savePlayBtn.addEventListener("click", () => evaluateSelection());
el.playBtn.addEventListener("click", startGame);
el.changeBtn.addEventListener("click", () => {
  state.pickerOpen = true;
  resetPending();
  render();
  el.dropZone.focus({ preventScroll: true });
});
el.cancelPickBtn.addEventListener("click", () => {
  state.pickerOpen = false;
  resetPending();
});
el.deleteBtn.addEventListener("click", async () => {
  const ok = window.confirm("Hapus file game yang tersimpan di browser ini? Kamu perlu memilih file .cue dan .bin lagi untuk bermain.");
  if (!ok) return;
  state.busy = true;
  render();
  try {
    await db.deleteGame();
    state.saved = null;
    state.pickerOpen = false;
    resetPending();
    setStatus("ok", "File game sudah dihapus dari browser ini.");
  } catch (error) {
    setStatus("error", "Gagal menghapus file: " + escapeHtml(error.message || String(error)));
  } finally {
    state.busy = false;
    render();
  }
});

el.biosChooseBtn.addEventListener("click", () => el.biosInput.click());
el.biosInput.addEventListener("change", () => {
  handleBiosFile(el.biosInput.files?.[0]);
  el.biosInput.value = "";
});
el.biosRemoveBtn.addEventListener("click", async () => {
  try {
    await db.deleteBios();
    state.bios = null;
    render();
  } catch (error) {
    setStatus("error", "Gagal menghapus BIOS: " + escapeHtml(error.message || String(error)));
  }
});
el.biosCard.addEventListener("dragover", (event) => {
  event.preventDefault();
  el.biosCard.classList.add("is-dragover");
});
el.biosCard.addEventListener("dragleave", () => el.biosCard.classList.remove("is-dragover"));
el.biosCard.addEventListener("drop", (event) => {
  event.preventDefault();
  el.biosCard.classList.remove("is-dragover");
  handleBiosFile(event.dataTransfer?.files?.[0]);
});

el.fsBtn.addEventListener("click", toggleFullscreen);
el.exitBtn.addEventListener("click", leaveGame);
document.addEventListener("fullscreenchange", handleFullscreenChange);
document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
updateFullscreenUi();

/* ---------- Mulai ---------- */

async function init() {
  render();
  try {
    const [saved, bios] = await Promise.all([db.getGame(), db.getBios()]);
    state.saved = saved || null;
    state.bios = bios || null;
  } catch (error) {
    setStatus("error", "Penyimpanan browser tidak bisa dipakai: " + escapeHtml(error.message || String(error)));
  }
  render();
}

init();
