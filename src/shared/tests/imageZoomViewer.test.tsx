import assert from 'node:assert/strict';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import ChatMessageImages from '@/modules/chat/transcript/ChatMessageImages';
import ImageZoomViewer from '@/shared/components/ImageZoomViewer';

/**
 * The enlarged image of the chat: wheel / pinch zoom between 1x and 8x around
 * the pointer, drag to pan only when zoomed, double click / double tap toggles
 * 2.5x, buttons and keys, and every chat image opens this one viewer.
 */

const scaleOf = (image: HTMLElement) => Number(/scale\(([\d.]+)\)/.exec(image.style.transform)?.[1]);
const translationOf = (image: HTMLElement) => {
  const match = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(image.style.transform);
  return { x: Number(match?.[1]), y: Number(match?.[2]) };
};

const open = (onClose = () => {}) => {
  render(<ImageZoomViewer open src="blob:photo" alt="photo" onClose={onClose} />);
  return { image: screen.getByRole('img', { name: 'photo' }), stage: screen.getByTestId('image-zoom-stage') };
};

// The jsdom of this setup has no PointerEvent: a mouse event that carries the pointer fields stands in.
class FakePointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

const pointer = (target: Element, type: string, init: PointerEventInit) =>
  fireEvent(target, new FakePointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'mouse', ...init }));

// jsdom lays nothing out: give the stage and the image a size so the pan limits are real.
const STAGE_W = 1000;
const STAGE_H = 800;
const IMAGE_W = 1200;
const IMAGE_H = 900;
const sizeKeys = ['offsetWidth', 'offsetHeight', 'clientWidth', 'clientHeight'] as const;
const savedSizes = new Map<string, PropertyDescriptor | undefined>();
const stubLayout = () => {
  const sizes = { offsetWidth: IMAGE_W, offsetHeight: IMAGE_H, clientWidth: STAGE_W, clientHeight: STAGE_H };
  for (const key of sizeKeys) {
    savedSizes.set(key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key));
    Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => sizes[key] });
  }
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  cleanup();
  for (const [key, descriptor] of savedSizes) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
  }
  savedSizes.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('wheelZoomsIn: scrolling up over the image enlarges it, scrolling down shrinks it back', () => {
  const { image, stage } = open();
  assert.equal(scaleOf(image), 1);
  fireEvent.wheel(stage, { deltaY: -200, clientX: 10, clientY: 10 });
  const zoomed = scaleOf(image);
  assert.ok(zoomed > 1, `scale ${zoomed}`);
  fireEvent.wheel(stage, { deltaY: 100, clientX: 10, clientY: 10 });
  assert.ok(scaleOf(image) < zoomed);
});

test('wheel zoom keeps the point under the pointer where it is', () => {
  const { image, stage } = open();
  stubLayout();
  // The stage rect is 0x0 at the origin in jsdom, so the pointer at (100, 50) is 100 / 50 from its centre;
  // the image point under it stays put when translate = anchor * (1 - scale).
  fireEvent.wheel(stage, { deltaY: -200, clientX: 100, clientY: 50 });
  const scale = scaleOf(image);
  assert.ok(Math.abs(scale - Math.exp(0.3)) < 0.001, `scale ${scale}`);
  const { x, y } = translationOf(image);
  assert.ok(Math.abs(x - 100 * (1 - scale)) < 0.01, `x ${x}`);
  assert.ok(Math.abs(y - 50 * (1 - scale)) < 0.01, `y ${y}`);
});

test('clampsBetween1And8: the scale never leaves that range', () => {
  const { image, stage } = open();
  for (let step = 0; step < 40; step += 1) fireEvent.wheel(stage, { deltaY: -500 });
  assert.equal(scaleOf(image), 8);
  for (let step = 0; step < 80; step += 1) fireEvent.wheel(stage, { deltaY: 500 });
  assert.equal(scaleOf(image), 1);
  assert.deepEqual(translationOf(image), { x: 0, y: 0 });
});

