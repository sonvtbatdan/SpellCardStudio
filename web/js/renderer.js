// Canvas 2D Spell Card Renderer (624x1000 canonical narrow space).

import { CARD_H, CARD_W, mergeCardConfig } from "./defaults.js";

const KEYWORD_COLORS = {
  burn: "#ff9248",
  ignited: "#ff9248",
  shield: "#6bb4ff",
  heal: "#5ce08a",
  heals: "#5ce08a",
  stun: "#f472b6",
  stunned: "#f472b6",
  vulnerable: "#fb7185",
  expose: "#f472b6",
  weaken: "#c084fc",
  weakened: "#c084fc",
  power: "#fbbf24",
  might: "#fbbf24",
  durability: "#fbbf24",
  cooldown: "#93c5fd",
  repeatable: "#fde047",
  thorns: "#a3e635",
  ephemeral: "#c4b5fd",
  exhaust: "#fda4af",
  infuse: "#67e8f9",
  charge: "#fde047",
  charges: "#fde047",
  damage: "#fca5a5",
  dodge: "#ffe680",
  evasion: "#ffe680",
  cleanse: "#99ffe6",
  cure: "#99ffe6",
  silence: "#d98cff",
  silenced: "#d98cff",
  repaint: "#ff738c",
  trigger: "#b3e6ff",
  execute: "#ff5959",
  "self-replace": "#f2d980",
  extension: "#f2d980",
  fire: "#ff7849",
  water: "#6bb4ff",
  air: "#5ce0b8",
  wind: "#5ce0b8",
};

const KEYWORD_RE = new RegExp(
  `\\b(${Object.keys(KEYWORD_COLORS)
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|")})\\b`,
  "gi"
);

const INLINE_ICON_CORE = {
  damage: "damage.png",
  shield: "shield.png",
  heal: "heal.png",
  heals: "heal.png",
};

const INLINE_ICON_ALL = {
  ...INLINE_ICON_CORE,
  burn: "burn_ignited.png",
  ignited: "burn_ignited.png",
  expose: "Icon Expose.png",
  stun: "stun_stunned.png",
  stunned: "stun_stunned.png",
  weakened: "weaken_weakened.png",
  weaken: "weaken_weakened.png",
  vulnerable: "vulnerable.png",
  power: "power.png",
  might: "power.png",
  thorns: "thorns.png",
  dodge: "evasion_dodge.png",
  evasion: "evasion_dodge.png",
  cleanse: "cleanse_cure.png",
  cure: "cleanse_cure.png",
  silence: "silence_silenced.png",
  silenced: "silence_silenced.png",
  durability: "Icon Durability.png",
  cooldown: "Icon Cooldown.png",
  repeatable: "repeatable.png",
  charge: "charge.png",
  charges: "charge.png",
  infuse: "Icon Infuse.png",
  repaint: "repaint.png",
  trigger: "Icon Trigger.png",
  execute: "Icon Execute.png",
  "self-replace": "Icon Self-replace.png",
  extension: "Icon Extension.png",
};

const COMBAT_SLOTS = [
  ["slot1", "Combat 1 (Vị trí 1)"],
  ["slot2", "Combat 2 (Vị trí 2)"],
  ["slot3", "Combat 3 (Vị trí 3)"],
];

const COMBAT_STAT_KEYS = ["slot1Stat", "slot2Stat", "slot3Stat"];
const META_SLOT = ["slot4", "Meta (Vị trí 4)"];
const META_STAT_KEY = "slot4Stat";

const CATEGORY_COLORS = {
  Offensive: ["#3a1111", "#681918", "#1d0707"],
  Defensive: ["#0f2238", "#1c4066", "#08121f"],
  Utility: ["#242830", "#3a404c", "#14171c"],
};

const ELEMENT_PALETTES = {
  F: ["#3b150e", "#7a2c16", "#c95b2b"],
  W: ["#0e2438", "#1b4b6e", "#3c88b5"],
  A: ["#162c29", "#285850", "#5aa897"],
  MIX: ["#1d1c2f", "#383154", "#6e5c94"],
};

export class CardRenderer {
  constructor() {
    this.imageCache = new Map();
    this.pendingUrls = new Set();
    this.onImageLoad = null;
  }

  getImage(url) {
    if (!url) return null;
    const entry = this.imageCache.get(url);
    if (entry) {
      return entry.status === "loaded" ? entry.img : null;
    }
    const img = new Image();
    const rec = { status: "loading", img };
    this.imageCache.set(url, rec);
    this.pendingUrls.add(url);
    img.onload = () => {
      rec.status = "loaded";
      this.pendingUrls.delete(url);
      if (this.onImageLoad) this.onImageLoad(url);
    };
    img.onerror = () => {
      rec.status = "error";
      this.pendingUrls.delete(url);
    };
    img.src = url;
    return null;
  }

  async ensureImagesLoaded(urls) {
    const unique = [...new Set(urls.filter(Boolean))];
    await Promise.all(
      unique.map(
        (url) =>
          new Promise((resolve) => {
            const entry = this.imageCache.get(url);
            if (entry && entry.status !== "loading") {
              resolve();
              return;
            }
            const img = entry ? entry.img : new Image();
            if (!entry) {
              this.imageCache.set(url, { status: "loading", img });
            }
            const done = (st) => {
              this.imageCache.get(url).status = st;
              resolve();
            };
            img.addEventListener("load", () => done("loaded"), { once: true });
            img.addEventListener("error", () => done("error"), { once: true });
            if (!entry) img.src = url;
          })
      )
    );
  }

  resolveSpellTubeMode(cfg, spell) {
    const ov = cfg.frames?.tubeModeOverride;
    if (ov && ov !== "auto") return ov;
    if (cfg.frames?.autoTubes === false) return "none";
    const eff = String(spell?.effect || "");
    const hasDur = /\bDurability\s+\d+\b/i.test(eff) || Boolean(spell?.hasDurability);
    const hasChg = /(?:\bCharge\s+\d+\b|\bAt\s+\d+\s+Charges?\b)/i.test(eff) || Boolean(spell?.hasCharge);
    if (hasDur && hasChg) return "both";
    if (hasDur) return "durability";
    if (hasChg) return "charge";
    return spell?.tubeMode || "none";
  }

  resolveFrameAsset(cfg, spell, assets, forExport = false) {
    const rarity = spell.rarity || "Common";
    const rCfg = (cfg.frames && cfg.frames[rarity]) || (cfg.frames && cfg.frames.Common) || {
      family: "wood",
      autoSockets: true,
      fixedSockets: 3,
      customFile: "",
    };

    const allFrames = [
      ...(assets.frames?.wood || []),
      ...(assets.frames?.iron || []),
      ...(assets.frames?.brass || []),
      ...(assets.frames?.unique || []),
      ...(assets.frames?.plain || []),
      ...(assets.frames?.tube || []),
      ...(assets.frames?.uploads || []),
    ];

    if (rCfg.customFile) {
      const custom = allFrames.find(
        (f) => f.id === rCfg.customFile || f.rel === rCfg.customFile || f.name === rCfg.customFile
      );
      if (custom) return custom;
    }

    const fam = rCfg.family || "wood";
    if (fam === "plain") {
      const mapId = {
        Common: "frame_common",
        Rare: "frame_rare",
        Legendary: "frame_legendary",
        Unique: "frame_legendary",
      }[rarity] || "frame_common";
      const found = (assets.frames?.plain || []).find((f) => f.id === mapId);
      if (found) return found;
    }

    const list = assets.frames?.[fam] || assets.frames?.wood || [];
    if (!list.length) return allFrames[0] || null;

    const pLen = Math.max(1, Math.min(5, Number(spell.patternLength || (spell.code || "").length || 3)));
    const targetSockets = rCfg.autoSockets ? pLen : Math.max(1, Math.min(5, Number(rCfg.fixedSockets || 3)));
    if (fam === "wood" || fam === "iron" || fam === "brass" || fam === "unique") {
      const tubeMode = this.resolveSpellTubeMode(cfg, spell);
      if (tubeMode && tubeMode !== "none") {
        const tubeFrame = (assets.frames?.tube || []).find(
          (f) => f.family === fam && f.sockets === targetSockets && f.tubeMode === tubeMode
        );
        if (tubeFrame) return tubeFrame;
      }
    }
    return list.find((f) => f.sockets === targetSockets) || list[0];
  }

