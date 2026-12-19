export { default as ChatInterface } from '@/modules/chat/ChatInterface';
export { getClaudeSettings } from '@/modules/chat/utils/chatStorage';
export { useSessionModel } from '@/modules/chat/utils/sessionModel';
export { default as SideQuestionsPanel } from '@/modules/chat/side-questions/SideQuestionsPanel';
export {
  resolveSideQuestionsPanel,
  useOnSideQuestionThreadStarted,
  useSideQuestionThreadCount,
} from '@/modules/chat/side-questions/useSideQuestionThreads';
// revealInFileManager, isThisComputer: used by the project workspace so a file
// link or tool card in the chat opens its folder, like a path in the text.
export { isThisComputer, revealInFileManager } from '@/modules/chat/utils/revealPath';
