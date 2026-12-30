// Mapping tombol keyboard dan kontroler (Gamepad API) untuk semua tombol PS1.
// Input dikirim ke EmulatorJS lewat gameManager.simulateInput(0, input, 1|0).
// Mapping disimpan di localStorage (hmbtn-mapping).

export const STORAGE_KEY = "hmbtn-mapping";

// Urutan tombol PS1 yang ditampilkan di UI beserta input EmulatorJS-nya.
export const PS_BUTTONS = [
  { input: 4, id: "up", label: "D-Pad Atas", icon: "#i-up" },
  { input: 5, id: "down", label: "D-Pad Bawah", icon: "#i-down" },
  { input: 6, id: "left", label: "D-Pad Kiri", icon: "#i-left" },
  { input: 7, id: "right", label: "D-Pad Kanan", icon: "#i-right" },
  { input: 9, id: "triangle", label: "Segitiga (△)", icon: "#i-triangle" },
  { input: 8, id: "circle", label: "Lingkaran (○)", icon: "#i-circle" },
  { input: 0, id: "cross", label: "Silang (✕)", icon: "#i-cross" },
  { input: 1, id: "square", label: "Kotak (□)", icon: "#i-square" },
  { input: 10, id: "l1", label: "L1", text: "L1" },
  { input: 12, id: "l2", label: "L2", text: "L2" },
  { input: 11, id: "r1", label: "R1", text: "R1" },
  { input: 13, id: "r2", label: "R2", text: "R2" },
  { input: 2, id: "select", label: "Select", icon: "#i-select" },
  { input: 3, id: "start", label: "Start", icon: "#i-start" },
];

// Default keyboard: Arrow = D-pad, Z/X/A/S = aksi, Q/E = L1/R1, 1/3 = L2/R2, Enter/V = Start/Select.
export const DEFAULT_KEYBOARD = {
  0: "z",
  1: "a",
  2: "v",
  3: "enter",
  4: "arrowup",
  5: "arrowdown",
  6: "arrowleft",
  7: "arrowright",
  8: "x",
  9: "s",
  10: "q",
  11: "e",
  12: "1",
  13: "3",
};

// Default gamepad (standard mapping): A/B/X/Y, bumper, trigger, Back/Start, D-pad.
export const DEFAULT_GAMEPAD = {
  0: 0, // Cross = A
  1: 2, // Square = X
  2: 8, // Select = Back
  3: 9, // Start = Start
  4: 12, // Up
  5: 13, // Down
  6: 14, // Left
  7: 15, // Right
  8: 1, // Circle = B
  9: 3, // Triangle = Y
  10: 4, // L1 = LB
  11: 5, // R1 = RB
  12: 6, // L2 = LT
  13: 7, // R2 = RT
};

const KEY_LABELS = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  enter: "Enter",
  " ": "Spasi",
  space: "Spasi",
  escape: "Esc",
  tab: "Tab",
  backspace: "Backspace",
  shift: "Shift",
  control: "Ctrl",
  alt: "Alt",
  capslock: "CapsLock",
  delete: "Delete",
};

/** Ubah KeyboardEvent.key menjadi token yang disimpan di mapping. */
export function normalizeKey(key) {
  if (key === " " || key === "Spacebar") return "space";
  const value = String(key || "").toLowerCase();
  return value;
}

export function keyLabel(token) {
  if (token == null || token === "") return "—";
  if (KEY_LABELS[token]) return KEY_LABELS[token];
  return token.length === 1 ? token.toUpperCase() : token;
}

export function padButtonLabel(index) {
  if (index == null || index === "") return "—";
  return `Tombol ${Number(index) + 1}`;
}

export function defaultMapping() {
  return { keyboard: { ...DEFAULT_KEYBOARD }, gamepad: { ...DEFAULT_GAMEPAD } };
}

function sanitizeMapping(raw) {
  const base = defaultMapping();
  if (!raw || typeof raw !== "object") return base;
  for (const btn of PS_BUTTONS) {
    const k = btn.input;
    if (raw.keyboard && typeof raw.keyboard[k] === "string" && raw.keyboard[k]) base.keyboard[k] = raw.keyboard[k];
    if (raw.gamepad && Number.isInteger(Number(raw.gamepad[k])) && raw.gamepad[k] !== null && raw.gamepad[k] !== "") {
      base.gamepad[k] = Number(raw.gamepad[k]);
    }
  }
  return base;
}

