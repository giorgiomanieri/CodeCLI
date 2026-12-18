import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { test } from 'vitest';

import { ActionMenu } from '@/shared/ui/ActionMenu';

/**
 * On a phone, tapping a menu's button while typing closes the keyboard, and
 * the window grows back right after the tap. A menu that closed on resize was
 * shut by that tap's own side effect, so it took a second tap to open.
 */

const renderMenu = () => render(React.createElement(ActionMenu, {
  label: 'Azioni', portal: true, iconOnly: true,
  items: [{ key: 'open', label: 'Apri', onSelect: () => {} }],
}));

test('a portalled menu stays open when the window is resized, as when the keyboard closes', () => {
  renderMenu();
  fireEvent.click(screen.getByRole('button', { name: 'Azioni' }));
  assert.ok(screen.queryByRole('menu'));

  fireEvent(window, new Event('resize'));
  fireEvent.scroll(window);

  assert.ok(screen.queryByRole('menu'));
});

test('a tap outside still closes it', () => {
  renderMenu();
  fireEvent.click(screen.getByRole('button', { name: 'Azioni' }));
  fireEvent.mouseDown(document.body);
  assert.equal(screen.queryByRole('menu'), null);
});
