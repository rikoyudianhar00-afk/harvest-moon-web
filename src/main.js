import * as db from "./db.js";
import { normalizeCue, matchCue, decodeCue, countTracks, biosFileName, fileKey, baseName } from "./cue.js";
import { createZip } from "./zip.js";
import { createTouchControls } from "./touch-controls.js";
import { createInputMapping, PS_BUTTONS, keyLabel, padButtonLabel } from "./mapping.js";
import { applyModsToGame, makeModRecord } from "./mods.js";
import { PRESETS, loadPreset, savePreset, getPreset, buildDefaultOptions } from "./performance.js";

const EJS_CDN = "https://cdn.emulatorjs.org/stable/data/";
const GAME_TITLE = "Harvest Moon: Back to Nature";
const GAME_ID = 1717;
const AUTOSTART_KEY = "hmbtn-autostart";
const DEFAULT_GB_SEARCH = "https://gamebanana.com/search?_sSearchString=Harvest%20Moon%20Back%20to%20Nature&_sModelName=Mod";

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
  fsBtn: $("fsBtn"),
  fsLabel: $("fsLabel"),
  fsIcon: $("fsIcon"),
  exitBtn: $("exitBtn"),
  menuBtn: $("menuBtn"),
  header: $("topbar"),
  // Menu ☰
  menuOverlay: $("menuOverlay"),
  menuBackdrop: $("menuBackdrop"),
  mainMenuPanel: $("mainMenuPanel"),
  modsPanel: $("modsPanel"),
  mappingPanel: $("mappingPanel"),
  mainMenuCloseBtn: $("mainMenuCloseBtn"),
  modsBackBtn: $("modsBackBtn"),
  modsCloseBtn: $("modsCloseBtn"),
  mappingBackBtn: $("mappingBackBtn"),
  mappingCloseBtn: $("mappingCloseBtn"),
  presetLow: $("presetLow"),
  presetHigh: $("presetHigh"),
  presetHint: $("presetHint"),
  menuModsBtn: $("menuModsBtn"),
  menuMappingBtn: $("menuMappingBtn"),
  menuTouchBtn: $("menuTouchBtn"),
  menuTouchState: $("menuTouchState"),
  menuFsBtn: $("menuFsBtn"),
  menuFsLabel: $("menuFsLabel"),
  menuFsIcon: $("menuFsIcon"),
  menuExitBtn: $("menuExitBtn"),
  // Mod manager
  gbNote: $("gbNote"),
  gbRefreshBtn: $("gbRefreshBtn"),
  gbSearchLink: $("gbSearchLink"),
  gbList: $("gbList"),
  modAddBtn: $("modAddBtn"),
  modInput: $("modInput"),
  modStatus: $("modStatus"),
  localModList: $("localModList"),
  modReport: $("modReport"),
  // Mapping
  padStatus: $("padStatus"),
  mappingReset: $("mappingReset"),
  mappingRows: $("mappingRows"),
  mappingMsg: $("mappingMsg"),
};

const state = {
  saved: null,
  bios: null,
  pendingCue: null, // { name, file }
  pendingBins: new Map(), // fileKey -> File
  pickerOpen: false,
  playing: false,
  busy: false,
  loaderLoaded: false,
  preset: loadPreset(),
  menuOpen: false,
  activePanel: "main",
  capture: null, // { kind: "keyboard"|"gamepad", input, el }
  mods: [],
  modReport: null,
  gbData: null,
  gbLoading: false,
  gbError: "",
};

let touchReady = false;
const touch = createTouchControls({
  container: el.touchControls,
  toggleButton: el.touchToggle,
  onChange: () => {
    if (touchReady) renderMenuState();
  },
});
touchReady = true;

const mapping = createInputMapping({
  onStateChange: ({ gamepadName }) => updatePadStatus(gamepadName),
});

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
  state.menuOpen = false;
  el.setupView.hidden = true;
  el.gameView.hidden = false;
  el.header.hidden = true;
  el.gameShell.classList.remove("is-running", "menu-open");
  el.gameBar.hidden = true;
  el.menuOverlay.hidden = true;
  cancelCapture(true);
  mapping.setEnabled(false);
  touch.releaseAll();
  document.body.classList.add("is-playing");
  renderMenuState();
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

