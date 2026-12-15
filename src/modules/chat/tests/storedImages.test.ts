import { expect, test } from 'vitest';

import { splitStoredImages } from '@/modules/chat/utils/storedImages';

test('uploaded pictures leave the text and become images', () => {
  expect(splitStoredImages('guarda qui C:/Users/me/.codecli/assets/1797-708-image.png')).toEqual({
    text: 'guarda qui',
    images: [{ path: 'C:/Users/me/.codecli/assets/1797-708-image.png', name: 'image.png' }],
  });
  const two = splitStoredImages('/home/my\\ name/.codecli/assets/1-2-a.jpg /home/me/.codecli/assets/3-4-b.webp');
  expect(two.text).toBe('');
  expect(two.images.map((image) => image.path)).toEqual(['/home/my name/.codecli/assets/1-2-a.jpg', '/home/me/.codecli/assets/3-4-b.webp']);
});

test('any other path stays in the text', () => {
  for (const text of ['apri C:/foto/a.png', 'vedi C:/Users/me/.codecli/assets/1-2-note.txt', 'riga\n\nvuota ']) {
    expect(splitStoredImages(text)).toEqual({ text, images: [] });
  }
});
