import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import express from 'express';

import { createSessionImagesRouter } from '@/modules/session-images/session-images.routes.js';
import { createSessionImagesService } from '@/modules/session-images/services/session-images.service.js';

/**
 * The route serves image files Claude names in a session, inside or outside
 * the session's project. Each security rule that keeps it from becoming a
 * generic file reader has a case here: the extension allow-list, path
 * resolution, existence and size, and the transcript mention.
 */

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const SESSION_ID = 'session-images-test';

type Fixture = {
  baseUrl: string;
  projectDir: string;
  outsideDir: string;
};

async function withServer(
  transcript: (fixture: { projectDir: string; outsideDir: string }) => unknown[],
  run: (fixture: Fixture) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'session-images-'));
  const projectDir = path.join(root, 'project');
  const outsideDir = path.join(root, 'outside');
  await mkdir(path.join(projectDir, 'out'), { recursive: true });
  await mkdir(outsideDir, { recursive: true });

  const messages = transcript({ projectDir, outsideDir });
  const service = createSessionImagesService({
    getSessionProjectPath: (sessionId) => (sessionId === SESSION_ID ? projectDir : undefined),
    loadSessionMessages: async () => messages,
  });
  const app = express().use('/api/session-images', createSessionImagesRouter(service));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const { port } = server.address() as AddressInfo;
    await run({ baseUrl: `http://127.0.0.1:${port}`, projectDir, outsideDir });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
    await rm(root, { recursive: true, force: true });
  }
}

const imageUrl = (baseUrl: string, imagePath: string, sessionId = SESSION_ID) =>
  `${baseUrl}/api/session-images?${new URLSearchParams({ sessionId, path: imagePath })}`;

const assistantText = (text: string) => ({ kind: 'text', role: 'assistant', content: text });

test('an image outside the project that the transcript names is streamed with its type and a private cache header', async () => {
  await withServer(({ outsideDir }) => [assistantText(`Ecco il confronto: ${path.join(outsideDir, 'before.png')}`)], async ({ baseUrl, outsideDir }) => {
    const imagePath = path.join(outsideDir, 'before.png');
    await writeFile(imagePath, PNG_BYTES);

    const response = await fetch(imageUrl(baseUrl, imagePath));

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(response.headers.get('cache-control'), 'private, max-age=60');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG_BYTES);
  });
});

test('a project-relative path is resolved against the session project', async () => {
  await withServer(() => [assistantText('Screenshot salvato in `out/shot.JPG`')], async ({ baseUrl, projectDir }) => {
    await writeFile(path.join(projectDir, 'out', 'shot.JPG'), PNG_BYTES);

    const response = await fetch(imageUrl(baseUrl, 'out/shot.JPG'));

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
  });
});

test('a path the transcript does not name is not served', async () => {
  await withServer(() => [assistantText('nessuna immagine qui')], async ({ baseUrl, outsideDir }) => {
    const imagePath = path.join(outsideDir, 'secret.png');
    await writeFile(imagePath, PNG_BYTES);

    const response = await fetch(imageUrl(baseUrl, imagePath));

    assert.equal(response.status, 404);
  });
});

test('the mention can be in a tool call input, and in the normalized form of the requested path', async () => {
  await withServer(({ outsideDir }) => [{
    kind: 'tool_use',
    toolName: 'Read',
    toolInput: { file_path: path.join(outsideDir, 'after.webp').split(path.sep).join('/') },
  }], async ({ baseUrl, outsideDir }) => {
    await writeFile(path.join(outsideDir, 'after.webp'), PNG_BYTES);

    // Asked with redundant segments and the platform separator: the
    // normalized form is what the transcript has.
    const response = await fetch(imageUrl(baseUrl, [outsideDir, 'sub', '..', 'after.webp'].join(path.sep)));

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/webp');
  });
});

test('a mention that only ends with the requested name does not count', async () => {
  await withServer(() => [assistantText('vedi /tmp/data.png')], async ({ baseUrl, projectDir }) => {
    await writeFile(path.join(projectDir, 'a.png'), PNG_BYTES);

    const response = await fetch(imageUrl(baseUrl, 'a.png'));

    assert.equal(response.status, 404);
  });
});

test('a relative path that climbs out of the project needs its own mention', async () => {
  await withServer(() => [assistantText('outside.png')], async ({ baseUrl, projectDir }) => {
    await writeFile(path.join(projectDir, '..', 'outside.png'), PNG_BYTES);

    const response = await fetch(imageUrl(baseUrl, '../outside.png'));

    assert.equal(response.status, 404);
  });
});

test('only png, jpg, jpeg, gif and webp are served; svg and other files are refused even when named', async () => {
  await withServer(({ outsideDir }) => [assistantText(`${path.join(outsideDir, 'logo.svg')} ${path.join(outsideDir, 'notes.txt')}`)], async ({ baseUrl, outsideDir }) => {
    await writeFile(path.join(outsideDir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await writeFile(path.join(outsideDir, 'notes.txt'), 'secret');

    for (const name of ['logo.svg', 'notes.txt']) {
      const response = await fetch(imageUrl(baseUrl, path.join(outsideDir, name)));
      assert.equal(response.status, 400, name);
    }
  });
});

test('a named image that does not exist, or is a directory, is a 404', async () => {
  await withServer(({ outsideDir }) => [assistantText(`${path.join(outsideDir, 'gone.png')} ${path.join(outsideDir, 'folder.png')}`)], async ({ baseUrl, outsideDir }) => {
    await mkdir(path.join(outsideDir, 'folder.png'));

    for (const name of ['gone.png', 'folder.png']) {
      const response = await fetch(imageUrl(baseUrl, path.join(outsideDir, name)));
      assert.equal(response.status, 404, name);
    }
  });
});

test('an image over 25 MB is not served', async () => {
  await withServer(({ outsideDir }) => [assistantText(path.join(outsideDir, 'huge.gif'))], async ({ baseUrl, outsideDir }) => {
    const imagePath = path.join(outsideDir, 'huge.gif');
    await writeFile(imagePath, '');
    await truncate(imagePath, 25 * 1024 * 1024 + 1);

    const response = await fetch(imageUrl(baseUrl, imagePath));

    assert.equal(response.status, 404);
  });
});

test('an unknown session is a 404 and missing parameters are a 400', async () => {
  await withServer(({ outsideDir }) => [assistantText(path.join(outsideDir, 'x.png'))], async ({ baseUrl, outsideDir }) => {
    await writeFile(path.join(outsideDir, 'x.png'), PNG_BYTES);

    assert.equal((await fetch(imageUrl(baseUrl, path.join(outsideDir, 'x.png'), 'other-session'))).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/session-images?sessionId=${SESSION_ID}`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/session-images?path=x.png`)).status, 400);
  });
});
