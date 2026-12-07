// Canonical card design defaults, presets, and dot-path config helpers.

export const CARD_W = 750;
export const CARD_H = 1000;

export const DEFAULT_GLOBAL_CONFIG = {
  frames: {
    Common: { family: "wood", autoSockets: true, fixedSockets: 3, customFile: "" },
    Rare: { family: "iron", autoSockets: true, fixedSockets: 3, customFile: "" },
    Legendary: { family: "brass", autoSockets: true, fixedSockets: 3, customFile: "" },
    Unique: { family: "brass", autoSockets: true, fixedSockets: 3, customFile: "" },
    autoTubes: false,
    tubeModeOverride: "auto",
    scale: 1.0,
    shadow: 18,
  },
  descBg: {
    Offensive: "Description BG Red.png",
    Defensive: "Description BG Blue.png",
    Utility: "Description BG Grey.png",
    customFile: "",
    useColor: false,
    color: "#1a2636",
    opacity: 1.0,
    brightness: 0.92,
    vignette: 0.35,
    clipPadding: 4,
  },
  art: {
    x: 375,
    y: 385,
    scale: 0.85,
    rotation: 0,
    shadow: 18,
    bgBrightness: 0.95,
    bgZoom: 1.0,
    bgOffsetX: 0,
    bgOffsetY: 0,
    showFallbackBg: true,
  },
  orbs: {
    visible: true,
    x: 375,
    y: 57,
    size: 68,
    gap: 6,
    shadow: 8,
    style: "plain",
  },
  categoryBadge: {
    visible: false,
    x: 105,
    y: 150,
    size: 62,
    shadow: 8,
  },
  name: {
    visible: true,
    center: true,
    letterSet: "wood_white",
    letterGap: -2,
    x: 375,
    y: 633,
    maxWidth: 590,
    fontFamily: "SFUFuturaExtraBold",
    fontSize: 36,
    autoShrink: true,
    minFontSize: 20,
    uppercase: true,
    letterSpacing: 1.0,
    align: "center",
    color: "#FFFFFF",
    strokeWidth: 4,
    strokeColor: "#14100d",
    shadowBlur: 6,
    plaqueStyle: "none",
    plaqueWidth: 540,
    plaqueHeight: 54,
    plaqueY: 678,
    plaqueColor: "#5c3b21",
    plaqueBorderColor: "#a87a4a",
    plaqueOpacity: 0.92,
  },
  description: {
    visible: true,
    center: true,
    x: 435,
    y: 808,
    width: 390,
    height: 110,
    fontFamily: "SFUFuturaBold",
    fontSize: 24,
    autoFit: true,
    minFontSize: 15,
    lineHeight: 1.25,
    uppercase: true,
    align: "center",
    color: "#F6F1E6",
    strokeWidth: 3,
    strokeColor: "#14100d",
    shadowBlur: 4,
    highlightKeywords: true,
    stripStatSentences: true,
    inlineIcons: "core",
    inlineIconScale: 1.18,
    inlineNumbers: "off",
    inlineNumberScale: 1.15,
    boxBgOpacity: 0,
  },
  stats: {
    iconTheme: "v2",
    numberSet: "wood_white",
    numberGap: -2,
    fontFamily: "SFUFuturaExtraBold",
    color: "#FFFFFF",
    strokeWidth: 4,
    strokeColor: "#14100d",
    shadowBlur: 5,
    metallicStyle: false,
    slot1: {
      visible: true,
      x: 90,
      y: 876,
      iconSize: 62,
      fontSize: 52,
      gap: 6,
      layout: "icon-left",
      numberSet: "",
      customIcon: "",
    },
    slot2: {
      visible: true,
      x: 245,
      y: 876,
      iconSize: 62,
      fontSize: 52,
      gap: 6,
      layout: "icon-left",
      numberSet: "",
      customIcon: "",
    },
    slot3: {
      visible: true,
      x: 405,
      y: 876,
      iconSize: 62,
      fontSize: 52,
      gap: 6,
      layout: "icon-left",
      numberSet: "",
      customIcon: "",
    },
    slot4: {
      visible: true,
      x: 560,
      y: 876,
      iconSize: 62,
      fontSize: 52,
      gap: 6,
      layout: "icon-left",
      numberSet: "",
      customIcon: "",
    },
  },
};

