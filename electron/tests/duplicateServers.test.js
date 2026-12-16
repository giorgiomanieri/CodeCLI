import assert from 'node:assert/strict';
import test from 'node:test';

import { DuplicateServerCleaner, findLeftoverServers } from '../duplicateServers.js';

const OWN_PORT = 3011;
const ENTRY = 'node D:\\CodeCLI\\dist-server\\server\\index.js';

/** The app (1) with its server (10), a session in it (11), and the user's own terminal (50). */
function snapshot({ processes = [], connections = [] } = {}) {
  return {
    processes: [
      { pid: 1, parentPid: 0, startTime: 100, commandLine: 'CodeCLI.exe' },
      { pid: 10, parentPid: 1, startTime: 200, commandLine: ENTRY },
      { pid: 11, parentPid: 10, startTime: 300, commandLine: 'claude.exe' },
      { pid: 50, parentPid: 0, startTime: 100, commandLine: 'powershell.exe' },
      ...processes,
    ],
    connections: [{ pid: 10, port: OWN_PORT, listening: true }, ...connections],
  };
}

const server = (pid, parentPid, startTime = 400) => ({ pid, parentPid, startTime, commandLine: ENTRY });
const listens = (pid, port) => ({ pid, port, listening: true });
const pids = (found) => found.map((item) => item.pid);

test('a server started from a session of the app, or whose starter is gone, is left over', () => {
  const found = findLeftoverServers(snapshot({
    processes: [server(20, 11), server(21, 999), server(22, 60), { pid: 60, parentPid: 0, startTime: 900, commandLine: 'notepad.exe' }],
    connections: [listens(20, 3099), listens(21, 3098), listens(22, 3097)],
  }), OWN_PORT);
  // 22's parent pid now belongs to a program younger than it: the real one is gone.
  assert.deepEqual(pids(found), [20, 21, 22]);
});

test('the app\'s own server, one the user runs in a terminal and other programs are left alone', () => {
  const found = findLeftoverServers(snapshot({
    processes: [server(30, 50), { pid: 31, parentPid: 999, startTime: 400, commandLine: 'node D:\\other\\app.js' }],
    connections: [listens(30, 3099), listens(31, 8080)],
  }), OWN_PORT);
  assert.deepEqual(found, []);
});

test('programs that only passed the command on do not count as a starter, a terminal somebody has open does', () => {
  const under = (pid, parentCommand) => [
    { pid: pid + 100, parentPid: 999, startTime: 300, commandLine: parentCommand },
    server(pid, pid + 100),
  ];
  const starters = {
    20: '"C:\\Program Files\\Git\\usr\\bin\\env.exe" -u HOME node index.js',
    21: '"C:\\Program Files\\Git\\bin\\bash.exe" -c "node index.js"',
    22: 'C:\\windows\\system32\\cmd.exe /d /s /c "tsx index.ts"',
    23: 'powershell.exe -NoProfile -Command "node index.js"',
    30: '"C:\\Program Files\\Git\\bin\\bash.exe" --login -i',
    31: 'C:\\windows\\system32\\cmd.exe',
    32: 'powershell.exe -noexit -command "prompt"',
    33: 'C:\\windows\\explorer.exe',
  };
  const found = findLeftoverServers(snapshot({
    processes: Object.entries(starters).flatMap(([pid, command]) => under(Number(pid), command)),
    connections: Object.keys(starters).map((pid) => listens(Number(pid), 4000 + Number(pid))),
  }), OWN_PORT);
  assert.deepEqual(pids(found), [20, 21, 22, 23]);
});

test('nothing is left over when the app\'s own server cannot be told apart', () => {
  assert.deepEqual(findLeftoverServers(snapshot({ processes: [server(20, 999)], connections: [listens(20, 3099)] }), 4000), []);
});

test('the server from which the app itself was started is never left over', () => {
  const data = snapshot({ processes: [server(5, 999, 50)], connections: [listens(5, 3099)] });
  data.processes[0].parentPid = 5;
  assert.deepEqual(findLeftoverServers(data, OWN_PORT), []);
});

function makeCleaner({ isCodeCli = true } = {}) {
  const state = { connections: [listens(20, 3099)], stopped: [], logs: [] };
  const cleaner = new DuplicateServerCleaner({
    getOwnPort: () => OWN_PORT,
    log: (line) => state.logs.push(line),
    deps: {
      readSnapshot: async () => snapshot({ processes: [server(20, 11)], connections: state.connections }),
      isCodeCliServer: async () => isCodeCli,
      stopProcessTree: async (pid) => { state.stopped.push(pid); return true; },
    },
  });
  return { cleaner, state };
}

test('a left over server is stopped at the third check in a row without anybody connected', async () => {
  const { cleaner, state } = makeCleaner();
  await cleaner.check();
  await cleaner.check();
  assert.deepEqual(state.stopped, []);
  await cleaner.check();
  assert.deepEqual(state.stopped, [20]);
  assert.match(state.logs[0], /3099.*stopped/);
});

test('somebody connected starts the count again', async () => {
  const { cleaner, state } = makeCleaner();
  await cleaner.check();
  await cleaner.check();
  state.connections = [listens(20, 3099), { pid: 20, port: 3099, listening: false }];
  await cleaner.check();
  state.connections = [listens(20, 3099)];
  await cleaner.check();
  await cleaner.check();
  assert.deepEqual(state.stopped, []);
});

test('a server that does not answer as CodeCLI is never stopped', async () => {
  const { cleaner, state } = makeCleaner({ isCodeCli: false });
  for (let i = 0; i < 4; i += 1) await cleaner.check();
  assert.deepEqual(state.stopped, []);
});
