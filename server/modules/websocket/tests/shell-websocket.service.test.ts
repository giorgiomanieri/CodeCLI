import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';

import { WebSocket } from 'ws';

import { claudeTranscriptExists, endSessionTerminalWhenIdle, handleShellConnection } from '@/modules/websocket/services/shell-websocket.service.js';
import { TRUST_DIALOG_RAW } from '@/modules/websocket/tests/tui-output.fixture.js';

const FRESH_SESSION_ID = '33333333-3333-4333-8333-333333333333';

function createFakeSocket() {
  const socket = new EventEmitter() as EventEmitter & {
    readyState: number;
    frames: string[];
    send: (data: string) => void;
  };
  socket.readyState = WebSocket.OPEN;
  socket.frames = [];
  socket.send = (data: string) => socket.frames.push(data);
  return socket;
}

function createFakePty() {
  let dataListener: ((data: string) => void) | null = null;
  let exitListener: ((event: { exitCode: number; signal?: number }) => void) | null = null;

  return {
    killed: false,
    onData(listener: (data: string) => void) {
      dataListener = listener;
      return { dispose: () => undefined };
    },
    onExit(listener: (event: { exitCode: number; signal?: number }) => void) {
      exitListener = listener;
      return { dispose: () => undefined };
    },
    emitData(data: string) {
      dataListener?.(data);
    },
    emitExit() {
      exitListener?.({ exitCode: 0 });
    },
    write() {},
    resize() {},
    kill() {
      this.killed = true;
    },
  };
}

test('a session turned to other settings ends its terminal at once when idle, else as soon as it is done', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pty = createFakePty();
  const socket = createFakeSocket();
  const sessionId = `end-when-idle-${Date.now()}`;
  handleShellConnection(socket as never, { resolveProviderSessionId: () => null, spawnPty: () => pty as never });
  socket.emit('message', JSON.stringify({
    type: 'init', projectPath: process.cwd(), sessionId, hasSession: false,
    provider: 'plain-shell', isPlainShell: true, initialCommand: 'test-command',
  }));

  let busy = true;
  assert.deepEqual(endSessionTerminalWhenIdle('another-session', () => false), { isWaiting: false });
  assert.deepEqual(endSessionTerminalWhenIdle(sessionId, () => busy), { isWaiting: true });
  t.mock.timers.tick(2_000);
  assert.equal(pty.killed, false);
  busy = false;
  t.mock.timers.tick(2_000);
  assert.equal(pty.killed, true);
  pty.emitExit();
});

test('a stale socket close cannot detach the socket that replaced it', () => {
  const pty = createFakePty();
  const dependencies = {
    resolveProviderSessionId: () => null,
    spawnPty: () => pty as never,
  };
  const initMessage = JSON.stringify({
    type: 'init',
    projectPath: process.cwd(),
    sessionId: `stale-close-${Date.now()}`,
    hasSession: false,
    provider: 'plain-shell',
    isPlainShell: true,
    initialCommand: 'test-command',
  });

  const firstSocket = createFakeSocket();
  handleShellConnection(firstSocket as never, dependencies);
  firstSocket.emit('message', initMessage);

  const replacementSocket = createFakeSocket();
  handleShellConnection(replacementSocket as never, dependencies);
  replacementSocket.emit('message', initMessage);
  replacementSocket.frames.length = 0;

  // This ordering reproduces a delayed close from a backgrounded mobile tab.
  firstSocket.emit('close');
  pty.emitData('output-after-stale-close');

  assert.equal(pty.killed, false);
  assert.equal(replacementSocket.frames.length, 1);
  assert.match(replacementSocket.frames[0], /output-after-stale-close/);

  pty.emitExit();
});

test('shell output detects and normalizes a wrapped authentication URL', () => {
  const pty = createFakePty();
  const socket = createFakeSocket();
  const dependencies = {
    resolveProviderSessionId: () => null,
    spawnPty: () => pty as never,
  };

  handleShellConnection(socket as never, dependencies);
  socket.emit(
    'message',
    JSON.stringify({
      type: 'init',
      projectPath: process.cwd(),
      sessionId: `wrapped-url-${Date.now()}`,
      hasSession: false,
      provider: 'plain-shell',
      isPlainShell: true,
      initialCommand: 'test-command',
    })
  );
  socket.frames.length = 0;

  pty.emitData("Continue in your browser: https://example.com/authorize?\ncode=abc\x1b[0m");

  const frames = socket.frames.map((frame) => JSON.parse(frame) as Record<string, unknown>);
  const authenticationFrame = frames.find((frame) => frame.type === 'auth_url');
  assert.deepEqual(authenticationFrame, {
    type: 'auth_url',
    url: 'https://example.com/authorize?code=abc',
    autoOpen: false,
  });

  pty.emitExit();
});

test('bypassPermissions launches claude with --dangerously-skip-permissions', () => {
  const spawnedCommands: string[] = [];
  const dependencies = {
    resolveProviderSessionId: () => null,
    spawnPty: (_shell: string, args: string | string[]) => {
      spawnedCommands.push(Array.isArray(args) ? args[args.length - 1] : args);
      return createFakePty() as never;
    },
  };

  const bypassSocket = createFakeSocket();
  handleShellConnection(bypassSocket as never, dependencies);
  bypassSocket.emit(
    'message',
    JSON.stringify({
      type: 'init',
      projectPath: process.cwd(),
      sessionId: `bypass-on-${Date.now()}`,
      hasSession: false,
      provider: 'claude',
      bypassPermissions: true,
    })
  );

  const defaultSocket = createFakeSocket();
  handleShellConnection(defaultSocket as never, dependencies);
  defaultSocket.emit(
    'message',
    JSON.stringify({
      type: 'init',
      projectPath: process.cwd(),
      sessionId: `bypass-off-${Date.now()}`,
      hasSession: false,
      provider: 'claude',
    })
  );

  assert.deepEqual(spawnedCommands, ['claude --dangerously-skip-permissions', 'claude']);
});

test('bypassPermissions carries through to resumed claude sessions', () => {
  const spawnedCommands: string[] = [];
  const dependencies = {
    resolveProviderSessionId: () => 'resumed-session-id',
    createSessionId: () => FRESH_SESSION_ID,
    spawnPty: (_shell: string, args: string | string[]) => {
      spawnedCommands.push(Array.isArray(args) ? args[args.length - 1] : args);
      return createFakePty() as never;
    },
  };

  const socket = createFakeSocket();
  handleShellConnection(socket as never, dependencies);
  socket.emit(
    'message',
    JSON.stringify({
      type: 'init',
      projectPath: process.cwd(),
      sessionId: `bypass-resume-${Date.now()}`,
      hasSession: true,
      provider: 'claude',
      bypassPermissions: true,
    })
  );

  assert.equal(spawnedCommands.length, 1);
  if (os.platform() !== 'win32') {
    assert.equal(
      spawnedCommands[0],
      `claude --resume "resumed-session-id" --dangerously-skip-permissions || claude --session-id "${FRESH_SESSION_ID}" --dangerously-skip-permissions`
    );
  }
});

test('a missing project directory is reported as an error frame and starts no pty', () => {
  const socket = createFakeSocket();
  let spawnCount = 0;
  const dependencies = {
    resolveProviderSessionId: () => null,
    spawnPty: () => {
      spawnCount += 1;
      return createFakePty() as never;
    },
  };

  handleShellConnection(socket as never, dependencies);
  socket.emit(
    'message',
    JSON.stringify({
      type: 'init',
      // A project row survives its directory being deleted or unmounted, so
      // this is what the Shell tab sends for a stale sidebar entry.
      projectPath: path.join(os.tmpdir(), `shell-missing-${Date.now()}`),
      sessionId: `missing-path-${Date.now()}`,
      hasSession: false,
      provider: 'plain-shell',
      isPlainShell: true,
    })
  );

  assert.equal(spawnCount, 0);
  assert.deepEqual(
    socket.frames.map((frame) => JSON.parse(frame) as Record<string, unknown>),
    [{ type: 'error', message: 'Invalid project path' }]
  );
});

type SpawnCall = { shell: string; args: string[]; command: string; env: Record<string, string | undefined> };

