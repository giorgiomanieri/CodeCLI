import { Circle, Crop, Loader2, MoveUpRight, PenLine, Slash, Square, Type, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { cropArea, drawShape, editedImageName, regularEnd, type Area, type Shape } from '@/modules/chat/utils/imageEditing';

type ImageEditorDialogProps = {
  file: File;
  onCancel: () => void;
  /** Gets the edited picture; the original file stays as it was. */
  onSave: (edited: File) => void;
};

type Tool = 'draw' | Shape | 'text' | 'crop';
type Point = { x: number; y: number };

const SHAPE_ICONS = { line: Slash, arrow: MoveUpRight, rectangle: Square, ellipse: Circle } satisfies Record<Shape, typeof Crop>;
const SHAPES = Object.keys(SHAPE_ICONS) as Shape[];
const isShape = (tool: Tool): tool is Shape => tool in SHAPE_ICONS;

const COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#ffffff', '#000000'];
const MAX_UNDO = 20;

const copyOf = (source: HTMLCanvasElement): HTMLCanvasElement => {
  const copy = document.createElement('canvas');
  copy.width = source.width;
  copy.height = source.height;
  copy.getContext('2d')?.drawImage(source, 0, 0);
  return copy;
};

/** Opened by ComposerAttachment: crops an attached image, draws and writes on it, before it is sent. */
export default function ImageEditorDialog({ file, onCancel, onSave }: ImageEditorDialogProps) {
  const { t } = useTranslation('chat');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const undoRef = useRef<HTMLCanvasElement[]>([]);
  const lastPointRef = useRef<Point | null>(null);
  const cropStartRef = useRef<Point | null>(null);
  // Where the figure being dragged began, and whether the drag has drawn it yet.
  const shapeRef = useRef<{ from: Point; isDrawn: boolean } | null>(null);
  const [tool, setTool] = useState<Tool>('draw');
  const [color, setColor] = useState(COLORS[0]);
  // Pen width and text size follow it, relative to the picture.
  const [thickness, setThickness] = useState(2);
  // Mirrors undoRef's length, which a ref cannot show.
  const [undoCount, setUndoCount] = useState(0);
  // The picture's size in its own pixels, and how wide it is drawn on screen.
  const [picture, setPicture] = useState({ width: 1, height: 1, shownWidth: 1 });
  // The area being selected, in picture pixels.
  const [crop, setCrop] = useState<Area | null>(null);
  // The text being typed and where it goes, in picture pixels.
  const [text, setText] = useState<(Point & { value: string }) | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading');

  const measure = (canvas: HTMLCanvasElement) => setPicture({
    width: canvas.width,
    height: canvas.height,
    shownWidth: canvas.getBoundingClientRect().width,
  });

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      // An SVG without a size has none to offer.
      canvas.width = image.naturalWidth || 1024;
      canvas.height = image.naturalHeight || 768;
      canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
      measure(canvas);
      setStatus('ready');
    };
    image.onerror = () => setStatus('error');
    image.src = url;
    return () => {
      image.onload = null;
      image.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const unit = Math.max(picture.width, picture.height) / 400;
  const fontSize = Math.max(12, unit * 8 * thickness);

  useEffect(() => {
    const remeasure = () => { if (canvasRef.current) measure(canvasRef.current); };
    window.addEventListener('resize', remeasure);
    return () => window.removeEventListener('resize', remeasure);
  }, []);

  const remember = () => {
    if (!canvasRef.current) return;
    undoRef.current = [...undoRef.current, copyOf(canvasRef.current)].slice(-MAX_UNDO);
    setUndoCount(undoRef.current.length);
  };

  const replaceWith = (source: HTMLCanvasElement, area: Area) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = area.width;
    canvas.height = area.height;
    canvas.getContext('2d')?.drawImage(source, area.x, area.y, area.width, area.height, 0, 0, area.width, area.height);
    measure(canvas);
  };

  const undo = () => {
    const previous = undoRef.current.pop();
    setUndoCount(undoRef.current.length);
    setCrop(null);
    if (previous) replaceWith(previous, { x: 0, y: 0, width: previous.width, height: previous.height });
  };

  const commitText = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (canvas && context && text?.value.trim()) {
      remember();
      context.font = `600 ${fontSize}px sans-serif`;
      context.textBaseline = 'top';
      context.fillStyle = color;
      context.fillText(text.value, text.x, text.y);
    }
    setText(null);
  }, [color, text, fontSize]);

  const applyCrop = () => {
    const canvas = canvasRef.current;
    if (!canvas || !crop || crop.width < 2 || crop.height < 2) return;
    remember();
    replaceWith(copyOf(canvas), crop);
    setCrop(null);
    setTool('draw');
  };

  const pointOf = (event: ReactPointerEvent): Point => {
    const canvas = canvasRef.current!;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * canvas.width,
      y: ((event.clientY - bounds.top) / bounds.height) * canvas.height,
    };
  };

  const pen = () => {
    const context = canvasRef.current?.getContext('2d');
    if (!context) return null;
    context.strokeStyle = color;
    context.lineWidth = Math.max(1, unit * thickness);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    return context;
  };

  // Each step of the drag starts again from the picture as it was before the figure.
  const drawShapeTo = (shape: Shape, point: Point, isRegular: boolean) => {
    const context = pen();
    const drag = shapeRef.current;
    const before = undoRef.current.at(-1);
    if (!context || !drag || !before) return;
    context.clearRect(0, 0, before.width, before.height);
    context.drawImage(before, 0, 0);
    drawShape(context, shape, drag.from, isRegular ? regularEnd(shape, drag.from, point) : point);
    drag.isDrawn = true;
  };

  const drawTo = (point: Point) => {
    const context = pen();
    const from = lastPointRef.current;
    if (!context || !from) return;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(point.x, point.y);
    context.stroke();
    lastPointRef.current = point;
  };

  const handlePointerDown = (event: ReactPointerEvent) => {
    if (status !== 'ready' || event.button !== 0) return;
    const point = pointOf(event);
    if (tool === 'text') {
      // Without this the click would take the focus back from the new field.
      event.preventDefault();
      commitText();
      setText({ ...point, value: '' });
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (tool === 'crop') {
      cropStartRef.current = point;
      setCrop(null);
      return;
    }
    remember();
    if (isShape(tool)) {
      shapeRef.current = { from: point, isDrawn: false };
      return;
    }
    lastPointRef.current = point;
    drawTo(point);
  };

  const handlePointerMove = (event: ReactPointerEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (lastPointRef.current) drawTo(pointOf(event));
    if (shapeRef.current && isShape(tool)) drawShapeTo(tool, pointOf(event), event.shiftKey);
    if (cropStartRef.current) setCrop(cropArea(cropStartRef.current, pointOf(event), canvas));
  };

  const handlePointerUp = () => {
    // A press without a drag drew nothing, so there is nothing to undo.
    if (shapeRef.current && !shapeRef.current.isDrawn) {
      undoRef.current.pop();
      setUndoCount(undoRef.current.length);
    }
    shapeRef.current = null;
    lastPointRef.current = null;
    cropStartRef.current = null;
  };

  const save = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    commitText();
    setStatus('saving');
    // JPEG stays JPEG; everything else becomes PNG, which loses nothing.
    const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    canvas.toBlob((blob) => {
      if (!blob) {
        setStatus('error');
        return;
      }
      onSave(new File([blob], editedImageName(file.name, type), { type, lastModified: Date.now() }));
    }, type, 0.92);
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Only the Cancel button closes the editor: Esc pressed by mistake would lose the drawing.
      event.preventDefault();
      event.stopPropagation();
      setText(null);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  const percent = (value: number, side: 'width' | 'height') => `${(value / picture[side]) * 100}%`;
  const toolButton = (id: Tool, label: string, Icon: typeof Crop) => (
    <button
      key={id}
      type="button"
      aria-pressed={tool === id}
      title={label}
      onClick={() => { commitText(); setCrop(null); setTool(id); }}
      className={`flex items-center gap-1.5 rounded-md px-3 py-2 text-sm ${tool === id ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-muted'}`}
    >
      <Icon className="h-4 w-4" aria-hidden />
      <span className="hidden lg:inline">{label}</span>
      <span className="sr-only lg:hidden">{label}</span>
    </button>
  );

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={t('imageEditor.title')} className="fixed inset-0 z-[100] flex flex-col bg-background">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
        {toolButton('draw', t('imageEditor.draw'), PenLine)}
        {SHAPES.map((shape) => toolButton(shape, t(`imageEditor.${shape}`), SHAPE_ICONS[shape]))}
        {toolButton('text', t('imageEditor.text'), Type)}
        {toolButton('crop', t('imageEditor.crop'), Crop)}
        <div className="flex items-center gap-1.5 px-2">
          {COLORS.map((option) => (
            <button
              key={option}
              type="button"
              aria-label={t('imageEditor.color', { color: option })}
              aria-pressed={color === option}
              onClick={() => setColor(option)}
              style={{ backgroundColor: option }}
              className={`h-6 w-6 rounded-full border border-border ${color === option ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : ''}`}
            />
          ))}
        </div>
        <input
          type="range"
          min={1}
          max={8}
          value={thickness}
          aria-label={t('imageEditor.thickness')}
          title={t('imageEditor.thickness')}
          onChange={(event) => setThickness(Number(event.target.value))}
          className="w-24"
        />
        <button
          type="button"
          onClick={undo}
          disabled={undoCount === 0}
          aria-label={t('imageEditor.undo')}
          title={t('imageEditor.undo')}
          className="rounded-md p-2 text-foreground hover:bg-muted disabled:opacity-40"
        >
          <Undo2 className="h-4 w-4" aria-hidden />
        </button>
        {tool === 'crop' && (
          <button
            type="button"
            onClick={applyCrop}
            disabled={!crop || crop.width < 2 || crop.height < 2}
            className="rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-40"
          >
            {t('imageEditor.applyCrop')}
          </button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={onCancel} className="flex items-center gap-1.5 rounded-md px-3 py-2 text-sm text-foreground hover:bg-muted">
            <X className="h-4 w-4" aria-hidden />
            {t('imageEditor.cancel')}
          </button>
          <button
            type="button"
            onClick={save}
            disabled={status !== 'ready'}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {t('imageEditor.save')}
          </button>
        </div>
      </div>
      <p className="px-3 pt-2 text-xs text-muted-foreground" role={status === 'error' ? 'alert' : undefined}>
        {status === 'error' ? t('imageEditor.error') : t(`imageEditor.hint.${isShape(tool) ? 'shape' : tool}`)}
      </p>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        {status === 'loading' && <Loader2 className="absolute h-6 w-6 animate-spin text-muted-foreground" aria-hidden />}
        <div className="relative max-h-full max-w-full">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`block max-h-[calc(100vh-8.5rem)] max-w-full touch-none select-none shadow-lg ${tool === 'text' ? 'cursor-text' : 'cursor-crosshair'}`}
          />
          {crop && (
            <div
              aria-hidden
              className="pointer-events-none absolute border-2 border-dashed border-white outline outline-1 outline-black/60"
              style={{
                left: percent(crop.x, 'width'),
                top: percent(crop.y, 'height'),
                width: percent(crop.width, 'width'),
                height: percent(crop.height, 'height'),
              }}
            />
          )}
          {text && (
            <input
              autoFocus
              value={text.value}
              aria-label={t('imageEditor.textField')}
              onChange={(event) => setText({ ...text, value: event.target.value })}
              onBlur={commitText}
              onKeyDown={(event) => { if (event.key === 'Enter') commitText(); }}
              className="absolute min-w-40 border border-dashed border-primary bg-background/70 p-0 font-semibold outline-none"
              style={{
                left: percent(text.x, 'width'),
                top: percent(text.y, 'height'),
                color,
                fontFamily: 'sans-serif',
                fontSize: fontSize * (picture.shownWidth / picture.width),
                lineHeight: 1.2,
              }}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
