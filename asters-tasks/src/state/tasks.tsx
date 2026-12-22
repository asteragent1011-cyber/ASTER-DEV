import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { fetchRun, isFinished, sendTaskToAster, type RunStatus, type SendResult } from '@/lib/aster';
import { ensureNotificationPermission, notifyRun } from '@/lib/notify';
import { useSettings } from '@/state/settings';

const KEY = 'aster-tasks/tasks/v1';
/** How often an unfinished run is checked while the app is open. */
const POLL_MS = 4_000;

/** Delivery, as the phone saw it: never sent, sending, accepted, or refused. */
export type TaskStatus = 'todo' | 'running' | 'sent' | 'failed';

export interface Task {
  id: string;
  title: string;
  /** The detailed prompt ASTER receives. */
  prompt: string;
  done: boolean;
  status: TaskStatus;
  error?: string;
  createdAt: number;
  sentAt?: number;
  /** The run ASTER started for this task, as last read back from the server. */
  runId?: string;
  runStatus?: RunStatus;
  /** ASTER's report of what it did, once the run has finished. */
  output?: string;
  /** What the run is waiting on — usually an approval on the desktop. */
  attention?: string;
  startedAt?: number;
  finishedAt?: number;
  /** The server no longer knows this run (or predates run lookup); stop asking. */
  runLost?: boolean;
}

interface TasksValue {
  tasks: Task[];
  addTask: (title: string, prompt: string) => void;
  updateTask: (id: string, patch: Partial<Pick<Task, 'title' | 'prompt'>>) => void;
  toggleDone: (id: string) => void;
  removeTask: (id: string) => void;
  /** `draft` carries edits made in the same gesture, before state has caught up. */
  executeTask: (id: string, webhookUrl: string, draft?: Pick<Task, 'title' | 'prompt'>) => Promise<SendResult>;
}

const TasksContext = createContext<TasksValue | null>(null);

function load(raw: string | null): Task[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value
      .filter((t): t is Task => t && typeof t.id === 'string' && typeof t.title === 'string')
      // A send that was in flight when the app closed never got its answer.
      .map((t) => (t.status === 'running' ? { ...t, status: 'todo' } : t));
  } catch {
    return [];
  }
}

/** A run still worth asking about. */
export function needsRunPolling(task: Task): task is Task & { runId: string; runStatus: RunStatus } {
  return Boolean(task.runId && task.runStatus && !task.runLost && !isFinished(task.runStatus));
}

/** The gist of a report for a row or a banner: its first paragraph, without
 *  markdown markers, capped so it reads at a glance. */
export function summarizeOutput(output: string | undefined): string | undefined {
  const paragraph = output?.trim().split(/\n\s*\n/)[0];
  if (!paragraph) return undefined;
  const plain = paragraph
    .split('\n')
    .map((line) => line.replace(/^\s*(#{1,6}\s+|[-*•]\s+|\d+[.)]\s+|>\s*)/, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\*\*|__|`/g, '');
  return plain.length > 280 ? `${plain.slice(0, 279).trimEnd()}…` : plain;
}

export function TasksProvider({ children }: { children: ReactNode }) {
  const { webhookUrl } = useSettings();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loaded, setLoaded] = useState(false);
  // The poller reads the latest list without restarting on every edit.
  const latest = useRef(tasks);
  useEffect(() => {
    latest.current = tasks;
  }, [tasks]);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => setTasks(load(raw)))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (loaded) void AsyncStorage.setItem(KEY, JSON.stringify(tasks));
  }, [tasks, loaded]);

  const patch = useCallback((id: string, change: Partial<Task>) => {
    setTasks((all) => all.map((t) => (t.id === id ? { ...t, ...change } : t)));
  }, []);

  const anyFollowing = tasks.some(needsRunPolling);

  // Follow every unfinished run while the app is in front, and check at once
  // when it comes back. A run that finishes ticks its task off and notifies;
  // one that stops to wait for an approval notifies once, too.
  useEffect(() => {
    if (!loaded || !anyFollowing || !webhookUrl) return;
    let busy = false;
    const check = async () => {
      if (busy || AppState.currentState !== 'active') return;
      busy = true;
      try {
        await Promise.all(
          latest.current.filter(needsRunPolling).map(async (task) => {
            const result = await fetchRun(webhookUrl, task.runId);
            if (!result.ok) {
              if (result.gone) patch(task.id, { runLost: true });
              return; // offline or the computer is asleep: try again next tick
            }
            const run = result.run;
            if (run.status === task.runStatus && run.attention === task.attention) return;
            const finished = isFinished(run.status);
            patch(task.id, {
              runStatus: run.status,
              output: run.output,
              attention: run.attention,
              startedAt: run.startedAt,
              finishedAt: run.finishedAt,
              ...(run.status === 'completed' ? { done: true } : {}),
              ...(finished && run.status !== 'completed'
                ? { status: 'failed' as const, error: run.error ?? `The run ended as ${run.status}` }
                : {}),
            });
            if (finished || (run.status === 'waiting' && task.runStatus !== 'waiting')) {
              void notifyRun(task, run);
            }
          }),
        );
      } finally {
        busy = false;
      }
    };
    void check();
    const timer = setInterval(() => void check(), POLL_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [loaded, anyFollowing, webhookUrl, patch]);

  const addTask = useCallback((title: string, prompt: string) => {
    const now = Date.now();
    const task: Task = {
      id: `t${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      title: title.trim() || 'New task',
      prompt: prompt.trim(),
      done: false,
      status: 'todo',
      createdAt: now,
    };
    setTasks((all) => [...all, task]);
  }, []);

  const updateTask = useCallback<TasksValue['updateTask']>((id, change) => patch(id, change), [patch]);

  const toggleDone = useCallback((id: string) => {
    setTasks((all) => all.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
  }, []);

  const removeTask = useCallback((id: string) => {
    setTasks((all) => all.filter((t) => t.id !== id));
  }, []);

  const executeTask = useCallback(
    async (id: string, webhookUrl: string, draft?: Pick<Task, 'title' | 'prompt'>): Promise<SendResult> => {
      const found = tasks.find((t) => t.id === id);
      if (!found) return { ok: false, error: 'Task not found' };
      const task = draft ? { ...found, ...draft } : found;
      // A re-run starts over: the old report belongs to the old run.
      patch(id, {
        status: 'running',
        error: undefined,
        done: false,
        runId: undefined,
        runStatus: undefined,
        output: undefined,
        attention: undefined,
        startedAt: undefined,
        finishedAt: undefined,
        runLost: undefined,
      });
      const result = await sendTaskToAster(webhookUrl, task);
      patch(
        id,
        result.ok
          ? { status: 'sent', sentAt: Date.now(), runId: result.runId, runStatus: result.runId ? 'queued' : undefined }
          : { status: 'failed', error: result.error },
      );
      if (result.ok) void ensureNotificationPermission();
      return result;
    },
    [tasks, patch],
  );

  const value = useMemo(
    () => ({ tasks, addTask, updateTask, toggleDone, removeTask, executeTask }),
    [tasks, addTask, updateTask, toggleDone, removeTask, executeTask],
  );
  return <TasksContext.Provider value={value}>{children}</TasksContext.Provider>;
}

export function useTasks(): TasksValue {
  const ctx = useContext(TasksContext);
  if (!ctx) throw new Error('useTasks must be used inside TasksProvider');
  return ctx;
}
