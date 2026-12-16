import { createContext, useContext } from 'react';

/**
 * Whether the chat is drawn for a phone. Provided once by ChatInterface, so the
 * hundreds of rows of a long transcript do not each listen to the window, and
 * false anywhere else, such as in an exported document.
 */
export const MobileChatContext = createContext(false);

/** Read by the chat's composer, question card, message rows and export menu to pick their phone layout. */
export function useIsMobileChat(): boolean {
  return useContext(MobileChatContext);
}
