import { createContext, useContext } from 'react';

/** Opens one subagent of a session (read-only) in the main region. */
export type OpenSubagent = (sessionId: string, agentId: string) => void;

const SubagentNavigationContext = createContext<OpenSubagent>(() => {});

/** Provided by ProjectsStateProvider; a no-op outside it, so the sidebar's subagent rows still render in isolation. */
export const SubagentNavigationProvider = SubagentNavigationContext.Provider;

export function useOpenSubagent(): OpenSubagent {
  return useContext(SubagentNavigationContext);
}

/** Opens a session (the parent of a subagent) in the main region. */
export type OpenParentSession = (sessionId: string) => void;

const ParentSessionNavigationContext = createContext<OpenParentSession>(() => {});

/** Provided next to SubagentNavigationProvider; a no-op outside it. */
export const ParentSessionNavigationProvider = ParentSessionNavigationContext.Provider;

export function useOpenParentSession(): OpenParentSession {
  return useContext(ParentSessionNavigationContext);
}