/* ---------- Menu ☰ dan pause ---------- */

function emulatorPause(paused) {
  const emu = window.EJS_emulator;
  try {
    if (paused) {
      if (typeof emu?.pause === "function") emu.pause(true);
      else emu?.gameManager?.toggleMainLoop?.(0);
    } else {
      if (typeof emu?.play === "function") emu.play(true);
      else emu?.gameManager?.toggleMainLoop?.(1);
    }
  } catch {
    /* emulator belum siap */
  }
}

function renderMenuState() {
  const preset = getPreset(state.preset);
  for (const button of [el.presetLow, el.presetHigh]) {
    button.setAttribute("aria-checked", String(button.dataset.preset === state.preset));
  }
  if (el.presetHint) el.presetHint.textContent = preset.description;
  if (el.menuTouchBtn) {
    el.menuTouchBtn.setAttribute("aria-pressed", String(touch.isVisible()));
    el.menuTouchState.textContent = touch.isVisible() ? "Tampil" : "Sembunyi";
  }
  const fsActive = fullscreenElement() === el.gameShell;
  if (el.menuFsLabel) el.menuFsLabel.textContent = fsActive ? "Keluar layar penuh" : "Layar penuh";
  if (el.menuFsIcon) el.menuFsIcon.setAttribute("href", fsActive ? "#i-collapse" : "#i-expand");
  if (el.menuBtn) el.menuBtn.setAttribute("aria-expanded", String(state.menuOpen));
}

function showPanel(name) {
  state.activePanel = name;
  el.mainMenuPanel.hidden = name !== "main";
  el.modsPanel.hidden = name !== "mods";
  el.mappingPanel.hidden = name !== "mapping";
  if (name === "mods") {
    loadLocalMods();
    ensureGameBanana(false);
  } else if (name === "mapping") {
    el.mappingMsg.textContent = "";
    renderMapping();
  }
  renderMenuState();
}

function openMenu(panel = "main") {
  if (!state.playing || state.menuOpen) return;
  state.menuOpen = true;
  el.menuOverlay.hidden = false;
  el.gameShell.classList.add("menu-open");
  touch.releaseAll();
  mapping.setEnabled(false);
  emulatorPause(true);
  showPanel(panel);
}

function closeMenu({ resume = true } = {}) {
  if (!state.menuOpen) return;
  cancelCapture(true);
  state.menuOpen = false;
  state.activePanel = "main";
  el.menuOverlay.hidden = true;
  el.gameShell.classList.remove("menu-open");
  renderMenuState();
  if (resume && state.playing) {
    emulatorPause(false);
    mapping.setEnabled(true);
  }
}

async function changePreset(id) {
  if (!PRESETS[id] || state.preset === id) return;
  state.preset = savePreset(id);
  document.documentElement.dataset.perf = state.preset;
  renderMenuState();
  if (!state.playing) return;
  // Ganti core/opsi butuh mulai ulang emulator. Simpan penanda agar game otomatis jalan lagi.
  try {
    sessionStorage.setItem(AUTOSTART_KEY, "1");
  } catch {
    /* abaikan */
  }
  closeMenu({ resume: false });
  if (fullscreenElement()) await exitFullscreen();
  window.location.reload();
}

/* ---------- Mapping tombol ---------- */

function updatePadStatus(name) {
  if (!el.padStatus) return;
  const pads = mapping.getConnectedGamepads();
  if (pads.length) {
    el.padStatus.textContent = "Kontroler terhubung: " + pads.join(", ");
  } else if (name) {
    el.padStatus.textContent = "Kontroler terhubung: " + name;
  } else {
    el.padStatus.textContent = "Kontroler: tidak terdeteksi";
  }
}

function mappingLabelHtml(btn) {
  const icon = btn.icon
    ? `<svg aria-hidden="true"><use href="${btn.icon}"></use></svg>`
    : `<span class="map-text">${escapeHtml(btn.text)}</span>`;
  return `${icon}<span>${escapeHtml(btn.label)}</span>`;
}

