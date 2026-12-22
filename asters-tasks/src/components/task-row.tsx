import * as Haptics from 'expo-haptics';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Icon } from '@/components/icon';
import { useTheme } from '@/state/settings';
import { summarizeOutput, type Task } from '@/state/tasks';

/** How far a row must travel before letting go commits the action. */
const COMMIT = 96;
const SPRING = { damping: 20, stiffness: 220 };

interface TaskRowProps {
  task: Task;
  last: boolean;
  onPress: () => void;
  onToggleDone: () => void;
  onExecute: () => void;
  onDelete: () => void;
}

export function TaskRow({ task, last, onPress, onToggleDone, onExecute, onDelete }: TaskRowProps) {
  const theme = useTheme();
  const x = useSharedValue(0);
  const armed = useSharedValue(0);

  const tick = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

  const pan = usePanGesture({
    // Horizontal only, so the list still scrolls under a vertical drag.
    activeOffsetX: [-14, 14],
    failOffsetY: [-10, 10],
    onUpdate: (e) => {
      x.value = e.translationX;
      const next = e.translationX > COMMIT ? 1 : e.translationX < -COMMIT ? -1 : 0;
      if (next !== armed.value) {
        armed.value = next;
        if (next !== 0) scheduleOnRN(tick);
      }
    },
    onDeactivate: () => {
      if (armed.value === 1) scheduleOnRN(onExecute);
      if (armed.value === -1) {
        x.value = withTiming(-500, { duration: 200 }, () => scheduleOnRN(onDelete));
      } else {
        x.value = withSpring(0, SPRING);
      }
      armed.value = 0;
    },
  });

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  // Each track is only as wide as the gap the row leaves, so it never shows
  // through the translucent row itself.
  const runTrack = useAnimatedStyle(() => ({ width: Math.max(x.value, 0) }));
  const runIcon = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(x.value, [0, COMMIT, COMMIT + 40], [0.6, 1.15, 1.25], 'clamp') }],
  }));
  const deleteTrack = useAnimatedStyle(() => ({ width: Math.max(-x.value, 0) }));

  const activeRun =
    task.status === 'running' || task.runStatus === 'queued' || task.runStatus === 'running';
  const summaryPreview = task.done || task.runStatus === 'completed' ? summarizeOutput(task.output) : undefined;
  const preview =
    task.runStatus === 'waiting' && task.attention
      ? `Needs input: ${task.attention}`
      : summaryPreview ?? (task.prompt || undefined);

  return (
    <View>
      <Animated.View style={[styles.track, styles.trackStart, { backgroundColor: theme.accent }, runTrack]}>
        <Animated.View style={[styles.trackLabel, runIcon]}>
          <Icon name="sparkles" size={18} color={theme.accentInk} />
          <Text style={[styles.trackText, { color: theme.accentInk }]}>Run</Text>
        </Animated.View>
      </Animated.View>
      <Animated.View
        style={[styles.track, styles.trackEnd, { backgroundColor: theme.danger }, deleteTrack]}>
        <Icon name="trash" size={18} color="#ffffff" />
      </Animated.View>

      <GestureDetector gesture={pan}>
        <Animated.View style={rowStyle}>
          <Pressable
            onPress={onPress}
            accessibilityRole="button"
            accessibilityHint="Opens the task. Swipe right to send it to ASTER, left to delete."
            accessibilityActions={[{ name: 'activate' }, { name: 'magicTap', label: 'Run with ASTER' }]}
            onAccessibilityAction={(e) => e.nativeEvent.actionName === 'magicTap' && onExecute()}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.hairline }]}>
            <Pressable
              onPress={onToggleDone}
              hitSlop={10}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: task.done }}
              style={[
                styles.circle,
                { borderColor: task.done ? theme.accent : theme.tertiary },
                task.done && { backgroundColor: theme.accent },
              ]}>
              {task.done && <Icon name="check" size={12} color={theme.accentInk} />}
            </Pressable>

            <View style={[styles.body, !last && { borderBottomColor: theme.hairline, borderBottomWidth: StyleSheet.hairlineWidth }]}>
              <View style={styles.text}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.title,
                    { color: task.done ? theme.tertiary : theme.ink },
                    task.done && styles.titleDone,
                  ]}>
                  {task.title}
                </Text>
                {!!preview && (
                  <Text numberOfLines={1} style={[styles.preview, { color: theme.secondary }]}>
                    {preview}
                  </Text>
                )}
              </View>
              <View style={styles.status}>
                {activeRun ? (
                  <ActivityIndicator size="small" color={theme.secondary} />
                ) : task.status === 'failed' || task.runStatus === 'failed' || task.runStatus === 'waiting' ? (
                  <Icon name="error" size={16} color={theme.danger} />
                ) : task.runStatus === 'completed' ? (
                  <Icon name="sparkles" size={14} color={theme.accentText} />
                ) : task.status === 'sent' ? (
                  <Icon name="sent" size={14} color={theme.accentText} />
                ) : null}
              </View>
            </View>
          </Pressable>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  trackStart: { left: 0, paddingLeft: 22 },
  trackEnd: { right: 0, paddingRight: 22, justifyContent: 'flex-end' },
  trackLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  trackText: { fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16 },
  circle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 12,
    paddingVertical: 12,
    paddingRight: 16,
    minHeight: 56,
  },
  text: { flex: 1, gap: 2 },
  title: { fontSize: 17, letterSpacing: -0.4 },
  titleDone: { textDecorationLine: 'line-through' },
  preview: { fontSize: 14, letterSpacing: -0.15 },
  status: { marginLeft: 8, minWidth: 18, alignItems: 'flex-end' },
});
