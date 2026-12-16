import type {
  PluginProjectSnapshot,
  PluginWorkspaceSnapshot,
  WorkspaceIndicator,
} from "@getpaseo/plugin";
import {
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
  useHosts,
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
  memo,
  type ReactNode,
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
import {
  DragHandle,
  DragIndicator,
  DragReorderProvider,
  useDragActiveKey,
  useDragRow,
  useDragSlot,
} from "./DragReorder";
import { messages } from "./i18n";
import { ManageSubprojectModal } from "./ManageSubprojectModal";
import {
  applyKeyOrder,
  buildProjectTree,
  computeSubtreeStats,
  filterProjectNodes,
  getBreadcrumb,
  getSubtreeProjectKeys,
  type GroupTreeNode,
  isActiveWorkspace,
  makeGroupKey,
  makeProjectScopeKey,
  makeWorkspaceScopeKey,
  type ProjectTreeNode,
  resolveWorkspaceEffectiveProjectKey,
  reuseUnchangedEntries,
  reuseUnchangedStats,
  type SubtreeStats,
} from "./tree";
import { subscribeUiCommand } from "./uiEvents";
import {
  getPressAnchorPoint,
  type MenuAnchorPoint,
  useWebContextMenuRef,
  useWebHoverCard,
  useWebRowInteractionsRef,
  type WebRectLike,
} from "./web";

const ScaleContext = createContext(1);

const EMPTY_WORKSPACES: readonly PluginWorkspaceSnapshot[] = [];

/** Runs after the current synchronous work, batched with sibling updates. */
function scheduleSnapshotFlush(flush: () => void): void {
  if (typeof queueMicrotask === "function") {
    queueMicrotask(flush);
    return;
  }
  void Promise.resolve().then(flush);
}

function useScaled() {
  const factor = useContext(ScaleContext);
  return useCallback((value: number) => Math.round(value * factor), [factor]);
}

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

function getPathBasename(rawPath: string): string {
  const trimmed = rawPath.replace(/[\\/]+$/, "");
  if (!trimmed) return rawPath;
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || rawPath;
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

const WorkspaceRow = memo(function WorkspaceRow({
  workspace,
  view,
  depth,
  showProjectName = false,
  dragScope,
  getContainer,
  onOpenMenu,
  onHoverWorkspace,
  onHoverEnd,
}: {
  workspace: PluginWorkspaceSnapshot;
  view: PluginSidebarViewProps;
  depth: number;
  showProjectName?: boolean;
  dragScope?: string | null;
  getContainer: () => unknown;
  onOpenMenu: (workspace: PluginWorkspaceSnapshot, anchor: MenuAnchorPoint) => void;
  onHoverWorkspace: (workspace: PluginWorkspaceSnapshot, rect: WebRectLike) => void;
  onHoverEnd: () => void;
}) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const isActive = view.active.workspace?.key === workspace.ref.key;
  const drag = useDragRow(dragScope ?? null, workspace.ref.key);

  const rowRef = useWebRowInteractionsRef({
    onContextMenu: (point) => onOpenMenu(workspace, point),
    onHoverStart: (rect) => onHoverWorkspace(workspace, rect),
    onHoverEnd,
    getContainer,
  });

  const title = workspace.title ?? workspace.name;
  const dotColor = getIndicatorColor(workspace.indicator, view.theme);
  const relativeTime = formatRelativeTime(workspace.lastPromptAt ?? workspace.createdAt);
  const subtitle = showProjectName
    ? [workspace.projectDisplayName, workspace.indicatorLabel].filter(Boolean).join(" · ")
    : workspace.indicatorLabel;

  return (
    <View
      ref={rowRef as never}
      onLayout={drag?.onSlotLayout}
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
        opacity: drag?.dragging ? 0.4 : 1,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("sidebar.a11yOpenWorkspace", { title })}
        onPress={() => view.navigation.openWorkspace(workspace.ref)}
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
              opacity: isActive ? 1 : 0.82,
              fontWeight: isActive ? "500" : "400",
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
                opacity: 0.85,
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
              opacity: 0.75,
              fontSize: s(11),
              lineHeight: s(15),
            }}
          >
            {relativeTime}
          </Text>
        ) : null}
      </Pressable>

      {drag ? (
        <DragHandle binding={drag}>
          <Icon name="GripVertical" size={s(14)} color={view.theme.colors.foregroundMuted} />
        </DragHandle>
      ) : null}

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
});

interface ProjectNodeViewProps {
  node: ProjectTreeNode;
  depth: number;
  view: PluginSidebarViewProps;
  collapsedSet: ReadonlySet<string>;
  forceExpand: boolean;
  focusedKey: string | null;
  showNewWorkspaceHint: boolean;
  dragScope?: string | null;
  workspacesByProjectKey: ReadonlyMap<string, readonly PluginWorkspaceSnapshot[]>;
  statsMap: ReadonlyMap<string, SubtreeStats>;
  getContainer: () => unknown;
  onToggleCollapse: (projectKey: string) => void;
  onOpenProjectMenu: (project: PluginProjectSnapshot, anchor: MenuAnchorPoint) => void;
  onOpenWorkspaceMenu: (workspace: PluginWorkspaceSnapshot, anchor: MenuAnchorPoint) => void;
  onHoverProject: (project: PluginProjectSnapshot, rect: WebRectLike) => void;
  onHoverWorkspace: (workspace: PluginWorkspaceSnapshot, rect: WebRectLike) => void;
  onHoverEnd: () => void;
}

