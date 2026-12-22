import type { ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Backdrop } from '@/components/backdrop';
import { useTheme } from '@/state/settings';

interface SheetProps {
  visible: boolean;
  title: string;
  onCancel: () => void;
  onDone: () => void;
  doneLabel?: string;
  children: ReactNode;
}

/** An iOS page sheet: Cancel · Title · Done over the theme's ground. */
export function Sheet({ visible, title, onCancel, onDone, doneLabel = 'Done', children }: SheetProps) {
  const theme = useTheme();
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onCancel}>
      <View style={styles.fill}>
        <Backdrop />
        <SafeAreaView style={styles.fill} edges={Platform.OS === 'ios' ? [] : ['top', 'bottom']}>
          <View style={styles.header}>
            <Pressable onPress={onCancel} hitSlop={12} accessibilityRole="button">
              <Text style={[styles.action, { color: theme.accentText }]}>Cancel</Text>
            </Pressable>
            <Text style={[styles.title, { color: theme.ink }]} accessibilityRole="header">
              {title}
            </Text>
            <Pressable onPress={onDone} hitSlop={12} accessibilityRole="button">
              <Text style={[styles.action, styles.done, { color: theme.accentText }]}>{doneLabel}</Text>
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets>
            {children}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 10,
  },
  title: { fontSize: 17, fontWeight: '600', letterSpacing: -0.4 },
  action: { fontSize: 17, letterSpacing: -0.4 },
  done: { fontWeight: '600' },
  content: { padding: 16, gap: 20, paddingBottom: 48 },
});
