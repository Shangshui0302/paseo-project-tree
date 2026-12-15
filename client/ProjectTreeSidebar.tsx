import type {
  PluginProjectSnapshot,
  PluginWorkspaceSnapshot,
  WorkspaceIndicator,
} from "@getpaseo/plugin";
import {
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
  useProject,
  useProjects,
  useSettings,
  useTranslation,
  useWorkspace,
  useWorkspaces,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  DEFAULT_TREE_CONFIG,
  DEFAULT_TREE_UI_STATE,
  FONT_SCALE_FACTORS,
  type SidebarViewMode,
  type TreeConfig,
  type TreeUiState,
  treeConfigSettings,
  treeUiStateSettings,
  type VirtualGroup,
} from "../shared/settings";
import {
  GroupModal,
  ProjectActionsModal,
  WorkspaceActionsModal,
} from "./ActionModals";
import { messages } from "./i18n";
import { ManageSubprojectModal } from "./ManageSubprojectModal";
import {
  buildProjectTree,
  computeSubtreeStats,
  filterProjectNodes,
  getBreadcrumb,
  getSubtreeProjectKeys,
  type GroupTreeNode,
  isActiveWorkspace,
  makeGroupKey,
  type ProjectTreeNode,
  type SubtreeStats,
} from "./tree";
import { subscribeUiCommand } from "./uiEvents";

function ProjectSnapshotBridge({
  reference,
  onSnapshot,
}: {
  reference: ProjectRef;
  onSnapshot: (key: string, snapshot: PluginProjectSnapshot | null) => void;
}) {
  const snapshot = useProject(reference);
  useEffect(() => {
    onSnapshot(reference.key, snapshot);
  }, [reference.key, snapshot, onSnapshot]);

  useEffect(() => {
    return () => {
      onSnapshot(reference.key, null);
    };
  }, [reference.key, onSnapshot]);

  return null;
}

function WorkspaceSnapshotBridge({
  reference,
  onSnapshot,
}: {
  reference: WorkspaceRef;
  onSnapshot: (key: string, snapshot: PluginWorkspaceSnapshot | null) => void;
}) {
  const snapshot = useWorkspace(reference);
  useEffect(() => {
    onSnapshot(reference.key, snapshot);
  }, [reference.key, snapshot, onSnapshot]);

  useEffect(() => {
    return () => {
      onSnapshot(reference.key, null);
    };
  }, [reference.key, onSnapshot]);

  return null;
}

const PROJECT_BADGE_PALETTE = [
  "#3b82f6", // blue
  "#10b981", // emerald
  "#8b5cf6", // violet
  "#f59e0b", // amber
  "#ec4899", // pink
  "#06b6d4", // cyan
  "#6366f1", // indigo
  "#14b8a6", // teal
];

function getProjectBadgeColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return PROJECT_BADGE_PALETTE[hash % PROJECT_BADGE_PALETTE.length];
}

const ScaleContext = createContext(1);

function useScaled() {
  const factor = useContext(ScaleContext);
  return useCallback((value: number) => Math.round(value * factor), [factor]);
}

function ProjectAvatar({ project }: { project: PluginProjectSnapshot }) {
  const s = useScaled();
  const initial = (project.displayName.trim()[0] ?? "?").toUpperCase();
  const bg = getProjectBadgeColor(project.displayName);
  const box = s(18);
  return (
    <View
      style={{
        width: box,
        height: box,
        borderRadius: 4,
        backgroundColor: bg,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: "#ffffff", fontSize: s(10), fontWeight: "700", lineHeight: s(12) }}>
        {initial}
      </Text>
    </View>
  );
}

function formatRelativeTime(iso: string | null): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  return `${months}mo`;
}

function getIndicatorColor(
  indicator: WorkspaceIndicator,
  theme: PluginSidebarViewProps["theme"],
): string {
  switch (indicator) {
    case "failed":
      return theme.colors.statusDanger;
    case "needs_input":
    case "attention":
      return theme.colors.statusWarning;
    case "running":
      return theme.colors.accent;
    case "done":
    default:
      return theme.colors.statusSuccess;
  }
}

function SubtreeStatusBadges({
  stats,
  isCollapsed,
  theme,
}: {
  stats: SubtreeStats | undefined;
  isCollapsed: boolean;
  theme: PluginSidebarViewProps["theme"];
}) {
  if (!stats || stats.total === 0) return null;

  const hasUrgent = stats.failed > 0 || stats.needsInput > 0 || stats.running > 0;
  // When expanded, only surface urgent indicators subtly; when collapsed, always summarize
  if (!isCollapsed && !hasUrgent) return null;

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {stats.failed > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: theme.colors.statusDanger,
            }}
          />
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12, fontWeight: "600" }}>
            {stats.failed}
          </Text>
        </View>
      ) : null}

      {stats.needsInput > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: theme.colors.statusWarning,
            }}
          />
          <Text style={{ color: theme.colors.statusWarning, fontSize: 12, fontWeight: "600" }}>
            {stats.needsInput}
          </Text>
        </View>
      ) : null}

      {stats.running > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: theme.colors.accent,
            }}
          />
          <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>
            {stats.running}
          </Text>
        </View>
      ) : null}

      {isCollapsed && !hasUrgent ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{stats.total}</Text>
      ) : null}
    </View>
  );
}

