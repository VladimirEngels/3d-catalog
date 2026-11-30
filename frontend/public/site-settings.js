(function () {
  var LEGACY_KEY = "siteSettings";
  var PUBLIC_KEY = "siteSettings.public";
  var SESSION_KEY = "siteSettings.session";
  var accountPage = document.currentScript.dataset.scope === "account";
  var accountId = null;
  var hasAppearance = false;
  var pending = Promise.resolve(true);
  var failedChanges = {};
  var DEFAULT_COLORS = { accent: "#505050", menu: "#262626", highlight: "#dedede" };
  var OLD_DEFAULTS = [
    { accent: "#2d6047", menu: "#202b25", highlight: "#c8dba7" },
    { accent: "#2d6047", menu: "#262626", highlight: "#dedede" },
  ];

  var DEFAULTS = {
    theme: "light",
    scale: 100,
    menu: "left",
    tiles: "medium",
    catalogView: "grid",
    motion: "on",
    palette: "default",
    customColors: Object.assign({}, DEFAULT_COLORS),
  };

  var PALETTES = {
    default: DEFAULT_COLORS,
    ocean: { accent: "#1f5f8b", menu: "#17222c", highlight: "#5cc8e8" },
    graphite: { accent: "#3c4650", menu: "#1d2126", highlight: "#e3b341" },
    plum: { accent: "#6b3a7a", menu: "#221a26", highlight: "#e58fd0" },
    rust: { accent: "#9a3f1c", menu: "#261a15", highlight: "#f2a65a" },
  };

  function textOn(hex) {
    return luminance(hex) > 0.179 ? "#000000" : "#ffffff";
  }

  function luminance(hex) {
    return [0.2126, 0.7152, 0.0722].reduce(function (sum, weight, i) {
      var v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
      return sum + weight * (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    }, 0);
  }

  function sameColors(a, b) {
    return a.accent === b.accent && a.menu === b.menu && a.highlight === b.highlight;
  }

  function paletteColors(name, customColors, dark) {
    var selected = name === "custom" ? customColors :
      Object.hasOwn(PALETTES, name) ? PALETTES[name] : DEFAULT_COLORS;
    var neutral = dark && sameColors(selected, DEFAULT_COLORS);
    var menu = neutral ? "#202020" : selected.menu;
    var renderedMenu = dark ? "#" + [1, 3, 5].map(function (i) {
      return Math.round(parseInt(menu.slice(i, i + 2), 16) * 0.65).toString(16).padStart(2, "0");
    }).join("") : menu;
    return {
      menu: dark ? "color-mix(in srgb, " + menu + " 65%, #000000)" : menu,
      accent: dark ? selected.highlight : selected.accent,
      highlight: selected.highlight,
      bar: dark ? "color-mix(in srgb, " + menu + " 85%, #ffffff)" : menu,
      tint: neutral ? "#808080" : selected.accent,
      menuText: textOn(renderedMenu),
    };
  }

  function applyColors(settings, dark) {
    var c = paletteColors(settings.palette, settings.customColors, dark);
    var main = c.accent;
    var css = document.documentElement.style;
    var ink = settings.palette === "custom" &&
      (dark ? luminance(main) < 0.29 : luminance(main) > 0.18)
      ? (dark ? "#e2e2e2" : "#343434") : main;
    css.setProperty("--accent", ink);
    css.setProperty("--accent-fill", main);
    var onAccent = textOn(main);
    css.setProperty("--on-accent", onAccent);
    css.setProperty("--accent-soft", "color-mix(in srgb, " + main + " 20%, var(--surface))");
    var hoverTint = onAccent === "#ffffff" ? "#000000" : "#ffffff";
    css.setProperty("--accent-hover", "color-mix(in srgb, " + main + " 85%, " + hoverTint + ")");
    css.setProperty("--menu-bg", c.menu);
    css.setProperty("--on-menu", c.menuText);
    css.setProperty("--menu-muted-strength", settings.palette === "custom" ? "100%" : "73%");
    css.setProperty("--menu-quiet-strength", settings.palette === "custom" ? "100%" : "60%");
    css.setProperty("--menu-active", c.highlight);
    css.setProperty("--menu-active-text", textOn(c.highlight));
    css.setProperty("--bar-bg", c.bar);

    var tint = c.tint;
    css.setProperty("--bg", "color-mix(in srgb, " + tint + " 8%, " + (dark ? "#111111" : "#ffffff") + ")");
    css.setProperty("--surface", "color-mix(in srgb, " + tint + " 4%, " + (dark ? "#202020" : "#ffffff") + ")");
    css.setProperty("--surface-secondary", "color-mix(in srgb, " + tint + " 12%, " + (dark ? "#242424" : "#ffffff") + ")");
    css.setProperty("--surface-tertiary", "color-mix(in srgb, " + tint + " 18%, " + (dark ? "#2b2b2b" : "#ffffff") + ")");
    css.setProperty("--border", "color-mix(in srgb, " + tint + " 20%, " + (dark ? "#353535" : "#eeeeee") + ")");
  }

  function normalize(value) {
    var saved = Object.assign({}, DEFAULTS);
    var choices = { theme: ["light", "dark", "system"], scale: [90, 100, 110, 125, 150],
      menu: ["left", "right"], tiles: ["small", "medium", "large"], catalogView: ["grid", "table"],
      motion: ["on", "off", "system"] };
    Object.keys(choices).forEach(function (key) {
      if (choices[key].includes(value?.[key])) saved[key] = value[key];
    });
    if (value?.palette === "custom" || Object.hasOwn(PALETTES, value?.palette)) saved.palette = value.palette;
    saved.customColors = Object.assign({}, DEFAULT_COLORS);
    Object.keys(DEFAULT_COLORS).forEach(function (key) {
      var color = value?.customColors?.[key];
      if (typeof color === "string" && /^#[\da-f]{6}$/i.test(color)) saved.customColors[key] = color;
    });
    return saved;
  }

  function readStored(key) {
    try { return JSON.parse(localStorage.getItem(key) || "null"); }
    catch (error) { return null; }
  }

  function store(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) { return false; }
  }

  function accountKey(id) { return "siteSettings.account." + id; }

  var current = normalize(accountPage ? null : readStored(PUBLIC_KEY));

  function read() { return normalize(current); }

  function bindAccount(id, appearance) {
    if (!accountPage || !id || id === accountId) return;
    accountId = id;
    failedChanges = {};
    hasAppearance = appearance != null;
    current = normalize(appearance);
    store(accountKey(id), { settings: current, configured: hasAppearance });
    apply(current);
  }

  function announceSession(id) { store(SESSION_KEY, id); }

  function readLegacy() {
    if (!accountId || hasAppearance) return null;
    var previous = readStored(LEGACY_KEY);
    if (!previous || typeof previous !== "object" || Array.isArray(previous)) return null;
    var settings = normalize(previous);
    if (OLD_DEFAULTS.some(function (colors) { return sameColors(settings.customColors, colors); })) {
      settings.customColors = Object.assign({}, DEFAULT_COLORS);
    }
    return settings;
  }

  function apply(settings) {
    var root = document.documentElement;
    var dark =
      settings.theme === "dark" ||
      (settings.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    root.setAttribute("data-theme", dark ? "dark" : "light");
    root.setAttribute("data-menu", settings.menu);
    root.setAttribute("data-tiles", settings.tiles);
    var reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    root.setAttribute("data-motion", settings.motion === "system" ? (reduced ? "off" : "on") : settings.motion);
    root.style.zoom = settings.scale / 100;
    root.style.setProperty("--site-scale", settings.scale / 100);
    applyColors(settings, dark);
  }

  function save(settings, all) {
    var next = normalize(settings);
    if (!accountPage) {
      current = next;
      apply(current);
      return Promise.resolve(store(PUBLIC_KEY, current));
    }
    if (!accountId) return Promise.resolve(false);

    var id = accountId;
    var changes = {};
    Object.keys(next).forEach(function (key) {
      if (all || !hasAppearance || JSON.stringify(next[key]) !== JSON.stringify(current[key])) {
        changes[key] = next[key];
      }
    });
    current = next;
    apply(current);
    pending = pending.then(async function () {
      if (accountId !== id) return false;
      var patch = Object.assign({}, failedChanges, changes);
      if (!Object.keys(patch).length) return true;
      try {
        var response = await fetch("/api/me/appearance", {
          method: "PATCH", keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accountId: id, changes: patch }),
        });
        if (response.ok) {
          if (accountId === id) {
            failedChanges = {};
            hasAppearance = true;
          }
          var cached = readStored(accountKey(id))?.settings;
          store(accountKey(id), { settings: normalize(Object.assign({}, cached, patch)), configured: true });
          return true;
        }
      } catch (error) {}
      if (accountId === id) failedChanges = patch;
      return false;
    });
    return pending;
  }

  async function importLegacy() {
    var settings = readLegacy();
    if (!settings || !await save(settings, true)) return false;
    try { localStorage.removeItem(LEGACY_KEY); } catch (error) {}
    return true;
  }

  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () {
    apply(current);
  });
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", function () {
    apply(current);
  });
  window.addEventListener("storage", function (event) {
    if (accountPage && event.key === SESSION_KEY && accountId !== readStored(SESSION_KEY)) {
      location.reload();
      return;
    }
    var key = accountPage && accountId ? accountKey(accountId) : accountPage ? null : PUBLIC_KEY;
    if (key && event.key === key && event.newValue !== null) {
      var cached = readStored(key);
      current = normalize(accountPage ? cached?.settings : cached);
      if (accountPage) hasAppearance = cached?.configured === true;
      apply(current);
      window.dispatchEvent(new Event("site-settings-change"));
    }
  });
  window.addEventListener("pageshow", function (event) {
    if (event.persisted && accountPage) location.reload();
  });

  window.siteSettings = {
    read: read, save: save, bindAccount: bindAccount, announceSession: announceSession, readLegacy: readLegacy,
    importLegacy: importLegacy, defaults: DEFAULTS, palettes: PALETTES, paletteColors: paletteColors,
  };
  if (!accountPage) apply(current);
})();
