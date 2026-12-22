import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { SettingsProvider, useTheme } from '@/state/settings';
import { TasksProvider } from '@/state/tasks';

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SettingsProvider>
        <TasksProvider>
          <Themed>
            <Stack screenOptions={{ headerShown: false }} />
          </Themed>
        </TasksProvider>
      </SettingsProvider>
    </GestureHandlerRootView>
  );
}

/** Hands the active ASTER theme to the navigator and the status bar. */
function Themed({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const base = theme.dark ? DarkTheme : DefaultTheme;
  return (
    <ThemeProvider
      value={{
        ...base,
        colors: {
          ...base.colors,
          primary: theme.accentText,
          background: theme.bg,
          card: theme.card,
          text: theme.ink,
          border: theme.hairline,
        },
      }}>
      <StatusBar style={theme.dark ? 'light' : 'dark'} />
      {children}
    </ThemeProvider>
  );
}
