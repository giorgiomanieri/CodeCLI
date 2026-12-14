import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import {
  assignLaunchParents,
  extractLaunchFacts,
} from '@/modules/providers/list/claude/claude-launched-sessions.js';
import { ClaudeSessionSynchronizer } from '@/modules/providers/list/claude/claude-session-synchronizer.provider.js';

const START_TOOL = 'mcp__ccd_session__start_session';

function startToolUse(id: string, title: string, timestamp: string): string {
  return JSON.stringify({
    type: 'assistant',
    timestamp,
    sessionId: 'launcher',
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id, name: START_TOOL, input: { title, name: title.toLowerCase(), context: 'fresh' } }],
    },
  });
}

function toolResult(id: string, text: string, timestamp: string): string {
  return JSON.stringify({
    type: 'user',
    timestamp,
    sessionId: 'launcher',
    message: {
      role: 'user',
      content: [{ tool_use_id: id, type: 'tool_result', content: [{ type: 'text', text }] }],
    },
  });
}

function userLine(content: string, sessionId = 'child'): string {
  return JSON.stringify({
    type: 'user',
    isMeta: true,
    timestamp: '2026-12-12T22:45:15.240Z',
    cwd: '/workspace/demo',
    sessionId,
    message: { role: 'user', content },
  });
}

const CROSS_SESSION_MESSAGE =
  'Another Claude session sent a message:\n<cross-session-message from="local_00000000-0000-4000-8000-000000000001" from-name="Regia">\nhello\n</cross-session-message>';

test('a start_session call with a successful result yields its title timestamped at the result', () => {
  const facts = extractLaunchFacts([
    userLine('plan the work', 'launcher'),
    startToolUse('toolu_1', 'Clima', '2026-12-06T19:24:37.456Z'),
    toolResult('toolu_1', 'Started session "Clima" (session_id: local_x, name: clima). It runs on its own.', '2026-12-06T19:24:37.663Z'),
  ]);

  assert.deepEqual(facts.startedTitles, [{ title: 'Clima', at: '2026-12-06T19:24:37.663Z' }]);
  assert.equal(facts.launchedTitle, null);
});

test('a start_session call whose result did not start a session yields no title', () => {
  const facts = extractLaunchFacts([
    startToolUse('toolu_1', 'Clima', '2026-12-06T19:24:37.456Z'),
    toolResult('toolu_1', 'No card was shown: the user declined.', '2026-12-06T19:24:37.663Z'),
  ]);

  assert.deepEqual(facts.startedTitles, []);
});

test('a session opened by a cross-session message takes its agentName as launched title', () => {
  const facts = extractLaunchFacts([
    JSON.stringify({ type: 'queue-operation', operation: 'enqueue', sessionId: 'child', timestamp: '2026-12-12T22:45:15.214Z' }),
    userLine(CROSS_SESSION_MESSAGE),
    JSON.stringify({ type: 'agent-name', agentName: 'Clima', sessionId: 'child' }),
    JSON.stringify({ type: 'agent-name', agentName: 'Later name', sessionId: 'child' }),
  ]);

  assert.equal(facts.launchedTitle, 'Clima');
  assert.deepEqual(facts.startedTitles, []);
});

test('a normal session has no launched title even when it carries an agentName', () => {
  const facts = extractLaunchFacts([
    userLine('just a normal prompt'),
    JSON.stringify({ type: 'agent-name', agentName: 'Clima', sessionId: 'child' }),
    userLine(CROSS_SESSION_MESSAGE),
  ]);

  assert.equal(facts.launchedTitle, null);
});

