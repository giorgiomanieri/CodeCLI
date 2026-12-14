import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import express, { type NextFunction, type Request, type Response } from 'express';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { listClaudeSubagents } from '@/modules/providers/list/claude/claude-subagents.service.js';
import providerRouter from '@/modules/providers/provider.routes.js';
import { AppError } from '@/shared/utils.js';

const PROVIDER_SESSION_ID = 'aaaaaaaa-1111-2222-3333-444444444444';

const row = (agentId: string, timestamp: string, message: Record<string, unknown>) => JSON.stringify({
  type: message.role,
  isSidechain: true,
  sessionId: PROVIDER_SESSION_ID,
  agentId,
  timestamp,
  message,
});

type Fixture = { projectDir: string; transcriptPath: string; subagentsDir: string };

async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'claude-subagents-'));
  const projectDir = path.join(root, 'projects', 'encoded-project');
  const subagentsDir = path.join(projectDir, PROVIDER_SESSION_ID, 'subagents');
  await mkdir(projectDir, { recursive: true });
  try {
    await run({ projectDir, transcriptPath: path.join(projectDir, `${PROVIDER_SESSION_ID}.jsonl`), subagentsDir });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function writeAgent(subagentsDir: string, agentId: string, lines: string[], meta?: object): Promise<void> {
  await mkdir(subagentsDir, { recursive: true });
  await writeFile(path.join(subagentsDir, `agent-${agentId}.jsonl`), lines.join('\n') + '\n', 'utf8');
  if (meta) {
    await writeFile(path.join(subagentsDir, `agent-${agentId}.meta.json`), JSON.stringify(meta), 'utf8');
  }
}

async function withServer(
  fixture: Fixture,
  run: (baseUrl: string, sessionId: string) => Promise<void>,
): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const databaseDir = await mkdtemp(path.join(os.tmpdir(), 'claude-subagents-db-'));
  closeConnection();
  process.env.DATABASE_PATH = path.join(databaseDir, 'auth.db');
  await writeFile(process.env.DATABASE_PATH, '');
  await initializeDatabase();

  const app = express().use(express.json()).use('/api/providers', providerRouter);
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({ success: false, error: { code: error.code } });
      return;
    }
    res.status(500).json({ success: false });
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const now = new Date().toISOString();
    await writeFile(fixture.transcriptPath, '', { flag: 'a' });
    const sessionId = sessionsDb.createSession(
      PROVIDER_SESSION_ID, 'claude', path.dirname(fixture.projectDir), 'Subagent session', now, now, fixture.transcriptPath,
    );
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/providers`, sessionId);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await rm(databaseDir, { recursive: true, force: true });
  }
}

test('listsSubagentsNewestFirst', async () => {
  await withFixture(async ({ projectDir, subagentsDir }) => {
    await writeAgent(subagentsDir, 'old1', [
      row('old1', '2026-12-14T10:00:00.000Z', { role: 'user', content: 'go' }),
      row('old1', '2026-12-14T10:01:00.000Z', { role: 'assistant', content: [{ type: 'text', text: 'done' }] }),
    ], { agentType: 'Explore', description: 'Old one' });
    await writeAgent(subagentsDir, 'new2', [
      row('new2', '2026-12-14T11:00:00.000Z', { role: 'user', content: 'go' }),
    ]);
    // No meta: description and type come from the parent's launch row.
    await writeFile(
      path.join(projectDir, `${PROVIDER_SESSION_ID}.jsonl`),
      JSON.stringify({
        type: 'user',
        sessionId: PROVIDER_SESSION_ID,
        toolUseResult: { agentId: 'new2', description: 'From launch', agentType: 'general-purpose' },
      }) + '\n',
    );

    const list = await listClaudeSubagents(projectDir, PROVIDER_SESSION_ID);
    assert.deepEqual(list.map((item) => item.agentId), ['new2', 'old1']);
    assert.equal(list[0].description, 'From launch');
    assert.equal(list[0].subagentType, 'general-purpose');
    assert.equal(list[1].description, 'Old one');
    assert.equal(list[1].subagentType, 'Explore');
    assert.equal(list[1].startedAt, '2026-12-14T10:00:00.000Z');
    assert.equal(list[1].lastActivityAt, '2026-12-14T10:01:00.000Z');
    assert.equal(list[1].messageCount, 2);
  });
});

test('returnsEmptyWhenNoSubagentsDir', async () => {
  await withFixture(async ({ projectDir, transcriptPath }) => {
    assert.deepEqual(await listClaudeSubagents(projectDir, PROVIDER_SESSION_ID), []);
    await withServer({ projectDir, transcriptPath, subagentsDir: '' }, async (baseUrl, sessionId) => {
      const response = await fetch(`${baseUrl}/sessions/${sessionId}/subagents`);
      assert.equal(response.status, 200);
      assert.deepEqual(((await response.json()) as { data: unknown }).data, { subagents: [] });
    });
  });
});

test('skipsTruncatedLastLine', async () => {
  await withFixture(async (fixture) => {
    await writeAgent(fixture.subagentsDir, 'live1', [
      row('live1', '2026-12-14T10:00:00.000Z', { role: 'user', content: 'hello agent' }),
      row('live1', '2026-12-14T10:00:05.000Z', { role: 'assistant', content: [{ type: 'text', text: 'working' }] }),
      '{"type":"assistant","timestamp":"2026-12-14T10:00:09.000Z","message":{"role":"assis',
    ]);

    const list = await listClaudeSubagents(fixture.projectDir, PROVIDER_SESSION_ID);
    assert.equal(list.length, 1);
    assert.equal(list[0].messageCount, 2);
    assert.equal(list[0].lastActivityAt, '2026-12-14T10:00:05.000Z');

    await withServer(fixture, async (baseUrl, sessionId) => {
      const response = await fetch(`${baseUrl}/sessions/${sessionId}/subagents/live1/messages`);
      assert.equal(response.status, 200);
      const { data } = (await response.json()) as { data: { messages: any[]; total: number } };
      assert.equal(data.messages.length, 2);
    });
  });
});

test('rejectsPathTraversalAgentId', async () => {
  await withFixture(async (fixture) => {
    // A readable transcript exists outside the subagents folder.
    await writeFile(
      path.join(fixture.projectDir, 'agent-secret.jsonl'),
      row('secret', '2026-12-14T10:00:00.000Z', { role: 'user', content: 'secret' }) + '\n',
    );
    await writeAgent(fixture.subagentsDir, 'real1', [
      row('real1', '2026-12-14T10:00:00.000Z', { role: 'user', content: 'x' }),
    ]);

    await withServer(fixture, async (baseUrl, sessionId) => {
      for (const attempt of ['..%2F..%2Fagent-secret', '..%2Fsubagents%2Freal1', 'a.b']) {
        const response = await fetch(`${baseUrl}/sessions/${sessionId}/subagents/${attempt}/messages`);
        assert.equal(response.status, 404, attempt);
      }
      const missing = await fetch(`${baseUrl}/sessions/${sessionId}/subagents/nope/messages`);
      assert.equal(missing.status, 404);
    });
  });
});

test('transcriptIsNormalized', async () => {
  await withFixture(async (fixture) => {
    await writeAgent(fixture.subagentsDir, 'norm1', [
      row('norm1', '2026-12-14T10:00:00.000Z', { role: 'user', content: 'Survey the repo' }),
      row('norm1', '2026-12-14T10:00:01.000Z', {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Looking.' },
          { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/repo/package.json' } },
        ],
      }),
      row('norm1', '2026-12-14T10:00:02.000Z', {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{"name":"repo"}' }],
      }),
    ]);

    await withServer(fixture, async (baseUrl, sessionId) => {
      const response = await fetch(`${baseUrl}/sessions/${sessionId}/subagents/norm1/messages`);
      assert.equal(response.status, 200);
      const { data } = (await response.json()) as { data: { messages: any[]; total: number } };
      const kinds = data.messages.map((message: { kind: string }) => message.kind);
      assert.ok(kinds.includes('text'));
      const toolUse = data.messages.find((message: { kind: string }) => message.kind === 'tool_use');
      assert.equal(toolUse.toolName, 'Read');
      assert.equal(toolUse.toolResult.content, '{"name":"repo"}');
      assert.equal(data.total, data.messages.length);
    });
  });
});

test('reportsTheModelOfEachSubagent: the latest real reply names it, a synthetic row does not', async () => {
  await withFixture(async ({ projectDir, subagentsDir }) => {
    await writeAgent(subagentsDir, 'haiku1', [
      row('haiku1', '2026-12-14T10:00:00.000Z', { role: 'user', content: 'go' }),
      row('haiku1', '2026-12-14T10:01:00.000Z', { role: 'assistant', model: 'claude-sonnet-5', content: [{ type: 'text', text: 'first' }] }),
      row('haiku1', '2026-12-14T10:02:00.000Z', { role: 'assistant', model: 'claude-haiku-4-5-20251001', content: [{ type: 'text', text: 'last' }] }),
      row('haiku1', '2026-12-14T10:03:00.000Z', { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'limit notice' }] }),
    ]);
    await writeAgent(subagentsDir, 'silent2', [
      row('silent2', '2026-12-14T09:00:00.000Z', { role: 'user', content: 'go' }),
    ]);

    const subagents = await listClaudeSubagents(projectDir, PROVIDER_SESSION_ID);
    const models = Object.fromEntries(subagents.map((subagent) => [subagent.agentId, subagent.model]));
    assert.deepEqual(models, { haiku1: 'claude-haiku-4-5-20251001', silent2: null });
  });
});

test('parentTranscriptIsReadIncrementally', async () => {
  const { default: fs } = await import('node:fs');
  const { appendFile, stat } = await import('node:fs/promises');
  const { mock } = await import('node:test');
  await withFixture(async ({ projectDir, transcriptPath, subagentsDir }) => {
    const launch = (agentId: string, description: string) => JSON.stringify({
      type: 'user',
      toolUseResult: { agentId, description, agentType: 'Explore' },
    }) + '\n';
    await writeFile(transcriptPath, launch('first', 'First agent'), 'utf8');
    await writeAgent(subagentsDir, 'first', [row('first', '2026-12-14T10:00:00.000Z', { role: 'user', content: 'go' })]);

    const reads = mock.method(fs, 'createReadStream');
    try {
      const parentReads = () => reads.mock.calls
        .filter((call) => call.arguments[0] === transcriptPath)
        .map((call) => (call.arguments[1] as { start?: number } | undefined)?.start ?? 0);

      const firstList = await listClaudeSubagents(projectDir, PROVIDER_SESSION_ID);
      assert.equal(firstList[0].description, 'First agent');
      assert.deepEqual(parentReads(), [0]);

      // Unchanged: not read again.
      await listClaudeSubagents(projectDir, PROVIDER_SESSION_ID);
      assert.deepEqual(parentReads(), [0]);

      // Grown: only the new bytes are read, and the new launch is known.
      const sizeBefore = (await stat(transcriptPath)).size;
      await appendFile(transcriptPath, launch('second', 'Second agent'), 'utf8');
      await writeAgent(subagentsDir, 'second', [row('second', '2026-12-14T10:05:00.000Z', { role: 'user', content: 'go' })]);
      const grown = await listClaudeSubagents(projectDir, PROVIDER_SESSION_ID);
      assert.deepEqual(parentReads(), [0, sizeBefore]);
      assert.deepEqual(grown.map((agent) => agent.description), ['Second agent', 'First agent']);
    } finally {
      reads.mock.restore();
    }
  });
});

test('aHalfWrittenParentRowIsReadOnceComplete', async () => {
  const { appendFile } = await import('node:fs/promises');
  await withFixture(async ({ projectDir, transcriptPath, subagentsDir }) => {
    const full = JSON.stringify({ type: 'user', toolUseResult: { agentId: 'late', description: 'Late agent' } });
    await writeFile(transcriptPath, full.slice(0, 20), 'utf8');
    await writeAgent(subagentsDir, 'late', [row('late', '2026-12-14T10:00:00.000Z', { role: 'user', content: 'go' })]);

    assert.equal((await listClaudeSubagents(projectDir, PROVIDER_SESSION_ID))[0].description, null);
    await appendFile(transcriptPath, full.slice(20) + '\n', 'utf8');
    assert.equal((await listClaudeSubagents(projectDir, PROVIDER_SESSION_ID))[0].description, 'Late agent');
  });
});