function WorkspaceRow({
  reference,
  view,
  depth,
  showProjectName = false,
  onOpenMenu,
}: {
  reference: WorkspaceRef;
  view: PluginSidebarViewProps;
  depth: number;
  showProjectName?: boolean;
  onOpenMenu: (workspace: PluginWorkspaceSnapshot) => void;
}) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const workspace = useWorkspace(reference);
  const isActive = view.active.workspace?.key === reference.key;

  if (!workspace) return null;

  const title = workspace.title ?? workspace.name;
  const dotColor = getIndicatorColor(workspace.indicator, view.theme);
  const relativeTime = formatRelativeTime(workspace.lastPromptAt ?? workspace.createdAt);
  const subtitle = showProjectName
    ? [workspace.projectDisplayName, workspace.indicatorLabel].filter(Boolean).join(" · ")
    : workspace.indicatorLabel;

  return (
    <View
      style={{
        minHeight: s(32),
        paddingLeft: showProjectName ? 12 : 12 + depth * 14 + 16,
        paddingRight: 4,
        paddingVertical: 3,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        borderRadius: 6,
        marginHorizontal: 4,
        backgroundColor: isActive ? view.theme.colors.surface2 : undefined,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("sidebar.a11yOpenWorkspace", { title })}
        onPress={() => view.navigation.openWorkspace(reference)}
        onLongPress={() => onOpenMenu(workspace)}
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingVertical: 2,
        }}
      >
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: dotColor,
          }}
        />
        <View style={{ flex: 1 }}>
          <Text
            numberOfLines={1}
            style={{
              color: view.theme.colors.foreground,
              fontSize: s(13),
              lineHeight: s(18),
            }}
          >
            {title}
          </Text>
          {subtitle ? (
            <Text
              numberOfLines={1}
              style={{
                color: view.theme.colors.foregroundMuted,
                fontSize: s(11),
                lineHeight: s(15),
              }}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
        {relativeTime ? (
          <Text
            style={{
              color: view.theme.colors.foregroundMuted,
              fontSize: s(11),
              lineHeight: s(15),
            }}
          >
            {relativeTime}
          </Text>
        ) : null}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("sidebar.a11yManageWorkspace", { title })}
        onPress={() => onOpenMenu(workspace)}
        style={{ padding: 4, borderRadius: 4 }}
      >
        <Icon name="Ellipsis" size={s(14)} color={view.theme.colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}

interface ProjectNodeViewProps {
  node: ProjectTreeNode;
  depth: number;
  view: PluginSidebarViewProps;
  collapsedSet: ReadonlySet<string>;
  forceExpand: boolean;
  focusedKey: string | null;
  searchQuery: string;
  onlyActive: boolean;
  statsMap: Map<string, SubtreeStats>;
  onToggleCollapse: (projectKey: string) => void;
  onOpenProjectMenu: (project: PluginProjectSnapshot) => void;
  onOpenWorkspaceMenu: (workspace: PluginWorkspaceSnapshot) => void;
}

function ProjectNodeView({
  node,
  depth,
  view,
  collapsedSet,
  forceExpand,
  focusedKey,
  searchQuery,
  onlyActive,
  statsMap,
  onToggleCollapse,
  onOpenProjectMenu,
  onOpenWorkspaceMenu,
}: ProjectNodeViewProps) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const { project, children } = node;
  const projectKey = project.ref.key;
  const isCollapsed = !forceExpand && collapsedSet.has(projectKey);
  const isFocused = focusedKey === projectKey;

  const q = searchQuery.trim().toLowerCase();
  const projectNameMatches =
    !q ||
    project.displayName.toLowerCase().includes(q) ||
    project.rootPath.toLowerCase().includes(q);

  const workspaces = useWorkspaces({
    where: (item) => {
      if (item.project.key !== projectKey || item.pinnedAt || item.background) return false;
      if (onlyActive && !isActiveWorkspace(item)) return false;
      if (q && !projectNameMatches) {
        const title = (item.title ?? item.name).toLowerCase();
        return title.includes(q);
      }
      return true;
    },
    orderBy: "name",
  });

    const hasNestedContent = children.length > 0 || workspaces.length > 0;
  const stats = statsMap.get(projectKey);

  return (
    <View>
      <View
        style={{
          minHeight: s(32),
          paddingLeft: 8 + depth * 14,
          paddingRight: 4,
          paddingVertical: 3,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          borderRadius: 6,
          marginHorizontal: 4,
          backgroundColor: isFocused ? view.theme.colors.surface2 : undefined,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isCollapsed ? t("sidebar.a11yExpandProject", { name: project.displayName }) : t("sidebar.a11yCollapseProject", { name: project.displayName })}
          onPress={() => onToggleCollapse(projectKey)}
          onLongPress={() => onOpenProjectMenu(project)}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            paddingVertical: 2,
          }}
        >
          <Icon
            name={isCollapsed ? "ChevronRight" : "ChevronDown"}
            size={s(14)}
            color={view.theme.colors.foregroundMuted}
          />
          <ProjectAvatar project={project} />
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              color: view.theme.colors.foreground,
              fontSize: s(13),
              fontWeight: depth === 0 ? "500" : "400",
              lineHeight: s(18),
            }}
          >
            {project.displayName}
          </Text>
        </Pressable>

        <SubtreeStatusBadges stats={stats} isCollapsed={isCollapsed} theme={view.theme} />

        {/* Streamlined actions: only "+" and "..." */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 1 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.a11yNewWorkspaceIn", { name: project.displayName })}
            onPress={() => view.navigation.openProject(project.ref)}
            style={{ padding: 4, borderRadius: 4 }}
          >
            <Icon name="Plus" size={14} color={view.theme.colors.foregroundMuted} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.a11yManageProject", { name: project.displayName })}
            onPress={() => onOpenProjectMenu(project)}
            style={{ padding: 4, borderRadius: 4 }}
          >
            <Icon name="Ellipsis" size={14} color={view.theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      </View>

      {!isCollapsed ? (
        <View
          style={
            depth > 0
              ? {
                  borderLeftWidth: 1,
                  borderLeftColor: view.theme.colors.border,
                  marginLeft: 14 + depth * 14,
                }
              : undefined
          }
        >
          <View style={depth > 0 ? { marginLeft: -(14 + depth * 14) } : undefined}>
            {workspaces.map((wsRef) => (
              <WorkspaceRow
                key={wsRef.key}
                reference={wsRef}
                view={view}
                depth={depth}
                onOpenMenu={onOpenWorkspaceMenu}
              />
            ))}

            {children.map((childNode) => (
              <ProjectNodeView
                key={childNode.project.ref.key}
                node={childNode}
                depth={depth + 1}
                view={view}
                collapsedSet={collapsedSet}
                forceExpand={forceExpand}
                focusedKey={focusedKey}
                searchQuery={searchQuery}
                onlyActive={onlyActive}
                statsMap={statsMap}
                onToggleCollapse={onToggleCollapse}
                onOpenProjectMenu={onOpenProjectMenu}
                onOpenWorkspaceMenu={onOpenWorkspaceMenu}
              />
            ))}

            {!hasNestedContent && !q && !onlyActive ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("sidebar.a11yNewWorkspaceIn", { name: project.displayName })}
                onPress={() => view.navigation.openProject(project.ref)}
                style={{
                  minHeight: s(28),
                  paddingLeft: 10 + depth * 14 + 16,
                  paddingRight: 10,
                  paddingVertical: 3,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <Icon name="Plus" size={s(13)} color={view.theme.colors.foregroundMuted} />
                <Text
                  style={{
                    color: view.theme.colors.foregroundMuted,
                    fontSize: s(13),
                    lineHeight: s(18),
                  }}
                >
                  {t("sidebar.newWorkspace")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function GroupNodeView({
  groupNode,
  filteredProjects,
  view,
  collapsedSet,
  forceExpand,
  focusedKey,
  searchQuery,
  onlyActive,
  statsMap,
  onToggleCollapse,
  onOpenGroupMenu,
  onOpenProjectMenu,
  onOpenWorkspaceMenu,
}: {
  groupNode: GroupTreeNode;
  filteredProjects: ProjectTreeNode[];
  view: PluginSidebarViewProps;
  collapsedSet: ReadonlySet<string>;
  forceExpand: boolean;
  focusedKey: string | null;
  searchQuery: string;
  onlyActive: boolean;
  statsMap: Map<string, SubtreeStats>;
  onToggleCollapse: (key: string) => void;
  onOpenGroupMenu: (group: VirtualGroup) => void;
  onOpenProjectMenu: (project: PluginProjectSnapshot) => void;
  onOpenWorkspaceMenu: (workspace: PluginWorkspaceSnapshot) => void;
}) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const isCollapsed = !forceExpand && collapsedSet.has(groupNode.key);
  const isFocused = focusedKey === groupNode.key;
  const stats = statsMap.get(groupNode.key);

  return (
    <View style={{ paddingBottom: 2 }}>
      <View
        style={{
          minHeight: s(32),
          paddingLeft: 8,
          paddingRight: 4,
          paddingVertical: 3,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          borderRadius: 6,
          marginHorizontal: 4,
          backgroundColor: isFocused ? view.theme.colors.surface2 : undefined,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isCollapsed ? t("sidebar.a11yExpandGroup", { name: groupNode.group.name }) : t("sidebar.a11yCollapseGroup", { name: groupNode.group.name })}
          onPress={() => onToggleCollapse(groupNode.key)}
          onLongPress={() => onOpenGroupMenu(groupNode.group)}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            paddingVertical: 2,
          }}
        >
          <Icon
            name={isCollapsed ? "ChevronRight" : "ChevronDown"}
            size={s(14)}
            color={view.theme.colors.foregroundMuted}
          />
          <Icon name="Layers" size={s(14)} color={view.theme.colors.foregroundMuted} />
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              color: view.theme.colors.foregroundMuted,
              fontSize: s(12),
              fontWeight: "700",
              lineHeight: s(16),
            }}
          >
            {groupNode.group.name}
          </Text>
        </Pressable>

        <SubtreeStatusBadges stats={stats} isCollapsed={isCollapsed} theme={view.theme} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.a11yManageGroup", { name: groupNode.group.name })}
          onPress={() => onOpenGroupMenu(groupNode.group)}
          style={{ padding: 4, borderRadius: 4 }}
        >
          <Icon name="Ellipsis" size={14} color={view.theme.colors.foregroundMuted} />
        </Pressable>
      </View>

      {!isCollapsed ? (
        <View style={{ paddingLeft: 6 }}>
          {filteredProjects.length === 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.a11yAddProjectsToGroup", { name: groupNode.group.name })}
              onPress={() => onOpenGroupMenu(groupNode.group)}
              style={{
                minHeight: 28,
                paddingLeft: 20,
                paddingVertical: 3,
              }}
            >
              <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 13 }}>
                {t("sidebar.emptyGroupHint")}
              </Text>
            </Pressable>
          ) : (
            filteredProjects.map((projNode) => (
              <ProjectNodeView
                key={projNode.project.ref.key}
                node={projNode}
                depth={0}
                view={view}
                collapsedSet={collapsedSet}
                forceExpand={forceExpand}
                focusedKey={focusedKey}
                searchQuery={searchQuery}
                onlyActive={onlyActive}
                statsMap={statsMap}
                onToggleCollapse={onToggleCollapse}
                onOpenProjectMenu={onOpenProjectMenu}
                onOpenWorkspaceMenu={onOpenWorkspaceMenu}
              />
            ))
          )}
        </View>
      ) : null}
    </View>
  );
}

