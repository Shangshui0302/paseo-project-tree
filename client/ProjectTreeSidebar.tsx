import type {
  PluginProjectSnapshot,
  PluginWorkspaceSnapshot,
  WorkspaceIndicator,
} from "@getpaseo/plugin";
import {
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
  usePaseo,
  useProject,
  useProjects,
  useRpc,
  useSettings,
  useTranslation,
  useWorkspace,
  useWorkspaces,
} from "@getpaseo/plugin/client";
import { copyText, Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Pressable, Text, View } from "react-native";
import { deleteProjectRpc, openInFileManagerRpc, renameProjectRpc } from "../shared/rpc";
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
import { GroupModal, RenameModal } from "./ActionModals";
import { type ContextMenuEntry, FloatingContextMenu } from "./ContextMenu";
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
  resolveWorkspaceEffectiveProjectKey,
  type SubtreeStats,
  wouldCreateCycle,
} from "./tree";
import { subscribeUiCommand } from "./uiEvents";
import {
  type DragPayload,
  getPressAnchorPoint,
  getWebContextMenuProps,
  getWebDragProps,
  getWebDropProps,
  type MenuAnchorPoint,
} from "./web";

const ScaleContext = createContext(1);

function useScaled() {
  const factor = useContext(ScaleContext);
  return useCallback((value: number) => Math.round(value * factor), [factor]);
}

interface DragContextValue {
  dragging: DragPayload | null;
  dropTargetId: string | null;
  startDrag: (payload: DragPayload) => void;
  endDrag: () => void;
  setHoverTarget: (id: string | null) => void;
  canDropOnProject: (project: PluginProjectSnapshot) => boolean;
  canDropOnGroup: (groupId: string) => boolean;
  dropOnProject: (project: PluginProjectSnapshot, payload: DragPayload | null) => void;
  dropOnGroup: (group: VirtualGroup, payload: DragPayload | null) => void;
}

const DragContext = createContext<DragContextValue | null>(null);

const PROJECT_BADGE_PALETTE = [
  "#3b82f6",
  "#10b981",
  "#8b5cf6",
  "#f59e0b",
  "#ec4899",
  "#06b6d4",
  "#6366f1",
  "#14b8a6",
];

function getProjectBadgeColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return PROJECT_BADGE_PALETTE[hash % PROJECT_BADGE_PALETTE.length];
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
  const s = useScaled();
  if (!stats || stats.total === 0) return null;

  const hasUrgent = stats.failed > 0 || stats.needsInput > 0 || stats.running > 0;
  if (!isCollapsed && !hasUrgent) return null;

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {stats.failed > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: theme.colors.statusDanger,
            }}
          />
          <Text style={{ color: theme.colors.statusDanger, fontSize: s(11), fontWeight: "600" }}>
            {stats.failed}
          </Text>
        </View>
      ) : null}

      {stats.needsInput > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: theme.colors.statusWarning,
            }}
          />
          <Text style={{ color: theme.colors.statusWarning, fontSize: s(11), fontWeight: "600" }}>
            {stats.needsInput}
          </Text>
        </View>
      ) : null}

      {stats.running > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: theme.colors.accent,
            }}
          />
          <Text style={{ color: theme.colors.accent, fontSize: s(11), fontWeight: "600" }}>
            {stats.running}
          </Text>
        </View>
      ) : null}

      {isCollapsed && !hasUrgent ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: s(11) }}>{stats.total}</Text>
      ) : null}
    </View>
  );
}

