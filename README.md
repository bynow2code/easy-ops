# EasyOps Shell Manager

English | [简体中文](./README.zh.md)

> Keep every scattered shell script in one window — one click to run.

## Screenshot

![EasyOps main interface](./docs/assets/easy-ops-screenshot-en.png)

## The problem it solves

The shell scripts you use day to day end up everywhere: inside some project folder, buried in shell history, scribbled in some note. After a while you can't recall where one lives or what arguments it takes, so running it again means piecing the command together from scratch.

EasyOps puts them all in one window, organised in groups and searchable on demand — then runs one with a single click in a real interactive terminal.

## Core Features

**Organize**

Nested groups, drag-and-drop ordering, search by name; edit several scripts in tabs with unsaved changes kept; give each script its own shell (zsh, bash, WSL, Git Bash).

**Run**

A real interactive terminal — scripts can read your input, and you can keep typing after they finish. Open several cards at once; any of them can be maximized.

**Ask AI**

A collapsible web pane under the terminal, preset with DeepSeek and Doubao — or add any URL, internal tools included. Hit the AI icon on a card to drop the script and recent output straight into the composer. Each site keeps its own login session.

English & Chinese UI (Auto by default: Chinese on Chinese systems, English elsewhere; switchable in Settings) · one-click config backup · in-app updates · light and dark themes · macOS, Windows and Linux

## Download

Get the installer for your platform from the [Releases](https://github.com/bynow2code/easy-ops/releases/latest) page:

| Platform | File |
|----------|------|
| macOS | `.dmg` (pick Intel or Apple Silicon) |
| Windows | `EasyOps-Setup-<version>.exe` |
| Linux | `.AppImage` / `.deb` / `.rpm` |

> The app is **not code-signed** — allow it once on first launch:
> - **macOS**: in System Settings → Privacy & Security, click **"Open Anyway"** (right-click → Open no longer works on macOS 15); or run `xattr -dr com.apple.quarantine /Applications/EasyOps.app`. Once allowed, auto-updates won't be blocked again.
> - **Windows**: on the SmartScreen prompt, click "More info → Run anyway".

## Quick Start

1. **Create a script**: Click the ＋ at the top of the sidebar to create a group; hover the group row and click the ＋ at its end to add a script — a name is all it takes, write the content later.
2. **Write the content**: Select the script and edit it in the detail pane at the bottom left; press `Cmd/Ctrl+S` to save.
3. **Run it**: Hover the script row and click the ▶ at its end — a terminal card opens on the right with live output; the terminal stays open for more commands — press `Ctrl+C` to interrupt the script.
4. **Tidy up**: Script and group rows both have context menus (duplicate / rename / delete / new subgroup); hold `Cmd/Ctrl` or `Shift` to select several rows and delete them at once. Select text in a terminal and press `Ctrl+Shift+C` (`Cmd+C` on macOS) to copy.

## FAQ

**How do I switch the interface language?**
By default it is set to **Auto** — Chinese on Chinese system locales, English on non-Chinese or unset locales. Go to **Settings → General → Language** to pick **中文**, **English**, or **Auto** at any time; it applies immediately and is saved.

**I hit Run, but the terminal stays quiet for a while?**
An interactive shell loads your `~/.zshrc` / `~/.bashrc` on startup; with heavy things like nvm or oh-my-zsh, a cold start can take up to ~7 seconds — just give it a moment.

**Will I lose my edits if I switch away without saving?**
No. Unsaved changes are kept per script (marked with an orange dot on the tab); closing a tab with unsaved changes first asks you to save, discard or cancel, and quitting the app reminds you too.

**How does updating work?**
After downloading in **Settings → Update**, click **Restart and Install** to install: the app first checks for unsaved script edits, then quits, applies the update and reopens automatically (on macOS, if the app is not in `/Applications` or that folder is not writable, the download page opens for manual replacement). Closing the window normally never installs an update silently.

**Where is my data? How do I back it up?**
Copy the whole data folder and you have a backup:

| Platform | Path |
|----------|------|
| macOS | `~/Library/Application Support/easyops/` |
| Windows | `%APPDATA%\easyops\` |
| Linux | `~/.config/easyops/` |

## Development

Developer docs (architecture, testing, packaging & release) — currently available in Chinese — are in [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md).

## License

[PolyForm Noncommercial License 1.0.0](./LICENSE) (noncommercial use only)
