import assert from 'node:assert/strict';

import { test } from 'vitest';

import { findRecentImagePaths, questionDisplayText, selectQuestionImages } from '@/modules/chat/utils/questionImages';
import type { ChatMessage, Question } from '@/shared/types';

const ask = (question: string, descriptions: string[] = []): Question => ({
  question,
  options: descriptions.map((description, index) => ({ label: `Option ${index + 1}`, description })),
});
const row = (fields: Partial<ChatMessage>): ChatMessage => ({ type: 'assistant', content: '', timestamp: '2026-12-17T10:00:00Z', ...fields }) as ChatMessage;

test('a question shows the images it and its options name', () => {
  const questions = [ask('Which one? `C:/r/a b.png`', ['warm, C:/r/warm.png', 'cold'])];
  assert.deepEqual(selectQuestionImages(questions, 0, ['old.png']), { paths: ['C:/r/a b.png', 'C:/r/warm.png'], source: 'question' });
});

test('a question that names none keeps the images of the nearest earlier one', () => {
  const questions = [ask('Good? C:/r/a.png'), ask('Good? C:/r/b.png'), ask('Bigger?')];
  assert.deepEqual(selectQuestionImages(questions, 2, ['old.png']), { paths: ['C:/r/b.png'], source: 'question' });
});

test('with no image named so far the recent ones are offered as such', () => {
  const questions = [ask('Do you like it?'), ask('And C:/r/b.png?')];
  assert.deepEqual(selectQuestionImages(questions, 0, ['C:/r/old.png']), { paths: ['C:/r/old.png'], source: 'recent' });
  assert.deepEqual(selectQuestionImages(questions, 0, []), { paths: [], source: 'recent' });
});

test('recent images are those of the last message that showed one, not the files Claude read', () => {
  const messages = [
    row({ content: 'First try: C:/r/one.png' }),
    row({ content: 'Now: ![render](C:/r/two.png)' }),
    row({ isToolUse: true, toolName: 'Read', toolInput: { file_path: 'C:/r/texture.png' } }),
    row({ content: 'I need a choice from you.' }),
  ];
  assert.deepEqual(findRecentImagePaths(messages), ['C:/r/two.png']);
});

test('a file sent to the person and an answered question count as shown', () => {
  const sent = row({ isToolUse: true, toolName: 'SendUserFile', toolInput: { files: ['C:/r/sheet.jpg', 'C:/r/notes.txt'] } });
  assert.deepEqual(findRecentImagePaths([sent]), ['C:/r/sheet.jpg']);
  const answered = row({ isToolUse: true, toolName: 'AskUserQuestion', toolInput: { questions: [ask('Good? C:/r/q.png')] } });
  assert.deepEqual(findRecentImagePaths([sent, answered]), ['C:/r/q.png']);
  // Some rows carry the input as JSON text.
  assert.deepEqual(findRecentImagePaths([row({ ...sent, toolInput: JSON.stringify(sent.toolInput) })]), ['C:/r/sheet.jpg']);
});

test('images of an earlier turn are not recent', () => {
  assert.deepEqual(findRecentImagePaths([row({ content: 'C:/r/one.png' }), row({ type: 'user', content: 'Thanks, now the logo' })]), []);
});

test('the question reads with file names in the place of paths', () => {
  assert.equal(questionDisplayText('Is it good?\n`C:\\my renders\\day 1.png`'), 'Is it good?\nday 1.png');
  assert.equal(questionDisplayText('Keep /tmp/r/a.png or b.png?'), 'Keep a.png or b.png?');
  assert.equal(questionDisplayText('Use `npm test`?'), 'Use `npm test`?');
});