/**
 * Records every pty spawn. `codexCommandLine` stands in for the Codex install
 * resolver, so no test depends on the Codex installed on this machine; null
 * (no Codex found) launches a bare `codex`.
 */
function spawnRecorder(resumeSessionId: string | null = null, codexCommandLine: string[] | null = null) {
  const calls: SpawnCall[] = [];
  const dependencies = {
    resolveProviderSessionId: () => resumeSessionId,
    createSessionId: () => FRESH_SESSION_ID,
    resolveCodexCommandLine: () => codexCommandLine,
    spawnPty: (shell: string, args: string | string[], options?: { env?: Record<string, string | undefined> }) => {
      calls.push({
        shell,
        args: Array.isArray(args) ? args : [args],
        command: Array.isArray(args) ? args[args.length - 1] : args,
        env: options?.env ?? {},
      });
      return createFakePty() as never;
    },
  };
  return { calls, dependencies };
}

let launchCount = 0;

function launch(
  dependencies: ReturnType<typeof spawnRecorder>['dependencies'],
  init: Record<string, unknown>,
  projectPath = process.cwd()
) {
  const socket = createFakeSocket();
  handleShellConnection(socket as never, dependencies);
  launchCount += 1;
  socket.emit(
    'message',
    JSON.stringify({
      type: 'init',
      projectPath,
      sessionId: `scheme-${launchCount}-${Date.now()}`,
      hasSession: false,
      ...init,
    })
  );
  return socket;
}

type ClaudeConfigFixture = {
  configHome: string;
  home: string;
  projectPath: string;
  write: (filePath: string, contents: unknown) => void;
};

/**
 * Runs `body` against a throwaway CLAUDE_CONFIG_DIR, HOME and project folder,
 * so the user's real Claude config and app data folder never leak into (or
 * out of) the tests. `homeName` names the HOME folder, to test awkward paths.
 */
function withClaudeConfig(body: (fixture: ClaudeConfigFixture) => void, homeName = 'home') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-claude-theme-'));
  const configHome = path.join(root, 'config');
  const home = path.join(root, homeName);
  const projectPath = path.join(root, 'project');
  fs.mkdirSync(configHome, { recursive: true });
  fs.mkdirSync(projectPath, { recursive: true });
  const savedEnv = {
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
  };
  process.env.CLAUDE_CONFIG_DIR = configHome;
  // os.homedir() reads HOME on POSIX and USERPROFILE on Windows.
  process.env.HOME = home;
  process.env.USERPROFILE = home;

  const write = (filePath: string, contents: unknown) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, typeof contents === 'string' ? contents : JSON.stringify(contents));
  };

  try {
    body({ configHome, home, projectPath, write });
  } finally {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// The server-owned settings file a light launch points `--settings` at. The
// default fixture HOME has no quote in it, so bash quoting is a plain wrap.
const themeSettingsPath = (theme: string) =>
  path.join(os.homedir(), '.codecli', `claude-shell-theme-${theme}.json`);
const themeFlag = (theme: string) => ` --settings '${themeSettingsPath(theme)}'`;

// The flag outranks the user's own settings, so a dark Shell tab must not send
// one: it would turn a daltonized or ANSI theme back into the plain dark one.
test('a dark Shell tab launches claude exactly as before, whatever the user theme is', () => {
  withClaudeConfig(({ configHome, home, projectPath, write }) => {
    write(path.join(configHome, 'settings.json'), { theme: 'dark-daltonized' });
    const { calls, dependencies } = spawnRecorder('resumed-session-id');

    launch(dependencies, { provider: 'claude', colorScheme: 'dark' }, projectPath);
    launch(dependencies, { provider: 'claude', colorScheme: 'dark', bypassPermissions: true }, projectPath);
    launch(dependencies, { provider: 'claude', colorScheme: 'dark', hasSession: true }, projectPath);
    launch(dependencies, { provider: 'claude' }, projectPath);
    launch(dependencies, { provider: 'claude', colorScheme: 'sepia' }, projectPath);

    if (os.platform() !== 'win32') {
      assert.deepEqual(
        calls.map((call) => call.command),
        [
          'claude',
          'claude --dangerously-skip-permissions',
          `claude --resume "resumed-session-id" || claude --session-id "${FRESH_SESSION_ID}"`,
          'claude',
          'claude',
        ]
      );
    }
    assert.equal(calls[0].env.COLORFGBG, '15;0');
    assert.equal(calls[3].env.COLORFGBG, process.env.COLORFGBG);
    assert.equal(calls[4].env.COLORFGBG, process.env.COLORFGBG);
    assert.equal(fs.existsSync(path.join(home, '.codecli')), false, 'a dark launch writes no file');
  });
});

// Claude Code defaults to its dark theme whatever the terminal looks like, so a
// light Shell tab showed dark prompt bands until the launch carried a light one.
test('a light Shell tab swaps a dark Claude theme for its light variant', () => {
  const cases: Array<[string | undefined, string]> = [
    [undefined, 'light'],
    ['dark', 'light'],
    ['dark-daltonized', 'light-daltonized'],
    ['dark-ansi', 'light-ansi'],
  ];

  for (const [userTheme, expectedTheme] of cases) {
    withClaudeConfig(({ configHome, projectPath, write }) => {
      if (userTheme) {
        write(path.join(configHome, 'settings.json'), { theme: userTheme, verbose: true });
      }
      const { calls, dependencies } = spawnRecorder();

      launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);

      assert.equal(calls.length, 1);
      if (os.platform() !== 'win32') {
        assert.equal(calls[0].command, `claude${themeFlag(expectedTheme)}`, `user theme ${userTheme}`);
      }
      assert.deepEqual(JSON.parse(fs.readFileSync(themeSettingsPath(expectedTheme), 'utf8')), {
        theme: expectedTheme,
      });
      assert.equal(calls[0].env.COLORFGBG, '0;15');
    });
  }
});

test('a light Shell tab keeps a light, auto or custom theme the user chose', () => {
  for (const userTheme of ['light', 'light-daltonized', 'light-ansi', 'auto', 'custom:solarized']) {
    withClaudeConfig(({ configHome, projectPath, write }) => {
      write(path.join(configHome, 'settings.json'), { theme: userTheme });
      const { calls, dependencies } = spawnRecorder();

      launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);

      assert.deepEqual(calls.map((call) => call.command), ['claude'], `user theme ${userTheme}`);
      assert.equal(calls[0].env.COLORFGBG, '0;15');
    });
  }
});

// Mirrors resolveSetting("theme") of Claude Code 2.1.280: local, project and user
// settings first, then the legacy `theme` key of the global config.
test('the Claude theme is read in the CLI order, including the legacy global config', () => {
  const lightLaunch = (projectPath: string) => {
    const { calls, dependencies } = spawnRecorder();
    launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);
    return calls[0].command;
  };
  if (os.platform() === 'win32') {
    return;
  }

  withClaudeConfig(({ configHome, projectPath, write }) => {
    write(path.join(configHome, '.claude.json'), { theme: 'dark-daltonized' });
    assert.equal(lightLaunch(projectPath), `claude${themeFlag('light-daltonized')}`);

    write(path.join(configHome, 'settings.json'), { theme: 'sepia' });
    assert.equal(lightLaunch(projectPath), `claude${themeFlag('light-daltonized')}`, 'invalid value is unset');

    write(path.join(configHome, 'settings.json'), { theme: 'dark-ansi' });
    assert.equal(lightLaunch(projectPath), `claude${themeFlag('light-ansi')}`, 'settings beat legacy config');

    write(path.join(projectPath, '.claude', 'settings.json'), { theme: 'light' });
    assert.equal(lightLaunch(projectPath), 'claude', 'project settings beat user settings');

    write(path.join(projectPath, '.claude', 'settings.local.json'), { theme: 'dark-daltonized' });
    assert.equal(lightLaunch(projectPath), `claude${themeFlag('light-daltonized')}`, 'local beats project');
  });

  withClaudeConfig(({ configHome, projectPath, write }) => {
    write(path.join(configHome, '.claude.json'), { theme: 'dark-daltonized' });
    write(path.join(configHome, '.config.json'), { theme: 'dark-ansi' });
    assert.equal(lightLaunch(projectPath), `claude${themeFlag('light-ansi')}`, 'legacy .config.json wins');
  });

  // Without CLAUDE_CONFIG_DIR the CLI reads ~/.claude/settings.json and ~/.claude.json.
  withClaudeConfig(({ projectPath, write }) => {
    delete process.env.CLAUDE_CONFIG_DIR;
    const home = process.env.HOME as string;
    write(path.join(home, '.claude.json'), { theme: 'dark-ansi' });
    assert.equal(lightLaunch(projectPath), `claude${themeFlag('light-ansi')}`);

    write(path.join(home, '.claude', 'settings.json'), { theme: 'light-daltonized' });
    assert.equal(lightLaunch(projectPath), 'claude');
  });
});

