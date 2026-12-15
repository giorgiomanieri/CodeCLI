import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import WorkspacePathField from '@/modules/project-creation-wizard/WorkspacePathField';
import { DRIVES_PATH, getParentPath } from '@/modules/project-creation-wizard/utils/pathUtils';
import { api } from '@/shared/api';

const desktop = window as Window & { codecliDesktopFolders?: unknown };

afterEach(() => {
  delete desktop.codecliDesktopFolders;
  vi.restoreAllMocks();
});

test('the desktop app opens the system window, and a cancel changes nothing', async () => {
  const choose = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('D:\\Lavori');
  desktop.codecliDesktopFolders = { choose };
  const browse = vi.spyOn(api, 'browseFilesystem');
  const onChange = vi.fn();
  render(<WorkspacePathField value="" onChange={onChange} onAdvanceToConfirm={vi.fn()} />);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(choose).toHaveBeenCalledTimes(1));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(onChange).toHaveBeenCalledWith('D:\\Lavori'));
  expect(browse).not.toHaveBeenCalled();
});

test('a browser opens the list of folders instead, which climbs up to the drives', async () => {
  const browse = vi.spyOn(api, 'browseFilesystem').mockResolvedValue(new Response(JSON.stringify({ path: 'C:\\', suggestions: [] })));
  render(<WorkspacePathField value="" onChange={vi.fn()} onAdvanceToConfirm={vi.fn()} />);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(browse).toHaveBeenCalled());
  expect(getParentPath('D:\\Lavori')).toBe('D:\\');
  expect(getParentPath('D:\\')).toBe(DRIVES_PATH);
  expect(getParentPath(DRIVES_PATH)).toBeNull();
});