  resolveDescBgAsset(cfg, spell, assets, forExport = false) {
    if (cfg.descBg?.useColor) return null;
    const cat = spell.category || "Utility";
    const desired = cfg.descBg?.customFile || cfg.descBg?.[cat] || cfg.descBg?.Utility || "";
    const list = assets.descBgs || [];
    return (
      list.find((d) => d.id === desired || d.rel === desired || d.name === desired) ||
      list.find((d) => d.name.toLowerCase().includes(cat.toLowerCase())) ||
      list[0] ||
      null
    );
  }

  _getInlineIconMap(mode = "core") {
    if (mode === "off" || mode === false) return {};
    if (mode === "all") return INLINE_ICON_ALL;
    return INLINE_ICON_CORE;
  }

  resolveOrbUrl(ch, cfg, assets, forExport = false) {
    const plain = cfg.orbs?.style === "plain";
    const pool = plain && assets.orbs?.plainElements ? assets.orbs.plainElements : null;
    const raw =
      (pool && pool[ch]) ||
      assets.orbs?.elements?.[ch] ||
      (pool && pool.ANY) ||
      assets.orbs?.elements?.ANY ||
      "";
    if (!raw) return "";
    return forExport ? raw.replace(/\?.*$/, "") : raw;
  }

  resolveIconUrl(iconIdOrRel, assets, forExport = false, iconTheme = "v2") {
    if (!iconIdOrRel) return "";
    if (iconIdOrRel.startsWith("/api/")) {
      return forExport ? iconIdOrRel.replace(/\?.*$/, "") : iconIdOrRel;
    }
    const icons = assets.icons || [];
    if (iconIdOrRel.startsWith("uploads/")) {
      const up = icons.find((ic) => ic.id === iconIdOrRel || ic.rel === iconIdOrRel);
      if (up) return forExport ? up.exportUrl || up.url : up.url;
    }
    const fname = iconIdOrRel.split("/").pop().toLowerCase();
    if (iconTheme) {
      const themed = icons.find(
        (ic) => ic.group === iconTheme && (ic.filename || ic.rel.split("/").pop()).toLowerCase() === fname
      );
      if (themed) return forExport ? themed.exportUrl || themed.url : themed.url;
    }
    const exact = icons.find(
      (ic) => ic.id === iconIdOrRel || ic.rel === iconIdOrRel || ic.name === iconIdOrRel
    );
    if (exact) return forExport ? exact.exportUrl || exact.url : exact.url;
    const anyFile = icons.find((ic) => (ic.filename || ic.rel.split("/").pop()).toLowerCase() === fname);
    if (anyFile) return forExport ? anyFile.exportUrl || anyFile.url : anyFile.url;
    return "";
  }

  resolveNumberSet(setId, assets) {
    if (!setId || setId === "font") return null;
    const sets = assets?.numberSets || [];
    return sets.find((ns) => ns.id === setId) || null;
  }

  resolveDigitUrl(ch, numberSet, forExport = false) {
    const rec = numberSet?.glyphs?.[ch];
    if (!rec) return "";
    return forExport ? rec.exportUrl || rec.url : rec.url || rec.exportUrl;
  }

  resolveCardTitleSet(setId, assets) {
    if (!setId || setId === "font") return null;
    const sets = assets?.cardTitleSets || [];
    return sets.find((ts) => ts.id === setId) || null;
  }

  resolveLetterSet(setId, assets) {
    if (!setId || setId === "font") return null;
    const sets = assets?.letterSets || [];
    return sets.find((ls) => ls.id === setId) || null;
  }

  resolveTitlePlateUrl(spell, setId, assets, forExport = false) {
    const tSet = this.resolveCardTitleSet(setId, assets);
    if (!tSet || !spell?.id) return "";
    const rec = tSet.titles?.[spell.id];
    if (!rec) return "";
    const curUpper = String(spell.name || "").trim().toUpperCase();
    if (rec.upper && curUpper && rec.upper !== curUpper) return "";
    return forExport ? rec.exportUrl || rec.url : rec.url || rec.exportUrl;
  }

  resolveLetterUrl(ch, letterSet, forExport = false) {
    const rec = letterSet?.glyphs?.[ch];
    if (!rec) return "";
    return forExport ? rec.exportUrl || rec.url : rec.url || rec.exportUrl;
  }

  resolveOrderedStatEntries(spell, cfg) {
    const activeCombat = [];
    for (const rawKey of COMBAT_STAT_KEYS) {
      const spStat = spell?.[rawKey] || {};
      const valueStr = spStat.value !== undefined && spStat.value !== null ? String(spStat.value).trim() : "";
      if (valueStr || spStat.icon) {
        activeCombat.push({ spStat, valueStr });
      }
    }

    const out = [];
    const combatLimit = Math.min(activeCombat.length, COMBAT_SLOTS.length);
    for (let i = 0; i < combatLimit; i++) {
      const [slot, label] = COMBAT_SLOTS[i];
      const sCfg = cfg.stats?.[slot];
      const { spStat, valueStr } = activeCombat[i];
      const iconId = sCfg?.customIcon || spStat.icon || "";
      out.push({ group: "combat", slot, label, sCfg, spStat, valueStr, iconId });
    }

    const metaStat = spell?.[META_STAT_KEY] || {};
    const metaValueStr = metaStat.value !== undefined && metaStat.value !== null ? String(metaStat.value).trim() : "";
    if (metaValueStr || metaStat.icon) {
      const [slot, label] = META_SLOT;
      const sCfg = cfg.stats?.[slot];
      const iconId = sCfg?.customIcon || metaStat.icon || "";
      out.push({ group: "meta", slot, label, sCfg, spStat: metaStat, valueStr: metaValueStr, iconId });
    }

    return out;
  }

  resolveArtAndBgUrls(spell, assets, forExport = false, cfg = null) {
    const useV3 = (cfg?.art?.artSet ?? "v3") === "v3";
    let artUrl = spell.customArt || (useV3 && spell.matchedArtV3) || spell.matchedArt || "";
    let bgUrl = spell.customBg || spell.matchedBg || "";

    if (artUrl && !artUrl.startsWith("/api/")) {
      const f = (assets.spellArts || []).find((a) => a.id === artUrl || a.name === artUrl);
      artUrl = f ? (forExport ? f.exportUrl : f.url) : "";
    } else if (artUrl && forExport) {
      artUrl = artUrl.replace(/&?max=\d+/g, "");
    }

    if (bgUrl && !bgUrl.startsWith("/api/")) {
      const f = (assets.spellBgs || []).find((a) => a.id === bgUrl || a.name === bgUrl);
      bgUrl = f ? (forExport ? f.exportUrl : f.url) : "";
    } else if (bgUrl && forExport) {
      bgUrl = bgUrl.replace(/\?.*$/, "");
    }
    return { artUrl, bgUrl };
  }