export const BUILTIN_PRESETS = [
  {
    id: "asset7_classic",
    name: "Asset 7 — Classic Split",
    description: "Tên trắng đậm ở phần trên khung dưới, chỉ số chính bên trái, mô tả bên phải, Cooldown/Durability 2 góc dưới.",
    config: deepMerge(DEFAULT_GLOBAL_CONFIG, {
      description: { center: false },
    }),
  },
  {
    id: "asset8_plaque",
    name: "Asset 8 — Wood Plaque",
    description: "Bảng tên gỗ đinh tán nằm trên thanh ngăn giữa, mô tả căn giữa, chỉ số kim loại bên dưới.",
    config: deepMerge(DEFAULT_GLOBAL_CONFIG, {
      name: {
        x: 375,
        y: 678,
        fontSize: 30,
        color: "#FDE6B8",
        plaqueStyle: "wood",
        plaqueWidth: 510,
        plaqueHeight: 50,
        plaqueY: 678,
        plaqueColor: "#6e4726",
        plaqueBorderColor: "#c29258",
      },
      description: {
        x: 375,
        y: 775,
        width: 560,
        height: 112,
        fontSize: 25,
      },
      stats: {
        metallicStyle: true,
        slot1: { x: 95, y: 892, layout: "icon-left" },
        slot2: { x: 245, y: 892, layout: "icon-left" },
        slot3: { x: 405, y: 892, layout: "icon-left" },
        slot4: { x: 565, y: 892, layout: "icon-left" },
      },
    }),
  },
  {
    id: "asset5_fullbleed",
    name: "Asset 5 — Full-Bleed Art",
    description: "Khung viền không thanh ngăn (Frame Common/Rare/Legendary), nền phủ kín toàn thẻ, dải tên bán trong suốt.",
    config: deepMerge(DEFAULT_GLOBAL_CONFIG, {
      frames: {
        Common: { family: "plain", autoSockets: false, fixedSockets: 0, customFile: "frame_common" },
        Rare: { family: "plain", autoSockets: false, fixedSockets: 0, customFile: "frame_rare" },
        Legendary: { family: "plain", autoSockets: false, fixedSockets: 0, customFile: "frame_legendary" },
        Unique: { family: "plain", autoSockets: false, fixedSockets: 0, customFile: "frame_legendary" },
      },
      orbs: { y: 50, size: 66 },
      categoryBadge: { visible: true, x: 96, y: 146, size: 64 },
      art: { x: 375, y: 380, scale: 0.92 },
      name: {
        x: 375,
        y: 706,
        fontSize: 33,
        plaqueStyle: "strip",
        plaqueWidth: 632,
        plaqueHeight: 50,
        plaqueY: 706,
        plaqueColor: "#7a2c1c",
        plaqueBorderColor: "#d4986a",
        plaqueOpacity: 0.86,
      },
      description: {
        x: 375,
        y: 800,
        width: 540,
        height: 110,
        fontSize: 23,
        boxBgOpacity: 0.56,
      },
      stats: {
        slot1: { x: 90, y: 902, layout: "icon-left" },
        slot2: { x: 245, y: 902, layout: "icon-left" },
        slot3: { x: 405, y: 902, layout: "icon-left" },
        slot4: { x: 558, y: 902, layout: "icon-left" },
      },
    }),
  },
  {
    id: "frame_set_fire_to_the_rain",
    name: "Frame — Set Fire to the Rain",
    description: "Khung gỗ phủ kín 3 lỗ ngọc, 2 thanh gỗ (tên ở thanh nhỏ), mô tả bên dưới.",
    config: deepMerge(DEFAULT_GLOBAL_CONFIG, {
      frames: {
        Common: { family: "plain", autoSockets: false, fixedSockets: 3, customFile: "frame_set_fire_to_the_rain" },
        Rare: { family: "plain", autoSockets: false, fixedSockets: 3, customFile: "frame_set_fire_to_the_rain" },
        Legendary: { family: "plain", autoSockets: false, fixedSockets: 3, customFile: "frame_set_fire_to_the_rain" },
        Unique: { family: "plain", autoSockets: false, fixedSockets: 3, customFile: "frame_set_fire_to_the_rain" },
      },
      orbs: { x: 373, y: 96, size: 80, gap: 15 },
      art: { x: 375, y: 370, scale: 0.92 },
      name: {
        x: 375,
        y: 675,
        fontSize: 32,
        plaqueStyle: "none",
        plaqueWidth: 440,
        plaqueHeight: 44,
        plaqueY: 675,
      },
      description: {
        x: 375,
        y: 845,
        width: 600,
        height: 100,
        fontSize: 23,
        boxBgOpacity: 0,
      },
      stats: {
        slot1: { x: 90, y: 925, layout: "icon-left" },
        slot2: { x: 245, y: 925, layout: "icon-left" },
        slot3: { x: 405, y: 925, layout: "icon-left" },
        slot4: { x: 558, y: 925, layout: "icon-left" },
      },
    }),
  },
  {
    id: "frame_glass_half_full",
    name: "Frame — Glass Half Full",
    description: "Khung gỗ phủ kín 3 lỗ ngọc, 1 thanh tên, mô tả bên dưới.",
    config: deepMerge(DEFAULT_GLOBAL_CONFIG, {
      frames: {
        Common: { family: "plain", autoSockets: false, fixedSockets: 3, customFile: "frame_glass_half_full" },
        Rare: { family: "plain", autoSockets: false, fixedSockets: 3, customFile: "frame_glass_half_full" },
        Legendary: { family: "plain", autoSockets: false, fixedSockets: 3, customFile: "frame_glass_half_full" },
        Unique: { family: "plain", autoSockets: false, fixedSockets: 3, customFile: "frame_glass_half_full" },
      },
      orbs: { x: 373, y: 96, size: 80, gap: 15 },
      art: { x: 375, y: 410, scale: 0.92 },
      name: {
        x: 375,
        y: 740,
        fontSize: 32,
        plaqueStyle: "none",
        plaqueWidth: 640,
        plaqueHeight: 50,
        plaqueY: 740,
      },
      description: {
        x: 375,
        y: 845,
        width: 600,
        height: 100,
        fontSize: 23,
        boxBgOpacity: 0,
      },
      stats: {
        slot1: { x: 90, y: 925, layout: "icon-left" },
        slot2: { x: 245, y: 925, layout: "icon-left" },
        slot3: { x: 405, y: 925, layout: "icon-left" },
        slot4: { x: 558, y: 925, layout: "icon-left" },
      },
    }),
  },
  {
    id: "wooden_card",
    name: "Wooden Card — gỗ 1–5 ngọc",
    description: "Khung gỗ óc chó mới (Wood Frame 1–5, thanh tên + ô mô tả), ngọc nằm khít trong các lỗ.",
    config: deepMerge(DEFAULT_GLOBAL_CONFIG, {
      frames: {
        Common: { family: "wood", autoSockets: true, fixedSockets: 3, customFile: "" },
        Rare: { family: "wood", autoSockets: true, fixedSockets: 3, customFile: "" },
        Legendary: { family: "wood", autoSockets: true, fixedSockets: 3, customFile: "" },
        Unique: { family: "wood", autoSockets: true, fixedSockets: 3, customFile: "" },
      },
      orbs: { x: 375, y: 90, size: 80, gap: 20 },
      name: { y: 745, fontSize: 34 },
      description: { y: 842, height: 110 },
      stats: {
        slot1: { y: 925 },
        slot2: { y: 925 },
        slot3: { y: 925 },
        slot4: { y: 925 },
      },
    }),
  },
];

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