test('doubleClickTogglesZoom: double click goes to 2.5x and a second one back to 1x', () => {
  const { image, stage } = open();
  fireEvent.doubleClick(image);
  assert.equal(scaleOf(image), 2.5);
  fireEvent.doubleClick(stage);
  assert.equal(scaleOf(image), 1);
});

test('dragPansOnlyWhenZoomed: a drag at 1x does nothing, once zoomed it moves the image', () => {
  const { image, stage } = open();
  pointer(stage, 'pointerdown', { pointerId: 1, clientX: 100, clientY: 100 });
  pointer(stage, 'pointermove', { pointerId: 1, clientX: 120, clientY: 130 });
  pointer(stage, 'pointerup', { pointerId: 1, clientX: 120, clientY: 130 });
  assert.deepEqual(translationOf(image), { x: 0, y: 0 });

  fireEvent.doubleClick(image);
  assert.equal(scaleOf(image), 2.5);
  pointer(stage, 'pointerdown', { pointerId: 2, clientX: 100, clientY: 100 });
  pointer(stage, 'pointermove', { pointerId: 2, clientX: 120, clientY: 130 });
  pointer(stage, 'pointerup', { pointerId: 2, clientX: 120, clientY: 130 });
  assert.deepEqual(translationOf(image), { x: 20, y: 30 });
});

test('the image can be dragged away but never leaves the screen entirely', () => {
  stubLayout();
  const { image, stage } = open();
  fireEvent.doubleClick(image);
  const scale = scaleOf(image);
  const maxX = (IMAGE_W * scale - STAGE_W) / 2 + 48;
  const maxY = (IMAGE_H * scale - STAGE_H) / 2 + 48;
  pointer(stage, 'pointerdown', { pointerId: 1, clientX: 0, clientY: 0 });
  pointer(stage, 'pointermove', { pointerId: 1, clientX: 100000, clientY: -100000 });
  assert.deepEqual(translationOf(image), { x: maxX, y: -maxY });
  pointer(stage, 'pointermove', { pointerId: 1, clientX: -100000, clientY: 100000 });
  assert.deepEqual(translationOf(image), { x: -maxX, y: maxY });
});

test('keyboardShortcuts: + and - zoom, 0 fits, Esc closes', () => {
  const onClose = vi.fn();
  const { image } = open(onClose);
  fireEvent.keyDown(document, { key: '+' });
  const zoomedIn = scaleOf(image);
  assert.ok(zoomedIn > 1);
  fireEvent.keyDown(document, { key: '+' });
  assert.ok(scaleOf(image) > zoomedIn);
  fireEvent.keyDown(document, { key: '-' });
  assert.equal(scaleOf(image), zoomedIn);
  fireEvent.keyDown(document, { key: '0' });
  assert.equal(scaleOf(image), 1);
  assert.equal(onClose.mock.calls.length, 0);
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(onClose.mock.calls.length, 1);
});

test('the buttons zoom in, zoom out, fit and close', () => {
  const onClose = vi.fn();
  const { image } = open(onClose);
  const byName = (name: RegExp) => screen.getByRole('button', { name });
  fireEvent.click(byName(/zoomIn|Zoom in|Ingrandisci/));
  assert.equal(scaleOf(image), 1.5);
  fireEvent.click(byName(/zoomOut|Zoom out|Riduci/));
  assert.equal(scaleOf(image), 1);
  fireEvent.click(byName(/zoomIn|Zoom in|Ingrandisci/));
  fireEvent.click(byName(/fit|Fit to screen|Adatta/));
  assert.equal(scaleOf(image), 1);
  fireEvent.click(byName(/closeImagePreview|Close image preview|Chiudi/));
  assert.equal(onClose.mock.calls.length, 1);
});

