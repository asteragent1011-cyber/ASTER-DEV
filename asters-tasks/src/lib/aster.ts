/**
 * The one place the app talks to ASTER.
 *
 * Today a task is delivered to an ASTER webhook: the desktop app mints a URL
 * (`http(s)://host:port/hooks/wh_…/<secret>`) bound to one bot, and every POST
 * to it starts a run with the payload as context. The server answers 202 with
 * the run's id, and `GET <url>/runs/<id>` on the same URL reads that run back:
 * its status, and once it finishes, ASTER's report of what it did.
 *
 * TODO(pairing): replace the pasted webhook URL with proper device pairing
 * (`pnpm pair` / the companion flow) so the phone can pick a bot and get a
 * real push from the server instead of checking while the app is open.
 */

export interface OutgoingTask {
  id: string;
  title: string;
  prompt: string;
}

/** `runId` is absent only when the webhook posts to chat instead of running. */
export type SendResult = { ok: true; runId?: string } | { ok: false; error: string };

/** The server's run lifecycle (server/routines.ts RoutineRunStatus). */
export type RunStatus = 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled' | 'missed';

const RUN_STATUSES: readonly RunStatus[] = ['queued', 'running', 'waiting', 'completed', 'failed', 'cancelled', 'missed'];

export function isFinished(status: RunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled' || status === 'missed';
}

export interface RunReport {
  status: RunStatus;
  /** ASTER's own report of what it did, once the run has finished. */
  output?: string;
  error?: string;
  /** What the run is waiting on — usually an approval on the desktop. */
  attention?: string;
  startedAt?: number;
  finishedAt?: number;
}

/** `gone` means the server no longer knows the run (or predates run lookup). */
export type RunLookup = { ok: true; run: RunReport } | { ok: false; gone: boolean; error: string };

const WEBHOOK_URL = /^https?:\/\/[^/\s]+\/hooks\/wh_[A-Za-z0-9_-]+\/[^/\s]+$/;
const TIMEOUT_MS = 15_000;

export function isWebhookUrl(url: string): boolean {
  return WEBHOOK_URL.test(url.trim());
}

/** A phone can't reach the desktop's loopback address; say so before trying. */
export function isLoopbackUrl(url: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:|\/)/i.test(url.trim());
}

export async function sendTaskToAster(webhookUrl: string, task: OutgoingTask): Promise<SendResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(webhookUrl.trim(), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        // A retry is a new attempt, so it gets a new key; a network-level
        // resend of the same attempt is de-duplicated by the server.
        'idempotency-key': `${task.id}-${Date.now()}`,
      },
      body: JSON.stringify({
        title: task.title,
        prompt: task.prompt,
        taskId: task.id,
        source: 'aster-tasks',
      }),
      signal: controller.signal,
    });
    if (res.ok) {
      const body = await readJson(res);
      return { ok: true, runId: str(body?.runId) };
    }
    return { ok: false, error: str((await readJson(res))?.error) ?? `ASTER answered ${res.status}` };
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, error: 'ASTER did not answer in time' };
    return { ok: false, error: error instanceof Error ? error.message : 'Could not reach ASTER' };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchRun(webhookUrl: string, runId: string): Promise<RunLookup> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${webhookUrl.trim()}/runs/${encodeURIComponent(runId)}`, { signal: controller.signal });
    const body = await readJson(res);
    if (!res.ok) {
      return { ok: false, gone: res.status === 404 || res.status === 405, error: str(body?.error) ?? `ASTER answered ${res.status}` };
    }
    const status = body?.status;
    if (typeof status !== 'string' || !RUN_STATUSES.includes(status as RunStatus)) {
      return { ok: false, gone: false, error: 'ASTER sent a run status this app does not know' };
    }
    return {
      ok: true,
      run: {
        // SAFETY: checked against RUN_STATUSES just above.
        status: status as RunStatus,
        output: str(body?.output),
        error: str(body?.error),
        attention: str(body?.attention),
        startedAt: num(body?.startedAt),
        finishedAt: num(body?.finishedAt),
      },
    };
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, gone: false, error: 'ASTER did not answer in time' };
    return { ok: false, gone: false, error: error instanceof Error ? error.message : 'Could not reach ASTER' };
  } finally {
    clearTimeout(timer);
  }
}

async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await res.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  } catch {
    return null; // not JSON
  }
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
