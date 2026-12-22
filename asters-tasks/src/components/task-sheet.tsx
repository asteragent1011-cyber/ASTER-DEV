import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Sheet } from '@/components/sheet';
import { useTheme } from '@/state/settings';
import { summarizeOutput, type Task } from '@/state/tasks';

interface TaskSheetProps {
  /** The task being edited, or null for a new one. */
  task: Task | null;
  onClose: () => void;
  onSave: (title: string, prompt: string) => void;
  onRun?: (title: string, prompt: string) => void;
  onDelete?: () => void;
}

function statusHeading(task: Task): string | null {
  if (task.runStatus === 'completed') return 'Done · What ASTER did';
  if (task.runStatus === 'waiting') return 'Waiting for you in ASTER';
  if (task.runStatus === 'running') return 'ASTER is working on this…';
  if (task.runStatus === 'queued') return 'Queued on ASTER…';
  if (task.runStatus === 'failed' || task.runStatus === 'cancelled' || task.runStatus === 'missed') {
    return `Run ${task.runStatus}`;
  }
  if (task.status === 'running') return 'Sending to ASTER…';
  if (task.status === 'sent') return 'Sent to ASTER';
  if (task.status === 'failed') return 'Could not send';
  return null;
}

function formatTime(ts: number | undefined): string | null {
  if (!ts) return null;
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return null;
  }
}

/** Mounted fresh for each open (keyed by the caller), so the draft starts from the task. */
export function TaskSheet({ task, onClose, onSave, onRun, onDelete }: TaskSheetProps) {
  const theme = useTheme();
  const [title, setTitle] = useState(task?.title ?? '');
  const [prompt, setPrompt] = useState(task?.prompt ?? '');

  const save = () => {
    if (title.trim() || prompt.trim()) onSave(title, prompt);
    onClose();
  };

  const heading = task ? statusHeading(task) : null;
  const summary = summarizeOutput(task?.output);
  const fullOutput = task?.output?.trim();
  const showFullSeparately = Boolean(fullOutput && summary && fullOutput !== summary);
  const sentLabel = formatTime(task?.sentAt);
  const finishedLabel = formatTime(task?.finishedAt);

  return (
    <Sheet visible title={task ? 'Details' : 'New Task'} onCancel={onClose} onDone={save}>
      {task && heading && (
        <Glass style={styles.resultCard}>
          <View style={styles.resultHeader}>
            <Icon
              name={
                task.status === 'failed' || task.runStatus === 'failed' || task.runStatus === 'waiting'
                  ? 'error'
                  : task.runStatus === 'completed'
                    ? 'sparkles'
                    : 'sent'
              }
              size={15}
              color={
                task.status === 'failed' || task.runStatus === 'failed' || task.runStatus === 'waiting'
                  ? theme.danger
                  : theme.accentText
              }
            />
            <Text
              style={[
                styles.resultTitle,
                {
                  color:
                    task.status === 'failed' || task.runStatus === 'failed'
                      ? theme.danger
                      : theme.ink,
                },
              ]}>
              {heading}
            </Text>
          </View>

          {(sentLabel || finishedLabel) && (
            <Text style={[styles.resultMeta, { color: theme.tertiary }]}>
              {[sentLabel && `Sent ${sentLabel}`, finishedLabel && `Finished ${finishedLabel}`]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          )}

          {summary && (
            <View style={[styles.summaryBlock, { borderTopColor: theme.hairline }]}>
              <Text style={[styles.sectionTag, { color: theme.tertiary }]}>SUMMARY</Text>
              <Text selectable style={[styles.summaryText, { color: theme.ink }]}>
                {summary}
              </Text>
            </View>
          )}

          {showFullSeparately && (
            <View style={[styles.summaryBlock, { borderTopColor: theme.hairline }]}>
              <Text style={[styles.sectionTag, { color: theme.tertiary }]}>FULL REPORT</Text>
              <Text selectable style={[styles.reportText, { color: theme.secondary }]}>
                {fullOutput}
              </Text>
            </View>
          )}

          {task.runStatus === 'waiting' && task.attention && (
            <Text selectable style={[styles.reportText, { color: theme.ink }]}>
              {task.attention}
            </Text>
          )}

          {task.error && (
            <Text selectable style={[styles.reportText, { color: theme.danger }]}>
              {task.error}
            </Text>
          )}

          {!summary && !task.error && !task.attention && (
            <Text style={[styles.reportText, { color: theme.secondary }]}>
              Track live output in ASTER on your computer under Automations → Webhooks (or in your bot&apos;s chat).
            </Text>
          )}
        </Glass>
      )}

      <Glass style={styles.card}>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Title"
          placeholderTextColor={theme.tertiary}
          autoFocus={!task}
          returnKeyType="next"
          style={[styles.title, { color: theme.ink, borderBottomColor: theme.hairline }]}
        />
        <TextInput
          value={prompt}
          onChangeText={setPrompt}
          placeholder="Prompt for ASTER — describe exactly what it should do, with any links, files or context it needs."
          placeholderTextColor={theme.tertiary}
          multiline
          textAlignVertical="top"
          style={[styles.prompt, { color: theme.ink }]}
        />
      </Glass>

      {task && onRun && (
        <Pressable
          onPress={() => {
            onSave(title, prompt);
            onRun(title, prompt);
          }}
          accessibilityRole="button">
          {({ pressed }) => (
            <Glass style={[styles.pill, pressed && styles.pressed]} tint={theme.accent} interactive>
              <Icon name="sparkles" size={17} color={theme.accentInk} />
              <Text style={[styles.pillText, { color: theme.accentInk }]}>
                {task.runStatus === 'completed' || task.status === 'sent' ? 'Run Again with ASTER' : 'Run with ASTER'}
              </Text>
            </Glass>
          )}
        </Pressable>
      )}

      {task && onDelete && (
        <Pressable onPress={onDelete} accessibilityRole="button" style={styles.delete}>
          <Text style={[styles.deleteText, { color: theme.danger }]}>Delete Task</Text>
        </Pressable>
      )}

      {!task && (
        <Text style={[styles.hint, { color: theme.secondary }]}>
          Swipe a task right to hand it to ASTER. Swipe left to delete.
        </Text>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  resultCard: { borderRadius: 22, padding: 16, gap: 8 },
  resultHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  resultTitle: { fontSize: 15, fontWeight: '600', letterSpacing: -0.25 },
  resultMeta: { fontSize: 12 },
  summaryBlock: { paddingTop: 10, marginTop: 2, borderTopWidth: StyleSheet.hairlineWidth, gap: 4 },
  sectionTag: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
  summaryText: { fontSize: 15, lineHeight: 21, letterSpacing: -0.2 },
  reportText: { fontSize: 14, lineHeight: 20, letterSpacing: -0.15 },
  card: { borderRadius: 22 },
  title: {
    fontSize: 17,
    letterSpacing: -0.4,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  prompt: {
    fontSize: 16,
    lineHeight: 22,
    letterSpacing: -0.3,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    minHeight: 180,
  },
  pill: {
    borderRadius: 999,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pressed: { transform: [{ scale: 0.98 }] },
  pillText: { fontSize: 17, fontWeight: '600', letterSpacing: -0.4 },
  delete: { alignItems: 'center', paddingVertical: 8 },
  deleteText: { fontSize: 17, letterSpacing: -0.4 },
  hint: { fontSize: 13, textAlign: 'center', paddingHorizontal: 24 },
});
