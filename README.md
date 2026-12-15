<p align="center">
  <img src="assets/icon.png" alt="Project Tree Icon" width="96" height="96" />
</p>

<h1 align="center">Project Tree for Paseo</h1>

<p align="center">
  <strong>Organize nested projects as a collapsible tree in the Paseo sidebar — with Focus Mode, Virtual Groups, Subtree Status Badges, and full native workspace support.</strong>
</p>

<p align="center">
  <a href="https://paseo.sh"><img src="https://img.shields.io/badge/Paseo-%3E%3D0.18.2-10b981?style=flat-square" alt="Paseo >= 0.18.2" /></a>
  <a href="https://github.com/Shangshui0302/paseo-project-tree/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-3b82f6?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/i18n-English%20%7C%20%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-8b5cf6?style=flat-square" alt="i18n: English | 简体中文" />
  <img src="https://img.shields.io/badge/Runtime%20Deps-Zero-06b6d4?style=flat-square" alt="Zero Runtime Dependencies" />
</p>

<p align="center">
  <img src="assets/banner.png" alt="Project Tree Preview" width="100%" />
</p>

---

## Why Project Tree?

When working on umbrella repositories, monorepos, or nested projects (e.g., a parent project `pwpu` containing subprojects like `pwpu-web` and `pwpu-api`), a flat project list loses hierarchy and focus scope.

**Project Tree** replaces Paseo's sidebar list with a clean, native-feeling collapsible tree while **preserving 100% of Paseo's native capabilities**:

- **Git repositories** keep native Git worktree and local isolation modes.
- **Non-Git directories** open cleanly in native local directory mode.
- **Manual-first by design** — never auto-scans your disk or swallows unrelated projects (like `$HOME`) unless you explicitly opt in.

---

## Features

| Feature | Description |
| --- | --- |
| **Nested Project Hierarchy** | Manually nest any subproject under a parent project via the native OS directory picker, path entry (with explicit confirmation before creating missing directories), or attaching existing Paseo projects. Detach back to top level anytime without touching files. |
| **Focus Mode + Breadcrumbs** | Focus on any project subtree or virtual group to eliminate noise. Navigate up levels or return to all projects in one click. |
| **Virtual Groups** | Create logical folders (e.g., `Core`, `Experiments`, `Tools`) synced across clients on the same daemon (`host` scope) without changing disk structure. |
| **Subtree Status Badges** | Collapsed parent projects and virtual groups aggregate `running`, `needs_input` / `attention`, and `failed` workspace counts so you never miss an agent prompt. |
| **Inline View Mode Switcher** | Switch between **Tree**, **Flat**, and **Recent Workspaces** right from the sidebar header. |
| **Drag to Reorder** | Drag the grip handle on any project or workspace row to reorder it among its siblings; the row menu also offers Move up / Move down / Move to top. Order is stored per device, matching Paseo's native sidebar. |
| **Native-style Sidebar Menu** | Right-click the sidebar list (or tap **···** in the header) for a clean context menu: search, active-only, and background-project toggles, plus virtual group creation — no cluttered button rows. |
| **Quick Filter & Active Toggle** | Filter by project name, path, or workspace title, or toggle **Active / Attention Only** from the sidebar menu. |
| **Background Projects Toggle** | Show or hide projects whose workspaces are all background (e.g. Bots chats) — including those background workspaces — from the sidebar menu, Command Center, or settings. Off by default, matching Paseo's native sidebar. |
| **Native Workspace Actions & Hover Details** | Pin/unpin, rename, or archive workspaces directly from the sidebar, and hover any workspace or project row on desktop to view full title, host, Git branch, diff stats, and path details. |
| **Command Center (`Ctrl+K` / `Cmd+K`)** | Switch views, focus the active workspace's project, exit focus mode, toggle active filter, create groups, or open settings from the keyboard. |
| **Native UI Alignment & Font Scaling** | Matches Paseo's native `13px` typography, project initial badges, and relative timestamps, plus a per-device font scale setting (`92%` / `100%` / `110%` / `120%`). |
| **Built-in i18n** | Automatically switches between **English** and **Simplified Chinese (简体中文)** following Paseo's language setting. |

---

## Installation

### From GitHub (Direct)

```bash
paseo plugin add git:Shangshui0302/paseo-project-tree
```

### Enable the Sidebar View

1. Make sure plugins are enabled on your Paseo daemon (`Settings → Plugins → Enable plugins`).
2. Go to **Settings → Sidebar → Sidebar view** and select **Project Tree**.
3. *(Optional)* Customize auto-nesting and per-device font scaling in **Settings → Plugins → Project Tree**.

---

## Command Center Shortcuts (`Ctrl+K` / `Cmd+K`)

| Command | Context |
| --- | --- |
| `Project Tree: Switch to tree view` | Global |
| `Project Tree: Switch to flat project list` | Global |
| `Project Tree: Switch to recent workspaces` | Global |
| `Project Tree: Focus current workspace's project` | Workspace |
| `Project Tree: Exit focus mode (show all projects)` | Global |
| `Project Tree: Toggle active/attention workspaces only` | Global |
| `Project Tree: Create virtual group` | Global |
| `Project Tree: Open plugin settings` | Global |

---

## Privacy & Permissions

- **Zero external network calls** — all settings stay on your Paseo daemon (`host` scope for tree links & virtual groups, `device` scope for collapsed state, view mode, focus state, and font scale).
- **Explicit filesystem access** — the daemon subprocess only opens the native OS directory picker, checks a user-entered path, creates a missing directory after explicit confirmation, or invokes local `paseo project create` for directories you confirm.

---

## Development

```bash
git clone https://github.com/Shangshui0302/paseo-project-tree.git
cd paseo-project-tree
npm install
npm run typecheck
paseo plugin install "$(pwd)"
# After edits:
paseo plugin reload paseo-project-tree
```

---

## License

[MIT](./LICENSE) © [Shangshui0302](https://github.com/Shangshui0302)
