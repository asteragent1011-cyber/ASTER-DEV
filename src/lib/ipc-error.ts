/** Electron wraps errors thrown in an ipcMain handler as
 *  "Error invoking remote method '<channel>': Error: <message>". Only the
 *  message is meant for people. */
const IPC_REJECTION = /^Error invoking remote method ['"][^'"\r\n]+['"]:\s*(?:Error:\s*)?/i;

export function stripIpcPrefix(text: string): string {
  return text.replace(IPC_REJECTION, "");
}

export function ipcErrorMessage(error: unknown): string {
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return stripIpcPrefix(typeof message === "string" ? message : String(error));
}
