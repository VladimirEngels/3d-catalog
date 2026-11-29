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
    var r = parseInt(hex.slice(1, 3), 16);
    var g = parseInt(hex.slice(3, 5), 16);
    var b = parseInt(hex.slice(5, 7), 16);
    return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#181818" : "#ffffff";
  }

  function sameColors(a, b) {
    return a.accent === b.accent && a.menu === b.menu && a.highlight === b.highlight;
  }

  function paletteColors(name, customColors, dark) {
    var selected = name === "custom" ? customColors :
      Object.hasOwn(PALETTES, name) ? PALETTES[name] : DEFAULT_COLORS;
    var neutral = dark && sameColors(selected, DEFAULT_COLORS);
    var menu = neutral ? "#202020" : selected.menu;
    return {
      menu: dark ? "color-mix(in srgb, " + menu + " 65%, #000000)" : menu,
      accent: dark ? selected.highlight : selected.accent,
      highlight: selected.highlight,
      bar: dark ? "color-mix(in srgb, " + menu + " 85%, #ffffff)" : menu,
      tint: neutral ? "#808080" : selected.accent,
    };
  }

  function applyColors(settings, dark) {
    var c = paletteColors(settings.palette, settings.customColors, dark);
    var main = c.accent;
    var css = document.documentElement.style;
    css.setProperty("--accent", main);
    css.setProperty("--accent-fill", main);
    css.setProperty("--on-accent", textOn(main));
    css.setProperty("--accent-soft", "color-mix(in srgb, " + main + " 20%, var(--surface))");
    css.setProperty("--accent-hover", "color-mix(in srgb, " + main + " 70%, #ffffff)");
    css.setProperty("--menu-bg", c.menu);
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
      if (saved.palette !== "custom" && !Object.hasOwn(PALETTES, saved.palette)) {
        saved.palette = DEFAULTS.palette;
      }
      saved.customColors = Object.assign({}, DEFAULTS.customColors, saved.customColors);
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
    root.setAttribute("data-motion", settings.motion);
    root.style.zoom = settings.scale / 100;
    root.style.setProperty("--site-scale", settings.scale / 100);
    applyColors(settings, dark);
  }

  function save(settings) {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch (error) {}
    apply(settings);
  }

  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () {
    apply(read());
  });

  apply(read());
  window.siteSettings = { read: read, save: save, defaults: DEFAULTS, palettes: PALETTES, paletteColors: paletteColors };
})();
