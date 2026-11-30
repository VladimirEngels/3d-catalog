export interface SiteSettings {
  theme: "light" | "dark" | "system";
  scale: number;
  menu: "left" | "right";
  tiles: "small" | "medium" | "large";
  catalogView: "grid" | "table";
  motion: "on" | "off" | "system";
  palette: string;
  customColors: Colors;
}

export interface Colors {
  accent: string;
  menu: string;
  highlight: string;
}

declare global {
  interface Window {
    siteSettings: {
      read: () => SiteSettings;
      save: (settings: SiteSettings, all?: boolean) => Promise<boolean>;
      bindAccount: (id: number | null, appearance: Partial<SiteSettings> | null) => void;
      announceSession: (id: number | null) => void;
      readLegacy: () => SiteSettings | null;
      importLegacy: () => Promise<boolean>;
      defaults: SiteSettings;
      palettes: Record<string, Colors>;
      paletteColors: (name: string, customColors: Colors, dark: boolean) => Colors;
    };
  }
}

export function readSettings(): SiteSettings {
  return window.siteSettings.read();
}

export function changeSetting<K extends keyof SiteSettings>(name: K, value: SiteSettings[K]): Promise<boolean> {
  const settings = readSettings();
  settings[name] = value;
  return window.siteSettings.save(settings);
}

export function getScale(): number {
  return readSettings().scale / 100;
}