  collectRequiredUrls(spell, cfg, assets, forExport = false) {
    const urls = [];
    const frame = this.resolveFrameAsset(cfg, spell, assets, forExport);
    if (frame) urls.push(forExport ? frame.exportUrl : frame.url);

    const descBg = this.resolveDescBgAsset(cfg, spell, assets, forExport);
    if (descBg) urls.push(forExport ? descBg.exportUrl : descBg.url);

    const { artUrl, bgUrl } = this.resolveArtAndBgUrls(spell, assets, forExport, cfg);
    if (artUrl) urls.push(artUrl);
    if (bgUrl) urls.push(bgUrl);

    const code = (spell.code || "").toUpperCase();
    for (const ch of code) {
      const oUrl = this.resolveOrbUrl(ch, cfg, assets, forExport);
      if (oUrl) urls.push(oUrl);
    }

    const iconTheme = cfg.stats?.iconTheme || "only_text";
    const isOnlyText = iconTheme === "only_text";
    const catIconMap = {
      Offensive: "card_icons/v2/Icon Category Offensive.png",
      Defensive: "card_icons/v2/Icon Category Defensive.png",
      Utility: "card_icons/v2/Icon Category Utility.png",
    };
    if (!isOnlyText && cfg.categoryBadge?.visible) {
      urls.push(this.resolveIconUrl(catIconMap[spell.category] || catIconMap.Utility, assets, forExport, iconTheme));
    }

    if (cfg.name?.visible !== false) {
      const lSetId = cfg.name?.letterSet;
      const upgradeLv = Math.max(0, Math.min(2, Number(spell.previewLevel || 0)));
      if (upgradeLv > 0) {
        const plusSet = this.resolveNumberSet(cfg.stats?.numberSet || "wood_white", assets) || this.resolveNumberSet("wood_white", assets);
        if (plusSet) {
          const pUrl = this.resolveDigitUrl("+", plusSet, forExport);
          if (pUrl) urls.push(pUrl);
        }
      }
      if (lSetId && lSetId !== "font") {
        const titleUrl = this.resolveTitlePlateUrl(spell, lSetId, assets, forExport);
        if (titleUrl) {
          urls.push(titleUrl);
        } else {
          const letterSet = this.resolveLetterSet(lSetId, assets);
          if (letterSet) {
            for (const ch of String(spell.name || "").trim().toUpperCase()) {
              if (ch === " ") continue;
              const lUrl = this.resolveLetterUrl(ch, letterSet, forExport);
              if (lUrl) urls.push(lUrl);
            }
          }
        }
      }
    }

    if (cfg.description?.visible !== false && !isOnlyText) {
      const dCfg = cfg.description || {};
      const inlineMap = this._getInlineIconMap(dCfg.inlineIcons ?? "core");
      const rawDesc = dCfg.stripStatSentences && spell.cleanEffect != null ? spell.cleanEffect : spell.effect || "";
      if (rawDesc && Object.keys(inlineMap).length) {
        let m;
        KEYWORD_RE.lastIndex = 0;
        while ((m = KEYWORD_RE.exec(rawDesc)) !== null) {
          const fn = inlineMap[m[0].toLowerCase()];
          if (fn) urls.push(this.resolveIconUrl(fn, assets, forExport, iconTheme));
        }
      }
      const inlineNumMode = dCfg.inlineNumbers || "off";
      if (rawDesc && inlineNumMode !== "off") {
        const setId = inlineNumMode === "inherit" ? (cfg.stats?.numberSet || "font") : inlineNumMode;
        const descNumSet = this.resolveNumberSet(setId, assets);
        if (descNumSet) {
          for (const ch of rawDesc) {
            if (/[0-9]/.test(ch)) {
              const dUrl = this.resolveDigitUrl(ch, descNumSet, forExport);
              if (dUrl) urls.push(dUrl);
            }
          }
        }
      }
    }

    if (!isOnlyText) {
      for (const { sCfg, valueStr, iconId } of this.resolveOrderedStatEntries(spell, cfg)) {
        if (!sCfg || sCfg.visible === false) continue;
        if (iconId) {
          urls.push(this.resolveIconUrl(iconId, assets, forExport, iconTheme));
        }
        if (valueStr) {
          const setId = sCfg.numberSet || cfg.stats?.numberSet || "font";
          const numSet = this.resolveNumberSet(setId, assets);
          if (numSet) {
            for (const ch of valueStr) {
              const dUrl = this.resolveDigitUrl(ch, numSet, forExport);
              if (dUrl) urls.push(dUrl);
            }
          }
        }
      }
      if (Array.isArray(spell.extraStats)) {
        const exNumSet = this.resolveNumberSet(cfg.stats?.numberSet || "font", assets);
        for (const ex of spell.extraStats) {
          if (ex.icon) urls.push(this.resolveIconUrl(ex.icon, assets, forExport, iconTheme));
          if (exNumSet && ex.value) {
            for (const ch of String(ex.value)) {
              const dUrl = this.resolveDigitUrl(ch, exNumSet, forExport);
              if (dUrl) urls.push(dUrl);
            }
          }
        }
      }
    }
    return urls.filter(Boolean);
  }

  async renderForExport(spell, globalConfig, cardOverride, assets, scale = 2) {
    const cfg = mergeCardConfig(globalConfig, cardOverride);
    const urls = this.collectRequiredUrls(spell, cfg, assets, true);
    await this.ensureImagesLoaded(urls);

    const canvas = document.createElement("canvas");
    canvas.width = CARD_W * scale;
    canvas.height = CARD_H * scale;
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    this.render(ctx, spell, globalConfig, cardOverride, assets, {
      forExport: true,
      showGuides: false,
      selectedElement: null,
    });
    return canvas;
  }

  render(ctx, spell, globalConfig, cardOverride, assets, options = {}) {
    const { forExport = false, showGuides = false, showCenterGuide = false, selectedElement = null } = options;
    const cfg = mergeCardConfig(globalConfig, cardOverride);
    const hitRects = {};

    ctx.clearRect(0, 0, CARD_W, CARD_H);
    ctx.save();

    const frame = this.resolveFrameAsset(cfg, spell, assets, forExport);
    const meta = frame?.meta || {
      hasDivider: true,
      artWindow: { x0: 0.075, y0: 0.1, x1: 0.925, y1: 0.665 },
      descWindow: { x0: 0.075, y0: 0.685, x1: 0.925, y1: 0.932 },
    };

    const frameScale = Number(cfg.frames?.scale || 1.0);
    const fw = CARD_W * frameScale;
    const fh = CARD_H * frameScale;
    const fx = (CARD_W - fw) * 0.5;
    const fy = (CARD_H - fh) * 0.5;
    const frameShiftX = meta.artWindow ? ((meta.artWindow.x0 + meta.artWindow.x1) * 0.5 - 0.5) * fw : 0;

    const toCardRect = (win, pad = 4) => ({
      x: fx + win.x0 * fw - pad,
      y: fy + win.y0 * fh - pad,
      w: (win.x1 - win.x0) * fw + pad * 2,
      h: (win.y1 - win.y0) * fh + pad * 2,
    });

    const artWin = toCardRect(meta.artWindow, 8);
    const descWin = toCardRect(meta.descWindow, Number(cfg.descBg?.clipPadding ?? 6));
    const fullInner = {
      x: fx + 0.055 * fw,
      y: fy + 0.04 * fh,
      w: 0.89 * fw,
      h: 0.92 * fh,
    };

    // 1. ART WINDOW BACKGROUND
    const { artUrl, bgUrl } = this.resolveArtAndBgUrls(spell, assets, forExport, cfg);
    const bgImg = bgUrl ? this.getImage(bgUrl) : null;
    const artClip = meta.hasDivider ? artWin : fullInner;

    ctx.save();
    this._roundedRectPath(ctx, artClip.x, artClip.y, artClip.w, artClip.h, 12);
    ctx.clip();

    if (bgImg) {
      const zoom = Number(cfg.art?.bgZoom || 1.0);
      const bx = Number(cfg.art?.bgOffsetX || 0);
      const by = Number(cfg.art?.bgOffsetY || 0);
      const bright = Number(cfg.art?.bgBrightness ?? 0.95);
      ctx.filter = `brightness(${bright})`;
      this._drawImageCover(ctx, bgImg, artClip.x + bx, artClip.y + by, artClip.w, artClip.h, zoom);
      ctx.filter = "none";
    } else if (cfg.art?.showFallbackBg !== false) {
      this._drawFallbackArtBg(ctx, artClip, spell);
    }

    // 2. MAIN SPELL ART (inside art window)
    const artImg = artUrl ? this.getImage(artUrl) : null;
    if (artImg) {
      const ax = Number(cfg.art?.x ?? CARD_W * 0.5) + frameShiftX;
      const ay = Number(cfg.art?.y ?? 424);
      const aScale = Number(cfg.art?.scale ?? 0.85);
      const aRot = (Number(cfg.art?.rotation || 0) * Math.PI) / 180;
      const baseMax = Math.min(artClip.w, artClip.h) * 0.88;
      const ratio = Math.min(baseMax / artImg.width, baseMax / artImg.height) * aScale;
      const dw = artImg.width * ratio;
      const dh = artImg.height * ratio;

      ctx.save();
      ctx.translate(ax, ay);
      if (aRot) ctx.rotate(aRot);
      ctx.shadowColor = "rgba(0,0,0,0.62)";
      ctx.shadowBlur = Number(cfg.art?.shadow ?? 18);
      ctx.shadowOffsetY = 8;
      ctx.drawImage(artImg, -dw * 0.5, -dh * 0.5, dw, dh);
      ctx.restore();
      hitRects.art = { x: ax - dw * 0.5, y: ay - dh * 0.5, w: dw, h: dh, label: "Spell Art" };
    } else {
      this._drawFallbackEmblem(ctx, artClip, spell, cfg, frameShiftX);
      hitRects.art = {
        x: Number(cfg.art?.x ?? CARD_W * 0.5) + frameShiftX - 120,
        y: Number(cfg.art?.y ?? 424) - 120,
        w: 240,
        h: 240,
        label: "Spell Art",
      };
    }
    ctx.restore();

    // 3. DESCRIPTION BACKGROUND (lower window)
    const descBgAsset = this.resolveDescBgAsset(cfg, spell, assets, forExport);
    const descBgImg = descBgAsset ? this.getImage(forExport ? descBgAsset.exportUrl : descBgAsset.url) : null;
    if (meta.hasDivider || cfg.descBg?.useColor || descBgImg) {
      ctx.save();
      this._roundedRectPath(ctx, descWin.x, descWin.y, descWin.w, descWin.h, 14);
      ctx.clip();
      ctx.globalAlpha = Number(cfg.descBg?.opacity ?? 1.0);
      if (cfg.descBg?.useColor) {
        ctx.fillStyle = cfg.descBg.color || "#1a2636";
        ctx.fillRect(descWin.x, descWin.y, descWin.w, descWin.h);
      } else if (descBgImg) {
        ctx.filter = `brightness(${Number(cfg.descBg?.brightness ?? 0.92)})`;
        this._drawImageCover(ctx, descBgImg, descWin.x, descWin.y, descWin.w, descWin.h, 1.02);
        ctx.filter = "none";
      } else {
        const pal = CATEGORY_COLORS[spell.category] || CATEGORY_COLORS.Utility;
        const g = ctx.createLinearGradient(descWin.x, descWin.y, descWin.x, descWin.y + descWin.h);
        g.addColorStop(0, pal[1]);
        g.addColorStop(1, pal[2]);
        ctx.fillStyle = g;
        ctx.fillRect(descWin.x, descWin.y, descWin.w, descWin.h);
      }
      const vig = Number(cfg.descBg?.vignette ?? 0.35);
      if (vig > 0) {
        const rg = ctx.createRadialGradient(
          descWin.x + descWin.w * 0.5,
          descWin.y + descWin.h * 0.5,
          descWin.w * 0.15,
          descWin.x + descWin.w * 0.5,
          descWin.y + descWin.h * 0.5,
          descWin.w * 0.65
        );
        rg.addColorStop(0, "rgba(0,0,0,0)");
        rg.addColorStop(1, `rgba(0,0,0,${vig})`);
        ctx.fillStyle = rg;
        ctx.fillRect(descWin.x, descWin.y, descWin.w, descWin.h);
      }
      ctx.restore();
    }

    // 4. FRAME OVERLAY
    const frameImg = frame ? this.getImage(forExport ? frame.exportUrl : frame.url) : null;
    if (frameImg) {
      ctx.save();
      if (!forExport && Number(cfg.frames?.shadow || 0) > 0) {
        ctx.shadowColor = "rgba(0,0,0,0.55)";
        ctx.shadowBlur = Number(cfg.frames.shadow);
        ctx.shadowOffsetY = 6;
      }
      ctx.drawImage(frameImg, fx, fy, fw, fh);
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = "#8a6744";
      ctx.lineWidth = 20;
      this._roundedRectPath(ctx, fx + 12, fy + 12, fw - 24, fh - 24, 24);
      ctx.stroke();
      ctx.restore();
    }

    const iconTheme = cfg.stats?.iconTheme || "only_text";
    const isOnlyText = iconTheme === "only_text";

    // 5. ELEMENT ORBS
    if (cfg.orbs?.visible !== false) {
      const code = (spell.code || "").toUpperCase();
      const chars = code ? code.split("") : this._fallbackCode(spell);
      const orbSize = Number(cfg.orbs?.size ?? 68);
      const gap = Number(cfg.orbs?.gap ?? 6);
      const totalW = chars.length * orbSize + Math.max(0, chars.length - 1) * gap;
      const cx = Number(cfg.orbs?.x ?? CARD_W * 0.5) + frameShiftX;
      const cy = Number(cfg.orbs?.y ?? 89);
      let ox = cx - totalW * 0.5;

      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.65)";
      ctx.shadowBlur = Number(cfg.orbs?.shadow ?? 8);
      ctx.shadowOffsetY = 3;
      for (const ch of chars) {
        const oUrl = this.resolveOrbUrl(ch, cfg, assets, forExport);
        const oImg = oUrl ? this.getImage(oUrl) : null;
        if (oImg) {
          ctx.drawImage(oImg, ox, cy - orbSize * 0.5, orbSize, orbSize);
        } else {
          ctx.beginPath();
          ctx.arc(ox + orbSize * 0.5, cy, orbSize * 0.45, 0, Math.PI * 2);
          ctx.fillStyle = ch === "F" ? "#c23b22" : ch === "W" ? "#2474b5" : "#2e8b7d";
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = "#e6d3a7";
          ctx.stroke();
        }
        ox += orbSize + gap;
      }
      ctx.restore();

      hitRects.orbs = {
        x: cx - Math.max(80, totalW) * 0.5,
        y: cy - orbSize * 0.5,
        w: Math.max(80, totalW),
        h: orbSize,
        label: "Element Orbs",
      };
    }

