import * as React from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';

import { cn } from '@/shared/utils';
import type { ActionMenuItem } from '@/shared/ui/ActionMenu';

export type ContextMenuItem = ActionMenuItem;

type ContextMenuProps = {
  /** The row (or rows) the menu belongs to. */
  children: React.ReactNode;
  items: ContextMenuItem[];
  /** Shown above the items, e.g. what the row is about. */
  header?: React.ReactNode;
  /** Accessible name of the menu, already translated. */
  menuLabel: string;
  /** Called when the menu opens or closes, e.g. to load what an item needs. */
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  /** Leaves a right click to the browser's own menu when it answers false, e.g. on selected text. */
  shouldOpen?: (event: React.MouseEvent) => boolean;
  /** False where a long press must keep selecting text. */
  opensOnLongPress?: boolean;
};

/** How long a finger must stay down on the row before the menu opens. */
export const LONG_PRESS_MS = 500;
/** A finger that moves farther than this is scrolling, not pressing. */
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;
const VIEWPORT_PADDING_PX = 8;

const isEditableTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * Wraps rows with a menu opened by right click, long press on touch, or the
 * Menu key / Shift+F10. It adds no box of its own (display: contents). The menu
 * closes on Escape, an outside press, scroll or resize and stays inside the window.
 */
