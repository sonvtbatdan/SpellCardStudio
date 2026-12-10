import {
  BUILTIN_PRESETS,
  CARD_H,
  CARD_W,
  DEFAULT_GLOBAL_CONFIG,
  countOverrides,
  deepClone,
  deepMerge,
  deleteByPath,
  getByPath,
  hasAnyPrefixOverride,
  hasOverride,
  mergeCardConfig,
  setByPath,
} from "./defaults.js";
import { CardRenderer } from "./renderer.js";

const renderer = new CardRenderer();

const appState = {
  spells: [],
  baseGameplay: {},
  assets: { frames: {}, descBgs: [], spellBgs: [], spellArts: [], orbs: {}, icons: [], iconThemes: [], numberSets: [], letterSets: [], cardTitleSets: [], fonts: [] },
  paths: {},
  globalConfig: deepClone(DEFAULT_GLOBAL_CONFIG),
  cardOverrides: {},
  spellEdits: {},
  gameplayEdits: {},
  customPresets: [],
  activeId: null,
  selectedIds: new Set(),
  lastTickIndex: -1,
  forceGlobalMode: false,
  activePresetId: BUILTIN_PRESETS[0].id,
  viewMode: "single",
  previewLevel: 0,
  rightTab: "gameplay",
  autoSyncText: true,
  syncing: false,
  showGuides: false,
  zoom: 0.72,
  selectedElement: null,
  dragCenterLocked: false,
  dirty: false,
  undoStack: [],
  redoStack: [],
  hitRects: {},
  iconPickerContext: null, // { target: 'config'|'spellData', pathOrSlot }
  uploadTarget: null, // 'art'|'bg'|'frames'|'icons'|'desc_bg'
};

const GAMEPLAY_PARAM_DEFS = [
  { key: "d", label: "Sát thương (Damage)", group: "Tấn công", defaultVal: 3 },
  { key: "hits", label: "Số đòn (Hits)", group: "Tấn công", defaultVal: 2 },
  { key: "burn", label: "Burn (Thiêu đốt)", group: "Tấn công", defaultVal: 1 },
  { key: "shield", label: "Giáp (Shield)", group: "Phòng thủ", defaultVal: 2 },
  { key: "heal", label: "Hồi máu (Heal)", group: "Phòng thủ", defaultVal: 2 },
  { key: "dodge", label: "Né đòn (Dodge)", group: "Phòng thủ", defaultVal: 1 },
  { key: "thorns", label: "Phản gai (Thorns)", group: "Phòng thủ", defaultVal: 1 },
  { key: "power", label: "Sức mạnh (Might)", group: "Phòng thủ", defaultVal: 1 },
  { key: "weak", label: "Làm yếu (Weakened)", group: "Khống chế", defaultVal: 1 },
  { key: "vuln", label: "Dễ tổn thương (Vuln)", group: "Khống chế", defaultVal: 1 },
  { key: "expose", label: "Phơi bày (Expose)", group: "Khống chế", defaultVal: 1 },
  { key: "stun", label: "Choáng (Stun)", group: "Khống chế", defaultVal: 1 },
  { key: "rep", label: "Repeatable (99 = INF)", group: "Nhịp độ", defaultVal: 2, allowInf: true },
  { key: "dur", label: "Độ bền (Durability)", group: "Nhịp độ", defaultVal: 1 },
  { key: "cd", label: "Hồi chiêu (Cooldown)", group: "Nhịp độ", defaultVal: 1 },
  { key: "at", label: "Tích nổ (Charges)", group: "Nhịp độ", defaultVal: 3 },
  { key: "next", label: "+Ngọc lượt sau", group: "Nhịp độ", defaultVal: 1 },
  { key: "x", label: "Hệ số riêng (x)", group: "Đặc biệt", defaultVal: 1 },
  { key: "y", label: "Hệ số phụ (y)", group: "Đặc biệt", defaultVal: 1 },
  { key: "self", label: "Tự nhận dmg (Self)", group: "Tự phạt", defaultVal: 2 },
  { key: "lose", label: "Tự mất HP xuyên giáp", group: "Tự phạt", defaultVal: 2 },
  { key: "sburn", label: "Tự nhận Burn", group: "Tự phạt", defaultVal: 1 },
  { key: "svuln", label: "Tự nhận Vulnerable", group: "Tự phạt", defaultVal: 1 },
  { key: "sweak", label: "Tự nhận Weakened", group: "Tự phạt", defaultVal: 1 },
];

const PARAM_DEF_MAP = Object.fromEntries(GAMEPLAY_PARAM_DEFS.map((p) => [p.key, p]));

const dom = {};

function $(id) {
  return document.getElementById(id);
}

function toast(msg, kind = "info") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  dom.toastStack.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

