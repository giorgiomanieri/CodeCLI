import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { expect, test } from 'vitest';

/** Runs public/sw.js against a server that gives `answers` one after the other, and asks it twice for the same file. */
const askTwice = async (answers: Response[]) => {
  const stored = new Map<string, Response>();
  const listeners: Record<string, (event: unknown) => void> = {};
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    self: { addEventListener: (name: string, listener: (event: unknown) => void) => { listeners[name] = listener; } },
    fetch: async () => answers.shift(),
    caches: {
      match: async ({ url }: { url: string }) => stored.get(url)?.clone(),
      open: async () => ({ put: async ({ url }: { url: string }, response: Response) => { stored.set(url, response); } }),
    },
  });
  const ask = async () => {
    let answer: Promise<Response> | undefined;
    listeners.fetch({ request: { url: 'https://codecli.example.it/assets/a-1.js', mode: 'cors' }, respondWith: (response: Promise<Response>) => { answer = response; } });
    const text = await (await answer!).text();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    return text;
  };
  return [await ask(), await ask()];
};

test('an error while the computer is away is not kept as the file', async () => {
  expect(await askTwice([new Response('error code: 1033', { status: 530 }), new Response('code')])).toEqual(['error code: 1033', 'code']);
});

test('a file that arrived is kept', async () => {
  expect(await askTwice([new Response('code')])).toEqual(['code', 'code']);
});
