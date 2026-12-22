/**
 * The four ASTER themes, mirrored from the desktop skins (src/styles.css):
 * named for Apple's device finishes, each a near-neutral ground lit from
 * above, frosted glass over it, and one quiet accent drawn from the finish.
 */

export const THEME_IDS = ['silver', 'starlight', 'sage', 'space'] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export type ThemePreference = 'system' | ThemeId;

/** Themes from earlier builds, mapped to the nearest one so a choice survives. */
export const RETIRED_THEMES: Readonly<Record<string, ThemeId>> = {
  pearl: 'starlight',
  chrome: 'silver',
  iris: 'sage',
  slate: 'space',
};

export interface Theme {
  id: ThemeId;
  name: string;
  tagline: string;
  dark: boolean;
  bg: string;
  card: string;
  /** Fallback glass fill where Liquid Glass isn't available (Android, older iOS). */
  glassTint: string;
  ink: string;
  secondary: string;
  tertiary: string;
  hairline: string;
  accent: string;
  accentInk: string;
  accentText: string;
  danger: string;
  /** Top-to-bottom ground. */
  gradient: readonly [string, string, ...string[]];
  /** Soft light over the ground: [color, cx%, cy%, radius%]. One is plenty. */
  blobs: readonly (readonly [string, number, number, number])[];
}

export const THEMES: Record<ThemeId, Theme> = {
  silver: {
    id: 'silver',
    name: 'Silver',
    tagline: 'Neutral daylight, graphite accents',
    dark: false,
    bg: '#f2f2f4',
    card: '#ffffff',
    glassTint: 'rgba(255, 255, 255, 0.62)',
    ink: '#1d1d1f',
    secondary: '#55555b',
    tertiary: '#86868b',
    hairline: 'rgba(29, 29, 31, 0.1)',
    accent: '#1d1d1f',
    accentInk: '#ffffff',
    accentText: '#3a3a3c',
    danger: '#c0322f',
    gradient: ['#f5f5f7', '#ededf0', '#e8e8ec'],
    blobs: [['#ffffff', 50, -6, 70]],
  },
  starlight: {
    id: 'starlight',
    name: 'Starlight',
    tagline: 'Warm champagne, a touch of bronze',
    dark: false,
    bg: '#f3efe8',
    card: '#fffdfa',
    glassTint: 'rgba(255, 253, 250, 0.62)',
    ink: '#1f1b16',
    secondary: '#5a5248',
    tertiary: '#8c8377',
    hairline: 'rgba(60, 46, 30, 0.11)',
    accent: '#8a5a2b',
    accentInk: '#ffffff',
    accentText: '#7d4f22',
    danger: '#a63a32',
    gradient: ['#f7f3ec', '#f1ebe2', '#ebe4d9'],
    blobs: [['#fffdf8', 30, -6, 70]],
  },
  sage: {
    id: 'sage',
    name: 'Sage',
    tagline: 'Soft grey-green, calm and quiet',
    dark: false,
    bg: '#ecefea',
    card: '#fdfefc',
    glassTint: 'rgba(253, 254, 252, 0.62)',
    ink: '#18201a',
    secondary: '#4c574e',
    tertiary: '#7d887f',
    hairline: 'rgba(24, 32, 26, 0.1)',
    accent: '#3d6b52',
    accentInk: '#ffffff',
    accentText: '#335c46',
    danger: '#a83a34',
    gradient: ['#f1f4ef', '#e9ede6', '#e0e6dc'],
    blobs: [['#fbfdf9', 70, -6, 70]],
  },
  space: {
    id: 'space',
    name: 'Space Black',
    tagline: 'Near-black glass, lit in white',
    dark: true,
    bg: '#0f0f11',
    card: '#1f1f22',
    glassTint: 'rgba(40, 40, 44, 0.55)',
    ink: '#f5f5f7',
    secondary: '#b4b4ba',
    tertiary: '#86868b',
    hairline: 'rgba(255, 255, 255, 0.1)',
    accent: '#f5f5f7',
    accentInk: '#1d1d1f',
    accentText: '#e8e8ed',
    danger: '#ff6b6b',
    gradient: ['#151517', '#0f0f11', '#0b0b0c'],
    blobs: [['#3a3a3e', 50, -6, 65]],
  },
};

export const THEME_LIST = THEME_IDS.map((id) => THEMES[id]);

export function resolveTheme(pref: ThemePreference, scheme: 'light' | 'dark' | null | undefined): Theme {
  if (pref !== 'system') return THEMES[pref];
  return scheme === 'dark' ? THEMES.space : THEMES.silver;
}
