import assert from 'node:assert/strict';

import { test } from 'vitest';

import { getToolInputPreview, groupConsecutiveTools, isToolGroupItem } from '@/modules/chat/utils/toolGrouping';
import type { ChatMessage } from '@/shared/types';

const toolMessage = (toolName: string, toolInput: unknown): ChatMessage => ({
  type: 'tool',
  content: '',
  timestamp: '2024-01-01T00:00:00.000Z',
  isToolUse: true,
  toolName,
  toolInput: typeof toolInput === 'string' ? toolInput : JSON.stringify(toolInput),
});

const textMessage = (content: string): ChatMessage => ({
  type: 'assistant',
  content,
  timestamp: '2024-01-01T00:00:00.000Z',
});

const thinkingMessage = (): ChatMessage => ({
  type: 'assistant',
  content: 'deliberating',
  timestamp: '2024-01-01T00:00:00.000Z',
  isThinking: true,
});

test('a run of same-tool calls is grouped, and its latest call says what it works on', () => {
  const items = groupConsecutiveTools([
    toolMessage('Read', { file_path: '/a.ts' }),
    toolMessage('Read', { file_path: '/b.ts' }),
  ]);

  assert.equal(items.length, 1);
  const [group] = items;
  assert.ok(isToolGroupItem(group));
  assert.equal(getToolInputPreview(group.messages[group.messages.length - 1]), '/b.ts');
});

test('the row names the latest call, however many came before it', () => {
  const items = groupConsecutiveTools([
    toolMessage('Read', { file_path: '/a.ts' }),
    toolMessage('Read', { file_path: '/b.ts' }),
    toolMessage('Read', { file_path: '/c.ts' }),
    toolMessage('Read', { file_path: '/d.ts' }),
  ]);

  const [group] = items;
  assert.ok(isToolGroupItem(group));
  assert.equal(getToolInputPreview(group.messages[group.messages.length - 1]), '/d.ts');
});

test('a single tool call folds too, except a command, whose own row is already closed', () => {
  const [read] = groupConsecutiveTools([toolMessage('Read', { file_path: '/a.ts' })]);
  assert.ok(isToolGroupItem(read));
  assert.equal(read.messages.length, 1);

  const [bash] = groupConsecutiveTools([toolMessage('Bash', { command: 'npm test' })]);
  assert.equal(isToolGroupItem(bash), false);
});

test('different tools fold into the same row, which names the latest one', () => {
  const items = groupConsecutiveTools([
    toolMessage('Read', { file_path: '/a.ts' }),
    toolMessage('Bash', { command: 'npm test' }),
    toolMessage('Write', { file_path: '/b.ts' }),
  ]);

  assert.equal(items.length, 1);
  const [group] = items;
  assert.ok(isToolGroupItem(group));
  assert.equal(group.toolName, 'Write');
  assert.equal(getToolInputPreview(group.messages[group.messages.length - 1]), 'b.ts');
  assert.equal(group.messages.length, 3);
});

test('a question or a plan for the person never hides inside a run', () => {
  const items = groupConsecutiveTools([
    toolMessage('Read', { file_path: '/a.ts' }),
    toolMessage('AskUserQuestion', { questions: [] }),
    toolMessage('ExitPlanMode', { plan: 'x' }),
  ]);

  assert.equal(items.length, 3);
  assert.deepEqual(items.map(isToolGroupItem), [true, false, false]);
});

test('a text turn splits a run', () => {
  const items = groupConsecutiveTools([
    toolMessage('Read', { file_path: '/a.ts' }),
    textMessage('some prose'),
    toolMessage('Read', { file_path: '/b.ts' }),
  ]);

  assert.equal(items.length, 3);
  assert.deepEqual(items.map(isToolGroupItem), [true, false, true]);
});

test('an unparsable tool input does not throw while grouping', () => {
  const items = groupConsecutiveTools([
    toolMessage('Read', '{not json'),
    toolMessage('Read', '{also not json'),
  ]);

  const [group] = items;
  assert.ok(isToolGroupItem(group));
  // Read's getValue reads .file_path off the parsed input; the unparsable input
  // stays a string, so there is nothing to show. The group must still form, the
  // raw JSON must not leak into the summary line.
  assert.equal(getToolInputPreview(group.messages[group.messages.length - 1]), '');
});

test('a tool with no config is previewed by what it operated on', () => {
  // Exercises the other half of getToolInputPreview: unknown tools resolve to
  // the Default config, whose title summarizes the input. Previewing the
  // config's own label instead made every unmapped provider tool collapse into
  // an identical, meaningless "Parameters, Parameters" line.
  const items = groupConsecutiveTools([
    toolMessage('SomeUnknownTool', { command: 'npm test' }),
    toolMessage('SomeUnknownTool', { file_path: '/repo/a.ts' }),
  ]);

  const [group] = items;
  assert.ok(isToolGroupItem(group));
  assert.equal(getToolInputPreview(group.messages[group.messages.length - 1]), '/repo/a.ts');
});