export function loadMapping(storage) {
  try {
    const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    const text = store?.getItem(STORAGE_KEY);
    if (!text) return defaultMapping();
    return sanitizeMapping(JSON.parse(text));
  } catch {
    return defaultMapping();
  }
}

export function saveMapping(mapping, storage) {
  try {
    const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    store?.setItem(STORAGE_KEY, JSON.stringify(mapping));
  } catch {
    /* localStorage tidak tersedia */
  }
}

function simulate(input, active) {
  const manager = typeof window !== "undefined" && window.EJS_emulator && window.EJS_emulator.gameManager;
  if (!manager || typeof manager.simulateInput !== "function") return;
  try {
    manager.simulateInput(0, input, active ? 1 : 0);
  } catch {
    /* emulator belum siap */
  }
}

/**
 * @param {{readGamepads?: () => any[], onStateChange?: () => void}} opts
 */
export function createInputMapping({ readGamepads, onStateChange } = {}) {
  let mapping = loadMapping();
  let enabled = false;
  const pressedKeys = new Map(); // token -> Set(input)
  const pressedPad = new Map(); // input -> boolean
  let activePadIndex = null;
  let captureKey = null; // (token, event) => boolean
  let capturePad = null; // (buttonIndex) => boolean
  let pollTimer = null;
  let lastPadName = "";
  const listeners = new Set();

  const getPads = () => {
    try {
      if (readGamepads) return Array.from(readGamepads() || []);
      if (typeof navigator !== "undefined" && navigator.getGamepads) return Array.from(navigator.getGamepads() || []);
    } catch {
      /* Gamepad API tidak tersedia */
    }
    return [];
  };

  function connectedPad() {
    const pads = getPads().filter(Boolean);
    if (!pads.length) {
      activePadIndex = null;
      return null;
    }
    let pad = pads.find((p) => p.index === activePadIndex);
    if (!pad) {
      pad = pads[0];
      activePadIndex = pad.index;
    }
    return pad;
  }

  function padName() {
    const pad = connectedPad();
    return pad ? pad.id || `Kontroler ${pad.index + 1}` : "";
  }

  function notify() {
    const name = padName();
    if (name !== lastPadName) lastPadName = name;
    if (onStateChange) onStateChange({ gamepadName: name, mapping: getMapping() });
    for (const fn of listeners) fn({ gamepadName: name, mapping: getMapping() });
  }

  function getMapping() {
    return { keyboard: { ...mapping.keyboard }, gamepad: { ...mapping.gamepad } };
  }

  function persist() {
    saveMapping(mapping);
    notify();
  }

  function findInputsForPadButton(buttonIndex) {
    const inputs = [];
    for (const btn of PS_BUTTONS) {
      if (mapping.gamepad[btn.input] === buttonIndex) inputs.push(btn.input);
    }
    return inputs;
  }

  function releaseAll() {
    for (const inputs of pressedKeys.values()) {
      for (const input of inputs) simulate(input, false);
    }
    pressedKeys.clear();
    for (const [input, active] of pressedPad) {
      if (active) simulate(input, false);
    }
    pressedPad.clear();
  }

  function isTypingTarget(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
  }

  function onKeyDown(event) {
    if (captureKey) {
      const handled = captureKey(normalizeKey(event.key), event);
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (!enabled) return;
    if (isTypingTarget(event.target)) return;
    const token = normalizeKey(event.key);
    if (event.repeat) {
      if (pressedKeys.has(token)) event.preventDefault();
      return;
    }
    const inputs = [];
    for (const btn of PS_BUTTONS) {
      if (mapping.keyboard[btn.input] === token) inputs.push(btn.input);
    }
    if (!inputs.length) return;
    event.preventDefault();
    pressedKeys.set(token, inputs);
    for (const input of inputs) simulate(input, true);
  }

  function onKeyUp(event) {
    if (captureKey) return;
    const token = normalizeKey(event.key);
    const inputs = pressedKeys.get(token);
    if (!inputs) return;
    if (enabled) event.preventDefault();
    pressedKeys.delete(token);
    for (const input of inputs) simulate(input, false);
  }

  function poll() {
    const pad = connectedPad();
    const name = pad ? pad.id || `Kontroler ${pad.index + 1}` : "";
    if (name !== lastPadName) {
      lastPadName = name;
      notify();
    }
    if (!pad) return;
    const buttons = pad.buttons || [];

    // Mode tangkap tombol untuk mapping kontroler: ambil tombol pertama yang baru ditekan.
    if (capturePad) {
      for (let i = 0; i < buttons.length; i++) {
        const now = !!(buttons[i] && (buttons[i].pressed || buttons[i].value > 0.5));
        const was = !!padState[i];
        padState[i] = now;
        if (now && !was) {
          capturePad(i);
          break;
        }
      }
      return;
    }

    // Perbarui status tombol yang ditekan (untuk deteksi rising edge saat masuk mode tangkap).
    for (let i = 0; i < buttons.length; i++) {
      padState[i] = !!(buttons[i] && (buttons[i].pressed || buttons[i].value > 0.5));
    }
    if (!enabled) return;

    for (const btn of PS_BUTTONS) {
      const buttonIndex = mapping.gamepad[btn.input];
      const pressed = !!(buttons[buttonIndex] && (buttons[buttonIndex].pressed || buttons[buttonIndex].value > 0.5));
      const was = !!pressedPad.get(btn.input);
      if (pressed !== was) {
        pressedPad.set(btn.input, pressed);
        simulate(btn.input, pressed);
      }
    }
  }

  let padState = {};

  function startPolling() {
    if (pollTimer != null) return;
    if (typeof setInterval === "function") pollTimer = setInterval(poll, 16);
  }

  function setEnabled(next) {
    enabled = !!next;
    if (!enabled) releaseAll();
    if (enabled) {
      pressedPad.clear();
    }
  }

  function setKey(input, token) {
    // Satu tombol keyboard hanya untuk satu input PS1.
    for (const btn of PS_BUTTONS) {
      if (btn.input !== input && mapping.keyboard[btn.input] === token) {
        mapping.keyboard[btn.input] = "";
      }
    }
    mapping.keyboard[input] = token;
    persist();
  }

  function setPadButton(input, buttonIndex) {
    for (const btn of PS_BUTTONS) {
      if (btn.input !== input && mapping.gamepad[btn.input] === buttonIndex) {
        mapping.gamepad[btn.input] = null;
      }
    }
    mapping.gamepad[input] = buttonIndex;
    persist();
  }

  function reset() {
    mapping = defaultMapping();
    persist();
  }

  if (typeof window !== "undefined") {
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", releaseAll);
    if (document) document.addEventListener("visibilitychange", () => {
      if (document.hidden) releaseAll();
    });
    window.addEventListener("gamepadconnected", () => notify());
    window.addEventListener("gamepaddisconnected", () => notify());
  }
  startPolling();

  return {
    getMapping,
    simulateInput: simulate,
    setEnabled,
    isEnabled: () => enabled,
    releaseAll,
    reset,
    setKey,
    setPadButton,
    getGamepadName: padName,
    getConnectedGamepads: () => getPads().filter(Boolean).map((p) => p.id || `Kontroler ${p.index + 1}`),
    startKeyCapture(onKey) {
      captureKey = (token, event) => onKey(token, event);
    },
    stopKeyCapture() {
      captureKey = null;
    },
    startPadCapture(onButton) {
      padState = {};
      const pad = connectedPad();
      if (pad && pad.buttons) {
        for (let i = 0; i < pad.buttons.length; i++) {
          padState[i] = !!(pad.buttons[i] && (pad.buttons[i].pressed || pad.buttons[i].value > 0.5));
        }
      }
      capturePad = (index) => onButton(index);
    },
    stopPadCapture() {
      capturePad = null;
    },
    isCapturing: () => !!(captureKey || capturePad),
    onStateChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    refresh() {
      notify();
    },
  };
}
