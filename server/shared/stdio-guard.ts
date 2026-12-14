/**
 * Logging must never kill the server. When the desktop app keeps the server on after quitting
 * (or crashes), the pipes behind stdout/stderr close and every console.log then fails with
 * EPIPE; with no 'error' listener on the stream that error is thrown and the process exits,
 * taking every terminal with it. The write is simply lost instead.
 */
export function guardStdioAgainstBrokenPipe(
  streams: NodeJS.WritableStream[] = [process.stdout, process.stderr],
): void {
  for (const stream of streams) {
    stream.on('error', () => {
      // A broken or closed stdout/stderr: nothing to write to, nothing to report it on.
    });
  }
}