const ProjectNodeView = memo(function ProjectNodeView({
  node,
  depth,
  view,
  collapsedSet,
  forceExpand,
  focusedKey,
  showNewWorkspaceHint,
  dragScope,
  workspacesByProjectKey,
  statsMap,
  getContainer,
  onToggleCollapse,
  onOpenProjectMenu,
  onOpenWorkspaceMenu,
  onHoverProject,
  onHoverWorkspace,
  onHoverEnd,
}: ProjectNodeViewProps) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const { project, children } = node;
  const projectKey = project.ref.key;
  const isCollapsed = !forceExpand && collapsedSet.has(projectKey);
  const isFocused = focusedKey === projectKey;
  const workspaces = workspacesByProjectKey.get(projectKey) ?? EMPTY_WORKSPACES;
  const hasNestedContent = children.length > 0 || workspaces.length > 0;
  const stats = statsMap.get(projectKey);
  const drag = useDragRow(dragScope ?? null, projectKey);
  const childScope = makeProjectScopeKey(projectKey);
  const workspaceScope = makeWorkspaceScopeKey(projectKey);
  const childSlot = useDragSlot(childScope);
  const workspaceSlot = useDragSlot(workspaceScope);
  const activeKey = useDragActiveKey();
  const rowRef = useWebRowInteractionsRef({
    onContextMenu: (point) => onOpenProjectMenu(project, point),
    onHoverStart: (rect) => onHoverProject(project, rect),
    onHoverEnd,
    getContainer,
  });

  return (
    <View onLayout={drag?.onSlotLayout}>
      <View
        ref={rowRef as never}
        onLayout={drag?.onRowLayout}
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
          opacity: drag?.dragging ? 0.4 : 1,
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
              color: isFocused ? view.theme.colors.foreground : view.theme.colors.foregroundMuted,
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
          {drag ? (
            <DragHandle binding={drag}>
              <Icon
                name="GripVertical"
                size={s(14)}
                color={view.theme.colors.foregroundMuted}
              />
            </DragHandle>
          ) : null}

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
            {(() => {
              const nodes: ReactNode[] = [];
              let gap = 0;
              for (const workspace of workspaces) {
                const isDragged = workspace.ref.key === activeKey;
                if (!isDragged && workspaceSlot !== null && gap === workspaceSlot) {
                  nodes.push(
                    <DragIndicator key={`ws-gap-${gap}`} color={view.theme.colors.accent} />,
                  );
                }
                if (!isDragged) gap += 1;
                nodes.push(
                  <WorkspaceRow
                    key={workspace.ref.key}
                    workspace={workspace}
                    view={view}
                    depth={depth}
                    dragScope={workspaceScope}
                    getContainer={getContainer}
                    onOpenMenu={onOpenWorkspaceMenu}
                    onHoverWorkspace={onHoverWorkspace}
                    onHoverEnd={onHoverEnd}
                  />,
                );
              }
              if (workspaceSlot !== null && gap === workspaceSlot) {
                nodes.push(<DragIndicator key="ws-gap-end" color={view.theme.colors.accent} />);
              }
              return nodes;
            })()}

            {(() => {
              const nodes: ReactNode[] = [];
              let gap = 0;
              for (const childNode of children) {
                const childKey = childNode.project.ref.key;
                const isDragged = childKey === activeKey;
                if (!isDragged && childSlot !== null && gap === childSlot) {
                  nodes.push(
                    <DragIndicator key={`project-gap-${gap}`} color={view.theme.colors.accent} />,
                  );
                }
                if (!isDragged) gap += 1;
                nodes.push(
                  <ProjectNodeView
                    key={childKey}
                    node={childNode}
                    depth={depth + 1}
                    view={view}
                    collapsedSet={collapsedSet}
                    forceExpand={forceExpand}
                    focusedKey={focusedKey}
                    showNewWorkspaceHint={showNewWorkspaceHint}
                    dragScope={childScope}
                    workspacesByProjectKey={workspacesByProjectKey}
                    statsMap={statsMap}
                    getContainer={getContainer}
                    onToggleCollapse={onToggleCollapse}
                    onOpenProjectMenu={onOpenProjectMenu}
                    onOpenWorkspaceMenu={onOpenWorkspaceMenu}
                    onHoverProject={onHoverProject}
                    onHoverWorkspace={onHoverWorkspace}
                    onHoverEnd={onHoverEnd}
                  />,
                );
              }
              if (childSlot !== null && gap === childSlot) {
                nodes.push(<DragIndicator key="project-gap-end" color={view.theme.colors.accent} />);
              }
              return nodes;
            })()}

            {!hasNestedContent && showNewWorkspaceHint ? (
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
});

const GroupNodeView = memo(function GroupNodeView({
  groupNode,
  filteredProjects,
  view,
  collapsedSet,
  forceExpand,
  focusedKey,
  showNewWorkspaceHint,
  workspacesByProjectKey,
  statsMap,
  getContainer,
  onToggleCollapse,
  onOpenGroupMenu,
  onOpenGroupModal,
  onOpenProjectMenu,
  onOpenWorkspaceMenu,
  onHoverProject,
  onHoverWorkspace,
  onHoverEnd,
}: {
  groupNode: GroupTreeNode;
  filteredProjects: ProjectTreeNode[];
  view: PluginSidebarViewProps;
  collapsedSet: ReadonlySet<string>;
  forceExpand: boolean;
  focusedKey: string | null;
  showNewWorkspaceHint: boolean;
  workspacesByProjectKey: ReadonlyMap<string, readonly PluginWorkspaceSnapshot[]>;
  statsMap: ReadonlyMap<string, SubtreeStats>;
  getContainer: () => unknown;
  onToggleCollapse: (key: string) => void;
  onOpenGroupMenu: (group: VirtualGroup, anchor: MenuAnchorPoint) => void;
  onOpenGroupModal: (group: VirtualGroup) => void;
  onOpenProjectMenu: (project: PluginProjectSnapshot, anchor: MenuAnchorPoint) => void;
  onOpenWorkspaceMenu: (workspace: PluginWorkspaceSnapshot, anchor: MenuAnchorPoint) => void;
  onHoverProject: (project: PluginProjectSnapshot, rect: WebRectLike) => void;
  onHoverWorkspace: (workspace: PluginWorkspaceSnapshot, rect: WebRectLike) => void;
  onHoverEnd: () => void;
}) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const isCollapsed = !forceExpand && collapsedSet.has(groupNode.key);
  const isFocused = focusedKey === groupNode.key;
  const stats = statsMap.get(groupNode.key);
  const memberSlot = useDragSlot(groupNode.key);
  const activeKey = useDragActiveKey();
  const rowRef = useWebRowInteractionsRef({
    onContextMenu: (point) => onOpenGroupMenu(groupNode.group, point),
    getContainer,
  });

  return (
    <View style={{ paddingBottom: 2 }}>
      <View
        ref={rowRef as never}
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
            (() => {
              const nodes: ReactNode[] = [];
              let gap = 0;
              for (const projNode of filteredProjects) {
                const key = projNode.project.ref.key;
                const isDragged = key === activeKey;
                if (!isDragged && memberSlot !== null && gap === memberSlot) {
                  nodes.push(
                    <DragIndicator key={`group-gap-${gap}`} color={view.theme.colors.accent} />,
                  );
                }
                if (!isDragged) gap += 1;
                nodes.push(
                  <ProjectNodeView
                    key={key}
                    node={projNode}
                    depth={0}
                    view={view}
                    collapsedSet={collapsedSet}
                    forceExpand={forceExpand}
                    focusedKey={focusedKey}
                    showNewWorkspaceHint={showNewWorkspaceHint}
                    dragScope={groupNode.key}
                    workspacesByProjectKey={workspacesByProjectKey}
                    statsMap={statsMap}
                    getContainer={getContainer}
                    onToggleCollapse={onToggleCollapse}
                    onOpenProjectMenu={onOpenProjectMenu}
                    onOpenWorkspaceMenu={onOpenWorkspaceMenu}
                    onHoverProject={onHoverProject}
                    onHoverWorkspace={onHoverWorkspace}
                    onHoverEnd={onHoverEnd}
                  />,
                );
              }
              if (memberSlot !== null && gap === memberSlot) {
                nodes.push(<DragIndicator key="group-gap-end" color={view.theme.colors.accent} />);
              }
              return nodes;
            })()
          )}
        </View>
      ) : null}
    </View>
  );
});

