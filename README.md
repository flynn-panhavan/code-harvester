# Code Harvester

**Turn the code in any AI chat into real files — one click, or one ZIP.**
Code Harvester is a Chrome extension that detects code blocks and their file names on any web page (DeepSeek, ChatGPT, Claude, and more) and lets you download them as proper files from a convenient side panel.

![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4)
![Chrome](https://img.shields.io/badge/Chrome-123%2B-brightgreen)
![Version](https://img.shields.io/badge/version-2.2.0-success)
![Dependencies](https://img.shields.io/badge/dependencies-none-lightgrey)
![Privacy](https://img.shields.io/badge/network%20requests-none-informational)

---

## Table of contents

- [Why Code Harvester](#why-code-harvester)
- [Features](#features)
- [Installation](#installation)
- [Usage](#usage)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [How file names are detected](#how-file-names-are-detected)
- [Settings](#settings)
- [Permissions and privacy](#permissions-and-privacy)
- [Project structure](#project-structure)
- [Troubleshooting](#troubleshooting)
- [Credits](#credits)
- [License](#license)

---

## Why Code Harvester

When an AI writes a multi-file project, you end up copying and pasting each block into a new file by hand. Code Harvester does that for you: it finds every code block on the page, works out the file name, and downloads everything as real files or a single ZIP — even while the AI is still writing.

## Features

- **Side panel that follows your tab** — lists every code block on the active page and updates live while the AI is still generating.
- **Download button on every code block**, labelled with the detected file name.
- **Floating Harvest pill** — one click downloads everything (as a ZIP when there is more than one file) and opens the panel.
- **Rename, filter, preview, copy, locate, download** — preview with line numbers, copy to the clipboard, jump to the block on the page, or rename before saving.
- **Latest versions only** — when the AI rewrites `app.js` three times, only the newest version is selected.
- **Smart file-name detection** from comments, code-block headers or the text above the block, with a sensible fallback.
- **Smooth, fast UI** — rows update in place (no list flicker), animated code preview, skeleton loading, light/dark/auto theme with a sliding switch, keyboard support (`/` to filter, `Esc` to go back) and reduced-motion support.
- **Light on your browser** — only changed code blocks are re-read, page scans are throttled while an AI is streaming, nothing runs while the tab is hidden, and the panel only fetches code when you download, copy or preview it.
- **Smaller ZIPs** — files are deflate-compressed with the browser's built-in `CompressionStream`.
- **Clean output options** — strip the `// filename` comment from the saved file, wrap the ZIP contents in a folder, and choose light, dark or automatic theme.
- **No dependencies, no network** — the ZIP writer is built in and nothing leaves your browser.

## Installation

Code Harvester is installed as an unpacked extension.

1. Download or clone this repository.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the `code-harvester` folder (the one containing `manifest.json`).
4. Pin the extension to your toolbar.

**Requires Chrome 116 or newer** (the Side Panel API). Other Chromium-based browsers that support the Side Panel API should also work.

## Usage

1. Open an AI chat that contains code.
2. Click the Code Harvester icon (or press `Alt+Shift+H`) to open the side panel.
3. Review the detected files — rename, filter or preview as needed.
4. Download a single file from its button, or press **Download** in the panel for everything selected. Several files are bundled into one ZIP.

Prefer not to open the panel? Click the floating **Harvest** pill on the page, or press `Alt+Shift+D` to download all code blocks at once.

> **Tip:** ask the AI to *"put the file name as a comment on the first line of every code block"*. This makes detection exact.

## Design: Ember Glass

The side panel, the on-page download buttons, the Harvest bar and the toasts use the **Ember Glass** design system (warm ivory and charcoal, one terracotta accent, frosted-glass bars, one spring easing).

- `vendor/ember-glass.css` and `vendor/ember-glass.js` are the unchanged design-system files. `sidepanel/sidepanel.css` only adds layout and uses tokens only.
- `content.css` carries the same tokens on `.ch-root`, so nothing leaks into the web page you are on.
- Fonts: Plus Jakarta Sans and JetBrains Mono are used when they are installed on your computer. Otherwise Inter or the system font is used. No font is downloaded, so the extension still makes no network requests. To bundle the fonts, follow the note at the top of `vendor/fonts/fonts.css`.
- Icons stay in the bundled Font Awesome Free subset. File-type icons now take the accent colour instead of brand colours.
- Needs Chrome 123 or newer (`light-dark()` support).

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Alt+Shift+H` | Open the Code Harvester side panel |
| `Alt+Shift+D` | Download all code blocks on this page |
| `/` | Focus the filter (inside the side panel) |
| `Esc` | Clear the filter / leave settings (inside the side panel) |

Shortcuts can be changed at `chrome://extensions/shortcuts`.

## How file names are detected

Code Harvester tries these in order and uses the first match:

1. **First-line comment** in the code, such as `// filename: app.js`, `# utils.py` or `<!-- index.html -->`.
2. **File name in the code-block header** shown by the chat site.
3. **File name in the text directly above the block**, such as `**app.js**` or `### 2. styles.css`.
4. **Fallback:** `snippet-N.<ext>`, with the extension taken from the code language. These are marked *name guessed* so you can rename them.

## Settings

Open the settings view from the gear icon in the side panel. Settings are saved with `chrome.storage.sync`.

| Setting | Default | Description |
|---|---|---|
| Show download buttons | On | Adds a download button to each code block on the page |
| Show Harvest pill | On | Shows the floating one-click button (auto-hidden while the side panel is open) |
| Strip filename comment | Off | Removes the first-line `// filename` comment from saved files |
| Latest versions only | On | Auto-selects only the newest version of a repeated file |
| Wrap ZIP in folder | Off | Puts ZIP contents inside a folder named after the ZIP |
| ZIP name | `code-harvester` | Name of the downloaded ZIP |
| Theme | Auto | Auto, light or dark |
| Accent color | Terracotta | Terracotta, blue, lavender or teal (Settings → Appearance) |

## Permissions and privacy

Code Harvester runs entirely in your browser. It makes **no network requests** and collects no data.

| Permission | Why it is needed |
|---|---|
| `activeTab`, `scripting` | Re-inject the page script into a tab opened before the extension was installed or reloaded |
| `sidePanel` | Show the side panel |
| `storage` | Save your settings |
| Content script on all pages (`<all_urls>`) | Detect code blocks on whichever AI chat site you use |

## Project structure

```
code-harvester/
├── manifest.json            # Manifest V3 configuration
├── background.js            # Service worker: commands, side panel
├── content.js               # Detects code blocks and file names, in-page buttons
├── content.css              # In-page button and pill styles
├── lib/zip.js               # Dependency-free ZIP writer
├── sidepanel/               # Side panel UI (HTML, CSS, JS)
├── icons/                   # Extension icons
└── vendor/icons/            # Font Awesome Free, subset to the ~50 icons in use (~12 KB)
```

## Troubleshooting

**The side panel shows no code blocks** — Reload the chat page once, then reopen the panel. If the tab was open before you installed the extension, the panel re-injects its script automatically, but a refresh always fixes it.

**A file name was guessed** — The page did not show a recognisable name. Rename it in the panel, or ask the AI to put the file name in a first-line comment.

**The wrong version of a file is selected** — Turn off *Latest versions only* in settings and pick the version you want manually.

**Shortcuts do nothing** — Another extension may use the same keys. Change them at `chrome://extensions/shortcuts`.

**The extension does not appear on `chrome://` pages or the Chrome Web Store** — Chrome does not allow extensions to run there.

## Changelog

### 2.1.0
- Redesigned side panel: refined colours and spacing, animated transitions, skeleton loader, clearer empty states, inline file-name editing, single-file download shortcut, accessible labels and focus rings.
- Performance: cached block analysis, throttled/filtered page observer, live push channel from the page to the panel, metadata-only refreshes (~13× faster, ~21× smaller per update on a 150-block page), in-place list updates, lazy code loading, capped preview for huge files, debounced settings writes, icon assets cut from 316 KB to 12 KB.
- ZIP files are now compressed and carry normal Unix file permissions.
- In-page download button is now a compact icon that expands to the file name on hover.
- Fixed: the floating Harvest pill's layout was broken by a CSS specificity clash.
- Fixed: on pages with a bare `<pre>` (no wrapper), the download button was removed and re-added on every scan.
- Fixed: `Alt+Shift+D` did nothing on tabs opened before the extension was installed.

## Credits

Icons by [Font Awesome Free](https://fontawesome.com) (CC BY 4.0), subset and bundled locally in `vendor/icons`. See `vendor/icons/LICENSE.txt`.

## License

Released under the MIT License — see [`LICENSE`](LICENSE).