function WorkspaceRow({
  reference,
  view,
  depth,
  showProjectName = false,
  getContainer,
  onOpenMenu,
}: {
  reference: WorkspaceRef;
  view: PluginSidebarViewProps;
  depth: number;
  showProjectName?: boolean;
  getContainer: () => unknown;
  onOpenMenu: (workspace: PluginWorkspaceSnapshot, anchor: MenuAnchorPoint) => void;
}) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const drag = useContext(DragContext);
  const workspace = useWorkspace(reference);
  const isActive = view.active.workspace?.key === reference.key;

  if (!workspace) return null;

  const title = workspace.title ?? workspace.name;
  const dotColor = getIndicatorColor(workspace.indicator, view.theme);
  const relativeTime = formatRelativeTime(workspace.lastPromptAt ?? workspace.createdAt);
  const subtitle = showProjectName
    ? [workspace.projectDisplayName, workspace.indicatorLabel].filter(Boolean).join(" · ")
    : workspace.indicatorLabel;

  const contextProps = getWebContextMenuProps(
    (point) => onOpenMenu(workspace, point),
    getContainer,
  );
  const dragProps = drag
    ? getWebDragProps(
        {
          kind: "workspace",
          workspaceKey: workspace.ref.key,
          workspaceId: workspace.id,
          hostId: workspace.hostId,
          originProjectKey: workspace.project.key,
          title,
          isPinned: Boolean(workspace.pinnedAt),
        },
        {
          onDragStart: drag.startDrag,
          onDragEnd: drag.endDrag,
        },
      )
    : {};
  const isDraggingSelf =
    drag?.dragging?.kind === "workspace" && drag.dragging.workspaceKey === workspace.ref.key;

  return (
    <View
      {...contextProps}
      {...dragProps}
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
        opacity: isDraggingSelf ? 0.5 : 1,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("sidebar.a11yOpenWorkspace", { title })}
        onPress={() => view.navigation.openWorkspace(reference)}
        onLongPress={(e) => onOpenMenu(workspace, getPressAnchorPoint(e, getContainer))}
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
        onPress={(e) => onOpenMenu(workspace, getPressAnchorPoint(e, getContainer))}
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
  workspaceOverrides: Readonly<Record<string, string>>;
  projectKeyByHostAndId: ReadonlyMap<string, string>;
  getContainer: () => unknown;
  onToggleCollapse: (projectKey: string) => void;
  onOpenProjectMenu: (project: PluginProjectSnapshot, anchor: MenuAnchorPoint) => void;
  onOpenWorkspaceMenu: (workspace: PluginWorkspaceSnapshot, anchor: MenuAnchorPoint) => void;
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
  workspaceOverrides,
  projectKeyByHostAndId,
  getContainer,
  onToggleCollapse,
  onOpenProjectMenu,
  onOpenWorkspaceMenu,
}: ProjectNodeViewProps) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const drag = useContext(DragContext);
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
      if (item.pinnedAt || item.background) return false;
      const effectiveKey = resolveWorkspaceEffectiveProjectKey(
        item,
        workspaceOverrides,
        projectKeyByHostAndId,
      );
      if (effectiveKey !== projectKey) return false;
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
  const contextProps = getWebContextMenuProps(
    (point) => onOpenProjectMenu(project, point),
    getContainer,
  );
  const dragProps = drag
    ? getWebDragProps(
        {
          kind: "project",
          projectKey,
          projectId: project.ref.id,
          hostId: project.hostId,
          displayName: project.displayName,
        },
        {
          onDragStart: drag.startDrag,
          onDragEnd: drag.endDrag,
        },
      )
    : {};
  const dropTargetId = `proj:${projectKey}`;
  const dropProps = drag
    ? getWebDropProps({
        canDrop: () => drag.canDropOnProject(project),
        onDragOver: () => drag.setHoverTarget(dropTargetId),
        onDragLeave: () => {
          if (drag.dropTargetId === dropTargetId) drag.setHoverTarget(null);
        },
        onDrop: (payload) => drag.dropOnProject(project, payload),
      })
    : {};
  const isDraggingSelf =
    drag?.dragging?.kind === "project" && drag.dragging.projectKey === projectKey;
  const isDropOver = drag?.dropTargetId === dropTargetId;

  return (
    <View>
      <View
        {...contextProps}
        {...dragProps}
        {...dropProps}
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
          backgroundColor: isDropOver || isFocused ? view.theme.colors.surface2 : undefined,
          borderWidth: isDropOver ? 1 : 0,
          borderColor: isDropOver ? view.theme.colors.accent : undefined,
          opacity: isDraggingSelf ? 0.5 : 1,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            isCollapsed
              ? t("sidebar.a11yExpandProject", { name: project.displayName })
              : t("sidebar.a11yCollapseProject", { name: project.displayName })
          }
          onPress={() => onToggleCollapse(projectKey)}
          onLongPress={(e) => onOpenProjectMenu(project, getPressAnchorPoint(e, getContainer))}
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

        <View style={{ flexDirection: "row", alignItems: "center", gap: 1 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.a11yNewWorkspaceIn", { name: project.displayName })}
            onPress={() => view.navigation.openProject(project.ref)}
            style={{ padding: 4, borderRadius: 4 }}
          >
            <Icon name="Plus" size={s(14)} color={view.theme.colors.foregroundMuted} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.a11yManageProject", { name: project.displayName })}
            onPress={(e) => onOpenProjectMenu(project, getPressAnchorPoint(e, getContainer))}
            style={{ padding: 4, borderRadius: 4 }}
          >
            <Icon name="Ellipsis" size={s(14)} color={view.theme.colors.foregroundMuted} />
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
                getContainer={getContainer}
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
                workspaceOverrides={workspaceOverrides}
                projectKeyByHostAndId={projectKeyByHostAndId}
                getContainer={getContainer}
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
  workspaceOverrides,
  projectKeyByHostAndId,
  getContainer,
  onToggleCollapse,
  onOpenGroupMenu,
  onOpenGroupModal,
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
  workspaceOverrides: Readonly<Record<string, string>>;
  projectKeyByHostAndId: ReadonlyMap<string, string>;
  getContainer: () => unknown;
  onToggleCollapse: (key: string) => void;
  onOpenGroupMenu: (group: VirtualGroup, anchor: MenuAnchorPoint) => void;
  onOpenGroupModal: (group: VirtualGroup) => void;
  onOpenProjectMenu: (project: PluginProjectSnapshot, anchor: MenuAnchorPoint) => void;
  onOpenWorkspaceMenu: (workspace: PluginWorkspaceSnapshot, anchor: MenuAnchorPoint) => void;
}) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const drag = useContext(DragContext);
  const isCollapsed = !forceExpand && collapsedSet.has(groupNode.key);
  const isFocused = focusedKey === groupNode.key;
  const stats = statsMap.get(groupNode.key);
  const contextProps = getWebContextMenuProps(
    (point) => onOpenGroupMenu(groupNode.group, point),
    getContainer,
  );
  const dropTargetId = `grp:${groupNode.group.id}`;
  const dropProps = drag
    ? getWebDropProps({
        canDrop: () => drag.canDropOnGroup(groupNode.group.id),
        onDragOver: () => drag.setHoverTarget(dropTargetId),
        onDragLeave: () => {
          if (drag.dropTargetId === dropTargetId) drag.setHoverTarget(null);
        },
        onDrop: (payload) => drag.dropOnGroup(groupNode.group, payload),
      })
    : {};
  const isDropOver = drag?.dropTargetId === dropTargetId;

  return (
    <View style={{ paddingBottom: 2 }}>
      <View
        {...contextProps}
        {...dropProps}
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
          backgroundColor: isDropOver || isFocused ? view.theme.colors.surface2 : undefined,
          borderWidth: isDropOver ? 1 : 0,
          borderColor: isDropOver ? view.theme.colors.accent : undefined,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            isCollapsed
              ? t("sidebar.a11yExpandGroup", { name: groupNode.group.name })
              : t("sidebar.a11yCollapseGroup", { name: groupNode.group.name })
          }
          onPress={() => onToggleCollapse(groupNode.key)}
          onLongPress={(e) => onOpenGroupMenu(groupNode.group, getPressAnchorPoint(e, getContainer))}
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
          onPress={(e) => onOpenGroupMenu(groupNode.group, getPressAnchorPoint(e, getContainer))}
          style={{ padding: 4, borderRadius: 4 }}
        >
          <Icon name="Ellipsis" size={s(14)} color={view.theme.colors.foregroundMuted} />
        </Pressable>
      </View>

      {!isCollapsed ? (
        <View style={{ paddingLeft: 6 }}>
          {filteredProjects.length === 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.a11yAddProjectsToGroup", {
                name: groupNode.group.name,
              })}
              onPress={() => onOpenGroupModal(groupNode.group)}
              style={{
                minHeight: s(28),
                paddingLeft: 20,
                paddingVertical: 3,
              }}
            >
              <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: s(12) }}>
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
                workspaceOverrides={workspaceOverrides}
                projectKeyByHostAndId={projectKeyByHostAndId}
                getContainer={getContainer}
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
  workspaceOverrides,
  projectKeyByHostAndId,
  getContainer,
  onOpenProjectMenu,
  onOpenWorkspaceMenu,
}: {
  project: PluginProjectSnapshot;
  view: PluginSidebarViewProps;
  searchQuery: string;
  onlyActive: boolean;
  workspaceOverrides: Readonly<Record<string, string>>;
  projectKeyByHostAndId: ReadonlyMap<string, string>;
  getContainer: () => unknown;
  onOpenProjectMenu: (project: PluginProjectSnapshot, anchor: MenuAnchorPoint) => void;
  onOpenWorkspaceMenu: (workspace: PluginWorkspaceSnapshot, anchor: MenuAnchorPoint) => void;
}) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const drag = useContext(DragContext);
  const q = searchQuery.trim().toLowerCase();
  const projectMatches =
    !q ||
    project.displayName.toLowerCase().includes(q) ||
    project.rootPath.toLowerCase().includes(q);

  const workspaces = useWorkspaces({
    where: (item) => {
      if (item.pinnedAt || item.background) return false;
      const effectiveKey = resolveWorkspaceEffectiveProjectKey(
        item,
        workspaceOverrides,
        projectKeyByHostAndId,
      );
      if (effectiveKey !== project.ref.key) return false;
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

  const contextProps = getWebContextMenuProps(
    (point) => onOpenProjectMenu(project, point),
    getContainer,
  );
  const dropTargetId = `flat:${project.ref.key}`;
  const dropProps = drag
    ? getWebDropProps({
        canDrop: () => drag.dragging?.kind === "workspace" && drag.canDropOnProject(project),
        onDragOver: () => drag.setHoverTarget(dropTargetId),
        onDragLeave: () => {
          if (drag.dropTargetId === dropTargetId) drag.setHoverTarget(null);
        },
        onDrop: (payload) => drag.dropOnProject(project, payload),
      })
    : {};
  const isDropOver = drag?.dropTargetId === dropTargetId;

  return (
    <View style={{ paddingBottom: 4 }}>
      <View
        {...contextProps}
        {...dropProps}
        style={{
          minHeight: s(32),
          paddingLeft: 10,
          paddingRight: 4,
          paddingVertical: 3,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          borderRadius: 6,
          marginHorizontal: 4,
          backgroundColor: isDropOver ? view.theme.colors.surface2 : undefined,
          borderWidth: isDropOver ? 1 : 0,
          borderColor: isDropOver ? view.theme.colors.accent : undefined,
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
            <Icon name="Plus" size={s(14)} color={view.theme.colors.foregroundMuted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.a11yManageProject", { name: project.displayName })}
            onPress={(e) => onOpenProjectMenu(project, getPressAnchorPoint(e, getContainer))}
            style={{ padding: 4, borderRadius: 4 }}
          >
            <Icon name="Ellipsis" size={s(14)} color={view.theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      </View>

      {workspaces.map((wsRef) => (
        <WorkspaceRow
          key={wsRef.key}
          reference={wsRef}
          view={view}
          depth={0}
          getContainer={getContainer}
          onOpenMenu={onOpenWorkspaceMenu}
        />
      ))}

      {workspaces.length === 0 && !q && !onlyActive ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.a11yNewWorkspaceIn", { name: project.displayName })}
          onPress={() => view.navigation.openProject(project.ref)}
          style={{
            minHeight: s(28),
            paddingLeft: 28,
            paddingRight: 10,
            paddingVertical: 3,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
          }}
        >
          <Icon name="Plus" size={s(13)} color={view.theme.colors.foregroundMuted} />
          <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: s(13), lineHeight: s(18) }}>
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
              size={13}
              color={active ? theme.colors.accent : theme.colors.foregroundMuted}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

type ActiveContextMenu =
  | { kind: "project"; project: PluginProjectSnapshot; anchor: MenuAnchorPoint }
  | { kind: "workspace"; workspace: PluginWorkspaceSnapshot; anchor: MenuAnchorPoint }
  | { kind: "group"; group: VirtualGroup; anchor: MenuAnchorPoint };

type RenameTarget =
  | { kind: "project"; project: PluginProjectSnapshot }
  | { kind: "workspace"; workspace: PluginWorkspaceSnapshot };

export function ProjectTreeSidebar(view: PluginSidebarViewProps) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const toast = useToast();
  const deleteProject = useRpc(deleteProjectRpc);
  const renameProject = useRpc(renameProjectRpc);
  const openInFileManager = useRpc(openInFileManagerRpc);

  const handleCopy = useCallback(
    async (value: string, successMessage: string) => {
      try {
        await copyText(value);
        toast.show(successMessage, { variant: "success" });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("projectModal.toastCopyFailed"));
      }
    },
    [t, toast],
  );

  const handleOpenFolder = useCallback(
    async (targetPath: string) => {
      try {
        await openInFileManager({ targetPath });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("projectModal.toastOpenFolderFailed"));
      }
    },
    [openInFileManager, t, toast],
  );

  const containerRef = useRef<View | null>(null);
  const [containerSize, setContainerSize] = useState({ width: 260, height: 640 });
  const getContainer = useCallback(() => containerRef.current, []);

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
  const [dragging, setDragging] = useState<DragPayload | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ActiveContextMenu | null>(null);
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [addModalParent, setAddModalParent] = useState<PluginProjectSnapshot | null>(null);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<VirtualGroup | null>(null);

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

  const tree = useMemo(
    () => buildProjectTree(projectSnapshots, config),
    [projectSnapshots, config],
  );

  const projectKeyByHostAndId = useMemo(() => {
    const map = new Map<string, string>();
    for (const proj of projectSnapshots) {
      map.set(`${proj.hostId}:${proj.ref.id}`, proj.ref.key);
    }
    return map;
  }, [projectSnapshots]);

  const workspacesByProjectKey = useMemo(() => {
    const map = new Map<string, PluginWorkspaceSnapshot[]>();
    for (const ws of workspaceSnapshots) {
      const key = resolveWorkspaceEffectiveProjectKey(
        ws,
        config.workspaceProjectIdByWorkspaceId,
        projectKeyByHostAndId,
      );
      const list = map.get(key);
      if (list) {
        list.push(ws);
      } else {
        map.set(key, [ws]);
      }
    }
    return map;
  }, [config.workspaceProjectIdByWorkspaceId, projectKeyByHostAndId, workspaceSnapshots]);

  const statsMap = useMemo(
    () => computeSubtreeStats(tree, workspaceSnapshots, config.workspaceProjectIdByWorkspaceId),
    [config.workspaceProjectIdByWorkspaceId, tree, workspaceSnapshots],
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
    [configSettings, t, toast],
  );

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
      toast.show(t("sidebar.toastDetachedToRoot", { name: project.displayName }), {
        variant: "info",
      });
    },
    [saveConfig, t, toast],
  );

  const handleDeleteProject = useCallback(
    async (project: PluginProjectSnapshot) => {
      try {
        await deleteProject({ projectId: project.ref.id });
        const deletedId = project.ref.id;
        await saveConfig((curr) => {
          const grandParentId = curr.parentByProjectId[deletedId] ?? null;
          const nextParents: Record<string, string | null> = {};
          for (const [childId, parentId] of Object.entries(curr.parentByProjectId)) {
            if (childId === deletedId) continue;
            if (parentId === deletedId) {
              if (grandParentId) {
                nextParents[childId] = grandParentId;
              }
            } else {
              nextParents[childId] = parentId;
            }
          }
          const nextGroups = { ...curr.groupByProjectId };
          delete nextGroups[deletedId];
          return {
            ...curr,
            parentByProjectId: nextParents,
            groupByProjectId: nextGroups,
          };
        });
        if (activeFocusKey === project.ref.key) {
          handleFocusKey(null);
        }
        toast.show(t("projectModal.toastProjectDeleted", { name: project.displayName }), {
          variant: "info",
        });
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t("projectModal.toastProjectDeleteFailed"),
        );
      }
    },
    [activeFocusKey, deleteProject, handleFocusKey, saveConfig, t, toast],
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
    [saveConfig, t, toast],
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
    [saveConfig, t, toast],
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
    [activeFocusKey, handleFocusKey, saveConfig, t, toast],
  );

  const handleAssignWorkspaceToProject = useCallback(
    async (workspaceId: string, targetProject: PluginProjectSnapshot, wasPinned: boolean) => {
      const wsSnapshot = workspaceSnapshots.find((w) => w.id === workspaceId);
      if (wsSnapshot && wasPinned) {
        try {
          await paseo.workspaces.ref(wsSnapshot.ref).setPinned(false);
        } catch {
          // Ignore unpin failure and still apply project assignment
        }
      }
      const isBackToOriginal = wsSnapshot && wsSnapshot.project.key === targetProject.ref.key;
      await saveConfig((curr) => {
        const nextMap = { ...curr.workspaceProjectIdByWorkspaceId };
        if (isBackToOriginal) {
          delete nextMap[workspaceId];
        } else {
          nextMap[workspaceId] = targetProject.ref.id;
        }
        return { ...curr, workspaceProjectIdByWorkspaceId: nextMap };
      });
      const wsLabel = wsSnapshot ? (wsSnapshot.title ?? wsSnapshot.name) : workspaceId;
      toast.show(
        isBackToOriginal
          ? t("sidebar.toastRestoredWorkspaceProject", { workspace: wsLabel })
          : t("sidebar.toastMovedWorkspaceToProject", {
              workspace: wsLabel,
              project: targetProject.displayName,
            }),
        { variant: "success" },
      );
    },
    [paseo, saveConfig, t, toast, workspaceSnapshots],
  );

  const handleResetWorkspaceProject = useCallback(
    async (workspace: PluginWorkspaceSnapshot) => {
      await saveConfig((curr) => {
        const nextMap = { ...curr.workspaceProjectIdByWorkspaceId };
        delete nextMap[workspace.id];
        return { ...curr, workspaceProjectIdByWorkspaceId: nextMap };
      });
      toast.show(
        t("sidebar.toastRestoredWorkspaceProject", {
          workspace: workspace.title ?? workspace.name,
        }),
        { variant: "info" },
      );
    },
    [saveConfig, t, toast],
  );

  const dragContextValue = useMemo<DragContextValue>(() => {
    const endDrag = () => {
      setDragging(null);
      setDropTargetId(null);
    };

    const canDropOnProject = (targetProject: PluginProjectSnapshot) => {
      if (!dragging) return false;
      if (dragging.hostId !== targetProject.hostId) return false;
      if (dragging.kind === "project") {
        if (dragging.projectKey === targetProject.ref.key) return false;
        return !wouldCreateCycle(tree.parentKeyByKey, dragging.projectKey, targetProject.ref.key);
      }
      return true;
    };

    const canDropOnGroup = (_groupId: string) => {
      return dragging?.kind === "project";
    };

    const dropOnProject = (
      targetProject: PluginProjectSnapshot,
      incoming: DragPayload | null,
    ) => {
      const active = incoming ?? dragging;
      endDrag();
      if (!active) return;
      if (active.hostId !== targetProject.hostId) {
        toast.error(t("sidebar.toastCrossHostNotSupported"));
        return;
      }
      if (active.kind === "project") {
        if (
          active.projectKey === targetProject.ref.key ||
          wouldCreateCycle(tree.parentKeyByKey, active.projectKey, targetProject.ref.key)
        ) {
          toast.error(t("sidebar.toastCannotNestCycle"));
          return;
        }
        void handleAttachProjectId(active.projectId, targetProject.ref.id).then(() => {
          toast.show(
            t("subprojectModal.toastMovedUnder", {
              child: active.displayName,
              parent: targetProject.displayName,
            }),
            { variant: "success" },
          );
        });
      } else {
        void handleAssignWorkspaceToProject(active.workspaceId, targetProject, active.isPinned);
      }
    };

    const dropOnGroup = (group: VirtualGroup, incoming: DragPayload | null) => {
      const active = incoming ?? dragging;
      endDrag();
      if (!active || active.kind !== "project") return;
      void saveConfig((curr) => {
        const nextParents = { ...curr.parentByProjectId };
        if (curr.autoNestByPath) {
          nextParents[active.projectId] = null;
        } else {
          delete nextParents[active.projectId];
        }
        return {
          ...curr,
          parentByProjectId: nextParents,
          groupByProjectId: {
            ...curr.groupByProjectId,
            [active.projectId]: group.id,
          },
        };
      }).then(() => {
        toast.show(
          t("sidebar.toastProjectAssignedGroup", {
            project: active.displayName,
            group: group.name,
          }),
          { variant: "success" },
        );
      });
    };

    return {
      dragging,
      dropTargetId,
      startDrag: (payload) => {
        setContextMenu(null);
        setDragging(payload);
      },
      endDrag,
      setHoverTarget: setDropTargetId,
      canDropOnProject,
      canDropOnGroup,
      dropOnProject,
      dropOnGroup,
    };
  }, [
    dragging,
    dropTargetId,
    handleAssignWorkspaceToProject,
    handleAttachProjectId,
    saveConfig,
    t,
    toast,
    tree.parentKeyByKey,
  ]);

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

  // Build floating context menu entries dynamically
  const contextMenuEntries = useMemo<ContextMenuEntry[]>(() => {
    if (!contextMenu) return [];

    if (contextMenu.kind === "project") {
      const { project } = contextMenu;
      const isChild = Boolean(tree.parentKeyByKey.get(project.ref.key));
      const isFocused = activeFocusKey === project.ref.key;
      const currentGroupId = config.groupByProjectId[project.ref.id] ?? null;

      const entries: ContextMenuEntry[] = [
        {
          type: "item",
          id: "new-ws",
          icon: "Plus",
          label: t("projectModal.newWorkspace"),
          tone: "accent",
          onPress: () => view.navigation.openProject(project.ref),
        },
        {
          type: "item",
          id: "focus",
          icon: "Crosshair",
          label: isFocused ? t("projectModal.unfocus") : t("projectModal.focus"),
          onPress: () => handleFocusKey(isFocused ? null : project.ref.key),
        },
        {
          type: "item",
          id: "add-sub",
          icon: "FolderPlus",
          label: t("projectModal.addSubproject"),
          onPress: () => setAddModalParent(project),
        },
        {
          type: "item",
          id: "rename-project",
          icon: "Pencil",
          label: t("projectModal.renameProject"),
          onPress: () => setRenameTarget({ kind: "project", project }),
        },
        {
          type: "item",
          id: "copy-project-path",
          icon: "Copy",
          label: t("projectModal.copyPath"),
          onPress: () => handleCopy(project.rootPath, t("projectModal.toastCopiedPath")),
        },
        {
          type: "item",
          id: "open-project-folder",
          icon: "FolderOpen",
          label: t("projectModal.openInFileManager"),
          onPress: () => handleOpenFolder(project.rootPath),
        },
      ];

      if (isChild) {
        entries.push({
          type: "item",
          id: "detach",
          icon: "ArrowUpLeft",
          label: t("projectModal.detachToRoot"),
          onPress: () => handleDetachToRoot(project),
        });
      } else if (config.groups.length > 0) {
        entries.push(
          { type: "separator", id: "sep-groups" },
          { type: "heading", id: "head-groups", label: t("projectModal.virtualGroupHeading") },
          {
            type: "item",
            id: "grp-none",
            icon: "Layers",
            label: t("projectModal.ungrouped"),
            checked: currentGroupId === null,
            onPress: () => handleAssignGroup(project.ref.id, null),
          },
          ...config.groups.map(
            (g): ContextMenuEntry => ({
              type: "item",
              id: `grp-${g.id}`,
              icon: "Layers",
              label: g.name,
              checked: currentGroupId === g.id,
              onPress: () => handleAssignGroup(project.ref.id, g.id),
            }),
          ),
        );
      }

      entries.push(
        { type: "separator", id: "sep-danger" },
        {
          type: "item",
          id: "delete-project",
          icon: "Trash2",
          label: t("projectModal.deleteProject"),
          confirmLabel: t("projectModal.deleteProjectConfirm"),
          tone: "danger",
          onPress: () => handleDeleteProject(project),
        },
      );

      return entries;
    }

    if (contextMenu.kind === "workspace") {
      const { workspace } = contextMenu;
      const isPinned = Boolean(workspace.pinnedAt);
      const wsEntries: ContextMenuEntry[] = [
        {
          type: "item",
          id: "copy-ws-path",
          icon: "Copy",
          label: t("projectModal.copyPath"),
          onPress: () => handleCopy(workspace.directory, t("projectModal.toastCopiedPath")),
        },
      ];

      if (workspace.branch) {
        const branchName = workspace.branch;
        wsEntries.push({
          type: "item",
          id: "copy-ws-branch",
          icon: "Copy",
          label: t("projectModal.copyBranch"),
          onPress: () => handleCopy(branchName, t("projectModal.toastCopiedBranch")),
        });
      }

      wsEntries.push(
        {
          type: "item",
          id: "rename-ws",
          icon: "Pencil",
          label: t("workspaceModal.renameHeading"),
          onPress: () => setRenameTarget({ kind: "workspace", workspace }),
        },
        {
          type: "item",
          id: "pin",
          icon: isPinned ? "PinOff" : "Pin",
          label: isPinned ? t("workspaceModal.unpin") : t("workspaceModal.pin"),
          onPress: async () => {
            try {
              await paseo.workspaces.ref(workspace.ref).setPinned(!isPinned);
              toast.show(
                isPinned ? t("workspaceModal.toastUnpinned") : t("workspaceModal.toastPinned"),
                { variant: "success" },
              );
            } catch (err) {
              toast.error(
                err instanceof Error ? err.message : t("workspaceModal.toastActionFailed"),
              );
            }
          },
        },
        {
          type: "item",
          id: "open-ws-folder",
          icon: "FolderOpen",
          label: t("projectModal.openInFileManager"),
          onPress: () => handleOpenFolder(workspace.directory),
        },
        ...(config.workspaceProjectIdByWorkspaceId[workspace.id]
          ? [
              {
                type: "item" as const,
                id: "reset-ws-project",
                icon: "ArrowUpLeft",
                label: t("sidebar.resetWorkspaceProject"),
                onPress: () => handleResetWorkspaceProject(workspace),
              },
            ]
          : []),
        { type: "separator", id: "sep-ws-danger" },
        {
          type: "item",
          id: "archive-ws",
          icon: "Archive",
          label: t("workspaceModal.archive"),
          confirmLabel: t("workspaceModal.archiveConfirm"),
          tone: "danger",
          onPress: async () => {
            try {
              await paseo.workspaces.ref(workspace.ref).archive();
              toast.show(t("workspaceModal.toastArchived"), { variant: "info" });
            } catch (err) {
              toast.error(
                err instanceof Error ? err.message : t("workspaceModal.toastArchiveFailed"),
              );
            }
          },
        },
      );

      return wsEntries;
    }

    const { group } = contextMenu;
    const gKey = makeGroupKey(group.id);
    const isFocused = activeFocusKey === gKey;
    return [
      {
        type: "item",
        id: "focus-group",
        icon: "Crosshair",
        label: isFocused ? t("groupModal.unfocusGroup") : t("groupModal.focusGroup"),
        onPress: () => handleFocusKey(isFocused ? null : gKey),
      },
      {
        type: "item",
        id: "edit-group",
        icon: "Pencil",
        label: t("groupModal.titleEdit", { name: group.name }),
        onPress: () => {
          setEditingGroup(group);
          setGroupModalOpen(true);
        },
      },
      { type: "separator", id: "sep-grp-danger" },
      {
        type: "item",
        id: "delete-group",
        icon: "Trash2",
        label: t("groupModal.deleteGroup"),
        confirmLabel: t("groupModal.deleteGroupConfirm"),
        tone: "danger",
        onPress: () => handleDeleteGroup(group.id),
      },
    ];
  }, [
    activeFocusKey,
    config.groupByProjectId,
    config.groups,
    config.workspaceProjectIdByWorkspaceId,
    contextMenu,
    handleAssignGroup,
    handleCopy,
    handleDeleteGroup,
    handleDeleteProject,
    handleDetachToRoot,
    handleFocusKey,
    handleOpenFolder,
    handleResetWorkspaceProject,
    paseo,
    t,
    toast,
    tree.parentKeyByKey,
    view.navigation,
  ]);

  const sortedFlatProjects = useMemo(
    () => [...projectSnapshots].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [projectSnapshots],
  );

  const topLevelProjects = useMemo(() => tree.roots.map((n) => n.project), [tree.roots]);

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
    viewMode === "tree"
      ? t("sidebar.titleTree")
      : viewMode === "flat"
        ? t("sidebar.titleFlat")
        : t("sidebar.titleRecent");

  const showSearchBar = searchOpen || Boolean(searchQuery);

  const openProjectMenu = useCallback(
    (project: PluginProjectSnapshot, anchor: MenuAnchorPoint) => {
      setContextMenu({ kind: "project", project, anchor });
    },
    [],
  );

  const openWorkspaceMenu = useCallback(
    (workspace: PluginWorkspaceSnapshot, anchor: MenuAnchorPoint) => {
      setContextMenu({ kind: "workspace", workspace, anchor });
    },
    [],
  );

  const openGroupMenu = useCallback((group: VirtualGroup, anchor: MenuAnchorPoint) => {
    setContextMenu({ kind: "group", group, anchor });
  }, []);

  return (
    <ScaleContext.Provider value={scaleFactor}>
      <DragContext.Provider value={dragContextValue}>
        <View
        ref={containerRef}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setContainerSize((prev) =>
            prev.width === width && prev.height === height ? prev : { width, height },
          );
        }}
        style={{ flex: 1, position: "relative" }}
      >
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
                color={
                  showSearchBar ? view.theme.colors.accent : view.theme.colors.foregroundMuted
                }
              />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                onlyActive ? t("sidebar.a11yOnlyActiveOn") : t("sidebar.a11yOnlyActiveOff")
              }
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
                color={
                  onlyActive
                    ? view.theme.colors.statusWarning
                    : view.theme.colors.foregroundMuted
                }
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

        {/* Contextual drop bar shown only while dragging */}
        {dragging ? (
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 6,
              borderBottomWidth: 1,
              borderBottomColor: view.theme.colors.border,
              backgroundColor: view.theme.colors.surface1,
              flexDirection: "row",
              gap: 6,
            }}
          >
            {dragging.kind === "project" ? (
              <View
                {...getWebDropProps({
                  canDrop: () => dragging.kind === "project",
                  onDragOver: () => setDropTargetId("zone:root"),
                  onDragLeave: () => {
                    if (dropTargetId === "zone:root") setDropTargetId(null);
                  },
                  onDrop: (incoming) => {
                    const active = incoming ?? dragging;
                    setDragging(null);
                    setDropTargetId(null);
                    if (!active || active.kind !== "project") return;
                    void saveConfig((curr) => {
                      const nextParents = { ...curr.parentByProjectId };
                      if (curr.autoNestByPath) {
                        nextParents[active.projectId] = null;
                      } else {
                        delete nextParents[active.projectId];
                      }
                      const nextGroups = { ...curr.groupByProjectId };
                      delete nextGroups[active.projectId];
                      return {
                        ...curr,
                        parentByProjectId: nextParents,
                        groupByProjectId: nextGroups,
                      };
                    }).then(() => {
                      toast.show(
                        t("sidebar.toastDetachedToRoot", { name: active.displayName }),
                        { variant: "info" },
                      );
                    });
                  },
                })}
                style={{
                  flex: 1,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderStyle: "dashed",
                  borderColor:
                    dropTargetId === "zone:root"
                      ? view.theme.colors.accent
                      : view.theme.colors.border,
                  backgroundColor:
                    dropTargetId === "zone:root" ? view.theme.colors.surface2 : undefined,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                }}
              >
                <Icon name="ArrowUpLeft" size={13} color={view.theme.colors.accent} />
                <Text
                  numberOfLines={1}
                  style={{ color: view.theme.colors.foreground, fontSize: 11, fontWeight: "500" }}
                >
                  {t("sidebar.dropToRootHint")}
                </Text>
              </View>
            ) : (
              <>
                <View
                  {...getWebDropProps({
                    canDrop: () => dragging.kind === "workspace",
                    onDragOver: () => setDropTargetId("zone:pin"),
                    onDragLeave: () => {
                      if (dropTargetId === "zone:pin") setDropTargetId(null);
                    },
                    onDrop: (incoming) => {
                      const active = incoming ?? dragging;
                      setDragging(null);
                      setDropTargetId(null);
                      if (!active || active.kind !== "workspace") return;
                      const ws = workspaceSnapshots.find((w) => w.id === active.workspaceId);
                      if (!ws) return;
                      void paseo.workspaces
                        .ref(ws.ref)
                        .setPinned(true)
                        .then(() => {
                          toast.show(t("workspaceModal.toastPinned"), { variant: "success" });
                        });
                    },
                  })}
                  style={{
                    flex: 1,
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderStyle: "dashed",
                    borderColor:
                      dropTargetId === "zone:pin"
                        ? view.theme.colors.accent
                        : view.theme.colors.border,
                    backgroundColor:
                      dropTargetId === "zone:pin" ? view.theme.colors.surface2 : undefined,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                  }}
                >
                  <Icon name="Pin" size={12} color={view.theme.colors.accent} />
                  <Text
                    numberOfLines={1}
                    style={{ color: view.theme.colors.foreground, fontSize: 11 }}
                  >
                    {t("sidebar.dropToPinHint")}
                  </Text>
                </View>

                {config.workspaceProjectIdByWorkspaceId[dragging.workspaceId] ? (
                  <View
                    {...getWebDropProps({
                      canDrop: () => dragging.kind === "workspace",
                      onDragOver: () => setDropTargetId("zone:reset-ws"),
                      onDragLeave: () => {
                        if (dropTargetId === "zone:reset-ws") setDropTargetId(null);
                      },
                      onDrop: (incoming) => {
                        const active = incoming ?? dragging;
                        setDragging(null);
                        setDropTargetId(null);
                        if (!active || active.kind !== "workspace") return;
                        const ws = workspaceSnapshots.find((w) => w.id === active.workspaceId);
                        if (!ws) return;
                        void handleResetWorkspaceProject(ws);
                      },
                    })}
                    style={{
                      flex: 1,
                      paddingHorizontal: 8,
                      paddingVertical: 6,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderStyle: "dashed",
                      borderColor:
                        dropTargetId === "zone:reset-ws"
                          ? view.theme.colors.accent
                          : view.theme.colors.border,
                      backgroundColor:
                        dropTargetId === "zone:reset-ws" ? view.theme.colors.surface2 : undefined,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                    }}
                  >
                    <Icon name="ArrowUpLeft" size={12} color={view.theme.colors.accent} />
                    <Text
                      numberOfLines={1}
                      style={{ color: view.theme.colors.foreground, fontSize: 11 }}
                    >
                      {t("sidebar.dropToResetWsHint")}
                    </Text>
                  </View>
                ) : null}
              </>
            )}
          </View>
        ) : null}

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
            <Text
              style={{
                color: view.theme.colors.statusWarning,
                fontSize: 11,
                fontWeight: "600",
              }}
            >
              {t("sidebar.onlyActiveBanner")}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.a11yClearOnlyActive")}
              onPress={handleToggleOnlyActive}
            >
              <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 11 }}>
                {t("sidebar.clear")}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* Focus breadcrumb */}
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
                <Text
                  style={{ color: view.theme.colors.accent, fontSize: 12, fontWeight: "600" }}
                >
                  {t("sidebar.allProjects")}
                </Text>
              </Pressable>

              <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 11 }}>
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
                        size={12}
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
                  {onlyActive || q
                    ? t("sidebar.emptyNoMatchWorkspaces")
                    : t("sidebar.emptyRecent")}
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
                    getContainer={getContainer}
                    onOpenMenu={openWorkspaceMenu}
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
                      getContainer={getContainer}
                      onOpenMenu={openWorkspaceMenu}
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
                        workspaceOverrides={config.workspaceProjectIdByWorkspaceId}
                        projectKeyByHostAndId={projectKeyByHostAndId}
                        getContainer={getContainer}
                        onOpenProjectMenu={openProjectMenu}
                        onOpenWorkspaceMenu={openWorkspaceMenu}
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
                        workspaceOverrides={config.workspaceProjectIdByWorkspaceId}
                        projectKeyByHostAndId={projectKeyByHostAndId}
                        getContainer={getContainer}
                        onToggleCollapse={handleToggleCollapse}
                        onOpenProjectMenu={openProjectMenu}
                        onOpenWorkspaceMenu={openWorkspaceMenu}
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
                        workspaceOverrides={config.workspaceProjectIdByWorkspaceId}
                        projectKeyByHostAndId={projectKeyByHostAndId}
                        getContainer={getContainer}
                        onToggleCollapse={handleToggleCollapse}
                        onOpenProjectMenu={openProjectMenu}
                        onOpenWorkspaceMenu={openWorkspaceMenu}
                      />
                    ))
                  )}
                </View>
              ) : filteredGroups.length === 0 && filteredUngroupedRoots.length === 0 ? (
                <View style={{ paddingHorizontal: 12, paddingVertical: 16 }}>
                  <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 13 }}>
                    {onlyActive || q ? t("sidebar.emptyNoMatch") : t("sidebar.emptyProjects")}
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
                      workspaceOverrides={config.workspaceProjectIdByWorkspaceId}
                      projectKeyByHostAndId={projectKeyByHostAndId}
                      getContainer={getContainer}
                      onToggleCollapse={handleToggleCollapse}
                      onOpenGroupMenu={openGroupMenu}
                      onOpenGroupModal={(group) => {
                        setEditingGroup(group);
                        setGroupModalOpen(true);
                      }}
                      onOpenProjectMenu={openProjectMenu}
                      onOpenWorkspaceMenu={openWorkspaceMenu}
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
                      workspaceOverrides={config.workspaceProjectIdByWorkspaceId}
                      projectKeyByHostAndId={projectKeyByHostAndId}
                      getContainer={getContainer}
                      onToggleCollapse={handleToggleCollapse}
                      onOpenProjectMenu={openProjectMenu}
                      onOpenWorkspaceMenu={openWorkspaceMenu}
                    />
                  ))}
                </View>
              )}
            </>
          )}
        </ScrollView>

        {/* Lightweight floating context menu */}
        <FloatingContextMenu
          open={Boolean(contextMenu)}
          anchor={contextMenu?.anchor ?? { x: 16, y: 72 }}
          containerSize={containerSize}
          entries={contextMenuEntries}
          theme={view.theme}
          onClose={() => setContextMenu(null)}
        />

        {/* Input-only modals */}
        <RenameModal
          open={Boolean(renameTarget)}
          title={
            renameTarget?.kind === "project"
              ? t("projectModal.renameProjectTitle")
              : t("workspaceModal.renameHeading")
          }
          subtitle={
            renameTarget?.kind === "project"
              ? renameTarget.project.rootPath
              : renameTarget?.kind === "workspace"
                ? t("workspaceModal.metaProject", {
                    project: renameTarget.workspace.projectDisplayName,
                  })
                : undefined
          }
          initialValue={
            renameTarget?.kind === "project"
              ? renameTarget.project.displayName
              : renameTarget?.kind === "workspace"
                ? renameTarget.workspace.title ?? renameTarget.workspace.name
                : ""
          }
          placeholder={
            renameTarget?.kind === "project"
              ? t("projectModal.renameProjectPlaceholder")
              : t("workspaceModal.renamePlaceholder")
          }
          theme={view.theme}
          onClose={() => setRenameTarget(null)}
          onSubmit={async (nextName) => {
            if (!renameTarget) return;
            if (renameTarget.kind === "project") {
              try {
                await renameProject({
                  projectId: renameTarget.project.ref.id,
                  name: nextName,
                });
                toast.show(
                  nextName
                    ? t("projectModal.toastProjectRenamed")
                    : t("projectModal.toastProjectResetName"),
                  { variant: "success" },
                );
              } catch (err) {
                toast.error(
                  err instanceof Error ? err.message : t("projectModal.toastProjectRenameFailed"),
                );
              }
            } else {
              try {
                await paseo.workspaces.ref(renameTarget.workspace.ref).setTitle(nextName);
                toast.show(
                  nextName ? t("workspaceModal.toastRenamed") : t("workspaceModal.toastResetName"),
                  { variant: "success" },
                );
              } catch (err) {
                toast.error(
                  err instanceof Error ? err.message : t("workspaceModal.toastRenameFailed"),
                );
              }
            }
          }}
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
          topLevelProjects={topLevelProjects}
          groupByProjectId={config.groupByProjectId}
          theme={view.theme}
          onClose={() => {
            setGroupModalOpen(false);
            setEditingGroup(null);
          }}
          onCreateGroup={handleCreateGroup}
          onRenameGroup={handleRenameGroup}
          onToggleProjectInGroup={handleToggleProjectInGroup}
        />
        </View>
      </DragContext.Provider>
    </ScaleContext.Provider>
  );
}
