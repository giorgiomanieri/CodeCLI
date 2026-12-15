/** A rectangle of a picture, in its own pixels. */
export type Area = { x: number; y: number; width: number; height: number };

/** The rectangle between two corners, dragged in any direction, kept inside the picture. Used by ImageEditorDialog. */
export function cropArea(
  from: { x: number; y: number },
  to: { x: number; y: number },
  picture: { width: number; height: number },
): Area {
  const clamp = (value: number, max: number) => Math.round(Math.min(Math.max(value, 0), max));
  const left = clamp(Math.min(from.x, to.x), picture.width);
  const top = clamp(Math.min(from.y, to.y), picture.height);
  return {
    x: left,
    y: top,
    width: clamp(Math.max(from.x, to.x), picture.width) - left,
    height: clamp(Math.max(from.y, to.y), picture.height) - top,
  };
}

/** The file name with the extension of the type it was saved as. Used by ImageEditorDialog. */
export function editedImageName(name: string, type: string): string {
  const base = name.replace(/\.[^.]+$/, '') || 'image';
  if (type === 'image/jpeg') return /\.jpe?g$/i.test(name) ? name : `${base}.jpg`;
  return `${base}.png`;
}

/** A figure drawn by dragging from one point to another. */
export type Shape = 'line' | 'arrow' | 'rectangle' | 'ellipse';
type Point = { x: number; y: number };

/** Where a drag ends with Shift held: a line turns in steps of 45°, the other figures get equal sides. Used by ImageEditorDialog. */
export function regularEnd(shape: Shape, from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (shape === 'line' || shape === 'arrow') {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const length = Math.hypot(dx, dy);
    return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: from.x + (dx < 0 ? -side : side), y: from.y + (dy < 0 ? -side : side) };
}

/** Draws the outline of a figure with the context's own colour and width. Used by ImageEditorDialog. */
export function drawShape(context: CanvasRenderingContext2D, shape: Shape, from: Point, to: Point): void {
  context.beginPath();
  if (shape === 'rectangle') {
    context.rect(from.x, from.y, to.x - from.x, to.y - from.y);
  } else if (shape === 'ellipse') {
    context.ellipse((from.x + to.x) / 2, (from.y + to.y) / 2, Math.abs(to.x - from.x) / 2, Math.abs(to.y - from.y) / 2, 0, 0, Math.PI * 2);
  } else {
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    if (shape === 'arrow') {
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      const head = Math.min(Math.hypot(to.x - from.x, to.y - from.y), context.lineWidth * 5);
      for (const side of [-1, 1]) {
        context.moveTo(to.x, to.y);
        context.lineTo(to.x - head * Math.cos(angle + (side * Math.PI) / 6), to.y - head * Math.sin(angle + (side * Math.PI) / 6));
      }
    }
  }
  context.stroke();
}