    // 6. OPTIONAL CATEGORY BADGE
    if (!isOnlyText && cfg.categoryBadge?.visible) {
      const catIconMap = {
        Offensive: "card_icons/v2/Icon Category Offensive.png",
        Defensive: "card_icons/v2/Icon Category Defensive.png",
        Utility: "card_icons/v2/Icon Category Utility.png",
      };
      const cUrl = this.resolveIconUrl(catIconMap[spell.category] || catIconMap.Utility, assets, forExport, iconTheme);
      const cImg = this.getImage(cUrl);
      const bx = Number(cfg.categoryBadge.x ?? 88) + frameShiftX;
      const by = Number(cfg.categoryBadge.y ?? 150);
      const bSize = Number(cfg.categoryBadge.size ?? 62);
      if (cImg) {
        ctx.save();
        ctx.shadowColor = "rgba(0,0,0,0.65)";
        ctx.shadowBlur = Number(cfg.categoryBadge.shadow ?? 8);
        this._drawAspectContain(ctx, cImg, bx - bSize * 0.5, by - bSize * 0.5, bSize, bSize);
        ctx.restore();
      }
      hitRects.categoryBadge = { x: bx - bSize * 0.5, y: by - bSize * 0.5, w: bSize, h: bSize, label: "Category Badge" };
    }