async function apiGet(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function apiPost(url, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const data = await r.json();
  if (!r.ok || data.ok === false) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

function getMergedGameplay(spellId, rawSpell = null) {
  const base = appState.baseGameplay[spellId];
  const fallback = base || {
    id: spellId,
    name: rawSpell?.name || spellId,
    code: String(rawSpell?.code || "").toUpperCase(),
    rarity: rawSpell?.rarity || "Common",
    category: rawSpell?.category || "Utility",
    type: rawSpell?.type || "Spell",
    targeted: false,
    power: rawSpell?.type === "Power",
    ephemeral: false,
    shorten: false,
    starter: rawSpell?.type === "Starter",
    levels: [
      { params: {}, text: rawSpell?.effect || "" },
      { params: {}, text: rawSpell?.effect || "" },
      { params: {}, text: rawSpell?.effect || "" },
    ],
  };
  const out = deepClone(fallback);
  const spEd = appState.spellEdits[spellId] || {};
  const gpEd = appState.gameplayEdits[spellId] || {};
  for (const src of [spEd, gpEd]) {
    if (src.name !== undefined && String(src.name).trim()) out.name = String(src.name);
    if (src.code !== undefined) {
      const code = String(src.code || "").toUpperCase().replace(/[^FWA]/g, "").slice(0, 5);
      if (code) out.code = code;
    }
    if (src.rarity !== undefined && src.rarity) out.rarity = src.rarity;
    if (src.category !== undefined && src.category) out.category = src.category;
    if (src.type !== undefined && src.type) out.type = src.type;
  }
  for (const fk of ["targeted", "power", "ephemeral", "shorten"]) {
    if (gpEd[fk] !== undefined) out[fk] = Boolean(gpEd[fk]);
  }
  if (spEd.effect !== undefined && !gpEd.levels) {
    out.levels[0].text = String(spEd.effect);
  }
  if (Array.isArray(gpEd.levels)) {
    for (let i = 0; i < 3; i++) {
      const lvEd = gpEd.levels[i];
      if (!lvEd) continue;
      if (lvEd.params && typeof lvEd.params === "object") {
        out.levels[i].params = deepClone(lvEd.params);
      }
      if (lvEd.text !== undefined) {
        out.levels[i].text = String(lvEd.text);
      }
    }
  }
  return out;
}

function hasGameplayEdit(spellId) {
  const ed = appState.gameplayEdits[spellId];
  return Boolean(ed && Object.keys(ed).length > 0);
}

function getMergedSpell(rawSpell, level = appState.previewLevel) {
  if (!rawSpell) return null;
  const lv = Math.max(0, Math.min(2, Number(level || 0)));
  const ed = appState.spellEdits[rawSpell.id];
  const merged = ed ? deepMerge(rawSpell, ed) : { ...rawSpell };
  const gp = getMergedGameplay(rawSpell.id, merged);

  merged.name = gp.name;
  merged.rarity = gp.rarity;
  merged.category = gp.category;
  merged.type = gp.power ? "Power" : gp.starter ? "Starter" : merged.type || "Spell";
  const code = String(gp.code || merged.code || "").toUpperCase().replace(/[^FWA]/g, "");
  merged.code = code;
  merged.patternLength = code.length;
  merged.fire = (code.match(/F/g) || []).length;
  merged.water = (code.match(/W/g) || []).length;
  merged.air = (code.match(/A/g) || []).length;
  merged.previewLevel = lv;

  const lvRec = gp.levels?.[lv] || gp.levels?.[0] || { params: {}, text: merged.effect || "" };
  const lvText = String(lvRec.text || merged.effect || "");
  merged.effect = lvText;
  if (lv > 0 || (appState.gameplayEdits[rawSpell.id]?.levels?.[0]?.text !== undefined) || (ed && ed.effect !== undefined && ed.cleanEffect === undefined)) {
    merged.cleanEffect = lvText;
  }
  const hasDur = /\bDurability\s+\d+\b/i.test(lvText) || Boolean(lvRec.params?.dur);
  const hasChg = /(?:\bCharge\s+\d+\b|\bAt\s+\d+\s+Charges?\b)/i.test(lvText) || Boolean(lvRec.params?.at);
  merged.hasDurability = hasDur;
  merged.hasCharge = hasChg;
  merged.tubeMode = hasDur && hasChg ? "both" : hasDur ? "durability" : hasChg ? "charge" : "none";
  return merged;
}

function getActiveSpell() {
  const raw = appState.spells.find((s) => s.id === appState.activeId) || appState.spells[0] || null;
  return getMergedSpell(raw);
}

function getFilteredSpells() {
  const q = (dom.searchInput.value || "").trim().toLowerCase();
  const rar = dom.filterRarity.value;
  const cat = dom.filterCategory.value;
  const kind = dom.filterKind.value;
  const orbs = dom.filterOrbs.value;
  const st = dom.filterState.value;

  return appState.spells.filter((raw) => {
    const sp = getMergedSpell(raw);
    if (rar !== "all" && sp.rarity !== rar) return false;
    if (cat !== "all" && sp.category !== cat) return false;
    if (kind !== "all" && sp.type !== kind) return false;
    if (orbs !== "all" && Number(sp.patternLength || 0) !== Number(orbs)) return false;
    if (st === "gameplay_edited" && !hasGameplayEdit(sp.id)) return false;
    if (st === "has_tube" && (!sp.tubeMode || sp.tubeMode === "none")) return false;
    if (st === "override" && countOverrides(appState.cardOverrides[sp.id]) === 0) return false;
    if (st === "has_art" && !(sp.customArt || sp.matchedArtV3 || sp.matchedArt)) return false;
    if (q) {
      const hay = `${sp.name} ${sp.id} ${sp.effect} ${sp.code}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function getEditScope() {
  const total = appState.spells.length;
  const selCount = appState.selectedIds.size;

  if (appState.forceGlobalMode || (total > 0 && selCount === total)) {
    return {
      mode: "global",
      ids: appState.spells.map((s) => s.id),
      label: selCount === total ? `TOÀN BỘ (${total} thẻ) — Chung` : "Mặc định CHUNG (Global)",
      sub: "Mọi thay đổi cập nhật toàn bộ thẻ chưa có override riêng" + (selCount === total ? " (xóa override thuộc tính đang sửa ở các thẻ)." : "."),
    };
  }
  if (selCount >= 1) {
    const ids = [...appState.selectedIds];
    return {
      mode: "multi",
      ids,
      label: `${selCount} thẻ đã chọn`,
      sub: `Thay đổi áp dụng cho ${selCount} thẻ đang tick chọn (tạo override cho từng thẻ).`,
    };
  }
  const sp = getActiveSpell();
  return {
    mode: "single",
    ids: sp ? [sp.id] : [],
    label: sp ? `${sp.name}` : "Chưa chọn thẻ",
    sub: "Thay đổi chỉ tác dụng lên thẻ đang xem (override riêng).",
  };
}

function pushUndoSnapshot() {
  appState.undoStack.push({
    globalConfig: deepClone(appState.globalConfig),
    cardOverrides: deepClone(appState.cardOverrides),
    spellEdits: deepClone(appState.spellEdits),
    gameplayEdits: deepClone(appState.gameplayEdits),
  });
  if (appState.undoStack.length > 40) appState.undoStack.shift();
  appState.redoStack = [];
  updateUndoButtons();
}

function updateUndoButtons() {
  dom.btnUndo.disabled = appState.undoStack.length === 0;
  dom.btnRedo.disabled = appState.redoStack.length === 0;
}

let groupedUndoKey = "";
let groupedUndoTimer = null;
function pushGroupedUndo(groupKey, delayMs = 450) {
  if (groupedUndoKey !== groupKey) {
    pushUndoSnapshot();
    groupedUndoKey = groupKey;
  }
  clearTimeout(groupedUndoTimer);
  groupedUndoTimer = setTimeout(() => {
    groupedUndoKey = "";
  }, delayMs);
}

function performUndo() {
  const snap = appState.undoStack.pop();
  if (!snap) return;
  appState.redoStack.push({
    globalConfig: deepClone(appState.globalConfig),
    cardOverrides: deepClone(appState.cardOverrides),
    spellEdits: deepClone(appState.spellEdits),
    gameplayEdits: deepClone(appState.gameplayEdits),
  });
  appState.globalConfig = snap.globalConfig;
  appState.cardOverrides = snap.cardOverrides;
  appState.spellEdits = snap.spellEdits;
  appState.gameplayEdits = snap.gameplayEdits || {};
  markDirty(true);
  updateUndoButtons();
  refreshAllUI();
}

function performRedo() {
  const snap = appState.redoStack.pop();
  if (!snap) return;
  appState.undoStack.push({
    globalConfig: deepClone(appState.globalConfig),
    cardOverrides: deepClone(appState.cardOverrides),
    spellEdits: deepClone(appState.spellEdits),
    gameplayEdits: deepClone(appState.gameplayEdits),
  });
  appState.globalConfig = snap.globalConfig;
  appState.cardOverrides = snap.cardOverrides;
  appState.spellEdits = snap.spellEdits;
  appState.gameplayEdits = snap.gameplayEdits || {};
  markDirty(true);
  updateUndoButtons();
  refreshAllUI();
}

let autoSaveTimer = null;
function markDirty(dirty) {
  appState.dirty = dirty;
  dom.dirtyDot.className = `status-dot ${dirty ? "dirty" : "saved"}`;
  dom.saveLabel.textContent = dirty ? "Chưa lưu" : "Đã lưu";
  if (dirty) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => persistState(true), 1200);
  }
}

async function persistState(silent = false) {
  try {
    await apiPost("/api/state", {
      paths: appState.paths,
      globalConfig: appState.globalConfig,
      cardOverrides: appState.cardOverrides,
      spellEdits: appState.spellEdits,
      gameplayEdits: appState.gameplayEdits,
      customPresets: appState.customPresets,
    });
    markDirty(false);
    if (!silent) toast("Đã lưu trạng thái Spell Card Studio.");
    return true;
  } catch (err) {
    toast(`Lỗi lưu: ${err.message}`, "err");
    return false;
  }
}

function applyConfigEdits(entries, recordUndo = true, { liveDrag = false } = {}) {
  if (!entries || !entries.length) return;
  if (recordUndo) pushUndoSnapshot();
  const scope = getEditScope();
  if (scope.mode === "global") {
    const activeSp = getActiveSpell();
    const allOverrideIds = Object.keys(appState.cardOverrides);
    const defaultTargetIds =
      appState.selectedIds.size === appState.spells.length
        ? allOverrideIds
        : activeSp && appState.cardOverrides[activeSp.id]
        ? [activeSp.id]
        : [];
    const globalClearPaths = new Set(["stats.iconTheme", "art.artSet", "stats.numberSet"]);
    for (const [dotPath, value] of entries) {
      setByPath(appState.globalConfig, dotPath, value);
      const targetIds = globalClearPaths.has(dotPath) ? allOverrideIds : defaultTargetIds;
      for (const id of targetIds) {
        if (!appState.cardOverrides[id]) continue;
        deleteByPath(appState.cardOverrides[id], dotPath);
        if (countOverrides(appState.cardOverrides[id]) === 0) {
          delete appState.cardOverrides[id];
        }
      }
    }
  } else {
    for (const [dotPath, value] of entries) {
      for (const id of scope.ids) {
        if (!appState.cardOverrides[id]) appState.cardOverrides[id] = {};
        setByPath(appState.cardOverrides[id], dotPath, value);
      }
    }
  }
  markDirty(true);
  renderActiveCanvas();
  syncInspectorValues();
  if (!liveDrag) {
    if (appState.viewMode === "grid") renderGridView();
    updateScopeBanner();
    renderCardList();
  }
}

function applyConfigEdit(dotPath, value, recordUndo = true) {
  applyConfigEdits([[dotPath, value]], recordUndo);
}

function resetScopeOverrides(prefix = "") {
  const scope = getEditScope();
  pushUndoSnapshot();
  if (scope.mode === "global") {
    if (!prefix) {
      appState.globalConfig = deepClone(DEFAULT_GLOBAL_CONFIG);
      appState.cardOverrides = {};
    } else {
      const defVal = getByPath(DEFAULT_GLOBAL_CONFIG, prefix);
      if (defVal !== undefined) setByPath(appState.globalConfig, prefix, deepClone(defVal));
    }
  } else {
    for (const id of scope.ids) {
      if (!appState.cardOverrides[id]) continue;
      if (!prefix) {
        delete appState.cardOverrides[id];
      } else {
        deleteByPath(appState.cardOverrides[id], prefix);
        if (countOverrides(appState.cardOverrides[id]) === 0) {
          delete appState.cardOverrides[id];
        }
      }
    }
  }
  markDirty(true);
  refreshAllUI();
  toast(prefix ? `Đã reset mục ${prefix} về mặc định.` : "Đã reset về mặc định chung.");
}

// FONT LOADING
function injectDynamicFonts(fonts) {
  const rules = (fonts || [])
    .map(
      (f) => `@font-face { font-family: "${f.family}"; src: url("${f.url}"); font-display: swap; }`
    )
    .join("\n");
  dom.dynamicFontsStyle.textContent = rules;
  if (document.fonts && fonts) {
    Promise.allSettled(
      fonts.slice(0, 12).map((f) => document.fonts.load(`700 28px "${f.family}"`))
    ).then(() => {
      renderActiveCanvas();
      if (appState.viewMode === "grid") renderGridView();
    });
  }
}

// RENDERING
function renderActiveCanvas() {
  const sp = getActiveSpell();
  const canvas = dom.cardCanvas;
  const ctx = canvas.getContext("2d");
  if (!sp) {
    ctx.clearRect(0, 0, CARD_W, CARD_H);
    return;
  }
  const ov = appState.cardOverrides[sp.id] || null;
  appState.hitRects = renderer.render(ctx, sp, appState.globalConfig, ov, appState.assets, {
    forExport: false,
    showGuides: appState.showGuides,
    showCenterGuide: Boolean(appState.dragCenterLocked),
    selectedElement: appState.selectedElement,
  });
  updateActiveCardMeta(sp);
}

function updateActiveCardMeta(sp) {
  const ovCount = countOverrides(appState.cardOverrides[sp.id]);
  const lvLbl = appState.previewLevel === 0 ? "Lv0" : "+".repeat(appState.previewLevel);
  dom.activeCardMeta.textContent =
    `${sp.name}${appState.previewLevel > 0 ? "+".repeat(appState.previewLevel) : ""} (${lvLbl}) · ${sp.rarity} · ${sp.category} · ${sp.code || "-"}` +
    (hasGameplayEdit(sp.id) ? " · Đã chỉnh số" : "") +
    (ovCount ? ` · ${ovCount} override` : "");
}

function applyCanvasZoom() {
  const w = Math.round(CARD_W * appState.zoom);
  const h = Math.round(CARD_H * appState.zoom);
  dom.cardCanvas.style.width = `${w}px`;
  dom.cardCanvas.style.height = `${h}px`;
  dom.zoomLabel.textContent = `${Math.round(appState.zoom * 100)}%`;
}

function fitCanvasZoom() {
  const vp = dom.canvasViewport;
  const availW = Math.max(260, vp.clientWidth - 40);
  const availH = Math.max(340, vp.clientHeight - 40);
  appState.zoom = Math.max(0.3, Math.min(1.25, Math.min(availW / CARD_W, availH / CARD_H)));
  applyCanvasZoom();
}

function renderGridView() {
  const filtered = getFilteredSpells();
  const list = appState.selectedIds.size > 0
    ? filtered.filter((s) => appState.selectedIds.has(s.id))
    : filtered;
  const showList = list.length ? list : filtered;
  dom.gridSummary.textContent = `${showList.length} thẻ đang hiển thị`;
  dom.gridCards.innerHTML = "";

  const frag = document.createDocumentFragment();
  for (const raw of showList.slice(0, 99)) {
    const sp = getMergedSpell(raw);
    const cardWrap = document.createElement("div");
    cardWrap.className = "grid-item";
    const c = document.createElement("canvas");
    c.width = Math.round(CARD_W * 0.5);
    c.height = Math.round(CARD_H * 0.5);
    const ctx = c.getContext("2d");
    ctx.scale(0.5, 0.5);
    renderer.render(ctx, sp, appState.globalConfig, appState.cardOverrides[sp.id], appState.assets, {
      forExport: false,
      showGuides: false,
      selectedElement: null,
    });
    const title = document.createElement("div");
    title.className = "grid-item-title";
    title.textContent = sp.name;
    cardWrap.appendChild(c);
    cardWrap.appendChild(title);
    cardWrap.addEventListener("click", () => {
      appState.activeId = sp.id;
      appState.forceGlobalMode = false;
      setViewMode("single");
      refreshAllUI();
    });
    frag.appendChild(cardWrap);
  }
  dom.gridCards.appendChild(frag);
}

function setViewMode(mode) {
  appState.viewMode = mode;
  dom.btnViewSingle.classList.toggle("active", mode === "single");
  dom.btnViewGrid.classList.toggle("active", mode === "grid");
  dom.singleStage.hidden = mode !== "single";
  dom.gridStage.hidden = mode !== "grid";
  if (mode === "grid") renderGridView();
  else {
    fitCanvasZoom();
    renderActiveCanvas();
  }
}

// LEFT PANEL LIST
function renderCardList() {
  const filtered = getFilteredSpells();
  const total = appState.spells.length;
  const selCount = appState.selectedIds.size;

  const filteredTicked = filtered.filter((s) => appState.selectedIds.has(s.id)).length;
  dom.selectAllFiltered.checked = filtered.length > 0 && filteredTicked === filtered.length;
  dom.selectAllFiltered.indeterminate = filteredTicked > 0 && filteredTicked < filtered.length;
  dom.selectAllText.textContent = `Chọn hết theo bộ lọc (${filtered.length}/${total})`;
  dom.selectedBadge.textContent = `${selCount} đã chọn`;
  dom.btnClearSelection.hidden = selCount === 0;

  dom.cardList.innerHTML = "";
  const frag = document.createDocumentFragment();

  filtered.forEach((raw, idx) => {
    const sp = getMergedSpell(raw);
    const row = document.createElement("div");
    const isActive = sp.id === appState.activeId;
    const isTicked = appState.selectedIds.has(sp.id);
    row.className = `card-row${isActive ? " active" : ""}${isTicked ? " ticked" : ""}`;
    row.dataset.id = sp.id;
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(isActive));

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = isTicked;
    cb.title = "Tick chọn để chỉnh hàng loạt (giữ Shift để chọn dải)";
    cb.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (ev.shiftKey && appState.lastTickIndex >= 0) {
        const start = Math.min(appState.lastTickIndex, idx);
        const end = Math.max(appState.lastTickIndex, idx);
        for (let i = start; i <= end; i++) {
          if (cb.checked) appState.selectedIds.add(filtered[i].id);
          else appState.selectedIds.delete(filtered[i].id);
        }
      } else {
        if (cb.checked) appState.selectedIds.add(sp.id);
        else appState.selectedIds.delete(sp.id);
      }
      appState.lastTickIndex = idx;
      appState.forceGlobalMode = false;
      if (appState.selectedIds.size > 0 && !appState.selectedIds.has(appState.activeId)) {
        appState.activeId = [...appState.selectedIds][0];
      }
      refreshSelectionAndRender();
    });

    const bar = document.createElement("div");
    bar.className = `rarity-bar rarity-${sp.rarity || "Common"}`;

    const main = document.createElement("div");
    main.className = "row-main";
    const title = document.createElement("div");
    title.className = "row-title";
    title.textContent = sp.name;

    const sub = document.createElement("div");
    sub.className = "row-sub";
    const dots = document.createElement("span");
    dots.className = "orb-dots";
    for (const ch of sp.code || "") {
      const d = document.createElement("span");
      d.className = `orb-dot orb-${ch}`;
      dots.appendChild(d);
    }
    const typeSpan = document.createElement("span");
    typeSpan.textContent = `${sp.rarity} · ${sp.type}`;
    sub.appendChild(dots);
    sub.appendChild(typeSpan);
    main.appendChild(title);
    main.appendChild(sub);

    const badges = document.createElement("div");
    badges.className = "row-badges";
    if (hasGameplayEdit(sp.id)) {
      const gd = document.createElement("span");
      gd.className = "gameplay-dot";
      gd.title = "Thẻ này đã chỉnh thông số Gameplay (Lv0 / + / ++)";
      badges.appendChild(gd);
    }
    if (countOverrides(appState.cardOverrides[sp.id]) > 0) {
      const od = document.createElement("span");
      od.className = "override-dot";
      od.title = "Thẻ này đang có override bố cục riêng";
      badges.appendChild(od);
    }
    const cat = document.createElement("span");
    cat.className = `cat-tag cat-${sp.category || "Utility"}`;
    cat.textContent = (sp.category || "Util").slice(0, 3);
    badges.appendChild(cat);

    row.appendChild(cb);
    row.appendChild(bar);
    row.appendChild(main);
    row.appendChild(badges);

    row.addEventListener("click", () => {
      appState.activeId = sp.id;
      appState.forceGlobalMode = false;
      refreshSelectionAndRender();
    });

    frag.appendChild(row);
  });

  dom.cardList.appendChild(frag);
}

function updateScopeBanner() {
  const scope = getEditScope();
  const sp = getActiveSpell();
  dom.scopeBanner.classList.remove("scope-global", "scope-single", "scope-multi");
  dom.scopeBanner.classList.add(`scope-${scope.mode}`);
  dom.scopeBadge.textContent =
    scope.mode === "global" ? "Global (Toàn bộ)" : scope.mode === "multi" ? `Multi (${scope.ids.length} thẻ)` : "Thẻ riêng";
  dom.scopeTitle.textContent = scope.label;
  dom.scopeSub.textContent = scope.sub;

  dom.btnToggleGlobal.textContent = scope.mode === "global" ? "Về sửa Thẻ đang xem" : "Sửa Chung (Global)";

  const hasOv =
    scope.mode === "single"
      ? sp && countOverrides(appState.cardOverrides[sp.id]) > 0
      : scope.mode === "multi"
      ? scope.ids.some((id) => countOverrides(appState.cardOverrides[id]) > 0)
      : Object.keys(appState.cardOverrides).length > 0;
  dom.btnResetScope.hidden = !hasOv;
  dom.btnResetScope.textContent =
    scope.mode === "global"
      ? "Xóa mọi override & reset Global"
      : scope.mode === "multi"
      ? `Reset ${scope.ids.length} thẻ về Chung`
      : "Reset thẻ này về Chung";
}

// INSPECTOR SCHEMA & RENDERING
const inspectorBindings = [];
const inspectorSections = new Map();

const ELEMENT_INSPECTOR_MAP = {
  art: { sectionPrefix: "art", subGroup: "art" },
  orbs: { sectionPrefix: "orbs", subGroup: null },
  name: { sectionPrefix: "name", subGroup: null },
  description: { sectionPrefix: "description", subGroup: null },
  categoryBadge: { sectionPrefix: "stats", subGroup: "categoryBadge" },
  "stats.slot1": { sectionPrefix: "stats", subGroup: "stats.slot1" },
  "stats.slot2": { sectionPrefix: "stats", subGroup: "stats.slot2" },
  "stats.slot3": { sectionPrefix: "stats", subGroup: "stats.slot3" },
  "stats.slot4": { sectionPrefix: "stats", subGroup: "stats.slot4" },
};

function syncSelectedInspectorHighlight({ scroll = false } = {}) {
  for (const entry of inspectorSections.values()) {
    entry.acc.classList.remove("is-selected-object");
    entry.selTag.hidden = true;
    entry.acc.querySelectorAll(".ctrl-subgroup.is-selected-subgroup").forEach((el) => {
      el.classList.remove("is-selected-subgroup");
    });
  }
  const target = appState.selectedElement ? ELEMENT_INSPECTOR_MAP[appState.selectedElement] : null;
  if (!target) return;
  const secEntry = inspectorSections.get(target.sectionPrefix);
  if (!secEntry) return;

  if (secEntry.acc.classList.contains("collapsed")) {
    secEntry.acc.classList.remove("collapsed");
    secEntry.chev.textContent = "▾";
  }
  secEntry.acc.classList.add("is-selected-object");
  secEntry.selTag.hidden = false;

  let scrollTarget = secEntry.acc;
  if (target.subGroup) {
    const subEl = secEntry.body.querySelector(`.ctrl-subgroup[data-subgroup="${target.subGroup}"]`);
    if (subEl) {
      subEl.classList.add("is-selected-subgroup");
      scrollTarget = subEl;
    }
  }
  if (scroll) {
    scrollTarget.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function buildInspector() {
  inspectorBindings.length = 0;
  inspectorSections.clear();
  dom.inspectorScroll.innerHTML = "";

  const fontOpts = [
    ...(appState.assets.fonts || []).map((f) => ({ value: f.family, label: f.name })),
    { value: "Segoe UI", label: "Segoe UI (System)" },
    { value: "Georgia", label: "Georgia (Serif)" },
  ];

  const allFrameOptions = [
    { value: "", label: "Tự động theo Family & Pattern" },
    ...(appState.assets.frames?.wood || []).map((f) => ({ value: f.id, label: f.name })),
    ...(appState.assets.frames?.iron || []).map((f) => ({ value: f.id, label: f.name })),
    ...(appState.assets.frames?.brass || []).map((f) => ({ value: f.id, label: f.name })),
    ...(appState.assets.frames?.unique || []).map((f) => ({ value: f.id, label: f.name })),
    ...(appState.assets.frames?.plain || []).map((f) => ({ value: f.id, label: f.name })),
    ...(appState.assets.frames?.tube || []).map((f) => ({ value: f.id, label: `[Ống] ${f.name}` })),
    ...(appState.assets.frames?.uploads || []).map((f) => ({ value: f.id, label: `[Upload] ${f.name}` })),
  ];

  const descBgOpts = (appState.assets.descBgs || []).map((d) => ({ value: d.id, label: d.name }));
  const iconThemeOpts = getIconThemeOptions().map((t) => ({ value: t.id, label: t.name }));
  const numberSetOpts = getNumberSetOptions().map((n) => ({ value: n.id, label: n.name }));
  const slotNumberSetOpts = [
    { value: "", label: "Theo bộ số chung" },
    ...numberSetOpts,
  ];
  const descInlineNumberOpts = [
    { value: "off", label: "Chỉ chữ (Tắt)" },
    { value: "inherit", label: "Theo bộ số chỉ số" },
    ...numberSetOpts.filter((n) => n.value !== "font"),
  ];
  const letterSetOpts = getLetterSetOptions().map((l) => ({ value: l.id, label: l.name }));

  const sections = [
    {
      id: "frames",
      title: "1. Khung thẻ (Normal / Rare / Legendary)",
      prefix: "frames",
      open: true,
      controls: [
        { type: "sub", label: "Common / Normal" },
        { path: "frames.Common.family", label: "Chất liệu", type: "select", options: [{ value: "wood", label: "Wood" }, { value: "iron", label: "Iron / Steel" }, { value: "brass", label: "Brass" }, { value: "plain", label: "Plain (No divider)" }] },
        { path: "frames.Common.autoSockets", label: "Ngọc theo Pattern", type: "bool" },
        { path: "frames.Common.fixedSockets", label: "Số lỗ cố định", type: "range", min: 1, max: 5, step: 1 },
        { path: "frames.Common.customFile", label: "Khung chỉ định", type: "select", options: allFrameOptions },
        { type: "sub", label: "Rare" },
        { path: "frames.Rare.family", label: "Chất liệu", type: "select", options: [{ value: "iron", label: "Iron / Steel" }, { value: "wood", label: "Wood" }, { value: "brass", label: "Brass" }, { value: "plain", label: "Plain (No divider)" }] },
        { path: "frames.Rare.autoSockets", label: "Ngọc theo Pattern", type: "bool" },
        { path: "frames.Rare.fixedSockets", label: "Số lỗ cố định", type: "range", min: 1, max: 5, step: 1 },
        { path: "frames.Rare.customFile", label: "Khung chỉ định", type: "select", options: allFrameOptions },
        { type: "sub", label: "Legendary & Unique" },
        { path: "frames.Legendary.family", label: "Legendary", type: "select", options: [{ value: "brass", label: "Brass" }, { value: "iron", label: "Iron / Steel" }, { value: "wood", label: "Wood" }, { value: "plain", label: "Plain (No divider)" }] },
        { path: "frames.Unique.family", label: "Unique", type: "select", options: [{ value: "unique", label: "Unique (gỗ tím)" }, { value: "brass", label: "Brass" }, { value: "iron", label: "Iron / Steel" }, { value: "wood", label: "Wood" }, { value: "plain", label: "Plain (No divider)" }] },
        { type: "sub", label: "Ống chất lỏng (Durability / Charge)" },
        { path: "frames.autoTubes", label: "Tự động đổi khung ống", type: "bool" },
        { path: "frames.tubeModeOverride", label: "Chế độ ống viền", type: "select", options: [{ value: "auto", label: "Tự động theo Excel (Dur/Chg)" }, { value: "none", label: "Tắt ống (khung thường)" }, { value: "durability", label: "Ống trái (Durability)" }, { value: "charge", label: "Ống phải (Charge)" }, { value: "both", label: "Cả 2 bên (Dur + Chg)" }] },
        { path: "frames.scale", label: "Tỷ lệ khung", type: "range", min: 0.85, max: 1.08, step: 0.01 },
        { path: "frames.shadow", label: "Đổ bóng khung", type: "range", min: 0, max: 40, step: 1 },
      ],
    },
    {
      id: "art",
      title: "2. Hình nền & Minh họa (Art / Desc BG)",
      prefix: "art",
      open: false,
      controls: [
        { path: "art.artSet", label: "Bộ hình minh họa", type: "select", options: [{ value: "v3", label: "Mới V3 (màu khác biệt)" }] },
        { path: "art.x", label: "Vị trí Art X", type: "range", min: 80, max: 544, step: 1 },
        { path: "art.y", label: "Vị trí Art Y", type: "range", min: 100, max: 700, step: 1 },
        { path: "art.scale", label: "Tỷ lệ Art", type: "range", min: 0.2, max: 2.0, step: 0.02 },
        { path: "art.rotation", label: "Xoay Art (°)", type: "range", min: -45, max: 45, step: 1 },
        { path: "art.shadow", label: "Đổ bóng Art", type: "range", min: 0, max: 40, step: 1 },
        { path: "art.bgZoom", label: "Zoom nền Art", type: "range", min: 0.8, max: 1.8, step: 0.02 },
        { path: "art.bgBrightness", label: "Độ sáng nền", type: "range", min: 0.4, max: 1.4, step: 0.02 },
        { path: "art.showFallbackBg", label: "Nền mặc định theo hệ", type: "bool" },
        { type: "sub", label: "Nền khung Mô tả (Description BG)", subGroup: "descBg" },
        { path: "descBg.Offensive", label: "Nền Offensive", type: "select", options: descBgOpts },
        { path: "descBg.Defensive", label: "Nền Defensive", type: "select", options: descBgOpts },
        { path: "descBg.Utility", label: "Nền Utility", type: "select", options: descBgOpts },
        { path: "descBg.useColor", label: "Dùng màu đơn sắc", type: "bool" },
        { path: "descBg.color", label: "Màu nền mô tả", type: "color" },
        { path: "descBg.opacity", label: "Độ mờ nền", type: "range", min: 0, max: 1, step: 0.02 },
        { path: "descBg.vignette", label: "Vignette tối góc", type: "range", min: 0, max: 0.8, step: 0.02 },
      ],
    },
    {
      id: "orbs",
      title: "3. Ngọc Pattern (Orbs)",
      prefix: "orbs",
      open: false,
      controls: [
        { path: "orbs.visible", label: "Hiện ngọc Pattern", type: "bool" },
        { path: "orbs.style", label: "Kiểu ngọc", type: "select", options: [{ value: "plain", label: "Orb thủy tinh trơn (không nhân)" }, { value: "emblem", label: "Orb có biểu tượng bên trong" }] },
        { path: "orbs.x", label: "Vị trí X", type: "range", min: 100, max: 524, step: 1 },
        { path: "orbs.y", label: "Vị trí Y", type: "range", min: 20, max: 200, step: 1 },
        { path: "orbs.size", label: "Kích thước ngọc", type: "range", min: 20, max: 160, step: 1 },
        { path: "orbs.gap", label: "Khoảng cách", type: "range", min: -8, max: 24, step: 1 },
        { path: "orbs.shadow", label: "Đổ bóng", type: "range", min: 0, max: 24, step: 1 },
      ],
    },
    {
      id: "name",
      title: "4. Tên Card & Bảng tên",
      prefix: "name",
      open: true,
      controls: [
        { path: "name.visible", label: "Hiện tên Card", type: "bool" },
        { path: "name.center", label: "Căn giữa (Center)", type: "bool" },
        { path: "name.x", label: "Vị trí X", type: "range", min: 60, max: 564, step: 1 },
        { path: "name.y", label: "Vị trí Y", type: "range", min: 80, max: 940, step: 1 },
        { path: "name.maxWidth", label: "Chiều rộng tối đa", type: "range", min: 200, max: 560, step: 4 },
        { path: "name.letterSet", label: "Bộ chữ tên Card", type: "select", options: letterSetOpts },
        { path: "name.fontFamily", label: "Font chữ", type: "select", options: fontOpts },
        { path: "name.fontSize", label: "Cỡ chữ", type: "range", min: 12, max: 96, step: 1 },
        { path: "name.autoShrink", label: "Tự thu nhỏ chữ dài", type: "bool" },
        { path: "name.uppercase", label: "Chữ IN HOA", type: "bool" },
        { path: "name.letterSpacing", label: "Giãn chữ", type: "range", min: 0, max: 8, step: 0.5 },
        { path: "name.align", label: "Căn lề", type: "select", options: [{ value: "center", label: "Giữa" }, { value: "left", label: "Trái" }, { value: "right", label: "Phải" }] },
        { path: "name.color", label: "Màu chữ", type: "color" },
        { path: "name.strokeWidth", label: "Độ dày viền chữ", type: "range", min: 0, max: 10, step: 0.5 },
        { path: "name.strokeColor", label: "Màu viền chữ", type: "color" },
        { type: "sub", label: "Bảng tên (Plaque / Strip)" },
        { path: "name.plaqueStyle", label: "Kiểu bảng tên", type: "select", options: [{ value: "none", label: "Không bảng nền" }, { value: "wood", label: "Bảng gỗ đinh tán" }, { value: "strip", label: "Dải màu ngang" }] },
        { path: "name.plaqueY", label: "Vị trí bảng Y", type: "range", min: 80, max: 940, step: 1 },
        { path: "name.plaqueWidth", label: "Rộng bảng", type: "range", min: 220, max: 560, step: 4 },
        { path: "name.plaqueHeight", label: "Cao bảng", type: "range", min: 34, max: 90, step: 1 },
        { path: "name.plaqueColor", label: "Màu bảng", type: "color" },
        { path: "name.plaqueBorderColor", label: "Màu viền bảng", type: "color" },
      ],
    },
    {
      id: "description",
      title: "5. Mô tả (Description)",
      prefix: "description",
      open: true,
      controls: [
        { path: "description.visible", label: "Hiện mô tả", type: "bool" },
        { path: "description.center", label: "Căn giữa (Center)", type: "bool" },
        { path: "description.x", label: "Vị trí tâm X", type: "range", min: 80, max: 544, step: 1 },
        { path: "description.y", label: "Vị trí tâm Y", type: "range", min: 520, max: 940, step: 1 },
        { path: "description.width", label: "Khung rộng", type: "range", min: 140, max: 568, step: 4 },
        { path: "description.height", label: "Khung cao", type: "range", min: 48, max: 360, step: 4 },
        { path: "description.fontFamily", label: "Font chữ", type: "select", options: fontOpts },
        { path: "description.fontSize", label: "Cỡ chữ", type: "range", min: 10, max: 72, step: 1 },
        { path: "description.autoFit", label: "Tự vừa khung", type: "bool" },
        { path: "description.lineHeight", label: "Giãn dòng", type: "range", min: 1.0, max: 1.7, step: 0.05 },
        { path: "description.uppercase", label: "Chữ IN HOA", type: "bool" },
        { path: "description.align", label: "Căn lề", type: "select", options: [{ value: "center", label: "Giữa" }, { value: "left", label: "Trái" }, { value: "right", label: "Phải" }] },
        { path: "description.color", label: "Màu chữ", type: "color" },
        { path: "description.strokeWidth", label: "Viền chữ", type: "range", min: 0, max: 8, step: 0.5 },
        { path: "description.highlightKeywords", label: "Tô màu từ khóa", type: "bool" },
        { path: "description.stripStatSentences", label: "Ẩn câu CD/Dur/Rep", type: "bool" },
        { path: "description.inlineIcons", label: "Icon trong mô tả", type: "select", options: [{ value: "core", label: "Damage / Shield / Heal" }, { value: "all", label: "Tất cả từ khóa có icon" }, { value: "off", label: "Chỉ chữ (Tắt)" }] },
        { path: "description.inlineIconScale", label: "Cỡ icon trong chữ", type: "range", min: 0.8, max: 1.6, step: 0.05 },
        { path: "description.inlineNumbers", label: "Số ảnh trong mô tả", type: "select", options: descInlineNumberOpts },
        { path: "description.inlineNumberScale", label: "Cỡ số ảnh", type: "range", min: 0.8, max: 1.8, step: 0.05 },
        { path: "description.boxBgOpacity", label: "Nền hộp tối", type: "range", min: 0, max: 0.85, step: 0.05 },
      ],
    },
    {
      id: "stats",
      title: "6. Icon Chỉ số & Huy hiệu",
      prefix: "stats",
      open: true,
      controls: [
        { type: "sub", label: "Bộ Icon & Kiểu chữ số chung", subGroup: "stats.common" },
        { path: "stats.iconTheme", label: "Theme bộ Icon", type: "select", options: iconThemeOpts },
        { path: "stats.numberSet", label: "Bộ số 0–9", type: "select", options: numberSetOpts },
        { path: "stats.numberGap", label: "Giãn cách chữ số", type: "range", min: -20, max: 20, step: 1 },
        { path: "stats.fontFamily", label: "Font số chỉ số", type: "select", options: fontOpts },
        { path: "stats.color", label: "Màu số", type: "color" },
        { path: "stats.strokeWidth", label: "Viền số", type: "range", min: 0, max: 10, step: 0.5 },
        { path: "stats.metallicStyle", label: "Chữ ánh kim loại", type: "bool" },
        { type: "sub", label: "Huy hiệu Category (góc Art)", subGroup: "categoryBadge" },
        { path: "categoryBadge.visible", label: "Hiện Category", type: "bool" },
        { path: "categoryBadge.x", label: "Vị trí X", type: "range", min: 40, max: 584, step: 1 },
        { path: "categoryBadge.y", label: "Vị trí Y", type: "range", min: 60, max: 940, step: 1 },
        { path: "categoryBadge.size", label: "Kích thước", type: "range", min: 20, max: 150, step: 1 },
        { type: "sub", label: "Nhóm Combat — Vị trí 1 (Ưu tiên 1)", subGroup: "stats.slot1" },
        { path: "stats.slot1.visible", label: "Hiện Combat 1", type: "bool" },
        { path: "stats.slot1.x", label: "Vị trí X (Trái)", type: "range", min: 20, max: 560, step: 1 },
        { path: "stats.slot1.y", label: "Vị trí Y", type: "range", min: 500, max: 945, step: 1 },
        { path: "stats.slot1.iconSize", label: "Cỡ Icon", type: "range", min: 16, max: 140, step: 1 },
        { path: "stats.slot1.fontSize", label: "Cỡ Số", type: "range", min: 14, max: 120, step: 1 },
        { path: "stats.slot1.gap", label: "Khoảng cách", type: "range", min: 0, max: 24, step: 1 },
        { path: "stats.slot1.numberSet", label: "Bộ số riêng", type: "select", options: slotNumberSetOpts },
        { path: "stats.slot1.customIcon", label: "Đổi Icon", type: "iconPicker" },
        { type: "sub", label: "Nhóm Combat — Vị trí 2 (Ưu tiên 2)", subGroup: "stats.slot2" },
        { path: "stats.slot2.visible", label: "Hiện Combat 2", type: "bool" },
        { path: "stats.slot2.x", label: "Vị trí X (Trái)", type: "range", min: 20, max: 560, step: 1 },
        { path: "stats.slot2.y", label: "Vị trí Y", type: "range", min: 500, max: 945, step: 1 },
        { path: "stats.slot2.iconSize", label: "Cỡ Icon", type: "range", min: 16, max: 140, step: 1 },
        { path: "stats.slot2.fontSize", label: "Cỡ Số", type: "range", min: 14, max: 120, step: 1 },
        { path: "stats.slot2.gap", label: "Khoảng cách", type: "range", min: 0, max: 24, step: 1 },
        { path: "stats.slot2.numberSet", label: "Bộ số riêng", type: "select", options: slotNumberSetOpts },
        { path: "stats.slot2.customIcon", label: "Đổi Icon", type: "iconPicker" },
        { type: "sub", label: "Nhóm Combat — Vị trí 3 (Ưu tiên 3)", subGroup: "stats.slot3" },
        { path: "stats.slot3.visible", label: "Hiện Combat 3", type: "bool" },
        { path: "stats.slot3.x", label: "Vị trí X (Trái)", type: "range", min: 20, max: 560, step: 1 },
        { path: "stats.slot3.y", label: "Vị trí Y", type: "range", min: 500, max: 945, step: 1 },
        { path: "stats.slot3.iconSize", label: "Cỡ Icon", type: "range", min: 16, max: 140, step: 1 },
        { path: "stats.slot3.fontSize", label: "Cỡ Số", type: "range", min: 14, max: 120, step: 1 },
        { path: "stats.slot3.gap", label: "Khoảng cách", type: "range", min: 0, max: 24, step: 1 },
        { path: "stats.slot3.numberSet", label: "Bộ số riêng", type: "select", options: slotNumberSetOpts },
        { path: "stats.slot3.customIcon", label: "Đổi Icon", type: "iconPicker" },
        { type: "sub", label: "Nhóm Meta — Vị trí riêng (Dur / CD / Rep / Eph / Replace)", subGroup: "stats.slot4" },
        { path: "stats.slot4.visible", label: "Hiện Meta (Slot 4)", type: "bool" },
        { path: "stats.slot4.x", label: "Vị trí X (Trái)", type: "range", min: 20, max: 560, step: 1 },
        { path: "stats.slot4.y", label: "Vị trí Y", type: "range", min: 500, max: 945, step: 1 },
        { path: "stats.slot4.iconSize", label: "Cỡ Icon", type: "range", min: 16, max: 140, step: 1 },
        { path: "stats.slot4.fontSize", label: "Cỡ Số", type: "range", min: 14, max: 120, step: 1 },
        { path: "stats.slot4.gap", label: "Khoảng cách", type: "range", min: 0, max: 24, step: 1 },
        { path: "stats.slot4.numberSet", label: "Bộ số riêng", type: "select", options: slotNumberSetOpts },
        { path: "stats.slot4.customIcon", label: "Đổi Icon", type: "iconPicker" },
      ],
    },
  ];

  for (const sec of sections) {
    const acc = document.createElement("div");
    acc.className = `acc-section${sec.open ? "" : " collapsed"}`;
    acc.dataset.prefix = sec.prefix;

    const head = document.createElement("button");
    head.type = "button";
    head.className = "acc-header";
    const titleWrap = document.createElement("span");
    titleWrap.className = "acc-title-wrap";
    const secDot = document.createElement("span");
    secDot.className = "override-dot";
    secDot.hidden = true;
    const titleTxt = document.createElement("span");
    titleTxt.textContent = sec.title;
    const selTag = document.createElement("span");
    selTag.className = "acc-selected-tag";
    selTag.textContent = "Đang chọn";
    selTag.hidden = true;
    titleWrap.appendChild(secDot);
    titleWrap.appendChild(titleTxt);
    titleWrap.appendChild(selTag);

    const rightWrap = document.createElement("span");
    rightWrap.style.display = "inline-flex";
    rightWrap.style.gap = "6px";
    rightWrap.style.alignItems = "center";
    const resetSecBtn = document.createElement("button");
    resetSecBtn.type = "button";
    resetSecBtn.className = "link-btn";
    resetSecBtn.textContent = "Reset";
    resetSecBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      resetScopeOverrides(sec.prefix);
    });
    const chev = document.createElement("span");
    chev.textContent = sec.open ? "▾" : "▸";
    rightWrap.appendChild(resetSecBtn);
    rightWrap.appendChild(chev);

    head.appendChild(titleWrap);
    head.appendChild(rightWrap);
    head.addEventListener("click", () => {
      acc.classList.toggle("collapsed");
      chev.textContent = acc.classList.contains("collapsed") ? "▸" : "▾";
    });

    const body = document.createElement("div");
    body.className = "acc-body";

    const useSubgroups = sec.prefix === "art" || sec.prefix === "stats";
    let currentContainer = body;
    if (useSubgroups && sec.prefix === "art") {
      currentContainer = document.createElement("div");
      currentContainer.className = "ctrl-subgroup";
      currentContainer.dataset.subgroup = "art";
      body.appendChild(currentContainer);
    }

    for (const ctrl of sec.controls) {
      if (ctrl.type === "sub") {
        if (useSubgroups && ctrl.subGroup) {
          currentContainer = document.createElement("div");
          currentContainer.className = "ctrl-subgroup";
          currentContainer.dataset.subgroup = ctrl.subGroup;
          body.appendChild(currentContainer);
        }
        const sub = document.createElement("div");
        sub.className = "ctrl-subhead";
        sub.textContent = ctrl.label;
        currentContainer.appendChild(sub);
        continue;
      }

      const row = document.createElement("div");
      row.className = "ctrl-row";
      const lbl = document.createElement("div");
      lbl.className = "ctrl-label";
      const ovDot = document.createElement("span");
      ovDot.className = "ov-dot";
      ovDot.hidden = true;
      const lblText = document.createElement("span");
      lblText.textContent = ctrl.label;
      lbl.appendChild(ovDot);
      lbl.appendChild(lblText);
      row.appendChild(lbl);

      if (ctrl.type === "range") {
        const wrap = document.createElement("div");
        wrap.className = "range-wrap";
        const range = document.createElement("input");
        range.type = "range";
        range.min = ctrl.min;
        range.max = ctrl.max;
        range.step = ctrl.step;
        const num = document.createElement("input");
        num.type = "number";
        num.className = "range-num";
        num.min = ctrl.min;
        num.max = ctrl.max;
        num.step = ctrl.step;

        let pushed = false;
        range.addEventListener("pointerdown", () => { pushed = false; });
        range.addEventListener("input", () => {
          const val = Number(range.value);
          num.value = val;
          applyConfigEdit(ctrl.path, val, !pushed);
          pushed = true;
        });
        num.addEventListener("change", () => {
          applyConfigEdit(ctrl.path, Number(num.value), true);
        });

        wrap.appendChild(range);
        wrap.appendChild(num);
        row.appendChild(wrap);
        inspectorBindings.push({ path: ctrl.path, type: "range", range, num, lbl, ovDot, row });
      } else if (ctrl.type === "bool") {
        const wrap = document.createElement("label");
        wrap.className = "toggle-check";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        const txt = document.createElement("span");
        txt.textContent = "Bật";
        cb.addEventListener("change", () => {
          if ((ctrl.path === "name.center" || ctrl.path === "description.center") && cb.checked) {
            const prefix = ctrl.path.split(".")[0];
            applyConfigEdits(
              [
                [ctrl.path, true],
                [`${prefix}.x`, Math.round(CARD_W * 0.5)],
                [`${prefix}.align`, "center"],
              ],
              true
            );
          } else {
            applyConfigEdit(ctrl.path, cb.checked, true);
          }
        });
        wrap.appendChild(cb);
        wrap.appendChild(txt);
        row.appendChild(wrap);
        inspectorBindings.push({ path: ctrl.path, type: "bool", cb, txt, lbl, ovDot, row });
      } else if (ctrl.type === "select") {
        const sel = document.createElement("select");
        sel.className = "glass-select";
        for (const opt of ctrl.options || []) {
          const o = document.createElement("option");
          o.value = opt.value;
          o.textContent = opt.label;
          sel.appendChild(o);
        }
        sel.addEventListener("change", () => applyConfigEdit(ctrl.path, sel.value, true));
        row.appendChild(sel);
        inspectorBindings.push({ path: ctrl.path, type: "select", sel, lbl, ovDot, row });
      } else if (ctrl.type === "color") {
        const wrap = document.createElement("div");
        wrap.className = "color-wrap";
        const col = document.createElement("input");
        col.type = "color";
        const hex = document.createElement("input");
        hex.type = "text";
        col.addEventListener("input", () => {
          hex.value = col.value;
          applyConfigEdit(ctrl.path, col.value, true);
        });
        hex.addEventListener("change", () => {
          if (/^#[0-9a-f]{6}$/i.test(hex.value.trim())) {
            col.value = hex.value.trim();
            applyConfigEdit(ctrl.path, col.value, true);
          }
        });
        wrap.appendChild(col);
        wrap.appendChild(hex);
        row.appendChild(wrap);
        inspectorBindings.push({ path: ctrl.path, type: "color", col, hex, lbl, ovDot, row });
      } else if (ctrl.type === "iconPicker") {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "glass-btn btn-xs";
        btn.textContent = "Chọn Icon...";
        btn.addEventListener("click", () => openIconPicker({ target: "config", path: ctrl.path }));
        row.appendChild(btn);
        inspectorBindings.push({ path: ctrl.path, type: "iconPicker", btn, lbl, ovDot, row });
      }

      currentContainer.appendChild(row);
    }

    acc.appendChild(head);
    acc.appendChild(body);
    dom.inspectorScroll.appendChild(acc);
    inspectorSections.set(sec.prefix, { acc, chev, selTag, body });
    inspectorBindings.push({ sectionAcc: acc, sectionDot: secDot, prefix: sec.prefix });
  }
  syncSelectedInspectorHighlight({ scroll: false });
}

function syncInspectorValues() {
  const scope = getEditScope();
  const sp = getActiveSpell();
  const ov = scope.mode === "global" || !sp ? null : appState.cardOverrides[sp.id] || null;
  const cfg = scope.mode === "global" ? mergeCardConfig(appState.globalConfig, null) : mergeCardConfig(appState.globalConfig, ov);

  const nameCentered = Boolean(cfg.name?.center);
  const descCentered = Boolean(cfg.description?.center);

  for (const b of inspectorBindings) {
    if (b.sectionAcc) {
      const hasSec = ov ? hasAnyPrefixOverride(ov, b.prefix) : false;
      b.sectionDot.hidden = !hasSec;
      continue;
    }
    const isLocked =
      (nameCentered && (b.path === "name.x" || b.path === "name.align")) ||
      (descCentered && (b.path === "description.x" || b.path === "description.align"));
    let val = getByPath(cfg, b.path);
    if (isLocked && (b.path === "name.x" || b.path === "description.x")) val = Math.round(CARD_W * 0.5);
    if (isLocked && (b.path === "name.align" || b.path === "description.align")) val = "center";

    const isOv = ov ? hasOverride(ov, b.path) : false;
    b.lbl.classList.toggle("is-overridden", isOv);
    b.ovDot.hidden = !isOv;
    if (b.row) b.row.classList.toggle("is-locked", isLocked);

    if (b.type === "range") {
      b.range.value = val ?? b.range.min;
      b.num.value = val ?? b.range.min;
      b.range.disabled = isLocked;
      b.num.disabled = isLocked;
    } else if (b.type === "bool") {
      b.cb.checked = Boolean(val);
      b.txt.textContent = b.cb.checked ? "Đang bật" : "Đang tắt";
    } else if (b.type === "select") {
      b.sel.value = val ?? "";
      b.sel.disabled = isLocked;
    } else if (b.type === "color") {
      const cval = /^#[0-9a-f]{6}$/i.test(String(val || "")) ? val : "#ffffff";
      b.col.value = cval;
      b.hex.value = cval;
    } else if (b.type === "iconPicker") {
      b.btn.textContent = val ? val.split("/").pop() : "Tự động (Chọn...)";
    }
  }
  if (dom.artSetSelect) {
    const artSetVal = getByPath(cfg, "art.artSet") || "v3";
    if ([...dom.artSetSelect.options].some((o) => o.value === artSetVal)) {
      dom.artSetSelect.value = artSetVal;
    }
  }
  if (dom.iconThemeSelect) {
    const themeVal = getByPath(cfg, "stats.iconTheme") || "only_text";
    if ([...dom.iconThemeSelect.options].some((o) => o.value === themeVal)) {
      dom.iconThemeSelect.value = themeVal;
    }
  }
  if (dom.numberSetSelect) {
    const numVal = getByPath(cfg, "stats.numberSet") || "wood_white";
    if ([...dom.numberSetSelect.options].some((o) => o.value === numVal)) {
      dom.numberSetSelect.value = numVal;
    }
  }
}

// GAMEPLAY 3-LEVEL EDITOR & SYNC TO GAME
function setPreviewLevel(lv) {
  const clamped = Math.max(0, Math.min(2, Number(lv || 0)));
  appState.previewLevel = clamped;
  if (dom.levelPreviewGroup) {
    dom.levelPreviewGroup.querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.level) === clamped);
    });
  }
  renderActiveCanvas();
  if (appState.viewMode === "grid") renderGridView();
  syncDataDrawer();
  highlightGameplayLevel(clamped);
}

function setRightTab(tab) {
  appState.rightTab = tab === "layout" ? "layout" : "gameplay";
  const isGp = appState.rightTab === "gameplay";
  if (dom.tabBtnGameplay) {
    dom.tabBtnGameplay.classList.toggle("active", isGp);
    dom.tabBtnGameplay.setAttribute("aria-selected", String(isGp));
  }
  if (dom.tabBtnLayout) {
    dom.tabBtnLayout.classList.toggle("active", !isGp);
    dom.tabBtnLayout.setAttribute("aria-selected", String(!isGp));
  }
  if (dom.panelGameplay) dom.panelGameplay.hidden = !isGp;
  if (dom.panelLayout) dom.panelLayout.hidden = isGp;
  if (isGp) renderGameplayPanel();
}

function highlightGameplayLevel(lv) {
  if (!dom.panelGameplay) return;
  dom.panelGameplay.querySelectorAll(".gp-text-card").forEach((el) => {
    el.classList.toggle("active-level", Number(el.dataset.level) === lv);
  });
  dom.panelGameplay.querySelectorAll(".gp-num-input").forEach((el) => {
    el.classList.toggle("is-active-lv", Number(el.dataset.level) === lv);
  });
}

function syncTextWithParamChange(text, key, oldVal, newVal) {
  if (!text) return text;
  const sNew = newVal === 99 && key === "rep" ? "INF" : String(newVal);
  const sOld = oldVal === 99 && key === "rep" ? "INF" : oldVal != null ? String(oldVal) : "";

  const patterns = {
    d: [/\b(Deal\s+)(\d+)(\s+damage)\b/i],
    hits: [/\b(damage,?\s+)(\d+)(\s+times?)\b/i],
    burn: [/\b(Apply\s+)(\d+)(\s+Burn)\b/i, /\b(\+)(\d+)(\s+Burn)\b/i],
    shield: [/\b(Gain\s+)(\d+)(\s+Shield)\b/i, /\b(and\s+gain\s+)(\d+)(\s+Shield)\b/i],
    heal: [/\b(Heal\s+)(\d+)\b/i, /\b(heals?\s+)(\d+)\b/i],
    dodge: [/\b(Gain\s+)(\d+)(\s+Dodge)\b/i],
    thorns: [/\b(Gain\s+)(\d+)(\s+Thorns)\b/i],
    power: [/\b(Gain\s+)(\d+)(\s+(?:Power|Might))\b/i],
    weak: [/\b(Apply\s+)(\d+)(\s+Weakened)\b/i],
    vuln: [/\b(Apply\s+)(\d+)(\s+Vulnerable)\b/i],
    expose: [/\b(Apply\s+)(\d+)(\s+Expose)\b/i],
    stun: [/\b(Apply\s+)(\d+)(\s+Stun)\b/i, /\b(Stun\s+.*?for\s+)(\d+)\b/i],
    rep: [/\b(Repeatable\s+)(\d+|INF|∞)\b/i],
    dur: [/\b(Durability\s+)(\d+)\b/i],
    cd: [/\b(Cooldown\s+)(\d+)\b/i],
    at: [/\b(At\s+)(\d+)(\s+Charges?)\b/i],
    next: [/\b(Get\s+)(\d+)(\s+more\s+marbles?)\b/i, /\b(\+)(\d+)(\s+marbles?\s+next\s+turn)\b/i],
    self: [/\b(Take\s+)(\d+)(\s+damage)\b/i],
    lose: [/\b(Lose\s+)(\d+)(\s+HP)\b/i],
    sburn: [/\b(Gain\s+)(\d+)(\s+Burn)\b/i],
    svuln: [/\b(Gain\s+)(\d+)(\s+Vulnerable)\b/i],
    sweak: [/\b(Apply\s+)(\d+)(\s+Weakened\s+to\s+yourself)\b/i, /\b(Gain\s+)(\d+)(\s+Weakened)\b/i],
  };

  const list = patterns[key];
  if (list) {
    for (const re of list) {
      if (re.test(text)) {
        return text.replace(re, (_, p1, _p2, p3 = "") => `${p1}${sNew}${p3}`);
      }
    }
  }
  if (sOld && sOld !== sNew) {
    const escaped = sOld.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const numRe = new RegExp(`(?<!\\d)${escaped}(?!\\d)`);
    if (numRe.test(text)) {
      return text.replace(numRe, sNew);
    }
  }
  return text;
}

function ensureGameplayEdit(spellId) {
  const gp = getMergedGameplay(spellId);
  if (!appState.gameplayEdits[spellId]) {
    appState.gameplayEdits[spellId] = {
      name: gp.name,
      code: gp.code,
      rarity: gp.rarity,
      category: gp.category,
      targeted: gp.targeted,
      power: gp.power,
      ephemeral: gp.ephemeral,
      shorten: gp.shorten,
      levels: deepClone(gp.levels),
    };
  } else if (!Array.isArray(appState.gameplayEdits[spellId].levels)) {
    appState.gameplayEdits[spellId].levels = deepClone(gp.levels);
  }
  return appState.gameplayEdits[spellId];
}

function mutateGameplay(spellId, mutator, { undoGroup = "", rebuildMatrix = false } = {}) {
  if (!spellId) return;
  if (undoGroup) pushGroupedUndo(undoGroup);
  else pushUndoSnapshot();
  const ed = ensureGameplayEdit(spellId);
  mutator(ed);
  markDirty(true);
  renderActiveCanvas();
  renderCardList();
  syncDataDrawer();
  if (appState.viewMode === "grid") renderGridView();
  if (rebuildMatrix) renderGameplayPanel();
  else updateGameplayHeaderBadges(spellId);
}

function updateGameplayHeaderBadges(spellId) {
  const edited = hasGameplayEdit(spellId);
  if (dom.gpEditedBadge) dom.gpEditedBadge.hidden = !edited;
  if (dom.btnResetGameplayCard) dom.btnResetGameplayCard.hidden = !edited;
}

function populateAddParamSelect(usedKeys) {
  if (!dom.gpAddParamSelect) return;
  dom.gpAddParamSelect.innerHTML = "";
  const opt0 = document.createElement("option");
  opt0.value = "";
  opt0.textContent = "+ Chọn chỉ số để thêm...";
  dom.gpAddParamSelect.appendChild(opt0);

  const groups = new Map();
  for (const def of GAMEPLAY_PARAM_DEFS) {
    if (usedKeys.has(def.key)) continue;
    if (!groups.has(def.group)) groups.set(def.group, []);
    groups.get(def.group).push(def);
  }
  for (const [grpName, items] of groups.entries()) {
    const og = document.createElement("optgroup");
    og.label = grpName;
    for (const def of items) {
      const o = document.createElement("option");
      o.value = def.key;
      o.textContent = `${def.label} [${def.key}]`;
      og.appendChild(o);
    }
    dom.gpAddParamSelect.appendChild(og);
  }
}

function renderGameplayPanel() {
  const raw = appState.spells.find((s) => s.id === appState.activeId) || appState.spells[0];
  if (!raw || !dom.gpParamsMatrix) return;
  const gp = getMergedGameplay(raw.id, raw);

  dom.gpCardTitle.textContent = gp.name || raw.id;
  dom.gpCardIdBadge.textContent = raw.id;
  updateGameplayHeaderBadges(raw.id);

  dom.gpName.value = gp.name || "";
  dom.gpCode.value = gp.code || "";
  dom.gpRarity.value = gp.rarity || "Common";
  dom.gpCategory.value = gp.category || "Utility";
  dom.gpTargeted.checked = Boolean(gp.targeted);
  dom.gpPower.checked = Boolean(gp.power);
  dom.gpEph.checked = Boolean(gp.ephemeral);
  dom.gpShorten.checked = Boolean(gp.shorten);

  // Collect all numeric parameter keys present across L0 / L1 / L2
  const usedKeys = new Set();
  for (let i = 0; i < 3; i++) {
    const p = gp.levels?.[i]?.params || {};
    for (const k of Object.keys(p)) {
      if (k !== "all") usedKeys.add(k);
    }
  }
  const orderedKeys = [
    ...GAMEPLAY_PARAM_DEFS.map((d) => d.key).filter((k) => usedKeys.has(k)),
    ...[...usedKeys].filter((k) => !PARAM_DEF_MAP[k]),
  ];

  dom.gpParamsMatrix.innerHTML = "";
  if (!orderedKeys.length) {
    const empty = document.createElement("div");
    empty.className = "gp-matrix-empty";
    empty.textContent = "Thẻ này không có số cố định (chủ yếu hiệu ứng đặc biệt). Bạn có thể bấm '+ Thêm' nếu muốn gắn thêm chỉ số.";
    dom.gpParamsMatrix.appendChild(empty);
  } else {
    for (const pkey of orderedKeys) {
      const def = PARAM_DEF_MAP[pkey] || { key: pkey, label: pkey, allowInf: false };
      const row = document.createElement("div");
      row.className = "gp-matrix-row";

      const lbl = document.createElement("div");
      lbl.className = "gp-param-label";
      const nm = document.createElement("span");
      nm.className = "gp-param-name";
      nm.textContent = def.label.replace(/\s*\([^)]*\)$/, "");
      nm.title = def.label;
      const kp = document.createElement("span");
      kp.className = "gp-param-key";
      kp.textContent = pkey;
      lbl.appendChild(nm);
      lbl.appendChild(kp);
      row.appendChild(lbl);

      for (let lv = 0; lv < 3; lv++) {
        const inp = document.createElement("input");
        inp.type = "text";
        inp.spellcheck = false;
        inp.className = `gp-num-input${lv === appState.previewLevel ? " is-active-lv" : ""}`;
        inp.dataset.level = String(lv);
        inp.placeholder = "—";
        const curVal = gp.levels?.[lv]?.params?.[pkey];
        inp.value = curVal === undefined || curVal === null ? "" : (pkey === "rep" && Number(curVal) >= 99 ? "INF" : String(curVal));
        inp.addEventListener("focus", () => {
          if (appState.previewLevel !== lv) setPreviewLevel(lv);
        });
        inp.addEventListener("change", () => {
          const str = inp.value.trim();
          mutateGameplay(
            raw.id,
            (ed) => {
              const lvObj = ed.levels[lv];
              const prevVal = lvObj.params[pkey];
              if (str === "") {
                delete lvObj.params[pkey];
              } else {
                const up = str.toUpperCase();
                let parsed;
                if (def.allowInf && (up === "INF" || up === "∞")) {
                  parsed = 99;
                } else {
                  const num = Number(str);
                  if (Number.isNaN(num)) {
                    inp.value = prevVal === undefined ? "" : String(prevVal);
                    return;
                  }
                  parsed = Math.round(num);
                }
                lvObj.params[pkey] = parsed;
                if (appState.autoSyncText && prevVal !== parsed) {
                  lvObj.text = syncTextWithParamChange(lvObj.text, pkey, prevVal, parsed);
                  const ta = dom[`gpText${lv}`];
                  if (ta) ta.value = lvObj.text;
                }
              }
            },
            { undoGroup: `gp-${raw.id}-${pkey}-${lv}` }
          );
        });
        row.appendChild(inp);
      }

      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "gp-rm-btn";
      rmBtn.title = `Xóa chỉ số ${pkey} khỏi cả 3 cấp`;
      rmBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M18 6 6 18M6 6l12 12"/></svg>';
      rmBtn.addEventListener("click", () => {
        mutateGameplay(
          raw.id,
          (ed) => {
            for (let i = 0; i < 3; i++) delete ed.levels[i].params[pkey];
          },
          { rebuildMatrix: true }
        );
      });
      row.appendChild(rmBtn);
      dom.gpParamsMatrix.appendChild(row);
    }
  }

  for (let lv = 0; lv < 3; lv++) {
    const cb = dom[`gpAll${lv}`];
    if (cb) cb.checked = Boolean(gp.levels?.[lv]?.params?.all);
    const ta = dom[`gpText${lv}`];
    if (ta) ta.value = gp.levels?.[lv]?.text || "";
  }
  populateAddParamSelect(usedKeys);
  highlightGameplayLevel(appState.previewLevel);
}

async function syncToGame(force = false) {
  if (appState.syncing) return;
  appState.syncing = true;
  const btns = [dom.btnSyncGame, dom.btnSyncGamePanel].filter(Boolean);
  btns.forEach((b) => {
    b.disabled = true;
    b.classList.add("is-syncing");
  });
  if (dom.syncStatusNote) dom.syncStatusNote.textContent = "Đang đồng bộ sang Behind The Curtain...";
  try {
    const saved = await persistState(true);
    if (!saved) return;
    const res = await apiPost("/api/sync-to-game", { force });
    const nowStr = new Date().toLocaleTimeString("vi-VN", { hour12: false });
    const secStr = (Number(res.elapsedMs || 0) / 1000).toFixed(2);
    const note = `Đã đồng bộ lúc ${nowStr} (${secStr}s · ${res.balanceCardsCount} thẻ · ${res.rebakedArts} art mới)`;
    if (dom.syncStatusNote) dom.syncStatusNote.textContent = note;
    toast(`Đã đồng bộ ${res.cardsCount} thẻ vào game (${secStr}s) — Godot đang mở tự nạp lại ngay!`);
  } catch (err) {
    if (dom.syncStatusNote) dom.syncStatusNote.textContent = `Lỗi đồng bộ: ${err.message}`;
    toast(`Lỗi đồng bộ sang Game: ${err.message}`, "err");
  } finally {
    appState.syncing = false;
    btns.forEach((b) => {
      b.disabled = false;
      b.classList.remove("is-syncing");
    });
  }
}

// CARD DATA EDITOR DRAWER
function populateArtBgDropdowns() {
  const fill = (sel, items, emptyLabel) => {
    sel.innerHTML = "";
    const opt0 = document.createElement("option");
    opt0.value = "";
    opt0.textContent = emptyLabel;
    sel.appendChild(opt0);
    for (const it of items || []) {
      const o = document.createElement("option");
      o.value = it.id;
      o.textContent = it.name;
      sel.appendChild(o);
    }
  };
  fill(dom.edArtSelect, appState.assets.spellArts, "Tự động theo tên thẻ / Không có");
  fill(dom.edBgSelect, appState.assets.spellBgs, "Tự động theo tên thẻ / Nền hệ");
}

function syncDataDrawer() {
  const sp = getActiveSpell();
  if (!sp) return;
  dom.edName.value = sp.name || "";
  dom.edCode.value = sp.code || "";
  dom.edRarity.value = sp.rarity || "Common";
  dom.edCategory.value = sp.category || "Utility";
  dom.edType.value = sp.type || "Spell";
  dom.edEffect.value = sp.effect || "";
  dom.edSlot1Val.value = sp.slot1Stat?.value ?? "";
  dom.edSlot2Val.value = sp.slot2Stat?.value ?? "";
  dom.edSlot3Val.value = sp.slot3Stat?.value ?? "";
  dom.edSlot4Val.value = sp.slot4Stat?.value ?? "";
  dom.edArtSelect.value = sp.customArt || "";
  dom.edBgSelect.value = sp.customBg || "";
}

function editSpellField(patch) {
  const sp = getActiveSpell();
  if (!sp) return;
  pushUndoSnapshot();
  if (!appState.spellEdits[sp.id]) appState.spellEdits[sp.id] = {};
  appState.spellEdits[sp.id] = deepMerge(appState.spellEdits[sp.id], patch);
  markDirty(true);
  renderActiveCanvas();
  renderCardList();
  if (appState.viewMode === "grid") renderGridView();
}

function getIconThemeOptions() {
  const raw = appState.assets.iconThemes || [];
  const list = raw.length ? [...raw] : [{ id: "only_text", name: "Only Text", count: 0 }];
  if (!list.some((t) => t.id === "only_text")) {
    list.push({ id: "only_text", name: "Only Text", count: 0 });
  }
  return list;
}

function populateArtSetSelect() {
  if (!dom.artSetSelect) return;
  const spells = appState.spells || [];
  const v3Count = spells.filter((s) => s.matchedArtV3).length;
  const opts = [
    { id: "v3", label: v3Count ? `Mới V3 (${v3Count})` : "Mới V3" },
  ];
  dom.artSetSelect.innerHTML = "";
  for (const item of opts) {
    const o = document.createElement("option");
    o.value = item.id;
    o.textContent = item.label;
    dom.artSetSelect.appendChild(o);
  }
}

function populateIconThemeSelect() {
  if (!dom.iconThemeSelect) return;
  const themes = getIconThemeOptions();
  dom.iconThemeSelect.innerHTML = "";
  for (const t of themes) {
    const o = document.createElement("option");
    o.value = t.id;
    o.textContent = t.count ? `${t.name} (${t.count})` : t.name;
    dom.iconThemeSelect.appendChild(o);
  }
}

function getNumberSetOptions() {
  const raw = appState.assets.numberSets || [];
  if (raw.length) {
    return raw.map((n) => ({ id: n.id, name: n.name }));
  }
  return [{ id: "font", name: "Font chữ thường" }];
}

function getLetterSetOptions() {
  const map = new Map();
  for (const ts of appState.assets.cardTitleSets || []) {
    map.set(ts.id, ts.name);
  }
  for (const ls of appState.assets.letterSets || []) {
    if (!map.has(ls.id)) map.set(ls.id, ls.name);
  }
  const list = [...map.entries()].map(([id, name]) => ({ id, name }));
  list.push({ id: "font", name: "Font chữ thường" });
  return list;
}

function isCenterLocked(key, cfg) {
  if (key === "name") return Boolean(cfg?.name?.center);
  if (key === "description") return Boolean(cfg?.description?.center);
  return false;
}

function populateNumberSetSelect() {
  if (!dom.numberSetSelect) return;
  const sets = getNumberSetOptions();
  dom.numberSetSelect.innerHTML = "";
  for (const s of sets) {
    const o = document.createElement("option");
    o.value = s.id;
    o.textContent = s.name;
    dom.numberSetSelect.appendChild(o);
  }
}

// PRESETS
function populatePresetSelect() {
  dom.presetSelect.innerHTML = "";
  const all = [...BUILTIN_PRESETS, ...(appState.customPresets || [])];
  for (const p of all) {
    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = p.name;
    dom.presetSelect.appendChild(o);
  }
  if (appState.activePresetId && all.some((p) => p.id === appState.activePresetId)) {
    dom.presetSelect.value = appState.activePresetId;
  }
}

function applyPresetById(id) {
  const all = [...BUILTIN_PRESETS, ...(appState.customPresets || [])];
  const preset = all.find((p) => p.id === id);
  if (!preset) return;
  pushUndoSnapshot();
  appState.activePresetId = id;
  appState.globalConfig = deepMerge(DEFAULT_GLOBAL_CONFIG, preset.config);
  markDirty(true);
  refreshAllUI();
  toast(`Đã áp dụng Preset: ${preset.name}`);
}

// ICON PICKER MODAL
function renderIconGroupTabs(defaultGroup = "") {
  const tabs = [
    { id: "all", label: "Tất cả" },
    ...getIconThemeOptions()
      .filter((t) => t.id !== "only_text")
      .map((t) => ({ id: t.id, label: t.name })),
    { id: "uploads", label: "Uploads" },
  ];
  const desired = tabs.some((t) => t.id === defaultGroup) ? defaultGroup : "all";
  dom.iconGroupTabs.innerHTML = "";
  for (const t of tabs) {
    const b = document.createElement("button");
    b.className = `seg-btn${t.id === desired ? " active" : ""}`;
    b.dataset.group = t.id;
    b.type = "button";
    b.textContent = t.label;
    dom.iconGroupTabs.appendChild(b);
  }
}

function openIconPicker(ctx) {
  appState.iconPickerContext = ctx;
  dom.iconSearchInput.value = "";
  const scope = getEditScope();
  const sp = getActiveSpell();
  const ov = scope.mode === "global" || !sp ? null : appState.cardOverrides[sp.id] || null;
  const cfg = scope.mode === "global" ? mergeCardConfig(appState.globalConfig, null) : mergeCardConfig(appState.globalConfig, ov);
  renderIconGroupTabs(cfg.stats?.iconTheme || "only_text");
  renderIconGrid();
  dom.iconModal.hidden = false;
  dom.iconSearchInput.focus();
}

function renderIconGrid() {
  const q = (dom.iconSearchInput.value || "").trim().toLowerCase();
  const activeTab = dom.iconGroupTabs.querySelector(".seg-btn.active")?.dataset.group || "all";
  const items = (appState.assets.icons || []).filter((ic) => {
    if (activeTab !== "all" && ic.group !== activeTab) return false;
    if (q && !ic.name.toLowerCase().includes(q) && !ic.rel.toLowerCase().includes(q)) return false;
    return true;
  });

  dom.iconGrid.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (const ic of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "icon-tile";
    const img = document.createElement("img");
    img.src = ic.thumbUrl || ic.url;
    img.alt = ic.name;
    img.loading = "lazy";
    const span = document.createElement("span");
    span.textContent = ic.name;
    btn.appendChild(img);
    btn.appendChild(span);
    btn.addEventListener("click", () => {
      if (appState.iconPickerContext?.target === "config") {
        applyConfigEdit(appState.iconPickerContext.path, ic.id, true);
      }
      dom.iconModal.hidden = true;
    });
    frag.appendChild(btn);
  }
  dom.iconGrid.appendChild(frag);
}

// CANVAS DRAG & DROP
const ELEMENT_PATH_MAP = {
  art: ["art.x", "art.y"],
  orbs: ["orbs.x", "orbs.y"],
  categoryBadge: ["categoryBadge.x", "categoryBadge.y"],
  name: ["name.x", "name.y"],
  description: ["description.x", "description.y"],
  "stats.slot1": ["stats.slot1.x", "stats.slot1.y"],
  "stats.slot2": ["stats.slot2.x", "stats.slot2.y"],
  "stats.slot3": ["stats.slot3.x", "stats.slot3.y"],
  "stats.slot4": ["stats.slot4.x", "stats.slot4.y"],
};

function setupCanvasInteraction() {
  let dragState = null;

  const clientToCard = (ev) => {
    const rect = dom.cardCanvas.getBoundingClientRect();
    return {
      x: ((ev.clientX - rect.left) / rect.width) * CARD_W,
      y: ((ev.clientY - rect.top) / rect.height) * CARD_H,
    };
  };

  dom.cardCanvas.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    if (document.activeElement && document.activeElement !== dom.cardCanvas) {
      document.activeElement.blur();
    }
    dom.cardCanvas.focus({ preventScroll: true });
    const pt = clientToCard(ev);
    const order = ["stats.slot1", "stats.slot2", "stats.slot3", "stats.slot4", "categoryBadge", "orbs", "name", "description", "art"];
    let hitKey = null;
    for (const k of order) {
      const r = appState.hitRects[k];
      if (r && pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h) {
        hitKey = k;
        break;
      }
    }
    const prevSelected = appState.selectedElement;
    appState.selectedElement = hitKey;
    renderActiveCanvas();
    syncSelectedInspectorHighlight({ scroll: Boolean(hitKey && hitKey !== prevSelected) });
    if (!hitKey) return;

    const paths = ELEMENT_PATH_MAP[hitKey];
    const sp = getActiveSpell();
    const cfg = mergeCardConfig(appState.globalConfig, sp ? appState.cardOverrides[sp.id] : null);
    const lockX = isCenterLocked(hitKey, cfg);
    appState.dragCenterLocked = lockX;
    dragState = {
      key: hitKey,
      lockX,
      pointerId: ev.pointerId,
      startPt: pt,
      startX: Number(getByPath(cfg, paths[0]) ?? Math.round(CARD_W * 0.5)),
      startY: Number(getByPath(cfg, paths[1]) ?? 500),
      pushed: false,
    };
    dom.cardCanvas.classList.add(lockX ? "dragging-y" : "dragging");
    if (lockX) renderActiveCanvas();
    try { dom.cardCanvas.setPointerCapture(ev.pointerId); } catch {}
  });

  dom.cardCanvas.addEventListener("pointermove", (ev) => {
    if (!dragState) return;
    const pt = clientToCard(ev);
    const dx = dragState.lockX ? 0 : Math.round(pt.x - dragState.startPt.x);
    const dy = Math.round(pt.y - dragState.startPt.y);
    if (dragState.lockX) {
      if (Math.abs(dy) < 1) return;
    } else if (Math.abs(dx) < 1 && Math.abs(dy) < 1) {
      return;
    }

    const paths = ELEMENT_PATH_MAP[dragState.key];
    if (!dragState.pushed) {
      pushUndoSnapshot();
      dragState.pushed = true;
    }
    const ny = Math.max(0, Math.min(CARD_H, dragState.startY + dy));
    if (dragState.lockX) {
      applyConfigEdits([[paths[1], ny]], false, { liveDrag: true });
    } else {
      const nx = Math.max(0, Math.min(CARD_W, dragState.startX + dx));
      applyConfigEdits([[paths[0], nx], [paths[1], ny]], false, { liveDrag: true });
    }
  });

  const endDrag = (ev) => {
    if (!dragState) return;
    const didMove = dragState.pushed;
    const wasLockedGuide = appState.dragCenterLocked;
    const pid = ev?.pointerId ?? dragState.pointerId;
    dragState = null;
    appState.dragCenterLocked = false;
    dom.cardCanvas.classList.remove("dragging", "dragging-y");
    try { dom.cardCanvas.releasePointerCapture(pid); } catch {}
    if (didMove || wasLockedGuide) {
      renderActiveCanvas();
      if (didMove) {
        updateScopeBanner();
        renderCardList();
        syncInspectorValues();
        if (appState.viewMode === "grid") renderGridView();
      }
    }
  };
  dom.cardCanvas.addEventListener("pointerup", endDrag);
  dom.cardCanvas.addEventListener("pointercancel", endDrag);
  dom.cardCanvas.addEventListener("lostpointercapture", endDrag);
  window.addEventListener("blur", endDrag);

  dom.cardCanvas.addEventListener("dblclick", () => {
    dom.dataDrawerBody.hidden = false;
    dom.btnToggleDataDrawer.setAttribute("aria-expanded", "true");
    dom.edName.focus();
  });

  dom.canvasViewport.addEventListener(
    "wheel",
    (ev) => {
      if (!ev.ctrlKey || appState.viewMode !== "single" || !appState.selectedElement) return;
      ev.preventDefault();
      const key = appState.selectedElement;
      const dir = ev.deltaY < 0 ? 1 : -1;
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      const sp = getActiveSpell();
      const cfg = mergeCardConfig(appState.globalConfig, sp ? appState.cardOverrides[sp.id] : null);

      pushGroupedUndo("scale-" + key);
      if (key === "art") {
        const cur = Number(getByPath(cfg, "art.scale") ?? 0.85);
        applyConfigEdit("art.scale", clamp(+(cur + dir * 0.04).toFixed(2), 0.2, 2.5), false);
      } else if (key === "orbs") {
        const cur = Number(getByPath(cfg, "orbs.size") ?? 68);
        applyConfigEdit("orbs.size", clamp(Math.round(cur + dir * 3), 20, 160), false);
      } else if (key === "categoryBadge") {
        const cur = Number(getByPath(cfg, "categoryBadge.size") ?? 62);
        applyConfigEdit("categoryBadge.size", clamp(Math.round(cur + dir * 3), 20, 150), false);
      } else if (key === "name") {
        const cur = Number(getByPath(cfg, "name.fontSize") ?? 36);
        applyConfigEdit("name.fontSize", clamp(Math.round(cur + dir * 2), 12, 96), false);
      } else if (key === "description") {
        const factor = dir > 0 ? 1.05 : 1 / 1.05;
        const curFs = Number(getByPath(cfg, "description.fontSize") ?? 24);
        const curW = Number(getByPath(cfg, "description.width") ?? 390);
        const curH = Number(getByPath(cfg, "description.height") ?? 110);
        applyConfigEdits(
          [
            ["description.fontSize", clamp(Math.round(curFs + dir * 2), 10, 72)],
            ["description.width", clamp(Math.round(curW * factor), 140, 568)],
            ["description.height", clamp(Math.round(curH * factor), 48, 360)],
          ],
          false
        );
      } else if (key.startsWith("stats.")) {
        const factor = dir > 0 ? 1.06 : 1 / 1.06;
        const curIcon = Number(getByPath(cfg, `${key}.iconSize`) ?? 52);
        const curFont = Number(getByPath(cfg, `${key}.fontSize`) ?? 44);
        const nextIcon = Math.round(curIcon * factor);
        const nextFont = Math.round(curFont * factor);
        applyConfigEdits(
          [
            [`${key}.iconSize`, clamp(nextIcon === curIcon ? curIcon + dir * 2 : nextIcon, 16, 140)],
            [`${key}.fontSize`, clamp(nextFont === curFont ? curFont + dir * 2 : nextFont, 14, 120)],
          ],
          false
        );
      }
    },
    { passive: false }
  );
}

// EXPORTS & UPLOADS
async function exportSingleCard() {
  const sp = getActiveSpell();
  if (!sp) return;
  try {
    toast(`Đang xuất ${sp.name}...`);
    const canvas = await renderer.renderForExport(sp, appState.globalConfig, appState.cardOverrides[sp.id], appState.assets, 2);
    const dataUrl = canvas.toDataURL("image/png");
    const res = await apiPost("/api/export-png", {
      filename: `${sp.id || sp.name}.png`,
      dataUrl,
      exportDir: appState.paths.export_dir,
    });
    toast(`Đã xuất PNG: ${res.path}`);
  } catch (err) {
    toast(`Lỗi xuất PNG: ${err.message}`, "err");
  }
}

async function exportBatchCards() {
  const filtered = getFilteredSpells();
  const targets = appState.selectedIds.size > 0
    ? appState.spells.filter((s) => appState.selectedIds.has(s.id))
    : filtered;
  if (!targets.length) {
    toast("Không có thẻ nào để xuất.", "warn");
    return;
  }
  toast(`Bắt đầu xuất ${targets.length} thẻ PNG...`);
  let okCount = 0;
  for (const raw of targets) {
    const sp = getMergedSpell(raw);
    try {
      const canvas = await renderer.renderForExport(sp, appState.globalConfig, appState.cardOverrides[sp.id], appState.assets, 2);
      await apiPost("/api/export-png", {
        filename: `${sp.id || sp.name}.png`,
        dataUrl: canvas.toDataURL("image/png"),
        exportDir: appState.paths.export_dir,
      });
      okCount += 1;
    } catch {}
  }
  toast(`Hoàn tất xuất ${okCount}/${targets.length} thẻ vào ${appState.paths.export_dir}`);
}

function triggerUpload(category) {
  appState.uploadTarget = category;
  dom.hiddenFileInput.value = "";
  dom.hiddenFileInput.click();
}

function refreshSelectionAndRender() {
  renderCardList();
  updateScopeBanner();
  syncInspectorValues();
  syncDataDrawer();
  renderGameplayPanel();
  renderActiveCanvas();
  if (appState.viewMode === "grid") renderGridView();
}

function refreshAllUI() {
  populatePresetSelect();
  populateArtSetSelect();
  populateIconThemeSelect();
  populateNumberSetSelect();
  populateArtBgDropdowns();
  buildInspector();
  refreshSelectionAndRender();
}

async function loadBootstrap(reload = false) {
  if (reload) {
    renderer.imageCache.clear();
    renderer.pendingUrls.clear();
  }
  const data = reload ? await apiPost("/api/reload", {}) : await apiGet("/api/bootstrap");
  if (data.spellsError) toast(`Cảnh báo Excel: ${data.spellsError}`, "warn");

  appState.spells = data.spells || [];
  appState.baseGameplay = data.baseGameplay || {};
  appState.assets = data.assets || appState.assets;
  const st = data.state || {};
  appState.paths = st.paths || {};
  appState.globalConfig = deepMerge(DEFAULT_GLOBAL_CONFIG, st.globalConfig || {});
  appState.cardOverrides = st.cardOverrides || {};
  appState.spellEdits = st.spellEdits || {};
  appState.gameplayEdits = st.gameplayEdits || {};
  appState.customPresets = st.customPresets || [];

  if (!appState.activeId || !appState.spells.some((s) => s.id === appState.activeId)) {
    // Prefer Fireball or Spark or first spell with matched art if available
    const preferred =
      appState.spells.find((s) => s.matchedArt) ||
      appState.spells.find((s) => s.id === "spark") ||
      appState.spells[0];
    appState.activeId = preferred ? preferred.id : null;
  }

  injectDynamicFonts(appState.assets.fonts);
  refreshAllUI();
  fitCanvasZoom();
  markDirty(false);
}

function cacheDom() {
  const ids = [
    "dynamicFontsStyle", "btnViewSingle", "btnViewGrid", "levelPreviewGroup", "btnLv0", "btnLv1", "btnLv2", "btnUndo", "btnRedo",
    "presetSelect", "btnSavePreset", "artSetSelect", "iconThemeSelect", "numberSetSelect", "btnGuides", "btnZoomOut", "btnZoomFit", "zoomLabel", "btnZoomIn",
    "btnReload", "btnSaveState", "dirtyDot", "saveLabel", "btnSyncGame", "btnExportOne", "btnExportBatch", "btnSettings",
    "searchInput", "filterRarity", "filterCategory", "filterKind", "filterOrbs", "filterState",
    "selectAllFiltered", "selectAllText", "selectedBadge", "btnClearSelection", "cardList",
    "singleStage", "canvasViewport", "cardCanvas", "activeCardMeta", "gridStage", "gridSummary", "gridCards",
    "dataDrawer", "btnToggleDataDrawer", "dataDrawerBody",
    "edName", "edCode", "edRarity", "edCategory", "edType", "edEffect", "edSlot1Val", "edSlot2Val", "edSlot3Val", "edSlot4Val",
    "edArtSelect", "btnUploadArt", "edBgSelect", "btnUploadBg", "btnResetSpellData",
    "tabBtnGameplay", "tabBtnLayout", "panelGameplay", "panelLayout",
    "gpCardTitle", "gpCardIdBadge", "gpEditedBadge", "btnResetGameplayCard",
    "gpName", "gpCode", "gpRarity", "gpCategory", "gpTargeted", "gpPower", "gpEph", "gpShorten",
    "gpParamsMatrix", "gpAll0", "gpAll1", "gpAll2", "gpAddParamSelect", "btnAddParam",
    "gpAutoSyncText", "gpText0", "gpText1", "gpText2", "btnSyncGamePanel", "syncStatusNote",
    "scopeBanner", "scopeBadge", "btnToggleGlobal", "scopeTitle", "scopeSub", "btnResetScope", "inspectorScroll",
    "iconModal", "btnUploadIconModal", "btnCloseIconModal", "iconSearchInput", "iconGroupTabs", "iconGrid", "btnIconAuto",
    "settingsModal", "btnCloseSettings", "setSpellsXlsx", "setWorkplaceDir", "setFontsDir", "setExportDir", "setGameDir",
    "btnExportExcel", "btnSaveSettings", "hiddenFileInput", "toastStack",
  ];
  for (const id of ids) dom[id] = $(id);
}

function bindEvents() {
  renderer.onImageLoad = () => {
    renderActiveCanvas();
    if (appState.viewMode === "grid") renderGridView();
  };

  dom.btnViewSingle.addEventListener("click", () => setViewMode("single"));
  dom.btnViewGrid.addEventListener("click", () => setViewMode("grid"));
  if (dom.levelPreviewGroup) {
    dom.levelPreviewGroup.addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn");
      if (!btn) return;
      setPreviewLevel(Number(btn.dataset.level || 0));
    });
  }
  dom.btnUndo.addEventListener("click", performUndo);
  dom.btnRedo.addEventListener("click", performRedo);

  if (dom.tabBtnGameplay) dom.tabBtnGameplay.addEventListener("click", () => setRightTab("gameplay"));
  if (dom.tabBtnLayout) dom.tabBtnLayout.addEventListener("click", () => setRightTab("layout"));

  if (dom.btnSyncGame) dom.btnSyncGame.addEventListener("click", () => syncToGame(false));
  if (dom.btnSyncGamePanel) dom.btnSyncGamePanel.addEventListener("click", () => syncToGame(false));

  // Gameplay 3-level panel bindings
  if (dom.gpName) {
    dom.gpName.addEventListener("input", () => {
      const id = appState.activeId;
      mutateGameplay(id, (ed) => { ed.name = dom.gpName.value; }, { undoGroup: `gp-name-${id}` });
      if (dom.gpCardTitle) dom.gpCardTitle.textContent = dom.gpName.value || id;
    });
  }
  if (dom.gpCode) {
    dom.gpCode.addEventListener("input", () => {
      const id = appState.activeId;
      const clean = dom.gpCode.value.toUpperCase().replace(/[^FWA]/g, "").slice(0, 5);
      dom.gpCode.value = clean;
      if (clean) mutateGameplay(id, (ed) => { ed.code = clean; }, { undoGroup: `gp-code-${id}` });
    });
  }
  if (dom.gpRarity) {
    dom.gpRarity.addEventListener("change", () => {
      mutateGameplay(appState.activeId, (ed) => { ed.rarity = dom.gpRarity.value; });
    });
  }
  if (dom.gpCategory) {
    dom.gpCategory.addEventListener("change", () => {
      mutateGameplay(appState.activeId, (ed) => { ed.category = dom.gpCategory.value; });
    });
  }
  for (const [domKey, fieldKey] of [["gpTargeted", "targeted"], ["gpPower", "power"], ["gpEph", "ephemeral"], ["gpShorten", "shorten"]]) {
    if (dom[domKey]) {
      dom[domKey].addEventListener("change", () => {
        mutateGameplay(appState.activeId, (ed) => { ed[fieldKey] = dom[domKey].checked; });
      });
    }
  }
  for (let lv = 0; lv < 3; lv++) {
    const allCb = dom[`gpAll${lv}`];
    if (allCb) {
      allCb.addEventListener("change", () => {
        mutateGameplay(appState.activeId, (ed) => {
          if (allCb.checked) ed.levels[lv].params.all = true;
          else delete ed.levels[lv].params.all;
        });
      });
    }
    const ta = dom[`gpText${lv}`];
    if (ta) {
      ta.addEventListener("focus", () => {
        if (appState.previewLevel !== lv) setPreviewLevel(lv);
      });
      ta.addEventListener("input", () => {
        const id = appState.activeId;
        mutateGameplay(id, (ed) => { ed.levels[lv].text = ta.value; }, { undoGroup: `gp-txt-${id}-${lv}` });
      });
    }
  }
  if (dom.gpAutoSyncText) {
    dom.gpAutoSyncText.addEventListener("change", () => {
      appState.autoSyncText = dom.gpAutoSyncText.checked;
    });
  }
  if (dom.btnAddParam) {
    dom.btnAddParam.addEventListener("click", () => {
      const pkey = dom.gpAddParamSelect?.value;
      if (!pkey || !appState.activeId) return;
      const def = PARAM_DEF_MAP[pkey] || { defaultVal: 1 };
      mutateGameplay(
        appState.activeId,
        (ed) => {
          for (let i = 0; i < 3; i++) {
            if (ed.levels[i].params[pkey] === undefined) {
              ed.levels[i].params[pkey] = def.defaultVal;
            }
          }
        },
        { rebuildMatrix: true }
      );
    });
  }
  if (dom.btnResetGameplayCard) {
    dom.btnResetGameplayCard.addEventListener("click", () => {
      const id = appState.activeId;
      if (!id || !appState.gameplayEdits[id]) return;
      pushUndoSnapshot();
      delete appState.gameplayEdits[id];
      markDirty(true);
      refreshSelectionAndRender();
      toast("Đã khôi phục thông số gốc của thẻ.");
    });
  }

  dom.presetSelect.addEventListener("change", () => applyPresetById(dom.presetSelect.value));
  if (dom.artSetSelect) {
    dom.artSetSelect.addEventListener("change", () => {
      applyConfigEdit("art.artSet", dom.artSetSelect.value, true);
    });
  }
  dom.iconThemeSelect.addEventListener("change", () => {
    applyConfigEdit("stats.iconTheme", dom.iconThemeSelect.value, true);
  });
  dom.numberSetSelect.addEventListener("change", () => {
    applyConfigEdit("stats.numberSet", dom.numberSetSelect.value, true);
  });
  dom.btnSavePreset.addEventListener("click", () => {
    const name = prompt("Đặt tên Preset mới:", `Custom Preset ${(appState.customPresets?.length || 0) + 1}`);
    if (!name) return;
    const newId = "custom_" + Date.now();
    appState.customPresets.push({
      id: newId,
      name: name.trim(),
      config: deepClone(appState.globalConfig),
    });
    appState.activePresetId = newId;
    populatePresetSelect();
    markDirty(true);
    toast(`Đã lưu Preset "${name.trim()}"`);
  });

  dom.btnGuides.addEventListener("click", () => {
    appState.showGuides = !appState.showGuides;
    dom.btnGuides.classList.toggle("active", appState.showGuides);
    renderActiveCanvas();
  });
  dom.btnZoomOut.addEventListener("click", () => {
    appState.zoom = Math.max(0.25, +(appState.zoom - 0.1).toFixed(2));
    applyCanvasZoom();
  });
  dom.btnZoomIn.addEventListener("click", () => {
    appState.zoom = Math.min(1.6, +(appState.zoom + 0.1).toFixed(2));
    applyCanvasZoom();
  });
  dom.btnZoomFit.addEventListener("click", fitCanvasZoom);

  dom.btnReload.addEventListener("click", async () => {
    try {
      await loadBootstrap(true);
      toast(`Đã tải lại ${appState.spells.length} thẻ từ Excel & Workplace.`);
    } catch (err) {
      toast(`Lỗi reload: ${err.message}`, "err");
    }
  });
  dom.btnSaveState.addEventListener("click", () => persistState(false));
  dom.btnExportOne.addEventListener("click", exportSingleCard);
  dom.btnExportBatch.addEventListener("click", exportBatchCards);

  // Filters & Search
  for (const el of [dom.searchInput, dom.filterRarity, dom.filterCategory, dom.filterKind, dom.filterOrbs, dom.filterState]) {
    el.addEventListener("input", () => {
      renderCardList();
      if (appState.viewMode === "grid") renderGridView();
    });
  }

  dom.selectAllFiltered.addEventListener("change", () => {
    const filtered = getFilteredSpells();
    if (dom.selectAllFiltered.checked) {
      for (const s of filtered) appState.selectedIds.add(s.id);
    } else {
      for (const s of filtered) appState.selectedIds.delete(s.id);
    }
    appState.forceGlobalMode = false;
    if (appState.selectedIds.size > 0 && !appState.selectedIds.has(appState.activeId)) {
      appState.activeId = [...appState.selectedIds][0];
    }
    refreshSelectionAndRender();
  });

  dom.btnClearSelection.addEventListener("click", () => {
    appState.selectedIds.clear();
    appState.forceGlobalMode = false;
    refreshSelectionAndRender();
  });

  dom.btnToggleGlobal.addEventListener("click", () => {
    appState.forceGlobalMode = !appState.forceGlobalMode;
    updateScopeBanner();
    syncInspectorValues();
  });

  dom.btnResetScope.addEventListener("click", () => resetScopeOverrides(""));

  // Data drawer
  dom.btnToggleDataDrawer.addEventListener("click", () => {
    const open = dom.dataDrawerBody.hidden;
    dom.dataDrawerBody.hidden = !open;
    dom.btnToggleDataDrawer.setAttribute("aria-expanded", String(open));
    dom.btnToggleDataDrawer.querySelector(".drawer-chevron").textContent = open ? "▼" : "▲";
  });

  dom.edName.addEventListener("input", () => editSpellField({ name: dom.edName.value }));
  dom.edCode.addEventListener("input", () => editSpellField({ code: dom.edCode.value }));
  dom.edRarity.addEventListener("change", () => editSpellField({ rarity: dom.edRarity.value }));
  dom.edCategory.addEventListener("change", () => editSpellField({ category: dom.edCategory.value }));
  dom.edType.addEventListener("change", () => editSpellField({ type: dom.edType.value }));
  dom.edEffect.addEventListener("input", () => editSpellField({ effect: dom.edEffect.value, cleanEffect: dom.edEffect.value }));
  dom.edSlot1Val.addEventListener("input", () => editSpellField({ slot1Stat: { value: dom.edSlot1Val.value } }));
  dom.edSlot2Val.addEventListener("input", () => editSpellField({ slot2Stat: { value: dom.edSlot2Val.value } }));
  dom.edSlot3Val.addEventListener("input", () => editSpellField({ slot3Stat: { value: dom.edSlot3Val.value } }));
  dom.edSlot4Val.addEventListener("input", () => editSpellField({ slot4Stat: { value: dom.edSlot4Val.value } }));
  dom.edArtSelect.addEventListener("change", () => editSpellField({ customArt: dom.edArtSelect.value }));
  dom.edBgSelect.addEventListener("change", () => editSpellField({ customBg: dom.edBgSelect.value }));

  dom.btnUploadArt.addEventListener("click", () => triggerUpload("art"));
  dom.btnUploadBg.addEventListener("click", () => triggerUpload("bg"));
  dom.btnUploadIconModal.addEventListener("click", () => triggerUpload("icons"));
  dom.btnResetSpellData.addEventListener("click", () => {
    const sp = getActiveSpell();
    if (!sp || !appState.spellEdits[sp.id]) return;
    pushUndoSnapshot();
    delete appState.spellEdits[sp.id];
    markDirty(true);
    refreshSelectionAndRender();
    toast("Đã khôi phục dữ liệu thẻ từ Excel.");
  });

  // Modals
  dom.btnCloseIconModal.addEventListener("click", () => { dom.iconModal.hidden = true; });
  dom.iconSearchInput.addEventListener("input", renderIconGrid);
  dom.iconGroupTabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    dom.iconGroupTabs.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    renderIconGrid();
  });
  dom.btnIconAuto.addEventListener("click", () => {
    if (appState.iconPickerContext?.target === "config") {
      applyConfigEdit(appState.iconPickerContext.path, "", true);
    }
    dom.iconModal.hidden = true;
  });

  dom.btnSettings.addEventListener("click", () => {
    dom.setSpellsXlsx.value = appState.paths.spells_xlsx || "";
    dom.setWorkplaceDir.value = appState.paths.workplace_dir || "";
    dom.setFontsDir.value = appState.paths.fonts_dir || "";
    dom.setExportDir.value = appState.paths.export_dir || "";
    if (dom.setGameDir) dom.setGameDir.value = appState.paths.game_dir || "";
    dom.settingsModal.hidden = false;
  });
  dom.btnCloseSettings.addEventListener("click", () => { dom.settingsModal.hidden = true; });
  dom.btnSaveSettings.addEventListener("click", async () => {
    appState.paths = {
      spells_xlsx: dom.setSpellsXlsx.value.trim(),
      workplace_dir: dom.setWorkplaceDir.value.trim(),
      fonts_dir: dom.setFontsDir.value.trim(),
      export_dir: dom.setExportDir.value.trim(),
      game_dir: dom.setGameDir ? dom.setGameDir.value.trim() : (appState.paths.game_dir || ""),
    };
    await persistState(true);
    await loadBootstrap(true);
    dom.settingsModal.hidden = true;
    toast("Đã cập nhật đường dẫn & tải lại dữ liệu.");
  });
  dom.btnExportExcel.addEventListener("click", async () => {
    try {
      await persistState(true);
      const res = await apiPost("/api/export-excel", {});
      toast(`Đã xuất Excel: ${res.path}`);
    } catch (err) {
      toast(`Lỗi xuất Excel: ${err.message}`, "err");
    }
  });

  dom.hiddenFileInput.addEventListener("change", () => {
    const file = dom.hiddenFileInput.files?.[0];
    if (!file || !appState.uploadTarget) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiPost("/api/upload-asset", {
          category: appState.uploadTarget,
          filename: file.name,
          dataUrl: reader.result,
        });
        appState.assets = res.assets;
        populateArtBgDropdowns();
        if (appState.uploadTarget === "art") editSpellField({ customArt: res.url });
        else if (appState.uploadTarget === "bg") editSpellField({ customBg: res.url });
        else if (appState.uploadTarget === "icons" && !dom.iconModal.hidden) renderIconGrid();
        toast(`Đã upload ${res.filename}`);
      } catch (err) {
        toast(`Lỗi upload: ${err.message}`, "err");
      }
    };
    reader.readAsDataURL(file);
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (ev) => {
    const tag = document.activeElement?.tagName;
    if (ev.ctrlKey && ev.key.toLowerCase() === "z") {
      ev.preventDefault();
      performUndo();
    } else if (ev.ctrlKey && ev.key.toLowerCase() === "y") {
      ev.preventDefault();
      performRedo();
    } else if (ev.ctrlKey && ev.key.toLowerCase() === "s") {
      ev.preventDefault();
      persistState(false);
    } else if (ev.ctrlKey && ev.key.toLowerCase() === "g") {
      ev.preventDefault();
      syncToGame(false);
    } else if (ev.key === "Escape") {
      if (!dom.iconModal.hidden || !dom.settingsModal.hidden) {
        dom.iconModal.hidden = true;
        dom.settingsModal.hidden = true;
      } else if (appState.selectedElement) {
        appState.selectedElement = null;
        renderActiveCanvas();
        syncSelectedInspectorHighlight({ scroll: false });
      }
    } else if (
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(ev.key) &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(tag)
    ) {
      if (
        appState.viewMode === "single" &&
        dom.iconModal.hidden &&
        dom.settingsModal.hidden &&
        appState.selectedElement &&
        ELEMENT_PATH_MAP[appState.selectedElement]
      ) {
        ev.preventDefault();
        const paths = ELEMENT_PATH_MAP[appState.selectedElement];
        const sp = getActiveSpell();
        const cfg = mergeCardConfig(appState.globalConfig, sp ? appState.cardOverrides[sp.id] : null);
        const lockX = isCenterLocked(appState.selectedElement, cfg);
        const step = ev.shiftKey ? 10 : 1;
        const dx = lockX ? 0 : (ev.key === "ArrowLeft" ? -step : ev.key === "ArrowRight" ? step : 0);
        const dy = ev.key === "ArrowUp" ? -step : ev.key === "ArrowDown" ? step : 0;
        const curX = Number(getByPath(cfg, paths[0]) ?? Math.round(CARD_W * 0.5));
        const curY = Number(getByPath(cfg, paths[1]) ?? 500);
        if (dx === 0 && dy === 0) return;
        pushGroupedUndo("nudge-" + appState.selectedElement);
        const edits = [];
        if (dx !== 0) edits.push([paths[0], Math.max(0, Math.min(CARD_W, Math.round(curX + dx)))]);
        if (dy !== 0) edits.push([paths[1], Math.max(0, Math.min(CARD_H, Math.round(curY + dy)))]);
        if (edits.length) applyConfigEdits(edits, false);
        return;
      }
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        const list = getFilteredSpells();
        if (!list.length) return;
        ev.preventDefault();
        const idx = list.findIndex((s) => s.id === appState.activeId);
        const next = ev.key === "ArrowDown" ? Math.min(list.length - 1, idx + 1) : Math.max(0, idx - 1);
        appState.activeId = list[next].id;
        refreshSelectionAndRender();
      }
    }
  });

  window.addEventListener("resize", () => {
    if (appState.viewMode === "single") fitCanvasZoom();
  });

  setupCanvasInteraction();
}

function setupCardSet() {
  const current = document.cookie.includes("cardset=enemy") ? "enemy" : "player";
  document.body.classList.toggle("enemy-set", current === "enemy");
  for (const btn of document.querySelectorAll("[data-set]")) {
    btn.classList.toggle("active", btn.dataset.set === current);
    btn.addEventListener("click", async () => {
      if (btn.dataset.set === current) return;
      if (!(await persistState(true))) return;
      document.cookie = `cardset=${btn.dataset.set}; path=/; max-age=31536000`;
      location.reload();
    });
  }
  return current;
}

async function init() {
  cacheDom();
  bindEvents();
  setRightTab(setupCardSet() === "enemy" ? "layout" : "gameplay");
  try {
    await loadBootstrap(false);
  } catch (err) {
    toast(`Không thể khởi tạo dữ liệu: ${err.message}`, "err");
  }
}

init();
