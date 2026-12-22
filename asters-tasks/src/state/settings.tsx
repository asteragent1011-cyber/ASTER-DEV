import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { resolveTheme, RETIRED_THEMES, THEME_IDS, type Theme, type ThemePreference } from '@/constants/theme';

const KEY = 'aster-tasks/settings/v1';

interface Settings {
  themePref: ThemePreference;
  webhookUrl: string;
}

interface SettingsValue extends Settings {
  theme: Theme;
  setThemePref: (pref: ThemePreference) => void;
  setWebhookUrl: (url: string) => void;
}

const DEFAULTS: Settings = { themePref: 'system', webhookUrl: '' };
const SettingsContext = createContext<SettingsValue | null>(null);

function parse(raw: string | null): Settings {
  if (!raw) return DEFAULTS;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return DEFAULTS;
    const stored = 'themePref' in value ? value.themePref : undefined;
    const pref = typeof stored === 'string' && Object.hasOwn(RETIRED_THEMES, stored) ? RETIRED_THEMES[stored] : stored;
    const url = 'webhookUrl' in value ? value.webhookUrl : undefined;
    return {
      themePref: pref === 'system' || THEME_IDS.includes(pref as never) ? (pref as ThemePreference) : 'system',
      webhookUrl: typeof url === 'string' ? url : '',
    };
  } catch {
    return DEFAULTS;
  }
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => setSettings(parse(raw)))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (loaded) void AsyncStorage.setItem(KEY, JSON.stringify(settings));
  }, [settings, loaded]);

  const value = useMemo<SettingsValue>(
    () => ({
      ...settings,
      theme: resolveTheme(settings.themePref, scheme),
      setThemePref: (themePref) => setSettings((s) => ({ ...s, themePref })),
      setWebhookUrl: (webhookUrl) => setSettings((s) => ({ ...s, webhookUrl })),
    }),
    [settings, scheme],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used inside SettingsProvider');
  return ctx;
}

export function useTheme(): Theme {
  return useSettings().theme;
}
