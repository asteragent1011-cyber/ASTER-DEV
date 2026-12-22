import { SymbolView } from 'expo-symbols';
import type { ComponentProps } from 'react';
import { Text } from 'react-native';

type SymbolName = ComponentProps<typeof SymbolView>['name'];

/** SF Symbols on iOS, Material Symbols on Android, a glyph if neither loads. */
const ICONS = {
  add: { name: { ios: 'plus', android: 'add' }, glyph: '+' },
  sparkles: { name: { ios: 'sparkles', android: 'auto_awesome' }, glyph: '✦' },
  settings: { name: { ios: 'gearshape', android: 'settings' }, glyph: '⚙' },
  trash: { name: { ios: 'trash', android: 'delete' }, glyph: '✕' },
  check: { name: { ios: 'checkmark', android: 'check' }, glyph: '✓' },
  sent: { name: { ios: 'paperplane.fill', android: 'send' }, glyph: '➤' },
  error: { name: { ios: 'exclamationmark.circle.fill', android: 'error' }, glyph: '!' },
} satisfies Record<string, { name: SymbolName; glyph: string }>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color: string }) {
  const icon = ICONS[name];
  return (
    <SymbolView
      name={icon.name}
      size={size}
      tintColor={color}
      weight="semibold"
      fallback={<Text style={{ color, fontSize: size, lineHeight: size * 1.15 }}>{icon.glyph}</Text>}
    />
  );
}