function renderMapping() {
  const map = mapping.getMapping();
  el.mappingRows.innerHTML = PS_BUTTONS.map((btn) => {
    const capturing = state.capture && state.capture.input === btn.input;
    const keyText = capturing && state.capture.kind === "keyboard" ? "Tekan tombol…" : keyLabel(map.keyboard[btn.input]);
    const padText = capturing && state.capture.kind === "gamepad" ? "Tekan tombol…" : padButtonLabel(map.gamepad[btn.input]);
    return `
      <div class="mapping-row" data-input="${btn.input}">
        <span class="mapping-label">${mappingLabelHtml(btn)}</span>
        <button type="button" class="map-btn${capturing && state.capture.kind === "keyboard" ? " is-capturing" : ""}" data-kind="keyboard" data-input="${btn.input}" aria-label="Ubah tombol keyboard untuk ${escapeHtml(btn.label)}">${escapeHtml(keyText)}</button>
        <button type="button" class="map-btn${capturing && state.capture.kind === "gamepad" ? " is-capturing" : ""}" data-kind="gamepad" data-input="${btn.input}" aria-label="Ubah tombol kontroler untuk ${escapeHtml(btn.label)}">${escapeHtml(padText)}</button>
      </div>`;
  }).join("");
  updatePadStatus(mapping.getGamepadName());
}

function cancelCapture(silent = false) {
  if (!state.capture && !mapping.isCapturing()) return;
  state.capture = null;
  mapping.stopKeyCapture();
  mapping.stopPadCapture();
  if (!silent) {
    renderMapping();
    el.mappingMsg.textContent = "Mapping dibatalkan.";
  }
}

function startCapture(kind, input, button) {
  cancelCapture(true);
  const btn = PS_BUTTONS.find((b) => b.input === input);
  const label = btn ? btn.label : `Tombol ${input}`;
  state.capture = { kind, input };
  button.classList.add("is-capturing");
  button.textContent = kind === "keyboard" ? "Tekan tombol…" : "Tekan tombol kontroler…";
  el.mappingMsg.textContent =
    kind === "keyboard"
      ? `Tekan tombol keyboard baru untuk ${label}. Esc untuk batal.`
      : `Tekan tombol pada kontroler untuk ${label}. Esc untuk batal.`;

  if (kind === "keyboard") {
    mapping.startKeyCapture((token) => {
      mapping.stopKeyCapture();
      if (token === "escape") {
        state.capture = null;
        renderMapping();
        el.mappingMsg.textContent = "Mapping dibatalkan.";
        return true;
      }
      state.capture = null;
      mapping.setKey(input, token);
      renderMapping();
      el.mappingMsg.textContent = `${label} dipetakan ke ${keyLabel(token)}.`;
      return true;
    });
  } else {
    mapping.startPadCapture((index) => {
      mapping.stopPadCapture();
      if (index == null) return;
      state.capture = null;
      mapping.setPadButton(input, index);
      renderMapping();
      el.mappingMsg.textContent = `${label} dipetakan ke ${padButtonLabel(index)}.`;
    });
  }
}

/* ---------- Mod manager ---------- */

function setModStatus(kind, html) {
  el.modStatus.className = "status" + (kind ? " status--" + kind : "");
  el.modStatus.innerHTML = html || "";
}

function safeGbUrl(url) {
  if (!url || typeof url !== "string") return "";
  try {
    const parsed = new URL(url, "https://gamebanana.com");
    if (parsed.protocol === "https:" && /(^|\.)gamebanana\.com$/i.test(parsed.hostname)) return parsed.href;
  } catch {
    /* URL tidak valid */
  }
  return "";
}

async function loadLocalMods() {
  try {
    state.mods = await db.listMods();
  } catch (error) {
    state.mods = [];
    setModStatus("error", "Gagal membaca daftar mod: " + escapeHtml(error.message || String(error)));
  }
  renderLocalMods();
}

