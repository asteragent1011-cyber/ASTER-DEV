import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Backdrop } from '@/components/backdrop';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { MascotBurst } from '@/components/mascot-burst';
import { SettingsSheet } from '@/components/settings-sheet';
import { TaskRow } from '@/components/task-row';
import { TaskSheet } from '@/components/task-sheet';
import { isWebhookUrl } from '@/lib/aster';
import { taskIdFrom } from '@/lib/notify';
import { useSettings } from '@/state/settings';
import { needsRunPolling, useTasks } from '@/state/tasks';

/** What the sheet is showing: nothing, a new task, a task by id, or settings. */
type Open = null | { kind: 'new' } | { kind: 'task'; id: string } | { kind: 'settings' };

export default function TasksScreen() {
  const { theme, webhookUrl } = useSettings();
  const { tasks, addTask, updateTask, toggleDone, removeTask, executeTask } = useTasks();
  const [open, setOpen] = useState<Open>(null);
  const [burst, setBurst] = useState(0);

  // Reminders keeps finished items below the open ones.
  const ordered = useMemo(() => [...tasks.filter((t) => !t.done), ...tasks.filter((t) => t.done)], [tasks]);
  const remaining = tasks.length - tasks.filter((t) => t.done).length;
  const activeRuns = tasks.filter(needsRunPolling).length;
  const editing = open?.kind === 'task' ? (tasks.find((t) => t.id === open.id) ?? null) : null;

  // Tapping a local notification opens that task's summary sheet.
  useEffect(() => {
    void Notifications.getLastNotificationResponseAsync().then((res) => {
      const id = taskIdFrom(res);
      if (id) setOpen({ kind: 'task', id });
    });
    const sub = Notifications.addNotificationResponseReceivedListener((res) => {
      const id = taskIdFrom(res);
      if (id) setOpen({ kind: 'task', id });
    });
    return () => sub.remove();
  }, []);

  const run = async (id: string, draft?: { title: string; prompt: string }) => {
    if (!isWebhookUrl(webhookUrl)) {
      Alert.alert('Connect ASTER first', 'Paste your ASTER webhook URL in Settings so tasks know where to go.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open Settings', onPress: () => setOpen({ kind: 'settings' }) },
      ]);
      return;
    }
    const result = await executeTask(id, webhookUrl, draft);
    if (result.ok) {
      setBurst((n) => n + 1);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  };

  return (
    <View style={styles.fill}>
      <Backdrop />
      <SafeAreaView style={styles.fill} edges={['top']}>
        <View style={styles.toolbar}>
          <Pressable onPress={() => setOpen({ kind: 'settings' })} hitSlop={8} accessibilityRole="button" accessibilityLabel="Settings">
            <Glass style={styles.roundButton} interactive>
              <Icon name="settings" size={19} color={theme.ink} />
            </Glass>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          <Text style={[styles.largeTitle, { color: theme.ink }]} accessibilityRole="header">
            Tasks
          </Text>
          <Text style={[styles.subtitle, { color: theme.secondary }]}>
            {remaining === 0 ? 'All clear' : `${remaining} to do`}
            {activeRuns > 0 ? ` · ${activeRuns} running` : ''}
          </Text>

          {ordered.length > 0 ? (
            <Glass style={styles.list}>
              {ordered.map((task, i) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  last={i === ordered.length - 1}
                  onPress={() => setOpen({ kind: 'task', id: task.id })}
                  onToggleDone={() => {
                    void Haptics.selectionAsync();
                    toggleDone(task.id);
                  }}
                  onExecute={() => void run(task.id)}
                  onDelete={() => removeTask(task.id)}
                />
              ))}
            </Glass>
          ) : (
            <View style={styles.empty}>
              <Text style={[styles.emptyTitle, { color: theme.ink }]}>Nothing here yet</Text>
              <Text style={[styles.emptyBody, { color: theme.secondary }]}>
                Add a task, describe what ASTER should do, then swipe it right to send it off.
              </Text>
            </View>
          )}
        </ScrollView>

        <SafeAreaView edges={['bottom']} style={styles.footer} pointerEvents="box-none">
          <Pressable onPress={() => setOpen({ kind: 'new' })} accessibilityRole="button">
            {({ pressed }) => (
              <Glass style={[styles.newPill, pressed && styles.pressed]} interactive>
                <View style={[styles.plus, { backgroundColor: theme.accent }]}>
                  <Icon name="add" size={15} color={theme.accentInk} />
                </View>
                <Text style={[styles.newText, { color: theme.ink }]}>New Task</Text>
              </Glass>
            )}
          </Pressable>
        </SafeAreaView>
      </SafeAreaView>

      {open?.kind === 'new' && (
        <TaskSheet task={null} onClose={() => setOpen(null)} onSave={(title, prompt) => addTask(title, prompt)} />
      )}
      {open?.kind === 'task' && editing && (
        <TaskSheet
          key={editing.id}
          task={editing}
          onClose={() => setOpen(null)}
          onSave={(title, prompt) => updateTask(editing.id, clean(title, prompt, editing.title))}
          onRun={(title, prompt) => {
            setOpen(null);
            void run(editing.id, clean(title, prompt, editing.title));
          }}
          onDelete={() => {
            setOpen(null);
            removeTask(editing.id);
          }}
        />
      )}
      {open?.kind === 'settings' && <SettingsSheet onClose={() => setOpen(null)} />}

      {burst > 0 && <MascotBurst key={burst} />}
    </View>
  );
}

function clean(title: string, prompt: string, fallbackTitle: string) {
  return { title: title.trim() || fallbackTitle, prompt: prompt.trim() };
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  toolbar: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 16, paddingTop: 4 },
  roundButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: 16, paddingBottom: 140 },
  largeTitle: { fontSize: 34, fontWeight: '700', letterSpacing: 0.37, marginTop: 4, marginLeft: 4 },
  subtitle: { fontSize: 15, marginTop: 2, marginBottom: 16, marginLeft: 4, letterSpacing: -0.2 },
  list: { borderRadius: 24, overflow: 'hidden' },
  empty: { alignItems: 'center', paddingTop: 96, paddingHorizontal: 32, gap: 6 },
  emptyTitle: { fontSize: 20, fontWeight: '600', letterSpacing: -0.4 },
  emptyBody: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', paddingBottom: 12 },
  newPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 52,
    paddingLeft: 12,
    paddingRight: 22,
    borderRadius: 999,
  },
  pressed: { transform: [{ scale: 0.97 }] },
  plus: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  newText: { fontSize: 17, fontWeight: '600', letterSpacing: -0.4 },
});
