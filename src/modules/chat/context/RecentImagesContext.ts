import { createContext, useContext } from 'react';

const NONE: string[] = [];

/**
 * The images the conversation last showed the person. ChatInterface provides
 * them around the composer, several components above the question card that
 * falls back on them. Empty while no question is waiting.
 */
export const RecentImagesContext = createContext<string[]>(NONE);

/** Read by the question card, for a question that names no image. */
export function useRecentImages(): string[] {
  return useContext(RecentImagesContext);
}