    // 7. NAME PLAQUE & CARD NAME
    if (cfg.name?.visible !== false) {
      const nCfg = cfg.name;
      const isNameCentered = Boolean(nCfg.center);
      const nx = (isNameCentered ? CARD_W * 0.5 : Number(nCfg.x ?? CARD_W * 0.5)) + frameShiftX;
      const ny = Number(nCfg.y ?? 745);
      const effectiveAlign = isNameCentered ? "center" : (nCfg.align || "center");

      if (nCfg.plaqueStyle && nCfg.plaqueStyle !== "none") {
        this._drawNamePlaque(ctx, nx, Number(nCfg.plaqueY ?? ny), nCfg);
      }

      const rawName = String(spell.name || "Unnamed Spell");
      const upgradeLv = Math.max(0, Math.min(2, Number(spell.previewLevel || 0)));
      const text = (nCfg.uppercase ? rawName.toUpperCase() : rawName) + (upgradeLv > 0 ? "+".repeat(upgradeLv) : "");
      const maxW = Number(nCfg.maxWidth ?? 516);
      const fam = nCfg.fontFamily || "SFUFuturaExtraBold";
      let fs = Number(nCfg.fontSize ?? 36);
      const minFs = Number(nCfg.minFontSize ?? 18);
      const letterSetId = nCfg.letterSet || "font";

      const plusSet = upgradeLv > 0 ? (this.resolveNumberSet(cfg.stats?.numberSet || "wood_white", assets) || this.resolveNumberSet("wood_white", assets)) : null;
      const plusUrl = plusSet ? this.resolveDigitUrl("+", plusSet, forExport) : "";
      const plusImg = plusUrl ? this.getImage(plusUrl) : null;
      const drawUpgradePluses = (startX, centerY, pW, pH, pGap) => {
        if (!upgradeLv) return;
        let px = startX;
        for (let i = 0; i < upgradeLv; i++) {
          ctx.save();
          ctx.shadowColor = "rgba(0,0,0,0.78)";
          ctx.shadowBlur = Number(nCfg.shadowBlur ?? 6);
          ctx.shadowOffsetY = 2;
          if (plusImg) {
            // Subtle warm golden glow matching Godot's _TitleBar plus_tint
            ctx.filter = "sepia(0.55) saturate(2.2) brightness(1.08)";
            ctx.drawImage(plusImg, px, centerY - pH * 0.5, pW, pH);
            ctx.filter = "none";
          } else {
            ctx.font = `800 ${Math.round(pH)}px "${fam}", "Segoe UI", sans-serif`;
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.lineWidth = 4;
            ctx.strokeStyle = "#14100d";
            ctx.strokeText("+", px, centerY);
            ctx.fillStyle = "#FFE685";
            ctx.fillText("+", px, centerY);
          }
          ctx.restore();
          px += pW + pGap;
        }
      };

      let renderedAsPlate = false;
      if (letterSetId && letterSetId !== "font") {
        const titleUrl = this.resolveTitlePlateUrl(spell, letterSetId, assets, forExport);
        const titleImg = titleUrl ? this.getImage(titleUrl) : null;
        if (titleImg) {
          let dh = fs * 1.12;
          let dw = dh * (titleImg.width / Math.max(1, titleImg.height));
          let plusH = dh * 0.76;
          let plusW = plusImg ? plusH * (plusImg.width / Math.max(1, plusImg.height)) : plusH * 0.62;
          let plusGap = 3;
          let plusTotalW = upgradeLv > 0 ? upgradeLv * plusW + upgradeLv * plusGap : 0;
          let totalW = dw + plusTotalW;
          if (nCfg.autoShrink !== false && totalW > maxW && totalW > 0) {
            const shrink = maxW / totalW;
            dw *= shrink;
            dh = Math.max(10, dh * shrink);
            plusW *= shrink;
            plusH *= shrink;
            plusGap *= shrink;
            plusTotalW *= shrink;
            totalW = maxW;
          }
          const drawX = effectiveAlign === "left" ? nx : effectiveAlign === "right" ? nx - totalW : nx - totalW * 0.5;
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.shadowColor = "rgba(0,0,0,0.72)";
          ctx.shadowBlur = Number(nCfg.shadowBlur ?? 6);
          ctx.shadowOffsetY = 2;
          ctx.drawImage(titleImg, drawX, ny - dh * 0.5, dw, dh);
          ctx.restore();
          if (upgradeLv > 0) {
            drawUpgradePluses(drawX + dw + plusGap, ny, plusW, plusH, plusGap);
          }

          const hw = Math.min(maxW, Math.max(120, totalW + 24));
          const rx = effectiveAlign === "left" ? nx : effectiveAlign === "right" ? nx - hw : nx - hw * 0.5;
          hitRects.name = { x: rx, y: ny - Math.max(dh, fs) * 0.72, w: hw, h: Math.max(dh, fs) * 1.44, label: "Card Name" };
          renderedAsPlate = true;
        } else if (!titleUrl) {
          const letterSet = this.resolveLetterSet(letterSetId, assets);
          if (letterSet) {
            const upperText = rawName.trim().toUpperCase();
            const letterGap = Number(nCfg.letterGap ?? -2);
            let targetH = fs * 1.12;
            const minH = minFs * 1.12;
            let measured = this._measureSpriteTitle(ctx, upperText, targetH, letterSet, letterGap, `700 ${fs}px "${fam}", "Segoe UI", sans-serif`, forExport);
            let plusH = targetH * 0.76;
            let plusW = plusImg ? plusH * (plusImg.width / Math.max(1, plusImg.height)) : plusH * 0.62;
            let plusGap = 3;
            let plusTotalW = upgradeLv > 0 ? upgradeLv * plusW + upgradeLv * plusGap : 0;
            if (nCfg.autoShrink !== false && measured.width + plusTotalW > maxW && measured.width + plusTotalW > 0) {
              const shrinkRatio = maxW / (measured.width + plusTotalW);
              targetH = Math.max(minH, targetH * shrinkRatio);
              plusH = targetH * 0.76;
              plusW = plusImg ? plusH * (plusImg.width / Math.max(1, plusImg.height)) : plusH * 0.62;
              plusGap *= shrinkRatio;
              plusTotalW = upgradeLv > 0 ? upgradeLv * plusW + upgradeLv * plusGap : 0;
              measured = this._measureSpriteTitle(ctx, upperText, targetH, letterSet, letterGap, `700 ${Math.round(targetH / 1.12)}px "${fam}", "Segoe UI", sans-serif`, forExport);
            }
            const totalW = measured.width + plusTotalW;
            const drawX = effectiveAlign === "left" ? nx : effectiveAlign === "right" ? nx - totalW : nx - totalW * 0.5;
            ctx.save();
            ctx.shadowColor = "rgba(0,0,0,0.72)";
            ctx.shadowBlur = Number(nCfg.shadowBlur ?? 6);
            ctx.shadowOffsetY = 2;
            this._drawSpriteTitle(ctx, measured, drawX, ny, {
              strokeWidth: Number(nCfg.strokeWidth ?? 4),
              strokeColor: nCfg.strokeColor || "#14100d",
              fillStyle: nCfg.color || "#FFFFFF",
              textY: ny,
            });
            ctx.restore();
            if (upgradeLv > 0) {
              drawUpgradePluses(drawX + measured.width + plusGap, ny, plusW, plusH, plusGap);
            }
            const hw = Math.min(maxW, Math.max(120, totalW + 24));
            const rx = effectiveAlign === "left" ? nx : effectiveAlign === "right" ? nx - hw : nx - hw * 0.5;
            hitRects.name = { x: rx, y: ny - Math.max(targetH, fs) * 0.72, w: hw, h: Math.max(targetH, fs) * 1.44, label: "Card Name" };
            renderedAsPlate = true;
          }
        }
      }

      if (!renderedAsPlate) {
        ctx.save();
        ctx.textBaseline = "middle";
        ctx.textAlign = effectiveAlign;

        const measureTextTracked = (fontPx) => {
          ctx.font = `700 ${fontPx}px "${fam}", "Segoe UI", sans-serif`;
          const ls = Number(nCfg.letterSpacing || 0);
          if (!ls) return ctx.measureText(text).width;
          let w = 0;
          for (const ch of text) w += ctx.measureText(ch).width + ls;
          return Math.max(0, w - ls);
        };

        if (nCfg.autoShrink !== false) {
          while (fs > minFs && measureTextTracked(fs) > maxW) {
            fs -= 1;
          }
        }
        const tw = measureTextTracked(fs);

        ctx.font = `700 ${fs}px "${fam}", "Segoe UI", sans-serif`;
        ctx.shadowColor = "rgba(0,0,0,0.72)";
        ctx.shadowBlur = Number(nCfg.shadowBlur ?? 6);
        ctx.shadowOffsetY = 2;

        this._drawTrackedText(
          ctx,
          text,
          nx,
          ny,
          Number(nCfg.letterSpacing || 0),
          effectiveAlign,
          nCfg.color || "#FFFFFF",
          Number(nCfg.strokeWidth ?? 4),
          nCfg.strokeColor || "#14100d"
        );
        ctx.restore();

        const hw = Math.min(maxW, Math.max(160, tw + 28));
        const rx = effectiveAlign === "left" ? nx : effectiveAlign === "right" ? nx - hw : nx - hw * 0.5;
        hitRects.name = { x: rx, y: ny - fs * 0.75, w: hw, h: fs * 1.5, label: "Card Name" };
      }
    }

    // 8. DESCRIPTION TEXT
    if (cfg.description?.visible !== false) {
      const dCfg = cfg.description;
      const isDescCentered = Boolean(dCfg.center);
      let dx = (isDescCentered ? CARD_W * 0.5 : Number(dCfg.x ?? CARD_W * 0.5)) + frameShiftX;
      let dy = Number(dCfg.y ?? 878);
      let dw = Number(dCfg.width ?? 512);
      let dh = Number(dCfg.height ?? 158);

      if (
        isOnlyText &&
        meta.hasDivider &&
        (dy === 842 || dy === 808) &&
        dw <= 420 &&
        dh <= 120
      ) {
        dx = isDescCentered ? CARD_W * 0.5 + frameShiftX : descWin.x + descWin.w * 0.5;
        dy = Math.round(descWin.y + descWin.h * 0.5);
        dw = Math.round(Math.min(descWin.w - 44, 520));
        dh = Math.round(Math.max(120, descWin.h - 24));
      }

      const effectiveDCfg = {
        ...(isDescCentered ? { ...dCfg, align: "center" } : dCfg),
        ...(isOnlyText ? { inlineIcons: "off", inlineNumbers: "off", tintNumbersLikeOld: true } : {}),
      };

      if (Number(dCfg.boxBgOpacity || 0) > 0) {
        ctx.save();
        ctx.fillStyle = `rgba(18, 12, 10, ${Number(dCfg.boxBgOpacity)})`;
        this._roundedRectPath(ctx, dx - dw * 0.5 - 12, dy - dh * 0.5 - 8, dw + 24, dh + 16, 10);
        ctx.fill();
        ctx.restore();
      }

      const rawDesc = isOnlyText
        ? spell.effect || spell.cleanEffect || ""
        : dCfg.stripStatSentences && spell.cleanEffect != null
        ? spell.cleanEffect
        : spell.effect || "";
      const descText = dCfg.uppercase ? rawDesc.toUpperCase() : rawDesc;
      this._drawDescriptionBlock(ctx, descText, dx, dy, dw, dh, effectiveDCfg, assets, iconTheme, forExport, cfg.stats);
      hitRects.description = { x: dx - dw * 0.5, y: dy - dh * 0.5, w: dw, h: dh, label: "Description" };
    }

