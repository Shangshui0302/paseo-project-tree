import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const VirtualGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});

export type VirtualGroup = z.infer<typeof VirtualGroupSchema>;

/**
 * Host-scoped configuration synced across all clients connected to the same daemon.
 *
 * `parentByProjectId`:
 * - string: explicit parent project ID (manual nesting)
 * - null: explicitly pinned to top level (overrides auto-nesting when enabled)
 * - omitted: unassigned (stays top level by default, or auto-nested if `autoNestByPath` is true)
 */
export const TreeConfigSchema = z.object({
  parentByProjectId: z.record(z.string(), z.string().nullable()).default({}),
  autoNestByPath: z.boolean().default(false),
  excludeFromAutoParent: z.array(z.string()).default([]),
  groups: z.array(VirtualGroupSchema).default([]),
  groupByProjectId: z.record(z.string(), z.string()).default({}),
  workspaceProjectIdByWorkspaceId: z.record(z.string(), z.string()).default({}),
});

export type TreeConfig = z.infer<typeof TreeConfigSchema>;

export const DEFAULT_TREE_CONFIG: TreeConfig = {
  parentByProjectId: {},
  autoNestByPath: false,
  excludeFromAutoParent: [],
  groups: [],
  groupByProjectId: {},
  workspaceProjectIdByWorkspaceId: {},
};

export const treeConfigSettings = defineSettings({
  id: "project-tree-config",
  scope: "host",
  version: 1,
  schema: TreeConfigSchema,
});

export const SidebarViewModeSchema = z.enum(["tree", "flat", "recent"]);
export type SidebarViewMode = z.infer<typeof SidebarViewModeSchema>;

export const FontScalePresetSchema = z.enum(["compact", "default", "comfortable", "large"]);
export type FontScalePreset = z.infer<typeof FontScalePresetSchema>;

export const FONT_SCALE_FACTORS: Readonly<Record<FontScalePreset, number>> = {
  compact: 0.92,
  default: 1,
  comfortable: 1.1,
  large: 1.2,
};

/**
 * Device-scoped UI state persisted per client installation.
 */
export const TreeUiStateSchema = z.object({
  viewMode: SidebarViewModeSchema.default("tree"),
  collapsedProjectKeys: z.array(z.string()).default([]),
  focusedProjectKey: z.string().nullable().default(null),
  onlyActiveFilter: z.boolean().default(false),
  fontScale: FontScalePresetSchema.default("default"),
  /**
   * Show projects whose workspaces are all background (e.g. Bots chats),
   * together with those background workspaces. Off matches the native
   * sidebar, which hides them.
   */
  showBackgroundProjects: z.boolean().default(false),
  /**
   * Manual drag order per sibling scope. Keys are project or workspace ref
   * keys; scopes are `root`, `group:<id>`, `project:<parentKey>` for sibling
   * projects, and `workspace:<projectKey>` for a project's workspaces.
   * Unlisted siblings fall back to name order at the end.
   */
  orderByScope: z.record(z.string(), z.array(z.string())).default({}),
});

export type TreeUiState = z.infer<typeof TreeUiStateSchema>;

export const DEFAULT_TREE_UI_STATE: TreeUiState = {
  viewMode: "tree",
  collapsedProjectKeys: [],
  focusedProjectKey: null,
  onlyActiveFilter: false,
  fontScale: "default",
  showBackgroundProjects: false,
  orderByScope: {},
};

export const treeUiStateSettings = defineSettings({
  id: "project-tree-ui-state",
  scope: "device",
  version: 1,
  schema: TreeUiStateSchema,
});
