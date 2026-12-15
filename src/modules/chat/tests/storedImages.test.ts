import { expect, test } from 'vitest';

import { readUserMessage } from '@/modules/chat/utils/storedImages';

test('uploaded pictures leave the text and become images', () => {
  expect(readUserMessage('guarda qui C:/Users/me/.codecli/assets/1797-708-image.png', undefined)).toEqual({
    text: 'guarda qui',
    images: [{ path: 'C:/Users/me/.codecli/assets/1797-708-image.png', name: 'image.png' }],
  });
  const two = readUserMessage('/home/my\\ name/.codecli/assets/1-2-a.jpg /home/me/.codecli/assets/3-4-b.webp', undefined);
  expect(two.text).toBe('');
  expect(two.images.map((image) => image.path)).toEqual(['/home/my name/.codecli/assets/1-2-a.jpg', '/home/me/.codecli/assets/3-4-b.webp']);
});

test('any other path stays in the text', () => {
  for (const text of ['apri C:/foto/a.png', 'vedi C:/Users/me/.codecli/assets/1-2-note.txt', 'riga\n\nvuota ']) {
    expect(readUserMessage(text, undefined)).toEqual({ text, images: [] });
  }
});

test('the placeholder Claude writes for an attached picture is not shown', () => {
  const attached = [{ data: 'data:image/png;base64,AAAA' }];
  expect(readUserMessage('[Image #1]', attached)).toEqual({ text: '', images: attached });
  expect(readUserMessage('[Image #2] guarda qui', attached).text).toBe('guarda qui');
  expect(readUserMessage('[Image #1]', undefined).text).toBe('[Image #1]');
});