test('an unreadable or unparsable Claude config counts as unset and never blocks the launch', () => {
  withClaudeConfig(({ configHome, projectPath, write }) => {
    // A directory where a file is expected fails to read with EISDIR.
    fs.mkdirSync(path.join(configHome, 'settings.json'));
    write(path.join(configHome, '.claude.json'), '{"theme": "dark-daltonized",');
    write(path.join(projectPath, '.claude', 'settings.local.json'), 'not json');
    write(path.join(projectPath, '.claude', 'settings.json'), '["dark-ansi"]');
    const { calls, dependencies } = spawnRecorder();

    const socket = launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);

    assert.equal(calls.length, 1);
    if (os.platform() !== 'win32') {
      assert.equal(calls[0].command, `claude${themeFlag('light')}`);
    }
    const frames = socket.frames.map((frame) => JSON.parse(frame) as { type: string });
    assert.deepEqual(frames.map((frame) => frame.type), ['output', 'claude_theme', 'shell_state']);
  });
});

// The project can be a cloned repository, and the repository decides what its
// `.claude/settings.local.json` is. Reading a symlink to a FIFO blocked the
// server until something wrote to it; one to /dev/zero exhausted its memory.
test('a Claude config that is not a regular file is skipped without being opened', (t) => {
  if (os.platform() === 'win32') {
    t.skip('needs mkfifo and /dev/null');
    return;
  }
  withClaudeConfig(({ configHome, projectPath }) => {
    const fifoPath = path.join(projectPath, 'settings.fifo');
    execFileSync('mkfifo', [fifoPath]);
    fs.mkdirSync(path.join(projectPath, '.claude'));
    fs.symlinkSync(fifoPath, path.join(projectPath, '.claude', 'settings.local.json'));
    fs.symlinkSync('/dev/null', path.join(projectPath, '.claude', 'settings.json'));
    fs.symlinkSync(os.tmpdir(), path.join(configHome, 'settings.json'));
    // A reader that opened the FIFO would get a dark-daltonized theme from this
    // writer (and so launch light-daltonized) instead of blocking forever. A
    // launch that skips it falls through to the default dark theme.
    const writer = spawn('sh', ['-c', `printf %s '{"theme":"dark-daltonized"}' > "$0"`, fifoPath], {
      stdio: 'ignore',
    });
    try {
      const { calls, dependencies } = spawnRecorder();
      const startedAt = Date.now();

      const socket = launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);

      assert.ok(Date.now() - startedAt < 1000, 'the launch did not wait for the FIFO');
      assert.deepEqual(calls.map((call) => call.command), [`claude${themeFlag('light')}`]);
      const frames = socket.frames.map((frame) => JSON.parse(frame) as { type: string });
      assert.deepEqual(frames.map((frame) => frame.type), ['output', 'claude_theme', 'shell_state']);
    } finally {
      writer.kill();
    }
  });
});

test('an oversized Claude config is skipped without being read', (t) => {
  withClaudeConfig(({ configHome, projectPath }) => {
    const settingsPath = path.join(configHome, 'settings.json');
    // The CLI refuses settings files over 2 MiB. A sparse tail takes the file
    // past that cap without using the disk.
    fs.writeFileSync(settingsPath, '{"theme":"dark-daltonized"}');
    fs.truncateSync(settingsPath, 2 * 1024 * 1024 + 1);
    const readFileSync = t.mock.method(fs, 'readFileSync');
    const { calls, dependencies } = spawnRecorder();

    launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);

    const readPaths = readFileSync.mock.calls.map((call) => String(call.arguments[0]));
    assert.equal(readPaths.includes(settingsPath), false, 'the oversized file was read');
    assert.equal(calls.length, 1);
    if (os.platform() !== 'win32') {
      assert.equal(calls[0].command, `claude${themeFlag('light')}`);
    }
  });
});

test('the legacy global config may be bigger than a settings file', () => {
  withClaudeConfig(({ configHome, projectPath, write }) => {
    // `~/.claude.json` keeps per-project history and can grow to several MB.
    write(path.join(configHome, '.claude.json'), {
      theme: 'dark-daltonized',
      padding: 'x'.repeat(3 * 1024 * 1024),
    });
    const { calls, dependencies } = spawnRecorder();

    launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);

    assert.equal(calls.length, 1);
    if (os.platform() !== 'win32') {
      assert.equal(calls[0].command, `claude${themeFlag('light-daltonized')}`);
    }
  });
});

test('the light theme rides along with bypass and resume launches', () => {
  withClaudeConfig(({ projectPath }) => {
    const { calls, dependencies } = spawnRecorder('resumed-session-id');

    launch(
      dependencies,
      { hasSession: true, provider: 'claude', bypassPermissions: true, colorScheme: 'light' },
      projectPath
    );

    assert.equal(calls.length, 1);
    if (os.platform() !== 'win32') {
      const flags = ` --dangerously-skip-permissions${themeFlag('light')}`;
      assert.equal(calls[0].command, `claude --resume "resumed-session-id"${flags} || claude --session-id "${FRESH_SESSION_ID}"${flags}`);
    }
  });
});

// The file lives in the app's own data folder: the user's Claude config and
// the project are only ever read.
test('the light theme settings file is written once to the app data folder', () => {
  withClaudeConfig(({ configHome, home, projectPath, write }) => {
    write(path.join(configHome, 'settings.json'), { theme: 'dark-daltonized' });
    const configBefore = fs.readdirSync(configHome).sort();
    const settingsPath = path.join(home, '.codecli', 'claude-shell-theme-light-daltonized.json');
    const { calls, dependencies } = spawnRecorder();

    launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);
    assert.equal(fs.readFileSync(settingsPath, 'utf8'), '{"theme":"light-daltonized"}\n');

    // Unchanged contents are not rewritten.
    const past = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(settingsPath, past, past);
    launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);
    assert.equal(fs.statSync(settingsPath).mtimeMs, past.getTime());

    // Stale contents are replaced.
    fs.writeFileSync(settingsPath, '{"theme":"dark"}');
    launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);
    assert.equal(fs.readFileSync(settingsPath, 'utf8'), '{"theme":"light-daltonized"}\n');

    assert.equal(calls.length, 3);
    assert.deepEqual(fs.readdirSync(path.join(home, '.codecli')), ['claude-shell-theme-light-daltonized.json']);
    assert.deepEqual(fs.readdirSync(configHome).sort(), configBefore);
    assert.equal(fs.existsSync(path.join(projectPath, '.claude')), false);
  });
});