function renderModReport() {
  if (!el.modReport) return;
  const report = state.modReport;
  if (!report) {
    el.modReport.textContent = "Mod aktif diterapkan saat game dimulai atau dimulai ulang.";
    return;
  }
  const parts = [];
  if (report.applied.length) {
    parts.push("Diterapkan saat boot: " + report.applied.map((a) => `${a.name} (${a.records} perubahan)`).join(", "));
  }
  if (report.skipped.length) {
    parts.push("Dilewati: " + report.skipped.map((s) => `${s.name} — ${s.reason}`).join("; "));
  }
  if (!parts.length) parts.push("Tidak ada mod aktif yang diterapkan saat boot.");
  el.modReport.textContent = parts.join(" · ");
}

function renderLocalMods() {
  const mods = state.mods || [];
  if (!mods.length) {
    el.localModList.innerHTML = '<p class="mod-empty">Belum ada mod dari perangkat.</p>';
  } else {
    el.localModList.innerHTML = mods
      .map((mod) => {
        const badge = mod.compatible
          ? '<span class="mod-badge mod-badge--ok">Didukung</span>'
          : '<span class="mod-badge mod-badge--bad">Tidak kompatibel</span>';
        const toggle = mod.compatible
          ? `<button type="button" class="btn btn--small btn--ghost mod-toggle" data-action="toggle" data-id="${escapeHtml(mod.id)}" aria-pressed="${mod.enabled ? "true" : "false"}">${mod.enabled ? "Aktif" : "Nonaktif"}</button>`
          : '<button type="button" class="btn btn--small btn--ghost" disabled>Tidak didukung</button>';
        return `
          <div class="mod-card" data-mod-id="${escapeHtml(mod.id)}">
            <div class="mod-card__head">
              <div>
                <div class="mod-card__name">${escapeHtml(mod.fileName)}</div>
                <div class="mod-card__meta">${escapeHtml(formatSize(mod.size))} · ${escapeHtml(mod.ext ? "." + mod.ext : "tanpa ekstensi")}</div>
              </div>
              ${badge}
            </div>
            ${mod.compatible ? "" : `<p class="mod-card__reason">${escapeHtml(mod.reason || "Tidak kompatibel dengan versi PS1/browser.")}</p>`}
            <div class="mod-card__actions">
              ${toggle}
              <button type="button" class="btn btn--small btn--danger-ghost" data-action="delete" data-id="${escapeHtml(mod.id)}" aria-label="Hapus mod ${escapeHtml(mod.fileName)}">Hapus</button>
            </div>
          </div>`;
      })
      .join("");
  }
  renderModReport();
}

async function handleModFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const messages = [];
  let hasIncompatible = false;
  try {
    for (const file of files) {
      const record = makeModRecord(file);
      await db.putMod(record);
      if (record.compatible) {
        messages.push(`<b>${escapeHtml(file.name)}</b>: ditambahkan dan aktif.`);
      } else {
        hasIncompatible = true;
        messages.push(`<b>${escapeHtml(file.name)}</b>: ${escapeHtml(record.reason)}`);
      }
    }
    state.mods = await db.listMods();
    renderLocalMods();
    setModStatus(hasIncompatible ? "warn" : "ok", messages.join("<br>"));
  } catch (error) {
    setModStatus("error", "Gagal menyimpan mod: " + escapeHtml(error.message || String(error)));
  }
}

async function ensureGameBanana(refresh = false) {
  if (state.gbLoading) return;
  if (!refresh && state.gbData) {
    renderGbList();
    return;
  }
  state.gbLoading = true;
  state.gbError = "";
  if (!state.gbData) renderGbList();
  try {
    const res = await fetch("/api/gamebanana" + (refresh ? "?refresh=1" : ""), { headers: { Accept: "application/json" } });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok !== true) throw new Error(data?.error || "HTTP " + res.status);
    state.gbData = data;
  } catch (error) {
    state.gbError = error.message || String(error);
    if (refresh) state.gbData = null;
  } finally {
    state.gbLoading = false;
    renderGbList();
  }
}