    // 9. STAT BADGES (2 separate groups: Combat compacted in slot1..slot3, Meta fixed at slot4, plus extraStats)
    if (!isOnlyText) {
      for (const { slot, label, sCfg, valueStr, iconId } of this.resolveOrderedStatEntries(spell, cfg)) {
        if (!sCfg || sCfg.visible === false) continue;
        if (!valueStr && !iconId) continue;

        const shiftedCfg = { ...sCfg, x: Number(sCfg.x ?? 95) + frameShiftX };
        const rect = this._drawStatBadge(ctx, shiftedCfg, cfg.stats, valueStr, iconId, assets, forExport, iconTheme);
        if (rect) {
          hitRects[`stats.${slot}`] = { ...rect, label };
        }
      }

      if (Array.isArray(spell.extraStats)) {
        for (const ex of spell.extraStats) {
          if (!ex.value && !ex.icon) continue;
          const sCfg = {
            x: Number(ex.x ?? 325) + frameShiftX,
            y: Number(ex.y ?? 892),
            iconSize: Number(ex.iconSize ?? 46),
            fontSize: Number(ex.fontSize ?? 38),
            gap: Number(ex.gap ?? 8),
            layout: "icon-left",
          };
          this._drawStatBadge(ctx, sCfg, cfg.stats, String(ex.value || ""), ex.icon || "", assets, forExport, iconTheme);
        }
      }
    }