// Windows runs the command through `powershell.exe -Command`, which is why the
// theme travels as a file path: PowerShell strips the double quotes of inline
// JSON when it hands an argument to a native program.
test('the settings file path is quoted for bash and for PowerShell', (t) => {
  if (os.platform() === 'win32') {
    t.skip('asserts the bash launch and POSIX paths first');
    return;
  }
  withClaudeConfig(({ home, projectPath }) => {
    const settingsPath = path.join(home, '.codecli', 'claude-shell-theme-light.json');
    const { calls, dependencies } = spawnRecorder('resumed-session-id');

    launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);
    launch(dependencies, { provider: 'claude', colorScheme: 'light', hasSession: true }, projectPath);
    t.mock.method(os, 'platform', () => 'win32');
    launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);
    launch(dependencies, { provider: 'claude', colorScheme: 'light', hasSession: true }, projectPath);

    const bashFlag = ` --settings '${settingsPath.replace(/'/g, `'\\''`)}'`;
    const powerShellFlag = ` --settings '${settingsPath.replace(/['\u2019]/g, '$&$&')}'`;
    assert.ok(settingsPath.includes("it's a \u2019quoted\u2019 home"), settingsPath);
    assert.deepEqual(calls.map((call) => [call.shell, ...call.args]), [
      ['bash', '-c', `claude${bashFlag}`],
      ['bash', '-c', `claude --resume "resumed-session-id"${bashFlag} || claude --session-id "${FRESH_SESSION_ID}"${bashFlag}`],
      ['powershell.exe', '-Command', `claude${powerShellFlag}`],
      [
        'powershell.exe',
        '-Command',
        `claude --resume "resumed-session-id"${powerShellFlag}; if ($LASTEXITCODE -ne 0) { claude --session-id "${FRESH_SESSION_ID}"${powerShellFlag} }`,
      ],
    ]);
    // Spelled out once, so the escaping above is not only checked against itself.
    assert.ok(calls[0].command.endsWith(`/it'\\''s a \u2019quoted\u2019 home/.codecli/claude-shell-theme-light.json'`));
    assert.ok(calls[2].command.endsWith(`/it''s a \u2019\u2019quoted\u2019\u2019 home/.codecli/claude-shell-theme-light.json'`));
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), { theme: 'light' });
  }, "it's a \u2019quoted\u2019 home");
});

// The Shell starts the Codex install that chats run, by path: under `npm run`
// a bare `codex` would find the bundled CLI in CloudCLI's node_modules/.bin
// first, even when the user's own Codex is newer.
test('the codex sign-in runs the resolved install too, and only that command', (t) => {
  const commandLine = ["/home/it's $& me/codex"];
  const { calls, dependencies } = spawnRecorder(null, commandLine);
  const signIn = (initialCommand: string) => launch(dependencies, { provider: 'codex', isPlainShell: true, initialCommand });

  t.mock.method(os, 'platform', () => 'linux');
  signIn('codex login');
  t.mock.method(os, 'platform', () => 'win32');
  signIn('codex login --device-auth');
  signIn('codex logintest');

  assert.deepEqual(calls.map((call) => call.command), [
    "'/home/it'\\''s $& me/codex' login",
    "& '/home/it''s $& me/codex' login --device-auth",
    'codex logintest',
  ]);
});

test('codex launches the resolved install by path, quoted for bash and for PowerShell', (t) => {
  if (os.platform() === 'win32') {
    t.skip('asserts the bash launch first');
    return;
  }
  const commandLine = ['/opt/node 24/bin/node', "/home/it's/lib/node_modules/@openai/codex/bin/codex.js"];
  const { calls, dependencies } = spawnRecorder('codex-thread-1', commandLine);

  launch(dependencies, { provider: 'codex' });
  launch(dependencies, { provider: 'codex', hasSession: true });
  t.mock.method(os, 'platform', () => 'win32');
  launch(dependencies, { provider: 'codex' });
  launch(dependencies, { provider: 'codex', hasSession: true });

  const bash = `'/opt/node 24/bin/node' '/home/it'\\''s/lib/node_modules/@openai/codex/bin/codex.js'`;
  const powerShell = `& '/opt/node 24/bin/node' '/home/it''s/lib/node_modules/@openai/codex/bin/codex.js'`;
  assert.deepEqual(calls.map((call) => [call.shell, ...call.args]), [
    ['bash', '-c', bash],
    ['bash', '-c', `${bash} resume "codex-thread-1" || ${bash}`],
    ['powershell.exe', '-Command', powerShell],
    [
      'powershell.exe',
      '-Command',
      `${powerShell} resume "codex-thread-1"; if ($LASTEXITCODE -ne 0) { ${powerShell} }`,
    ],
  ]);
});

test('a settings file that cannot be written drops the flag, logs once and still launches', (t) => {
  withClaudeConfig(({ home, projectPath, write }) => {
    // A file where the app data folder should be makes every write fail.
    write(path.join(home, '.codecli'), 'not a folder');
    const warn = t.mock.method(console, 'warn', () => undefined);
    const { calls, dependencies } = spawnRecorder();

    const firstSocket = launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);
    const secondSocket = launch(dependencies, { provider: 'claude', colorScheme: 'light' }, projectPath);

    assert.deepEqual(calls.map((call) => call.command), ['claude', 'claude']);
    assert.deepEqual(calls.map((call) => call.env.COLORFGBG), ['0;15', '0;15']);
    // The CLI paints its dark default in either app theme, so no restart hint.
    for (const socket of [firstSocket, secondSocket]) {
      const frames = socket.frames.map((frame) => JSON.parse(frame) as { type: string });
      assert.deepEqual(frames.map((frame) => frame.type), ['output', 'shell_state']);
    }
    assert.equal(warn.mock.callCount(), 1);
    assert.match(String(warn.mock.calls[0].arguments[0]), /Claude settings file/);
  });
});

// A running CLI keeps its launch-time colours. The client is told the theme the
// pty's claude was launched for, also when it reattaches later in another theme,
// so the Shell can suggest a restart when they differ.
test('claude launches report the app theme they started in, also on reattach', () => {
  withClaudeConfig(({ projectPath }) => {
    const { calls, dependencies } = spawnRecorder();
    const themeFrames = (socket: ReturnType<typeof createFakeSocket>) =>
      socket.frames
        .map((frame) => JSON.parse(frame) as Record<string, unknown>)
        .filter((frame) => frame.type === 'claude_theme');
    const sessionId = `claude-theme-${Date.now()}`;
    const attach = (colorScheme: string) => {
      const socket = createFakeSocket();
      handleShellConnection(socket as never, dependencies);
      socket.emit(
        'message',
        JSON.stringify({ type: 'init', projectPath, sessionId, hasSession: false, provider: 'claude', colorScheme })
      );
      return socket;
    };

    const firstSocket = attach('light');
    const reattachedSocket = attach('dark');

    assert.equal(calls.length, 1, 'the second init reattached to the running pty');
    assert.deepEqual(themeFrames(firstSocket), [{ type: 'claude_theme', colorScheme: 'light' }]);
    assert.deepEqual(themeFrames(reattachedSocket), [{ type: 'claude_theme', colorScheme: 'light' }]);

    const darkSocket = launch(dependencies, { provider: 'claude', colorScheme: 'dark' }, projectPath);
    assert.deepEqual(themeFrames(darkSocket), [{ type: 'claude_theme', colorScheme: 'dark' }]);

    const silentLaunches = [
      launch(dependencies, { provider: 'claude' }, projectPath),
      launch(dependencies, { provider: 'claude', initialCommand: 'claude /login', colorScheme: 'light' }, projectPath),
      launch(dependencies, { provider: 'codex', colorScheme: 'light' }, projectPath),
      launch(dependencies, { provider: 'plain-shell', isPlainShell: true, colorScheme: 'light' }, projectPath),
    ];
    assert.deepEqual(silentLaunches.map(themeFrames), [[], [], [], []]);
  });
});

// A restart only helps when the CLI's colours follow the app theme. A light or
// custom theme the user chose paints the same in either app theme.
test('the restart hint is only offered when a restart would change the CLI colours', () => {
  for (const [userTheme, expectsHint] of [
    ['dark-daltonized', true],
    ['auto', true],
    ['light', false],
    ['light-daltonized', false],
    ['custom:mine', false],
  ] as const) {
    withClaudeConfig(({ configHome, projectPath, write }) => {
      write(path.join(configHome, 'settings.json'), { theme: userTheme });
      const { dependencies } = spawnRecorder();

      for (const colorScheme of ['light', 'dark']) {
        const socket = launch(dependencies, { provider: 'claude', colorScheme }, projectPath);
        const themeFrames = socket.frames
          .map((frame) => JSON.parse(frame) as Record<string, unknown>)
          .filter((frame) => frame.type === 'claude_theme');
        assert.deepEqual(
          themeFrames,
          expectsHint ? [{ type: 'claude_theme', colorScheme }] : [],
          `${userTheme} in a ${colorScheme} tab`,
        );
      }
    });
  }
});

