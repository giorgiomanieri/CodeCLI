<div align="center">
 <img src="public/logo.svg" alt="CodeCLI" width="64" height="64">
 <h1>CodeCLI</h1>
 <p>A local-first chat for <a href="https://docs.anthropic.com/en/docs/claude-code">Claude Code</a> that runs the real interactive CLI and is built around its experimental <b>Code Mode</b>: a Windows desktop app, an Android app that reaches your PC from anywhere through your own Cloudflare domain, and a web interface for the other devices on your network.</p>
</div>

> **English** · [Italiano](README.it.md)

![CodeCLI: projects and sessions on the left, open sessions as tabs, and a chat with its own background where Claude's question is answered with a button](docs/screenshots/codecli.png)

> CodeCLI is a modified version of **CloudCLI UI (https://github.com/siteboon/claudecodeui)**, forked in December 2026 and licensed under AGPL-3.0-or-later with the additional terms of Section 7 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). It is an independent project: it is not the original software and it is not affiliated with or endorsed by Siteboon.

## Built for Code Mode

Code Mode is an experimental Claude Code feature: instead of calling tools one at a time and reading every result, Claude writes small JavaScript programs that call them. One script can run commands in parallel, use one result in the next step and give back to Claude only the part it needs to read. It suits work with many related steps: changes repeated over many files, searches to filter, independent commands.

**How much does it save?** Anthropic publishes no figure for Code Mode in Claude Code ([documentation](https://code.claude.com/docs/en/code-mode)). Its figures are about the same technique elsewhere:

| Case measured by Anthropic | Tokens | Time |
|---|---|---|
| [Tool calls from code in the Claude API](https://www.anthropic.com/engineering/advanced-tool-use), complex research tasks | 43,588 → 27,297 on average (−37%) | No percentage: a script with 20 or more calls avoids at least 19 passes through the model |
| [Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp), one example | 150,000 → 2,000 (−98.7%) | Described as the same saving, for that example |

On short tasks the saving can be nil or negative.

CodeCLI's interface is designed to make the most of Code Mode:

- you choose it before a session starts; a switch in the composer turns it off for that session from your next message, with the conversation kept. Claude Code cannot turn it on in a session that started without it;
- the chat shows the operation in progress and what the scripts run.

**What you lose with Code Mode on:** computer use and the Claude in Chrome extension are not available in that session. Turn Code Mode off for the sessions that need them.

Being experimental, Code Mode can change or disappear with a Claude Code update, and it does not always cost less. Everything else in CodeCLI also works with it off.

## What is different from CloudCLI

CloudCLI is a broad interface for several coding agents, with a file explorer, a Git panel, task management and an optional hosted cloud. CodeCLI starts from the same code and narrows it down to one thing: talking to Claude Code on your own PC, without needing to look at the terminal.

| | CloudCLI (at the time of the fork) | CodeCLI |
|---|---|---|
| **Focus** | Several agents, locally or in the cloud | Claude Code on your own PC; Codex is optional |
| **Code Mode** | No dedicated controls | The interface is designed around it: a switch for each session, and the chat shows what the scripts run |
| **Workspace** | Chat, shell, files, Git, tasks, browser | Chat first; the terminal is a panel you show or hide |
| **Cloud** | Optional hosted service | None: no cloud account, everything stays in `~/.codecli` |
| **Desktop app** | Companion for cloud and local servers | Starts and supervises the local server and lives in the tray |
| **Default port and data** | 3001, `~/.cloudcli` | 3011, `~/.codecli`: both can run side by side |

### The chat drives the real terminal

- New Claude sessions run as the interactive `claude` in a terminal, so your settings, MCP servers, hooks and mods apply as they do there. The chat mirrors it.
- Permission requests, questions, plan approvals and security prompts show up in the chat as cards you can answer. A question about an image shows that image, and on a phone it fills the screen.
- When Claude ends its reply with a question, the choices it lists (or yes and no) become buttons above the text field.
- `/clear` empties the context and the chat together; the earlier conversation stays one click away.
- Picking a Codex model in the model menu moves the session to Codex, and back the same way: the current agent writes a handoff, the context is cleared, and the handoff goes in front of your first message to the new agent. If the first agent has run out of tokens, CodeCLI says so and the new agent reads the transcript instead.
- Writing in a closed session resumes it. Stop, "send to background" and other terminal keys are buttons.
- One terminal per session is shared by all your devices, and each device keeps its own layout.

| On the PC, light theme | On the phone |
|---|---|
| <img src="docs/screenshots/light.png" alt="Light theme: a session with the preview of an image Claude made, its question with Yes and No buttons, and the button that checks for updates at the bottom left" width="640"> | <img src="docs/screenshots/phone.png" alt="The same chat on a phone, with Claude's question answered by a button" width="184"> |

### More visibility on what Claude is doing

- Subagents are listed under their session, with their model and a read-only transcript.
- Sessions started by another session are nested under it.
- The sessions you pin are tabs in the header; each shows the model it runs on. A dot tells the state of a session, the same on its tab, on its sidebar row and on its project: green when free, orange at work, red when it waits for your answer.
- Drag a Claude session onto another project to continue it in that folder.
- A path in the chat, home and system paths included, opens its folder in the file manager with the file selected; the path of an image opens its preview.
- In the chat you can ask Claude to add, rename, archive, restore or delete projects, and to list, archive, restore or delete sessions. Claude can also turn on a session that is off and hand it a message, so sessions that work together do not wait for you to open them. It cannot remove a session at work or the one it runs in, and deleting a project never touches its folder.
- Side questions open in their own panel, as threads you can continue.
- The composer shows the operation in progress, token usage and when the prompt cache expires.

### Claude Code mods and Code Mode

- A Mods tab turns installed mods on and off, and what they draw appears in the chat.
- Code Mode can be chosen for each session.

### Everyday comfort

- Lists continue as you type: a new line after a "- " or "1." item starts the next one, and a new line on an empty item ends the list.
- Crop, draw and write on images before sending them; preview, zoom and copy images in the chat; play audio and video files.
- Palettes, accent colour, fonts, chat width. Right-click in a chat to put your own picture behind it, for that session, its project or all chats.
- A Windows installer, in five languages and with a choice of folder, that uses the Claude Code already on the PC, with that user's own configuration.

![The preview of an image named in the chat, with zoom, copy and a link to show it in the file manager](docs/screenshots/image-preview.png)

## Requirements

- Windows 11 is the main platform. On macOS and Linux the web interface is expected to work, but it gets less testing.
- [Node.js](https://nodejs.org/) 22 or later with npm, and git, to build from source. The Windows installer brings its own Node.js.
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code), installed and signed in. CodeCLI looks for it on the PATH and in its usual install folders, and does not contain a copy.
- Optional: Codex, from the command line or the desktop app.

## Install and run

On Windows, download `CodeCLI-Setup-<version>.exe` from the [latest release](https://github.com/giorgiomanieri/CodeCLI/releases/latest) and run it. The Android app, `CodeCLI-Android.apk`, is in the same release: see [Use it from your phone](#use-it-from-your-phone). To build from source instead:

```bash
git clone https://github.com/giorgiomanieri/CodeCLI.git
cd CodeCLI
npm ci
npm run build
```

- **Desktop app:** `npm run desktop`.
- **Windows installer:** `npm run desktop:exe` creates `release/desktop/CodeCLI-Setup-<version>.exe`. It is not signed, so Windows may show a warning.
- **Server only:** `npm start`, then open `http://localhost:3011`. Change the port with `SERVER_PORT`.

The installed Windows app looks for a new [release](https://github.com/giorgiomanieri/CodeCLI/releases) each time it starts and every few hours while it runs, and asks before it downloads and installs one. **Check for updates** at the bottom left of the sidebar, or in the tray menu, does the same at any time.

To update a copy built from source, run `git pull`, `npm ci` and `npm run build` again.

## Use it from your phone

The server listens on all network interfaces. From a device on the same network open `http://<pc-ip>:3011`. The first visit creates the user; after that a login is required.

Anyone who can log in can run commands on your PC through Claude Code. Use a strong password and do not expose the port to the internet.

## Use it away from home

**Settings › Away from home** sets up one of two ways. Both need the PC on, not asleep, with CodeCLI running.

- **Tailscale:** a private network between your own devices, used from the phone's browser.
- **Cloudflare and the Android app:** for anyone with a domain on Cloudflare, also on the free plan. CodeCLI installs Cloudflare's connector (on macOS and Linux you install it yourself), you sign in to Cloudflare in the browser and choose an address of your domain, and CodeCLI creates the tunnel. No router port is opened, and tunnels you already have are not touched.

With Cloudflare, press **Connect a phone**: the first code downloads the Android app (Android 8 or later), the second connects it. From then on the app opens CodeCLI by itself, with no password, until you disconnect the phone on the PC. It notifies you when Claude asks you something, also when it is closed, through Google Play services and encrypted for that phone, and can ask for your fingerprint or the phone's code. The paperclip also takes photos, and the microphone next to it uses the phone's own dictation. From the gallery, **Share → CodeCLI** asks which session the photos are for and attaches them there, ready to send. When a release has a newer app, the app proposes the update.

- **Only connected phones get an answer.** Everyone else, browsers included, finds an empty page at that address.
- **Lost phone:** open the same page on the PC and press **Disconnect** next to it. It is cut off at once.
- **Large files:** Cloudflare's free plan accepts up to [100 MB](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/) for each upload.
- **The app's updates** are installed by hand: CodeCLI says so when the app is too old.

To build the app from source you need the Android SDK and JDK 17: `cd android`, then `./gradlew assembleDebug`.

## Coming from CloudCLI

CodeCLI uses its own port, data folder and Claude Code hooks. If it finds `~/.cloudcli`, the desktop app offers to copy your login and settings; CloudCLI keeps working with its own data.

## License

GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later), with additional terms under Section 7: see [LICENSE](LICENSE) and [NOTICE](NOTICE).

Originally developed by Siteboon AI B.V. and contributors as CloudCLI UI (https://github.com/siteboon/claudecodeui).
