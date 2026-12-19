/** Electron wraps errors thrown in an ipcMain handler as
 *  "Error invoking remote method '<channel>': Error: <message>". Only the
 *  message is meant for people. */
const IPC_REJECTION = /^Error invoking remote method ['"][^'"\r\n]+['"]:\s*(?:Error:\s*)?/i;

export function ipcErrorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(IPC_REJECTION, "");
}
