# Questions: full screen on a phone, with the image they are about

Approved by the user on 2026-12-17.

## Why
On a phone a question card is small text in a short box. When a question is about a picture, the person cannot judge the answer without seeing it.

## What
- **Phone:** a pending AskUserQuestion covers the screen, with larger text; Back, Next and Submit stay at the bottom. "Minimize" shows the chat again with a bar that reopens the question; the picks are kept.
- **Images, everywhere:** under the question's text, thumbnails that open the existing viewer. Which ones, in order:
  1. those the question or its options name;
  2. otherwise those of the nearest earlier question of the same card;
  3. otherwise those of the last message that showed the person an image in this turn, labelled "Recent images".
- A path in the question's text is shown as its file name.
- Claude's sessions (chat and terminal) are told to name the image file in every question about one.

## Not included
Questions written as plain text, MCP forms and plan approvals stay as they are. Codex and OpenCode get no instruction; rules 1 to 3 still apply.

## Approaches
- **Chosen:** Claude names the file, recent images as a labelled fallback.
- Always the latest images: rejected, Claude opens many files for itself and the wrong ones would show.
- A new tool parameter: not possible, the question tool belongs to Claude Code.