function renderGbList() {
  const data = state.gbData;
  const searchUrl = safeGbUrl(data?.searchUrl) || DEFAULT_GB_SEARCH;
  el.gbSearchLink.href = searchUrl;
  el.gbNote.textContent =
    data?.note || "Daftar mod diambil lewat API resmi GameBanana. Unduhan tetap lewat halaman resmi GameBanana.";

  if (state.gbLoading && !data) {
    el.gbList.innerHTML = '<p class="mod-empty">Memuat daftar mod dari GameBanana…</p>';
    return;
  }
  if (state.gbError && !data) {
    el.gbList.innerHTML = `<div class="mod-card"><p class="mod-card__desc">Gagal memuat data GameBanana (${escapeHtml(state.gbError)}). Pakai tombol "Cari di GameBanana" untuk membuka halaman pencarian resmi.</p></div>`;
    return;
  }
  const mods = data?.mods || [];
  if (!mods.length) {
    el.gbList.innerHTML =
      '<p class="mod-empty">Belum ada mod Harvest Moon yang terdaftar untuk daftar ini. Coba tombol "Cari di GameBanana".</p>';
    return;
  }
  el.gbList.innerHTML = mods
    .map((mod) => {
      const url = safeGbUrl(mod.profileUrl) || searchUrl;
      const meta = [mod.author, mod.category, mod.game].filter(Boolean).map(escapeHtml).join(" · ");
      return `
        <div class="mod-card" data-gb-id="${escapeHtml(mod.id)}">
          <div class="mod-card__head">
            <div class="mod-card__name">${escapeHtml(mod.name)}</div>
            ${mod.hasFiles === false ? "" : '<span class="mod-badge mod-badge--ok">Ada file</span>'}
          </div>
          <div class="mod-card__meta">${meta}</div>
          ${mod.description ? `<p class="mod-card__desc">${escapeHtml(mod.description)}</p>` : ""}
          <div class="mod-card__links">
            <a class="btn btn--small btn--primary" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" aria-label="Buka ${escapeHtml(mod.name)} di GameBanana">
              <svg class="btn__icon" aria-hidden="true"><use href="#i-external"></use></svg> Buka &amp; unduh di GameBanana
            </a>
          </div>
        </div>`;
    })
    .join("");
}

/* ---------- Kontrol game ---------- */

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
    const mods = await db.listMods().catch(() => []);
    const entries = [];
    for (const file of record.files) entries.push({ name: file.name, role: file.role, blob: file.blob });
    if (state.bios) entries.push({ name: state.bios.name, blob: state.bios.blob });

    const enabledMods = mods.filter((m) => m.enabled);
    let filesForZip = entries;
    if (enabledMods.length) {
      setLoading("Menerapkan mod…");
      const modResult = await applyModsToGame(entries, mods);
      state.modReport = { applied: modResult.applied, skipped: modResult.skipped };
      filesForZip = modResult.files;
      renderModReport();
    } else {
      state.modReport = { applied: [], skipped: [] };
    }

    const zip = await createZip(filesForZip, (info) => {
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

  // Hapus setelan EmulatorJS lama untuk game ini supaya preset grafis yang dipilih selalu dipakai.
  try {
    localStorage.removeItem(`ejs-${GAME_ID}-psx-${GAME_TITLE}-settings`);
  } catch {
    /* abaikan */
  }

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
    EJS_defaultOptions: buildDefaultOptions(state.preset),
    // Keyboard dan kontroler ditangani aplikasi lewat modul mapping (simulateInput),
    // jadi kontrol bawaan EmulatorJS dikosongkan agar tidak mengirim input ganda.
    EJS_defaultControls: { 0: {}, 1: {}, 2: {}, 3: {} },
    // Kontrol sentuh dan fullscreen memakai tombol sendiri, jadi tombol fullscreen bawaan disembunyikan.
    EJS_Buttons: { fullscreen: false },
    EJS_ready: () => setLoading("Menyiapkan konsol PlayStation…"),
    EJS_onGameStart: () => {
      el.gameLoading.hidden = true;
      el.gameLoading.classList.remove("is-error");
      el.gameShell.classList.add("is-running");
      el.gameBar.hidden = false;
      updateFullscreenUi();
      renderMenuState();
      mapping.setEnabled(!state.menuOpen);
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
  renderMenuState();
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
  try {
    sessionStorage.removeItem(AUTOSTART_KEY);
  } catch {
    /* abaikan */
  }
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

// Menu ☰
el.menuBtn.addEventListener("click", () => {
  if (state.menuOpen) closeMenu();
  else openMenu("main");
});
el.menuBackdrop.addEventListener("click", () => closeMenu());
el.mainMenuCloseBtn.addEventListener("click", () => closeMenu());
el.modsCloseBtn.addEventListener("click", () => closeMenu());
el.mappingCloseBtn.addEventListener("click", () => closeMenu());
el.modsBackBtn.addEventListener("click", () => {
  cancelCapture(true);
  showPanel("main");
});
el.mappingBackBtn.addEventListener("click", () => {
  cancelCapture(true);
  showPanel("main");
});
el.menuModsBtn.addEventListener("click", () => showPanel("mods"));
el.menuMappingBtn.addEventListener("click", () => showPanel("mapping"));
el.menuTouchBtn.addEventListener("click", () => {
  touch.setVisible(!touch.isVisible());
  renderMenuState();
});
el.menuFsBtn.addEventListener("click", async () => {
  await toggleFullscreen();
  renderMenuState();
});
el.menuExitBtn.addEventListener("click", () => leaveGame());
el.presetLow.addEventListener("click", () => changePreset("low"));
el.presetHigh.addEventListener("click", () => changePreset("high"));

window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!state.menuOpen) return;
  if (mapping.isCapturing()) return;
  closeMenu();
});