export function deepMerge(base, override) {
  const out = isPlainObject(base) ? { ...base } : {};
  if (!isPlainObject(override)) return out;
  for (const [k, v] of Object.entries(override)) {
    if (isPlainObject(v) && isPlainObject(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) {
      out[k] = isPlainObject(v) ? deepClone(v) : Array.isArray(v) ? [...v] : v;
    }
  }
  return out;
}

export function mergeCardConfig(globalConfig, cardOverride) {
  const base = deepMerge(DEFAULT_GLOBAL_CONFIG, globalConfig || {});
  if (!isPlainObject(cardOverride)) return base;
  return deepMerge(base, cardOverride);
}

export function getByPath(obj, dotPath) {
  if (!obj || !dotPath) return undefined;
  const parts = dotPath.split(".");
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[p];
  }
  return cur;
}

export function setByPath(obj, dotPath, value) {
  const parts = dotPath.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!isPlainObject(cur[k])) cur[k] = {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
  return obj;
}

export function deleteByPath(obj, dotPath) {
  if (!isPlainObject(obj) || !dotPath) return;
  const parts = dotPath.split(".");
  const stack = [];
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!isPlainObject(cur[k])) return;
    stack.push([cur, k]);
    cur = cur[k];
  }
  delete cur[parts[parts.length - 1]];
  for (let i = stack.length - 1; i >= 0; i--) {
    const [parent, key] = stack[i];
    if (isPlainObject(parent[key]) && Object.keys(parent[key]).length === 0) {
      delete parent[key];
    } else {
      break;
    }
  }
}

export function hasOverride(cardOverride, dotPath) {
  return getByPath(cardOverride, dotPath) !== undefined;
}

export function hasAnyPrefixOverride(cardOverride, prefix) {
  if (!isPlainObject(cardOverride)) return false;
  const sub = prefix ? getByPath(cardOverride, prefix) : cardOverride;
  if (sub === undefined) return false;
  if (isPlainObject(sub)) return Object.keys(sub).length > 0;
  return true;
}

export function countOverrides(cardOverride) {
  if (!isPlainObject(cardOverride)) return 0;
  let count = 0;
  for (const v of Object.values(cardOverride)) {
    if (isPlainObject(v)) count += countOverrides(v);
    else if (v !== undefined) count += 1;
  }
  return count;
}
