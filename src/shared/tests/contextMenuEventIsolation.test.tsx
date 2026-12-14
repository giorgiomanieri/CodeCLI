import assert from 'node:assert/strict';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import ContextMenu from '@/shared/components/ContextMenu';

/**
 * The menu is portaled to <body>, but React events still bubble through the component tree:
 * a right click, a touch or a key inside the menu must not reach the row it belongs to, nor an
 * outer ContextMenu (a project row around its session rows).
 */

afterEach(cleanup);

const renderNested = () => {
  const outerKeyDown = vi.fn();
  const outerTouchStart = vi.fn();
  const outerSelect = vi.fn();
  render(
    <div onKeyDown={outerKeyDown} onTouchStart={outerTouchStart}>
      <ContextMenu menuLabel="Progetto" items={[{ key: 'outer', label: 'Azione esterna', onSelect: outerSelect }]}>
        <div>
          <ContextMenu menuLabel="Sessione" items={[{ key: 'inner', label: 'Rinomina', onSelect: () => {} }]}>
            <button type="button">Riga</button>
          </ContextMenu>
        </div>
      </ContextMenu>
    </div>,
  );
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Riga' }), { clientX: 10, clientY: 10 });
  return { outerKeyDown, outerTouchStart };
};

test('a right click inside the menu does not open the outer menu', () => {
  renderNested();
  assert.equal(screen.getAllByRole('menu').length, 1);
  fireEvent.contextMenu(screen.getByRole('menuitem', { name: 'Rinomina' }), { clientX: 12, clientY: 12 });
  assert.deepEqual(screen.getAllByRole('menu').map((menu) => menu.getAttribute('aria-label')), ['Sessione']);
});

test('keys and touches inside the menu do not reach the rows around it', () => {
  const { outerKeyDown, outerTouchStart } = renderNested();
  const item = screen.getByRole('menuitem', { name: 'Rinomina' });
  fireEvent.keyDown(item, { key: 'ArrowDown' });
  fireEvent.keyDown(item, { key: 'F10', shiftKey: true });
  fireEvent.touchStart(item, { touches: [{ clientX: 12, clientY: 12 }] });
  assert.equal(outerKeyDown.mock.calls.length, 0);
  assert.equal(outerTouchStart.mock.calls.length, 0);
  assert.deepEqual(screen.getAllByRole('menu').map((menu) => menu.getAttribute('aria-label')), ['Sessione']);
});