const FlatProjectSection = memo(function FlatProjectSection({
  project,
  view,
  workspaces,
  stats,
  collapsedSet,
  forceExpand,
  showNewWorkspaceHint,
  getContainer,
  onToggleCollapse,
  onOpenProjectMenu,
  onOpenWorkspaceMenu,
  onHoverProject,
  onHoverWorkspace,
  onHoverEnd,
}: {
  project: PluginProjectSnapshot;
  view: PluginSidebarViewProps;
  workspaces: readonly PluginWorkspaceSnapshot[];
  stats: SubtreeStats | undefined;
  collapsedSet: ReadonlySet<string>;
  forceExpand: boolean;
  showNewWorkspaceHint: boolean;
  getContainer: () => unknown;
  onToggleCollapse: (projectKey: string) => void;
  onOpenProjectMenu: (project: PluginProjectSnapshot, anchor: MenuAnchorPoint) => void;
  onOpenWorkspaceMenu: (workspace: PluginWorkspaceSnapshot, anchor: MenuAnchorPoint) => void;
  onHoverProject: (project: PluginProjectSnapshot, rect: WebRectLike) => void;
  onHoverWorkspace: (workspace: PluginWorkspaceSnapshot, rect: WebRectLike) => void;
  onHoverEnd: () => void;
}) {
  const { t } = useTranslation(messages);
  const s = useScaled();
  const projectKey = project.ref.key;
  const isCollapsed = !forceExpand && collapsedSet.has(projectKey);

  const rowRef = useWebRowInteractionsRef({
    onContextMenu: (point) => onOpenProjectMenu(project, point),
    onHoverStart: (rect) => onHoverProject(project, rect),
    onHoverEnd,
    getContainer,
  });

  return (
    <View style={{ paddingBottom: 4 }}>
      <View
        ref={rowRef as never}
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
              color: view.theme.colors.foregroundMuted,
              fontSize: s(13),
              fontWeight: "500",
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
        <>
          {workspaces.map((workspace) => (
            <WorkspaceRow
              key={workspace.ref.key}
              workspace={workspace}
              view={view}
              depth={0}
              getContainer={getContainer}
              onOpenMenu={onOpenWorkspaceMenu}
              onHoverWorkspace={onHoverWorkspace}
              onHoverEnd={onHoverEnd}
            />
          ))}

          {workspaces.length === 0 && showNewWorkspaceHint ? (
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
        </>
      ) : null}
    </View>
  );
});

