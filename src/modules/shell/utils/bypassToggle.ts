/**
 * The header's bypass toggle shows the mode the claude in the pty runs in while the server has
 * said it (`running`), else the wish for the next launch; a click switches away from what it shows.
 */
export function displayedBypassPermissions(running: boolean | null, wish: boolean): boolean {
  return running ?? wish;
}

export function nextBypassPermissionsWish(running: boolean | null, wish: boolean): boolean {
  return !displayedBypassPermissions(running, wish);
}
