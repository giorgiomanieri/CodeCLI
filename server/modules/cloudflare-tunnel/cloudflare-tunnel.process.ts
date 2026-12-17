type TunnelChild = {
  pid?: number;
  stdout: { on(event: 'data', listener: (chunk: Buffer) => void): unknown } | null;
  stderr: { on(event: 'data', listener: (chunk: Buffer) => void): unknown } | null;
  on(event: 'close' | 'error', listener: (detail: unknown) => void): unknown;
  kill(): boolean;
};

type TunnelProcessDependencies = {
  spawn: (command: string, args: string[], environment: NodeJS.ProcessEnv) => TunnelChild;
  /** Runs something later; the answer cancels it. */
  schedule: (run: () => void, ms: number) => () => void;
  /** The process of an earlier server that may still run, kept on disk. */
  readPid: () => number | null;
  savePid: (pid: number | null) => void;
  isOwnProcess: (pid: number) => Promise<boolean>;
  killPid: (pid: number) => void;
};

const FIRST_RESTART_MS = 1_000;
const LAST_RESTART_MS = 60_000;

/**
 * Keeps one `cloudflared` process running until it is stopped. Used by the
 * module's composition to run the tunnel the service set up.
 */
export function createTunnelProcess({ spawn, schedule, readPid, savePid, isOwnProcess, killPid }: TunnelProcessDependencies) {
  let child: TunnelChild | null = null;
  let isWanted = false;
  // Each start and stop takes a number: one overtaken by the next does nothing more.
  let lastTurn = 0;
  let cancelRestart: (() => void) | null = null;
  let restartMs = FIRST_RESTART_MS;
  let lastError: string | undefined;
  // cloudflared keeps several connections; the address works while one is up.
  const connections = new Set<string>();

  const readLine = (line: string) => {
    const index = /connIndex=(\d+)/.exec(line)?.[1];
    if (index !== undefined && line.includes('Registered tunnel connection')) {
      connections.add(index);
      restartMs = FIRST_RESTART_MS;
      lastError = undefined;
    } else if (index !== undefined && /Unregistered tunnel connection|Retrying connection|Serve tunnel error|Connection terminated/.test(line)) {
      connections.delete(index);
    }
    if (connections.size === 0 && / ERR /.test(` ${line}`)) lastError = line.replace(/^.*?ERR /, '').slice(0, 300);
  };

  function launch(command: string, args: string[], environment: NodeJS.ProcessEnv): void {
    const started = spawn(command, args, environment);
    child = started;
    savePid(started.pid ?? null);
    // One for each stream, or a line in pieces would mix with the other's.
    const createReader = () => {
      let rest = '';
      return (chunk: Buffer) => {
        const lines = (rest + chunk.toString('utf8')).split('\n');
        rest = lines.pop() ?? '';
        lines.forEach(readLine);
      };
    };
    started.stdout?.on('data', createReader());
    started.stderr?.on('data', createReader());
    let isOver = false;
    const onEnd = () => {
      if (isOver) return;
      isOver = true;
      if (child !== started) return;
      child = null;
      connections.clear();
      savePid(null);
      if (!isWanted) return;
      cancelRestart = schedule(() => {
        cancelRestart = null;
        launch(command, args, environment);
      }, restartMs);
      restartMs = Math.min(restartMs * 2, LAST_RESTART_MS);
    };
    started.on('close', onEnd);
    started.on('error', (error) => {
      lastError = error instanceof Error ? error.message : String(error);
      onEnd();
    });
  }

  async function end(): Promise<void> {
    isWanted = false;
    cancelRestart?.();
    cancelRestart = null;
    restartMs = FIRST_RESTART_MS;
    lastError = undefined;
    const running = child;
    if (!running) return;
    await new Promise<void>((resolve) => {
      running.on('close', () => resolve());
      running.kill();
      // A process that does not end must not hold the server's shutdown.
      schedule(resolve, 3_000);
    });
  }

  return {
    async start(command: string, args: string[], environment: NodeJS.ProcessEnv): Promise<void> {
      lastTurn += 1;
      const turn = lastTurn;
      await end();
      if (turn !== lastTurn) return;
      isWanted = true;
      const leftover = readPid();
      // The number may have passed to another program since.
      if (leftover !== null && await isOwnProcess(leftover)) killPid(leftover);
      if (turn === lastTurn) launch(command, args, environment);
    },
    async stop(): Promise<void> {
      lastTurn += 1;
      await end();
    },
    getState: (): 'stopped' | 'connecting' | 'connected' => {
      if (!isWanted) return 'stopped';
      return connections.size > 0 ? 'connected' : 'connecting';
    },
    getLastError: () => lastError,
  };
}
