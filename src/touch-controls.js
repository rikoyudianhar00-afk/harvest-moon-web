// Kontrol sentuh buatan sendiri (ikon SVG inline) yang mengirim input ke EmulatorJS.
// Input dikirim lewat window.EJS_emulator.gameManager.simulateInput(player, tombol, nilai),
// API yang sama dengan yang dipakai kontrol virtual bawaan EmulatorJS.

const STORAGE_KEY = "hmbtn-touch";

export function detectTouchDevice() {
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const points = (navigator.maxTouchPoints || 0) > 0;
  return coarse || points;
}

/**
 * @param {{container: HTMLElement, toggleButton?: HTMLElement|null, toggleLabel?: HTMLElement|null, onChange?: ((visible: boolean) => void)|null}} opts
 */
export function createTouchControls({ container, toggleButton = null, toggleLabel = null, onChange = null }) {
  let visible = false;
  const pressed = new Map(); // pointerId -> tombol yang sedang ditekan
  const buttons = Array.from(container.querySelectorAll(".tc-btn[data-input]"));

  function simulate(button, active) {
    const input = Number(button.dataset.input);
    if (!Number.isFinite(input)) return;
    const manager = window.EJS_emulator && window.EJS_emulator.gameManager;
    if (!manager || typeof manager.simulateInput !== "function") return;
    try {
      manager.simulateInput(0, input, active ? 1 : 0);
    } catch {
      /* emulator belum siap */
    }
  }

  function press(event, button) {
    event.preventDefault();
    if (container.hidden) return;
    if (pressed.has(event.pointerId)) return;
    pressed.set(event.pointerId, button);
    button.classList.add("is-pressed");
    try {
      button.setPointerCapture(event.pointerId);
    } catch {
      /* penangkapan pointer tidak didukung */
    }
    simulate(button, true);
  }

  function release(pointerId, force = false) {
    const button = pressed.get(pointerId);
    if (!button) return;
    pressed.delete(pointerId);
    button.classList.remove("is-pressed");
    if (!force && button.hasPointerCapture?.(pointerId)) {
      try {
        button.releasePointerCapture(pointerId);
      } catch {
        /* abaikan */
      }
    }
    simulate(button, false);
  }

  function releaseAll() {
    for (const pointerId of [...pressed.keys()]) release(pointerId, true);
  }

  for (const button of buttons) {
    button.addEventListener("pointerdown", (event) => press(event, button));
    button.addEventListener("pointerup", (event) => release(event.pointerId));
    button.addEventListener("pointercancel", (event) => release(event.pointerId));
    button.addEventListener("lostpointercapture", (event) => {
      // Hanya lepas kalau tombol masih dianggap ditekan (bukan sudah dilepas di pointerup).
      if (pressed.get(event.pointerId) === button) {
        pressed.delete(event.pointerId);
        button.classList.remove("is-pressed");
        simulate(button, false);
      }
    });
    button.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  // Lepas semua tombol kalau jendela kehilangan fokus atau tab disembunyikan.
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releaseAll();
  });

  function syncUi() {
    container.hidden = !visible;
    if (toggleButton) toggleButton.setAttribute("aria-pressed", String(visible));
    if (toggleLabel) toggleLabel.textContent = visible ? "Kontrol: Tampil" : "Kontrol: Sembunyi";
    if (onChange) onChange(visible);
  }

  function setVisible(next, persist = true) {
    visible = !!next;
    if (!visible) releaseAll();
    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, visible ? "on" : "off");
      } catch {
        /* localStorage tidak tersedia */
      }
    }
    syncUi();
  }

  let stored = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    /* localStorage tidak tersedia */
  }
  // Default: tampil di perangkat sentuh, sembunyi di desktop. Pilihan pengguna selalu dihormati.
  visible = stored === "on" || (stored !== "off" && detectTouchDevice());
  syncUi();
  if (toggleButton) toggleButton.addEventListener("click", () => setVisible(!visible));

  return { setVisible, isVisible: () => visible, releaseAll, buttons: () => buttons };
}
