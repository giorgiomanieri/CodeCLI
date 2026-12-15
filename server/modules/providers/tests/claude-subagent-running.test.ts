import assert from 'node:assert/strict';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { isSubagentRunning, readSubagentIsRunning } from '@/modules/providers/list/claude/claude-subagents.service.js';

const turn = (role: 'user' | 'assistant', content: unknown, stopReason?: string) => ({
  type: role, message: { role, content, ...(stopReason ? { stop_reason: stopReason } : {}) },
});
const call = (name: string) => turn('assistant', [{ type: 'tool_use', id: 't1', name, input: {} }], 'tool_use');
const result = turn('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }]);
const prompt = turn('user', 'Do it');
/** What Claude Code records of each request: it carries a message that is no turn. */
const requestRecord = { type: 'api-request-blob', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'REPL' }] } };

test('an agent runs until its last turn is a reply that calls no tool', () => {
  assert.equal(isSubagentRunning([]), true);
  assert.equal(isSubagentRunning([prompt]), true);
  assert.equal(isSubagentRunning([prompt, call('Bash')]), true);
  assert.equal(isSubagentRunning([prompt, call('Bash'), result]), true);
  assert.equal(isSubagentRunning([prompt, turn('assistant', [{ type: 'text', text: 'Done' }], 'end_turn'), requestRecord]), false);
});

test('an agent that handed its report back, or was interrupted, is over', () => {
  assert.equal(isSubagentRunning([prompt, call('SubagentHandback'), result]), false);
  assert.equal(isSubagentRunning([prompt, call('Bash'), turn('user', [{ type: 'text', text: '[Request interrupted by user]' }])]), false);
});

test('a tool call written as several rows with a stop_sequence is still running', () => {
  assert.equal(isSubagentRunning([prompt, turn('assistant', [{ type: 'tool_use', name: 'Bash' }], 'stop_sequence')]), true);
});

test('the end of a long transcript is enough to know', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'subagent-running-'));
  const file = path.join(dir, 'agent-a.jsonl');
  try {
    await writeFile(file, `${JSON.stringify(turn('user', 'x'.repeat(400_000)))}\n${JSON.stringify(call('Bash'))}\n`);
    assert.equal(await readSubagentIsRunning(file), true);
    await appendFile(file, `${JSON.stringify(turn('assistant', [{ type: 'text', text: 'Done' }], 'end_turn'))}\n`);
    assert.equal(await readSubagentIsRunning(file), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