export default function ContextMenu({ children, items, header, menuLabel, onOpenChange, disabled = false, shouldOpen, opensOnLongPress = true }: ContextMenuProps) {
  const [position, setPosition] = React.useState<{ x: number; y: number } | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const pressTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressStartRef = React.useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = React.useRef(false);
  const focusFirstItemRef = React.useRef(false);
  const menuId = React.useId();
  const isOpen = position !== null;

  const isOpenRef = React.useRef(false);

  const setOpen = React.useCallback((next: { x: number; y: number } | null) => {
    setPosition(next);
    const nextOpen = next !== null;
    if (nextOpen !== isOpenRef.current) {
      isOpenRef.current = nextOpen;
      onOpenChange?.(nextOpen);
    }
  }, [onOpenChange]);
  const close = React.useCallback(() => setOpen(null), [setOpen]);

  const clearPressTimer = () => {
    if (pressTimerRef.current) clearTimeout(pressTimerRef.current);
    pressTimerRef.current = null;
    pressStartRef.current = null;
  };
  React.useEffect(() => clearPressTimer, []);

  const openAt = (x: number, y: number, viaKeyboard: boolean) => {
    focusFirstItemRef.current = viaKeyboard;
    setOpen({ x, y });
  };

  // Keeps the menu inside the window once its size is known, then moves focus
  // into it when it was opened from the keyboard.
  React.useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu || !position) return;
    const { width, height } = menu.getBoundingClientRect();
    const left = Math.max(VIEWPORT_PADDING_PX, Math.min(position.x, window.innerWidth - width - VIEWPORT_PADDING_PX));
    const top = Math.max(VIEWPORT_PADDING_PX, Math.min(position.y, window.innerHeight - height - VIEWPORT_PADDING_PX));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    if (focusFirstItemRef.current) {
      (menu.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])') ?? menu).focus();
    }
  }, [position]);

  React.useEffect(() => {
    if (!isOpen) return undefined;
    const closeOnOutsidePress = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) close();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener('mousedown', closeOnOutsidePress);
    document.addEventListener('touchstart', closeOnOutsidePress);
    document.addEventListener('keydown', closeOnEscape, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsidePress);
      document.removeEventListener('touchstart', closeOnOutsidePress);
      document.removeEventListener('keydown', closeOnEscape, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [close, isOpen]);

  const handleContextMenu = (event: React.MouseEvent) => {
    if (disabled || isEditableTarget(event.target) || shouldOpen?.(event) === false) return;
    event.preventDefault();
    event.stopPropagation();
    openAt(event.clientX, event.clientY, false);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (disabled || isEditableTarget(event.target)) return;
    if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = (event.target as HTMLElement).getBoundingClientRect();
    openAt(rect.left, rect.bottom, true);
  };

  const handleTouchStart = (event: React.TouchEvent) => {
    longPressFiredRef.current = false;
    if (disabled || !opensOnLongPress || isEditableTarget(event.target) || event.touches.length !== 1) return;
    const touch = event.touches[0];
    clearPressTimer();
    pressStartRef.current = { x: touch.clientX, y: touch.clientY };
    pressTimerRef.current = setTimeout(() => {
      const start = pressStartRef.current;
      pressTimerRef.current = null;
      if (!start) return;
      longPressFiredRef.current = true;
      openAt(start.x, start.y, false);
    }, LONG_PRESS_MS);
  };

  const handleTouchMove = (event: React.TouchEvent) => {
    const start = pressStartRef.current;
    const touch = event.touches[0];
    if (!start || !touch) return;
    if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > LONG_PRESS_MOVE_TOLERANCE_PX) clearPressTimer();
  };

  const handleTouchEnd = (event: React.TouchEvent) => {
    clearPressTimer();
    // The lift after a long press must not become a tap on the row beneath
    // (it would navigate, or close the menu through the emulated mouse press).
    if (longPressFiredRef.current && event.cancelable) event.preventDefault();
  };

  const swallowClickAfterLongPress = (event: React.MouseEvent) => {
    if (!longPressFiredRef.current) return;
    longPressFiredRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const runItem = (item: ContextMenuItem) => {
    if (item.disabled || item.loading) return;
    if (item.closeOnSelect !== false) close();
    item.onSelect();
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const entries = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'));
    if (entries.length === 0) return;
    const index = entries.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      entries[(index + 1) % entries.length].focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      entries[(index - 1 + entries.length) % entries.length].focus();
    }
  };

  const menu = position && (
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-label={menuLabel}
      tabIndex={-1}
      data-escape-layer
      data-context-menu=""
      // Portaled, yet React bubbles its events through the component tree: they stop here so a
      // key, touch or right click in the menu never reaches the row (or an outer menu) around it.
      onKeyDown={(event) => {
        handleMenuKeyDown(event);
        event.stopPropagation();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onTouchStart={(event) => event.stopPropagation()}
      className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 fixed z-[9999] min-w-[200px] rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg focus:outline-none"
      style={{ left: position.x, top: position.y }}
    >
      {header}
      {items.map((item) => {
        const Icon = item.icon;
        const isBlocked = item.disabled || item.loading;
        return (
          <React.Fragment key={item.key}>
            {item.showDividerBefore && <div role="separator" className="mx-2 my-1 h-px bg-border" />}
            <button
              type="button"
              role="menuitem"
              disabled={isBlocked}
              onClick={() => runItem(item)}
              className={cn(
                'flex min-h-9 w-full items-center gap-3 rounded-md px-3 py-1.5 text-left text-sm transition-colors touch:min-h-11',
                'focus:outline-none focus-visible:bg-accent',
                isBlocked
                  ? 'cursor-not-allowed opacity-50'
                  : item.isDanger
                    ? 'text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10'
                    : 'hover:bg-accent',
              )}
            >
              {item.loading ? (
                <Loader2 className="h-[18px] w-[18px] flex-shrink-0 animate-spin motion-reduce:animate-none" strokeWidth={2.25} aria-hidden="true" />
              ) : (
                Icon && <Icon className="h-[18px] w-[18px] flex-shrink-0" strokeWidth={2.25} aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.label}</span>
                {item.description && <span className="block max-w-[230px] text-xs text-muted-foreground">{item.description}</span>}
              </span>
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );

  return (
    <>
      <div
        className="contents"
        onContextMenu={handleContextMenu}
        onKeyDown={handleKeyDown}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={clearPressTimer}
        onClickCapture={swallowClickAfterLongPress}
      >
        {children}
      </div>
      {menu && typeof document !== 'undefined' ? createPortal(menu, document.body) : null}
    </>
  );
}
