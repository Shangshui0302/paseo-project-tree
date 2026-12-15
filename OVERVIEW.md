Project Tree replaces the sidebar project list with a collapsible hierarchy of virtual groups, parent projects, subprojects, and workspaces.

Each project node keeps Paseo's native workspace creation behavior. Git repositories continue to support worktree and local isolation, while non-Git directories open local workspaces. Parent-child links and virtual groups are managed manually by default and stored in host-scoped plugin settings, so every connected client shares the same hierarchy without touching files on disk. Collapsed parent projects and virtual groups aggregate workspace indicators across their subtree so running, attention-needed, and failed workspaces stay visible.

## Setup

Enable plugins on your Paseo daemon, then select Project Tree under Settings > Sidebar > Sidebar view. Configure optional path-based auto-nesting and per-device sidebar font scaling under Settings > Plugins > Project Tree. Requires Paseo 0.18.2 or later and the `paseo` CLI on the daemon host PATH when registering new subdirectories.

## Capabilities, settings, and limits

- Sidebar view modes: switch inline between Tree, Flat, and Recent workspaces views, with device-local persistence.
- Sidebar menu: right-click the sidebar list, or tap the header ellipsis, for a native-style menu with search, active-workspaces-only, and background-project toggles plus virtual group creation.
- Manual ordering: drag the grip handle on project or workspace rows to reorder siblings, or use Move up, Move down, and Move to top in the row menu. Order is saved per device, like Paseo's native sidebar.
- Focus mode: focus on any project subtree or virtual group with a breadcrumb bar to navigate back up or return to all projects.
- Quick filtering: filter by project name, path, or workspace title, and toggle active or attention-needed workspaces only.
- Background projects toggle: show or hide projects whose workspaces are all background (for example a Bots chat project), including those background workspaces. Off by default, matching Paseo's native sidebar.
- Hover detail cards: on desktop/web, hovering a workspace or project row shows its full title, status, host label, Git branch and diff stats, and full filesystem path.
- Workspace and project actions: pin, rename, or archive workspaces directly from the sidebar; add subprojects via the native OS directory picker, path entry with explicit confirmation before creating missing directories, or attaching existing Paseo projects; detach subprojects back to top level at any time.
- Command Center integration: switch view modes, focus the current workspace's project, exit focus mode, toggle active filtering, create virtual groups, or open settings from Ctrl+K / Cmd+K.
- Localization: built-in English and Simplified Chinese UI that follows Paseo's language setting.
- Data access and privacy: the server entry opens the host OS directory picker, checks whether a user-entered path exists, creates a missing directory only after explicit confirmation, and invokes the local `paseo project create` command to register directories the user chooses. No data leaves the daemon host.
