# Scriptman

English | [简体中文](./README.zh.md)

> Keep every scattered script in one window — one click to run, one click to ask AI when things go wrong.

## What it looks like

![Scriptman main interface](./docs/assets/scriptman-screenshot-en.png)

## What is Scriptman?

Many of us have little command scripts for chores like cleaning up files, backing up folders, processing data, or deploying a project. Over time they end up scattered across project folders, terminal history, and notes — and when you need one, you either can't find it or can't remember how to run it.

**Scriptman is a small desktop app for your own computer (macOS, Windows, Linux)** that keeps all those scripts organised in one place. When you want to run one, you click ▶ — and a real terminal opens right there with the live output.

## Is it right for you?

**You'll like it if:**

- You have scripts lying around (written by you, shared by coworkers, or found online) and often forget where they are or how to run them
- You'd rather click a button than open a terminal and type long commands
- You want to run several things at once (say, a backup while checking server status) and answer questions a script asks you along the way
- When a script fails, you want to hand both the script and its latest output to AI in one click instead of copy-pasting back and forth

**It may not be for you if:**

- **You rarely run shell scripts.** Scriptman organises and runs scripts you already have — it doesn't do the underlying tasks on its own.
- **You want to run Windows `.bat` or PowerShell scripts directly.** Scriptman is built for bash/zsh-style shells (built into macOS and Linux; on Windows they run through Git Bash or WSL), not native `.bat` or PowerShell files.
- **You plan to use it commercially.** It is licensed under [PolyForm Noncommercial 1.0.0](./LICENSE) and is **for noncommercial use only** (personal use, learning, etc.).

> **Good to know:** Scripts really run on your computer and can change or delete files. Only run scripts you trust.

## What makes everyday use easier?

- **Easy to find and tidy up:** Group scripts into folders-within-folders on the left, drag to reorder, and search by name. Edit in the bottom-left pane with multiple tabs open at once.
- **One click to run, and it stays open:** Each card on the right is a real terminal — you can type answers if a script asks you something, and keep typing new commands after it finishes. Open several cards side by side and maximise any one for a closer look.
- **Send errors to AI in one click:** Click the AI icon on a terminal card to drop the script and its recent output into the web panel below (it fills the box for you to review — it never sends automatically). DeepSeek and Doubao come built in, and you can add other sites (including internal company tools). Each site remembers its own login, so switching sites never signs you out.
- **Nothing lost by accident, easy to move computers:** Unsaved edits are kept in memory (marked with an orange dot on the tab) and you're asked before closing a tab or quitting. Switch between English and 中文 UI or light/dark themes, back up everything with one click, and update from inside the app.

## Which file should I download?

