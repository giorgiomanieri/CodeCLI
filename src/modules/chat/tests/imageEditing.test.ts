import { expect, test } from 'vitest';

import { cropArea, editedImageName, regularEnd } from '@/modules/chat/utils/imageEditing';

test('a crop dragged from the bottom right past the top left edge stays inside the picture', () => {
  expect(cropArea({ x: 80, y: 60 }, { x: -10, y: 20 }, { width: 100, height: 50 })).toEqual({ x: 0, y: 20, width: 80, height: 30 });
});

test('the saved name matches the saved type', () => {
  expect(editedImageName('photo.JPG', 'image/jpeg')).toBe('photo.JPG');
  expect(editedImageName('anim.gif', 'image/png')).toBe('anim.png');
});

test('with Shift a rectangle becomes a square towards the pointer and a line snaps to 45 degrees', () => {
  expect(regularEnd('rectangle', { x: 50, y: 50 }, { x: 20, y: 60 })).toEqual({ x: 20, y: 80 });
  const end = regularEnd('line', { x: 0, y: 0 }, { x: 10, y: 1 });
  expect(end.y).toBeCloseTo(0);
  expect(end.x).toBeCloseTo(Math.hypot(10, 1));
});