test('a child goes to the launcher whose latest launch of its title is not after its creation', () => {
  const parents = assignLaunchParents([
    { sessionId: 'regia-old', projectPath: '/p', createdAt: '2026-12-01T00:00:00.000Z', launchedTitle: null, startedTitles: [{ title: 'Clima', at: '2026-12-02T10:00:00.000Z' }] },
    { sessionId: 'regia-new', projectPath: '/p', createdAt: '2026-12-05T00:00:00.000Z', launchedTitle: null, startedTitles: [{ title: 'Clima', at: '2026-12-06T10:00:00.000Z' }] },
    { sessionId: 'clima-1', projectPath: '/p', createdAt: '2026-12-02T10:00:01.000Z', launchedTitle: 'Clima', startedTitles: [] },
    { sessionId: 'clima-2', projectPath: '/p', createdAt: '2026-12-06T10:00:01.000Z', launchedTitle: 'Clima', startedTitles: [] },
    { sessionId: 'clima-3', projectPath: '/p', createdAt: '2026-12-12T22:45:15.000Z', launchedTitle: 'Clima', startedTitles: [] },
  ]);

  assert.equal(parents.get('clima-1'), 'regia-old');
  assert.equal(parents.get('clima-2'), 'regia-new');
  assert.equal(parents.get('clima-3'), 'regia-new');
  assert.equal(parents.has('regia-old'), false);
  assert.equal(parents.has('regia-new'), false);
});

test('a launcher in another project is never a parent', () => {
  const parents = assignLaunchParents([
    { sessionId: 'regia', projectPath: '/other', createdAt: '2026-12-01T00:00:00.000Z', launchedTitle: null, startedTitles: [{ title: 'Clima', at: '2026-12-02T10:00:00.000Z' }] },
    { sessionId: 'clima', projectPath: '/p', createdAt: '2026-12-03T00:00:00.000Z', launchedTitle: 'Clima', startedTitles: [] },
  ]);

  assert.equal(parents.size, 0);
});

test('a child created before any launch of its title has no parent', () => {
  const parents = assignLaunchParents([
    { sessionId: 'regia', projectPath: '/p', createdAt: '2026-12-01T00:00:00.000Z', launchedTitle: null, startedTitles: [{ title: 'Clima', at: '2026-12-05T10:00:00.000Z' }] },
    { sessionId: 'clima', projectPath: '/p', createdAt: '2026-12-03T00:00:00.000Z', launchedTitle: 'Clima', startedTitles: [] },
    { sessionId: 'vista', projectPath: '/p', createdAt: '2026-12-06T00:00:00.000Z', launchedTitle: 'Vista', startedTitles: [] },
  ]);

  assert.equal(parents.size, 0);
});

test('synchronizing a launcher and its launched session links the child to the launcher', { concurrency: false }, async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'claude-launched-home-'));
  const previousDatabasePath = process.env.DATABASE_PATH;
  const originalHomedir = os.homedir;
  (os as any).homedir = () => tmp;
  closeConnection();
  process.env.DATABASE_PATH = path.join(tmp, 'auth.db');
  await initializeDatabase();
  try {
    const projectDir = path.join(tmp, '.claude', 'projects', '-workspace-demo');
    await mkdir(projectDir, { recursive: true });
    const launcherPath = path.join(projectDir, 'launcher.jsonl');
    const childPath = path.join(projectDir, 'child.jsonl');
    await writeFile(launcherPath, [
      userLine('start the team', 'launcher'),
      startToolUse('toolu_1', 'Clima', '2026-01-01T00:00:00.000Z'),
      toolResult('toolu_1', 'Started session "Clima" (session_id: local_x, name: clima).', '2026-01-01T00:00:00.200Z'),
      '',
    ].join('\n'), 'utf8');
    await writeFile(childPath, [
      userLine(CROSS_SESSION_MESSAGE, 'child'),
      JSON.stringify({ type: 'agent-name', agentName: 'Clima', sessionId: 'child' }),
      '',
    ].join('\n'), 'utf8');

    const synchronizer = new ClaudeSessionSynchronizer();
    // The child is indexed first: the launcher's facts only arrive with the
    // second file, and the link must still be made.
    const childId = await synchronizer.synchronizeFile(childPath);
    assert.equal(sessionsDb.getSessionById(childId!)?.launched_by_session_id ?? null, null);
    const launcherId = await synchronizer.synchronizeFile(launcherPath);

    assert.equal(sessionsDb.getSessionById(childId!)?.launched_by_session_id, launcherId);
    assert.equal(sessionsDb.getSessionById(launcherId!)?.launched_by_session_id ?? null, null);
  } finally {
    (os as any).homedir = originalHomedir;
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await rm(tmp, { recursive: true, force: true });
  }
});
