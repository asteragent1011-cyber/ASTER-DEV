import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { THEME_LIST, type ThemePreference } from '@/constants/theme';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Sheet } from '@/components/sheet';
import { isLoopbackUrl, isWebhookUrl } from '@/lib/aster';
import { useSettings } from '@/state/settings';

const OPTIONS: { id: ThemePreference; name: string; tagline: string }[] = [
  { id: 'system', name: 'System', tagline: 'Pearl by day, Slate at night' },
  ...THEME_LIST,
];

export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const { theme, themePref, setThemePref, webhookUrl, setWebhookUrl } = useSettings();
  const [url, setUrl] = useState(webhookUrl);

  const trimmed = url.trim();
  const problem = !trimmed
    ? null
    : !isWebhookUrl(trimmed)
      ? 'That doesn’t look like an ASTER webhook URL (…/hooks/wh_…/secret).'
      : isLoopbackUrl(trimmed)
        ? 'This address only works on the computer itself. Expose the webhook port through a tunnel and paste that URL.'
        : null;

  const save = () => {
    setWebhookUrl(trimmed);
    onClose();
  };

  return (
    <Sheet visible title="Settings" onCancel={onClose} onDone={save}>
      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.secondary }]}>ASTER CONNECTION</Text>
        <Glass style={styles.card}>
          <TextInput
            value={url}
            onChangeText={setUrl}
            placeholder="https://…/hooks/wh_…/…"
            placeholderTextColor={theme.tertiary}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={[styles.input, { color: theme.ink }]}
          />
        </Glass>
        <Text style={[styles.footnote, { color: problem ? theme.danger : theme.secondary }]}>
          {problem ??
            'In ASTER on your computer, create a webhook for the bot that should run your tasks, make it reachable from your phone (see README), and paste its URL here.'}
        </Text>
      </View>

      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.secondary }]}>THEME</Text>
        <Glass style={styles.card}>
          {OPTIONS.map((option, i) => {
            const selected = option.id === themePref;
            const swatch = option.id === 'system' ? null : THEME_LIST.find((t) => t.id === option.id);
            return (
              <Pressable
                key={option.id}
                onPress={() => setThemePref(option.id)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                style={[
                  styles.option,
                  i < OPTIONS.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.hairline },
                ]}>
                {swatch ? (
                  <LinearGradient colors={swatch.gradient} style={[styles.swatch, { borderColor: theme.hairline }]}>
                    <View style={[styles.swatchDot, { backgroundColor: swatch.accent }]} />
                  </LinearGradient>
                ) : (
                  <View style={[styles.swatch, styles.split, { borderColor: theme.hairline }]}>
                    <View style={[styles.half, { backgroundColor: '#efe9e1' }]} />
                    <View style={[styles.half, { backgroundColor: '#262a31' }]} />
                  </View>
                )}
                <View style={styles.optionText}>
                  <Text style={[styles.optionName, { color: theme.ink }]}>{option.name}</Text>
                  <Text style={[styles.optionTag, { color: theme.secondary }]}>{option.tagline}</Text>
                </View>
                {selected && <Icon name="check" size={17} color={theme.accentText} />}
              </Pressable>
            );
          })}
        </Glass>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  label: { fontSize: 13, letterSpacing: -0.08, paddingHorizontal: 16 },
  card: { borderRadius: 22 },
  input: { fontSize: 16, paddingHorizontal: 16, paddingVertical: 14 },
  footnote: { fontSize: 13, lineHeight: 18, paddingHorizontal: 16 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 11 },
  swatch: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  swatchDot: { width: 10, height: 10, borderRadius: 5 },
  split: { flexDirection: 'row' },
  half: { flex: 1, alignSelf: 'stretch' },
  optionText: { flex: 1 },
  optionName: { fontSize: 17, letterSpacing: -0.4 },
  optionTag: { fontSize: 13 },
});