function UngroupedRootList({
  nodes,
  view,
  collapsedSet,
  forceExpand,
  focusedKey,
  showNewWorkspaceHint,
  workspacesByProjectKey,
  statsMap,
  getContainer,
  onToggleCollapse,
  onOpenProjectMenu,
  onOpenWorkspaceMenu,
  onHoverProject,
  onHoverWorkspace,
  onHoverEnd,
}: {
  nodes: readonly ProjectTreeNode[];
  view: PluginSidebarViewProps;
  collapsedSet: ReadonlySet<string>;
  forceExpand: boolean;
  focusedKey: string | null;
  showNewWorkspaceHint: boolean;
  workspacesByProjectKey: ReadonlyMap<string, readonly PluginWorkspaceSnapshot[]>;
  statsMap: ReadonlyMap<string, SubtreeStats>;
  getContainer: () => unknown;
  onToggleCollapse: (projectKey: string) => void;
  onOpenProjectMenu: (project: PluginProjectSnapshot, anchor: MenuAnchorPoint) => void;
  onOpenWorkspaceMenu: (workspace: PluginWorkspaceSnapshot, anchor: MenuAnchorPoint) => void;
  onHoverProject: (project: PluginProjectSnapshot, rect: WebRectLike) => void;
  onHoverWorkspace: (workspace: PluginWorkspaceSnapshot, rect: WebRectLike) => void;
  onHoverEnd: () => void;
}) {
  const slot = useDragSlot("root");
  const activeKey = useDragActiveKey();
  const elements: ReactNode[] = [];
  let gap = 0;
  for (const rootNode of nodes) {
    const key = rootNode.project.ref.key;
    const isDragged = key === activeKey;
    if (!isDragged && slot !== null && gap === slot) {
      elements.push(<DragIndicator key={`root-gap-${gap}`} color={view.theme.colors.accent} />);
    }
    if (!isDragged) gap += 1;
    elements.push(
      <ProjectNodeView
        key={key}
        node={rootNode}
        depth={0}
        view={view}
        collapsedSet={collapsedSet}
        forceExpand={forceExpand}
        focusedKey={focusedKey}
        showNewWorkspaceHint={showNewWorkspaceHint}
        dragScope="root"
        workspacesByProjectKey={workspacesByProjectKey}
        statsMap={statsMap}
        getContainer={getContainer}
        onToggleCollapse={onToggleCollapse}
        onOpenProjectMenu={onOpenProjectMenu}
        onOpenWorkspaceMenu={onOpenWorkspaceMenu}
        onHoverProject={onHoverProject}
        onHoverWorkspace={onHoverWorkspace}
        onHoverEnd={onHoverEnd}
      />,
    );
  }
  if (slot !== null && gap === slot) {
    elements.push(<DragIndicator key="root-gap-end" color={view.theme.colors.accent} />);
  }
  return <>{elements}</>;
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
  | { kind: "sidebar"; anchor: MenuAnchorPoint }
  | { kind: "project"; project: PluginProjectSnapshot; anchor: MenuAnchorPoint }
  | { kind: "workspace"; workspace: PluginWorkspaceSnapshot; anchor: MenuAnchorPoint }
  | { kind: "group"; group: VirtualGroup; anchor: MenuAnchorPoint };

type RenameTarget =
  | { kind: "project"; project: PluginProjectSnapshot }
  | { kind: "workspace"; workspace: PluginWorkspaceSnapshot };

export function ProjectTreeSidebar(view: PluginSidebarViewProps) {
  const { t } = useTranslation(messages);
  const hosts = useHosts();
  const paseo = usePaseo();
  const toast = useToast();
  const deleteProject = useRpc(deleteProjectRpc);
  const renameProject = useRpc(renameProjectRpc);
  const openInFileManager = useRpc(openInFileManagerRpc);

  const hostLabelById = useMemo(
    () => new Map(hosts.map((h) => [h.serverId, h.label])),
    [hosts],
  );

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
  const hoverCard = useWebHoverCard(view.theme, getContainer);

  const projectRefs = useProjects({ orderBy: "displayName" });
  // Bridges every workspace, including background ones, so background-only
  // projects (e.g. Bots) can be classified and revealed by the toggle below.
  const allWorkspaceRefs = useWorkspaces();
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
  const showBackground = uiState.showBackgroundProjects;
  const orderByScope = uiState.orderByScope;
  const scaleFactor = FONT_SCALE_FACTORS[uiState.fontScale] ?? 1;

  const [searchOpen, setSearchOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [contextMenu, setContextMenu] = useState<ActiveContextMenu | null>(null);
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [addModalParent, setAddModalParent] = useState<PluginProjectSnapshot | null>(null);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<VirtualGroup | null>(null);

  const openSidebarMenu = useCallback((anchor: MenuAnchorPoint) => {
    setContextMenu({ kind: "sidebar", anchor });
  }, []);

  // Right-click the list background on desktop/web to open the sidebar menu,
  // like the native Paseo sidebar. No-op on iOS/Android, where the header's
  // ellipsis button opens the same menu.
  const listMenuRef = useWebContextMenuRef(openSidebarMenu, getContainer);

  const projectMapRef = useRef<Map<string, PluginProjectSnapshot>>(new Map());
  const [projectSnapshots, setProjectSnapshots] = useState<PluginProjectSnapshot[]>([]);
  const projectFlushScheduledRef = useRef(false);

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
      // Coalesce bursts into one render instead of one render per entity.
      if (projectFlushScheduledRef.current) return;
      projectFlushScheduledRef.current = true;
      scheduleSnapshotFlush(() => {
        projectFlushScheduledRef.current = false;
        setProjectSnapshots(Array.from(projectMapRef.current.values()));
      });
    },
    [],
  );

  const workspaceMapRef = useRef<Map<string, PluginWorkspaceSnapshot>>(new Map());
  const [workspaceSnapshots, setWorkspaceSnapshots] = useState<PluginWorkspaceSnapshot[]>([]);
  const workspaceFlushScheduledRef = useRef(false);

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
      if (workspaceFlushScheduledRef.current) return;
      workspaceFlushScheduledRef.current = true;
      scheduleSnapshotFlush(() => {
        workspaceFlushScheduledRef.current = false;
        setWorkspaceSnapshots(Array.from(workspaceMapRef.current.values()));
      });
    },
    [],
  );

  const projectKeyByHostAndId = useMemo(() => {
    const map = new Map<string, string>();
    for (const proj of projectSnapshots) {
      map.set(`${proj.hostId}:${proj.ref.id}`, proj.ref.key);
    }
    return map;
  }, [projectSnapshots]);

  const projectSnapshotByKey = useMemo(() => {
    const map = new Map<string, PluginProjectSnapshot>();
    for (const proj of projectSnapshots) {
      map.set(proj.ref.key, proj);
    }
    return map;
  }, [projectSnapshots]);

  const workspaceSnapshotByKey = useMemo(() => {
    const map = new Map<string, PluginWorkspaceSnapshot>();
    for (const ws of workspaceSnapshots) {
      map.set(ws.ref.key, ws);
    }
    return map;
  }, [workspaceSnapshots]);

  /**
   * Projects whose workspaces are all background (e.g. the Bots project that
   * hosts bot chats). The native sidebar hides them; this plugin reveals them
   * behind the showBackgroundProjects toggle.
   */
  const backgroundProjectKeys = useMemo(() => {
    const counts = new Map<string, { total: number; background: number }>();
    for (const ws of workspaceSnapshots) {
      const key = resolveWorkspaceEffectiveProjectKey(
        ws,
        config.workspaceProjectIdByWorkspaceId,
        projectKeyByHostAndId,
      );
      const entry = counts.get(key) ?? { total: 0, background: 0 };
      entry.total += 1;
      if (ws.background) entry.background += 1;
      counts.set(key, entry);
    }
    const keys = new Set<string>();
    for (const [key, { total, background }] of counts) {
      if (total > 0 && background === total) keys.add(key);
    }
    return keys;
  }, [config.workspaceProjectIdByWorkspaceId, projectKeyByHostAndId, workspaceSnapshots]);

  const visibleProjectSnapshots = useMemo(
    () =>
      showBackground
        ? projectSnapshots
        : projectSnapshots.filter((project) => !backgroundProjectKeys.has(project.ref.key)),
    [backgroundProjectKeys, projectSnapshots, showBackground],
  );

  const tree = useMemo(
    () => buildProjectTree(visibleProjectSnapshots, config, orderByScope),
    [orderByScope, visibleProjectSnapshots, config],
  );

  const workspacesByProjectKey = useMemo(() => {
    const map = new Map<string, PluginWorkspaceSnapshot[]>();
    for (const ws of workspaceSnapshots) {
      const key = resolveWorkspaceEffectiveProjectKey(
        ws,
        config.workspaceProjectIdByWorkspaceId,
        projectKeyByHostAndId,
      );
      if (ws.background && !(showBackground && backgroundProjectKeys.has(key))) continue;
      const list = map.get(key);
      if (list) {
        list.push(ws);
      } else {
        map.set(key, [ws]);
      }
    }
    return map;
  }, [
    backgroundProjectKeys,
    config.workspaceProjectIdByWorkspaceId,
    projectKeyByHostAndId,
    showBackground,
    workspaceSnapshots,
  ]);

  const displayWorkspacesRef = useRef<Map<string, PluginWorkspaceSnapshot[]> | null>(null);
  /**
   * Per-project workspace lists exactly as rows render them: not pinned,
   * visibility-filtered, searched, and name-sorted. Built in one pass here so
   * memoized rows never scan the full workspace list themselves.
   */
  const displayWorkspacesByProjectKey = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const next = new Map<string, PluginWorkspaceSnapshot[]>();
    for (const ws of workspaceSnapshots) {
      if (ws.pinnedAt) continue;
      const effectiveKey = resolveWorkspaceEffectiveProjectKey(
        ws,
        config.workspaceProjectIdByWorkspaceId,
        projectKeyByHostAndId,
      );
      if (ws.background && !(showBackground && backgroundProjectKeys.has(effectiveKey))) continue;
      if (onlyActive && !isActiveWorkspace(ws)) continue;
      if (q) {
        const project = projectSnapshotByKey.get(effectiveKey);
        const projectMatches =
          project !== undefined &&
          (project.displayName.toLowerCase().includes(q) ||
            project.rootPath.toLowerCase().includes(q));
        if (!projectMatches && !(ws.title ?? ws.name).toLowerCase().includes(q)) continue;
      }
      const list = next.get(effectiveKey);
      if (list) {
        list.push(ws);
      } else {
        next.set(effectiveKey, [ws]);
      }
    }
    for (const [key, list] of next) {
      next.set(
        key,
        applyKeyOrder(
          list,
          (ws) => ws.ref.key,
          orderByScope[makeWorkspaceScopeKey(key)],
          (a, b) => a.name.localeCompare(b.name),
        ),
      );
    }
    const stable = reuseUnchangedEntries(displayWorkspacesRef.current, next);
    displayWorkspacesRef.current = stable;
    return stable;
  }, [
    backgroundProjectKeys,
    config.workspaceProjectIdByWorkspaceId,
    onlyActive,
    orderByScope,
    projectKeyByHostAndId,
    projectSnapshotByKey,
    searchQuery,
    showBackground,
    workspaceSnapshots,
  ]);

  const statsRef = useRef<Map<string, SubtreeStats> | null>(null);
  const statsMap = useMemo(() => {
    const next = computeSubtreeStats(
      tree,
      workspaceSnapshots,
      config.workspaceProjectIdByWorkspaceId,
      showBackground,
    );
    // Reuse unchanged stat objects so memoized rows skip unrelated updates.
    const stable = reuseUnchangedStats(statsRef.current, next);
    statsRef.current = stable;
    return stable;
  }, [config.workspaceProjectIdByWorkspaceId, showBackground, tree, workspaceSnapshots]);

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
  const showNewWorkspaceHint = !q && !onlyActive;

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

  const saveScopeOrder = useCallback(
    (scopeKey: string, keys: readonly string[]) => {
      void saveUiState((curr) => ({
        ...curr,
        orderByScope: { ...curr.orderByScope, [scopeKey]: [...keys] },
      }));
    },
    [saveUiState],
  );

  const moveKeyInScope = useCallback(
    (scopeKey: string, keys: readonly string[], key: string, target: "up" | "down" | "top") => {
      const from = keys.indexOf(key);
      if (from < 0) return;
      const next = [...keys];
      next.splice(from, 1);
      const to =
        target === "top" ? 0 : Math.max(0, Math.min(next.length, from + (target === "up" ? -1 : 1)));
      next.splice(to, 0, key);
      if (next.every((entry, index) => entry === keys[index])) return;
      saveScopeOrder(scopeKey, next);
    },
    [saveScopeOrder],
  );

  /** Sibling scope and current order for a project row, matching the tree view. */
  const resolveProjectSiblingScope = useCallback(
    (projectKey: string) => {
      const project = projectSnapshotByKey.get(projectKey);
      const groupId = project ? config.groupByProjectId[project.ref.id] : undefined;
      if (groupId) {
        const groupNode = tree.groupByKey.get(makeGroupKey(groupId));
        if (groupNode) {
          return {
            scopeKey: groupNode.key,
            keys: groupNode.projects.map((node) => node.project.ref.key),
          };
        }
      }
      const parentKey = tree.parentKeyByKey.get(projectKey) ?? null;
      if (parentKey) {
        const parentNode = tree.nodeByKey.get(parentKey);
        if (parentNode) {
          return {
            scopeKey: makeProjectScopeKey(parentKey),
            keys: parentNode.children.map((node) => node.project.ref.key),
          };
        }
      }
      return { scopeKey: "root", keys: tree.ungroupedRoots.map((node) => node.project.ref.key) };
    },
    [config.groupByProjectId, projectSnapshotByKey, tree],
  );

  /** Sibling scope and current order for an unpinned workspace row. */
  const resolveWorkspaceSiblingScope = useCallback(
    (workspace: PluginWorkspaceSnapshot) => {
      const projectKey = resolveWorkspaceEffectiveProjectKey(
        workspace,
        config.workspaceProjectIdByWorkspaceId,
        projectKeyByHostAndId,
      );
      return {
        scopeKey: makeWorkspaceScopeKey(projectKey),
        keys: (displayWorkspacesByProjectKey.get(projectKey) ?? EMPTY_WORKSPACES).map(
          (item) => item.ref.key,
        ),
      };
    },
    [config.workspaceProjectIdByWorkspaceId, displayWorkspacesByProjectKey, projectKeyByHostAndId],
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

  const handleToggleSearch = useCallback(() => {
    const visible = searchOpen || searchQuery.length > 0;
    if (visible) setSearchQuery("");
    setSearchOpen(!visible);
  }, [searchOpen, searchQuery]);

  const handleToggleOnlyActive = useCallback(() => {
    void saveUiState((curr) => ({
      ...curr,
      onlyActiveFilter: !curr.onlyActiveFilter,
    }));
  }, [saveUiState]);

  const handleToggleBackgroundProjects = useCallback(() => {
    void saveUiState((curr) => ({
      ...curr,
      showBackgroundProjects: !curr.showBackgroundProjects,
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
        case "toggle-background-projects":
          handleToggleBackgroundProjects();
          break;
        case "open-create-group":
          setEditingGroup(null);
          setGroupModalOpen(true);
          break;
      }
    });
  }, [handleFocusKey, handleSelectViewMode, handleToggleBackgroundProjects, handleToggleOnlyActive]);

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

    if (contextMenu.kind === "sidebar") {
      const entries: ContextMenuEntry[] = [
        {
          type: "item",
          id: "sidebar-search",
          icon: "Search",
          label: t("sidebar.menuSearch"),
          checked: searchOpen || searchQuery.length > 0,
          keepOpen: true,
          onPress: handleToggleSearch,
        },
        {
          type: "item",
          id: "sidebar-only-active",
          icon: "Zap",
          label: t("sidebar.menuOnlyActive"),
          checked: onlyActive,
          keepOpen: true,
          onPress: handleToggleOnlyActive,
        },
        {
          type: "item",
          id: "sidebar-background-projects",
          icon: "Bot",
          label: t("sidebar.menuBackgroundProjects"),
          checked: showBackground,
          keepOpen: true,
          onPress: handleToggleBackgroundProjects,
        },
      ];

      if (viewMode === "tree") {
        entries.push(
          { type: "separator", id: "sidebar-sep-actions" },
          {
            type: "item",
            id: "sidebar-create-group",
            icon: "Layers",
            label: t("sidebar.menuCreateGroup"),
            onPress: () => {
              setEditingGroup(null);
              setGroupModalOpen(true);
            },
          },
        );
      }

      return entries;
    }

    if (contextMenu.kind === "project") {
      const { project } = contextMenu;
      const isChild = Boolean(tree.parentKeyByKey.get(project.ref.key));
      const isFocused = activeFocusKey === project.ref.key;
      const currentGroupId = config.groupByProjectId[project.ref.id] ?? null;
      const siblingScope = resolveProjectSiblingScope(project.ref.key);
      const siblingPosition = siblingScope.keys.indexOf(project.ref.key);
      const canMoveUp = siblingPosition > 0;
      const canMoveDown =
        siblingPosition >= 0 && siblingPosition < siblingScope.keys.length - 1;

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
        { type: "separator", id: "sep-order" },
        ...(viewMode === "tree"
          ? ([
              {
                type: "item",
                id: "move-up",
                icon: "ArrowUp",
                label: t("projectModal.moveUp"),
                disabled: !canMoveUp,
                onPress: () =>
                  moveKeyInScope(siblingScope.scopeKey, siblingScope.keys, project.ref.key, "up"),
              },
              {
                type: "item",
                id: "move-down",
                icon: "ArrowDown",
                label: t("projectModal.moveDown"),
                disabled: !canMoveDown,
                onPress: () =>
                  moveKeyInScope(
                    siblingScope.scopeKey,
                    siblingScope.keys,
                    project.ref.key,
                    "down",
                  ),
              },
              {
                type: "item",
                id: "move-top",
                icon: "ChevronsUp",
                label: t("projectModal.moveToTop"),
                disabled: !canMoveUp,
                onPress: () =>
                  moveKeyInScope(siblingScope.scopeKey, siblingScope.keys, project.ref.key, "top"),
              },
            ] satisfies ContextMenuEntry[])
          : []),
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

      if (!isPinned) {
        const wsScope = resolveWorkspaceSiblingScope(workspace);
        const wsPosition = wsScope.keys.indexOf(workspace.ref.key);
        if (wsPosition >= 0) {
          wsEntries.push(
            { type: "separator", id: "sep-ws-order" },
            {
              type: "item",
              id: "ws-move-up",
              icon: "ArrowUp",
              label: t("workspaceModal.moveUp"),
              disabled: wsPosition <= 0,
              onPress: () =>
                moveKeyInScope(wsScope.scopeKey, wsScope.keys, workspace.ref.key, "up"),
            },
            {
              type: "item",
              id: "ws-move-down",
              icon: "ArrowDown",
              label: t("workspaceModal.moveDown"),
              disabled: wsPosition >= wsScope.keys.length - 1,
              onPress: () =>
                moveKeyInScope(wsScope.scopeKey, wsScope.keys, workspace.ref.key, "down"),
            },
            {
              type: "item",
              id: "ws-move-top",
              icon: "ChevronsUp",
              label: t("workspaceModal.moveToTop"),
              disabled: wsPosition <= 0,
              onPress: () =>
                moveKeyInScope(wsScope.scopeKey, wsScope.keys, workspace.ref.key, "top"),
            },
          );
        }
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
    handleToggleBackgroundProjects,
    handleToggleOnlyActive,
    handleToggleSearch,
    moveKeyInScope,
    onlyActive,
    paseo,
    resolveProjectSiblingScope,
    resolveWorkspaceSiblingScope,
    searchOpen,
    searchQuery,
    showBackground,
    t,
    toast,
    tree.parentKeyByKey,
    view.navigation,
    viewMode,
  ]);

  const sortedFlatProjects = useMemo(
    () =>
      [...visibleProjectSnapshots].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [visibleProjectSnapshots],
  );

  /** Flat sections held back when the active filter or a search hides them. */
  const visibleFlatProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedFlatProjects.filter((project) => {
      if ((displayWorkspacesByProjectKey.get(project.ref.key) ?? EMPTY_WORKSPACES).length > 0) {
        return true;
      }
      if (onlyActive) return false;
      if (!q) return true;
      return (
        project.displayName.toLowerCase().includes(q) || project.rootPath.toLowerCase().includes(q)
      );
    });
  }, [displayWorkspacesByProjectKey, onlyActive, searchQuery, sortedFlatProjects]);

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

  useEffect(() => {
    if (contextMenu || addModalParent || renameTarget || groupModalOpen) {
      hoverCard.hideImmediately();
    }
  }, [addModalParent, contextMenu, groupModalOpen, hoverCard, renameTarget]);

  const handleHoverWorkspace = useCallback(
    (workspace: PluginWorkspaceSnapshot, rect: WebRectLike) => {
      if (contextMenu || addModalParent || renameTarget || groupModalOpen) return;
      hoverCard.showHover(
        {
          kind: "workspace",
          title: workspace.title ?? workspace.name,
          hostLabel: hostLabelById.get(workspace.hostId) ?? workspace.hostId,
          branch: workspace.branch,
          directory: workspace.directory,
          directoryName: getPathBasename(workspace.directory),
          indicatorLabel: workspace.indicatorLabel,
          indicatorColor: getIndicatorColor(workspace.indicator, view.theme),
          diffStat: workspace.diffStat,
        },
        rect,
      );
    },
    [
      addModalParent,
      contextMenu,
      groupModalOpen,
      hostLabelById,
      hoverCard,
      renameTarget,
      view.theme,
    ],
  );

  const handleHoverProject = useCallback(
    (project: PluginProjectSnapshot, rect: WebRectLike) => {
      if (contextMenu || addModalParent || renameTarget || groupModalOpen) return;
      hoverCard.showHover(
        {
          kind: "project",
          title: project.displayName,
          hostLabel: hostLabelById.get(project.hostId) ?? project.hostId,
          rootPath: project.rootPath,
          isGit: project.kind === "git",
        },
        rect,
      );
    },
    [addModalParent, contextMenu, groupModalOpen, hostLabelById, hoverCard, renameTarget],
  );

  const handleHoverEnd = useCallback(() => {
    hoverCard.scheduleHide();
  }, [hoverCard]);

  return (
    <ScaleContext.Provider value={scaleFactor}>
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
            <ViewModeSwitcher
              mode={viewMode}
              onSelect={handleSelectViewMode}
              theme={view.theme}
            />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("sidebar.a11ySidebarMenu")}
              onPress={(e) => openSidebarMenu(getPressAnchorPoint(e, getContainer))}
              style={{ padding: 4, borderRadius: 4 }}
            >
              <Icon name="Ellipsis" size={14} color={view.theme.colors.foregroundMuted} />
            </Pressable>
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

        <DragReorderProvider onCommit={saveScopeOrder} onActiveChange={setDragging}>
          <View ref={listMenuRef as never} style={{ flex: 1 }}>
            <ScrollView
              scrollEnabled={!dragging}
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 16 }}
              onScrollBeginDrag={() => hoverCard.hideImmediately()}
              onScroll={() => hoverCard.hideImmediately()}
            >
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
                {effectiveRecent.map((wsRef) => {
                  const workspace = workspaceSnapshotByKey.get(wsRef.key);
                  if (!workspace) return null;
                  return (
                    <WorkspaceRow
                      key={wsRef.key}
                      workspace={workspace}
                      view={view}
                      depth={0}
                      showProjectName
                      getContainer={getContainer}
                      onOpenMenu={openWorkspaceMenu}
                      onHoverWorkspace={handleHoverWorkspace}
                      onHoverEnd={handleHoverEnd}
                    />
                  );
                })}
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
                  {effectivePinned.map((wsRef) => {
                    const workspace = workspaceSnapshotByKey.get(wsRef.key);
                    if (!workspace) return null;
                    return (
                      <WorkspaceRow
                        key={wsRef.key}
                        workspace={workspace}
                        view={view}
                        depth={0}
                        getContainer={getContainer}
                        onOpenMenu={openWorkspaceMenu}
                        onHoverWorkspace={handleHoverWorkspace}
                        onHoverEnd={handleHoverEnd}
                      />
                    );
                  })}
                </View>
              ) : null}

              {viewMode === "flat" ? (
                visibleFlatProjects.length === 0 ? (
                  <View style={{ paddingHorizontal: 12, paddingVertical: 16 }}>
                    <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: 13 }}>
                      {onlyActive || q ? t("sidebar.emptyNoMatch") : t("sidebar.emptyProjects")}
                    </Text>
                  </View>
                ) : (
                  <View style={{ gap: 2, paddingTop: 4 }}>
                    {visibleFlatProjects.map((project) => (
                      <FlatProjectSection
                        key={project.ref.key}
                        project={project}
                        view={view}
                        workspaces={
                          displayWorkspacesByProjectKey.get(project.ref.key) ?? EMPTY_WORKSPACES
                        }
                        stats={statsMap.get(project.ref.key)}
                        collapsedSet={collapsedSet}
                        forceExpand={forceExpand}
                        showNewWorkspaceHint={showNewWorkspaceHint}
                        getContainer={getContainer}
                        onToggleCollapse={handleToggleCollapse}
                        onOpenProjectMenu={openProjectMenu}
                        onOpenWorkspaceMenu={openWorkspaceMenu}
                        onHoverProject={handleHoverProject}
                        onHoverWorkspace={handleHoverWorkspace}
                        onHoverEnd={handleHoverEnd}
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
                        showNewWorkspaceHint={showNewWorkspaceHint}
                        workspacesByProjectKey={displayWorkspacesByProjectKey}
                        statsMap={statsMap}
                        getContainer={getContainer}
                        onToggleCollapse={handleToggleCollapse}
                        onOpenProjectMenu={openProjectMenu}
                        onOpenWorkspaceMenu={openWorkspaceMenu}
                        onHoverProject={handleHoverProject}
                        onHoverWorkspace={handleHoverWorkspace}
                        onHoverEnd={handleHoverEnd}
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
                        showNewWorkspaceHint={showNewWorkspaceHint}
                        workspacesByProjectKey={displayWorkspacesByProjectKey}
                        statsMap={statsMap}
                        getContainer={getContainer}
                        onToggleCollapse={handleToggleCollapse}
                        onOpenProjectMenu={openProjectMenu}
                        onOpenWorkspaceMenu={openWorkspaceMenu}
                        onHoverProject={handleHoverProject}
                        onHoverWorkspace={handleHoverWorkspace}
                        onHoverEnd={handleHoverEnd}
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
                      showNewWorkspaceHint={showNewWorkspaceHint}
                      workspacesByProjectKey={displayWorkspacesByProjectKey}
                      statsMap={statsMap}
                      getContainer={getContainer}
                      onToggleCollapse={handleToggleCollapse}
                      onOpenGroupMenu={openGroupMenu}
                      onOpenGroupModal={(group) => {
                        setEditingGroup(group);
                        setGroupModalOpen(true);
                      }}
                      onOpenProjectMenu={openProjectMenu}
                      onOpenWorkspaceMenu={openWorkspaceMenu}
                      onHoverProject={handleHoverProject}
                      onHoverWorkspace={handleHoverWorkspace}
                      onHoverEnd={handleHoverEnd}
                    />
                  ))}

                  <UngroupedRootList
                    nodes={filteredUngroupedRoots}
                    view={view}
                    collapsedSet={collapsedSet}
                    forceExpand={forceExpand}
                    focusedKey={activeFocusKey}
                    showNewWorkspaceHint={showNewWorkspaceHint}
                    workspacesByProjectKey={displayWorkspacesByProjectKey}
                    statsMap={statsMap}
                    getContainer={getContainer}
                    onToggleCollapse={handleToggleCollapse}
                    onOpenProjectMenu={openProjectMenu}
                    onOpenWorkspaceMenu={openWorkspaceMenu}
                    onHoverProject={handleHoverProject}
                    onHoverWorkspace={handleHoverWorkspace}
                    onHoverEnd={handleHoverEnd}
                  />
                </View>
              )}
            </>
          )}
          </ScrollView>
          </View>
        </DragReorderProvider>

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
    </ScaleContext.Provider>
  );
}
