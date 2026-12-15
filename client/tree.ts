import type { PluginProjectSnapshot, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { TreeConfig, VirtualGroup } from "../shared/settings";

export interface ProjectTreeNode {
  project: PluginProjectSnapshot;
  children: ProjectTreeNode[];
  /** Whether the parent relationship was explicitly set by the user (vs auto-nested). */
  isManualChild: boolean;
}

export interface GroupTreeNode {
  key: string; // "group:<id>"
  group: VirtualGroup;
  projects: ProjectTreeNode[];
}

export interface SubtreeStats {
  total: number;
  running: number;
  needsInput: number;
  failed: number;
}

export interface ProjectTreeResult {
  roots: ProjectTreeNode[];
  groups: GroupTreeNode[];
  ungroupedRoots: ProjectTreeNode[];
  nodeByKey: Map<string, ProjectTreeNode>;
  groupByKey: Map<string, GroupTreeNode>;
  parentKeyByKey: Map<string, string | null>;
}

export function makeGroupKey(groupId: string): string {
  return `group:${groupId}`;
}

export function makeProjectScopeKey(parentProjectKey: string): string {
  return `project:${parentProjectKey}`;
}

export function makeWorkspaceScopeKey(projectKey: string): string {
  return `workspace:${projectKey}`;
}

/**
 * Sorts items by a stored key order. Listed keys keep their stored position;
 * unlisted keys (new siblings) follow, ordered by the fallback comparator.
 */
export function applyKeyOrder<V>(
  items: readonly V[],
  keyOf: (item: V) => string,
  order: readonly string[] | undefined,
  fallback: (a: V, b: V) => number,
): V[] {
  const sorted = [...items].sort(fallback);
  if (!order || order.length === 0) return sorted;
  const rank = new Map<string, number>();
  order.forEach((key, index) => rank.set(key, index));
  return sorted.sort((a, b) => {
    const rankA = rank.get(keyOf(a));
    const rankB = rank.get(keyOf(b));
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
    if (rankA !== undefined) return -1;
    if (rankB !== undefined) return 1;
    return 0;
  });
}

export function normalizeDisplayPath(raw: string): string {
  const replaced = raw.replace(/\\/g, "/");
  if (replaced === "/") return "/";
  return replaced.replace(/\/+$/, "");
}

function isTooBroadAutoParent(normalizedPath: string): boolean {
  if (!normalizedPath || normalizedPath === "/") return true;
  if (/^\/(home|Users)\/[^/]+$/.test(normalizedPath)) return true;
  if (/^[A-Za-z]:$/.test(normalizedPath)) return true;
  if (/^[A-Za-z]:\/Users\/[^/]+$/i.test(normalizedPath)) return true;
  return false;
}

function isStrictDescendantPath(childPath: string, parentPath: string): boolean {
  if (childPath === parentPath) return false;
  if (parentPath === "/") return childPath.startsWith("/");
  return childPath.startsWith(`${parentPath}/`);
}

export function wouldCreateCycle(
  parentKeyByKey: Map<string, string | null>,
  childKey: string,
  targetParentKey: string,
): boolean {
  if (childKey === targetParentKey) return true;
  let current: string | null | undefined = targetParentKey;
  const visited = new Set<string>();
  while (current) {
    if (current === childKey) return true;
    if (visited.has(current)) return true;
    visited.add(current);
    current = parentKeyByKey.get(current) ?? null;
  }
  return false;
}

export function buildProjectTree(
  projects: readonly PluginProjectSnapshot[],
  config: TreeConfig,
  orderByScope: Readonly<Record<string, readonly string[]>> = {},
): ProjectTreeResult {
  const nodeByKey = new Map<string, ProjectTreeNode>();
  const projectByHostAndId = new Map<string, PluginProjectSnapshot>();

  for (const project of projects) {
    nodeByKey.set(project.ref.key, {
      project,
      children: [],
      isManualChild: false,
    });
    projectByHostAndId.set(`${project.hostId}:${project.ref.id}`, project);
  }

  const excludedParents = new Set(config.excludeFromAutoParent);
  const parentKeyByKey = new Map<string, string | null>();
  const manualChildKeys = new Set<string>();

  for (const project of projects) {
    const key = project.ref.key;
    const explicitParentId = config.parentByProjectId[project.ref.id];

    if (explicitParentId !== undefined) {
      if (explicitParentId === null) {
        parentKeyByKey.set(key, null);
        continue;
      }
      const parentProject = projectByHostAndId.get(`${project.hostId}:${explicitParentId}`);
      if (parentProject && parentProject.ref.key !== key) {
        parentKeyByKey.set(key, parentProject.ref.key);
        manualChildKeys.add(key);
        continue;
      }
    }

    if (config.autoNestByPath) {
      const childNorm = normalizeDisplayPath(project.rootPath);
      let bestParent: PluginProjectSnapshot | null = null;
      let bestParentLen = -1;

      for (const candidate of projects) {
        if (candidate.hostId !== project.hostId) continue;
        if (candidate.ref.key === key) continue;
        if (excludedParents.has(candidate.ref.id)) continue;

        const candNorm = normalizeDisplayPath(candidate.rootPath);
        if (isTooBroadAutoParent(candNorm)) continue;

        if (isStrictDescendantPath(childNorm, candNorm) && candNorm.length > bestParentLen) {
          bestParent = candidate;
          bestParentLen = candNorm.length;
        }
      }

      parentKeyByKey.set(key, bestParent ? bestParent.ref.key : null);
    } else {
      parentKeyByKey.set(key, null);
    }
  }

  // Break any cycles safely
  for (const project of projects) {
    const startKey = project.ref.key;
    const seen = new Set<string>([startKey]);
    let cursor = parentKeyByKey.get(startKey) ?? null;
    while (cursor) {
      if (seen.has(cursor)) {
        parentKeyByKey.set(startKey, null);
        manualChildKeys.delete(startKey);
        break;
      }
      seen.add(cursor);
      cursor = parentKeyByKey.get(cursor) ?? null;
    }
  }

  const roots: ProjectTreeNode[] = [];
  for (const project of projects) {
    const key = project.ref.key;
    const node = nodeByKey.get(key)!;
    node.isManualChild = manualChildKeys.has(key);
    const parentKey = parentKeyByKey.get(key) ?? null;
    const parentNode = parentKey ? nodeByKey.get(parentKey) : undefined;
    if (parentNode) {
      parentNode.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const byDisplayName = (a: ProjectTreeNode, b: ProjectTreeNode) =>
    a.project.displayName.localeCompare(b.project.displayName);
  const sortNodes = (list: ProjectTreeNode[], scopeKey: string) => {
    const ordered = applyKeyOrder(list, (node) => node.project.ref.key, orderByScope[scopeKey], byDisplayName);
    list.splice(0, list.length, ...ordered);
    for (const item of list) {
      if (item.children.length > 0) {
        sortNodes(item.children, makeProjectScopeKey(item.project.ref.key));
      }
    }
  };
  sortNodes(roots, "root");

  // Assemble virtual groups for top-level roots
  const groupByKey = new Map<string, GroupTreeNode>();
  const groupNodeById = new Map<string, GroupTreeNode>();
  const groups: GroupTreeNode[] = [];

  for (const group of config.groups) {
    const gKey = makeGroupKey(group.id);
    const gNode: GroupTreeNode = {
      key: gKey,
      group,
      projects: [],
    };
    groupByKey.set(gKey, gNode);
    groupNodeById.set(group.id, gNode);
    groups.push(gNode);
  }

  const ungroupedRoots: ProjectTreeNode[] = [];
  for (const root of roots) {
    const assignedGroupId = config.groupByProjectId[root.project.ref.id];
    const targetGroup = assignedGroupId ? groupNodeById.get(assignedGroupId) : undefined;
    if (targetGroup) {
      targetGroup.projects.push(root);
    } else {
      ungroupedRoots.push(root);
    }
  }

  for (const groupNode of groups) {
    groupNode.projects = applyKeyOrder(
      groupNode.projects,
      (node) => node.project.ref.key,
      orderByScope[groupNode.key],
      byDisplayName,
    );
  }

  return {
    roots,
    groups,
    ungroupedRoots,
    nodeByKey,
    groupByKey,
    parentKeyByKey,
  };
}

export function resolveWorkspaceEffectiveProjectKey(
  ws: PluginWorkspaceSnapshot,
  workspaceProjectIdByWorkspaceId: Readonly<Record<string, string>>,
  projectKeyByHostAndId: ReadonlyMap<string, string>,
): string {
  const overrideProjectId = workspaceProjectIdByWorkspaceId[ws.id];
  if (overrideProjectId) {
    const resolved = projectKeyByHostAndId.get(`${ws.hostId}:${overrideProjectId}`);
    if (resolved) return resolved;
  }
  return ws.project.key;
}

export function computeSubtreeStats(
  tree: ProjectTreeResult,
  workspaces: readonly PluginWorkspaceSnapshot[],
  workspaceProjectIdByWorkspaceId: Readonly<Record<string, string>> = {},
  includeBackground = false,
): Map<string, SubtreeStats> {
  const projectKeyByHostAndId = new Map<string, string>();
  for (const node of tree.nodeByKey.values()) {
    projectKeyByHostAndId.set(`${node.project.hostId}:${node.project.ref.id}`, node.project.ref.key);
  }

  const directByProjectKey = new Map<string, SubtreeStats>();

  for (const ws of workspaces) {
    if (ws.background && !includeBackground) continue;
    const key = resolveWorkspaceEffectiveProjectKey(
      ws,
      workspaceProjectIdByWorkspaceId,
      projectKeyByHostAndId,
    );
    let stat = directByProjectKey.get(key);
    if (!stat) {
      stat = { total: 0, running: 0, needsInput: 0, failed: 0 };
      directByProjectKey.set(key, stat);
    }
    stat.total += 1;
    if (ws.indicator === "failed") {
      stat.failed += 1;
    } else if (ws.indicator === "needs_input" || ws.indicator === "attention") {
      stat.needsInput += 1;
    } else if (ws.indicator === "running") {
      stat.running += 1;
    }
  }

  const statsMap = new Map<string, SubtreeStats>();

  const calcNode = (node: ProjectTreeNode): SubtreeStats => {
    const key = node.project.ref.key;
    const cached = statsMap.get(key);
    if (cached) return cached;

    const direct = directByProjectKey.get(key);
    const acc: SubtreeStats = {
      total: direct?.total ?? 0,
      running: direct?.running ?? 0,
      needsInput: direct?.needsInput ?? 0,
      failed: direct?.failed ?? 0,
    };

    for (const child of node.children) {
      const childStat = calcNode(child);
      acc.total += childStat.total;
      acc.running += childStat.running;
      acc.needsInput += childStat.needsInput;
      acc.failed += childStat.failed;
    }

    statsMap.set(key, acc);
    return acc;
  };

  for (const root of tree.roots) {
    calcNode(root);
  }

  for (const groupNode of tree.groups) {
    const acc: SubtreeStats = { total: 0, running: 0, needsInput: 0, failed: 0 };
    for (const proj of groupNode.projects) {
      const s = statsMap.get(proj.project.ref.key);
      if (s) {
        acc.total += s.total;
        acc.running += s.running;
        acc.needsInput += s.needsInput;
        acc.failed += s.failed;
      }
    }
    statsMap.set(groupNode.key, acc);
  }

  return statsMap;
}

export function isActiveWorkspace(ws: PluginWorkspaceSnapshot): boolean {
  return (
    ws.indicator === "running" ||
    ws.indicator === "needs_input" ||
    ws.indicator === "attention" ||
    ws.indicator === "failed"
  );
}

/**
 * Reuses the previous array for a key when its contents are unchanged, so
 * memoized rows skip rendering on unrelated workspace updates.
 */
export function reuseUnchangedEntries<V>(
  previous: ReadonlyMap<string, readonly V[]> | null,
  next: Map<string, V[]>,
): Map<string, V[]> {
  if (!previous) return next;
  const result = new Map<string, V[]>();
  for (const [key, list] of next) {
    const prev = previous.get(key);
    const unchanged =
      prev !== undefined &&
      prev.length === list.length &&
      list.every((item, index) => prev[index] === item);
    result.set(key, unchanged ? (prev as V[]) : list);
  }
  return result;
}

/** Reuses the previous stats object for a key when every count is unchanged. */
export function reuseUnchangedStats(
  previous: ReadonlyMap<string, SubtreeStats> | null,
  next: Map<string, SubtreeStats>,
): Map<string, SubtreeStats> {
  if (!previous) return next;
  const result = new Map<string, SubtreeStats>();
  for (const [key, stat] of next) {
    const prev = previous.get(key);
    const unchanged =
      prev !== undefined &&
      prev.total === stat.total &&
      prev.running === stat.running &&
      prev.needsInput === stat.needsInput &&
      prev.failed === stat.failed;
    result.set(key, unchanged ? prev : stat);
  }
  return result;
}

export function getSubtreeProjectKeys(
  tree: ProjectTreeResult,
  focusKey: string,
): Set<string> {
  const result = new Set<string>();
  const stack: ProjectTreeNode[] = [];

  const groupNode = tree.groupByKey.get(focusKey);
  if (groupNode) {
    stack.push(...groupNode.projects);
  } else {
    const root = tree.nodeByKey.get(focusKey);
    if (root) stack.push(root);
  }

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (result.has(current.project.ref.key)) continue;
    result.add(current.project.ref.key);
    for (const child of current.children) {
      stack.push(child);
    }
  }
  return result;
}

export interface BreadcrumbItem {
  key: string;
  label: string;
}

export function getBreadcrumb(
  tree: ProjectTreeResult,
  focusedKey: string | null,
): BreadcrumbItem[] {
  if (!focusedKey) return [];

  const groupNode = tree.groupByKey.get(focusedKey);
  if (groupNode) {
    return [{ key: groupNode.key, label: groupNode.group.name }];
  }

  const chain: BreadcrumbItem[] = [];
  const visited = new Set<string>();
  let cursor: string | null | undefined = focusedKey;
  let topRootKey: string | null = null;

  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const node = tree.nodeByKey.get(cursor);
    if (!node) break;
    chain.push({ key: node.project.ref.key, label: node.project.displayName });
    topRootKey = node.project.ref.key;
    cursor = tree.parentKeyByKey.get(cursor) ?? null;
  }

  chain.reverse();

  // If the top root belongs to a virtual group, prepend the group to the breadcrumb
  if (topRootKey) {
    for (const g of tree.groups) {
      if (g.projects.some((p) => p.project.ref.key === topRootKey)) {
        chain.unshift({ key: g.key, label: g.group.name });
        break;
      }
    }
  }

  return chain;
}

export function filterProjectNodes(
  nodes: readonly ProjectTreeNode[],
  query: string,
  onlyActive: boolean,
  workspacesByProjectKey: Map<string, PluginWorkspaceSnapshot[]>,
): ProjectTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q && !onlyActive) return [...nodes];

  const filterOne = (node: ProjectTreeNode): ProjectTreeNode | null => {
    const proj = node.project;
    const directWorkspaces = workspacesByProjectKey.get(proj.ref.key) ?? [];
    const filteredChildren = node.children
      .map(filterOne)
      .filter((item): item is ProjectTreeNode => item !== null);

    const hasActiveDirect = directWorkspaces.some(isActiveWorkspace);
    const nameMatches =
      !q ||
      proj.displayName.toLowerCase().includes(q) ||
      proj.rootPath.toLowerCase().includes(q);
    const workspaceMatches =
      !q ||
      directWorkspaces.some((ws) => {
        if (onlyActive && !isActiveWorkspace(ws)) return false;
        const title = (ws.title ?? ws.name).toLowerCase();
        return title.includes(q);
      });

    const selfMatches = onlyActive
      ? hasActiveDirect && (nameMatches || workspaceMatches)
      : nameMatches || workspaceMatches;

    if (selfMatches || filteredChildren.length > 0) {
      return {
        ...node,
        children: filteredChildren,
      };
    }
    return null;
  };

  return nodes.map(filterOne).filter((item): item is ProjectTreeNode => item !== null);
}
