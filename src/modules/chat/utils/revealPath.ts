import { api } from '@/shared/api';

/** Whether this browser is on the computer the server runs on, where a folder window can be seen. */
export const isThisComputer = (): boolean => ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

/** Set by the desktop app (electron/preload.cjs); absent in a browser. */
type DesktopFolders = { reveal?: (path: string) => Promise<void> };
const getDesktopReveal = () => (window as Window & { codecliDesktopFolders?: DesktopFolders }).codecliDesktopFolders?.reveal;

/**
 * Shows a path written in the chat in this computer's file manager: a folder
 * is opened, a file is selected in its folder. A relative path starts from the
 * project's folder. False when the path is not on this computer or the call
 * failed. Used by chat's FilePathCode and, through the chat barrel, by the
 * project workspace for file links and tool cards.
 */
export async function revealInFileManager(path: string, projectId: string | null): Promise<boolean> {
  try {
    const revealInDesktop = getDesktopReveal();
    const response = await api.system.revealPath(path, projectId, Boolean(revealInDesktop));
    if (response.ok && revealInDesktop) {
      const body = await response.json() as { data: { path: string } };
      await revealInDesktop(body.data.path);
    }
    return response.ok;
  } catch {
    return false;
  }
}