function FlatProjectSection({
  project,
  view,
  searchQuery,
  onlyActive,
  onOpenProjectMenu,
  onOpenWorkspaceMenu,
}: {
  project: PluginProjectSnapshot;
  view: PluginSidebarViewProps;
  searchQuery: string;
  onlyActive: boolean;
  onOpenProjectMenu: (project: PluginProjectSnapshot) => void;
  onOpenWorkspaceMenu: (workspace: PluginWorkspaceSnapshot) => void;
}) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const q = searchQuery.trim().toLowerCase();
  const projectMatches =
    !q ||
    project.displayName.toLowerCase().includes(q) ||
    project.rootPath.toLowerCase().includes(q);

  const workspaces = useWorkspaces({
    where: (item) => {
      if (item.project.key !== project.ref.key || item.pinnedAt || item.background) return false;
      if (onlyActive && !isActiveWorkspace(item)) return false;
      if (q && !projectMatches) {
        return (item.title ?? item.name).toLowerCase().includes(q);
      }
      return true;
    },
    orderBy: "name",
  });

  if (onlyActive && workspaces.length === 0) return null;
  if (q && !projectMatches && workspaces.length === 0) return null;

  
  return (
    <View style={{ paddingBottom: 4 }}>
      <View
        style={{
          minHeight: s(32),
          paddingLeft: 10,
          paddingRight: 4,
          paddingVertical: 3,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <ProjectAvatar project={project} />
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            color: view.theme.colors.foreground,
            fontSize: s(13),
            fontWeight: "500",
            lineHeight: s(18),
          }}
        >
          {project.displayName}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 1 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.a11yNewWorkspaceIn", { name: project.displayName })}
            onPress={() => view.navigation.openProject(project.ref)}
            style={{ padding: 4, borderRadius: 4 }}
          >
            <Icon name="Plus" size={14} color={view.theme.colors.foregroundMuted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.a11yManageProject", { name: project.displayName })}
            onPress={() => onOpenProjectMenu(project)}
            style={{ padding: 4, borderRadius: 4 }}
          >
            <Icon name="Ellipsis" size={14} color={view.theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      </View>

      {workspaces.map((wsRef) => (
        <WorkspaceRow
          key={wsRef.key}
          reference={wsRef}
          view={view}
          depth={0}
          onOpenMenu={onOpenWorkspaceMenu}
        />
      ))}

      {workspaces.length === 0 && !q && !onlyActive ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.a11yNewWorkspaceIn", { name: project.displayName })}
          onPress={() => view.navigation.openProject(project.ref)}
          style={{
            minHeight: 28,
            paddingLeft: 28,
            paddingRight: 10,
            paddingVertical: 3,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
          }}
        >
          <Icon name="Plus" size={14} color={view.theme.colors.foregroundMuted} />
          <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
            {t("sidebar.newWorkspace")}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function ViewModeSwitcher({
  mode,
  onSelect,
  theme,
}: {
  mode: SidebarViewMode;
  onSelect: (mode: SidebarViewMode) => void;
  theme: PluginSidebarViewProps["theme"];
}) {
  const { t } = useTranslation(messages);
  const options: ReadonlyArray<{
    mode: SidebarViewMode;
    icon: string;
    label: string;
  }> = [
    { mode: "tree", icon: "FolderTree", label: t("sidebar.viewTreeLabel") },
    { mode: "flat", icon: "List", label: t("sidebar.viewFlatLabel") },
    { mode: "recent", icon: "Clock", label: t("sidebar.viewRecentLabel") },
  ];
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: theme.colors.surface1,
        borderRadius: 6,
        padding: 2,
        gap: 2,
        borderWidth: 1,
        borderColor: theme.colors.border,
      }}
    >
      {options.map((opt) => {
        const active = mode === opt.mode;
        return (
          <Pressable
            key={opt.mode}
            accessibilityRole="button"
            accessibilityLabel={opt.label}
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(opt.mode)}
            style={{
              paddingHorizontal: 5,
              paddingVertical: 3,
              borderRadius: 4,
              backgroundColor: active ? theme.colors.surface2 : undefined,
            }}
          >
            <Icon
              name={opt.icon}
              size={14}
              color={active ? theme.colors.accent : theme.colors.foregroundMuted}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

export function ProjectTreeSidebar(view: PluginSidebarViewProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const projectRefs = useProjects({ orderBy: "displayName" });
  const allWorkspaceRefs = useWorkspaces({ where: (item) => !item.background });
  const pinnedWorkspaces = useWorkspaces({
    where: (item) => Boolean(item.pinnedAt) && !item.background,
    orderBy: "name",
  });
  const recentWorkspaces = useWorkspaces({
    where: (item) => !item.background,
    orderBy: ["lastPromptAt", "desc"],
  });

  const configSettings = useSettings(treeConfigSettings);
  const uiSettings = useSettings(treeUiStateSettings);

  const config: TreeConfig =
    configSettings.status === "ready" ? configSettings.values : DEFAULT_TREE_CONFIG;
  const uiState: TreeUiState =
    uiSettings.status === "ready" ? uiSettings.values : DEFAULT_TREE_UI_STATE;
  const viewMode: SidebarViewMode = uiState.viewMode;
  const onlyActive = uiState.onlyActiveFilter;
  const scaleFactor = FONT_SCALE_FACTORS[uiState.fontScale] ?? 1;

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Live project snapshots
  const projectMapRef = useRef<Map<string, PluginProjectSnapshot>>(new Map());
  const [projectSnapshots, setProjectSnapshots] = useState<PluginProjectSnapshot[]>([]);

  const handleProjectSnapshot = useCallback(
    (key: string, snapshot: PluginProjectSnapshot | null) => {
      const map = projectMapRef.current;
      const prev = map.get(key);
      if (snapshot === null) {
        if (!map.has(key)) return;
        map.delete(key);
      } else {
        if (prev === snapshot) return;
        map.set(key, snapshot);
      }
      setProjectSnapshots(Array.from(map.values()));
    },
    [],
  );

  // Live workspace snapshots (used for subtree status aggregation and filtering)
  const workspaceMapRef = useRef<Map<string, PluginWorkspaceSnapshot>>(new Map());
  const [workspaceSnapshots, setWorkspaceSnapshots] = useState<PluginWorkspaceSnapshot[]>([]);

  const handleWorkspaceSnapshot = useCallback(
    (key: string, snapshot: PluginWorkspaceSnapshot | null) => {
      const map = workspaceMapRef.current;
      const prev = map.get(key);
      if (snapshot === null) {
        if (!map.has(key)) return;
        map.delete(key);
      } else {
        if (prev === snapshot) return;
        map.set(key, snapshot);
      }
      setWorkspaceSnapshots(Array.from(map.values()));
    },
    [],
  );

  const workspacesByProjectKey = useMemo(() => {
    const map = new Map<string, PluginWorkspaceSnapshot[]>();
    for (const ws of workspaceSnapshots) {
      const key = ws.project.key;
      const list = map.get(key);
      if (list) {
        list.push(ws);
      } else {
        map.set(key, [ws]);
      }
    }
    return map;
  }, [workspaceSnapshots]);

  const tree = useMemo(
    () => buildProjectTree(projectSnapshots, config),
    [projectSnapshots, config],
  );

  const statsMap = useMemo(
    () => computeSubtreeStats(tree, workspaceSnapshots),
    [tree, workspaceSnapshots],
  );

  const focusedProjectNode = uiState.focusedProjectKey
    ? tree.nodeByKey.get(uiState.focusedProjectKey) ?? null
    : null;
  const focusedGroupNode = uiState.focusedProjectKey
    ? tree.groupByKey.get(uiState.focusedProjectKey) ?? null
    : null;
  const activeFocusKey = focusedProjectNode
    ? focusedProjectNode.project.ref.key
    : focusedGroupNode
      ? focusedGroupNode.key
      : null;

  const breadcrumb = useMemo(
    () => (activeFocusKey ? getBreadcrumb(tree, activeFocusKey) : []),
    [activeFocusKey, tree],
  );

  const focusedSubtreeKeys = useMemo(
    () => (activeFocusKey ? getSubtreeProjectKeys(tree, activeFocusKey) : null),
    [activeFocusKey, tree],
  );

  const q = searchQuery.trim().toLowerCase();
  const forceExpand = Boolean(q || onlyActive);

  const visiblePinnedWorkspaces = useWorkspaces({
    where: (item) => {
      if (!item.pinnedAt || item.background) return false;
      if (viewMode === "tree" && focusedSubtreeKeys && !focusedSubtreeKeys.has(item.project.key)) {
        return false;
      }
      if (onlyActive && !isActiveWorkspace(item)) return false;
      if (q) {
        const title = (item.title ?? item.name).toLowerCase();
        const proj = item.projectDisplayName.toLowerCase();
        return title.includes(q) || proj.includes(q);
      }
      return true;
    },
    orderBy: "name",
  });

  const filteredRecentWorkspaces = useWorkspaces({
    where: (item) => {
      if (item.background) return false;
      if (onlyActive && !isActiveWorkspace(item)) return false;
      if (q) {
        const title = (item.title ?? item.name).toLowerCase();
        const proj = item.projectDisplayName.toLowerCase();
        return title.includes(q) || proj.includes(q);
      }
      return true;
    },
    orderBy: ["lastPromptAt", "desc"],
  });

  const collapsedSet = useMemo(
    () => new Set(uiState.collapsedProjectKeys),
    [uiState.collapsedProjectKeys],
  );

  const saveUiState = useCallback(
    async (updater: (current: TreeUiState) => TreeUiState) => {
      if (uiSettings.status !== "ready") return;
      const next = updater(uiSettings.values);
      await uiSettings.save(next, uiSettings.revision);
    },
    [uiSettings],
  );

  const saveConfig = useCallback(
    async (updater: (current: TreeConfig) => TreeConfig) => {
      if (configSettings.status !== "ready") {
        toast.error(t("sidebar.toastConfigNotReady"));
        return;
      }
      const next = updater(configSettings.values);
      const ok = await configSettings.save(next, configSettings.revision);
      if (!ok) {
        toast.error(t("sidebar.toastSaveConfigFailed"));
      }
    },
    [configSettings, toast],
  );

  // Modal state
  const [menuProject, setMenuProject] = useState<PluginProjectSnapshot | null>(null);
  const [menuWorkspace, setMenuWorkspace] = useState<PluginWorkspaceSnapshot | null>(null);
  const [addModalParent, setAddModalParent] = useState<PluginProjectSnapshot | null>(null);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<VirtualGroup | null>(null);

  const handleToggleCollapse = useCallback(
    (key: string) => {
      void saveUiState((curr) => {
        const set = new Set(curr.collapsedProjectKeys);
        if (set.has(key)) {
          set.delete(key);
        } else {
          set.add(key);
        }
        return { ...curr, collapsedProjectKeys: Array.from(set) };
      });
    },
    [saveUiState],
  );

  const handleFocusKey = useCallback(
    (key: string | null) => {
      void saveUiState((curr) => {
        const nextCollapsed = key
          ? curr.collapsedProjectKeys.filter((k) => k !== key)
          : curr.collapsedProjectKeys;
        return {
          ...curr,
          viewMode: key ? "tree" : curr.viewMode,
          collapsedProjectKeys: nextCollapsed,
          focusedProjectKey: key,
        };
      });
    },
    [saveUiState],
  );

  const handleSelectViewMode = useCallback(
    (nextMode: SidebarViewMode) => {
      if (nextMode === viewMode) return;
      void saveUiState((curr) => ({
        ...curr,
        viewMode: nextMode,
      }));
    },
    [saveUiState, viewMode],
  );

  const handleToggleOnlyActive = useCallback(() => {
    void saveUiState((curr) => ({
      ...curr,
      onlyActiveFilter: !curr.onlyActiveFilter,
    }));
  }, [saveUiState]);

  // Listen to Command Center (Ctrl+K) UI events
  useEffect(() => {
    return subscribeUiCommand((cmd) => {
      switch (cmd.type) {
        case "set-view-mode":
          handleSelectViewMode(cmd.mode);
          break;
        case "focus-key":
          handleFocusKey(cmd.key);
          break;
        case "toggle-only-active":
          handleToggleOnlyActive();
          break;
        case "open-create-group":
          setEditingGroup(null);
          setGroupModalOpen(true);
          break;
      }
    });
  }, [handleFocusKey, handleSelectViewMode, handleToggleOnlyActive]);

  const handleAttachProjectId = useCallback(
    async (childProjectId: string, parentProjectId: string) => {
      await saveConfig((curr) => {
        const nextGroupMap = { ...curr.groupByProjectId };
        // Subprojects follow their parent's location rather than top-level group assignment
        delete nextGroupMap[childProjectId];
        return {
          ...curr,
          parentByProjectId: {
            ...curr.parentByProjectId,
            [childProjectId]: parentProjectId,
          },
          groupByProjectId: nextGroupMap,
        };
      });
    },
    [saveConfig],
  );

  const handleDetachToRoot = useCallback(
    (project: PluginProjectSnapshot) => {
      void saveConfig((curr) => {
        const nextMap = { ...curr.parentByProjectId };
        if (curr.autoNestByPath) {
          nextMap[project.ref.id] = null;
        } else {
          delete nextMap[project.ref.id];
        }
        return { ...curr, parentByProjectId: nextMap };
      });
      toast.show(t("sidebar.toastDetachedToRoot", { name: project.displayName }), { variant: "info" });
    },
    [saveConfig, toast],
  );

  const handleAssignGroup = useCallback(
    (projectId: string, groupId: string | null) => {
      void saveConfig((curr) => {
        const nextMap = { ...curr.groupByProjectId };
        if (groupId === null) {
          delete nextMap[projectId];
        } else {
          nextMap[projectId] = groupId;
        }
        return { ...curr, groupByProjectId: nextMap };
      });
    },
    [saveConfig],
  );

  const handleCreateGroup = useCallback(
    async (name: string) => {
      const id = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      await saveConfig((curr) => ({
        ...curr,
        groups: [...curr.groups, { id, name }],
      }));
      toast.show(t("sidebar.toastGroupCreated", { name }), { variant: "success" });
    },
    [saveConfig, toast],
  );

  const handleRenameGroup = useCallback(
    async (groupId: string, name: string) => {
      await saveConfig((curr) => ({
        ...curr,
        groups: curr.groups.map((g) => (g.id === groupId ? { ...g, name } : g)),
      }));
      setEditingGroup((prev) => (prev && prev.id === groupId ? { ...prev, name } : prev));
      toast.show(t("sidebar.toastGroupRenamed"), { variant: "success" });
    },
    [saveConfig, toast],
  );

  const handleDeleteGroup = useCallback(
    async (groupId: string) => {
      await saveConfig((curr) => {
        const nextGroupMap: Record<string, string> = {};
        for (const [projId, gId] of Object.entries(curr.groupByProjectId)) {
          if (gId !== groupId) nextGroupMap[projId] = gId;
        }
        return {
          ...curr,
          groups: curr.groups.filter((g) => g.id !== groupId),
          groupByProjectId: nextGroupMap,
        };
      });
      if (activeFocusKey === makeGroupKey(groupId)) {
        handleFocusKey(null);
      }
      toast.show(t("sidebar.toastGroupDeleted"), { variant: "info" });
    },
    [activeFocusKey, handleFocusKey, saveConfig, toast],
  );

  const handleToggleProjectInGroup = useCallback(
    async (projectId: string, groupId: string, assigned: boolean) => {
      await saveConfig((curr) => {
        const nextMap = { ...curr.groupByProjectId };
        if (assigned) {
          nextMap[projectId] = groupId;
        } else if (nextMap[projectId] === groupId) {
          delete nextMap[projectId];
        }
        return { ...curr, groupByProjectId: nextMap };
      });
    },
    [saveConfig],
  );

  const sortedFlatProjects = useMemo(
    () => [...projectSnapshots].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [projectSnapshots],
  );

  const topLevelProjects = useMemo(
    () => tree.roots.map((n) => n.project),
    [tree.roots],
  );

  const filteredGroups = useMemo(() => {
    return tree.groups
      .map((gNode) => {
        const groupNameMatches = !q || gNode.group.name.toLowerCase().includes(q);
        const filteredProjects = filterProjectNodes(
          gNode.projects,
          groupNameMatches && q ? "" : searchQuery,
          onlyActive,
          workspacesByProjectKey,
        );
        return { gNode, filteredProjects, groupNameMatches };
      })
      .filter(({ filteredProjects, groupNameMatches }) => {
        if (onlyActive) return filteredProjects.length > 0;
        if (q) return groupNameMatches || filteredProjects.length > 0;
        return true;
      });
  }, [onlyActive, q, searchQuery, tree.groups, workspacesByProjectKey]);

  const filteredUngroupedRoots = useMemo(
    () => filterProjectNodes(tree.ungroupedRoots, searchQuery, onlyActive, workspacesByProjectKey),
    [onlyActive, searchQuery, tree.ungroupedRoots, workspacesByProjectKey],
  );

  const filteredFocusedProject = useMemo(() => {
    if (!focusedProjectNode) return [];
    return filterProjectNodes([focusedProjectNode], searchQuery, onlyActive, workspacesByProjectKey);
  }, [focusedProjectNode, onlyActive, searchQuery, workspacesByProjectKey]);

  const filteredFocusedGroupProjects = useMemo(() => {
    if (!focusedGroupNode) return [];
    return filterProjectNodes(
      focusedGroupNode.projects,
      searchQuery,
      onlyActive,
      workspacesByProjectKey,
    );
  }, [focusedGroupNode, onlyActive, searchQuery, workspacesByProjectKey]);

  const effectivePinned =
    q || onlyActive || (viewMode === "tree" && focusedSubtreeKeys)
      ? visiblePinnedWorkspaces
      : pinnedWorkspaces;

  const effectiveRecent = q || onlyActive ? filteredRecentWorkspaces : recentWorkspaces;

  const headerTitle =
    viewMode === "tree" ? t("sidebar.titleTree") : viewMode === "flat" ? t("sidebar.titleFlat") : t("sidebar.titleRecent");

  const showSearchBar = searchOpen || Boolean(searchQuery);

  return (
    <ScaleContext.Provider value={scaleFactor}>
      <View style={{ flex: 1 }}>
      {/* Invisible bridges for reactive project & workspace snapshots */}
      {projectRefs.map((ref) => (
        <ProjectSnapshotBridge
          key={ref.key}
          reference={ref}
          onSnapshot={handleProjectSnapshot}
        />
      ))}
      {allWorkspaceRefs.map((ref) => (
        <WorkspaceSnapshotBridge
          key={ref.key}
          reference={ref}
          onSnapshot={handleWorkspaceSnapshot}
        />
      ))}

      {/* Top toolbar */}
      <View
        style={{
          paddingHorizontal: 10,
          paddingTop: 8,
          paddingBottom: 6,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 4,
          borderBottomWidth: 1,
          borderBottomColor: view.theme.colors.border,
        }}
      >
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={{
            color: view.theme.colors.foregroundMuted,
            fontSize: 12,
            fontWeight: "600",
          }}
        >
          {headerTitle}
        </Text>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.a11ySearch")}
            accessibilityState={{ selected: showSearchBar }}
            onPress={() => {
              if (showSearchBar) {
                setSearchQuery("");
                setSearchOpen(false);
              } else {
                setSearchOpen(true);
              }
            }}
            style={{
              padding: 4,
              borderRadius: 4,
              backgroundColor: showSearchBar ? view.theme.colors.surface2 : undefined,
            }}
          >
            <Icon
              name="Search"
              size={14}
              color={showSearchBar ? view.theme.colors.accent : view.theme.colors.foregroundMuted}
            />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={onlyActive ? t("sidebar.a11yOnlyActiveOn") : t("sidebar.a11yOnlyActiveOff")}
            accessibilityState={{ selected: onlyActive }}
            onPress={handleToggleOnlyActive}
            style={{
              padding: 4,
              borderRadius: 4,
              backgroundColor: onlyActive ? view.theme.colors.surface2 : undefined,
            }}
          >
            <Icon
              name="Zap"
              size={14}
              color={onlyActive ? view.theme.colors.statusWarning : view.theme.colors.foregroundMuted}
            />
          </Pressable>

          {viewMode === "tree" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.a11yCreateGroup")}
              onPress={() => {
                setEditingGroup(null);
                setGroupModalOpen(true);
              }}
              style={{ padding: 4, borderRadius: 4 }}
            >
              <Icon name="Layers" size={14} color={view.theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}

          <ViewModeSwitcher
            mode={viewMode}
            onSelect={handleSelectViewMode}
            theme={view.theme}
          />
        </View>
      </View>

      {/* Quick search bar */}
      {showSearchBar ? (
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 6,
            borderBottomWidth: 1,
            borderBottomColor: view.theme.colors.border,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t("sidebar.searchPlaceholder")}
            placeholderTextColor={view.theme.colors.foregroundMuted}
            style={{
              flex: 1,
              backgroundColor: view.theme.colors.surface1,
              borderWidth: 1,
              borderColor: view.theme.colors.border,
              borderRadius: 6,
              paddingHorizontal: 8,
              paddingVertical: 4,
              color: view.theme.colors.foreground,
              fontSize: 12,
            }}
          />
          {searchQuery ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.a11yClearSearch")}
              onPress={() => setSearchQuery("")}
              style={{ padding: 4 }}
            >
              <Icon name="X" size={14} color={view.theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Active filter hint */}
      {onlyActive ? (
        <View
          style={{
            paddingHorizontal: 10,
            paddingVertical: 4,
            backgroundColor: view.theme.colors.surface1,
            borderBottomWidth: 1,
            borderBottomColor: view.theme.colors.border,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Text style={{ color: view.theme.colors.statusWarning, fontSize: 12, fontWeight: "600" }}>
            {t("sidebar.onlyActiveBanner")}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.a11yClearOnlyActive")}
            onPress={handleToggleOnlyActive}
          >
            <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 13 }}>{t("sidebar.clear")}</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Focus breadcrumb (only in tree mode when focused) */}
      {viewMode === "tree" && activeFocusKey ? (
        <View
          style={{
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderBottomWidth: 1,
            borderBottomColor: view.theme.colors.border,
            backgroundColor: view.theme.colors.surface1,
            gap: 4,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.a11yBackToAll")}
              onPress={() => handleFocusKey(null)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingVertical: 2,
              }}
            >
              <Icon name="ArrowLeft" size={14} color={view.theme.colors.accent} />
              <Text style={{ color: view.theme.colors.accent, fontSize: 12, fontWeight: "600" }}>
                {t("sidebar.allProjects")}
              </Text>
            </Pressable>

            <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 13 }}>
              {t("sidebar.focusMode")}
            </Text>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
            {breadcrumb.map((item, idx) => {
              const isLast = idx === breadcrumb.length - 1;
              return (
                <View
                  key={item.key}
                  style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
                >
                  {idx > 0 ? (
                    <Icon
                      name="ChevronRight"
                      size={13}
                      color={view.theme.colors.foregroundMuted}
                    />
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("sidebar.a11yFocusItem", { name: item.label })}
                    disabled={isLast}
                    onPress={() => handleFocusKey(item.key)}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        color: isLast
                          ? view.theme.colors.foreground
                          : view.theme.colors.foregroundMuted,
                        fontSize: 12,
                        fontWeight: isLast ? "600" : "400",
                      }}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16 }}>
        {viewMode === "recent" ? (
          effectiveRecent.length === 0 ? (
            <View style={{ paddingHorizontal: 12, paddingVertical: 16 }}>
              <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 13 }}>
                {onlyActive || q ? t("sidebar.emptyNoMatchWorkspaces") : t("sidebar.emptyRecent")}
              </Text>
            </View>
          ) : (
            <View style={{ gap: 2, paddingTop: 6 }}>
              {effectiveRecent.map((wsRef) => (
                <WorkspaceRow
                  key={wsRef.key}
                  reference={wsRef}
                  view={view}
                  depth={0}
                  showProjectName
                  onOpenMenu={setMenuWorkspace}
                />
              ))}
            </View>
          )
        ) : (
          <>
            {effectivePinned.length > 0 ? (
              <View style={{ paddingBottom: 6 }}>
                <Text
                  accessibilityRole="header"
                  style={{
                    color: view.theme.colors.foregroundMuted,
                    fontSize: 12,
                    paddingHorizontal: 12,
                    paddingTop: 6,
                    paddingBottom: 4,
                  }}
                >
                  {t("sidebar.pinned")}
                </Text>
                {effectivePinned.map((wsRef) => (
                  <WorkspaceRow
                    key={wsRef.key}
                    reference={wsRef}
                    view={view}
                    depth={0}
                    onOpenMenu={setMenuWorkspace}
                  />
                ))}
              </View>
            ) : null}

            {viewMode === "flat" ? (
              sortedFlatProjects.length === 0 ? (
                <View style={{ paddingHorizontal: 12, paddingVertical: 16 }}>
                  <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 13 }}>
                    {t("sidebar.emptyProjects")}
                  </Text>
                </View>
              ) : (
                <View style={{ gap: 2, paddingTop: 4 }}>
                  {sortedFlatProjects.map((project) => (
                    <FlatProjectSection
                      key={project.ref.key}
                      project={project}
                      view={view}
                      searchQuery={searchQuery}
                      onlyActive={onlyActive}
                      onOpenProjectMenu={setMenuProject}
                      onOpenWorkspaceMenu={setMenuWorkspace}
                    />
                  ))}
                </View>
              )
            ) : focusedProjectNode ? (
              <View style={{ gap: 2, paddingTop: 4 }}>
                {filteredFocusedProject.length === 0 ? (
                  <View style={{ paddingHorizontal: 12, paddingVertical: 16 }}>
                    <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 13 }}>
                      {t("sidebar.emptyFocusedSubtree")}
                    </Text>
                  </View>
                ) : (
                  filteredFocusedProject.map((node) => (
                    <ProjectNodeView
                      key={node.project.ref.key}
                      node={node}
                      depth={0}
                      view={view}
                      collapsedSet={collapsedSet}
                      forceExpand={forceExpand}
                      focusedKey={activeFocusKey}
                      searchQuery={searchQuery}
                      onlyActive={onlyActive}
                      statsMap={statsMap}
                      onToggleCollapse={handleToggleCollapse}
                      onOpenProjectMenu={setMenuProject}
                      onOpenWorkspaceMenu={setMenuWorkspace}
                    />
                  ))
                )}
              </View>
            ) : focusedGroupNode ? (
              <View style={{ gap: 2, paddingTop: 4 }}>
                {filteredFocusedGroupProjects.length === 0 ? (
                  <View style={{ paddingHorizontal: 12, paddingVertical: 16 }}>
                    <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 13 }}>
                      {t("sidebar.emptyFocusedGroup")}
                    </Text>
                  </View>
                ) : (
                  filteredFocusedGroupProjects.map((node) => (
                    <ProjectNodeView
                      key={node.project.ref.key}
                      node={node}
                      depth={0}
                      view={view}
                      collapsedSet={collapsedSet}
                      forceExpand={forceExpand}
                      focusedKey={activeFocusKey}
                      searchQuery={searchQuery}
                      onlyActive={onlyActive}
                      statsMap={statsMap}
                      onToggleCollapse={handleToggleCollapse}
                      onOpenProjectMenu={setMenuProject}
                      onOpenWorkspaceMenu={setMenuWorkspace}
                    />
                  ))
                )}
              </View>
            ) : filteredGroups.length === 0 && filteredUngroupedRoots.length === 0 ? (
              <View style={{ paddingHorizontal: 12, paddingVertical: 16 }}>
                <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 13 }}>
                  {onlyActive || q
                    ? t("sidebar.emptyNoMatch")
                    : t("sidebar.emptyProjects")}
                </Text>
              </View>
            ) : (
              <View style={{ gap: 2, paddingTop: 4 }}>
                {filteredGroups.map(({ gNode, filteredProjects }) => (
                  <GroupNodeView
                    key={gNode.key}
                    groupNode={gNode}
                    filteredProjects={filteredProjects}
                    view={view}
                    collapsedSet={collapsedSet}
                    forceExpand={forceExpand}
                    focusedKey={activeFocusKey}
                    searchQuery={searchQuery}
                    onlyActive={onlyActive}
                    statsMap={statsMap}
                    onToggleCollapse={handleToggleCollapse}
                    onOpenGroupMenu={(group) => {
                      setEditingGroup(group);
                      setGroupModalOpen(true);
                    }}
                    onOpenProjectMenu={setMenuProject}
                    onOpenWorkspaceMenu={setMenuWorkspace}
                  />
                ))}

                {filteredUngroupedRoots.map((rootNode) => (
                  <ProjectNodeView
                    key={rootNode.project.ref.key}
                    node={rootNode}
                    depth={0}
                    view={view}
                    collapsedSet={collapsedSet}
                    forceExpand={forceExpand}
                    focusedKey={activeFocusKey}
                    searchQuery={searchQuery}
                    onlyActive={onlyActive}
                    statsMap={statsMap}
                    onToggleCollapse={handleToggleCollapse}
                    onOpenProjectMenu={setMenuProject}
                    onOpenWorkspaceMenu={setMenuWorkspace}
                  />
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>

      {/* Modals */}
      <ProjectActionsModal
        project={menuProject}
        isChild={Boolean(menuProject && tree.parentKeyByKey.get(menuProject.ref.key))}
        isFocused={Boolean(menuProject && activeFocusKey === menuProject.ref.key)}
        currentGroupId={menuProject ? config.groupByProjectId[menuProject.ref.id] ?? null : null}
        groups={config.groups}
        theme={view.theme}
        onClose={() => setMenuProject(null)}
        onNewWorkspace={(proj) => view.navigation.openProject(proj.ref)}
        onToggleFocus={(proj) =>
          handleFocusKey(activeFocusKey === proj.ref.key ? null : proj.ref.key)
        }
        onOpenAddSubproject={(proj) => setAddModalParent(proj)}
        onDetachToRoot={handleDetachToRoot}
        onAssignGroup={handleAssignGroup}
      />

      <WorkspaceActionsModal
        workspace={menuWorkspace}
        theme={view.theme}
        onClose={() => setMenuWorkspace(null)}
      />

      <ManageSubprojectModal
        open={Boolean(addModalParent)}
        onOpenChange={(open) => {
          if (!open) setAddModalParent(null);
        }}
        parentProject={addModalParent}
        allProjects={projectSnapshots}
        parentKeyByKey={tree.parentKeyByKey}
        autoScanSubdirs={config.autoScanSubdirs}
        theme={view.theme}
        onAttachProjectId={handleAttachProjectId}
      />

      <GroupModal
        open={groupModalOpen}
        group={editingGroup}
        isFocused={Boolean(editingGroup && activeFocusKey === makeGroupKey(editingGroup.id))}
        topLevelProjects={topLevelProjects}
        groupByProjectId={config.groupByProjectId}
        theme={view.theme}
        onClose={() => {
          setGroupModalOpen(false);
          setEditingGroup(null);
        }}
        onCreateGroup={handleCreateGroup}
        onRenameGroup={handleRenameGroup}
        onDeleteGroup={handleDeleteGroup}
        onToggleFocusGroup={(groupId) => {
          const key = makeGroupKey(groupId);
          handleFocusKey(activeFocusKey === key ? null : key);
        }}
        onToggleProjectInGroup={handleToggleProjectInGroup}
      />
      </View>
    </ScaleContext.Provider>
  );
}
