import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createSessionImagesService } from '@/modules/session-images/services/session-images.service.js';

/**
 * A media player asks for many Range pieces of one file: the transcript that authorizes it is
 * read once per version of the transcript, not once per piece. And a subagent's view (its store
 * key is `<session>::agent::<agent>`) is authorized by that agent's own transcript.
 */

async function withDirs(run: (dirs: { projectDir: string }) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'session-images-service-'));
  const projectDir = path.join(root, 'project');
  await mkdir(projectDir, { recursive: true });
  try {
    await run({ projectDir });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('the transcript is loaded once while its version stays the same', async () => {
  await withDirs(async ({ projectDir }) => {
    const clip = path.join(projectDir, 'clip.mp4');
    await writeFile(clip, Buffer.alloc(16));
    let loads = 0;
    let version = 'v1';
    const service = createSessionImagesService({
      getSessionProjectPath: () => projectDir,
      loadSessionMessages: async () => { loads += 1; return [{ content: `Ecco ${clip}` }]; },
      getTranscriptVersion: async () => version,
    });

    for (let piece = 0; piece < 5; piece += 1) {
      assert.equal((await service.findSessionMedia('s1', clip)).status, 'found');
    }
    assert.equal(loads, 1);

    version = 'v2';
    assert.equal((await service.findSessionMedia('s1', clip)).status, 'found');
    assert.equal(loads, 2, 'a new version reads the transcript again');
  });
});

test('without a version the transcript is loaded every time', async () => {
  await withDirs(async ({ projectDir }) => {
    const clip = path.join(projectDir, 'clip.mp4');
    await writeFile(clip, Buffer.alloc(16));
    let loads = 0;
    const service = createSessionImagesService({
      getSessionProjectPath: () => projectDir,
      loadSessionMessages: async () => { loads += 1; return [{ content: clip }]; },
      getTranscriptVersion: async () => null,
    });
    await service.findSessionMedia('s1', clip);
    await service.findSessionMedia('s1', clip);
    assert.equal(loads, 2);
  });
});

test("a subagent view's key is authorized by the agent's transcript, in the parent's project", async () => {
  await withDirs(async ({ projectDir }) => {
    const shot = path.join(projectDir, 'shot.png');
    await writeFile(shot, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const service = createSessionImagesService({
      getSessionProjectPath: (sessionId) => (sessionId === 'parent' ? projectDir : undefined),
      loadSessionMessages: async () => [],
      loadSubagentMessages: async (sessionId, agentId) => (
        sessionId === 'parent' && agentId === 'a1' ? [{ content: 'Salvato shot.png' }] : []
      ),
    });

    assert.equal((await service.findSessionImage('parent::agent::a1', 'shot.png')).status, 'found');
    assert.equal((await service.findSessionImage('parent::agent::other', 'shot.png')).status, 'not_found');
    assert.equal((await service.findSessionImage('parent', 'shot.png')).status, 'not_found', 'the parent never named it');
  });
});
