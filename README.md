<div align="center">
 <img src="public/logo.svg" alt="CodeCLI" width="64" height="64">
 <h1>CodeCLI</h1>
 <p>A local-first chat for <a href="https://docs.anthropic.com/en/docs/claude-code">Claude Code</a> that runs the real interactive CLI: a Windows desktop app, plus a web interface for your phone and other PCs on your network.</p>
</div>

> **English** · [Italiano](README.it.md)

> CodeCLI is a modified version of **CloudCLI UI (https://github.com/siteboon/claudecodeui)**, forked in December 2026 and licensed under AGPL-3.0-or-later with the additional terms of Section 7 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). It is an independent project: it is not the original software and it is not affiliated with or endorsed by Siteboon.

## What is different from CloudCLI

CloudCLI is a broad interface for several coding agents, with a file explorer, a Git panel, task management and an optional hosted cloud. CodeCLI starts from the same code and narrows it down to one thing: talking to Claude Code on your own PC, without needing to look at the terminal.

| | CloudCLI (at the time of the fork) | CodeCLI |
|---|---|---|
| **Focus** | Several agents, locally or in the cloud | Claude Code on your own PC; Codex is optional |
| **Workspace** | Chat, shell, files, Git, tasks, browser | Chat first; the terminal is a panel you show or hide |
| **Cloud** | Optional hosted service | None: no cloud account, everything stays in `~/.codecli` |
| **Desktop app** | Companion for cloud and local servers | Starts and supervises the local server and lives in the tray |
| **Default port and data** | 3001, `~/.cloudcli` | 3011, `~/.codecli`: both can run side by side |

### The chat drives the real terminal

- New Claude sessions run as the interactive `claude` in a terminal, so your settings, MCP servers, hooks and mods apply as they do there. The chat mirrors it.
- Permission requests, questions, plan approvals and security prompts show up in the chat as cards you can answer.
- Writing in a closed session resumes it. Stop, "send to background" and other terminal keys are buttons.
- One terminal per session is shared by all your devices, and each device keeps its own layout.

### More visibility on what Claude is doing

- Subagents are listed under their session, with their model and a read-only transcript.
- Sessions started by another session are nested under it.
- Side questions open in their own panel, as threads you can continue.
- The composer shows the operation in progress, token usage and when the prompt cache expires.

### Claude Code mods and Code Mode

- A Mods tab turns installed mods on and off, and what they draw appears in the chat.
- Code Mode can be switched for each session.
- A comparison runs the same task with and without Code Mode on two temporary copies of a project, then shows cost, duration and tokens.

### Everyday comfort

- Crop, draw and write on images before sending them; preview, zoom and copy images in the chat; play audio and video files.
- Palettes, accent colour, fonts and chat width.
- A Windows installer that uses the Claude Code already on the PC, with that user's own configuration.

## Requirements

- Windows 11 is the main platform. On macOS and Linux the web interface is expected to work, but it gets less testing.
- [Node.js](https://nodejs.org/) 22 or later with npm, and git, to build from source. The Windows installer brings its own Node.js.
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code), installed and signed in. CodeCLI looks for it on the PATH and in its usual install folders, and does not contain a copy.
- Optional: Codex, from the command line or the desktop app.

## Install and run

There are no published releases yet, so build it from source:

```bash
git clone https://github.com/giorgiomanieri/CodeCLI.git
cd CodeCLI
npm ci
npm run build
```

- **Desktop app:** `npm run desktop`.
- **Windows installer:** `npm run desktop:exe` creates `release/desktop/CodeCLI-Setup-<version>.exe`. It is not signed, so Windows may show a warning.
- **Server only:** `npm start`, then open `http://localhost:3011`. Change the port with `SERVER_PORT`.

To update, run `git pull`, `npm ci` and `npm run build` again.

## Use it from your phone

The server listens on all network interfaces. From a device on the same network open `http://<pc-ip>:3011`. The first visit creates the user; after that a login is required.

Anyone who can log in can run commands on your PC through Claude Code. Use a strong password and do not expose the port to the internet.

## Coming from CloudCLI

CodeCLI uses its own port, data folder and Claude Code hooks. If it finds `~/.cloudcli`, the desktop app offers to copy your login and settings; CloudCLI keeps working with its own data.

## License

GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later), with additional terms under Section 7: see [LICENSE](LICENSE) and [NOTICE](NOTICE).

Originally developed by Siteboon AI B.V. and contributors as CloudCLI UI (https://github.com/siteboon/claudecodeui).