test('the group carries the run\u2019s first timestamp, which is what the search jump matches on', () => {
  const items = groupConsecutiveTools([
    { ...toolMessage('Read', { file_path: '/a.ts' }), timestamp: '2024-01-01T10:00:00.000Z' },
    { ...toolMessage('Read', { file_path: '/b.ts' }), timestamp: '2024-01-01T10:00:05.000Z' },
  ]);

  const [group] = items;
  assert.ok(isToolGroupItem(group));
  assert.equal(group.timestamp, '2024-01-01T10:00:00.000Z');
});

test('hidden reasoning between two tool calls does not split the run', () => {
  // Codex interleaves reasoning between consecutive tool calls; with thinking
  // turned off those messages render nothing, so splitting on them would show
  // two ungrouped rows with an invisible gap between them.
  const items = groupConsecutiveTools([
    toolMessage('Read', { file_path: '/a.ts' }),
    thinkingMessage(),
    toolMessage('Read', { file_path: '/b.ts' }),
  ], false);

  assert.equal(items.length, 1);
  assert.equal(isToolGroupItem(items[0]), true);
});

test('reasoning the user can see does split the run', () => {
  const items = groupConsecutiveTools([
    toolMessage('Read', { file_path: '/a.ts' }),
    thinkingMessage(),
    toolMessage('Read', { file_path: '/b.ts' }),
  ], true);

  assert.equal(items.length, 3);
  assert.deepEqual(items.map(isToolGroupItem), [true, false, true]);
});

test('showThinking defaults to on, so a caller that omits it does not collapse a visible turn', () => {
  const withThinkingShown = groupConsecutiveTools([
    toolMessage('Read', { file_path: '/a.ts' }),
    thinkingMessage(),
    toolMessage('Read', { file_path: '/b.ts' }),
  ]);

  assert.equal(withThinkingShown.length, 3);
});

test('a subagent container is never absorbed into a group', () => {
  // It renders its own nested transcript, so collapsing it into a one-line
  // summary would hide the whole subagent run.
  const items = groupConsecutiveTools([
    toolMessage('Task', { prompt: 'a' }),
    { ...toolMessage('Task', { prompt: 'b' }), isSubagentContainer: true },
  ]);

  assert.equal(items.length, 2);
  assert.deepEqual(items.map(isToolGroupItem), [true, false]);
});

test('consecutive workflow launches keep their own cards instead of folding into a run', () => {
  // A collapsed run mounts nothing until expanded, which would hide two
  // workflows' names, statuses and the anchors the background-tasks strip
  // scrolls to.
  const items = groupConsecutiveTools([
    toolMessage('Workflow', { script: "export const meta = { name: 'a' }" }),
    toolMessage('Workflow', { script: "export const meta = { name: 'b' }" }),
  ]);

  assert.equal(items.length, 2);
  assert.ok(items.every((item) => !isToolGroupItem(item)));
});

/**
 * Grouping re-runs on every 100ms stream tick over a fresh array. The group
 * objects it hands back are props of the memoized ToolGroupContainer, so a run
 * whose rows did not change has to come back as the very same object — or
 * every collapsed group in the transcript re-renders ten times a second.
 */
test('an unchanged run comes back as the same group object', () => {
  const first = toolMessage('Read', { file_path: '/a.ts' });
  const second = toolMessage('Read', { file_path: '/b.ts' });
  const tail = textMessage('done');

  const [groupA] = groupConsecutiveTools([first, second, tail]);
  // A later tick: same rows, new array, plus a row appended after the run.
  const [groupB] = groupConsecutiveTools([first, second, tail, textMessage('more')]);

  assert.ok(isToolGroupItem(groupA) && isToolGroupItem(groupB));
  assert.equal(groupB, groupA, 'the group object must survive a stream tick');
  assert.equal(groupB.messages, groupA.messages, 'and so must its messages array');
});

test('a run that grew, changed rows, or changed showThinking is rebuilt', () => {
  const first = toolMessage('Read', { file_path: '/a.ts' });
  const second = toolMessage('Read', { file_path: '/b.ts' });

  const [initial] = groupConsecutiveTools([first, second]);
  assert.ok(isToolGroupItem(initial));

  const [grown] = groupConsecutiveTools([first, second, toolMessage('Read', { file_path: '/c.ts' })]);
  assert.ok(isToolGroupItem(grown));
  assert.notEqual(grown, initial);
  assert.equal(getToolInputPreview(grown.messages[grown.messages.length - 1]), '/c.ts');

  // A tool result arriving re-projects the row into a new object.
  const [replaced] = groupConsecutiveTools([first, { ...second, toolResult: { content: 'ok' } }]);
  assert.ok(isToolGroupItem(replaced));
  assert.notEqual(replaced, initial);

  // Hidden reasoning both joins runs and changes what the preview names.
  const [rehidden] = groupConsecutiveTools([first, thinkingMessage(), second], false);
  assert.ok(isToolGroupItem(rehidden));
  assert.notEqual(rehidden, initial);
});
