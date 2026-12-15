import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import chokidar from 'chokidar';

import {
  createSessionsWatchOptions,
  createWatcherIgnoredMatcher,
} from '@/modules/providers/services/sessions-watcher.service.js';
import {
  closeSubagentsWatcher,
  initializeSubagentsWatcher,
} from '@/modules/providers/services/subagents-watcher.service.js';

test('the ignored matcher skips build output, VCS data, subagents and tool results', () => {
  const root = path.join(os.tmpdir(), 'watch-root');
  const isIgnored = createWatcherIgnoredMatcher(root);

  assert.equal(isIgnored(path.join(root, '-home-me-app', 'abc.jsonl')), false);
  assert.equal(isIgnored(path.join(root, '-home-me-app', 'abc', 'subagents', 'agent-1.jsonl')), true);
  assert.equal(isIgnored(path.join(root, '-home-me-app', 'abc', 'tool-results', 'out.txt')), true);
  assert.equal(isIgnored(path.join(root, 'pkg', 'node_modules', 'dep', 'index.js')), true);
  assert.equal(isIgnored(path.join(root, 'repo', '.git', 'HEAD')), true);
  assert.equal(isIgnored(path.join(root, '-home-me-app', 'abc.jsonl.tmp')), true);
  assert.equal(isIgnored(path.join(root, '-home-me-app', '.DS_Store')), true);
});

test('the ignored matcher never looks above its own root', () => {
  // A home directory under /build or /dist must not hide a whole provider.
  const root = path.join(os.tmpdir(), 'build', 'home', '.claude', 'projects');
  const isIgnored = createWatcherIgnoredMatcher(root);

  assert.equal(isIgnored(root), false);
  assert.equal(isIgnored(path.join(root, '-home-me-app', 'abc.jsonl')), false);
  // Paths outside the root are never judged, whatever their names.
  assert.equal(isIgnored(path.join(root, '..', 'node_modules', 'x.js')), false);
});

test('a child whose name starts with two dots is still inside the root', () => {
  const root = path.join(os.tmpdir(), 'watch-root');
  const isIgnored = createWatcherIgnoredMatcher(root);

  assert.equal(isIgnored(path.join(root, '..archive', 'node_modules', 'x.js')), true);
  assert.equal(isIgnored(path.join(root, '..archive', 'abc.jsonl')), false);
});

test('chokidar reports only session files through the matcher (#1156)', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sessions-watcher-'));
  const files = [
    path.join('-home-me-app', 'abc.jsonl'),
    path.join('-home-me-app', 'abc', 'subagents', 'agent-1.jsonl'),
    path.join('-home-me-app', 'abc', 'tool-results', 'out.txt'),
    path.join('pkg', 'node_modules', 'dep', 'index.js'),
  ];
  for (const file of files) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), '{}\n');
  }

  const watcher = chokidar.watch(root, {
    ignored: createWatcherIgnoredMatcher(root),
    ignoreInitial: false,
    persistent: true,
  });
  const added: string[] = [];
  watcher.on('add', (filePath: string) => {
    added.push(path.relative(root, filePath));
  });

  try {
    await new Promise<void>((resolve, reject) => {
      watcher.once('ready', () => resolve());
      watcher.once('error', reject);
    });
    assert.deepEqual(added, [path.join('-home-me-app', 'abc.jsonl')]);
  } finally {
    await watcher.close();
    await rm(root, { recursive: true, force: true });
  }
});

// chokidar keeps one fs.watchFile per path for the whole process, and a second watcher that polls
// the same path at a shorter interval silently takes it over. The subagents watcher did that to
// the folders of recent sessions: their transcripts never reached the sidebar or the chat.
for (const usePolling of [undefined, true]) {
  test(`the subagents watcher leaves the sessions watcher its events (polling: ${usePolling ?? 'default'})`, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sessions-watcher-both-'));
    const project = path.join(root, '-home-me-app');
    await mkdir(project, { recursive: true });
    await writeFile(path.join(project, 'old.jsonl'), '{}\n');

    const watcher = chokidar.watch(root, {
      ...createSessionsWatchOptions(root),
      ...(usePolling === undefined ? {} : { usePolling }),
    });
    const seen = new Set<string>();
    watcher.on('all', (event: string, filePath: string) => seen.add(`${event} ${path.basename(filePath)}`));

    try {
      await new Promise<void>((resolve) => { watcher.once('ready', () => resolve()); });
      await initializeSubagentsWatcher(root, { broadcast: () => undefined, resolveSessionId: () => undefined });
      await new Promise((resolve) => { setTimeout(resolve, 1_000); });
      await writeFile(path.join(project, 'new.jsonl'), '{}\n');
      await writeFile(path.join(project, 'old.jsonl'), '{}\n{}\n');

      const deadline = Date.now() + 8_000;
      while (Date.now() < deadline && !(seen.has('add new.jsonl') && seen.has('change old.jsonl'))) {
        await new Promise((resolve) => { setTimeout(resolve, 100); });
      }
      assert.ok(seen.has('add new.jsonl'), `seen: ${[...seen].join(', ')}`);
      assert.ok(seen.has('change old.jsonl'), `seen: ${[...seen].join(', ')}`);
    } finally {
      await closeSubagentsWatcher();
      await watcher.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}
