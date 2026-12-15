import type { PluginClientContext } from "@getpaseo/plugin/client";
import { messages } from "./client/i18n";
import { ProjectTreeSidebar } from "./client/ProjectTreeSidebar";
import { ProjectTreeSettingsScreen } from "./client/SettingsScreen";
import { emitUiCommand } from "./client/uiEvents";

export default function contribute(client: PluginClientContext) {
  const removers = [
    client.addSidebarView({
      id: "project-tree",
      title: messages.message("plugin.name"),
      description: messages.message("plugin.description"),
      Component: ProjectTreeSidebar,
    }),

    client.addSettingsScreen({
      id: "settings",
      title: messages.message("plugin.name"),
      icon: "FolderTree",
      Component: ProjectTreeSettingsScreen,
    }),

    client.addCommandCenterItem({
      id: "mode-tree",
      title: messages.message("commands.modeTree"),
      icon: "FolderTree",
      keywords: ["tree", "sidebar", "project", "树"],
      context: "global",
      onSelect() {
        emitUiCommand({ type: "set-view-mode", mode: "tree" });
      },
    }),

    client.addCommandCenterItem({
      id: "mode-flat",
      title: messages.message("commands.modeFlat"),
      icon: "List",
      keywords: ["flat", "list", "sidebar", "平级"],
      context: "global",
      onSelect() {
        emitUiCommand({ type: "set-view-mode", mode: "flat" });
      },
    }),

    client.addCommandCenterItem({
      id: "mode-recent",
      title: messages.message("commands.modeRecent"),
      icon: "Clock",
      keywords: ["recent", "workspaces", "sidebar", "最近"],
      context: "global",
      onSelect() {
        emitUiCommand({ type: "set-view-mode", mode: "recent" });
      },
    }),

    client.addCommandCenterItem({
      id: "exit-focus",
      title: messages.message("commands.exitFocus"),
      icon: "ArrowLeft",
      keywords: ["focus", "unfocus", "all", "专注", "退出"],
      context: "global",
      onSelect() {
        emitUiCommand({ type: "focus-key", key: null });
      },
    }),

    client.addCommandCenterItem({
      id: "toggle-only-active",
      title: messages.message("commands.toggleOnlyActive"),
      icon: "Zap",
      keywords: ["active", "filter", "running", "活跃", "过滤"],
      context: "global",
      onSelect() {
        emitUiCommand({ type: "toggle-only-active" });
      },
    }),

    client.addCommandCenterItem({
      id: "toggle-background-projects",
      title: messages.message("commands.toggleBackgroundProjects"),
      icon: "Bot",
      keywords: ["background", "bots", "projects", "后台", "项目"],
      context: "global",
      onSelect() {
        emitUiCommand({ type: "toggle-background-projects" });
      },
    }),

    client.addCommandCenterItem({
      id: "create-group",
      title: messages.message("commands.createGroup"),
      icon: "Layers",
      keywords: ["group", "folder", "virtual", "分组"],
      context: "global",
      onSelect() {
        emitUiCommand({ type: "open-create-group" });
      },
    }),

    client.addCommandCenterItem({
      id: "open-settings",
      title: messages.message("commands.openSettings"),
      icon: "Settings",
      keywords: ["settings", "config", "设置"],
      context: "global",
      onSelect({ openSettings }) {
        openSettings("settings");
      },
    }),

    client.addCommandCenterItem({
      id: "focus-current-project",
      title: messages.message("commands.focusCurrentProject"),
      icon: "Crosshair",
      keywords: ["focus", "project", "tree", "聚焦"],
      context: "workspace",
      onSelect({ workspace }) {
        emitUiCommand({ type: "focus-key", key: workspace.project.key });
      },
    }),
  ];

  return () => {
    for (const remove of removers) {
      remove();
    }
  };
}