Go to the **[Releases page](https://github.com/bynow2code/scriptman/releases/latest)** and pick the file that matches your computer:

| Your computer | Download this | Notes |
|---------------|---------------|-------|
| Windows 10 / 11 | The file starting with `Scriptman-Setup-` and ending in `.exe` | Double-click to install (with or without `-x64` in the name; skip `.zip`) |
| Mac with Apple silicon | `Scriptman-<version>-arm64.dmg` | M1 / M2 / M3 / M4 and newer chips |
| Mac with Intel chip | `Scriptman-<version>-x64.dmg` | Not sure which? Apple menu () → About This Mac |
| Linux (Ubuntu, Debian, Deepin…) | `Scriptman-<version>-x64.deb` | Standard package for Debian-based systems |
| Linux (Fedora, RHEL…) | `Scriptman-<version>-x64.rpm` | Standard package for RPM-based systems |
| Linux (no install, run anywhere) | `Scriptman-<version>-x64.AppImage` | Right-click → Properties → allow running as a program, then open |
| Linux (Flatpak) | `Scriptman-<version>-x64.flatpak` | Install with `flatpak install ./<file>`; upgrade with `flatpak install --or-update ./<file>` (no in-app updater) |

> `.zip` files and `.yml` files on the release page are used by the app's built-in updater — you don't need them for a fresh install.

### First time opening: macOS or Windows says the developer can't be verified

Scriptman is distributed directly from GitHub rather than through an app store, so macOS and Windows ask for one extra confirmation the first time you open it. Allow it once and it won't bother you on normal launches or auto-updates:

- **macOS:** Open **System Settings → Privacy & Security**, scroll down to the Scriptman message, and click **"Open Anyway"**. (Since macOS 15, right-clicking → Open no longer gets past this prompt — use System Settings.)
- **Windows:** In the blue SmartScreen window, click **"More info" → "Run anyway"**.

<details>
<summary>Optional for Mac power users: remove quarantine from Terminal</summary>

Run this in Terminal (assumes you put Scriptman in Applications):

```bash
xattr -dr com.apple.quarantine /Applications/Scriptman.app
```

</details>

## Try your first script in three minutes

Even if you don't have any scripts yet, try this:

1. **Create a group and a script:** Click **＋** at the top of the left sidebar to create a group. Hover over the group's name and click **＋** at its right end to add a script — name it anything (e.g. `Test`).
2. **Write one line:** With that script selected, type `echo "Hello Scriptman"` in the editor at the bottom left and press `Ctrl/Cmd + S` to save.
3. **Run it:** Hover over the script's name in the list and click **▶** at its right end. A terminal card opens on the right and prints `Hello Scriptman`.
4. **Keep going:** Type another command into the card, or maximise it with the header icons. To stop a running script, press `Ctrl + C`. To copy text you've selected in a terminal, press `Ctrl + Shift + C` (`Cmd + C` on macOS).

Once you're comfortable, paste the contents of your own scripts into the editor and save. To rename a script or change how it runs, hover the row and click the **✏** icon. Right-click a script to duplicate or delete it, or right-click a group for new subgroups and renaming (hold `Cmd/Ctrl` or `Shift` to select several scripts at once).

## Questions people ask

**How do I switch the language?**
By default it's set to **Auto**, following your system language (Chinese systems show Chinese, others show English). To change it, open **Settings → General → Language** and pick **中文**, **English**, or **Auto** — it switches right away.

**I can't write scripts. Can I still use this?**
Yes. You can run scripts other people give you, or ask DeepSeek / Doubao in the panel to write one for your task and paste its answer into Scriptman to run with one click. Just make sure you trust where a script comes from before running it.

**How do scripts run on Windows?**
**Git Bash** is the easiest option: it comes bundled with Git for Windows, so once Git is installed you can run bash scripts right away. **WSL (Windows Subsystem for Linux)** also works, but you need to install both the WSL subsystem and at least one Linux distro first (for example, run `wsl --install` in an administrator PowerShell window and restart when prompted). Scriptman detects both automatically and prefers Git Bash by default when you haven't picked a shell yourself. You can also pick a shell for an individual script, or add a custom path in Settings. It's not meant for `.bat` or PowerShell scripts.

**I clicked Run and nothing appeared for a few seconds. Is it stuck?**
When a new terminal opens, it first loads your personal terminal startup settings (such as nvm, a Node.js version switcher). If those take a few seconds to initialise, the first prompt is just slow to appear — give it a moment.

**What happens to edits I haven't saved?**
They stay in memory automatically, marked by an orange dot on the tab. Closing that tab or quitting the app first asks you to save, discard, or cancel.

**Will it install updates behind my back when I close the window?**
Never. Closing the window normally never installs an update. Go to **Settings → Updates** to check, download, and click **Restart and install**. It checks for unsaved edits before restarting. On macOS, if the app isn't in `/Applications` (or that folder isn't writable), it opens the download page so you can replace it manually.

**What's the easiest way to back up or move to a new computer?**
Use the built-in export/import — no hunting through hidden system folders:

1. On the old computer, open **Settings → Configuration** and click **Export configuration** to save a single `.json` file somewhere safe.
2. On the new computer, go to the same place and click **Import configuration**.

Heads-up: importing replaces all scripts and groups currently on that computer. If the file points to shell setups that don't exist on the new machine, Scriptman warns you and falls back to the default shell.

<details>
<summary>Advanced: copy the whole data folder manually</summary>

Copy this entire folder (also keeps UI layout and collapsed groups), or put it back to restore:

| Platform | Data folder |
|----------|-------------|
| macOS | `~/Library/Application Support/scriptman/` |
| Windows | `%APPDATA%\scriptman\` (paste into File Explorer address bar) |
| Linux | `~/.config/scriptman/` |

Upgrading from an older EasyOps build? On first launch the new app silently moves your old `easyops` data folder to `scriptman` above (scripts, settings and signed-in AI web pages included) — nothing manual to do.

</details>

**Are my scripts uploaded to the author's servers?**
No. Scripts live only in local files on your computer — the author never receives them, and there is no analytics upload. Only when you click the AI icon does it place your script and recent terminal output into the AI web page you've chosen; after you send it there, what happens to it is up to that AI provider.

## More

- **License:** [PolyForm Noncommercial License 1.0.0](./LICENSE) (noncommercial use only)
- **For developers:** Building from source, packaging, or architecture notes are in [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) (in Chinese)
