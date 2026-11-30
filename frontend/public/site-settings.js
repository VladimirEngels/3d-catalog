(function () {
  var KEY = "siteSettings";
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

  function read() {
    try {
      var saved = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(KEY) || "{}"));
      var choices = { theme: ["light", "dark", "system"], scale: [90, 100, 110, 125],
        menu: ["left", "right"], tiles: ["small", "medium", "large"], catalogView: ["grid", "table"],
        motion: ["on", "off", "system"] };
      Object.keys(choices).forEach(function (key) {
        if (!choices[key].includes(saved[key])) saved[key] = DEFAULTS[key];
      });
      if (saved.palette !== "custom" && !Object.hasOwn(PALETTES, saved.palette)) {
        saved.palette = DEFAULTS.palette;
      }
      saved.customColors = Object.assign({}, DEFAULTS.customColors, saved.customColors);
      Object.keys(DEFAULT_COLORS).forEach(function (key) {
        if (!/^#[\da-f]{6}$/i.test(saved.customColors[key])) saved.customColors[key] = DEFAULT_COLORS[key];
      });
      if (OLD_DEFAULTS.some(function (colors) { return sameColors(saved.customColors, colors); })) {
        saved.customColors = Object.assign({}, DEFAULT_COLORS);
      }
      return saved;
    } catch (error) {
      return Object.assign({}, DEFAULTS, {
        customColors: Object.assign({}, DEFAULTS.customColors),
      });
    }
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

  function save(settings) {
    var persisted = true;
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch (error) { persisted = false; }
    apply(settings);
    return persisted;
  }

  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () {
    apply(read());
  });
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", function () {
    apply(read());
  });
  window.addEventListener("storage", function (event) {
    if (event.key === KEY || event.key === null) apply(read());
  });

  apply(read());
  window.siteSettings = { read: read, save: save, defaults: DEFAULTS, palettes: PALETTES, paletteColors: paletteColors };
})();