    // 10. GUIDES & SELECTION OVERLAY (editor only)
    if (showGuides && !forExport) {
      ctx.save();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.25)";
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(CARD_W * 0.5, 0);
      ctx.lineTo(CARD_W * 0.5, CARD_H);
      ctx.moveTo(0, CARD_H * 0.5);
      ctx.lineTo(CARD_W, CARD_H * 0.5);
      ctx.stroke();
      ctx.strokeRect(artWin.x, artWin.y, artWin.w, artWin.h);
      ctx.strokeStyle = "rgba(245, 158, 11, 0.28)";
      ctx.strokeRect(descWin.x, descWin.y, descWin.w, descWin.h);
      ctx.restore();
    }

    if (showCenterGuide && !forExport) {
      const centerLineX = CARD_W * 0.5 + frameShiftX;
      ctx.save();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.65)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(centerLineX, 0);
      ctx.lineTo(centerLineX, CARD_H);
      ctx.stroke();
      ctx.restore();
    }

    if (selectedElement && hitRects[selectedElement] && !forExport) {
      const r = hitRects[selectedElement];
      ctx.save();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      this._roundedRectPath(ctx, r.x - 4, r.y - 4, r.w + 8, r.h + 8, 8);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
      const labelW = Math.max(82, r.label.length * 7.8 + 14);
      this._roundedRectPath(ctx, r.x - 4, Math.max(4, r.y - 26), labelW, 20, 5);
      ctx.fill();
      ctx.fillStyle = "#7dd3fc";
      ctx.font = '600 11px "Inter", "Segoe UI", sans-serif';
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(r.label, r.x + 3, Math.max(14, r.y - 16));
      ctx.restore();
    }

    ctx.restore();
    return hitRects;
  }

  _fallbackCode(spell) {
    const out = [];
    for (let i = 0; i < (spell.fire || 0); i++) out.push("F");
    for (let i = 0; i < (spell.water || 0); i++) out.push("W");
    for (let i = 0; i < (spell.air || 0); i++) out.push("A");
    return out.length ? out : ["A"];
  }

  _drawFallbackArtBg(ctx, rect, spell) {
    const code = (spell.code || "").toUpperCase();
    let pal = ELEMENT_PALETTES.MIX;
    if (code && [...code].every((c) => c === code[0])) {
      pal = ELEMENT_PALETTES[code[0]] || ELEMENT_PALETTES.MIX;
    } else if (spell.fire > spell.water && spell.fire > spell.air) {
      pal = ELEMENT_PALETTES.F;
    } else if (spell.water > spell.fire && spell.water > spell.air) {
      pal = ELEMENT_PALETTES.W;
    } else if (spell.air > spell.fire && spell.air > spell.water) {
      pal = ELEMENT_PALETTES.A;
    }

    const grad = ctx.createRadialGradient(
      rect.x + rect.w * 0.5,
      rect.y + rect.h * 0.44,
      rect.w * 0.08,
      rect.x + rect.w * 0.5,
      rect.y + rect.h * 0.5,
      rect.w * 0.78
    );
    grad.addColorStop(0, pal[2]);
    grad.addColorStop(0.55, pal[1]);
    grad.addColorStop(1, pal[0]);
    ctx.fillStyle = grad;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

    // Subtle painterly theatre curtain vignette
    const vig = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
    vig.addColorStop(0, "rgba(0,0,0,0.28)");
    vig.addColorStop(0.3, "rgba(0,0,0,0)");
    vig.addColorStop(0.75, "rgba(0,0,0,0.06)");
    vig.addColorStop(1, "rgba(0,0,0,0.45)");
    ctx.fillStyle = vig;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }

  _drawFallbackEmblem(ctx, rect, spell, cfg, frameShiftX = 0) {
    const cx = Number(cfg.art?.x ?? rect.x + rect.w * 0.5) + (cfg.art?.x != null ? frameShiftX : 0);
    const cy = Number(cfg.art?.y ?? rect.y + rect.h * 0.5);
    const r = Math.min(rect.w, rect.h) * 0.24 * Number(cfg.art?.scale ?? 0.85);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = 0.26;
    ctx.strokeStyle = "#f5e6c8";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.76, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = `600 ${Math.max(14, Math.round(r * 0.28))}px "Inter", sans-serif`;
    ctx.fillStyle = "#f5e6c8";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((spell.category || "SPELL").toUpperCase(), 0, 0);
    ctx.restore();
  }

  _drawNamePlaque(ctx, cx, cy, nCfg) {
    const w = Number(nCfg.plaqueWidth ?? 540);
    const h = Number(nCfg.plaqueHeight ?? 52);
    const x = cx - w * 0.5;
    const y = cy - h * 0.5;
    ctx.save();
    ctx.globalAlpha = Number(nCfg.plaqueOpacity ?? 0.92);
    if (nCfg.plaqueStyle === "strip") {
      ctx.fillStyle = nCfg.plaqueColor || "#7a2c1c";
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = nCfg.plaqueBorderColor || "#d4986a";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.moveTo(x, y + h);
      ctx.lineTo(x + w, y + h);
      ctx.stroke();
    } else {
      // Carved wood plaque with beveled highlight + rivets
      ctx.shadowColor = "rgba(0,0,0,0.65)";
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;
      const g = ctx.createLinearGradient(x, y, x, y + h);
      const base = nCfg.plaqueColor || "#6e4726";
      g.addColorStop(0, base);
      g.addColorStop(0.5, base);
      g.addColorStop(1, "#3d2411");
      ctx.fillStyle = g;
      this._roundedRectPath(ctx, x, y, w, h, 8);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = nCfg.plaqueBorderColor || "#c29258";
      this._roundedRectPath(ctx, x, y, w, h, 8);
      ctx.stroke();
      // Left and right brass rivets
      ctx.fillStyle = "#cbd5e1";
      for (const rx of [x + 18, x + w - 18]) {
        ctx.beginPath();
        ctx.arc(rx, cy, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawTrackedText(ctx, text, x, y, letterSpacing, align, fillStyle, strokeWidth, strokeColor) {
    if (!letterSpacing) {
      if (strokeWidth > 0) {
        ctx.lineJoin = "round";
        ctx.lineWidth = strokeWidth * 2;
        ctx.strokeStyle = strokeColor;
        ctx.strokeText(text, x, y);
      }
      ctx.fillStyle = fillStyle;
      ctx.fillText(text, x, y);
      return;
    }

    let totalW = 0;
    const widths = [];
    for (const ch of text) {
      const cw = ctx.measureText(ch).width;
      widths.push(cw);
      totalW += cw + letterSpacing;
    }
    totalW = Math.max(0, totalW - letterSpacing);

    let curX = align === "left" ? x : align === "right" ? x - totalW : x - totalW * 0.5;
    ctx.textAlign = "left";
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (strokeWidth > 0) {
        ctx.lineJoin = "round";
        ctx.lineWidth = strokeWidth * 2;
        ctx.strokeStyle = strokeColor;
        ctx.strokeText(ch, curX, y);
      }
      ctx.fillStyle = fillStyle;
      ctx.fillText(ch, curX, y);
      curX += widths[i] + letterSpacing;
    }
  }

  _splitTextWithNumbers(str, color, descNumSet) {
    if (!descNumSet || !/\d/.test(str)) {
      return [{ type: "text", text: str, color }];
    }
    const parts = [];
    const re = /(\d+)/g;
    let last = 0;
    let m;
    while ((m = re.exec(str)) !== null) {
      if (m.index > last) {
        parts.push({ type: "text", text: str.slice(last, m.index), color });
      }
      parts.push({ type: "number", text: m[0], color });
      last = m.index + m[0].length;
    }
    if (last < str.length) {
      parts.push({ type: "text", text: str.slice(last), color });
    }
    return parts;
  }

  _tokenizeWord(word, highlight, defaultColor, inlineMap, assets, iconTheme, forExport, descNumSet = null) {
    const out = [];
    let last = 0;
    KEYWORD_RE.lastIndex = 0;
    let m;
    while ((m = KEYWORD_RE.exec(word)) !== null) {
      if (m.index > last) {
        out.push(...this._splitTextWithNumbers(word.slice(last, m.index), defaultColor, descNumSet));
      }
      const key = m[0].toLowerCase();
      const color = highlight ? KEYWORD_COLORS[key] || defaultColor : defaultColor;
      const iconFile = inlineMap && inlineMap[key];
      const iconUrl = iconFile ? this.resolveIconUrl(iconFile, assets, forExport, iconTheme) : "";
      if (iconUrl) {
        out.push({ type: "icon", iconUrl, fallbackText: m[0], color });
      } else {
        out.push({ type: "text", text: m[0], color });
      }
      last = m.index + m[0].length;
    }
    if (last < word.length) {
      out.push(...this._splitTextWithNumbers(word.slice(last), defaultColor, descNumSet));
    }
    return out;
  }

  _drawDescriptionBlock(ctx, text, cx, cy, maxW, maxH, dCfg, assets = {}, iconTheme = "v2", forExport = false, globalStats = null) {
    if (!text) return;
    const fam = dCfg.fontFamily || "SFUFuturaBold";
    let fs = Number(dCfg.fontSize ?? 24);
    const minFs = Number(dCfg.minFontSize ?? 14);
    const lhRatio = Number(dCfg.lineHeight ?? 1.25);
    const align = dCfg.align || "center";
    const highlight = dCfg.highlightKeywords !== false;
    const defaultColor = dCfg.color || "#F6F1E6";
    const inlineMap = this._getInlineIconMap(dCfg.inlineIcons ?? "core");
    const iconScale = Number(dCfg.inlineIconScale ?? 1.18);
    const inlineNumMode = dCfg.inlineNumbers || "off";
    const descSetId = inlineNumMode === "inherit" ? (globalStats?.numberSet || "font") : inlineNumMode;
    const descNumSet = inlineNumMode !== "off" ? this.resolveNumberSet(descSetId, assets) : null;
    const numScale = Number(dCfg.inlineNumberScale ?? 1.15);

    const rawWords = text.trim().split(/\s+/).filter(Boolean);
    const cleanKw = (w) => String(w || "").replace(/^[^a-zA-Z0-9-]+|[^a-zA-Z0-9-]+$/g, "").toLowerCase();
    const tintNumbersLikeOld = Boolean(dCfg.tintNumbersLikeOld && highlight);

    const visualWords = rawWords.map((w, idx) => {
      if (tintNumbersLikeOld) {
        const nm = /^([(]?)([+\-×]?\d+%?)([.,;:!?)]*)$/.exec(w);
        if (nm) {
          const nextCol = KEYWORD_COLORS[cleanKw(rawWords[idx + 1])];
          const prevCol = KEYWORD_COLORS[cleanKw(rawWords[idx - 1])];
          const numColor = nextCol || prevCol || "#FFE066";
          const toks = [];
          if (nm[1]) toks.push({ type: "text", text: nm[1], color: defaultColor });
          toks.push({ type: "text", text: nm[2], color: numColor });
          if (nm[3]) toks.push({ type: "text", text: nm[3], color: defaultColor });
          return toks;
        }
      }
      return this._tokenizeWord(w, highlight, defaultColor, inlineMap, assets, iconTheme, forExport, descNumSet);
    });

    const measureToken = (tok, fontPx) => {
      if (tok.type === "icon") {
        const iconBox = fontPx * iconScale;
        const img = this.getImage(tok.iconUrl);
        if (img) {
          const aspect = img.width / Math.max(1, img.height);
          const slotW = Math.max(iconBox * 0.68, Math.min(iconBox * 1.25, iconBox * aspect));
          return { width: slotW + 4, slotW, iconBox, img };
        }
        return { width: iconBox + 4, slotW: iconBox, iconBox, img: null };
      }
      if (tok.type === "number" && descNumSet) {
        const measured = this._measureSpriteNumber(
          ctx,
          tok.text,
          fontPx * numScale,
          descNumSet,
          -1,
          `600 ${fontPx}px "${fam}", "Segoe UI", sans-serif`,
          forExport
        );
        return { width: measured.width + 2, measured };
      }
      return { width: ctx.measureText(tok.text).width };
    };

    const measureWord = (tokens, fontPx) => {
      let w = 0;
      for (const tok of tokens) w += measureToken(tok, fontPx).width;
      return w;
    };

    const buildLines = (fontPx) => {
      ctx.font = `600 ${fontPx}px "${fam}", "Segoe UI", sans-serif`;
      const spaceW = ctx.measureText(" ").width;
      const lines = [];
      let curWords = [];
      let curW = 0;
      for (const wTokens of visualWords) {
        const ww = measureWord(wTokens, fontPx);
        const addedW = curWords.length ? spaceW + ww : ww;
        if (curW + addedW <= maxW || curWords.length === 0) {
          curWords.push(wTokens);
          curW += addedW;
        } else {
          lines.push(curWords);
          curWords = [wTokens];
          curW = ww;
        }
      }
      if (curWords.length) lines.push(curWords);
      return lines;
    };

    let lines = buildLines(fs);
    if (dCfg.autoFit !== false) {
      while (fs > minFs && lines.length * fs * lhRatio > maxH) {
        fs -= 1;
        lines = buildLines(fs);
      }
    }

    const lineH = fs * lhRatio;
    const totalH = lines.length * lineH;
    let y = cy - totalH * 0.5 + lineH * 0.5;

    ctx.save();
    ctx.font = `600 ${fs}px "${fam}", "Segoe UI", sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.shadowColor = "rgba(0,0,0,0.72)";
    ctx.shadowBlur = Number(dCfg.shadowBlur ?? 4);
    ctx.shadowOffsetY = 1.5;
    const spaceW = ctx.measureText(" ").width;
    const sw = Number(dCfg.strokeWidth ?? 3);

    for (const lineWords of lines) {
      const lineW =
        lineWords.reduce((acc, wt) => acc + measureWord(wt, fs), 0) +
        Math.max(0, lineWords.length - 1) * spaceW;
      let x = align === "left" ? cx - maxW * 0.5 : align === "right" ? cx + maxW * 0.5 - lineW : cx - lineW * 0.5;

      for (let wi = 0; wi < lineWords.length; wi++) {
        if (wi > 0) x += spaceW;
        for (const tok of lineWords[wi]) {
          if (tok.type === "icon") {
            const m = measureToken(tok, fs);
            if (m.img) {
              this._drawAspectContain(ctx, m.img, x + 2, y - m.iconBox * 0.5, m.slotW, m.iconBox);
            } else {
              if (sw > 0) {
                ctx.lineJoin = "round";
                ctx.lineWidth = sw * 2;
                ctx.strokeStyle = dCfg.strokeColor || "#14100d";
                ctx.strokeText(tok.fallbackText, x, y);
              }
              ctx.fillStyle = tok.color;
              ctx.fillText(tok.fallbackText, x, y);
            }
            x += m.width;
          } else if (tok.type === "number" && descNumSet) {
            const m = measureToken(tok, fs);
            this._drawSpriteNumber(ctx, m.measured, x + 1, y, {
              strokeWidth: sw,
              strokeColor: dCfg.strokeColor || "#14100d",
              fillStyle: tok.color,
              textY: y,
            });
            x += m.width;
          } else {
            if (sw > 0) {
              ctx.lineJoin = "round";
              ctx.lineWidth = sw * 2;
              ctx.strokeStyle = dCfg.strokeColor || "#14100d";
              ctx.strokeText(tok.text, x, y);
            }
            ctx.fillStyle = tok.color;
            ctx.fillText(tok.text, x, y);
            x += ctx.measureText(tok.text).width;
          }
        }
      }
      y += lineH;
    }
    ctx.restore();
  }

  _measureSpriteTitle(ctx, text, targetH, letterSet, letterGap, fallbackFont, forExport = false) {
    ctx.font = fallbackFont;
    const items = [];
    let totalW = 0;
    const spaceW = targetH * 0.36;
    let hasPrevGlyph = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === " ") {
        items.push({ kind: "space", ch, w: spaceW, h: targetH });
        totalW += spaceW;
        hasPrevGlyph = false;
        continue;
      }
      if (hasPrevGlyph) totalW += letterGap;
      const lUrl = this.resolveLetterUrl(ch, letterSet, forExport);
      if (lUrl) {
        const img = this.getImage(lUrl);
        const estAspect = ch === "I" ? 0.36 : ch === "M" ? 1.14 : ch === "'" ? 0.25 : ch === "!" ? 0.35 : ch === "-" ? 0.59 : 0.85;
        const gw = img ? targetH * (img.width / Math.max(1, img.height)) : targetH * estAspect;
        items.push({ kind: "sprite", ch, img, w: gw, h: targetH });
        totalW += gw;
      } else {
        const cw = ctx.measureText(ch).width;
        items.push({ kind: "text", ch, w: cw, h: targetH });
        totalW += cw;
      }
      hasPrevGlyph = true;
    }
    return { width: Math.max(0, totalW), items, letterGap };
  }

  _drawSpriteTitle(ctx, measured, startX, cy, fallbackStyle) {
    let curX = startX;
    let prevWasGlyph = false;
    for (let i = 0; i < measured.items.length; i++) {
      const item = measured.items[i];
      if (item.kind === "space") {
        curX += item.w;
        prevWasGlyph = false;
        continue;
      }
      if (prevWasGlyph) curX += measured.letterGap;
      if (item.kind === "sprite" && item.img) {
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(item.img, curX, cy - item.h * 0.5, item.w, item.h);
        ctx.restore();
      } else {
        ctx.save();
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const ty = fallbackStyle.textY ?? cy;
        if (fallbackStyle.strokeWidth > 0) {
          ctx.lineJoin = "round";
          ctx.lineWidth = fallbackStyle.strokeWidth * 2;
          ctx.strokeStyle = fallbackStyle.strokeColor || "#14100d";
          ctx.strokeText(item.ch, curX, ty);
        }
        ctx.fillStyle = fallbackStyle.fillStyle || "#FFFFFF";
        ctx.fillText(item.ch, curX, ty);
        ctx.restore();
      }
      curX += item.w;
      prevWasGlyph = true;
    }
  }

  _measureSpriteNumber(ctx, valueStr, targetH, numberSet, digitGap, fallbackFont, forExport = false) {
    ctx.font = fallbackFont;
    const items = [];
    let totalW = 0;
    for (let i = 0; i < valueStr.length; i++) {
      const ch = valueStr[i];
      const dUrl = this.resolveDigitUrl(ch, numberSet, forExport);
      if (dUrl) {
        const img = this.getImage(dUrl);
        const isSign = ch === "+" || ch === "-" || ch === "x" || ch === "X" || ch === "×";
        const gh = isSign ? targetH * 0.68 : targetH;
        const estAspect = ch === "1" ? 0.58 : isSign ? 0.85 : 0.72;
        const gw = img ? gh * (img.width / Math.max(1, img.height)) : gh * estAspect;
        items.push({ kind: "sprite", ch, img, w: gw, h: gh });
        totalW += gw;
      } else {
        const cw = ctx.measureText(ch).width;
        items.push({ kind: "text", ch, w: cw, h: targetH });
        totalW += cw;
      }
      if (i > 0) totalW += digitGap;
    }
    return { width: Math.max(0, totalW), items, digitGap };
  }

  _drawSpriteNumber(ctx, measured, startX, cy, fallbackStyle) {
    let curX = startX;
    for (let i = 0; i < measured.items.length; i++) {
      const item = measured.items[i];
      if (item.kind === "sprite" && item.img) {
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(item.img, curX, cy - item.h * 0.5, item.w, item.h);
        ctx.restore();
      } else {
        ctx.save();
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const ty = fallbackStyle.textY ?? cy + 1;
        if (fallbackStyle.strokeWidth > 0) {
          ctx.lineJoin = "round";
          ctx.lineWidth = fallbackStyle.strokeWidth * 2;
          ctx.strokeStyle = fallbackStyle.strokeColor || "#14100d";
          ctx.strokeText(item.ch, curX, ty);
        }
        ctx.fillStyle = fallbackStyle.fillStyle || "#FFFFFF";
        ctx.fillText(item.ch, curX, ty);
        ctx.restore();
      }
      curX += item.w + measured.digitGap;
    }
  }

  _drawStatBadge(ctx, sCfg, sharedStats, valueStr, iconId, assets, forExport, iconTheme = "v2") {
    const leftX = Number(sCfg.x ?? 95);
    const cy = Number(sCfg.y ?? 890);
    const iconSize = Number(sCfg.iconSize ?? 52);
    const fontSize = Number(sCfg.fontSize ?? 44);
    const gap = Number(sCfg.gap ?? 8);
    const fam = sharedStats?.fontFamily || "SFUFuturaExtraBold";
    const activeSetId = sCfg.numberSet || sharedStats?.numberSet || "font";
    const numberSet = this.resolveNumberSet(activeSetId, assets);
    const digitGap = Number(sharedStats?.numberGap ?? -2);

    const iUrl = this.resolveIconUrl(iconId, assets, forExport, iconTheme);
    const img = iUrl ? this.getImage(iUrl) : null;

    ctx.save();
    const fontDecl = `700 ${fontSize}px "${fam}", "Segoe UI", sans-serif`;
    ctx.font = fontDecl;
    ctx.textBaseline = "middle";

    let measuredSprite = null;
    let textW = 0;
    if (valueStr) {
      if (numberSet) {
        measuredSprite = this._measureSpriteNumber(
          ctx,
          valueStr,
          fontSize * 0.88,
          numberSet,
          digitGap,
          fontDecl,
          forExport
        );
        textW = measuredSprite.width;
      } else {
        textW = ctx.measureText(valueStr).width;
      }
    }

    const hasIcon = Boolean(img || iconId);
    const hasText = Boolean(valueStr);
    const totalW = (hasIcon ? iconSize : 0) + (hasIcon && hasText ? gap : 0) + textW;
    const maxH = Math.max(iconSize, fontSize);

    const iconX = leftX;
    const textX = leftX + (hasIcon ? iconSize + gap : 0);

    ctx.shadowColor = "rgba(0,0,0,0.72)";
    ctx.shadowBlur = Number(sharedStats?.shadowBlur ?? 5);
    ctx.shadowOffsetY = 2;

    if (img) {
      this._drawAspectContain(ctx, img, iconX, cy - iconSize * 0.5, iconSize, iconSize);
    }

    if (hasText) {
      const sw = Number(sharedStats?.strokeWidth ?? 4);
      let fillStyle = sharedStats?.color || "#FFFFFF";
      if (sharedStats?.metallicStyle) {
        const mg = ctx.createLinearGradient(0, cy - fontSize * 0.5, 0, cy + fontSize * 0.5);
        mg.addColorStop(0, "#ffffff");
        mg.addColorStop(0.55, "#e2dccf");
        mg.addColorStop(1, "#a89d8a");
        fillStyle = mg;
      }
      if (measuredSprite) {
        this._drawSpriteNumber(ctx, measuredSprite, textX, cy, {
          strokeWidth: sw,
          strokeColor: sharedStats?.strokeColor || "#14100d",
          fillStyle,
          textY: cy + 1,
        });
      } else {
        ctx.textAlign = "left";
        if (sw > 0) {
          ctx.lineJoin = "round";
          ctx.lineWidth = sw * 2;
          ctx.strokeStyle = sharedStats?.strokeColor || "#14100d";
          ctx.strokeText(valueStr, textX, cy + 1);
        }
        ctx.fillStyle = fillStyle;
        ctx.fillText(valueStr, textX, cy + 1);
      }
    }
    ctx.restore();

    return { x: leftX, y: cy - maxH * 0.5, w: Math.max(40, totalW), h: maxH };
  }

  _drawImageCover(ctx, img, x, y, w, h, zoom = 1.0) {
    const iw = img.width;
    const ih = img.height;
    const scale = Math.max(w / iw, h / ih) * zoom;
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(img, x + (w - dw) * 0.5, y + (h - dh) * 0.5, dw, dh);
  }

  _drawAspectContain(ctx, img, x, y, w, h) {
    const scale = Math.min(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, x + (w - dw) * 0.5, y + (h - dh) * 0.5, dw, dh);
  }

  _roundedRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
}
