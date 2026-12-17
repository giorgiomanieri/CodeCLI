import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Maximize2, Minus, Plus, X } from 'lucide-react';

import CopyImageButton from '@/shared/components/CopyImageButton';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;
/** Scale a double click / double tap zooms to from the fitted view. */
export const DOUBLE_TAP_ZOOM = 2.5;
const BUTTON_ZOOM_STEP = 1.5;
const WHEEL_ZOOM_SPEED = 0.0015;
/** How much of the image must stay inside the screen when it is panned away. */
const PAN_MARGIN = 48;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_DISTANCE = 30;
const TAP_SLOP = 6;

type View = { scale: number; x: number; y: number };
type Point = { x: number; y: number };

const FIT: View = { scale: 1, x: 0, y: 0 };
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

const clampScale = (scale: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));

function subscribeToReducedMotion(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener?.('change', onChange);
  return () => query.removeEventListener?.('change', onChange);
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches;

export type ImageZoomViewerProps = {
  src: string;
  alt?: string;
  open: boolean;
  onClose: () => void;
  /** Gallery stepping: when both are given the viewer shows arrows and handles the arrow keys. */
  onPrevious?: () => void;
  onNext?: () => void;
  /** Line under the image (counter, path). */
  caption?: ReactNode;
};

/**
 * Fullscreen image viewer above everything else. Wheel (desktop) and two-finger
 * pinch (phone) zoom around the pointer / the fingers from 1x to 8x; dragging
 * pans once zoomed; double click / double tap toggles 1x and 2.5x. Buttons +, -,
 * fit and close; keys +, -, 0 and Esc. The image can be panned but never leaves
 * the screen entirely.
 */
export default function ImageZoomViewer(props: ImageZoomViewerProps) {
  if (!props.open) return null;
  // Keyed by src so stepping through a gallery starts each image fitted.
  return <ZoomStage key={props.src} {...props} />;
}

function ZoomStage({ src, alt = '', onClose, onPrevious, onNext, caption }: ImageZoomViewerProps) {
  const { t } = useTranslation('chat');
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);
  const [view, setView] = useState<View>(FIT);
  const [gesturing, setGesturing] = useState(false);
  // Mirrors `view` synchronously so several pointer events between two renders compound correctly.
  const viewRef = useRef(FIT);
  const commit = useCallback((next: View) => {
    viewRef.current = next;
    setView(next);
  }, []);
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);

  const pointers = useRef(new Map<number, Point>());
  const movedRef = useRef(false);
  const pressedBackdropRef = useRef(false);
  const startRef = useRef<Point>({ x: 0, y: 0 });
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const pointerTypeRef = useRef('mouse');

  /** Keeps at least a margin of the image on screen; a fitted image is always centred. */
  const clampView = useCallback((next: View): View => {
    const scale = clampScale(next.scale);
    if (scale <= MIN_ZOOM) return FIT;
    const stage = stageRef.current;
    const image = imageRef.current;
    const stageWidth = stage?.clientWidth || window.innerWidth;
    const stageHeight = stage?.clientHeight || window.innerHeight;
    const maxX = Math.max(0, ((image?.offsetWidth ?? 0) * scale - stageWidth) / 2) + PAN_MARGIN;
    const maxY = Math.max(0, ((image?.offsetHeight ?? 0) * scale - stageHeight) / 2) + PAN_MARGIN;
    return {
      scale,
      x: Math.min(maxX, Math.max(-maxX, next.x)),
      y: Math.min(maxY, Math.max(-maxY, next.y)),
    };
  }, []);

  /** Point in client coordinates relative to the centre of the stage (the transform origin). */
  const toStagePoint = useCallback((clientX: number, clientY: number): Point => {
    const rect = stageRef.current?.getBoundingClientRect();
    return {
      x: clientX - ((rect?.left ?? 0) + (rect?.width ?? 0) / 2),
      y: clientY - ((rect?.top ?? 0) + (rect?.height ?? 0) / 2),
    };
  }, []);

  /** Sets the scale keeping the image point under `anchor` (relative to the centre) where it is. */
  const zoomTo = useCallback((scale: number, anchor: Point = { x: 0, y: 0 }, pan: Point = { x: 0, y: 0 }) => {
    const current = viewRef.current;
    const nextScale = clampScale(scale);
    const ratio = nextScale / current.scale;
    commit(clampView({
      scale: nextScale,
      x: anchor.x - (anchor.x - current.x) * ratio + pan.x,
      y: anchor.y - (anchor.y - current.y) * ratio + pan.y,
    }));
  }, [clampView, commit]);

  const zoomBy = useCallback((factor: number) => zoomTo(viewRef.current.scale * factor), [zoomTo]);
  const fit = useCallback(() => commit(FIT), [commit]);

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      let handled = true;
      if (event.key === 'Escape') onClose();
      else if (typing) handled = false;
      else if (event.key === '+' || event.key === '=') zoomBy(BUTTON_ZOOM_STEP);
      else if (event.key === '-' || event.key === '_') zoomBy(1 / BUTTON_ZOOM_STEP);
      else if (event.key === '0') fit();
      else if (event.key === 'ArrowRight' && onNext) onNext();
      else if (event.key === 'ArrowLeft' && onPrevious) onPrevious();
      else handled = false;
      if (handled) event.stopPropagation();
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [fit, onClose, onNext, onPrevious, zoomBy]);

  // Native listener: React's onWheel is passive and could not stop the page behind from scrolling.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      zoomTo(viewRef.current.scale * Math.exp(-delta * WHEEL_ZOOM_SPEED), toStagePoint(event.clientX, event.clientY));
    };
    stage.addEventListener('wheel', handleWheel, { passive: false });
    return () => stage.removeEventListener('wheel', handleWheel);
  }, [toStagePoint, zoomTo]);

  const toggleZoom = (clientX: number, clientY: number) => {
    if (viewRef.current.scale > MIN_ZOOM) fit();
    else zoomTo(DOUBLE_TAP_ZOOM, toStagePoint(clientX, clientY));
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointerTypeRef.current = event.pointerType || 'mouse';
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) {
      movedRef.current = false;
      pressedBackdropRef.current = event.target === event.currentTarget;
      startRef.current = { x: event.clientX, y: event.clientY };
    } else {
      movedRef.current = true;
    }
    setGesturing(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const next = { x: event.clientX, y: event.clientY };
    if (Math.hypot(next.x - startRef.current.x, next.y - startRef.current.y) > TAP_SLOP) movedRef.current = true;

    if (pointers.current.size >= 2) {
      const [first, second] = [...pointers.current.values()];
      const others = previous === first ? second : first;
      const previousDistance = Math.hypot(previous.x - others.x, previous.y - others.y);
      const distance = Math.hypot(next.x - others.x, next.y - others.y);
      const previousMid = { x: (previous.x + others.x) / 2, y: (previous.y + others.y) / 2 };
      const mid = { x: (next.x + others.x) / 2, y: (next.y + others.y) / 2 };
      pointers.current.set(event.pointerId, next);
      if (previousDistance > 0) {
        zoomTo(viewRef.current.scale * (distance / previousDistance), toStagePoint(previousMid.x, previousMid.y), {
          x: mid.x - previousMid.x,
          y: mid.y - previousMid.y,
        });
      }
      return;
    }

    pointers.current.set(event.pointerId, next);
    const current = viewRef.current;
    if (current.scale > MIN_ZOOM) {
      commit(clampView({ ...current, x: current.x + next.x - previous.x, y: current.y + next.y - previous.y }));
    }
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    if (pointers.current.size === 0) {
      setGesturing(false);
      // Touch and pen have no dblclick that works reliably: detect the double tap here.
      if (event.type === 'pointerup' && event.pointerType !== 'mouse' && !movedRef.current) {
        const now = Date.now();
        const last = lastTapRef.current;
        if (last && now - last.time < DOUBLE_TAP_MS && Math.hypot(event.clientX - last.x, event.clientY - last.y) < DOUBLE_TAP_DISTANCE) {
          lastTapRef.current = null;
          toggleZoom(event.clientX, event.clientY);
        } else {
          lastTapRef.current = { time: now, x: event.clientX, y: event.clientY };
        }
      }
    }
  };

  const handleStageClick = () => {
    // A click on the bare backdrop closes with the mouse; on touch the close button does, so a double tap there is safe.
    // Where the press began tells the backdrop from the image: the captured pointer sends every click to the stage.
    if (pressedBackdropRef.current && !movedRef.current && pointerTypeRef.current === 'mouse') onClose();
  };

  const animate = !reducedMotion && !gesturing;
  const controlClass = 'rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20';
  const arrowClass = `absolute top-1/2 -translate-y-1/2 ${controlClass}`;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={alt}
    >
      <div
        ref={stageRef}
        data-testid="image-zoom-stage"
        className="absolute inset-0 flex touch-none select-none items-center justify-center overflow-hidden"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        // A touch double tap is handled on pointer up; a dblclick the browser synthesizes after it must not toggle twice.
        onDoubleClick={(event) => { if (pointerTypeRef.current === 'mouse') toggleZoom(event.clientX, event.clientY); }}
        onClick={handleStageClick}
      >
        <img
          ref={imageRef}
          src={src}
          alt={alt}
          draggable={false}
          className={`max-h-[84vh] max-w-[88vw] rounded-lg object-contain shadow-2xl ${view.scale > MIN_ZOOM ? 'cursor-grab' : 'cursor-zoom-in'}`}
          style={{
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            transition: animate ? 'transform 150ms ease-out' : 'none',
          }}
        />
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('misc.closeImagePreview')}
        className={`absolute right-4 top-4 ${controlClass}`}
      >
        <X className="h-5 w-5" />
      </button>
      {onPrevious && onNext && (
        <>
          <button type="button" onClick={onPrevious} aria-label={t('imagePreviews.previous')} className={`${arrowClass} left-4`}>
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button type="button" onClick={onNext} aria-label={t('imagePreviews.next')} className={`${arrowClass} right-4`}>
            <ChevronRight className="h-6 w-6" />
          </button>
        </>
      )}
      <div className="absolute inset-x-0 bottom-4 flex flex-col items-center gap-2 px-4">
        {caption && <div className="max-w-[88vw] truncate text-xs text-white/80">{caption}</div>}
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => zoomBy(1 / BUTTON_ZOOM_STEP)} aria-label={t('imageZoom.zoomOut')} className={controlClass}>
            <Minus className="h-5 w-5" />
          </button>
          <button type="button" onClick={fit} aria-label={t('imageZoom.fit')} className={controlClass}>
            <Maximize2 className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => zoomBy(BUTTON_ZOOM_STEP)} aria-label={t('imageZoom.zoomIn')} className={controlClass}>
            <Plus className="h-5 w-5" />
          </button>
          <CopyImageButton src={src} className={`flex items-center ${controlClass}`} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