test('other shells and initial commands only get the COLORFGBG hint', () => {
  withClaudeConfig(({ projectPath }) => {
    const { calls, dependencies } = spawnRecorder();
    const loginCommand = 'claude --dangerously-skip-permissions /login';

    launch(
      dependencies,
      { provider: 'plain-shell', isPlainShell: true, initialCommand: 'npx task-master init', colorScheme: 'light' },
      projectPath
    );
    launch(dependencies, { provider: 'claude', initialCommand: loginCommand, colorScheme: 'light' }, projectPath);
    launch(dependencies, { provider: 'codex', colorScheme: 'light' }, projectPath);
    launch(dependencies, { provider: 'codex', colorScheme: 'dark' }, projectPath);

    assert.deepEqual(
      calls.map((call) => call.command),
      ['npx task-master init', loginCommand, 'codex', 'codex']
    );
    assert.deepEqual(
      calls.map((call) => call.env.COLORFGBG),
      ['0;15', '0;15', '0;15', '15;0']
    );
  });
});

const MINUTE_MS = 60 * 1000;

/**
 * Starts a plain shell on a fake pty with the clock and timers mocked, so a
 * test can detach it and step through the 30 minute timeout.
 */
function startShellWithMockedClock(t: TestContext, extraDependencies: Record<string, unknown> = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const log = t.mock.method(console, 'log', () => undefined);

  const pty = createFakePty();
  const dependencies = {
    resolveProviderSessionId: () => null,
    spawnPty: () => pty as never,
    ...extraDependencies,
  };
  // The mocked clock starts at 0 in every test, so a time-based id would repeat.
  const initMessage = JSON.stringify({
    type: 'init',
    projectPath: process.cwd(),
    sessionId: `detached-${randomUUID()}`,
    hasSession: false,
    provider: 'plain-shell',
    isPlainShell: true,
    initialCommand: 'test-command',
  });

  const attach = () => {
    const socket = createFakeSocket();
    handleShellConnection(socket as never, dependencies);
    socket.emit('message', initMessage);
    return socket;
  };

  t.after(() => {
    // Drops the session from the module's registry so tests stay independent.
    pty.emitExit();
  });

  return {
    pty,
    attach,
    socket: attach(),
    tick: (milliseconds: number) => t.mock.timers.tick(milliseconds),
    cleanupLogs: () =>
      log.mock.calls
        .map((call) => String(call.arguments[0]))
        .filter((line) => line.includes('Ending detached shell session')),
  };
}

test('a detached pty that stays quiet is ended after 30 minutes', (t) => {
  const shell = startShellWithMockedClock(t);

  shell.socket.emit('close');
  shell.tick(30 * MINUTE_MS - 1);
  assert.equal(shell.pty.killed, false);
  assert.deepEqual(shell.cleanupLogs(), []);

  shell.tick(1);
  assert.equal(shell.pty.killed, true);
  assert.equal(shell.cleanupLogs().length, 1);
  assert.match(shell.cleanupLogs()[0], /30 minutes without a client or output/);
});

test('output from a detached pty restarts its countdown', (t) => {
  const shell = startShellWithMockedClock(t);

  shell.socket.emit('close');
  shell.tick(20 * MINUTE_MS);
  shell.pty.emitData('still working');

  // 40 minutes after the detach, but only 20 after the last output.
  shell.tick(20 * MINUTE_MS);
  assert.equal(shell.pty.killed, false);

  shell.tick(10 * MINUTE_MS - 1);
  assert.equal(shell.pty.killed, false);

  shell.tick(1);
  assert.equal(shell.pty.killed, true);
});

test('a detached pty that keeps producing output is not ended', (t) => {
  const shell = startShellWithMockedClock(t);

  shell.socket.emit('close');
  for (let step = 0; step < 24; step += 1) {
    shell.tick(25 * MINUTE_MS);
    shell.pty.emitData(`progress ${step}`);
  }

  assert.equal(shell.pty.killed, false);

  // Once it goes quiet it gets the usual 30 minutes and no more.
  shell.tick(30 * MINUTE_MS);
  assert.equal(shell.pty.killed, true);
});

test('output from before the detach does not shorten the timeout', (t) => {
  const shell = startShellWithMockedClock(t);

  shell.pty.emitData('last output while attached');
  shell.tick(29 * MINUTE_MS);
  shell.socket.emit('close');

  shell.tick(30 * MINUTE_MS - 1);
  assert.equal(shell.pty.killed, false);

  shell.tick(1);
  assert.equal(shell.pty.killed, true);
});

test('reattaching cancels the cleanup and replays what the pty printed meanwhile', (t) => {
  const shell = startShellWithMockedClock(t);

  shell.socket.emit('close');
  shell.tick(20 * MINUTE_MS);
  shell.pty.emitData('printed-while-detached');

  const returningSocket = shell.attach();
  assert.ok(returningSocket.frames.some((frame) => frame.includes('printed-while-detached')));

  shell.tick(24 * 60 * MINUTE_MS);
  assert.equal(shell.pty.killed, false);

  // A later detach starts a fresh countdown.
  returningSocket.emit('close');
  shell.tick(30 * MINUTE_MS - 1);
  assert.equal(shell.pty.killed, false);
  shell.tick(1);
  assert.equal(shell.pty.killed, true);
});


/**
 * Records spawns like spawnRecorder, with a transcript lookup the test controls,
 * so the launch can tell a preassigned new session from one to reopen.
 */
function preassignedRecorder(providerSessionId: string, transcriptOnDisk: boolean) {
  const calls: string[] = [];
  const lookups: Array<{ providerSessionId: string; projectPath: string }> = [];
  const dependencies = {
    resolveProviderSessionId: () => providerSessionId,
    transcriptExists: (id: string, projectPath: string) => {
      lookups.push({ providerSessionId: id, projectPath });
      return transcriptOnDisk;
    },
    spawnPty: (_shell: string, args: string | string[]) => {
      calls.push(Array.isArray(args) ? args[args.length - 1] : args);
      return createFakePty() as never;
    },
  };
  return { calls, lookups, dependencies };
}

function initPreassigned(dependencies: ReturnType<typeof preassignedRecorder>['dependencies'], extra: Record<string, unknown> = {}) {
  const socket = createFakeSocket();
  handleShellConnection(socket as never, dependencies);
  socket.emit(
    'message',
    JSON.stringify({
      type: 'init',
      projectPath: process.cwd(),
      sessionId: `preassigned-${randomUUID()}`,
      hasSession: true,
      provider: 'claude',
      ...extra,
    })
  );
  return socket;
}

test('a preassigned Claude session without a transcript starts with --session-id', () => {
  const providerSessionId = randomUUID();
  const { calls, lookups, dependencies } = preassignedRecorder(providerSessionId, false);

  initPreassigned(dependencies);

  assert.deepEqual(calls, [`claude --session-id "${providerSessionId}"`]);
  assert.equal(lookups.length, 1);
  assert.equal(lookups[0].providerSessionId, providerSessionId);
  assert.equal(lookups[0].projectPath, path.resolve(process.cwd()));
});

test('a Claude session gets the nested-sessions tool, a plain shell does not', () => {
  const providerSessionId = randomUUID();
  const { calls, dependencies } = preassignedRecorder(providerSessionId, false);
  const withTool = { ...dependencies, getMcpConfigPath: () => '/home/me/.codecli/tool.json' };

  initPreassigned(withTool);
  initPreassigned(withTool, { provider: 'plain-shell', isPlainShell: true, initialCommand: 'ls' });

  assert.deepEqual(calls, [`claude --session-id "${providerSessionId}" --mcp-config '/home/me/.codecli/tool.json'`, 'ls']);
});

test('a Claude session is told to keep the list of activities, a plain shell is not', () => {
  const providerSessionId = randomUUID();
  const { calls, dependencies } = preassignedRecorder(providerSessionId, false);
  const withPrompt = { ...dependencies, getSystemPromptPath: () => '/home/me/.codecli/tasks.md' };

  initPreassigned(withPrompt);
  initPreassigned(withPrompt, { provider: 'plain-shell', isPlainShell: true, initialCommand: 'ls' });

  assert.deepEqual(calls, [`claude --session-id "${providerSessionId}" --append-system-prompt-file '/home/me/.codecli/tasks.md'`, 'ls']);
});

