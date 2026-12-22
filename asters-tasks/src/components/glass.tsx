import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/state/settings';

// Decided once: the native Liquid Glass material exists on iOS 26+. Everywhere
// else (Android, older iOS) a blur plus the theme's frosted tint stands in.
const LIQUID = isLiquidGlassAvailable();

interface GlassProps {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Paint the glass in a colour, e.g. the accent for a primary button. */
  tint?: string;
  interactive?: boolean;
}

export function Glass({ children, style, tint, interactive }: GlassProps) {
  const theme = useTheme();
  if (LIQUID) {
    return (
      <GlassView
        style={style}
        glassEffectStyle="regular"
        colorScheme={theme.dark ? 'dark' : 'light'}
        tintColor={tint}
        isInteractive={interactive}>
        {children}
      </GlassView>
    );
  }
  return (
    <View style={[styles.fallback, { borderColor: theme.dark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.85)' }, style]}>
      <BlurView intensity={40} tint={theme.dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: tint ?? theme.glassTint }]} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: {
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