test('a click on the image keeps it open, one beside it closes', () => {
  const onClose = vi.fn();
  const { image, stage } = open(onClose);
  // The stage captures the pointer, so the browser sends it the click whatever is under the mouse.
  const click = (pressed: Element) => {
    pointer(pressed, 'pointerdown', { pointerId: 1, clientX: 50, clientY: 50 });
    pointer(stage, 'pointerup', { pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.click(stage);
  };
  click(image);
  assert.equal(onClose.mock.calls.length, 0);
  click(stage);
  assert.equal(onClose.mock.calls.length, 1);
});

test('a two-finger pinch zooms and moving the fingers apart enlarges', () => {
  const { image, stage } = open();
  pointer(stage, 'pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100 });
  pointer(stage, 'pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 200, clientY: 100 });
  pointer(stage, 'pointermove', { pointerId: 2, pointerType: 'touch', clientX: 300, clientY: 100 });
  assert.equal(scaleOf(image), 2);
  pointer(stage, 'pointermove', { pointerId: 2, pointerType: 'touch', clientX: 20000, clientY: 100 });
  assert.equal(scaleOf(image), 8);
});

test('a double tap with a finger toggles between 1x and 2.5x', () => {
  vi.useFakeTimers();
  const { image, stage } = open();
  const tap = () => {
    pointer(stage, 'pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 50 });
    pointer(stage, 'pointerup', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 50 });
  };
  tap();
  assert.equal(scaleOf(image), 1);
  act(() => { vi.advanceTimersByTime(100); });
  tap();
  assert.equal(scaleOf(image), 2.5);
  act(() => { vi.advanceTimersByTime(1000); });
  tap();
  assert.equal(scaleOf(image), 2.5);
  act(() => { vi.advanceTimersByTime(100); });
  tap();
  assert.equal(scaleOf(image), 1);
});

test('a dblclick the browser synthesizes after a touch double tap does not toggle again', () => {
  vi.useFakeTimers();
  const { image, stage } = open();
  const tap = () => {
    pointer(stage, 'pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 50 });
    pointer(stage, 'pointerup', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 50 });
  };
  tap();
  act(() => { vi.advanceTimersByTime(100); });
  tap();
  assert.equal(scaleOf(image), 2.5);
  fireEvent.doubleClick(image);
  assert.equal(scaleOf(image), 2.5);
});

test('the zoom keys are left alone while typing in a text field', () => {
  const { image } = open();
  const field = document.createElement('input');
  document.body.appendChild(field);
  fireEvent.keyDown(field, { key: '+' });
  fireEvent.keyDown(field, { key: '0' });
  assert.equal(scaleOf(image), 1);
  fireEvent.keyDown(document, { key: '+' });
  assert.ok(scaleOf(image) > 1);
  field.remove();
});

test('with reduced motion the image does not animate', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const { image } = open();
  assert.equal(image.style.transition, 'none');
});

test('it renders nothing while closed', () => {
  render(<ImageZoomViewer open={false} src="blob:photo" alt="photo" onClose={() => {}} />);
  assert.equal(screen.queryByRole('dialog'), null);
});

test('chatImageOpensViewer: clicking an image of the chat opens the zoom viewer', () => {
  render(<ChatMessageImages images={[{ name: 'photo.png', data: 'data:image/png;base64,AAAA' }]} />);
  assert.equal(screen.queryByRole('dialog'), null);
  fireEvent.click(screen.getByRole('button', { name: /photo\.png/ }));
  const dialog = screen.getByRole('dialog');
  assert.ok(dialog.querySelector('[data-testid="image-zoom-stage"]'));
  const image = screen.getAllByRole('img', { name: 'photo.png' }).find((element) => dialog.contains(element));
  assert.ok(image);
  fireEvent.wheel(screen.getByTestId('image-zoom-stage'), { deltaY: -200 });
  assert.ok(scaleOf(image) > 1);
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(screen.queryByRole('dialog'), null);
});