test('the prompt file of a terminal is the one of its session', () => {
  const providerSessionId = randomUUID();
  const { calls, dependencies } = preassignedRecorder(providerSessionId, false);
  const asked: (string | null)[] = [];
  const withPrompt = { ...dependencies, getSystemPromptPath: (appSessionId: string | null) => { asked.push(appSessionId); return `/p/${appSessionId}.md`; } };

  initPreassigned(withPrompt);

  assert.equal(asked.length, 1);
  assert.ok(asked[0]);
  assert.ok(calls[0].endsWith(`--append-system-prompt-file '/p/${asked[0]}.md'`));
});

test('the trust dialog reaches the chat, refuses typed text and takes its answer', async () => {
  const pty = createFakePty();
  const writes: string[] = [];
  pty.write = ((data: string) => { writes.push(data); }) as never;
  const { dependencies } = preassignedRecorder(randomUUID(), false);
  const socket = initPreassigned({ ...dependencies, spawnPty: () => pty as never }, { role: 'bridge' });
  const frames = (type: string) => socket.frames
    .map((frame) => JSON.parse(frame) as Record<string, unknown>)
    .filter((frame) => frame.type === type);
  const waitFor = async (done: () => boolean) => {
    for (let attempt = 0; attempt < 100 && !done(); attempt += 1) await new Promise((resolve) => { setTimeout(resolve, 20); });
    assert.ok(done());
  };

  pty.emitData(TRUST_DIALOG_RAW);
  await waitFor(() => Boolean((frames('tui_state').at(-1) as { dialog?: unknown } | undefined)?.dialog));
  const { ready, dialog } = frames('tui_state').at(-1) as { ready: boolean; dialog: { id: string; options: Array<{ label: string }> } };
  assert.equal(ready, false);
  assert.deepEqual(dialog.options.map((option) => option.label), ['No, exit', 'Yes, I trust this folder']);

  socket.emit('message', JSON.stringify({ type: 'input', id: 'm1', data: 'first prompt' }));
  await waitFor(() => frames('input_error').length === 1);
  assert.deepEqual(writes, []);

  socket.emit('message', JSON.stringify({ type: 'tui_dialog_answer', id: 'a1', dialogId: dialog.id, optionIndex: 1 }));
  await waitFor(() => writes.length > 0);
  assert.equal(writes[0], '\x1b[B');
  pty.emitExit();
});

test('a preassigned Claude session keeps the launch flags with --session-id', () => {
  const providerSessionId = randomUUID();
  const { calls, dependencies } = preassignedRecorder(providerSessionId, false);

  initPreassigned(dependencies, { bypassPermissions: true });

  assert.deepEqual(calls, [`claude --session-id "${providerSessionId}" --dangerously-skip-permissions`]);
});

test('reopening a Claude session whose transcript exists still resumes it', () => {
  const providerSessionId = randomUUID();
  const { calls, dependencies } = preassignedRecorder(providerSessionId, true);

  initPreassigned(dependencies);

  assert.equal(calls.length, 1);
  assert.ok(
    calls[0].startsWith(`claude --resume "${providerSessionId}"`),
    `expected a resume command, got: ${calls[0]}`,
  );
  // Only the fallback after a failed resume gets an id of its own.
  assert.ok(!calls[0].includes(`--session-id "${providerSessionId}"`));
});

test('a provider id that is not a uuid is resumed as before, never passed to --session-id', () => {
  const { calls, dependencies } = preassignedRecorder('legacy-session-id', false);

  initPreassigned(dependencies);

  assert.equal(calls.length, 1);
  assert.ok(calls[0].startsWith('claude --resume "legacy-session-id"'), calls[0]);
});

test('claudeTranscriptExists finds a transcript in the encoded project folder or any other one', async () => {
  const claudeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-transcripts-'));
  try {
    const projectPath = path.join(claudeHome, 'work', 'my project');
    const encoded = projectPath.replace(/[^a-zA-Z0-9]/g, '-');
    const inEncoded = randomUUID();
    const elsewhere = randomUUID();
    fs.mkdirSync(path.join(claudeHome, 'projects', encoded), { recursive: true });
    fs.mkdirSync(path.join(claudeHome, 'projects', 'some-other-folder'), { recursive: true });
    fs.writeFileSync(path.join(claudeHome, 'projects', encoded, `${inEncoded}.jsonl`), '{}\n');
    fs.writeFileSync(path.join(claudeHome, 'projects', 'some-other-folder', `${elsewhere}.jsonl`), '{}\n');

    assert.equal(claudeTranscriptExists(inEncoded, projectPath, claudeHome), true);
    assert.equal(claudeTranscriptExists(elsewhere, projectPath, claudeHome), true);
    assert.equal(claudeTranscriptExists(randomUUID(), projectPath, claudeHome), false);
    assert.equal(claudeTranscriptExists(randomUUID(), projectPath, path.join(claudeHome, 'missing')), false);
  } finally {
    fs.rmSync(claudeHome, { recursive: true, force: true });
  }
});

function createSharedPty() {
  const pty = createFakePty() as ReturnType<typeof createFakePty> & {
    writes: string[];
    resizes: Array<[number, number]>;
  };
  pty.writes = [];
  pty.resizes = [];
  pty.write = ((data: string) => {
    pty.writes.push(data);
  }) as never;
  pty.resize = ((cols: number, rows: number) => {
    pty.resizes.push([cols, rows]);
  }) as never;
  return pty;
}

function startSharedShell(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.mock.method(console, 'log', () => undefined);

  const pty = createSharedPty();
  const spawns: Array<{ cols: number; rows: number }> = [];
  const dependencies = {
    resolveProviderSessionId: () => null,
    spawnPty: ((_shell: string, _args: string[], options: { cols: number; rows: number }) => {
      spawns.push({ cols: options.cols, rows: options.rows });
      return pty;
    }) as never,
  };
  const sessionId = `shared-${randomUUID()}`;
  const attach = (role?: 'bridge' | 'panel', extra: Record<string, unknown> = {}) => {
    const socket = createFakeSocket();
    handleShellConnection(socket as never, dependencies);
    socket.emit(
      'message',
      JSON.stringify({
        type: 'init',
        projectPath: process.cwd(),
        sessionId,
        hasSession: false,
        provider: 'plain-shell',
        isPlainShell: true,
        initialCommand: 'test-command',
        ...(role ? { role } : {}),
        ...extra,
      })
    );
    return socket;
  };

  t.after(() => {
    pty.emitExit();
  });

  return {
    pty,
    spawns,
    attach,
    tick: (milliseconds: number) => t.mock.timers.tick(milliseconds),
  };
}

test('broadcastsOutputToAllClients', (t) => {
  const shell = startSharedShell(t);
  const pc = shell.attach('panel');
  const phone = shell.attach('bridge');
  pc.frames.length = 0;
  phone.frames.length = 0;

  shell.pty.emitData('hello-everyone');

  assert.ok(pc.frames.some((frame) => frame.includes('hello-everyone')));
  assert.ok(phone.frames.some((frame) => frame.includes('hello-everyone')));
});

test('secondClientGetsBufferReplay', (t) => {
  const shell = startSharedShell(t);
  shell.attach('panel');
  shell.pty.emitData('printed-before-the-phone');

  const phone = shell.attach('bridge');

  assert.ok(phone.frames.some((frame) => frame.includes('printed-before-the-phone')));
});

test('bridgeResizeIsIgnored', (t) => {
  const shell = startSharedShell(t);
  const bridge = shell.attach('bridge');

  bridge.emit('message', JSON.stringify({ type: 'resize', role: 'bridge', cols: 40, rows: 20 }));

  assert.deepEqual(shell.pty.resizes, []);
});

test('a bridge creating the pty gets the 180x45 default, whatever size it reports', (t) => {
  const shell = startSharedShell(t);
  shell.attach('bridge', { cols: 40, rows: 20 });

  assert.deepEqual(shell.spawns, [{ cols: 180, rows: 45 }]);
});

test('panelResizeApplies', (t) => {
  const shell = startSharedShell(t);
  shell.attach('bridge');
  const panel = shell.attach('panel');

  panel.emit('message', JSON.stringify({ type: 'resize', role: 'panel', cols: 100, rows: 30 }));

  assert.deepEqual(shell.pty.resizes.at(-1), [100, 30]);
});

