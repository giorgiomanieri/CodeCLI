import fsp from 'node:fs/promises';

/** Bytes before the point reached that must be unchanged for the file to count as only grown. */
const FINGERPRINT_BYTES = 512;
const CHUNK_BYTES = 4 * 1024 * 1024;

type ReadState = {
  /** Where the next read starts: just after the last complete line. */
  offset: number;
  fingerprint: Buffer;
};

export type JsonlTail = {
  /** False when the lines are the whole file: the first read, or a file that did not just grow. */
  appended: boolean;
  lines: string[];
  /** A last line without its newline, which may be half-written. It is read again the next time. */
  partial: string;
  state: ReadState;
};

async function readRange(handle: fsp.FileHandle, start: number, end: number): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(Math.max(0, end - start));
  let filled = 0;
  while (filled < buffer.length) {
    const { bytesRead } = await handle.read(buffer, filled, Math.min(CHUNK_BYTES, buffer.length - filled), start + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return buffer.subarray(0, filled);
}

/**
 * Reads the lines a JSONL file gained since `previous`, or all of them. Transcripts reach hundreds of
 * megabytes and grow by a line at a time, so reading them whole at each line is what kept the chat
 * behind the terminal. Used by the Claude history reader and session synchronizer.
 */
export async function readJsonlTail(filePath: string, previous?: ReadState): Promise<JsonlTail> {
  const handle = await fsp.open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    const fingerprintOf = (offset: number) => readRange(handle, Math.max(0, offset - FINGERPRINT_BYTES), offset);
    const appended = previous !== undefined
      && size >= previous.offset
      && (await fingerprintOf(previous.offset)).equals(previous.fingerprint);

    const lines: string[] = [];
    let offset = appended ? previous.offset : 0;
    let position = offset;
    // What was read after the last newline, in pieces: one line can be many chunks long.
    let pending: Buffer[] = [];
    while (position < size) {
      const chunk = await readRange(handle, position, Math.min(size, position + CHUNK_BYTES));
      if (chunk.length === 0) break;
      let lineStart = 0;
      for (let newline = chunk.indexOf(10); newline !== -1; newline = chunk.indexOf(10, lineStart)) {
        const end = chunk.subarray(lineStart, newline);
        lines.push((pending.length > 0 ? Buffer.concat([...pending, end]) : end).toString('utf8'));
        pending = [];
        lineStart = newline + 1;
        offset = position + lineStart;
      }
      if (lineStart < chunk.length) pending.push(chunk.subarray(lineStart));
      position += chunk.length;
    }
    return { appended, lines, partial: Buffer.concat(pending).toString('utf8'), state: { offset, fingerprint: await fingerprintOf(offset) } };
  } finally {
    await handle.close();
  }
}
