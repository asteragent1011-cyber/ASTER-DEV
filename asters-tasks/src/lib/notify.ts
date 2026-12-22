import {
  AndroidImportance,
  IosAuthorizationStatus,
  getPermissionsAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
  type NotificationResponse,
} from 'expo-notifications';
import { Platform } from 'react-native';

import type { RunReport } from '@/lib/aster';

/**
 * Local notifications for finished runs. The phone notices a run finishing by
 * checking on it (src/state/tasks.tsx), then posts the notification itself, so
 * this works in Expo Go without a push server. The catch: the phone only
 * checks while the app is open or just backgrounded. A real server-sent push
 * belongs with pairing (see the TODO in src/lib/aster.ts).
 */

const CHANNEL = 'aster-runs';

// Show the banner even while the app is in front; that is when most runs finish.
setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

let ready: Promise<boolean> | null = null;

/** Asked once, the first time a task is sent, rather than on launch. */
export function ensureNotificationPermission(): Promise<boolean> {
  ready ??= (async () => {
    try {
      if (Platform.OS === 'android') {
        // Android 13 only shows the permission prompt once a channel exists.
        await setNotificationChannelAsync(CHANNEL, {
          name: 'Finished tasks',
          importance: AndroidImportance.HIGH,
        });
      }
      const current = await getPermissionsAsync();
      if (current.granted || current.ios?.status === IosAuthorizationStatus.PROVISIONAL) return true;
      if (!current.canAskAgain) return false;
      const asked = await requestPermissionsAsync();
      return asked.granted || asked.ios?.status === IosAuthorizationStatus.PROVISIONAL;
    } catch {
      return false;
    }
  })();
  return ready;
}

/** One notification per finished (or stuck) run. Tapping it opens the task. */
export async function notifyRun(task: { id: string; title: string }, run: RunReport): Promise<void> {
  if (!(await ensureNotificationPermission())) return;
  const { title, body } = describe(task.title, run);
  try {
    await scheduleNotificationAsync({
      content: { title, body, data: { taskId: task.id } },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
    });
  } catch {
    /* a missed banner is not worth surfacing; the row already shows the result */
  }
}

function describe(taskTitle: string, run: RunReport): { title: string; body: string } {
  switch (run.status) {
    case 'completed':
      return { title: `Done: ${taskTitle}`, body: firstLine(run.output) ?? 'ASTER finished. Tap to see what it did.' };
    case 'waiting':
      return { title: `ASTER needs you: ${taskTitle}`, body: firstLine(run.attention) ?? 'Open ASTER on your computer to answer.' };
    default:
      return { title: `Didn't finish: ${taskTitle}`, body: firstLine(run.error) ?? `The run ended as ${run.status}.` };
  }
}

function firstLine(text: string | undefined): string | undefined {
  const line = text?.trim().split('\n').find((l) => l.trim());
  return line ? line.trim().slice(0, 160) : undefined;
}

/** The task id a notification tap points at, if any. */
export function taskIdFrom(response: NotificationResponse | null | undefined): string | undefined {
  const id = response?.notification.request.content.data?.taskId;
  return typeof id === 'string' ? id : undefined;
}
