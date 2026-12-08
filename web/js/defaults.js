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
    artSet: "v3",
    x: 375,
    y: 413,
    scale: 0.77,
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
    y: 87,
    size: 95,
    gap: 20,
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
    y: 744,
    maxWidth: 590,
    fontFamily: "SFUFuturaExtraBold",
    fontSize: 34,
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
    y: 842,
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
    iconTheme: "only_text",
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
      y: 925,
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
      y: 925,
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
      y: 925,
      iconSize: 62,
      fontSize: 52,
      gap: 6,
      layout: "icon-left",
      numberSet: "",
      customIcon: "",
    },
    slot4: {
      visible: true,
      x: 581,
      y: 904,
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
    id: "wooden_card",
    name: "Wood / Iron / Brass — 1–5 ngọc",
    description: "Khung Gỗ (Common), Sắt rèn (Rare), Đồng thau (Legendary/Unique) 1–5 ngọc, thanh tên + ô mô tả chuẩn.",
    config: deepMerge(DEFAULT_GLOBAL_CONFIG, {
      frames: {
        Common: { family: "wood", autoSockets: true, fixedSockets: 3, customFile: "" },
        Rare: { family: "iron", autoSockets: true, fixedSockets: 3, customFile: "" },
        Legendary: { family: "brass", autoSockets: true, fixedSockets: 3, customFile: "" },
        Unique: { family: "brass", autoSockets: true, fixedSockets: 3, customFile: "" },
      },
      art: { artSet: "v3", y: 413, scale: 0.77 },
      orbs: { x: 375, y: 87, size: 95, gap: 20 },
      name: { y: 744, fontSize: 34, letterSet: "wood_white" },
      description: { y: 842, height: 110 },
      stats: {
        iconTheme: "only_text",
        numberSet: "wood_white",
        slot1: { y: 925 },
        slot2: { y: 925 },
        slot3: { y: 925 },
        slot4: { x: 581, y: 904 },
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
