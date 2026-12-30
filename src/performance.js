// Preset grafis dan performa untuk EmulatorJS.
// "low" (Lancar/Hemat) memakai core pcsx_rearmed yang lebih ringan, tanpa shader/filter,
// frameskip otomatis, dan opsi hemat CPU. "high" (Normal/HD) memakai mednafen_psx_hw.

const STORAGE_KEY = "hmbtn-gfx";

export const PRESETS = {
  low: {
    id: "low",
    label: "Lancar / Hemat",
    description: "Core ringan pcsx_rearmed, resolusi asli 240p, frameskip otomatis, tanpa shader/filter. Untuk HP lama.",
    core: "pcsx_rearmed",
    defaultOptions: {
      retroarch_core: "pcsx_rearmed",
      shader: "disabled",
      vsync: "disabled",
      fps: "hide",
      "save-state-location": "browser",
      "save-state-slot": 1,
      // pcsx_rearmed: lewati frame otomatis saat buffer audio mulai menipis (mengurangi crackle/lag).
      pcsx_rearmed_frameskip_type: "Auto (Threshold)",
      pcsx_rearmed_frameskip_threshold: "45",
      // Matikan efek yang menambah beban render/audio.
      pcsx_rearmed_dithering: "disabled",
      pcsx_rearmed_neon_enhancement_enable: "disabled",
      pcsx_rearmed_spu_reverb: "disabled",
      pcsx_rearmed_spu_interpolation: "Simple",
      pcsx_rearmed_neon_interlace_enable_v2: "disabled",
    },
  },
  high: {
    id: "high",
    label: "Normal / HD",
    description: "Core mednafen_psx_hw dengan resolusi internal 2x, tanpa shader/filter berat. Untuk PC atau HP baru.",
    core: "mednafen_psx_hw",
    defaultOptions: {
      retroarch_core: "mednafen_psx_hw",
      shader: "disabled",
      fps: "hide",
      "save-state-location": "browser",
      "save-state-slot": 1,
      beetle_psx_hw_internal_resolution: "2x",
      beetle_psx_hw_dither_mode: "disabled",
      beetle_psx_hw_filter: "nearest",
    },
  },
};

export function isLowEndDevice() {
  try {
    const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    const touch = (typeof navigator !== "undefined" && (navigator.maxTouchPoints || 0) > 0) || false;
    return coarse || touch;
  } catch {
    return false;
  }
}

export function defaultPresetId() {
  // Default di HP/tablet sentuh: hemat. Di desktop: normal.
  return isLowEndDevice() ? "low" : "high";
}

export function loadPreset(storage) {
  try {
    const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    const stored = store?.getItem(STORAGE_KEY);
    if (stored && PRESETS[stored]) return stored;
  } catch {
    /* localStorage tidak tersedia */
  }
  return defaultPresetId();
}

export function savePreset(id, storage) {
  const value = PRESETS[id] ? id : defaultPresetId();
  try {
    const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    store?.setItem(STORAGE_KEY, value);
  } catch {
    /* localStorage tidak tersedia */
  }
  return value;
}

export function getPreset(id) {
  return PRESETS[id] || PRESETS[defaultPresetId()];
}

/** Gabungkan defaultOptions preset dengan opsi dasar aplikasi. */
export function buildDefaultOptions(id) {
  const preset = getPreset(id);
  return { ...preset.defaultOptions };
}

export const PRESET_STORAGE_KEY = STORAGE_KEY;