test('a phone never changes the size the terminal has on a larger screen', (t) => {
  const shell = startSharedShell(t);
  const desktop = shell.attach('panel');
  const phone = shell.attach('panel');
  const resize = (socket: typeof desktop, cols: number, rows: number) =>
    socket.emit('message', JSON.stringify({ type: 'resize', role: 'panel', cols, rows }));
  const lastSize = (socket: typeof desktop) => socket.frames
    .map((frame) => JSON.parse(frame) as { type: string })
    .filter((frame) => frame.type === 'pty_size')
    .at(-1);

  resize(desktop, 150, 45);
  resize(phone, 40, 60);
  assert.deepEqual(shell.pty.resizes.at(-1), [150, 45]);
  assert.deepEqual(lastSize(phone), { type: 'pty_size', cols: 150, rows: 45 });
  assert.deepEqual(lastSize(desktop), { type: 'pty_size', cols: 150, rows: 45 });

  desktop.emit('close');
  assert.deepEqual(shell.pty.resizes.at(-1), [40, 60]);
  assert.deepEqual(lastSize(phone), { type: 'pty_size', cols: 40, rows: 60 });
});

test('a screen that joined a running terminal keeps its size when a phone opens it', (t) => {
  const shell = startSharedShell(t);
  shell.attach('bridge');
  // The PC reconnects: its size comes with the init, and it has no reason to report it again.
  shell.attach('panel', { cols: 150, rows: 45 });
  assert.deepEqual(shell.pty.resizes.at(-1), [150, 45]);

  shell.attach('panel', { cols: 40, rows: 60 });
  assert.deepEqual(shell.pty.resizes.at(-1), [150, 45]);
});

test('a client without a role resizes like a panel', (t) => {
  const shell = startSharedShell(t);
  const legacy = shell.attach();

  legacy.emit('message', JSON.stringify({ type: 'resize', cols: 90, rows: 25 }));

  assert.deepEqual(shell.pty.resizes, [[90, 25]]);
});

test('a phone bridge opening at 40 columns leaves the size the panel set', (t) => {
  const shell = startSharedShell(t);
  const panel = shell.attach('panel');
  panel.emit('message', JSON.stringify({ type: 'resize', role: 'panel', cols: 150, rows: 45 }));
  const phone = shell.attach('bridge', { cols: 40, rows: 20 });
  phone.emit('message', JSON.stringify({ type: 'resize', role: 'bridge', cols: 40, rows: 20 }));

  assert.deepEqual(shell.pty.resizes, [[150, 45]]);
});

test('closingOneClientKeepsPtyAndNoTimer', (t) => {
  const shell = startSharedShell(t);
  const pc = shell.attach('panel');
  const phone = shell.attach('bridge');

  pc.emit('close');
  shell.tick(24 * 60 * MINUTE_MS);

  assert.equal(shell.pty.killed, false);
  shell.pty.emitData('still-alive');
  assert.ok(phone.frames.some((frame) => frame.includes('still-alive')));
});

test('lastClientCloseStartsTimer', (t) => {
  const shell = startSharedShell(t);
  const pc = shell.attach('panel');
  const phone = shell.attach('bridge');

  pc.emit('close');
  phone.emit('close');
  shell.tick(30 * MINUTE_MS - 1);
  assert.equal(shell.pty.killed, false);
  shell.tick(1);

  assert.equal(shell.pty.killed, true);
});

test('with only hidden bridges left the pty goes back to their size', (t) => {
  const shell = startSharedShell(t);
  const panel = shell.attach('panel');
  const phone = shell.attach('bridge');
  panel.emit('message', JSON.stringify({ type: 'resize', role: 'panel', cols: 100, rows: 30 }));

  panel.emit('close');

  assert.deepEqual(shell.pty.resizes, [[100, 30], [180, 45]]);
  assert.equal(shell.pty.killed, false);
  phone.emit('message', JSON.stringify({ type: 'resize', role: 'bridge', cols: 40, rows: 20 }));
  assert.deepEqual(shell.pty.resizes, [[100, 30], [180, 45]]);
});

test('inputFromBothClientsReachesPty', (t) => {
  const shell = startSharedShell(t);
  const pc = shell.attach('panel');
  const phone = shell.attach('bridge');

  pc.emit('message', JSON.stringify({ type: 'input', data: 'message from the pc' }));
  phone.emit('message', JSON.stringify({ type: 'input', data: 'message from the phone' }));
  pc.emit('message', JSON.stringify({ type: 'input', data: '\r' }));

  assert.deepEqual(shell.pty.writes, ['message from the pc', 'message from the phone', '\r']);
});

function startRestartableShell(t: TestContext) {
  t.mock.method(console, 'log', () => undefined);
  const ptys = [createSharedPty(), createSharedPty()];
  const spawned: Array<ReturnType<typeof createSharedPty>> = [];
  const ptyExits: Array<string | null> = [];
  const dependencies = {
    resolveProviderSessionId: () => null,
    spawnPty: (() => {
      const next = ptys.shift();
      assert.ok(next, 'no fake pty left');
      spawned.push(next);
      return next;
    }) as never,
    onPtyExit: (sessionId: string | null) => {
      ptyExits.push(sessionId);
    },
  };
  const sessionId = `restart-${randomUUID()}`;
  const attach = (role: 'bridge' | 'panel', extra: Record<string, unknown> = {}) => {
    const socket = createFakeSocket();
    handleShellConnection(socket as never, dependencies);
    socket.emit(
      'message',
      JSON.stringify({
        type: 'init',
        projectPath: process.cwd(),
        sessionId,
        hasSession: false,
        provider: 'plain-shell',
        isPlainShell: true,
        initialCommand: 'test-command',
        role,
        ...extra,
      })
    );
    return socket;
  };
  t.after(() => {
    spawned.forEach((pty) => pty.emitExit());
  });
  return { spawned, ptyExits, attach, sessionId };
}

test('a forced restart moves the chat bridge to the new pty, so its next message is written there', (t) => {
  const shell = startRestartableShell(t);
  const bridge = shell.attach('bridge');
  const panel = shell.attach('panel');
  panel.emit('close');
  const restartedPanel = shell.attach('panel', { forceRestart: true });
  const [oldPty, newPty] = shell.spawned;
  assert.equal(oldPty.killed, true);
  oldPty.emitExit();
  bridge.frames.length = 0;

  newPty.emitData('new-pty-output');
  bridge.emit('message', JSON.stringify({ type: 'input', data: 'hello from chat' }));

  assert.deepEqual(oldPty.writes, []);
  assert.deepEqual(newPty.writes, ['hello from chat']);
  assert.ok(bridge.frames.some((frame) => frame.includes('new-pty-output')));
  assert.ok(restartedPanel.frames.some((frame) => frame.includes('new-pty-output')));
});

test('a forced restart reports the killed pty as ended, so the session activity is reset', (t) => {
  const shell = startRestartableShell(t);
  shell.attach('bridge');
  shell.attach('panel', { forceRestart: true });

  assert.deepEqual(shell.ptyExits, [shell.sessionId]);
});

test('input with no live pty behind it is answered with an exit notice, never dropped silently', (t) => {
  const shell = startRestartableShell(t);
  const bridge = shell.attach('bridge');
  const [pty] = shell.spawned;
  pty.emitExit();
  bridge.frames.length = 0;

  bridge.emit('message', JSON.stringify({ type: 'input', data: 'lost message' }));

  assert.deepEqual(pty.writes, []);
  assert.ok(
    bridge.frames.some((frame) => /Process exited/.test(JSON.parse(frame).data ?? '')),
    'the client is told that no process reads its input'
  );
});

test('a socket left behind by a respawn writes to nothing and is told so', (t) => {
  const shell = startRestartableShell(t);
  const phone = shell.attach('bridge');
  const [firstPty] = shell.spawned;
  firstPty.emitExit();
  // Another device opens the session again: a new pty under the same key.
  shell.attach('panel');
  const [, secondPty] = shell.spawned;
  phone.frames.length = 0;

  phone.emit('message', JSON.stringify({ type: 'input', data: 'from the stale phone' }));

  assert.deepEqual(firstPty.writes, []);
  assert.deepEqual(secondPty.writes, []);
  assert.ok(phone.frames.some((frame) => /Process exited/.test(JSON.parse(frame).data ?? '')));
});