// Konfirmasi keluar dari panel menu tidak menutup paksa game; cukup hentikan input saat panel terbuka.

// Mapping tombol
el.mappingRows.addEventListener("click", (event) => {
  const button = event.target.closest(".map-btn");
  if (!button) return;
  const kind = button.dataset.kind;
  const input = Number(button.dataset.input);
  if (!Number.isFinite(input)) return;
  startCapture(kind, input, button);
});
el.mappingReset.addEventListener("click", () => {
  cancelCapture(true);
  mapping.reset();
  renderMapping();
  el.mappingMsg.textContent = "Mapping dikembalikan ke default.";
});

// Mod manager
el.modAddBtn.addEventListener("click", () => el.modInput.click());
el.modInput.addEventListener("change", () => {
  handleModFiles(el.modInput.files);
  el.modInput.value = "";
});
el.gbRefreshBtn.addEventListener("click", () => ensureGameBanana(true));
el.localModList.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const mod = state.mods.find((m) => m.id === button.dataset.id);
  if (!mod) return;
  try {
    if (button.dataset.action === "toggle") {
      if (!mod.compatible) return;
      mod.enabled = !mod.enabled;
      await db.putMod(mod);
      renderLocalMods();
      setModStatus("ok", `Mod ${escapeHtml(mod.fileName)} ${mod.enabled ? "diaktifkan" : "dinonaktifkan"}. Berlaku saat game dimulai ulang.`);
    } else if (button.dataset.action === "delete") {
      await db.deleteModById(mod.id);
      state.mods = await db.listMods();
      renderLocalMods();
      setModStatus("ok", `Mod ${escapeHtml(mod.fileName)} dihapus.`);
    }
  } catch (error) {
    setModStatus("error", "Gagal mengubah mod: " + escapeHtml(error.message || String(error)));
  }
});

/* ---------- Mulai ---------- */

async function init() {
  document.documentElement.dataset.perf = state.preset;
  renderMenuState();
  render();
  try {
    const [saved, bios, mods] = await Promise.all([db.getGame(), db.getBios(), db.listMods().catch(() => [])]);
    state.saved = saved || null;
    state.bios = bios || null;
    state.mods = mods || [];
  } catch (error) {
    setStatus("error", "Penyimpanan browser tidak bisa dipakai: " + escapeHtml(error.message || String(error)));
  }
  render();
  renderModReport();

  let autostart = false;
  try {
    autostart = sessionStorage.getItem(AUTOSTART_KEY) === "1";
    sessionStorage.removeItem(AUTOSTART_KEY);
  } catch {
    /* abaikan */
  }
  if (autostart && state.saved) startGame();
}

init();
