export { default as ProjectWorkspaceRoute } from '@/modules/project-workspace/ProjectWorkspaceRoute';
export { createShellInputBridge } from '@/modules/project-workspace/hooks/useShellInputBridge';
// useOptionalProjectActions: used by the plugins module so plugin UIs can archive/delete projects through the host.
export { useOptionalProjectActions } from '@/modules/project-workspace/context/ProjectsStateContext';