test('a resume that fails falls back to a new Claude session under an id of its own', (t) => {
  const { calls, dependencies } = spawnRecorder('resumed-session-id');
  t.mock.method(os, 'platform', () => 'linux');
  launch(dependencies, { provider: 'claude', hasSession: true });
  t.mock.method(os, 'platform', () => 'win32');
  launch(dependencies, { provider: 'claude', hasSession: true });

  assert.equal(calls[0].command, `claude --resume "resumed-session-id" || claude --session-id "${FRESH_SESSION_ID}"`);
  assert.equal(
    calls[1].command,
    `claude --resume "resumed-session-id"; if ($LASTEXITCODE -ne 0) { claude --session-id "${FRESH_SESSION_ID}" }`
  );
});

test('a Claude terminal carries the app session id, so hooks name the session whatever id Claude runs under', () => {
  const { calls, dependencies } = spawnRecorder('resumed-session-id');
  const socket = createFakeSocket();
  handleShellConnection(socket as never, dependencies);
  socket.emit('message', JSON.stringify({
    type: 'init', projectPath: process.cwd(), sessionId: 'app-session-7', hasSession: true, provider: 'claude',
  }));
  launch(dependencies, { provider: 'plain-shell', isPlainShell: true, initialCommand: 'echo hi' });

  assert.equal(calls[0].env.CODECLI_APP_SESSION_ID, 'app-session-7');
  assert.equal('CODECLI_APP_SESSION_ID' in calls[1].env, false);
});

test('an input with an id is acknowledged once it is written to the live pty', (t) => {
  const shell = startRestartableShell(t);
  const bridge = shell.attach('bridge');
  const [pty] = shell.spawned;
  bridge.frames.length = 0;

  bridge.emit('message', JSON.stringify({ type: 'input', data: 'hello', id: 'in-1' }));

  assert.deepEqual(pty.writes, ['hello']);
  assert.deepEqual(bridge.frames.map((frame) => JSON.parse(frame)), [{ type: 'input_ack', id: 'in-1' }]);
});

test('an input with an id and no live pty gets an input_error with that id, never a silent drop', (t) => {
  const shell = startRestartableShell(t);
  const bridge = shell.attach('bridge');
  const [pty] = shell.spawned;
  pty.emitExit();
  bridge.frames.length = 0;

  bridge.emit('message', JSON.stringify({ type: 'input', data: 'lost?', id: 'in-2' }));

  assert.deepEqual(pty.writes, []);
  const frames = bridge.frames.map((frame) => JSON.parse(frame));
  assert.deepEqual(frames.filter((frame) => frame.type === 'input_error'), [{ type: 'input_error', id: 'in-2' }]);
});

test('a resume with a fallback tells the server which new claude id the fallback would run under', () => {
  const planned: Array<[string, string]> = [];
  const dependencies = {
    resolveProviderSessionId: () => 'resumed-session-id',
    createSessionId: () => FRESH_SESSION_ID,
    spawnPty: () => createFakePty() as never,
    onResumeFallbackPlanned: (appSessionId: string, fallbackSessionId: string) => {
      planned.push([appSessionId, fallbackSessionId]);
    },
  };
  const appSessionId = `fallback-plan-${Date.now()}`;
  const socket = createFakeSocket();
  handleShellConnection(socket as never, dependencies);
  socket.emit('message', JSON.stringify({
    type: 'init',
    projectPath: process.cwd(),
    sessionId: appSessionId,
    hasSession: true,
    provider: 'claude',
  }));

  assert.deepEqual(planned, [[appSessionId, FRESH_SESSION_ID]]);
});

test('a detached pty whose agent is still at work is not ended: the countdown starts once it is idle', (t) => {
  let busy = true;
  const checked: Array<string | null> = [];
  const shell = startShellWithMockedClock(t, {
    isSessionBusy: (sessionId: string | null) => { checked.push(sessionId); return busy; },
  });

  shell.socket.emit('close');
  for (let minute = 0; minute < 3 * 60; minute += 1) shell.tick(MINUTE_MS);
  assert.equal(shell.pty.killed, false, 'three hours of work, never ended');
  assert.ok(checked.length >= 170, 'checked about once a minute');
  assert.match(String(checked[0]), /^detached-/);

  busy = false;
  for (let minute = 0; minute < 29; minute += 1) shell.tick(MINUTE_MS);
  assert.equal(shell.pty.killed, false, 'the 30 minutes count from the moment it went idle');
  shell.tick(MINUTE_MS);
  shell.tick(MINUTE_MS);
  assert.equal(shell.pty.killed, true);
});

test('work that starts again during the countdown restarts it', (t) => {
  let busy = false;
  const shell = startShellWithMockedClock(t, { isSessionBusy: () => busy });

  const minutes = (count: number) => { for (let minute = 0; minute < count; minute += 1) shell.tick(MINUTE_MS); };
  shell.socket.emit('close');
  minutes(20);
  busy = true;
  minutes(2);
  busy = false;
  minutes(25);
  assert.equal(shell.pty.killed, false);
  minutes(6);
  assert.equal(shell.pty.killed, true);
});

test('with the idle close set to never a detached idle pty is never ended', (t) => {
  const shell = startShellWithMockedClock(t, { getIdleCloseMs: () => null });

  shell.socket.emit('close');
  for (let minute = 0; minute < 10 * 60; minute += 1) shell.tick(MINUTE_MS);
  assert.equal(shell.pty.killed, false);
});

test('with the idle close set to 2 hours a detached idle pty is ended after 2 hours, not 30 minutes', (t) => {
  const shell = startShellWithMockedClock(t, { getIdleCloseMs: () => 2 * 60 * MINUTE_MS });

  shell.socket.emit('close');
  for (let minute = 0; minute < 119; minute += 1) shell.tick(MINUTE_MS);
  assert.equal(shell.pty.killed, false);
  shell.tick(MINUTE_MS);
  assert.equal(shell.pty.killed, true);
});

test('a dead pty gets one exit notice, not one per input', (t) => {
  const shell = startRestartableShell(t);
  const bridge = shell.attach('bridge');
  const [pty] = shell.spawned;
  pty.emitExit();
  bridge.frames.length = 0;

  for (const id of ['a', 'b', 'c']) bridge.emit('message', JSON.stringify({ type: 'input', data: 'x', id }));

  const frames = bridge.frames.map((frame) => JSON.parse(frame));
  assert.equal(frames.filter((frame) => /Process exited/.test(frame.data ?? '')).length, 1);
  assert.deepEqual(frames.filter((frame) => frame.type === 'input_error').map((frame) => frame.id), ['a', 'b', 'c']);
});

test('output from a pty killed by a restart never reaches the new session', (t) => {
  const shell = startRestartableShell(t);
  const bridge = shell.attach('bridge');
  const restartedPanel = shell.attach('panel', { forceRestart: true });
  const [oldPty] = shell.spawned;
  bridge.frames.length = 0;
  restartedPanel.frames.length = 0;

  oldPty.emitData('late output of the killed pty');

  assert.ok(!bridge.frames.some((frame) => frame.includes('late output')));
  assert.ok(!restartedPanel.frames.some((frame) => frame.includes('late output')));
  const reattached = shell.attach('panel');
  assert.ok(!reattached.frames.some((frame) => frame.includes('late output')), 'not kept in the replay buffer either');
});

test('the Code Mode choice and the light theme share one settings file', () => {
  withClaudeConfig(({ home, projectPath }) => {
    const { calls, dependencies } = spawnRecorder('resumed-session-id');
    const withChoice = { ...dependencies, getClaudeSettingsEnv: () => ({ CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '0' }) };
    launch(withChoice, { provider: 'claude', colorScheme: 'light' }, projectPath);
    launch(withChoice, { provider: 'claude', colorScheme: 'dark' }, projectPath);
    const read = (name: string) => JSON.parse(fs.readFileSync(path.join(home, '.codecli', name), 'utf8')) as unknown;
    const env = { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '0' };
    assert.deepEqual(read('claude-shell-env-0-theme-light.json'), { theme: 'light', env });
    assert.deepEqual(read('claude-shell-env-0.json'), { env });
    assert.equal(calls.length, 2);
    for (const call of calls) assert.equal(call.args.join(' ').split('--settings').length, 2);
  });
});
