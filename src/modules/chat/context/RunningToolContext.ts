import { createContext } from 'react';

/**
 * The tool call Claude Code can move to the background now, and how to ask for
 * it. ChatInterface provides it around the transcript, so that only the button
 * on that call's row redraws when it changes. Null when nothing can be moved.
 */
export const RunningToolContext = createContext<{ toolId: string; sendToBackground: () => void } | null>(null);
